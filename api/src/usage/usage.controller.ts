import { Controller, Get, Query } from '@nestjs/common';
import { formatUsd } from './format-usd.js';
import { UsageService } from './usage.service.js';
import { usageQuerySchema, type UsageQuery } from './usage.schemas.js';

// No @Public(): spend is for the operator, the global guard requires a key.
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get()
  async daily(@Query({ schema: usageQuerySchema }) { days }: UsageQuery) {
    const rows = await this.usage.daily(days);
    return rows.map(({ costNanoUsd, ...row }) => ({
      ...row,
      costUsd: formatUsd(costNanoUsd),
    }));
  }
}
