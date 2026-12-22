import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { AiModule } from '@nestjs/ai';
import { FakeEmbeddingModel } from '@nestjs/ai/testing';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { envSchema } from '../src/config/env.schema.js';
import { DRIZZLE, PG_POOL } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { productEmbeddings } from '../src/embeddings/product-embeddings.schema.js';
import { QueryEmbeddingCache } from '../src/embeddings/query-embedding-cache.js';
import { products } from '../src/products/products.schema.js';
import { ProductsModule } from '../src/products/products.module.js';
import { ProductsService } from '../src/products/products.service.js';

// Real model id + size: rows go through the real partial HNSW index cast.
const MODEL = 'nomic-embed-text';
const DIMS = 768;

// Unit vector along axis `i`, optionally tilted toward axis `j`.
// Lets a test say exactly which product is nearest to the query.
function axis(i: number, j?: number, tilt = 0): number[] {
  const v = Array.from({ length: DIMS }, () => 0);
  v[i] = 1;
  if (j !== undefined) v[j] = tilt;
  return v;
}

// Deterministic pseudo-random positive vector (LCG). Realistic spread for
// HNSW: near-identical vectors (axis + tiny tilt) build a graph where some
// nodes are unreachable, so a scan returns fewer rows whatever ef_search is.
function spread(seed: number): number[] {
  let x = seed + 1;
  return Array.from({ length: DIMS }, () => {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    return x / 2 ** 31 + 0.01;
  });
}

// Normalized (lowercase) query text → vector the fake provider returns.
// 'boom' = provider error, 'hang' = provider accepts the call, never answers.
const QUERY_VECTORS: Record<string, number[]> = {
  'keep me warm': axis(0),
  blue: axis(0),
  zzz: axis(0),
  mb03: axis(5),
  budget: spread(0),
};

interface CapturedQuery {
  query: string;
  params: unknown[];
}

// Builds the products stack like AppModule, with a fake embedding model.
// The pool disables seq scans / sorts: with a handful of rows the planner
// rightly prefers a plain sort over HNSW, but production has thousands of
// rows. This makes every test run the HNSW path that production runs
// (so ef_search matters), and lets EXPLAIN prove the index is usable.
async function createModule(opts: {
  fake?: FakeEmbeddingModel;
  captured?: CapturedQuery[];
}) {
  return (
    Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
        DatabaseModule,
        ...(opts.fake
          ? [
              AiModule.forRoot({
                isGlobal: true,
                embeddingModels: {
                  default: { model: opts.fake, retry: false },
                },
              }),
            ]
          : []),
        ProductsModule,
      ],
    })
      .overrideProvider(PG_POOL)
      .useFactory({
        inject: [ConfigService],
        factory: (config: ConfigService) =>
          new Pool({
            connectionString: config.get<string>('DATABASE_URL'),
            options:
              '-c enable_seqscan=off -c enable_bitmapscan=off -c enable_sort=off',
          }),
      })
      .overrideProvider(DRIZZLE)
      .useFactory({
        inject: [PG_POOL],
        factory: (pool: Pool) =>
          drizzle({
            client: pool,
            logger: {
              logQuery: (query, params) =>
                opts.captured?.push({ query, params }),
            },
          }),
      })
      .compile()
      // init: the usage meter reads today's spend, else the spend cap refuses
      // every paid embed (fail closed) and search silently goes full-text.
      .then((m) => m.init())
  );
}

async function resetDb(db: NodePgDatabase) {
  const { rows } = await db.execute<{ name: string }>(
    sql`select current_database() as name`,
  );
  if (!rows[0].name.endsWith('_test')) {
    throw new Error(`refusing to truncate "${rows[0].name}"`);
  }
  await db.execute(sql`truncate products, product_embeddings restart identity`);
}

