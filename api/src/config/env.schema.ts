import { z } from 'zod';
import { validateCronExpression } from 'cron';

// Empty string (a copied .env.example) = unset.
const optionalNumber = (n: z.ZodNumber) =>
  z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().pipe(n).optional(),
  );
// USD per 1M tokens; overrides the built-in price of the selected model.
const price = () => optionalNumber(z.number().min(0));
// USD per UTC day, all instances. Unset = no cap.
const cap = () => optionalNumber(z.number().positive());

// Server time zone. Empty = off (CLI-only). A typo fails startup instead of
// silently never running.
const cron = (byDefault: string) =>
  z
    .string()
    .trim()
    .default(byDefault)
    .refine((v) => v === '' || validateCronExpression(v).valid, {
      message: 'must be a cron expression, e.g. "*/5 * * * *", or empty',
    });

// An address, a CIDR range, or one of Express' named private ranges. No `true`,
// hop counts or /0: a caller reaching the API directly could forge its IP.
const proxyAddress = z
  .union([
    z.enum(['loopback', 'linklocal', 'uniquelocal']),
    z.ipv4(),
    z.ipv6(),
    z.cidrv4(),
    z.cidrv6(),
  ])
  .refine((v) => !v.endsWith('/0'), { message: 'must not trust everyone' });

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
  CHAT_PRICE_INPUT: price(),
  CHAT_PRICE_OUTPUT: price(),
  CHAT_PRICE_CACHED_INPUT: price(),
  EMBEDDINGS_PRICE_INPUT: price(),
  // Over cap: the agent answers 503, search falls back to full-text.
  AGENT_SPEND_CAP_USD_DAILY: cap(),
  SEARCH_SPEND_CAP_USD_DAILY: cap(),
  // Requests per minute per client (API key, else IP), all routes.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(100),
  // Stricter limit for routes that call a paid AI provider (search embeds every query).
  PAID_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(20),
  // Reverse proxies whose X-Forwarded-For is believed, comma-separated.
  // Empty = none: clients are counted by the connecting IP.
  TRUST_PROXY: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(proxyAddress)),
  // Max cosine distance for vector matches (0 < x < 2); overrides the
  // built-in per-model value. Empty/unset = built-in (none for most models).
  VECTOR_MAX_DISTANCE: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().gt(0).lt(2).optional(),
  ),
  // When to embed new/changed products.
  REINDEX_CRON: cron('*/5 * * * *'),
  // Store to import the catalog from; empty = products come over the API only.
  MAGENTO_URL: z
    .union([z.literal(''), z.url({ protocol: /^https?$/ })])
    .default(''),
  // Magento store view code (language, currency); empty = the default view.
  MAGENTO_STORE_VIEW: z
    .string()
    .regex(/^\w*$/, 'letters, digits and _ only')
    .default(''),
  CATALOG_SYNC_CRON: cron('0 * * * *'),
});
export type Env = z.infer<typeof envSchema>;
