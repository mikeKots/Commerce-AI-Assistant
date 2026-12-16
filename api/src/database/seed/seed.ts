import { existsSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { products } from '../../products/products.schema.js';
import { seedProducts } from './seed-products.js';

// Demo catalog for local dev. Idempotent: upsert by sku, never deletes.
// Same env loading as drizzle.config.ts: real env vars win over api/.env.
if (existsSync('.env')) process.loadEnvFile();

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error('seed: DATABASE_URL is not set (env var or api/.env)');
}
if (process.env.NODE_ENV === 'production') {
  throw new Error('seed: refusing to run with NODE_ENV=production');
}

const pool = new Pool({ connectionString: url });
try {
  const rows = await drizzle({ client: pool })
    .insert(products)
    .values(seedProducts)
    .onConflictDoUpdate({
      target: products.sku,
      // `excluded` = the row we tried to insert (Postgres upsert).
      // updated_at is set by the schema's $onUpdate, no need to list it.
      set: {
        name: sql`excluded.name`,
        description: sql`excluded.description`,
        priceCents: sql`excluded.price_cents`,
      },
    })
    .returning({ id: products.id });
  console.log(
    `seed: upserted ${rows.length} products into "${new URL(url).pathname.slice(1)}"`,
  );
} finally {
  await pool.end(); // without it the process hangs on open connections
}
