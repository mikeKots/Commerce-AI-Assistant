import { existsSync } from 'node:fs';
import { runMigrations } from '../src/database/migrations.js';

// Runs once before all e2e tests (vitest globalSetup).
export default async function setup() {
  // e2e must never call a real embedding or chat provider (network, cost, rate limits,
  // flaky results), even if api/.env has one. Empty = unset for
  // selectEmbeddingModel, and Nest config won't overwrite existing keys.
  // Tests that need a model pass FakeEmbeddingModel explicitly.
  process.env.VOYAGE_API_KEY = '';
  process.env.EMBEDDINGS_URL = '';
  process.env.ANTHROPIC_API_KEY = '';
  process.env.CHAT_URL = '';
  // All e2e traffic comes from one IP; real limits would make suites flaky
  // as they grow. rate-limit.e2e-spec.ts sets its own low limits.
  process.env.RATE_LIMIT_PER_MINUTE = '100000';
  process.env.PAID_RATE_LIMIT_PER_MINUTE = '100000';
  // No relevance threshold from api/.env; hybrid-search.e2e-spec.ts sets its own.
  process.env.VECTOR_MAX_DISTANCE = '';
  // No background reindex racing the tests; reindex-job.e2e-spec.ts sets its own.
  process.env.REINDEX_CRON = '';
  process.env.CATALOG_SYNC_CRON = '';
  process.env.MAGENTO_URL = '';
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

  // The same code path as `npm run db:migrate` in production.
  await runMigrations(url);
}
