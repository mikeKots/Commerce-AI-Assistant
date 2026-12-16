import {
  Inject,
  Injectable,
  Logger,
  type OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AiEmbeddingModels } from '@nestjs/ai'; // value import: DI token, NOT `import type`
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { sql } from 'drizzle-orm';

export type SearchMode = 'hybrid' | 'full-text-only';

@Injectable()
export class HealthService implements OnModuleInit {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    // Undefined when no provider is configured (AiModule not registered).
    @Optional() private readonly embeddings?: AiEmbeddingModels,
  ) {}

  onModuleInit() {
    if (this.searchMode() === 'full-text-only') {
      this.logger.warn(
        'No embedding provider configured (VOYAGE_API_KEY / EMBEDDINGS_URL): search is full-text only',
      );
    }
  }

  searchMode(): SearchMode {
    return this.embeddings?.has('default') ? 'hybrid' : 'full-text-only';
  }

  async check() {
    const search = this.searchMode();
    try {
      await this.db.execute(sql`select 1`);
      return { status: 'ok', db: 'up', search };
    } catch {
      throw new ServiceUnavailableException({
        status: 'error',
        db: 'down',
        search,
      });
    }
  }
}
