import { existsSync } from 'node:fs';
import { runMigrations } from './migrations.js';

// CLI: `npm run db:migrate` (dev, builds first) or `npm run db:migrate:prod`
// / `node dist/database/migrate.js` (prod image, no devDependencies).
// Same env loading as the app: real env vars win over api/.env.
if (existsSync('.env')) process.loadEnvFile();

const url = process.env.DATABASE_URL;
if (!url)
  throw new Error('migrate: DATABASE_URL is not set (env var or api/.env)');

await runMigrations(url);
console.log('migrate: database is up to date');
