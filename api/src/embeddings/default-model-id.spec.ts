import { describe, expect, it } from 'vitest';
import { AiEmbeddingModels } from '@nestjs/ai';
import { FakeEmbeddingModel, FakeModel } from '@nestjs/ai/testing';
import { defaultModelId } from './default-model-id.js';

// Real AiEmbeddingModels (not a hand-made mock): the test also pins how
// @nestjs/ai reports "no embedding model", which an upgrade could change.
describe('defaultModelId', () => {
  it('returns null when AiModule is not registered (undefined)', () => {
    expect(defaultModelId(undefined)).toBeNull();
  });

  it('returns null when only chat models are configured', () => {
    const models = new AiEmbeddingModels({
      models: { default: new FakeModel() },
    });

    expect(defaultModelId(models)).toBeNull();
  });

  it('returns null when embedding models exist but none is named "default"', () => {
    const models = new AiEmbeddingModels({
      embeddingModels: {
        other: new FakeEmbeddingModel([], { modelId: 'other-model' }),
      },
    });

    expect(defaultModelId(models)).toBeNull();
  });

  it('returns modelId of the "default" model object', () => {
    const models = new AiEmbeddingModels({
      embeddingModels: {
        default: new FakeEmbeddingModel([], { modelId: 'nomic-embed-text' }),
      },
    });

    expect(defaultModelId(models)).toBe('nomic-embed-text');
  });

  it('accepts the { model, ...settings } definition form', () => {
    // app.module.ts registers it this way: { model, retry: false }.
    const models = new AiEmbeddingModels({
      embeddingModels: {
        default: {
          model: new FakeEmbeddingModel([], { modelId: 'voyage-4' }),
          retry: false,
        },
      },
    });

    expect(defaultModelId(models)).toBe('voyage-4');
  });
});
