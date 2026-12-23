import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AppModule } from '../src/app.module.js';
import { ApiKeysService } from '../src/auth/api-keys.service.js';
import type {
  CatalogSource,
  SourcePage,
  SourceProduct,
} from '../src/catalog/catalog-source.js';
import { CatalogSync } from '../src/catalog/catalog-sync.js';
import { CatalogModule } from '../src/catalog/catalog.module.js';
import { envSchema } from '../src/config/env.schema.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { LockStoreModule } from '../src/locks/lock-store.module.js';
import { ConfigModule } from '@nestjs/config';
import { LocksModule } from '@nestjs/locks';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { DRIZZLE } from '../src/database/database.constants.js';
import { products } from '../src/products/products.schema.js';

const product = (
  sku: string,
  over: Partial<SourceProduct> = {},
): SourceProduct => ({
  sku,
  name: `Product ${sku}`,
  description: 'Warm',
  attributes: null,
  priceCents: 1000,
  currency: 'USD',
  url: `https://shop.test/${sku}.html`,
  imageUrl: null,
  inStock: true,
  variantSkus: [],
  ...over,
});

// A store that answers with these pages; an Error breaks the read there.
const store = (...pages: (Partial<SourcePage> | Error)[]): CatalogSource => ({
  name: 'magento',
  async *pages() {
    const total = pages.reduce(
      (n, p) => n + (p instanceof Error ? 0 : (p.products?.length ?? 0)),
      0,
    );
    for (const p of pages) {
      if (p instanceof Error) throw p;
      yield await Promise.resolve({ products: [], skipped: [], total, ...p });
    }
  },
});
const ofSkus = (...skus: string[]) => ({
  products: skus.map((s) => product(s)),
});

