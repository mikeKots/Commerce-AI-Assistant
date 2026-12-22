import { Logger, Module } from '@nestjs/common';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { AiModule } from '@nestjs/ai';
import { APP_PIPE } from '@nestjs/core';
import { ConditionalModule, ConfigModule, ConfigService } from '@nestjs/config';
import { envSchema } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { ProductsModule } from './products/products.module.js';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { selectEmbeddingModel } from './embeddings/select-embedding-model.js';
import { selectChatModel } from './agent/select-chat-model.js';
import type { Env } from './config/env.schema.js';
import { EmbeddingsModule } from './embeddings/embeddings.module.js';
import { ReindexJobModule } from './embeddings/reindex-job.module.js';
import { AgentModule } from './agent/agent.module.js';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthModule } from './auth/auth.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { ScheduleModule } from '@nestjs/schedule';
import { LocksModule } from '@nestjs/locks';
import { LockStoreModule } from './locks/lock-store.module.js';
import { McpModule } from '@nestjs/mcp';
import { usageHooks } from './usage/usage-hooks.js';
import { UsageMeter } from './usage/usage-meter.js';
import { UsageModule } from './usage/usage.module.js';
import { Authenticate } from '@nestjs/authentication';

// Only the provider vars: both selectors ignore everything else.
function aiEnv(config: ConfigService<Env, true>) {
  const get = (k: keyof Env) =>
    config.get(k, { infer: true }) as string | undefined;
  return {
    VOYAGE_API_KEY: get('VOYAGE_API_KEY'),
    EMBEDDINGS_URL: get('EMBEDDINGS_URL'),
    EMBEDDINGS_MODEL: get('EMBEDDINGS_MODEL'),
    ANTHROPIC_API_KEY: get('ANTHROPIC_API_KEY'),
    CHAT_URL: get('CHAT_URL'),
    CHAT_MODEL: get('CHAT_MODEL'),
  };
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    // Global guard: EVERY route needs a key unless marked @Public() (no auth)
    // or @Authenticate({ optional: true }) (key checked only if sent).
    AuthenticationModule.forRoot(),
    AuthModule,
    RateLimitModule, // must stay after AuthenticationModule.forRoot() (see rate-limit.module.ts)
    // AiModule fails to start with no model at all, so it is registered only
    // when at least one provider is configured; the rest of the app checks
    // AiEmbeddingModels / AiModels with @Optional().
    ConditionalModule.registerWhen(
      AiModule.forRootAsync({
        isGlobal: true,
        imports: [UsageModule],
        inject: [ConfigService, UsageMeter],
        useFactory: (config: ConfigService<Env, true>, meter: UsageMeter) => {
          const env = aiEnv(config);
          const embedding = selectEmbeddingModel(env);
          const logger = new Logger('ChatModel');
          const chat = selectChatModel(env, (message) => logger.warn(message));
          return {
            // retry: false → a search query fails fast and falls back to full-text.
            // Re-index can override per call: aiService.embedMany({ ..., retry: { attempts: 3 } }).
            ...(embedding && {
              embeddingModels: {
                default: {
                  model: embedding.model,
                  pricing: embedding.pricing,
                  retry: false,
                },
              },
            }),
            ...(chat && { models: { default: chat } }),
            // Every paid call is added to the daily totals (provider_usage_daily).
            ...usageHooks(meter),
          };
        },
      }),
      (env) => !!(selectEmbeddingModel(env) || selectChatModel(env)),
    ),
    DatabaseModule,
    // Only here: forRoot() in two modules runs every job twice.
    ScheduleModule.forRoot(),
    // Locks shared by all instances via Postgres (LockStoreModule).
    LocksModule.forRoot(),
    LockStoreModule,
    HealthModule,
    // Also here: GET /usage must exist even with no provider (no AiModule).
    UsageModule,
    ProductsModule,
    EmbeddingsModule,
    ReindexJobModule,
    AgentModule,
    McpModule.forRoot({
      name: 'commerce-ai-assistant',
      version: '0.0.1',
      decorators: [Authenticate({ optional: true })],
    }),
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
  ],
})
export class AppModule {}
