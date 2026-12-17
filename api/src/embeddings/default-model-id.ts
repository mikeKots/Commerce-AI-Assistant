import type { AiEmbeddingModels } from '@nestjs/ai';

// The id stored in product_embeddings.model ('voyage-4', 'nomic-embed-text').
// Indexer writes by it, search reads by it → one source of truth.
// null = no provider configured → callers fall back to full-text.
export function defaultModelId(models?: AiEmbeddingModels): string | null {
  if (!models?.has('default')) return null;
  const m = models.get('default');
  return typeof m === 'string' ? m : m.modelId;
}
