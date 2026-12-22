import type { ConfigService } from '@nestjs/config';
import type { ChatEnv } from '../agent/select-chat-model.js';
import type { EmbeddingEnv } from '../embeddings/select-embedding-model.js';
import type { Env } from './env.schema.js';

// Only the provider vars: both model selectors ignore everything else.
export function aiEnv(
  config: ConfigService<Env, true>,
): ChatEnv & EmbeddingEnv {
  const get = <K extends keyof ChatEnv | keyof EmbeddingEnv>(k: K) =>
    config.get(k, { infer: true }) as (ChatEnv & EmbeddingEnv)[K];
  return {
    VOYAGE_API_KEY: get('VOYAGE_API_KEY'),
    EMBEDDINGS_URL: get('EMBEDDINGS_URL'),
    EMBEDDINGS_MODEL: get('EMBEDDINGS_MODEL'),
    EMBEDDINGS_PRICE_INPUT: get('EMBEDDINGS_PRICE_INPUT'),
    ANTHROPIC_API_KEY: get('ANTHROPIC_API_KEY'),
    CHAT_URL: get('CHAT_URL'),
    CHAT_MODEL: get('CHAT_MODEL'),
    CHAT_PRICE_INPUT: get('CHAT_PRICE_INPUT'),
    CHAT_PRICE_OUTPUT: get('CHAT_PRICE_OUTPUT'),
    CHAT_PRICE_CACHED_INPUT: get('CHAT_PRICE_CACHED_INPUT'),
  };
}
