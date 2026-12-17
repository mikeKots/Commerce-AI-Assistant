import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url(),
  VOYAGE_API_KEY: z.string().optional(),
  EMBEDDINGS_URL: z.string().optional(),
  EMBEDDINGS_MODEL: z.string().optional(),
  // Requests per minute per client (API key, else IP), all routes.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(100),
  // Stricter limit for routes that call a paid AI provider (search embeds every query).
  PAID_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
});
export type Env = z.infer<typeof envSchema>;
