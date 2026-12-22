import { NestFactory } from '@nestjs/core';
import { Locks, LockNotAcquiredError } from '@nestjs/locks';

// This process only runs one reindex: never start the schedule here.
// Set before AppModule is imported (ConfigModule reads env at import).
process.env.REINDEX_CRON = '';
process.env.CATALOG_SYNC_CRON = '';
const { AppModule } = await import('../app.module.js');
const { EmbeddingsIndexer } = await import('./embeddings-indexer.js');
const { REINDEX_LOCK_KEY } = await import('./reindex.job.js');

// Full Nest context without HTTP: same DI, config and AiModule as the API.
const app = await NestFactory.createApplicationContext(AppModule);
try {
  // Same lock as the scheduled job: never two reindexes at once (double
  // provider cost), whether started here or by any instance's schedule.
  const result = await app
    .get(Locks)
    .withLock(REINDEX_LOCK_KEY, () => app.get(EmbeddingsIndexer).reindex());
  console.log(`reindex: ${JSON.stringify(result)}`);
} catch (err) {
  if (!(err instanceof LockNotAcquiredError)) throw err;
  console.error('reindex: another reindex is running, try again later');
  process.exitCode = 1;
} finally {
  await app.close(); // closes the PG pool (DatabaseModule shutdown hook)
}
