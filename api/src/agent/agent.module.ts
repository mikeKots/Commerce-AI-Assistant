import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module.js';
import { AgentController } from './agent.controller.js';
import { ProductTools } from './product-tools.js';

@Module({
  imports: [ProductsModule],
  controllers: [AgentController],
  providers: [ProductTools],
})
export class AgentModule {}
