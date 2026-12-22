import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppModule } from '../src/app.module.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { providerUsageDaily } from '../src/usage/provider-usage.schema.js';

// The UTC date n days ago, computed by the DB like the endpoint does.
const daysAgo = (n: number) =>
  sql<string>`(now() at time zone 'utc')::date - ${sql.raw(String(n))}`;

describe('GET /usage (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let key: string;

  const get = (query = '') =>
    request(app.getHttpServer())
      .get(`/usage${query}`)
      .set({ Authorization: `Bearer ${key}` });

  const row = (n: number, label: string, costNanoUsd: number) => ({
    day: daysAgo(n),
    provider: 'voyage.embedding',
    model: 'voyage-4',
    label,
    calls: 2,
    inputTokens: 10,
    outputTokens: 3,
    costNanoUsd,
  });

  const labels = async (query = '') => {
    const { body } = await get(query).expect(200);
    return (body as { label: string }[]).map((r) => r.label);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
  });

  beforeEach(async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    await db.execute(
      sql`truncate provider_usage_daily, api_keys restart identity`,
    );
    ({ key } = await app.get(ApiKeysService).create('e2e'));
  });

  afterAll(async () => {
    await app.close();
  });

  it('401 without a key', async () => {
    await request(app.getHttpServer()).get('/usage').expect(401);
  });

  it("returns today's rows with cost as a USD string", async () => {
    await db.insert(providerUsageDaily).values(row(0, 'search', 600));
    const { rows } = await db.execute<{ today: string }>(
      sql`select (${daysAgo(0)})::text as today`,
    );

    const { body } = await get().expect(200);

    expect(body).toEqual([
      {
        day: rows[0].today,
        provider: 'voyage.embedding',
        model: 'voyage-4',
        label: 'search',
        calls: 2,
        inputTokens: 10,
        outputTokens: 3,
        costUsd: '0.000000600',
      },
    ]);
  });

  it('orders by day, then cost, both descending', async () => {
    await db
      .insert(providerUsageDaily)
      .values([
        row(1, 'yesterday', 9_000),
        row(0, 'cheap', 1_000),
        row(0, 'dear', 5_000),
      ]);

    await expect(labels()).resolves.toEqual(['dear', 'cheap', 'yesterday']);
  });

  it('defaults to the last 7 days, today included', async () => {
    await db
      .insert(providerUsageDaily)
      .values([row(6, 'sixth', 1), row(7, 'seventh', 1)]);

    await expect(labels()).resolves.toEqual(['sixth']);
    await expect(labels('?days=90')).resolves.toEqual(['sixth', 'seventh']);
  });

  it('days=1 excludes yesterday', async () => {
    await db
      .insert(providerUsageDaily)
      .values([row(0, 'today', 1), row(1, 'yesterday', 1)]);

    await expect(labels('?days=1')).resolves.toEqual(['today']);
  });

  it.each(['0', '91', 'abc', '1.5'])('400 on days=%s', async (days) => {
    await get(`?days=${days}`).expect(400);
  });
});
