import {
  bigint,
  check,
  pgSequence,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// Store-wide counter: survives row deletes, never goes back.
export const fencingTokenSeq = pgSequence('locks_fencing_token_seq');

// LockStore for @nestjs/locks: one row per held lock. In Postgres because
// every instance already shares it; in-memory locks only exclude callers in
// one process, and there is no Redis.
export const locks = pgTable(
  'locks',
  {
    key: text('key').primaryKey(),
    // random per acquisition (set by @nestjs/locks); renew/release must match it
    owner: text('owner').notNull(),
    // mode 'number': JS number, not string (safe up to 2^53)
    fencingToken: bigint('fencing_token', { mode: 'number' }).notNull(),
    // Set and compared with the DB clock (clock_timestamp()), never Date.now():
    // instance clocks drift, and two instances with a different "now" could
    // both see the lock as theirs.
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    check('locks_key_not_blank', sql`length(trim(${t.key})) > 0`),
    check('locks_owner_not_blank', sql`length(trim(${t.owner})) > 0`),
  ],
);