describe('Catalog sync (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let sync: CatalogSync;

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    sync = app.get(CatalogSync, { strict: false });
  });
  afterAll(async () => {
    await app.close();
    vi.restoreAllMocks();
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
  });

  const skus = async () =>
    (await db.select({ sku: products.sku }).from(products))
      .map((r) => r.sku)
      .sort();

  it('imports every page; a second run writes nothing', async () => {
    const source = store(ofSkus('A', 'B'), ofSkus('C'));
    expect(await sync.sync(source)).toEqual({
      read: 3,
      written: 3,
      skipped: 0,
      deleted: 0,
    });
    expect(await sync.sync(source)).toMatchObject({ read: 3, written: 0 });
    const res = await request(app.getHttpServer()).get('/products').expect(200);
    expect(res.body.items[0]).toMatchObject({
      sku: 'A',
      currency: 'USD',
      url: 'https://shop.test/A.html',
      inStock: true,
      source: 'magento',
    });
    expect(res.body.items[0]).not.toHaveProperty('variantSkus');
  });

  it.each([
    ['name', { name: 'New' }],
    ['description to nothing', { description: null }],
    ['attributes', { attributes: 'Color: Red' }],
    ['price', { priceCents: 1 }],
    ['currency', { currency: 'EUR' }],
    ['url', { url: null }],
    ['image', { imageUrl: 'https://shop.test/a.jpg' }],
    ['stock', { inStock: false }],
    ['variants', { variantSkus: ['a-1'] }],
  ])('a changed %s updates only that product', async (_, change) => {
    await sync.sync(store(ofSkus('A', 'B')));
    const result = await sync.sync(
      store({ products: [product('A', change), product('B')] }),
    );
    expect(result.written).toBe(1);
    const [row] = await db
      .select()
      .from(products)
      .where(sql`sku = 'A'`);
    expect(row).toMatchObject(change);
  });

  it('deletes what left the store, never manual products', async () => {
    await db
      .insert(products)
      .values({ sku: 'MINE', name: 'Manual', priceCents: 1 });
    await sync.sync(store(ofSkus('A', 'B', 'C')));
    expect(await sync.sync(store(ofSkus('A', 'B')))).toMatchObject({
      deleted: 1,
    });
    expect(await skus()).toEqual(['A', 'B', 'MINE']);
  });

  it('does not take over a manual product with the same SKU', async () => {
    await db
      .insert(products)
      .values({ sku: 'A', name: 'Manual', priceCents: 1 });
    await sync.sync(store(ofSkus('A')));
    const [row] = await db.select().from(products);
    expect(row).toMatchObject({ name: 'Manual', source: 'manual' });
  });

  describe('keeps products when the import looks wrong', () => {
    beforeEach(() => sync.sync(store(ofSkus('A', 'B', 'C', 'D'))));

    it.each([
      ['the store returned nothing', store({})],
      [
        'fewer products than the store reports',
        store({ ...ofSkus('A', 'B', 'C'), total: 4 }),
      ],
      [
        'the same product twice, another missed',
        store(ofSkus('A', 'B'), ofSkus('B', 'C')),
      ],
      ['more than half would go', store(ofSkus('A'))],
    ])('%s', async (_, source) => {
      const result = await sync.sync(source);
      expect(result.deleted).toBe(0);
      expect(result.deletionSkipped).toBeTruthy();
      expect(await skus()).toEqual(['A', 'B', 'C', 'D']);
    });

    it('a read that breaks half-way', async () => {
      await expect(
        sync.sync(store(ofSkus('A'), new Error('down'))),
      ).rejects.toThrow('down');
      expect(await skus()).toEqual(['A', 'B', 'C', 'D']);
    });

    it('a product the store has but we cannot store', async () => {
      const result = await sync.sync(
        store({ ...ofSkus('A', 'B', 'C'), skipped: ['D'], total: 4 }),
      );
      expect(result).toMatchObject({ deleted: 0, skipped: 1 });
      expect(await skus()).toEqual(['A', 'B', 'C', 'D']);
    });

    it('...but still deletes one that really left', async () => {
      const result = await sync.sync(
        store({ ...ofSkus('A', 'B'), skipped: ['D'], total: 3 }),
      );
      expect(result.deleted).toBe(1);
      expect(await skus()).toEqual(['A', 'B', 'D']);
    });

    it('--force allows deleting more than half, nothing else', async () => {
      await sync.sync(store({}), true);
      expect(await skus()).toHaveLength(4);
      await sync.sync(store({ ...ofSkus('A'), total: 9 }), true);
      expect(await skus()).toHaveLength(4);
      await sync.sync(store(ofSkus('A')), true);
      expect(await skus()).toEqual(['A']);
    });
  });

  it('an exact variant SKU finds its parent first; a partial one does not', async () => {
    await sync.sync(
      store({
        products: [
          product('X1', {
            name: 'WSH12 28 Red',
            description: 'wsh12-28-red-xl',
          }),
          product('WSH12', { variantSkus: ['wsh12-28-red'] }),
        ],
      }),
    );
    const search = async (q: string) =>
      (
        await request(app.getHttpServer())
          .get('/products/search')
          .query({ q })
          .expect(200)
      ).body.map((p: { sku: string }) => p.sku);
    expect((await search('WSH12-28-Red'))[0]).toBe('WSH12');
    await db.execute(sql`delete from products where sku = 'X1'`);
    expect(await search('28-Red')).toEqual([]);
  });

  it('finds a product by its attributes', async () => {
    await sync.sync(
      store({
        products: [product('A', { attributes: 'Color: Purple' }), product('B')],
      }),
    );
    const res = await request(app.getHttpServer())
      .get('/products/search?q=purple')
      .expect(200);
    expect(res.body.map((p: { sku: string }) => p.sku)).toEqual(['A']);
  });

  describe('schedule', () => {
    const isScheduled = async (env: Record<string, string>) => {
      const before = { ...process.env };
      Object.assign(process.env, env); // read by ConfigModule.forRoot()
      try {
        const m = await Test.createTestingModule({
          imports: [
            ConfigModule.forRoot({
              isGlobal: true,
              validationSchema: envSchema,
            }),
            DatabaseModule,
            ScheduleModule.forRoot(),
            LocksModule.forRoot(),
            LockStoreModule,
            CatalogModule,
          ],
        }).compile();
        await m.init();
        const found = m
          .get(SchedulerRegistry)
          .doesExist('cron', 'catalog-sync');
        await m.close();
        return found;
      } finally {
        process.env = before;
      }
    };
    const on = {
      MAGENTO_URL: 'https://shop.test',
      CATALOG_SYNC_CRON: '0 3 * * *',
    };

    it.each([
      ['store + cron', on, true],
      ['no store', { ...on, MAGENTO_URL: '' }, false],
      ['empty cron', { ...on, CATALOG_SYNC_CRON: '' }, false],
    ])('%s', async (_, env, expected) => {
      expect(await isScheduled(env)).toBe(expected);
    });
  });

  it('imported products are read-only over the API → 409', async () => {
    await sync.sync(store(ofSkus('A')));
    const { key } = await app.get(ApiKeysService).create('e2e');
    const auth = { Authorization: `Bearer ${key}` };
    const server = app.getHttpServer();
    await request(server)
      .patch('/products/1')
      .set(auth)
      .send({ name: 'X' })
      .expect(409);
    await request(server).delete('/products/1').set(auth).expect(409);
    await request(server).delete('/products/99').set(auth).expect(404);
    expect(await skus()).toEqual(['A']);
  });
});
