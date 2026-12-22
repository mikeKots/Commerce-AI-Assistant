import { Logger } from '@nestjs/common';
import { AiModule, AiService } from '@nestjs/ai';
import { FakeEmbeddingModel, FakeModel } from '@nestjs/ai/testing';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { agentOptions } from '../src/agent/agent.options.js';
import { ProductTools } from '../src/agent/product-tools.js';
import { envSchema } from '../src/config/env.schema.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { EmbeddingsIndexer } from '../src/embeddings/embeddings-indexer.js';
import { EmbeddingsModule } from '../src/embeddings/embeddings.module.js';
import { products } from '../src/products/products.schema.js';
import { ProductsModule } from '../src/products/products.module.js';
import { ProductsService } from '../src/products/products.service.js';
import { providerUsageDaily } from '../src/usage/provider-usage.schema.js';
import { usageHooks } from '../src/usage/usage-hooks.js';
import { UsageMeter } from '../src/usage/usage-meter.js';
import { UsageModule } from '../src/usage/usage.module.js';

// Real model id + size: rows go through the real partial HNSW index cast.
const MODEL = 'nomic-embed-text';
const DIMS = 768;

// Fake models, but the real path: AI call → module hooks → meter → Postgres.
describe('provider usage recording (e2e)', () => {
  let moduleRef: TestingModule;
  let db: NodePgDatabase;
  let meter: UsageMeter;

  const embedder = new FakeEmbeddingModel(
    (call) => ({
      embeddings: call.values.map(() => Array.from({ length: DIMS }, () => 1)),
    }),
    { provider: 'fake.embedding', modelId: MODEL },
  );

  const rows = async () => {
    await meter.flush();
    return db.select().from(providerUsageDaily);
  };

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
        DatabaseModule,
        AiModule.forRootAsync({
          isGlobal: true,
          imports: [UsageModule],
          inject: [UsageMeter],
          useFactory: (m: UsageMeter) => ({
            embeddingModels: {
              default: {
                model: embedder,
                retry: false,
                pricing: { input: 0.06 },
              },
            },
            models: { default: new FakeModel([{ text: 'hi' }]) },
            ...usageHooks(m),
          }),
        }),
        ProductsModule,
        EmbeddingsModule,
        UsageModule,
      ],
      providers: [ProductTools],
    }).compile();
    await moduleRef.init();
    db = moduleRef.get(DRIZZLE);
    meter = moduleRef.get(UsageMeter);
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
  });

  beforeEach(async () => {
    await meter.flush(); // nothing from the previous test leaks into this one
    await db.execute(
      sql`truncate products, product_embeddings, provider_usage_daily restart identity`,
    );
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  const search = (q: string) => moduleRef.get(ProductsService).search(q, 5);

  it("search() records one 'search' call with tokens and cost", async () => {
    await search('parka');

    expect(await rows()).toEqual([
      expect.objectContaining({
        provider: 'fake.embedding',
        model: MODEL,
        label: 'search',
        calls: 1,
        inputTokens: 10,
        outputTokens: 0,
        costNanoUsd: 600,
      }),
    ]);
  });

  it('a cached repeat query records nothing more', async () => {
    await search('boots');
    await search('boots');

    expect(await rows()).toEqual([expect.objectContaining({ calls: 1 })]);
  });

  it("EmbeddingsIndexer.reindex() records under 'reindex'", async () => {
    await db.insert(products).values([
      { sku: 'A', name: 'Wool Coat', priceCents: 1000 },
      { sku: 'B', name: 'Steel Pan', priceCents: 1000 },
    ]);

    await moduleRef.get(EmbeddingsIndexer).reindex();

    expect(await rows()).toEqual([
      expect.objectContaining({
        label: 'reindex',
        calls: 1,
        inputTokens: 20,
        costNanoUsd: 1200,
      }),
    ]);
  });

  it("an agent call records under 'agent'", async () => {
    await moduleRef
      .get(AiService)
      .generateText(agentOptions([{ role: 'user', content: 'hi' }]));

    expect(await rows()).toEqual([
      expect.objectContaining({ label: 'agent', calls: 1 }),
    ]);
  });
});
