import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, gt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { products, type Product, type NewProduct } from './products.schema.js';
import type { ListProductsQuery } from './products.schemas.js';

export type Page<T> = { items: T[]; nextCursor: number | null };

@Injectable()
export class ProductsService {
  constructor(@Inject(DRIZZLE) private readonly db: NodePgDatabase) {}

  async list({ limit, after }: ListProductsQuery): Promise<Page<Product>> {
    const rows = await this.db
      .select()
      .from(products)
      .where(after ? gt(products.id, after) : undefined) // undefined without WHERE
      .orderBy(asc(products.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    return {
      items,
      nextCursor: hasMore ? items[items.length - 1].id : null,
    };
  }

  async create(data: NewProduct): Promise<Product> {
    const [row] = await this.db.insert(products).values(data).returning();
    return row;
  }

  async findById(id: number): Promise<Product | null> {
    const [row] = await this.db
      .select()
      .from(products)
      .where(eq(products.id, id))
      .limit(1);
    return row ?? null;
  }

  async update(
    id: number,
    changes: Partial<NewProduct>,
  ): Promise<Product | null> {
    const [row] = await this.db
      .update(products)
      .set(changes)
      .where(eq(products.id, id))
      .returning();
    return row ?? null;
  }

  async remove(id: number): Promise<boolean> {
    const deleted = await this.db
      .delete(products)
      .where(eq(products.id, id))
      .returning({ id: products.id });
    return deleted.length > 0;
  }
}
