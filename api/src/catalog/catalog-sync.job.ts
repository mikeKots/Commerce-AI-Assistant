import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnOneInstance, WithoutOverlapping } from '@nestjs/locks';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import type { Env } from '../config/env.schema.js';
import { CatalogSync, type SyncResult } from './catalog-sync.js';
import { MagentoSource } from './magento-source.js';

// Shared with the CLI, as in reindex.job.ts: never two imports at once.
export const CATALOG_SYNC_LOCK_KEY = 'catalog:sync';
const JOB_NAME = 'catalog-sync';

// Same shape as ReindexJob (see the comments there). New and changed products
// are embedded by that job's next tick.
@Injectable()
export class CatalogSyncJob implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(CatalogSyncJob.name);
  private job?: CronJob;

  constructor(
    private readonly catalog: CatalogSync,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onModuleInit() {
    const cron = this.config.get('CATALOG_SYNC_CRON', { infer: true });
    if (!cron || !this.config.get('MAGENTO_URL', { infer: true })) {
      this.logger.log(
        'MAGENTO_URL or CATALOG_SYNC_CRON is empty: scheduled catalog sync is off',
      );
      return;
    }
    this.job = CronJob.from({
      cronTime: cron,
      onTick: () => this.tick(),
      start: false,
    });
    this.scheduler.addCronJob(JOB_NAME, this.job);
  }

  onApplicationBootstrap() {
    this.job?.start();
  }

  private async tick() {
    try {
      await this.run();
    } catch (err) {
      this.logger.error(
        `Scheduled catalog sync failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  @OnOneInstance({ key: CATALOG_SYNC_LOCK_KEY })
  @WithoutOverlapping()
  async run(): Promise<void> {
    this.logger.log(`Catalog sync: ${JSON.stringify(await this.syncNow())}`);
  }

  // Without a lock: the CLI takes it itself, to tell "busy" from "done".
  async syncNow(force = false): Promise<SyncResult> {
    const url = this.config.get('MAGENTO_URL', { infer: true });
    if (!url) throw new Error('MAGENTO_URL is not set');
    const view = this.config.get('MAGENTO_STORE_VIEW', { infer: true });
    return this.catalog.sync(new MagentoSource(url, view), force);
  }
}
