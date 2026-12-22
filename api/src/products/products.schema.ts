import {
  boolean,
  pgTable,
  integer,
  text,
  timestamp,
  check,
  customType,
  index,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// drizzle has no built-in tsvector → declare it once.
const tsvector = customType<{ data: string }>({
  dataType: () => 'tsvector',
});

export const products = pgTable(
  'products',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    sku: text('sku').notNull().unique(),
    name: text('name').notNull(),
    description: text('description'),
    priceCents: integer('price_cents').notNull(),
    // Who owns the row: 'manual' = written over the API, else imported from
    // the store and overwritten by the next sync.
    source: text('source', { enum: ['manual', 'magento'] })
      .notNull()
      .default('manual'),
    // Searched by words only, not embedded: lists of sizes blur the vector
    // (Hyvä eval: intent queries 79 → 67 nDCG when they were in the description).
    attributes: text('attributes'),
    currency: text('currency'), // ISO 4217; null = unknown (manual products)
    url: text('url'),
    imageUrl: text('image_url'),
    inStock: boolean('in_stock').notNull().default(true),
    // Lowercase SKUs of sizes/colours: an exact one finds its parent product.
    variantSkus: text('variant_skus')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    // Postgres computes it on every insert/update; app never writes it.
    search: tsvector('search').generatedAlwaysAs(
      sql`setweight(to_tsvector('simple', sku), 'A')
   || setweight(to_tsvector('english', name), 'B')
   || setweight(to_tsvector('english', coalesce(description, '')), 'C')
   || setweight(to_tsvector('english', coalesce(attributes, '')), 'C')`,
    ),
  },
  (t) => [
    check('price_cents_non_negative', sql`${t.priceCents} >= 0`),
    check('products_name_not_blank', sql`length(trim(${t.name})) > 0`),
    check('products_source_known', sql`${t.source} in ('manual', 'magento')`),
    check('products_currency_iso', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    index('products_variant_skus_idx').using('gin', t.variantSkus),
    index('products_search_idx').using('gin', t.search),
    // /products/suggest: typo-tolerant word prefixes on name (pg_trgm
    // lowercases by itself) and case-insensitive SKU prefixes (LIKE 'x%').
    // GiST, not GIN: it returns the nearest names in order (KNN `<<->`),
    // so a common word doesn't sort every match (100k: 0.5 ms vs 480 ms).
    index('products_name_trgm_gist').using(
      'gist',
      sql`${t.name} gist_trgm_ops`,
    ),
    index('products_sku_lower_idx').using(
      'btree',
      sql`lower(${t.sku}) text_pattern_ops`,
    ),
  ],
);

// Allowlist: columns the API/agent may see. New columns stay hidden
// until added here (internal ones like search/embedding never leak).
export const productColumns = {
  id: products.id,
  sku: products.sku,
  name: products.name,
  description: products.description,
  attributes: products.attributes,
  priceCents: products.priceCents,
  currency: products.currency,
  url: products.url,
  imageUrl: products.imageUrl,
  inStock: products.inStock,
  source: products.source,
  createdAt: products.createdAt,
  updatedAt: products.updatedAt,
};
// Type derived from the allowlist, so the two can never drift apart.
export type Product = Pick<
  typeof products.$inferSelect,
  keyof typeof productColumns
>;
export type NewProduct = typeof products.$inferInsert;
