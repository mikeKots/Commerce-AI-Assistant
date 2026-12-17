import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { ApiKeysService } from './api-keys.service.js';

// Usage:
//   npm run api-key:create -- <name> [expiresInDays]
//   npm run api-key:revoke -- <id>
const [command, arg, days] = process.argv.slice(2);

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'], // keep the printed key easy to find
});
try {
  const keys = app.get(ApiKeysService);
  const expiresInDays = days === undefined ? undefined : Number(days);
  if (
    expiresInDays !== undefined &&
    !(Number.isInteger(expiresInDays) && expiresInDays > 0)
  ) {
    // 'abc' → NaN → Invalid Date: refuse instead of failing inside the insert.
    console.error(`expiresInDays must be a positive integer, got "${days}"`);
    process.exitCode = 1;
  } else if (command === 'create' && arg) {
    const created = await keys.create(arg, expiresInDays);
    console.log(`key:     ${created.key}`);
    console.log(`id:      ${created.id}`);
    console.log(`expires: ${created.expiresAt?.toISOString() ?? 'never'}`);
    console.log('Store it now: it is not saved and cannot be shown again.');
  } else if (command === 'revoke' && arg) {
    if (await keys.revoke(arg)) {
      console.log(`revoked ${arg}`);
    } else {
      console.error(`no active key ${arg}`);
      process.exitCode = 1;
    }
  } else {
    console.error('usage: api-key create <name> [days] | revoke <id>');
    process.exitCode = 1; // non-zero → scripts/CI notice the failure
  }
} finally {
  await app.close();
}
