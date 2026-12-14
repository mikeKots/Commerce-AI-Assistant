import { existsSync } from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

// Runs once before all e2e tests (vitest globalSetup).
export default async function setup() {
  // CI passes DATABASE_URL directly; locally it comes from .env.test.
  if (!process.env.DATABASE_URL && existsSync('.env.test')) {
    process.loadEnvFile('.env.test');
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('e2e: DATABASE_URL is not set (env or .env.test)');

  // Safety: e2e truncates tables. Refuse anything that isn't a *_test database,
  // so a wrong env var can never wipe dev or production data.
  const dbName = new URL(url).pathname.slice(1);
  if (!dbName.endsWith('_test')) {
    throw new Error(
      `e2e: refusing to run against "${dbName}" (must end with _test)`,
    );
  }

  const pool = new Pool({ connectionString: url });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder: './drizzle' });
  } finally {
    await pool.end();
  }
}
