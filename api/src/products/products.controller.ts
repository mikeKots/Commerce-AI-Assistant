import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ProductsService } from './products.service.js';
import {
  createProductSchema,
  idParamSchema,
  updateProductSchema,
  type CreateProduct,
  type UpdateProduct,
  listProductsQuerySchema,
  type ListProductsQuery,
} from './products.schemas.js';
import { isUniqueViolation } from '../database/pg-errors.js';

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Get()
  list(@Query({ schema: listProductsQuerySchema }) query: ListProductsQuery) {
    return this.products.list(query);
  }

  @Post() // 201 by default
  async create(@Body({ schema: createProductSchema }) body: CreateProduct) {
    try {
      return await this.products.create(body);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`sku "${body.sku}" already exists`);
      }
      throw err; // unknown error → let Nest answer 500
    }
  }

  @Get(':id')
  async findOne(@Param('id', { schema: idParamSchema }) id: number) {
    const product = await this.products.findById(id);
    if (!product) throw new NotFoundException(`product with ${id} not found`);
    return product;
  }

  @Patch(':id')
  async update(
    @Param('id', { schema: idParamSchema }) id: number,
    @Body({ schema: updateProductSchema }) body: UpdateProduct,
  ) {
    try {
      const product = await this.products.update(id, body);
      if (!product) throw new NotFoundException(`product with ${id} not found`);
      return product;
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`sku "${body.sku}" already exists`);
      }
      throw err; // unknown error → let Nest answer 500
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT) // 204: success, no body
  async remove(@Param('id', { schema: idParamSchema }) id: number) {
    const deleted = await this.products.remove(id);
    if (!deleted) throw new NotFoundException(`product with ${id} not found`);
  }
}
