import { NestFactory } from '@nestjs/core';
import { Locks, LockNotAcquiredError } from '@nestjs/locks';

// Import the store's catalog now, then embed what changed.
//   npm run catalog:sync              # --force: allow deleting over half
// One-off process: no schedules. Set before AppModule is imported.
process.env.REINDEX_CRON = '';
process.env.CATALOG_SYNC_CRON = '';
const { AppModule } = await import('../app.module.js');
const { CatalogSyncJob, CATALOG_SYNC_LOCK_KEY } =
  await import('./catalog-sync.job.js');
const { EmbeddingsIndexer } =
  await import('../embeddings/embeddings-indexer.js');
const { REINDEX_LOCK_KEY } = await import('../embeddings/reindex.job.js');

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const locks = app.get(Locks);
  const synced = await locks.withLock(CATALOG_SYNC_LOCK_KEY, () =>
    app.get(CatalogSyncJob).syncNow(process.argv.includes('--force')),
  );
  console.log(`catalog sync: ${JSON.stringify(synced)}`);
  const indexed = await locks.withLock(REINDEX_LOCK_KEY, () =>
    app.get(EmbeddingsIndexer).reindex(),
  );
  console.log(`reindex: ${JSON.stringify(indexed)}`);
} catch (err) {
  process.exitCode = 1;
  console.error(
    err instanceof LockNotAcquiredError
      ? 'catalog sync: a sync or reindex is already running, try again later'
      : `catalog sync failed: ${err instanceof Error ? err.message : String(err)}`,
  );
} finally {
  await app.close();
}
