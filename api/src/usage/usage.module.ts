import { Module } from '@nestjs/common';
import { UsageMeter } from './usage-meter.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Module({
  controllers: [UsageController],
  providers: [UsageMeter, UsageService],
  exports: [UsageMeter],
})
export class UsageModule {}
