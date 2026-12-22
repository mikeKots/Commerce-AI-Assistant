import type { AiModuleOptions } from '@nestjs/ai';
import type { UsageMeter } from './usage-meter.js';

// Counted here, once for the whole app, so call sites only pass a `label`.
export function usageHooks(
  meter: UsageMeter,
): Pick<AiModuleOptions, 'onUsage' | 'onEmbeddingUsage'> {
  return {
    onUsage: ({ model, label = 'unlabeled', usage, cost = 0 }) =>
      meter.record(
        { provider: model.provider, model: model.modelId, label },
        {
          calls: 1,
          inputTokens: usage.inputTokens,
          outputTokens: usage.outputTokens,
          costUsd: cost,
        },
      ),
    onEmbeddingUsage: ({ model, label = 'unlabeled', usage, cost = 0 }) =>
      meter.record(
        { provider: model.provider, model: model.modelId, label },
        {
          calls: 1,
          inputTokens: usage.tokens,
          outputTokens: 0,
          costUsd: cost,
        },
      ),
  };
}