describe('ProductsService.search hybrid (e2e)', () => {
  let moduleRef: TestingModule;
  let db: NodePgDatabase;
  let service: ProductsService;
  let fake: FakeEmbeddingModel;
  const captured: CapturedQuery[] = [];

  async function addProduct(
    sku: string,
    name: string,
    vector?: number[],
    model = MODEL,
    priceCents = 1000,
  ): Promise<number> {
    const [{ id }] = await db
      .insert(products)
      .values({ sku, name, priceCents })
      .returning({ id: products.id });
    if (vector) {
      await db
        .insert(productEmbeddings)
        .values({ productId: id, model, contentHash: 'x', embedding: vector });
    }
    return id;
  }

  const skus = (rows: { sku: string }[]) => rows.map((r) => r.sku);

  beforeAll(async () => {
    fake = new FakeEmbeddingModel(
      (call) => {
        // Vectors are keyed by the raw query; the prefix is asserted separately.
        const q = call.values[0].replace(/^search_query: /, '');
        if (q === 'boom') return new Error('provider down');
        if (q === 'hang') return { embeddings: [axis(0)], delay: 20_000 };
        const vector = QUERY_VECTORS[q];
        if (!vector) throw new Error(`test: no vector for "${q}"`);
        return { embeddings: [vector] };
      },
      { provider: 'fake.embedding', modelId: MODEL },
    );
    // Test vectors are axis-aligned (distance 0 or ~1), so the built-in
    // nomic threshold (0.39) would drop them; 1.99 = effectively off.
    process.env.VECTOR_MAX_DISTANCE = '1.99';
    try {
      moduleRef = await createModule({ fake, captured });
    } finally {
      process.env.VECTOR_MAX_DISTANCE = '';
    }
    db = moduleRef.get(DRIZZLE);
    service = moduleRef.get(ProductsService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  beforeEach(async () => {
    await resetDb(db);
    fake.calls.length = 0;
    captured.length = 0;
    // Each test counts provider calls from zero.
    moduleRef.get(QueryEmbeddingCache).clear();
  });

  it('suggest never calls the embedding provider', async () => {
    await addProduct('COAT-1', 'Wool Coat', axis(0));

    expect(skus(await service.suggest('wool', 5))).toEqual(['COAT-1']);
    expect(fake.calls).toHaveLength(0);
  });

  describe('query embedding cache', () => {
    it('same query twice embeds once (trimmed, case and spaces ignored)', async () => {
      await service.search('Keep  me warm', 10);
      await service.search('  keep me WARM ', 10);

      expect(fake.calls.map((c) => c.values)).toEqual([
        ['search_query: keep me warm'],
      ]);
    });

    it('a cached query still returns vector matches', async () => {
      await addProduct('COAT-1', 'Wool Coat', axis(0));
      await service.search('keep me warm', 10);

      expect(skus(await service.search('keep me warm', 10))).toEqual([
        'COAT-1',
      ]);
      expect(fake.calls).toHaveLength(1);
    });

    it('provider error is not cached', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      try {
        await service.search('boom', 10);
        await service.search('boom', 10);
      } finally {
        warn.mockRestore();
      }

      expect(fake.calls).toHaveLength(2);
    });
  });

  describe('relevance threshold (VECTOR_MAX_DISTANCE)', () => {
    let thresholded: ProductsService;
    let thresholdModule: TestingModule;

    beforeAll(async () => {
      // Read once when the service is built; restored right after.
      process.env.VECTOR_MAX_DISTANCE = '0.5';
      try {
        thresholdModule = await createModule({ fake });
      } finally {
        process.env.VECTOR_MAX_DISTANCE = '';
      }
      thresholded = thresholdModule.get(ProductsService);
    });

    afterAll(async () => {
      await thresholdModule.close();
    });

    // Query 'zzz' = axis(0). Cosine distance: axis(0) → 0, axis(1) → 1.
    it('drops vector matches beyond VECTOR_MAX_DISTANCE', async () => {
      await addProduct('NEAR', 'Steel Pan', axis(0));
      await addProduct('FAR', 'Wool Hat', axis(1));

      expect(skus(await thresholded.search('zzz', 10))).toEqual(['NEAR']);
    });

    it('keeps a match exactly at the threshold', async () => {
      // tilt √3 → cos = 1/2 → distance exactly 0.5
      await addProduct('EDGE', 'Steel Pan', axis(0, 1, Math.sqrt(3)));

      expect(skus(await thresholded.search('zzz', 10))).toEqual(['EDGE']);
    });

    it('keeps full-text matches whatever their vector distance', async () => {
      await addProduct('MUG-1', 'Blue Mug', axis(1));

      expect(skus(await thresholded.search('blue', 10))).toEqual(['MUG-1']);
    });

    it('model with no embeddings yet still returns full-text matches', async () => {
      await addProduct('MUG-2', 'Blue Mug');

      expect(skus(await thresholded.search('blue', 10))).toEqual(['MUG-2']);
    });
  });

  it('threshold effectively off (1.99) → far vectors still returned', async () => {
    await addProduct('NEAR', 'Steel Pan', axis(0));
    await addProduct('FAR', 'Wool Hat', axis(1));

    expect(skus(await service.search('zzz', 10))).toEqual(['NEAR', 'FAR']);
  });

  it('without VECTOR_MAX_DISTANCE the calibrated nomic value (0.39) applies', async () => {
    const builtIn = await createModule({ fake });
    try {
      // tilt 0.9 → cos 0.743 → distance 0.257 (kept); axis(1) → 1 (dropped)
      await addProduct('NEAR', 'Steel Pan', axis(0, 1, 0.9));
      await addProduct('FAR', 'Wool Hat', axis(1));

      expect(
        skus(await builtIn.get(ProductsService).search('zzz', 10)),
      ).toEqual(['NEAR']);
    } finally {
      await builtIn.close();
    }
  });

  it('finds by meaning when full-text has no match', async () => {
    await addProduct('PAN-1', 'Steel Pan', axis(1));
    await addProduct('COAT-1', 'Wool Coat', axis(0, 1, 0.1));

    const rows = await service.search('keep me warm', 10);

    // No word overlap → only the vector list; nearest to the query first.
    expect(skus(rows)).toEqual(['COAT-1', 'PAN-1']);
  });

  it('finds an exact SKU that has no embedding (full-text only list)', async () => {
    await addProduct('COAT-1', 'Wool Coat', axis(0));
    await addProduct('MB03', 'Leather Briefcase'); // never indexed

    const rows = await service.search('MB03', 10);

    // full outer join: a row present in only one list still comes back.
    // COAT-1 is vec #1, MB03 is fts #1: both score 1/61, but the exact SKU wins.
    expect(skus(rows)).toEqual(['MB03', 'COAT-1']);
  });

  it('an exact SKU match ranks first whatever the case, above a both-lists match', async () => {
    // COAT-1 is in both lists (name has "mb03", vector near); MB03 only fts.
    await addProduct('COAT-1', 'Coat like MB03', axis(5));
    await addProduct('MB03', 'Leather Briefcase');

    expect(skus(await service.search('mb03', 10))).toEqual(['MB03', 'COAT-1']);
  });

  it('ranks a product found by both lists above products found by one', async () => {
    // Ids decide the order of `IN (...)`: the winner gets a later id, so a
    // missing "restore RRF order" step would put RED-1 first.
    await addProduct('RED-1', 'Red Kettle', axis(0)); //          vec #1
    await addProduct('BLUE-1', 'Blue Kettle', axis(0, 1, 0.5)); // vec #2 + fts #1
    await addProduct('BLUE-2', 'Blue Cup'); //                     fts #2

    const rows = await service.search('blue', 10);

    // BLUE-1: 1/61 + 1/62 > RED-1: 1/61 > BLUE-2: 1/62
    expect(skus(rows)).toEqual(['BLUE-1', 'RED-1', 'BLUE-2']);
  });

  it('only compares against vectors of the configured model', async () => {
    await addProduct('NOMIC-1', 'Steel Pan', axis(0));
    // Same product space, other model and size: must be invisible here
    // (without the WHERE the 1024 → 768 cast would also throw).
    await addProduct('VOYAGE-1', 'Iron Pot', Array(1024).fill(1), 'voyage-4');

    const rows = await service.search('zzz', 10);

    expect(skus(rows)).toEqual(['NOMIC-1']);
  });

  it('orders equal vector distances by id and respects limit', async () => {
    for (const sku of ['A', 'B', 'C']) await addProduct(sku, 'Thing', axis(0));

    const rows = await service.search('zzz', 2);

    expect(skus(rows)).toEqual(['A', 'B']);
  });

  it('returns all vector candidates even past the HNSW default ef_search (40)', async () => {
    for (let i = 0; i < 45; i++) {
      await addProduct(`P-${i}`, 'Thing', spread(i));
    }

    const rows = await service.search('zzz', 50);

    // Without SET LOCAL hnsw.ef_search the index scan stops at 40 rows.
    expect(rows).toHaveLength(45);
  });

  describe('maxPriceCents (budget)', () => {
    it('finds a cheap match even when every nearer vector is over budget', async () => {
      // 60 expensive products all nearer to the query than the one cheap
      // product: more than ef_search (50) rows to skip before reaching it.
      for (let i = 1; i <= 60; i++) {
        await addProduct(`EXP-${i}`, 'Thing', spread(i), MODEL, 100_000);
      }
      await addProduct('CHEAP', 'Thing', axis(DIMS - 1), MODEL, 900);

      // Without iterative scan: the 50 nearest are all filtered out → [].
      expect(skus(await service.search('budget', 5, 1000))).toEqual(['CHEAP']);
    });

    it('filters the full-text list too, inclusive of the limit', async () => {
      await addProduct('MB03', 'Cheap MB03', undefined, MODEL, 1000);
      await addProduct('MB03-X', 'Pricey MB03', undefined, MODEL, 1001);

      expect(skus(await service.search('MB03', 10, 1000))).toEqual(['MB03']);
      expect(await service.search('MB03', 10)).toHaveLength(2); // no budget
    });
  });

  it('sends the nomic query prefix to the provider', async () => {
    await service.search('zzz', 10);

    expect(fake.lastCall?.values).toEqual(['search_query: zzz']);
  });

  it('embeds the search text as a Voyage "query", not a "document"', async () => {
    await service.search('zzz', 10);

    expect(fake.calls).toHaveLength(1);
    expect(fake.lastCall?.options.providerOptions).toEqual({
      voyage: { inputType: 'query' },
    });
  });

  it('uses the partial HNSW index for the vector list', async () => {
    await addProduct('NOMIC-1', 'Steel Pan', axis(0));
    await service.search('zzz', 10);

    const hybrid = captured.find((c) => c.query.includes('with fts as'));
    expect(hybrid).toBeDefined();

    // Same pool → same planner settings (seq scan / sort off) as the search.
    const pool = moduleRef.get<Pool>(PG_POOL, { strict: false });
    const { rows } = await pool.query<{ 'QUERY PLAN': unknown }>(
      `explain (format json) ${hybrid!.query}`,
      hybrid!.params,
    );
    // A changed cast or WHERE no longer matches the index expression/predicate.
    expect(JSON.stringify(rows[0]['QUERY PLAN'])).toContain(
      'product_embeddings_nomic_embed_text_hnsw',
    );
  });

  it('suggest takes the nearest names from the GiST index (no sort of all matches)', async () => {
    await addProduct('PAN-1', 'Steel Pan');
    await service.suggest('steel', 5);

    const byName = captured.find((c) => c.query.includes('<<->'));
    expect(byName).toBeDefined();
    const pool = moduleRef.get<Pool>(PG_POOL, { strict: false });
    const client = await pool.connect();
    try {
      // Same threshold as the service: <% is part of the query.
      await client.query('begin');
      await client.query('set local pg_trgm.word_similarity_threshold = 0.5');
      const { rows } = await client.query<{ 'QUERY PLAN': unknown }>(
        `explain (format json) ${byName!.query}`,
        byName!.params,
      );
      // 100k ESCI eval: KNN index scan 0.5–23 ms vs 60–960 ms sorting
      // every GIN match of a common word ("black", "bl").
      const plan = JSON.stringify(rows[0]['QUERY PLAN']);
      expect(plan).toContain('"Index Name":"products_name_trgm_gist"');
      expect(plan).toContain('"Node Type":"Index Scan"');
      expect(plan).not.toMatch(/"Node Type":"(Incremental )?Sort"/);
    } finally {
      await client.query('rollback');
      client.release();
    }
  });

  it('falls back to full-text when the provider fails, and warns', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn');
    try {
      await addProduct('BOOM-1', 'Boom Box', axis(0));
      await addProduct('PAN-1', 'Steel Pan', axis(0)); // vector-only: must be absent

      const rows = await service.search('boom', 10);

      expect(skus(rows)).toEqual(['BOOM-1']);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('full-text fallback'),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('falls back to full-text within seconds when the provider hangs', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      await addProduct('HANG-1', 'Hang Glider', axis(0));
      await addProduct('PAN-1', 'Steel Pan', axis(0)); // vector-only: must be absent

      const start = Date.now();
      const rows = await service.search('hang', 10);

      expect(skus(rows)).toEqual(['HANG-1']);
      expect(Date.now() - start).toBeLessThan(4000);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('ProductsService.search without a provider (e2e)', () => {
  let moduleRef: TestingModule;
  let db: NodePgDatabase;
  let service: ProductsService;

  beforeAll(async () => {
    moduleRef = await createModule({});
    db = moduleRef.get(DRIZZLE);
    service = moduleRef.get(ProductsService);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  beforeEach(async () => {
    await resetDb(db);
  });

  it('uses full-text only and ignores stored vectors', async () => {
    const [coat] = await db
      .insert(products)
      .values({ sku: 'COAT-1', name: 'Wool Coat', priceCents: 1000 })
      .returning({ id: products.id });
    await db.insert(productEmbeddings).values({
      productId: coat.id,
      model: MODEL,
      contentHash: 'x',
      embedding: axis(0),
    });

    await expect(service.search('keep me warm', 10)).resolves.toEqual([]);
    expect(skus(await service.search('coat', 10))).toEqual(['COAT-1']);
  });

  it('applies maxPriceCents in the full-text-only path', async () => {
    await db.insert(products).values([
      { sku: 'COAT-1', name: 'Wool Coat', priceCents: 5000 },
      { sku: 'COAT-2', name: 'Down Coat', priceCents: 20000 },
    ]);

    expect(skus(await service.search('coat', 10, 5000))).toEqual(['COAT-1']);
  });

  const skus = (rows: { sku: string }[]) => rows.map((r) => r.sku);
});
