import { Module } from '@nestjs/common';
import { EmbeddingsIndexer } from './embeddings-indexer.js';

@Module({
  providers: [EmbeddingsIndexer],
  exports: [EmbeddingsIndexer],
})
export class EmbeddingsModule {}
