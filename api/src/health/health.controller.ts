import { Controller, Get } from '@nestjs/common';
import { HealthService } from './health.service.js';
import { Public } from '@nestjs/authentication';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get()
  getCheck() {
    return this.healthService.check();
  }
}
