import { z } from 'zod';

// Limits of the Postgres types behind these fields. Without them a bad value
// fails inside the query and the client gets a 500 instead of a 400.
export const MAX_INT4 = 2_147_483_647;
export const dbText = z
  .string()
  .trim()
  .refine((s) => !s.includes('\0'), 'must not contain a NUL character');

export const createProductSchema = z.object({
  sku: dbText.min(1).max(255),
  name: dbText.min(1).max(255),
  priceCents: z.int().nonnegative().max(MAX_INT4),
  description: dbText.max(5000).optional(),
});
export type CreateProduct = z.infer<typeof createProductSchema>;

export const updateProductSchema = createProductSchema
  .partial() // all fields is optional
  .refine((o) => Object.keys(o).length > 0, 'at least one field required');
export type UpdateProduct = z.infer<typeof updateProductSchema>;

export const idParamSchema = z.coerce.number().int().positive().max(MAX_INT4);

export const listProductsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  after: z.coerce.number().int().positive().max(MAX_INT4).optional(),
});
export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;

export const searchProductsQuerySchema = z.object({
  // trim first, then min(1): "   " becomes "" and is rejected → 400,
  // so the DB never gets an empty tsquery.
  q: dbText.min(1).max(200),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
export type SearchProductsQuery = z.infer<typeof searchProductsQuerySchema>;

export const suggestProductsQuerySchema = z.object({
  q: dbText.min(1).max(100),
  limit: z.coerce.number().int().min(1).max(10).default(5),
});
export type SuggestProductsQuery = z.infer<typeof suggestProductsQuerySchema>;
