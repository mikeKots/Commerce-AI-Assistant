import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { AiEmbeddingModelPricing } from '@nestjs/ai';
import type { EmbeddingModel } from 'ai';
import { createVoyage } from 'voyage-ai-provider';

export interface EmbeddingEnv {
  VOYAGE_API_KEY?: string;
  EMBEDDINGS_URL?: string;
  EMBEDDINGS_MODEL?: string;
  /** USD per 1M tokens; wins over the built-in price. */
  EMBEDDINGS_PRICE_INPUT?: number;
}

export interface SelectedEmbeddingModel {
  /** Saved in product_embeddings.model: a new id means re-index. */
  id: string;
  model: EmbeddingModel;
  /** Absent for local models unless priced via env: they cost nothing. */
  pricing?: AiEmbeddingModelPricing;
}

// Priority: Voyage key > OpenAI-compatible URL (Ollama) > none (full-text only).
// Empty strings count as unset, so a copied .env.example (`VOYAGE_API_KEY=`) means "none".
export function selectEmbeddingModel(
  env: EmbeddingEnv,
): SelectedEmbeddingModel | null {
  const input = env.EMBEDDINGS_PRICE_INPUT;
  const envPricing = input === undefined ? undefined : { input };
  if (env.VOYAGE_API_KEY) {
    const id = 'voyage-4';
    return {
      id,
      model: createVoyage({ apiKey: env.VOYAGE_API_KEY }).embeddingModel(id),
      // USD per 1M tokens, list price checked 2026-12-22 (the free tier of
      // 200M tokens is not modeled).
      pricing: envPricing ?? { input: 0.06 },
    };
  }
  if (env.EMBEDDINGS_URL) {
    // Multilingual: foreign-language recall@10 31.9 vs 11.6 for
    // nomic-embed-text, same English quality (ESCI eval, api/README.md).
    const id = env.EMBEDDINGS_MODEL || 'bge-m3';
    return {
      id,
      model: createOpenAICompatible({
        name: 'local',
        baseURL: env.EMBEDDINGS_URL,
      }).embeddingModel(id),
      ...(envPricing && { pricing: envPricing }),
    };
  }
  return null;
}
