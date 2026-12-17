import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { AiEmbeddingModels } from '@nestjs/ai'; // value import: DI token
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { CronJob } from 'cron';
import type { Env } from '../config/env.schema.js';
import { EmbeddingsIndexer } from './embeddings-indexer.js';
import { defaultModelId } from './default-model-id.js';

// Shared with the CLI (reindex.ts): a manual run and a scheduled one exclude
// each other. The job holds this key while running, and `<key>:owner` as the
// lease that picks the one instance running the schedule.
export const REINDEX_LOCK_KEY = 'embeddings:reindex';
const JOB_NAME = 'embeddings-reindex';

// Keeps embeddings in step with products whatever wrote them (API, importer,
// SQL): reindex() diffs content hashes, so a tick with no changes embeds nothing.
//
// No fencing token on the writes: an embedding written by a holder that lost
// the lock is at worst for old text, its content_hash then differs, and the
// next tick re-embeds it.
@Injectable()
export class ReindexJob implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(ReindexJob.name);
  private job?: CronJob;

  constructor(
    private readonly indexer: EmbeddingsIndexer,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
    @Optional() private readonly models?: AiEmbeddingModels,
  ) {}

  // Registered here, not with @Cron(): a decorator reads the schedule at
  // import time, before env is validated. Here it comes from the zod schema.
  onModuleInit() {
    const cron = this.config.get('REINDEX_CRON', { infer: true });
    if (!cron) {
      this.logger.log('REINDEX_CRON is empty: scheduled reindex is off');
      return;
    }
    // No provider = nothing to embed: don't warn about it every tick.
    if (!defaultModelId(this.models)) {
      this.logger.log('No embedding provider: scheduled reindex is off');
      return;
    }
    this.job = CronJob.from({
      cronTime: cron,
      onTick: () => this.tick(),
      start: false,
    });
    this.scheduler.addCronJob(JOB_NAME, this.job);
  }

  // Start only once the whole app is up (the lock store is registered).
  // ScheduleModule stops it on shutdown.
  onApplicationBootstrap() {
    this.job?.start();
  }

  // A manual CronJob has no try/catch around it (@Cron() does): a failed run
  // must be logged, not crash the process as an unhandled rejection.
  private async tick() {
    try {
      await this.run();
    } catch (err) {
      this.logger.error(
        `Scheduled reindex failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // The decorators wrap the method, so they apply however it is called.
  // Skipped (resolves undefined) when another instance owns the schedule or a
  // run (scheduled or CLI) is still going.
  @OnOneInstance({ key: REINDEX_LOCK_KEY })
  @WithoutOverlapping()
  async run(): Promise<void> {
    const result = await this.indexer.reindex();
    if (result.embedded > 0) {
      this.logger.log(`Reindex: ${JSON.stringify(result)}`);
    } else {
      this.logger.debug(`Reindex: nothing changed (${result.total} products)`);
    }
  }
}
