import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { AiModule } from '@nestjs/ai';
import type { AiModuleOptions } from '@nestjs/ai';
import { FakeEmbeddingModel, FakeModel } from '@nestjs/ai/testing';
import type { FakeEmbeddingModelCall } from '@nestjs/ai/testing';
import { ConfigModule } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { envSchema } from '../src/config/env.schema.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import {
  contentHash,
  EmbeddingsIndexer,
  embeddingText,
} from '../src/embeddings/embeddings-indexer.js';
import { EmbeddingsModule } from '../src/embeddings/embeddings.module.js';
import { formatDocument } from '../src/embeddings/model-format.js';
import { productEmbeddings } from '../src/embeddings/product-embeddings.schema.js';
import { products } from '../src/products/products.schema.js';

// Real model id + size, so rows go through the real partial HNSW index cast.
const MODEL = 'nomic-embed-text';
const DIMS = 768;

// Deterministic, non-zero vector per text (cosine needs non-zero vectors).
function vectorFor(text: string): number[] {
  return Array.from({ length: DIMS }, (_, i) => ((text.length + i) % 7) + 1);
}

// Builds the module like AppModule does, but with fake models
// (or without AiModule at all, like an app with no provider configured).
async function createModule(ai?: AiModuleOptions) {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
      DatabaseModule,
      ...(ai ? [AiModule.forRoot({ isGlobal: true, ...ai })] : []),
      EmbeddingsModule,
    ],
  }).compile();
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

function seed(db: NodePgDatabase, count: number) {
  return db
    .insert(products)
    .values(
      Array.from({ length: count }, (_, i) => ({
        sku: `SKU-${i + 1}`,
        name: `Product ${i + 1}`,
        description: `Description of product ${i + 1}`,
        priceCents: 1000,
      })),
    )
    .returning({ id: products.id });
}

