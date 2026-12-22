import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { AiEmbeddingModels, AiService } from '@nestjs/ai'; // value imports: DI tokens
import { and, eq, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { products } from '../products/products.schema.js';
import { productEmbeddings } from './product-embeddings.schema.js';
import { defaultModelId } from './default-model-id.js';
import { formatDocument } from './model-format.js';

// Rows per provider call + DB write: a crash mid-run keeps finished batches.
const BATCH_SIZE = 128;

// What gets embedded. No SKU: exact codes are full-text's job, noise for vectors.
export function embeddingText(p: {
  name: string;
  description: string | null;
}): string {
  return p.description ? `${p.name}\n\n${p.description}` : p.name;
}

export function contentHash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export interface ReindexResult {
  model: string | null;
  total: number;
  embedded: number;
  unchanged: number;
}

@Injectable()
export class EmbeddingsIndexer {
  private readonly logger = new Logger(EmbeddingsIndexer.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: NodePgDatabase,
    @Optional() private readonly ai?: AiService,
    @Optional() private readonly models?: AiEmbeddingModels,
  ) {}

  async reindex(): Promise<ReindexResult> {
    const model = defaultModelId(this.models);
    if (!this.ai || !model) {
      this.logger.warn('No embedding provider configured: nothing to index');
      return { model: null, total: 0, embedded: 0, unchanged: 0 };
    }
    // Every product + its embedding hash FOR THIS MODEL (null when missing).
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        hash: productEmbeddings.contentHash,
      })
      .from(products)
      .leftJoin(
        productEmbeddings,
        and(
          eq(productEmbeddings.productId, products.id),
          eq(productEmbeddings.model, model),
        ),
      );

    const stale = rows
      .map((r) => {
        // Hash the formatted text: a formatting change re-embeds by itself.
        const text = formatDocument(model, embeddingText(r));
        return { id: r.id, text, oldHash: r.hash, newHash: contentHash(text) };
      })
      .filter((r) => r.oldHash !== r.newHash);

    for (let i = 0; i < stale.length; i += BATCH_SIZE) {
      const batch = stale.slice(i, i + BATCH_SIZE);
      const { embeddings } = await this.ai.embedMany({
        values: batch.map((r) => r.text),
        label: 'reindex', // usage totals
        // Voyage embeds documents and queries differently; other providers ignore this key.
        providerOptions: { voyage: { inputType: 'document' } },
        // Module default is retry: false (fast search fallback); a batch job should retry.
        retry: { attempts: 3 },
      });
      await this.db
        .insert(productEmbeddings)
        .values(
          batch.map((r, j) => ({
            productId: r.id,
            model,
            contentHash: r.newHash,
            embedding: embeddings[j],
          })),
        )
        .onConflictDoUpdate({
          target: [productEmbeddings.productId, productEmbeddings.model],
          set: {
            contentHash: sql`excluded.content_hash`,
            embedding: sql`excluded.embedding`,
          },
        });
    }

    return {
      model,
      total: rows.length,
      embedded: stale.length,
      unchanged: rows.length - stale.length,
    };
  }
}
