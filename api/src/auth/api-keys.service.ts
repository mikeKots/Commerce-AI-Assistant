import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { ApiKeyAuth } from './api-key.auth.js'; // value import: DI
import { apiKeys } from './api-keys.schema.js';

const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    private readonly auth: ApiKeyAuth,
  ) {}

  // Returns the full key: the ONLY moment it exists in plain text.
  async create(name: string, expiresInDays?: number) {
    const { key, id, hash } = this.auth.generate();
    // undefined/0 → null = never expires.
    const expiresAt = expiresInDays
      ? new Date(Date.now() + expiresInDays * DAY_MS)
      : null;
    // Only the hash goes to the DB: a leaked dump can't be used to call the API.
    await this.db.insert(apiKeys).values({ id, name, hash, expiresAt });
    return { id, key, expiresAt };
  }

  // false = no such active key (unknown or already revoked).
  async revoke(id: string): Promise<boolean> {
    const rows = await this.db
      .update(apiKeys)
      .set({ revokedAt: new Date() })
      // revokedAt IS NULL: a second revoke keeps the first date (honest history).
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .returning({ id: apiKeys.id });
    return rows.length > 0;
  }
}