describe('EmbeddingsIndexer (e2e)', () => {
  describe('with a provider', () => {
    let moduleRef: TestingModule;
    let db: NodePgDatabase;
    let indexer: EmbeddingsIndexer;
    let fake: FakeEmbeddingModel;
    // Lets one test make the provider fail for specific calls.
    let failWhen: ((call: FakeEmbeddingModelCall) => boolean) | undefined;

    beforeAll(async () => {
      fake = new FakeEmbeddingModel(
        (call) =>
          failWhen?.(call)
            ? new Error('provider down')
            : { embeddings: call.values.map(vectorFor) },
        { provider: 'fake.embedding', modelId: MODEL },
      );
      moduleRef = await createModule({
        embeddingModels: { default: { model: fake, retry: false } },
      });
      db = moduleRef.get(DRIZZLE);
      indexer = moduleRef.get(EmbeddingsIndexer);
    });

    afterAll(async () => {
      await moduleRef.close();
    });

    beforeEach(async () => {
      await resetDb(db);
      fake.calls.length = 0;
      failWhen = undefined;
    });

    it('embeds every product on the first run and stores model, hash and vector', async () => {
      await seed(db, 3);

      await expect(indexer.reindex()).resolves.toEqual({
        model: MODEL,
        total: 3,
        embedded: 3,
        unchanged: 0,
      });

      const rows = await db
        .select({
          productId: productEmbeddings.productId,
          model: productEmbeddings.model,
          contentHash: productEmbeddings.contentHash,
          dims: sql<number>`vector_dims(${productEmbeddings.embedding})`,
        })
        .from(productEmbeddings)
        .orderBy(productEmbeddings.productId);
      const text = embeddingText({
        name: 'Product 1',
        description: 'Description of product 1',
      });
      expect(rows).toHaveLength(3);
      expect(rows[0]).toEqual({
        productId: 1,
        model: MODEL,
        contentHash: contentHash(formatDocument(MODEL, text)),
        dims: DIMS,
      });
    });

    it('embeds name and description, not the sku', async () => {
      await seed(db, 1);

      await indexer.reindex();

      expect(fake.calls[0].values).toEqual([
        'search_document: Product 1\n\nDescription of product 1',
      ]);
    });

    it('embeds the name alone when there is no description', async () => {
      await db
        .insert(products)
        .values({ sku: 'NO-DESC', name: 'Plain Mug', priceCents: 500 });

      await indexer.reindex();

      expect(fake.calls[0].values).toEqual(['search_document: Plain Mug']);
    });

    it('embeds documents with the nomic document prefix', async () => {
      await seed(db, 3);

      await indexer.reindex();

      const values = fake.calls.flatMap((c) => c.values);
      expect(values).toHaveLength(3);
      for (const v of values) expect(v).toMatch(/^search_document: /);
    });

    it('formatting change re-embeds (hash of unformatted text is stale)', async () => {
      const [p] = await seed(db, 1);
      // Row as written before per-model formatting existed.
      const oldText = 'Product 1\n\nDescription of product 1';
      await db.insert(productEmbeddings).values({
        productId: p.id,
        model: MODEL,
        contentHash: contentHash(oldText),
        embedding: vectorFor(oldText),
      });

      await expect(indexer.reindex()).resolves.toMatchObject({
        embedded: 1,
        unchanged: 0,
      });
    });

    it('asks the provider for document embeddings', async () => {
      await seed(db, 1);

      await indexer.reindex();

      expect(fake.calls[0].options.providerOptions).toMatchObject({
        voyage: { inputType: 'document' },
      });
    });

    it('skips unchanged products on the next run without calling the provider', async () => {
      await seed(db, 3);
      await indexer.reindex();
      fake.calls.length = 0;

      await expect(indexer.reindex()).resolves.toEqual({
        model: MODEL,
        total: 3,
        embedded: 0,
        unchanged: 3,
      });
      expect(fake.calls).toHaveLength(0);
    });

    it('re-embeds only the product whose text changed', async () => {
      await seed(db, 3);
      await indexer.reindex();
      fake.calls.length = 0;
      await db
        .update(products)
        .set({ description: 'New description' })
        .where(eq(products.id, 2));

      await expect(indexer.reindex()).resolves.toMatchObject({
        embedded: 1,
        unchanged: 2,
      });
      expect(fake.calls.flatMap((c) => c.values)).toEqual([
        'search_document: Product 2\n\nNew description',
      ]);
      const [row] = await db
        .select({
          contentHash: productEmbeddings.contentHash,
          embedding: productEmbeddings.embedding,
        })
        .from(productEmbeddings)
        .where(eq(productEmbeddings.productId, 2));
      const newText = 'search_document: Product 2\n\nNew description';
      expect(row.contentHash).toBe(contentHash(newText));
      expect(row.embedding).toEqual(vectorFor(newText));
    });

    it('splits work into batches of 128', async () => {
      await seed(db, 130);

      await indexer.reindex();

      expect(fake.calls.map((c) => c.values.length)).toEqual([128, 2]);
    });

    it('keeps finished batches when a later batch fails', async () => {
      await seed(db, 130);
      failWhen = (call) => call.values.length === 2; // second batch

      await expect(indexer.reindex()).rejects.toThrow();

      const [{ count }] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(productEmbeddings);
      expect(count).toBe(128);

      // Next run picks up only what is missing.
      failWhen = undefined;
      fake.calls.length = 0;
      await expect(indexer.reindex()).resolves.toMatchObject({
        embedded: 2,
        unchanged: 128,
      });
    });

    it('treats embeddings of another model as missing and leaves them alone', async () => {
      const [{ id }] = await seed(db, 1);
      await db.insert(productEmbeddings).values({
        productId: id,
        model: 'voyage-4',
        contentHash: 'old-provider-hash',
        embedding: Array.from({ length: 1024 }, () => 0.5),
      });

      await expect(indexer.reindex()).resolves.toMatchObject({
        embedded: 1,
      });

      const rows = await db
        .select({ model: productEmbeddings.model })
        .from(productEmbeddings)
        .orderBy(productEmbeddings.model);
      expect(rows).toEqual([{ model: MODEL }, { model: 'voyage-4' }]);

      // With both models stored, the product still counts once, as fresh.
      await expect(indexer.reindex()).resolves.toEqual({
        model: MODEL,
        total: 1,
        embedded: 0,
        unchanged: 1,
      });
    });

    it('removes embeddings together with their product', async () => {
      const [{ id }] = await seed(db, 1);
      await indexer.reindex();

      await db.delete(products).where(eq(products.id, id));

      const rows = await db.select().from(productEmbeddings);
      expect(rows).toEqual([]);
    });

    // The partial HNSW index casts to a fixed size, so a wrong-size vector
    // for an indexed model is rejected instead of silently never matching.
    it.each([
      ['voyage-4', 1024, 768],
      ['nomic-embed-text', 768, 1024],
      ['bge-m3', 1024, 768],
    ])('%s rows must be %i dims', async (model, dims, wrong) => {
      const [{ id }] = await seed(db, 1);

      const insert = (n: number) =>
        db.insert(productEmbeddings).values({
          productId: id,
          model,
          contentHash: `h${n}`,
          embedding: Array.from({ length: n }, () => 0.5),
        });

      await expect(insert(wrong)).rejects.toMatchObject({
        cause: { message: `expected ${dims} dimensions, not ${wrong}` },
      });
      await expect(insert(dims)).resolves.toBeDefined();
    });
  });

  describe('without an embedding provider', () => {
    it.each([
      ['AiModule not registered', undefined],
      [
        'AiModule with chat models only',
        { models: { default: new FakeModel() } },
      ],
    ])('indexes nothing and reports no model: %s', async (_case, ai) => {
      const moduleRef = await createModule(ai);
      try {
        const db = moduleRef.get<NodePgDatabase>(DRIZZLE);
        await resetDb(db);
        await seed(db, 2);

        await expect(
          moduleRef.get(EmbeddingsIndexer).reindex(),
        ).resolves.toEqual({
          model: null,
          total: 0,
          embedded: 0,
          unchanged: 0,
        });
        expect(await db.select().from(productEmbeddings)).toEqual([]);
      } finally {
        await moduleRef.close();
      }
    });
  });
});
