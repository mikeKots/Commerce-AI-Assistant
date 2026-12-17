import { Inject, Injectable } from '@nestjs/common';
import { LocksStorage } from '@nestjs/locks'; // value import: DI token
import type { LockAcquireResult, LockStore } from '@nestjs/locks';
import { and, eq, gt, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { locks } from './locks.schema.js';

// Time comes from the DB clock only (see locks.expiresAt). clock_timestamp(),
// not now(): now() is frozen at transaction start.
const dbNow = sql`clock_timestamp()`;
// ttl is whole ms, up to 30 days (past int32): bound as a parameter, cast
// explicitly so Postgres doesn't have to guess the type of `$1 * interval`.
const expiresIn = (ttl: number) =>
  sql`clock_timestamp() + ${ttl}::double precision * interval '1 millisecond'`;

// Every method is ONE statement: a read followed by a write would let two
// instances both take the lock between them. Contract: @nestjs/locks
// LockStore, verified by lockStoreContract in test/drizzle-lock.store.e2e-spec.ts.
@Injectable()
export class DrizzleLockStore implements LockStore {
  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    storage: LocksStorage,
  ) {
    storage.registerSource(this);
  }

  async acquire(
    key: string,
    owner: string,
    ttl: number,
  ): Promise<LockAcquireResult> {
    const rows = await this.db
      .insert(locks)
      .values({
        key,
        owner,
        fencingToken: sql`nextval('locks_fencing_token_seq')`,
        expiresAt: expiresIn(ttl),
      })
      // Key taken: overwrite only an EXPIRED lock. A live one (even our own
      // owner's) stays untouched → no row returned → not acquired.
      .onConflictDoUpdate({
        target: locks.key,
        set: {
          owner: sql`excluded.owner`,
          // excluded = the row we tried to insert: its nextval() is already
          // drawn, so a takeover also gets a bigger token than before.
          fencingToken: sql`excluded.fencing_token`,
          expiresAt: sql`excluded.expires_at`,
        },
        setWhere: sql`${locks.expiresAt} <= ${dbNow}`,
      })
      .returning({ fencingToken: locks.fencingToken });

    return rows.length === 1
      ? { acquired: true, fencingToken: rows[0].fencingToken }
      : { acquired: false };
  }

  // Compare-and-set: only the live owner may extend it. An expired lock is
  // never revived (someone may have taken it over, or may be about to).
  async renew(key: string, owner: string, ttl: number): Promise<boolean> {
    const rows = await this.db
      .update(locks)
      .set({ expiresAt: expiresIn(ttl) })
      .where(this.heldBy(key, owner))
      .returning({ key: locks.key });
    return rows.length === 1;
  }

  // Deleting the row is safe: the fencing counter lives in the sequence.
  async release(key: string, owner: string): Promise<boolean> {
    const rows = await this.db
      .delete(locks)
      .where(this.heldBy(key, owner))
      .returning({ key: locks.key });
    return rows.length === 1;
  }

  private heldBy(key: string, owner: string) {
    return and(
      eq(locks.key, key),
      eq(locks.owner, owner),
      gt(locks.expiresAt, dbNow),
    );
  }
}
