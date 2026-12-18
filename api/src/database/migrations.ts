import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

// api/drizzle from both src/database (tests) and dist/database (CLI, prod
// image): never relative to the working directory.
const MIGRATIONS_FOLDER = join(import.meta.dirname, '../../drizzle');

// Applies pending migrations with drizzle-orm (a prod dependency), so prod
// installs without devDependencies (drizzle-kit) can still migrate.
export async function runMigrations(url: string): Promise<void> {
  // drizzle's migrate() reads the applied list, then applies the rest in one
  // transaction, with no lock: two runs at once (two instances starting) both
  // apply and the second fails. A session-level advisory lock on the SAME
  // connection drizzle uses makes the second wait, then find nothing to do.
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(
      `select pg_advisory_lock(hashtext('commerce-ai:migrations'))`,
    );
    await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_FOLDER });
  } finally {
    await client.end(); // ending the session releases the lock
  }
}
