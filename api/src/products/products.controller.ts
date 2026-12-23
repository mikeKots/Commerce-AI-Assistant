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
  searchProductsQuerySchema,
  type SearchProductsQuery,
  suggestProductsQuerySchema,
  type SuggestProductsQuery,
} from './products.schemas.js';
import { PG_ERROR, violatedConstraint } from '../database/pg-errors.js';
import { Authenticate } from '@nestjs/authentication';
import { PaidProviderCall } from '../rate-limit/paid-provider-call.decorator.js';

// Known unique constraints → client-facing message; anything else stays a 409.
function conflict(constraint: string, body: Partial<CreateProduct>) {
  if (constraint === 'products_sku_key') {
    return new ConflictException(`sku "${body.sku}" already exists`);
  }
  return new ConflictException('product conflicts with an existing product');
}

@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  // Optional auth: anonymous reads allowed, but a sent key is checked
  // (bad key → 401) so keyed clients get their own rate-limit budget.
  @Authenticate({ optional: true })
  @Get()
  list(@Query({ schema: listProductsQuerySchema }) query: ListProductsQuery) {
    return this.products.list(query);
  }

  // MUST be declared before ':id': Nest matches routes in declaration order,
  // and GET /products/search would otherwise hit ':id' → zod rejects
  // "search" as a number → 400.
  @Authenticate({ optional: true })
  @PaidProviderCall() // every query = one embedding request
  @Get('search')
  search(
    @Query({ schema: searchProductsQuerySchema }) query: SearchProductsQuery,
  ) {
    return this.products.search(query.q, query.limit);
  }

  // As-you-type: no provider call, so only the default rate limit.
  // Before ':id' for the same reason as search.
  @Authenticate({ optional: true })
  @Get('suggest')
  suggest(
    @Query({ schema: suggestProductsQuerySchema }) query: SuggestProductsQuery,
  ) {
    return this.products.suggest(query.q, query.limit);
  }

  @Post() // 201 by default
  async create(@Body({ schema: createProductSchema }) body: CreateProduct) {
    try {
      return await this.products.create(body);
    } catch (err) {
      const constraint = violatedConstraint(err, PG_ERROR.uniqueViolation);
      if (constraint !== null) throw conflict(constraint, body);
      throw err; // unknown error → let Nest answer 500
    }
  }

  @Authenticate({ optional: true })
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
      if (!product) throw await this.notWritable(id);
      return product;
    } catch (err) {
      const constraint = violatedConstraint(err, PG_ERROR.uniqueViolation);
      if (constraint !== null) throw conflict(constraint, body);
      throw err; // unknown error → let Nest answer 500
    }
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT) // 204: success, no body
  async remove(@Param('id', { schema: idParamSchema }) id: number) {
    const deleted = await this.products.remove(id);
    if (!deleted) throw await this.notWritable(id);
  }

  private async notWritable(id: number) {
    return (await this.products.findById(id))
      ? new ConflictException(
          `product ${id} is imported from the store: change it there`,
        )
      : new NotFoundException(`product with ${id} not found`);
  }
}
