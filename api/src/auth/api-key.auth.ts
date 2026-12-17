import { Inject, Injectable } from '@nestjs/common';
import { ApiKeyProvider, AuthenticationRegistry } from '@nestjs/authentication'; // value imports: DI
import type { ApiKeyRecord } from '@nestjs/authentication';
import { and, eq, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { apiKeys } from './api-keys.schema.js';
import type { ApiClient } from './api-client.js';

@Injectable()
export class ApiKeyAuth extends ApiKeyProvider<ApiClient> {
  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    registry: AuthenticationRegistry,
  ) {
    // Keys look like cas_<id>_<secret>; the prefix lets secret scanners find leaks.
    super({ prefix: 'cas' });
    registry.registerProvider(this);
  }

  // Called with the <id> part. Return null for unknown OR revoked:
  // the package then answers 401 with the same timing either way.
  protected async findKey(id: string): Promise<ApiKeyRecord<ApiClient> | null> {
    const [row] = await this.db
      .select({
        id: apiKeys.id,
        name: apiKeys.name,
        hash: apiKeys.hash,
        expiresAt: apiKeys.expiresAt,
      })
      .from(apiKeys)
      // Revoked = not found. Expiry is NOT filtered here: the package
      // checks expiresAt itself, so one rule doesn't live in two places.
      .where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt)))
      .limit(1);

    if (!row) return null;
    return {
      hash: row.hash, // package compares SHA-256(presented key) to this in constant time
      user: { id: row.id, name: row.name }, // becomes @CurrentUser()
      expiresAt: row.expiresAt,
    };
  }
}
