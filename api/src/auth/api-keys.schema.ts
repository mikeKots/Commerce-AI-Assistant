import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const apiKeys = pgTable(
  'api_keys',
  {
    // public part of the key cas_<id>_<secret>, from ApiKeyProvider.generate()
    id: text('id').primaryKey(),
    // who uses it (magento-adapter), shows in logs
    name: text('name').notNull(),
    // SHA-256 of the whole key; the key itself is never stored
    hash: text('hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    // null = never expires
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    // null = active; soft revoke keeps history, DELETE would lose it
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    // DB guards writes from CLI/scripts too, not only zod.
    check('api_keys_name_not_blank', sql`length(trim(${t.name})) > 0`),
  ],
);

export type ApiKey = typeof apiKeys.$inferSelect;
