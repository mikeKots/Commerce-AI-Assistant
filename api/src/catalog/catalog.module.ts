import { Module } from '@nestjs/common';
import { CatalogSync } from './catalog-sync.js';
import { CatalogSyncJob } from './catalog-sync.job.js';

@Module({
  providers: [CatalogSync, CatalogSyncJob],
})
export class CatalogModule {}
