import { Module } from '@nestjs/common';
import { ProductsService } from './products.service.js';
import { ProductsController } from './products.controller.js';
import { QueryEmbeddingCache } from '../embeddings/query-embedding-cache.js';

@Module({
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
