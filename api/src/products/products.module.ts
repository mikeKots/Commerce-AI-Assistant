import { Module } from '@nestjs/common';
import { ProductsService } from './products.service.js';
import { ProductsController } from './products.controller.js';
import { QueryEmbeddingCache } from '../embeddings/query-embedding-cache.js';
import { UsageModule } from '../usage/usage.module.js';

@Module({
  imports: [UsageModule], // SpendGuard: search cap
  controllers: [ProductsController],
  // Factory: the constructor's maxEntries is not a DI dependency.
  providers: [
    ProductsService,
    {
      provide: QueryEmbeddingCache,
      useFactory: () => new QueryEmbeddingCache(),
    },
  ],
  exports: [ProductsService],
})
export class ProductsModule {}
