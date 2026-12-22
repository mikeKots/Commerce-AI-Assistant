import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppModule } from '../src/app.module.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { products } from '../src/products/products.schema.js';
import { PG_ERROR, violatedConstraint } from '../src/database/pg-errors.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';

// Shape of a product as it arrives over HTTP (dates are JSON strings).
type ProductJson = {
  id: number;
  sku: string;
  name: string;
  priceCents: number;
  description: string | null;
  createdAt: string;
  updatedAt: string;
};

// Returns the rejection reason; fails the test if the promise resolved.
async function catchErr(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
  } catch (err) {
    return err;
  }
  throw new Error('expected promise to reject, but it resolved');
}

describe('Products (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let auth: Record<string, string>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
  });

  beforeEach(async () => {
    // Second guard: check the DB the app is REALLY connected to,
    // not just the env var that global-setup saw.
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    // List FK children explicitly (no CASCADE): a new table referencing
    // products then fails loudly here instead of being wiped silently.
    await db.execute(
      sql`truncate products, product_embeddings, api_keys restart identity`,
    );
    // Writes need a key (global guard); reads stay public.
    const { key } = await app.get(ApiKeysService).create('e2e');
    auth = { Authorization: `Bearer ${key}` };
  });

  afterAll(async () => {
    await app.close();
  });

  // Creates via the real HTTP path, so validation + service + DB all run.
  async function createProduct(
    sku: string,
    extra: Partial<{ name: string; description: string }> = {},
  ): Promise<ProductJson> {
    const res = await request(app.getHttpServer())
      .post('/products')
      .set(auth)
      .send({ sku, name: `Name ${sku}`, priceCents: 100, ...extra })
      .expect(201);
    return res.body as ProductJson;
  }

  // Returns skus in the order the API ranked them — the thing we assert on.
  async function searchSkus(q: string): Promise<string[]> {
    const res = await request(app.getHttpServer())
      .get('/products/search')
      .query({ q }) // supertest URL-encodes: spaces, '-', quotes are safe
      .expect(200);
    return (res.body as ProductJson[]).map((c) => c.sku);
  }

  async function createMany(count: number): Promise<void> {
    for (let i = 1; i <= count; i++) await createProduct(`SKU-${i}`);
  }

  // Follows nextCursor until the end; returns ids grouped by page.
  async function walkPages(limit: number): Promise<number[][]> {
    const pages: number[][] = [];
    let after: number | null = null;
    do {
      const query: Record<string, number> = { limit };
      if (after !== null) query.after = after;

      const res = await request(app.getHttpServer())
        .get('/products')
        .query(query)
        .expect(200);

      const body = res.body as {
        items: ProductJson[];
        nextCursor: number | null;
      };
      pages.push(body.items.map((p) => p.id));
      after = body.nextCursor;
      // Safety net: a broken cursor must fail the test, not hang it.
      if (pages.length > 50) throw new Error('pagination never ended');
    } while (after !== null);
    return pages;
  }

  describe('GET /products (keyset pagination)', () => {
    it('empty table → empty page, no cursor', async () => {
      const res = await request(app.getHttpServer())
        .get('/products')
        .expect(200);
      expect(res.body).toEqual({ items: [], nextCursor: null });
    });

    it.each([
      { rows: 3, limit: 2, pages: [[1, 2], [3]] },
      {
        rows: 4,
        limit: 2,
        pages: [
          [1, 2],
          [3, 4],
        ],
      }, // no empty 3rd page
      { rows: 2, limit: 5, pages: [[1, 2]] },
    ])('$rows rows, limit $limit → $pages', async ({ rows, limit, pages }) => {
      await createMany(rows);
      expect(await walkPages(limit)).toEqual(pages);
    });
  });

  describe('POST /products', () => {
    it('duplicate sku → 409 naming the sku', async () => {
      await createProduct('shoes');

      const res = await request(app.getHttpServer())
        .post('/products')
        .set(auth)
        .send({ sku: 'shoes', name: 'Other', priceCents: 10000 })
        .expect(409);

      expect(res.body.message).toBe('sku "shoes" already exists');
    });
  });

  // Values Postgres can't store: a NUL character, integers over int4.
  describe('input the database would refuse → 400, not 500', () => {
    const valid = { sku: 'a', name: 'b', priceCents: 1 };

    it.each([
      '/products/search?q=a%00b',
      '/products/suggest?q=a%00b',
      '/products/2147483648',
      '/products?after=2147483648',
    ])('GET %s', async (url) => {
      await request(app.getHttpServer()).get(url).expect(400);
    });

    it.each([
      ['sku with NUL', { ...valid, sku: 'a\0b' }],
      ['name with NUL', { ...valid, name: 'a\0b' }],
      ['description with NUL', { ...valid, description: 'a\0b' }],
      ['price over int4', { ...valid, priceCents: 2147483648 }],
    ])('POST %s', async (_, body) => {
      await request(app.getHttpServer())
        .post('/products')
        .set(auth)
        .send(body)
        .expect(400);
    });

    it('the largest int4 still works', async () => {
      await request(app.getHttpServer())
        .post('/products')
        .set(auth)
        .send({ ...valid, priceCents: 2147483647 })
        .expect(201);
      await request(app.getHttpServer())
        .get('/products/2147483647')
        .expect(404);
    });
  });

  describe('DB constraints (writes that bypass zod)', () => {
    it.each([
      {
        rule: 'blank name',
        values: { sku: 'x', name: '   ', priceCents: 1 },
        constraint: 'products_name_not_blank',
      },
      {
        rule: 'negative price',
        values: { sku: 'x', name: 'Valid', priceCents: -1 },
        constraint: 'price_cents_non_negative',
      },
    ])('rejects $rule', async ({ values, constraint }) => {
      const err = await catchErr(db.insert(products).values(values));
      expect(violatedConstraint(err, PG_ERROR.checkViolation)).toBe(constraint);
    });
  });

  describe('GET /products/search', () => {
    it('finds by exact code that stemming would break', async () => {
      await createProduct('BAGS-01', { name: 'Travel Bag' });
      await createProduct('OTHER');
      expect(await searchSkus('BAGS-01')).toEqual(['BAGS-01']);
    });

    it('matches word forms: plural query finds singular name', async () => {
      await createProduct('C1', { name: 'Leather Jacket' });
      expect(await searchSkus('jackets')).toEqual(['C1']);
    });

    // Full-text only (no provider): long shopper queries rarely contain
    // every word of a product, so words are OR-ed and ranked (ESCI eval:
    // nDCG 33.8 with AND → 49.4 with OR).
    it('finds a product that has only some of the query words', async () => {
      await createProduct('C1', { name: 'Wool Coat' });
      expect(await searchSkus('wool coat for cold winter')).toEqual(['C1']);
    });

    it('ranks a product with more of the query words first', async () => {
      // Lower-ranked row first, so id order alone would fail the test.
      await createProduct('SOCKS', { name: 'Wool Socks' });
      await createProduct('COAT', { name: 'Wool Coat' });
      expect(await searchSkus('wool coat')).toEqual(['COAT', 'SOCKS']);
    });

    it.each([['the'], ['http://x.com/a?b=1&c=2'], ['a & b | !c']])(
      'odd query %j → 200, no error',
      async (q) => {
        await searchSkus(q); // asserts 200
      },
    );

    it('ranks name match above description match', async () => {
      // Insert the LOWER-ranked row first: if ranking is removed,
      // the id tie-break returns insertion order and the test fails.
      await createProduct('IN-DESC', {
        name: 'Mug',
        description: 'warm jacket',
      });
      await createProduct('IN-NAME', { name: 'Winter Jacket' });
      expect(await searchSkus('jacket')).toEqual(['IN-NAME', 'IN-DESC']);
    });

    it.each([
      { case: 'missing q', query: {} },
      { case: 'blank q', query: { q: '   ' } },
      { case: 'q too long', query: { q: 'x'.repeat(201) } },
      { case: 'limit 0', query: { q: 'a', limit: 0 } },
    ])('$case → 400', async ({ query }) => {
      await request(app.getHttpServer())
        .get('/products/search')
        .query(query)
        .expect(400);
    });

    it('no match → 200 with empty array, not 404', async () => {
      await createProduct('anotherTest1');
      expect(await searchSkus('zzzz')).toEqual([]);
    });

    it('never exposes internal columns', async () => {
      const created = await createProduct('anotherTest1');
      const server = app.getHttpServer();

      const bodies = [
        created,
        (await request(server).get(`/products/${created.id}`)).body,
        (await request(server).get('/products')).body.items[0],
        (
          await request(server)
            .get('/products/search')
            .query({ q: 'anotherTest1' })
        ).body[0],
      ];
      for (const body of bodies) {
        expect(body).toBeDefined(); // every endpoint returned a product
        expect(body).not.toHaveProperty('search');
      }
    });
  });

  it('full lifecycle: create → read → patch → delete → 404', async () => {
    const server = app.getHttpServer();
    const created = await createProduct('bag');

    const got = await request(server)
      .get(`/products/${created.id}`)
      .expect(200);
    expect(got.body).toEqual(created);

    const patched = await request(server)
      .patch(`/products/${created.id}`)
      .set(auth)
      .send({ priceCents: 2500 })
      .expect(200);
    const updated = patched.body as ProductJson;
    expect(updated).toEqual({
      ...created,
      priceCents: 2500,
      updatedAt: updated.updatedAt, // checked separately below
    });
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(
      new Date(created.updatedAt).getTime(),
    );

    await request(server)
      .delete(`/products/${created.id}`)
      .set(auth)
      .expect(204);
    await request(server).get(`/products/${created.id}`).expect(404);
    await request(server)
      .delete(`/products/${created.id}`)
      .set(auth)
      .expect(404);
  });
});
