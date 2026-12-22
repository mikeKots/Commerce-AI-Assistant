import { Logger } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { TestingModule } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { DRIZZLE } from '../src/database/database.constants.js';
import { DatabaseModule } from '../src/database/database.module.js';
import { providerUsageDaily } from '../src/usage/provider-usage.schema.js';
import { UsageMeter } from '../src/usage/usage-meter.js';
import { UsageModule } from '../src/usage/usage.module.js';

const key = { provider: 'voyage', model: 'voyage-4', label: 'search' };
const delta = { calls: 1, inputTokens: 10, outputTokens: 0, costUsd: 6e-7 };

describe('UsageMeter (e2e)', () => {
  let app: TestingModule;
  let db: NodePgDatabase;
  let meter: UsageMeter;

  const start = async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        DatabaseModule,
        UsageModule,
      ],
    }).compile();
    await app.init();
    db = app.get(DRIZZLE);
    meter = app.get(UsageMeter);
  };

  beforeAll(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    await start();
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
  });

  beforeEach(async () => {
    await db.execute(sql`truncate provider_usage_daily`);
  });

  afterAll(async () => {
    await app.close();
  });

  it('two flushes increment the same row', async () => {
    meter.record(key, delta);
    await meter.flush();
    meter.record(key, delta);
    meter.record(key, delta);
    await meter.flush();

    expect(await db.select().from(providerUsageDaily)).toEqual([
      expect.objectContaining({
        ...key,
        calls: 3,
        inputTokens: 30,
        outputTokens: 0,
        costNanoUsd: 1800,
      }),
    ]);
  });

  it('CHECK rejects negative calls', async () => {
    await expect(
      db
        .insert(providerUsageDaily)
        .values({ ...key, day: '2026-12-22', calls: -1 }),
    ).rejects.toMatchObject({
      cause: { constraint: 'provider_usage_daily_calls_nonnegative' },
    });
  });

  // Shutdown also closes the pool: the last flush has to run before that.
  it('app.close() writes what is still buffered', async () => {
    meter.record(key, delta);
    await app.close();

    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    const rows = await drizzle({ client: pool })
      .select()
      .from(providerUsageDaily);
    await pool.end();
    await start(); // for afterAll to close
    expect(rows).toEqual([expect.objectContaining({ calls: 1 })]);
  });
});
