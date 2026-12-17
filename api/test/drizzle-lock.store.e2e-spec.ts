import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import type { LocksStorage } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import { DrizzleLockStore } from '../src/locks/drizzle-lock.store.js';

// The package's own LockStore contract, run against real Postgres.
// A pool (not one connection) so concurrent cases really race.
// Expiry cases wait in real time (DB clock): ~25 s in total.
describe('DrizzleLockStore (e2e, @nestjs/locks contract)', () => {
  let pool: Pool;
  let db: NodePgDatabase;
  let store: DrizzleLockStore;

  beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 20 });
    db = drizzle({ client: pool });
    const { rows } = await db.execute<{ name: string }>(
      sql`select current_database() as name`,
    );
    if (!rows[0].name.endsWith('_test')) {
      throw new Error(`refusing to truncate "${rows[0].name}"`);
    }
    // Rows only: the fencing sequence is never reset, as in production.
    await db.execute(sql`truncate locks`);
    const storage = { registerSource: () => {} } as unknown as LocksStorage;
    store = new DrizzleLockStore(db, storage);
  });

  afterAll(async () => {
    await pool.end();
  });

  for (const c of lockStoreContract(() => store, { concurrent: true })) {
    it(c.name, c.run, 30_000);
  }

  it('registers itself as the lock store', () => {
    const registerSource = vi.fn();
    const s = new DrizzleLockStore(db, {
      registerSource,
    } as unknown as LocksStorage);
    expect(registerSource).toHaveBeenCalledWith(s);
  });

  it('DB rejects a blank key (locks_key_not_blank)', async () => {
    await expect(store.acquire('  ', 'owner-1', 1000)).rejects.toMatchObject({
      cause: { constraint: 'locks_key_not_blank' },
    });
  });
});
