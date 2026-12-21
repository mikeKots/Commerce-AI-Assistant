import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../src/database/database.constants.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';

// Small, DIFFERENT limits: a paid route using the default limit (or the
// reverse) shows up as a wrong request count.
const DEFAULT_LIMIT = 5;
const PAID_LIMIT = 2;

describe('Rate limiting (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let keys: ApiKeysService;

  const server = () => app.getHttpServer();
  const search = () => request(server()).get('/products/search?q=bag');
  const read = () => request(server()).get('/products/999'); // 404, not paid
  const write = (key: string) =>
    request(server())
      .patch('/products/999')
      .set({ Authorization: `Bearer ${key}` })
      .send({ priceCents: 1 }); // 404 once authenticated

  // Status codes of n sequential calls.
  const statuses = async (n: number, call: () => request.Test) => {
    const codes: number[] = [];
    for (let i = 0; i < n; i++) codes.push((await call()).status);
    return codes;
  };

  beforeAll(() => {
    // global-setup raises limits for all suites; this one needs real ones.
    // ConfigModule.forRoot() reads process.env when app.module is IMPORTED,
    // so a static import would see global-setup's values: import it after.
    process.env.RATE_LIMIT_PER_MINUTE = String(DEFAULT_LIMIT);
    process.env.PAID_RATE_LIMIT_PER_MINUTE = String(PAID_LIMIT);
  });

  // A fresh app per test = empty counters (in-memory storage, and every
  // request here shares one IP). Clearing the storage map isn't enough:
  // hit timestamps live in a private field.
  beforeEach(async () => {
    const { AppModule } = await import('../src/app.module.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    keys = app.get(ApiKeysService);

    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    await db.execute(
      sql`truncate products, product_embeddings, api_keys restart identity`,
    );
  });

  afterEach(async () => {
    await app.close();
  });

  it('paid route: PAID_LIMIT requests pass, the next → 429 + Retry-After-paid', async () => {
    expect(await statuses(PAID_LIMIT, search)).toEqual([200, 200]);

    const res = await search().expect(429);
    expect(Number(res.headers['retry-after-paid'])).toBeGreaterThan(0);
  });

  it('paid route sends both limits in headers', async () => {
    const res = await search().expect(200);
    expect(res.headers['x-ratelimit-limit']).toBe(String(DEFAULT_LIMIT));
    expect(res.headers['x-ratelimit-limit-paid']).toBe(String(PAID_LIMIT));
  });

  it('non-paid route ignores the paid limit, stops at DEFAULT_LIMIT', async () => {
    expect(await statuses(DEFAULT_LIMIT, read)).toEqual(
      Array(DEFAULT_LIMIT).fill(404),
    );
    await read().expect(429);
  });

  it('suggest counts against the default limit, not paid', async () => {
    const suggest = () => request(server()).get('/products/suggest?q=bag');
    expect(await statuses(PAID_LIMIT + 1, suggest)).toEqual(
      Array(PAID_LIMIT + 1).fill(200),
    );
  });

  it('non-paid route sends no paid headers', async () => {
    const res = await read();
    expect(res.headers['x-ratelimit-limit-paid']).toBeUndefined();
  });

  it('default budget is one per client across ALL routes, not per route', async () => {
    await statuses(PAID_LIMIT, search); // spends 2 of the default budget too
    expect(await statuses(DEFAULT_LIMIT - PAID_LIMIT, read)).toEqual(
      Array(DEFAULT_LIMIT - PAID_LIMIT).fill(404),
    );
    await read().expect(429);
  });

  it('/health is never limited (load balancer probes)', async () => {
    expect(
      await statuses(DEFAULT_LIMIT * 2, () => request(server()).get('/health')),
    ).toEqual(Array(DEFAULT_LIMIT * 2).fill(200));
  });

  it('API key clients are counted per key, apart from each other and from the IP', async () => {
    const a = await keys.create('client-a');
    const b = await keys.create('client-b');

    // Same IP for everyone: separate budgets prove the tracker is the key.
    expect(await statuses(DEFAULT_LIMIT, () => write(a.key))).toEqual(
      Array(DEFAULT_LIMIT).fill(404),
    );
    await write(a.key).expect(429);

    await write(b.key).expect(404);
    await read().expect(404); // anonymous (per-IP) budget untouched
  });

  it('keyed reads (optional auth) are counted per key, not per IP', async () => {
    const { key } = await keys.create('client-a');
    const keyedSearch = () => search().set({ Authorization: `Bearer ${key}` });

    expect(await statuses(PAID_LIMIT, keyedSearch)).toEqual([200, 200]);
    await keyedSearch().expect(429);

    // Same IP, no key: its own paid budget is untouched.
    await search().expect(200);
  });

  it('a rejected key does not spend the client budget (401 before throttling)', async () => {
    expect(
      await statuses(DEFAULT_LIMIT + 1, () => write('cas_bad_key')),
    ).toEqual(Array(DEFAULT_LIMIT + 1).fill(401));
  });

  // Over MCP the throttler runs per tool call: one HTTP request can carry a
  // paid search or a free get, so the paid limit is a tool error, not a 429.
  it('MCP: search_products uses the paid limit, get_product does not', async () => {
    const tool = async (name: string, args: Record<string, unknown>) => {
      const res = await request(server())
        .post('/mcp')
        .set('accept', 'application/json, text/event-stream')
        .send({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        })
        .expect(200);
      const data = res.text.split('\n').find((l) => l.startsWith('data: '));
      return (JSON.parse(data!.slice(6)) as { result: { isError?: boolean } })
        .result;
    };
    const search = () => tool('search_products', { query: 'bag' });

    for (let i = 0; i < PAID_LIMIT; i++)
      expect((await search()).isError).toBeFalsy();
    expect(await search()).toMatchObject({
      isError: true,
      content: [{ text: 'ThrottlerException: Too Many Requests' }],
    });
    expect((await tool('get_product', { id: 1 })).isError).toBeFalsy();
  });
});
