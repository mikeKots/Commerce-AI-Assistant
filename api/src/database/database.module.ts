import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { Env } from '../config/env.schema.js';
import { DRIZZLE, PG_POOL } from './database.constants.js';

const logger = new Logger('Database');

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const pool = new Pool({
          connectionString: config.get('DATABASE_URL', { infer: true }),
        });
        pool.on('error', (err) =>
          logger.error(`Idle PG client error: ${err.message}`),
        );
        return pool;
      },
    },
    {
      provide: DRIZZLE,
      inject: [PG_POOL], // фабрика DRIZZLE отримує пул з DI
      useFactory: (pool: Pool) => drizzle({ client: pool }),
    },
  ],
  exports: [DRIZZLE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown() {
    await this.pool.end(); // закрити всі з'єднання при SIGTERM/Ctrl+C
  }
}
