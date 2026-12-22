import { Logger, type INestApplication } from '@nestjs/common';
import { AiModule } from '@nestjs/ai';
import { FakeEmbeddingModel, FakeModel } from '@nestjs/ai/testing';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AgentModule } from '../src/agent/agent.module.js';
import { envSchema } from '../src/config/env.schema.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { EmbeddingsIndexer } from '../src/embeddings/embeddings-indexer.js';
import { EmbeddingsModule } from '../src/embeddings/embeddings.module.js';
import { products } from '../src/products/products.schema.js';
import { ProductsService } from '../src/products/products.service.js';
import { providerUsageDaily } from '../src/usage/provider-usage.schema.js';
import { UsageMeter } from '../src/usage/usage-meter.js';

const MODEL = 'nomic-embed-text';
const DIMS = 768;
const CAPS = {
  AGENT_SPEND_CAP_USD_DAILY: '1',
  SEARCH_SPEND_CAP_USD_DAILY: '1',
};

describe('spend cap (e2e)', () => {
  let app: INestApplication<App>;
  let db: NodePgDatabase;
  let meter: UsageMeter;
  let embedCalls = 0;

  // Identical vectors: every product is a vector match, none is a full-text
  // match for the queries below, so the result tells which path ran.
  const embedder = new FakeEmbeddingModel(
    (call) => {
      embedCalls++;
      return {
        embeddings: call.values.map(() =>
          Array.from({ length: DIMS }, () => 1),
        ),
      };
    },
    { provider: 'fake.embedding', modelId: MODEL },
  );

  const today = () => new Date().toISOString().slice(0, 10);
  // Spend as if another instance wrote it; the meter sees it on its next tick.
  const spend = async (label: string, usd: number) => {
    await db.insert(providerUsageDaily).values({
      day: today(),
      provider: 'x',
      model: 'x',
      label,
      calls: 1,
      costNanoUsd: usd * 1e9,
    });
    await meter.flush();
  };
  const search = (q: string) =>
    app
      .get(ProductsService)
      .search(q, 5)
      .then((r) => r.map((p) => p.sku));
  const chat = () =>
    request(app.getHttpServer())
      .post('/agent/chat')
      .send({
        messages: [
          { id: '1', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        ],
      });

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    Object.assign(process.env, CAPS); // read by ConfigModule.forRoot below
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
        DatabaseModule,
        AiModule.forRoot({
          isGlobal: true,
          embeddingModels: { default: { model: embedder, retry: false } },
          models: { default: new FakeModel(() => ({ text: 'hi' })) },
        }),
        EmbeddingsModule,
        AgentModule,
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    db = app.get(DRIZZLE);
    meter = app.get(UsageMeter);
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await db.execute(
      sql`truncate products, product_embeddings, provider_usage_daily restart identity`,
    );
    await db.insert(products).values([
      { sku: 'PARKA', name: 'Wool Parka', priceCents: 1000 },
      { sku: 'PAN', name: 'Steel Pan', priceCents: 1000 },
    ]);
    await app.get(EmbeddingsIndexer).reindex(); // never capped
    await meter.flush();
    embedCalls = 0;
  });

  afterAll(async () => {
    for (const k of Object.keys(CAPS)) delete process.env[k];
    await app.close();
  });

  it('agent answers 503 once today’s agent spend reaches the cap', async () => {
    await spend('agent', 1);

    const res = await chat();
    expect(res.status).toBe(503);
    expect(res.body.message).toBe(
      'Agent is unavailable: daily spend limit reached',
    );
  });

  it('agent answers 503 when spend tracking is down', async () => {
    vi.spyOn(meter, 'healthy', 'get').mockReturnValue(false);

    const res = await chat();
    expect(res.status).toBe(503);
    expect(res.body.message).toBe(
      'Agent is unavailable: spend tracking is down',
    );
  });

  it('agent under its cap answers', async () => {
    expect((await chat()).status).toBe(200);
  });

  it('search over the cap returns full-text results without a provider call', async () => {
    await spend('search', 1);

    expect(await search('parka')).toEqual(['PARKA']);
    expect(embedCalls).toBe(0);
  });

  it('search over the cap still uses a cached query vector', async () => {
    expect(await search('warm')).toHaveLength(2); // vector match, now cached
    await spend('search', 1);

    expect(await search('warm')).toHaveLength(2);
    expect(await search('cold')).toEqual([]); // not cached: full-text only
    expect(embedCalls).toBe(1);
  });

  it('agent over its cap does not block search', async () => {
    await spend('agent', 5);

    expect(await search('cozy')).toHaveLength(2);
    expect(embedCalls).toBe(1);
  });
});
