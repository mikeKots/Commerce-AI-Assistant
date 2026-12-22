import { Injectable } from '@nestjs/common';
import { AgentFunction } from '@nestjs/ai';
import { Authenticate } from '@nestjs/authentication';
import { Tool } from '@nestjs/mcp';
import { z } from 'zod';
import { dbText, MAX_INT4 } from '../products/products.schemas.js';
import { ProductsService } from '../products/products.service.js';
import { PaidProviderCall } from '../rate-limit/paid-provider-call.decorator.js';

const SEARCH = {
  name: 'search_products',
  description:
    'Search the catalog by meaning or exact SKU. Returns the best matches first. ' +
    'priceCents is the price in integer cents (4900 = 49.00). ' +
    'When the shopper states a budget, pass it as maxPriceCents.',
  inputSchema: z.object({
    query: dbText.min(1).max(200).describe('What the shopper wants, or a SKU'),
    limit: z.number().int().min(1).max(10).default(5),
    maxPriceCents: z
      .number()
      .int()
      .min(0)
      .max(MAX_INT4)
      .optional()
      .describe(
        'Only products at or below this price, in cents (under $30 → 3000)',
      ),
  }),
};

const GET = {
  name: 'get_product',
  description: 'Get one product by its numeric id (from search_products).',
  inputSchema: z.object({ id: z.number().int().positive().max(MAX_INT4) }),
};

// Read-only tools for the agent (@AgentFunction) and MCP clients (@Tool).
// Same ProductsService as HTTP, so search behaves identically everywhere.
// The global auth guard also runs on tool calls: same policy as the HTTP
// product reads (key optional, checked when sent).
@Authenticate({ optional: true })
@Injectable()
export class ProductTools {
  constructor(private readonly products: ProductsService) {}

  @AgentFunction(SEARCH)
  @Tool({ ...SEARCH, annotations: { readOnlyHint: true } })
  @PaidProviderCall()
  search({
    query,
    limit,
    maxPriceCents,
  }: {
    query: string;
    limit: number;
    maxPriceCents?: number;
  }) {
    return this.products.search(query, limit, maxPriceCents);
  }

  @AgentFunction(GET)
  @Tool({ ...GET, annotations: { readOnlyHint: true } })
  async get({ id }: { id: number }) {
    // A plain value, not a thrown error: "not found" is an answer the model can use.
    return (
      (await this.products.findById(id)) ?? {
        error: `no product with id ${id}`,
      }
    );
  }
}
