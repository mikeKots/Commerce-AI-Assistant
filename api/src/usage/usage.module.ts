import { Module } from '@nestjs/common';
import { SpendGuard } from './spend-guard.js';
import { UsageMeter } from './usage-meter.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  controllers: [UsageController],
  providers: [UsageMeter, UsageService, SpendGuard],
  exports: [UsageMeter, SpendGuard],
})
export class UsageModule {}
