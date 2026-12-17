import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { AiModule } from '@nestjs/ai';
import { FakeEmbeddingModel } from '@nestjs/ai/testing';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule, SchedulerRegistry } from '@nestjs/schedule';
import { Locks, LocksModule } from '@nestjs/locks';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { envSchema } from '../src/config/env.schema.js';
import { DRIZZLE } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { LockStoreModule } from '../src/locks/lock-store.module.js';
import { ReindexJobModule } from '../src/embeddings/reindex-job.module.js';
import { REINDEX_LOCK_KEY, ReindexJob } from '../src/embeddings/reindex.job.js';
import { productEmbeddings } from '../src/embeddings/product-embeddings.schema.js';
import { products } from '../src/products/products.schema.js';

const MODEL = 'nomic-embed-text';
const DIMS = 768;
const JOB_NAME = 'embeddings-reindex';

// One "instance" of the app: its own Nest context, sharing the test DB (and
// so the locks table) with any other instance a test creates.
async function createInstance(opts: {
  cron: string;
  fake?: FakeEmbeddingModel;
}): Promise<TestingModule> {
  // ConfigModule.forRoot() reads process.env when called, i.e. here.
  process.env.REINDEX_CRON = opts.cron;
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
      DatabaseModule,
      ScheduleModule.forRoot(),
      LocksModule.forRoot(),
      LockStoreModule,
      ...(opts.fake
        ? [
            AiModule.forRoot({
              isGlobal: true,
              embeddingModels: { default: { model: opts.fake, retry: false } },
            }),
          ]
        : []),
      ReindexJobModule,
    ],
  }).compile();
  await moduleRef.init();
  return moduleRef;
}

function fakeModel(fail = false) {
  return new FakeEmbeddingModel(
    (call) =>
      fail
        ? new Error('provider down')
        : {
            embeddings: call.values.map(() =>
              Array.from({ length: DIMS }, (_, i) => (i % 7) + 1),
            ),
          },
    { provider: 'fake.embedding', modelId: MODEL },
  );
}

describe('ReindexJob (e2e)', () => {
  const open: TestingModule[] = [];
  const instance = async (opts: Parameters<typeof createInstance>[0]) => {
    const m = await createInstance(opts);
    open.push(m);
    return m;
  };
  let db: NodePgDatabase;

  beforeEach(async () => {
    const m = await instance({ cron: '' });
    db = m.get(DRIZZLE);
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    await db.execute(
      sql`truncate products, product_embeddings, locks restart identity`,
    );
    await db.insert(products).values([
      { sku: 'JOB-1', name: 'Warm parka', priceCents: 100 },
      { sku: 'JOB-2', name: 'Rain jacket', priceCents: 200 },
    ]);
  });

  afterEach(async () => {
    // Graceful close hands leases back, so the next test starts clean.
    await Promise.all(open.splice(0).map((m) => m.close()));
  });

  const embeddedCount = async () =>
    (await db.select().from(productEmbeddings)).length;

  describe('schedule registration', () => {
    it('registers and starts the cron job from REINDEX_CRON', async () => {
      const m = await instance({ cron: '0 3 * * *', fake: fakeModel() });
      const job = m.get(SchedulerRegistry).getCronJob(JOB_NAME);
      expect(job.cronTime.source).toBe('0 3 * * *');
      expect(job.isActive).toBe(true);
    });

    it('REINDEX_CRON empty → no job', async () => {
      const m = await instance({ cron: '', fake: fakeModel() });
      expect(m.get(SchedulerRegistry).doesExist('cron', JOB_NAME)).toBe(false);
    });

    it('no embedding provider → no job (no warning every tick)', async () => {
      const m = await instance({ cron: '0 3 * * *' });
      expect(m.get(SchedulerRegistry).doesExist('cron', JOB_NAME)).toBe(false);
    });
  });

  describe('run()', () => {
    it('embeds new products', async () => {
      const fake = fakeModel();
      const m = await instance({ cron: '', fake });

      await m.get(ReindexJob).run();

      expect(await embeddedCount()).toBe(2);
      expect(fake.calls).toHaveLength(1);
    });

    it('two instances at once → only one embeds (one provider bill)', async () => {
      const fakeA = fakeModel();
      const fakeB = fakeModel();
      const a = await instance({ cron: '', fake: fakeA });
      const b = await instance({ cron: '', fake: fakeB });

      await Promise.all([a.get(ReindexJob).run(), b.get(ReindexJob).run()]);

      expect(fakeA.calls.length + fakeB.calls.length).toBe(1);
      expect(await embeddedCount()).toBe(2);
    });

    it('after one instance ran, the others keep skipping (it owns the schedule)', async () => {
      const fakeA = fakeModel();
      const fakeB = fakeModel();
      const a = await instance({ cron: '', fake: fakeA });
      const b = await instance({ cron: '', fake: fakeB });
      await a.get(ReindexJob).run();

      // New work, but B is not the owner: its tick is skipped.
      await db
        .insert(products)
        .values({ sku: 'JOB-3', name: 'Wool scarf', priceCents: 300 });
      await b.get(ReindexJob).run();
      expect(fakeB.calls).toHaveLength(0);

      // The owner's next tick picks it up.
      await a.get(ReindexJob).run();
      expect(fakeA.calls).toHaveLength(2);
      expect(await embeddedCount()).toBe(3);
    });

    it('skips while the reindex lock is held (e.g. the CLI is running)', async () => {
      const fake = fakeModel();
      const m = await instance({ cron: '', fake });
      const cli = await instance({ cron: '' });
      const lock = await cli.get(Locks).acquire(REINDEX_LOCK_KEY);
      expect(lock).not.toBeNull();

      await m.get(ReindexJob).run();

      expect(fake.calls).toHaveLength(0);
      expect(await embeddedCount()).toBe(0);
      await lock!.release();
    });
  });

  it('a failing tick is logged, never thrown (no unhandled rejection)', async () => {
    const m = await instance({ cron: '', fake: fakeModel(true) });
    const job = m.get(ReindexJob) as unknown as { tick(): Promise<void> };

    await expect(job.tick()).resolves.toBeUndefined();
    expect(await embeddedCount()).toBe(0);
  });
});
