import type { AiEmbeddingUsageEvent, AiUsageEvent } from '@nestjs/ai';
import { usageHooks } from './usage-hooks.js';
import type { UsageMeter } from './usage-meter.js';

const model = { provider: 'anthropic.messages', modelId: 'claude-haiku-5-5' };
const usage = { inputTokens: 100, outputTokens: 20 };

describe('usageHooks', () => {
  const record = vi.fn();
  const hooks = usageHooks({ record } as unknown as UsageMeter);

  beforeEach(() => record.mockClear());

  it('records an LLM step with its tokens and cost', () => {
    void hooks.onUsage!({
      label: 'agent',
      model,
      usage,
      cost: 0.00002,
    } as AiUsageEvent);

    expect(record).toHaveBeenCalledWith(
      { provider: model.provider, model: model.modelId, label: 'agent' },
      { calls: 1, inputTokens: 100, outputTokens: 20, costUsd: 0.00002 },
    );
  });

  it('records an embedding op with tokens as input', () => {
    void hooks.onEmbeddingUsage!({
      label: 'search',
      model: { provider: 'voyage.embedding', modelId: 'voyage-4' },
      usage: { tokens: 10 },
      cost: 6e-7,
    } as AiEmbeddingUsageEvent);

    expect(record).toHaveBeenCalledWith(
      { provider: 'voyage.embedding', model: 'voyage-4', label: 'search' },
      { calls: 1, inputTokens: 10, outputTokens: 0, costUsd: 6e-7 },
    );
  });

  it("labels unlabeled calls 'unlabeled' and counts unpriced ones as free", () => {
    void hooks.onUsage!({ model, usage } as AiUsageEvent);
    void hooks.onEmbeddingUsage!({
      model,
      usage: { tokens: 1 },
    } as AiEmbeddingUsageEvent);

    for (const [key, delta] of record.mock.calls) {
      expect(key).toMatchObject({ label: 'unlabeled' });
      expect(delta).toMatchObject({ costUsd: 0 });
    }
    expect(record).toHaveBeenCalledTimes(2);
  });
});
