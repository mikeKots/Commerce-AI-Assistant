import { z } from 'zod';
import { validateCronExpression } from 'cron';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.url(),
  VOYAGE_API_KEY: z.string().optional(),
  EMBEDDINGS_URL: z.string().optional(),
  EMBEDDINGS_MODEL: z.string().optional(),
  // Agent LLM: Anthropic key > OpenAI-compatible URL (Ollama) > agent off.
  ANTHROPIC_API_KEY: z.string().optional(),
  CHAT_URL: z.string().optional(),
  CHAT_MODEL: z.string().optional(),
  // Requests per minute per client (API key, else IP), all routes.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(100),
  // Stricter limit for routes that call a paid AI provider (search embeds every query).
  PAID_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  // Max cosine distance for vector matches (0 < x < 2); overrides the
  // built-in per-model value. Empty/unset = built-in (none for most models).
  VECTOR_MAX_DISTANCE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().gt(0).lt(2).optional(),
  ),
  // When to embed new/changed products (cron, server time zone). Empty = off
  // (CLI-only). A typo fails startup instead of silently never running.
  REINDEX_CRON: z
    .string()
    .trim()
    .default('*/5 * * * *')
    .refine((v) => v === '' || validateCronExpression(v).valid, {
      message: 'must be a cron expression, e.g. "*/5 * * * *", or empty',
    }),
});
export type Env = z.infer<typeof envSchema>;
