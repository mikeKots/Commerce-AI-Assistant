import { describe, expect, it } from 'vitest';
import { selectEmbeddingModel } from './select-embedding-model.js';

// Provider factories only build model objects; no network call happens here.
// `model` is typed as `EmbeddingModel` (string | object), so read its fields loosely.
function describeModel(model: unknown) {
  const { provider, modelId } = model as { provider: string; modelId: string };
  return { provider, modelId };
}

describe('selectEmbeddingModel', () => {
  it('picks Voyage when an API key is set', () => {
    const selected = selectEmbeddingModel({ VOYAGE_API_KEY: 'test-key' });

    expect(selected?.id).toBe('voyage-4');
    expect(describeModel(selected?.model)).toEqual({
      provider: 'voyage.embedding',
      modelId: 'voyage-4',
    });
  });

  it('prefers Voyage over an OpenAI-compatible URL when both are set', () => {
    const selected = selectEmbeddingModel({
      VOYAGE_API_KEY: 'test-key',
      EMBEDDINGS_URL: 'http://localhost:11434/v1',
      EMBEDDINGS_MODEL: 'custom-model',
    });

    expect(selected?.id).toBe('voyage-4');
    expect(describeModel(selected?.model).provider).toBe('voyage.embedding');
  });

  it('picks the OpenAI-compatible provider with nomic-embed-text by default', () => {
    const selected = selectEmbeddingModel({
      EMBEDDINGS_URL: 'http://localhost:11434/v1',
    });

    expect(selected?.id).toBe('nomic-embed-text');
    expect(describeModel(selected?.model)).toEqual({
      provider: 'local.embedding',
      modelId: 'nomic-embed-text',
    });
  });

  it('uses EMBEDDINGS_MODEL as the model id when set', () => {
    const selected = selectEmbeddingModel({
      EMBEDDINGS_URL: 'http://localhost:11434/v1',
      EMBEDDINGS_MODEL: 'mxbai-embed-large',
    });

    expect(selected?.id).toBe('mxbai-embed-large');
    expect(describeModel(selected?.model).modelId).toBe('mxbai-embed-large');
  });

  it('falls back to the default model when EMBEDDINGS_MODEL is empty', () => {
    const selected = selectEmbeddingModel({
      EMBEDDINGS_URL: 'http://localhost:11434/v1',
      EMBEDDINGS_MODEL: '',
    });

    expect(selected?.id).toBe('nomic-embed-text');
  });

  it('returns null when nothing is configured', () => {
    expect(selectEmbeddingModel({})).toBeNull();
  });

  it('treats empty strings from a copied .env.example as unset', () => {
    expect(
      selectEmbeddingModel({
        VOYAGE_API_KEY: '',
        EMBEDDINGS_URL: '',
        EMBEDDINGS_MODEL: '',
      }),
    ).toBeNull();
  });
});
