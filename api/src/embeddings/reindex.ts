import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { EmbeddingsIndexer } from './embeddings-indexer.js';

// Full Nest context without HTTP: same DI, config and AiModule as the API.
const app = await NestFactory.createApplicationContext(AppModule);
try {
  const result = await app.get(EmbeddingsIndexer).reindex();
  console.log(`reindex: ${JSON.stringify(result)}`);
} finally {
  await app.close(); // closes the PG pool (DatabaseModule shutdown hook)
}
