import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { products } from '../products/products.schema.js';
import type { CatalogSource, SourceProduct } from './catalog-source.js';

export interface SyncResult {
  read: number;
  written: number; // new or changed rows
  skipped: number;
  deleted: number;
  // Why products missing from the store were kept, if they were.
  deletionSkipped?: string;
}

// Columns the store owns. Same list for "did it change" and "write it".
const COLUMNS = {
  name: 'name',
  description: 'description',
  attributes: 'attributes',
  priceCents: 'price_cents',
  currency: 'currency',
  url: 'url',
  imageUrl: 'image_url',
  inStock: 'in_stock',
  variantSkus: 'variant_skus',
} as const;
const names = Object.values(COLUMNS);

@Injectable()
export class CatalogSync {
  private readonly logger = new Logger(CatalogSync.name);

  constructor(@Inject(DRIZZLE) private readonly db: NodePgDatabase) {}

  async sync(source: CatalogSource, force = false): Promise<SyncResult> {
    const seen = new Set<string>();
    let written = 0;
    let skipped = 0;
    let total = 0;
    // Page by page: a failure half-way keeps what is already updated, and
    // throws before anything is deleted.
    for await (const page of source.pages()) {
      total = page.total;
      skipped += page.skipped.length;
      if (page.skipped.length) {
        this.logger.warn(`Can't store: ${page.skipped.join(', ')}`);
      }
      for (const sku of page.skipped) seen.add(sku);
      for (const p of page.products) seen.add(p.sku);
      if (page.products.length) {
        written += await this.upsert(source.name, page.products);
      }
    }
    return {
      read: seen.size,
      written,
      skipped,
      ...(await this.deleteMissing(source.name, seen, total, force)),
    };
  }

  private async upsert(source: CatalogSource['name'], page: SourceProduct[]) {
    const rows = await this.db
      .insert(products)
      .values(page.map((p) => ({ ...p, source })))
      .onConflictDoUpdate({
        target: products.sku,
        set: Object.fromEntries(
          Object.entries(COLUMNS).map(([key, column]) => [
            key,
            sql.raw(`excluded.${column}`),
          ]),
        ),
        // Unchanged rows are not rewritten. A product created over the API
        // with the same SKU is not taken over.
        setWhere: sql`${products.source} = ${source} and (${sql.raw(
          names.map((c) => `products.${c}`).join(', '),
        )}) is distinct from (${sql.raw(
          names.map((c) => `excluded.${c}`).join(', '),
        )})`,
      })
      .returning({ id: products.id });
    return rows.length;
  }

  // An import that went wrong must never empty the catalog.
  private async deleteMissing(
    source: CatalogSource['name'],
    seen: Set<string>,
    total: number,
    force: boolean,
  ): Promise<Pick<SyncResult, 'deleted' | 'deletionSkipped'>> {
    const keep = (reason: string) => {
      this.logger.warn(`Nothing deleted: ${reason}`);
      return { deleted: 0, deletionSkipped: reason };
    };
    if (seen.size === 0) return keep('the store returned no products');
    // Products moved between pages while we read, or the store cut the list.
    if (seen.size !== total) {
      return keep(`read ${seen.size} products, the store reports ${total}`);
    }
    const missing = and(
      eq(products.source, source),
      notInArray(products.sku, [...seen]),
    );
    const [gone, all] = await Promise.all([
      this.db.$count(products, missing),
      this.db.$count(products, eq(products.source, source)),
    ]);
    if (gone * 2 > all && !force) {
      return keep(`${gone} of ${all} products would go (--force allows it)`);
    }
    if (gone === 0) return { deleted: 0 };
    const rows = await this.db
      .delete(products)
      .where(missing)
      .returning({ id: products.id });
    return { deleted: rows.length };
  }
}
