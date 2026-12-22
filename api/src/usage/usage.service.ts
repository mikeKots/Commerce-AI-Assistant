import { Inject, Injectable } from '@nestjs/common';
import { desc, gte, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { providerUsageDaily as usage } from './provider-usage.schema.js';

@Injectable()
export class UsageService {
  constructor(@Inject(DRIZZLE) private readonly db: NodePgDatabase) {}

  // The last `days` UTC days, today included.
  daily(days: number) {
    return this.db
      .select()
      .from(usage)
      .where(
        gte(
          usage.day,
          sql`(now() at time zone 'utc')::date - ${days - 1}::int`,
        ),
      )
      .orderBy(desc(usage.day), desc(usage.costNanoUsd));
  }
}
