import {
  customType,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { products } from '../products/products.schema.js';

// pgvector `vector` WITHOUT fixed dimensions: rows of different models
// (voyage-4 = 1024, nomic-embed-text = 768, bge-m3 = 1024) share one column.
// Per-model HNSW indexes below cast to a fixed size.
const vector = customType<{ data: number[]; driverData: string }>({
  dataType: () => 'vector',
  toDriver: (value) => JSON.stringify(value), // pgvector accepts '[1,2,3]'
  fromDriver: (value) => JSON.parse(value) as number[],
});

export const productEmbeddings = pgTable(
  'product_embeddings',
  {
    productId: integer('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    // Hash of the text that was embedded: re-embed only when it changes.
    contentHash: text('content_hash').notNull(),
    embedding: vector('embedding').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.productId, t.model] }),
    // Partial index per supported model. The cast also rejects wrong dimensions:
    // inserting 768 dims as 'voyage-4' fails with "expected 1024 dimensions".
    index('product_embeddings_voyage_4_hnsw')
      .using('hnsw', sql`(${t.embedding}::vector(1024)) vector_cosine_ops`)
      .where(sql`${t.model} = 'voyage-4'`),
    index('product_embeddings_nomic_embed_text_hnsw')
      .using('hnsw', sql`(${t.embedding}::vector(768)) vector_cosine_ops`)
      .where(sql`${t.model} = 'nomic-embed-text'`),
    index('product_embeddings_bge_m3_hnsw')
      .using('hnsw', sql`(${t.embedding}::vector(1024)) vector_cosine_ops`)
      .where(sql`${t.model} = 'bge-m3'`),
  ],
);
