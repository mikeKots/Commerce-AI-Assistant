import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module.js';
import { UsageModule } from '../usage/usage.module.js';
import { AgentController } from './agent.controller.js';
import { ProductTools } from './product-tools.js';

@Module({
  imports: [ProductsModule, UsageModule],
  controllers: [AgentController],
  providers: [ProductTools],
})
export class AgentModule {}
