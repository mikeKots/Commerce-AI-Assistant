import {
  bigint,
  check,
  date,
  pgTable,
  primaryKey,
  text,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// mode 'number': JS number, not string (safe up to 2^53, ~$9M a day in nano-USD)
const counter = (name: string) =>
  bigint(name, { mode: 'number' }).notNull().default(0);

// Daily totals of paid provider calls, not one row per call: the table must not
// grow with traffic. In Postgres so restarts keep it and instances share it.
export const providerUsageDaily = pgTable(
  'provider_usage_daily',
  {
    day: date('day', { mode: 'string' }).notNull(), // UTC
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    label: text('label').notNull(), // what the call was for: search, reindex, ...
    calls: counter('calls'),
    inputTokens: counter('input_tokens'),
    outputTokens: counter('output_tokens'),
    // Integer nano-USD: one short query costs ~600, micro-USD would round to 0.
    costNanoUsd: counter('cost_nano_usd'),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.provider, t.model, t.label] }),
    check(
      'provider_usage_daily_label_not_blank',
      sql`length(trim(${t.label})) > 0`,
    ),
    check('provider_usage_daily_calls_nonnegative', sql`${t.calls} >= 0`),
    check(
      'provider_usage_daily_input_tokens_nonnegative',
      sql`${t.inputTokens} >= 0`,
    ),
    check(
      'provider_usage_daily_output_tokens_nonnegative',
      sql`${t.outputTokens} >= 0`,
    ),
    check(
      'provider_usage_daily_cost_nano_usd_nonnegative',
      sql`${t.costNanoUsd} >= 0`,
    ),
  ],
);
