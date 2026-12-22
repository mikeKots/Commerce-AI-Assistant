import { Module, type OnModuleInit } from '@nestjs/common';
import { APP_GUARD, HttpAdapterHost } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { Express } from 'express';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { Env } from '../config/env.schema.js';
import { PAID_PROVIDER_CALL } from './paid-provider-call.decorator.js';

const MINUTE = 60_000; // ttl is in milliseconds

// Imported AFTER AuthenticationModule.forRoot(), which registers the auth
// guard: global guards run in module order, so
// req.user (the API client) is already set when the throttler counts.
@Module({
  imports: [
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        throttlers: [
          {
            name: 'default',
            ttl: MINUTE,
            limit: config.get('RATE_LIMIT_PER_MINUTE', { infer: true }),
          },
          {
            name: 'paid',
            ttl: MINUTE,
            limit: config.get('PAID_RATE_LIMIT_PER_MINUTE', { infer: true }),
            // Counts only routes tagged @PaidProviderCall(); skipped everywhere else.
            skipIf: (context) =>
              Reflect.getMetadata(PAID_PROVIDER_CALL, context.getHandler()) !==
              true,
          },
        ],
        // One counter per API key; anonymous callers are counted per IP.
        getTracker: (req) => (req.user ? `key:${req.user.id}` : `ip:${req.ip}`),
        // Default key includes controller+handler → separate budget per route.
        // One budget per client across all routes instead.
        generateKey: (_context, tracker, throttlerName) =>
          `${throttlerName}:${tracker}`,
      }),
    }),
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class RateLimitModule implements OnModuleInit {
  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly config: ConfigService<Env, true>,
  ) {}

  // Makes req.ip (the tracker above) the shopper's IP behind a trusted proxy.
  // Here, not in main.ts, so e2e apps get it too. No HTTP adapter in the CLIs.
  onModuleInit() {
    this.adapterHost.httpAdapter
      ?.getInstance<Express>()
      .set('trust proxy', this.config.get('TRUST_PROXY', { infer: true }));
  }
}
