import { Controller, Get } from '@nestjs/common';
import { HealthService } from './health.service.js';
import { Public } from '@nestjs/authentication';
import { SkipThrottle } from '@nestjs/throttler';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @SkipThrottle() // load balancer probes must never get 429
  @Get()
  getCheck() {
    return this.healthService.check();
  }
}
