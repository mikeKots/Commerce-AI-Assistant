import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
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
export class RateLimitModule {}
