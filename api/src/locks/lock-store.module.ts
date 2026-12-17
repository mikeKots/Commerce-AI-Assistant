import { Module } from '@nestjs/common';
import { DrizzleLockStore } from './drizzle-lock.store.js';

// Registers the Postgres lock store with @nestjs/locks (in its constructor).
// Without it, locks would be in-memory: they'd only exclude callers in one
// process, and in production the app refuses to start.
@Module({
  providers: [DrizzleLockStore],
})
export class LockStoreModule {}
