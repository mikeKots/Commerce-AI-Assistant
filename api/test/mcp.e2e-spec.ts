import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { connectMcpClient } from '@nestjs/mcp/testing';
import type { Client } from '@modelcontextprotocol/client';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';
import { products } from '../src/products/products.schema.js';

type ToolResult = {
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
};

// JSON payload of a tool result (tools return plain values → one JSON text block).
const json = (r: unknown) => JSON.parse((r as ToolResult).content[0].text);

describe('MCP server (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let keys: ApiKeysService;
  let client: Client;

  const call = (name: string, args: Record<string, unknown>, c = client) =>
    c.callTool({ name, arguments: args }) as Promise<ToolResult>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    keys = app.get(ApiKeysService);
  });

  beforeEach(async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    await db.execute(
      sql`truncate products, product_embeddings, api_keys restart identity`,
    );
    await db.insert(products).values([
      {
        sku: 'MB03',
        name: 'Wool parka',
        description: 'Warm winter coat',
        priceCents: 12900,
      },
      { sku: 'MB04', name: 'Wool scarf', priceCents: 2900 },
    ]);
    client = await connectMcpClient(app);
  });

  afterEach(async () => {
    await client.close();
  });

  afterAll(async () => {
    await app.close();
  });

  it('lists exactly the two read-only catalog tools', async () => {
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_product',
      'search_products',
    ]);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it('search_products finds a product by SKU', async () => {
    const res = await call('search_products', { query: 'MB03' });

    expect(res.isError).toBeFalsy();
    expect(json(res).map((p: { sku: string }) => p.sku)).toEqual(['MB03']);
  });

  it('search_products passes maxPriceCents through to the search', async () => {
    const res = await call('search_products', {
      query: 'wool',
      maxPriceCents: 3000,
    });

    expect(json(res).map((p: { sku: string }) => p.sku)).toEqual(['MB04']);
  });

  it('get_product returns the product', async () => {
    const res = await call('get_product', { id: 1 });

    expect(json(res)).toMatchObject({ id: 1, sku: 'MB03', priceCents: 12900 });
  });

  it('get_product: a missing id is an answer, not a tool error', async () => {
    const res = await call('get_product', { id: 999 });

    expect(res.isError).toBeFalsy();
    expect(json(res)).toEqual({ error: 'no product with id 999' });
  });

  it.each([
    ['get_product', { id: -1 }],
    ['get_product', { id: 2147483648 }],
    ['search_products', { query: 'a\0b' }],
    ['search_products', { query: 'coat', maxPriceCents: 2147483648 }],
  ])(
    'rejects invalid arguments before the tool runs: %s %j',
    async (tool, args) => {
      const res = await call(tool, args);

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toMatch(/Input validation error/);
    },
  );

  it('a valid API key is accepted on tool calls', async () => {
    const { key } = await keys.create('e2e');
    const keyed = await connectMcpClient(app, {
      headers: { authorization: `Bearer ${key}` },
    });
    try {
      const res = await call('get_product', { id: 1 }, keyed);
      expect(res.isError).toBeFalsy();
    } finally {
      await keyed.close();
    }
  });

  it('a revoked API key is refused on tool calls', async () => {
    const { key, id } = await keys.create('e2e');
    await keys.revoke(id);
    const keyed = await connectMcpClient(app, {
      headers: { authorization: `Bearer ${key}` },
    });
    try {
      const res = await call('get_product', { id: 1 }, keyed);
      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe('invalid api key');
    } finally {
      await keyed.close();
    }
  });

  // connectMcpClient skips the endpoint's HTTP guards: these go over HTTP.
  describe('HTTP endpoint /mcp', () => {
    const list = () =>
      request(app.getHttpServer())
        .post('/mcp')
        .set('accept', 'application/json, text/event-stream')
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

    it('works without a key (catalog reads are public)', async () => {
      const res = await list().expect(200);
      expect(res.text).toContain('search_products');
    });

    // DNS rebinding / drive-by pages: only local browser origins get in.
    it('refuses browser origins other than localhost', async () => {
      await list().set('origin', 'http://localhost:5173').expect(200);
      await list().set('origin', 'https://evil.example').expect(403);
      await list().set('origin', 'http://localhost.evil.example').expect(403);
    });

    it('a bad key → 401 before MCP runs', async () => {
      await list().set('authorization', 'Bearer cas_nope_nope').expect(401);
    });
  });
});
