import { readdirSync } from 'node:fs';
import { Client } from 'pg';
import { runMigrations } from '../src/database/migrations.js';

// A fresh, empty database per test: the shared *_test one is already migrated.
const SCRATCH = 'shop_migrations_test';

describe('runMigrations (e2e)', () => {
  const base = process.env.DATABASE_URL!;
  const scratchUrl = Object.assign(new URL(base), {
    pathname: `/${SCRATCH}`,
  }).toString();
  const migrationCount = readdirSync('drizzle', { withFileTypes: true }).filter(
    (d) => d.isDirectory(),
  ).length;

  const admin = async (query: string) => {
    const c = new Client({ connectionString: base });
    await c.connect();
    try {
      await c.query(query);
    } finally {
      await c.end();
    }
  };
  const applied = async () => {
    const c = new Client({ connectionString: scratchUrl });
    await c.connect();
    try {
      const { rows } = await c.query<{ hash: string }>(
        'select hash from drizzle.__drizzle_migrations',
      );
      return rows.map((r) => r.hash);
    } finally {
      await c.end();
    }
  };

  beforeEach(async () => {
    await admin(`drop database if exists ${SCRATCH} with (force)`);
    await admin(`create database ${SCRATCH}`);
  });

  afterAll(async () => {
    await admin(`drop database if exists ${SCRATCH} with (force)`);
  });

  it('applies every migration to an empty database, once', async () => {
    await runMigrations(scratchUrl);

    const hashes = await applied();
    expect(migrationCount).toBeGreaterThan(0);
    expect(hashes).toHaveLength(migrationCount);
  });

  it('a second run is a no-op', async () => {
    await runMigrations(scratchUrl);
    await runMigrations(scratchUrl);

    expect(await applied()).toHaveLength(migrationCount);
  });

  // Two instances starting at once: without the advisory lock both see an
  // empty history, both apply, and the second fails on "already exists".
  it('concurrent runs both succeed and apply each migration once', async () => {
    await Promise.all([
      runMigrations(scratchUrl),
      runMigrations(scratchUrl),
      runMigrations(scratchUrl),
    ]);

    const hashes = await applied();
    expect(hashes).toHaveLength(migrationCount);
    expect(new Set(hashes).size).toBe(migrationCount);
  });
});
