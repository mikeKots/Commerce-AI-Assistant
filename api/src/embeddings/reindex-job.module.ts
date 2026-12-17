import { Module } from '@nestjs/common';
import { EmbeddingsModule } from './embeddings.module.js';
import { ReindexJob } from './reindex.job.js';

// Apart from EmbeddingsModule: the job needs ScheduleModule + LocksModule,
// the indexer alone (CLI, tests) needs neither.
@Module({
  imports: [EmbeddingsModule],
  providers: [ReindexJob],
})
export class ReindexJobModule {}
