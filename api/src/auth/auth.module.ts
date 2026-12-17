import { Module } from '@nestjs/common';
import { ApiKeyAuth } from './api-key.auth.js';
import { ApiKeysService } from './api-keys.service.js';

@Module({
  providers: [ApiKeyAuth, ApiKeysService],
  exports: [ApiKeysService], // CLI + e2e use it; ApiKeyAuth is internal
})
export class AuthModule {}
