import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { products } from '../src/products/products.schema.js';

describe('GET /products/suggest (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;

  const suggest = (q: string, limit?: number) =>
    request(app.getHttpServer())
      .get('/products/suggest')
      .query(limit === undefined ? { q } : { q, limit });
  const skus = (body: { sku: string }[]) => body.map((p) => p.sku);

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
      sql`truncate products, product_embeddings restart identity`,
    );
    await db.insert(products).values([
      { sku: 'MB03', name: 'Wool parka', priceCents: 1000 },
      { sku: 'RS-01', name: 'Running shoes', priceCents: 1000 },
      { sku: 'TY-205', name: 'Winter tyre 205/55 R16', priceCents: 1000 },
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  it('finds a product from a word prefix', async () => {
    const res = await suggest('runni').expect(200);
    expect(skus(res.body)).toEqual(['RS-01']);
  });

  it('tolerates a typo', async () => {
    const res = await suggest('parca').expect(200);
    expect(skus(res.body)).toEqual(['MB03']);
  });

  it('matches SKU prefix case-insensitively, first', async () => {
    // "mb0" alone would not match the name; a name match must rank after.
    await db
      .insert(products)
      .values({ sku: 'X-1', name: 'MB0 cable', priceCents: 1000 });

    const res = await suggest('mb0').expect(200);
    expect(skus(res.body)).toEqual(['MB03', 'X-1']);
  });

  it('a product matching both SKU and name is listed once', async () => {
    await db
      .insert(products)
      .values({ sku: 'PARKA-9', name: 'Parka for kids', priceCents: 1000 });

    const res = await suggest('parka').expect(200);
    expect(skus(res.body)).toEqual(['PARKA-9', 'MB03']);
  });

  it.each([['%%'], ['__'], ['%'], ["'"]])(
    'treats LIKE wildcards and quotes literally: %j',
    async (q) => {
      const res = await suggest(q).expect(200);
      expect(res.body).toEqual([]);
    },
  );

  it.each([['шини'], ['轮胎'], ['टायर']])(
    'non-Latin input does not error: %s',
    async (q) => {
      await suggest(q).expect(200);
    },
  );

  it('returns public columns only', async () => {
    const res = await suggest('parka').expect(200);
    expect(Object.keys(res.body[0]).sort()).toEqual(
      [
        'attributes',
        'createdAt',
        'currency',
        'description',
        'id',
        'imageUrl',
        'inStock',
        'name',
        'priceCents',
        'sku',
        'source',
        'updatedAt',
        'url',
      ].sort(),
    );
  });

  it('limit caps results, default 5', async () => {
    await db.insert(products).values(
      Array.from({ length: 12 }, (_, i) => ({
        sku: `P-${i}`,
        name: `Parka model ${i}`,
        priceCents: 1000,
      })),
    );

    expect((await suggest('parka').expect(200)).body).toHaveLength(5);
    expect((await suggest('parka', 10).expect(200)).body).toHaveLength(10);
    await suggest('parka', 11).expect(400);
  });

  it.each([[''], ['   ']])('empty q %j → 400', async (q) => {
    await suggest(q).expect(400);
  });
});
