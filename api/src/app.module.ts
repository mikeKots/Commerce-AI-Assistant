import { Module } from '@nestjs/common';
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
import { EmbeddingsModule } from './embeddings/embeddings.module.js';
import { ReindexJobModule } from './embeddings/reindex-job.module.js';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthModule } from './auth/auth.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { ScheduleModule } from '@nestjs/schedule';
import { LocksModule } from '@nestjs/locks';
import { LockStoreModule } from './locks/lock-store.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validationSchema: envSchema }),
    // Global guard: EVERY route needs a key unless marked @Public() (no auth)
    // or @Authenticate({ optional: true }) (key checked only if sent).
    AuthenticationModule.forRoot(),
    AuthModule,
    RateLimitModule, // must stay after AuthenticationModule.forRoot() (see rate-limit.module.ts)
    ConditionalModule.registerWhen(
      AiModule.forRootAsync({
        isGlobal: true,
        inject: [ConfigService],
        useFactory: (config: ConfigService) => {
          const selected = selectEmbeddingModel({
            VOYAGE_API_KEY: config.get('VOYAGE_API_KEY'),
            EMBEDDINGS_URL: config.get('EMBEDDINGS_URL'),
            EMBEDDINGS_MODEL: config.get('EMBEDDINGS_MODEL'),
          });
          // registerWhen below already checked this; guard keeps types honest.
          if (!selected) throw new Error('No embedding provider configured');
          return {
            // retry: false → a search query fails fast and falls back to full-text.
            // Re-index can override per call: aiService.embedMany({ ..., retry: { attempts: 3 } }).
            embeddingModels: {
              default: { model: selected.model, retry: false },
            },
          };
        },
      }),
      (env) => selectEmbeddingModel(env) !== null,
    ),
    DatabaseModule,
    // Only here: forRoot() in two modules runs every job twice.
    ScheduleModule.forRoot(),
    // Locks shared by all instances via Postgres (LockStoreModule).
    LocksModule.forRoot(),
    LockStoreModule,
    HealthModule,
    ProductsModule,
    EmbeddingsModule,
    ReindexJobModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_PIPE, useClass: StandardSchemaValidationPipe },
  ],
})
export class AppModule {}
