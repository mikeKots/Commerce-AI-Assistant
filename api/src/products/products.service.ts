import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { products, type Product, type NewProduct } from './products.schema.js';

@Injectable()
export class ProductsService {
  constructor(@Inject(DRIZZLE) private readonly db: NodePgDatabase) {}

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
