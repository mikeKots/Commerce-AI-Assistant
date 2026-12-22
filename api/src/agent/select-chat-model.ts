import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { AiModelDefinition } from '@nestjs/ai';

export interface ChatEnv {
  ANTHROPIC_API_KEY?: string;
  CHAT_URL?: string;
  CHAT_MODEL?: string;
}

// Priority: Anthropic key > OpenAI-compatible URL (Ollama) > none (agent off).
// Same rules as selectEmbeddingModel: empty strings count as unset.
const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
// USD per 1M tokens, list price checked 2026-12-22
const DEFAULT_ANTHROPIC_PRICING = {
  input: 0.1,
  output: 0.5,
  cachedInput: 0.01,
};

export function selectChatModel(
  env: ChatEnv,
  warn?: (message: string) => void,
): AiModelDefinition | null {
  if (env.ANTHROPIC_API_KEY) {
    const id = env.CHAT_MODEL || DEFAULT_ANTHROPIC_MODEL;
    const priced = id === DEFAULT_ANTHROPIC_MODEL;
    if (!priced) {
      warn?.(
        `Chat model "${id}" has no price: /usage shows cost 0 for it; token counts are still recorded`,
      );
    }
    return {
      model: createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(id),
      ...(priced && { pricing: DEFAULT_ANTHROPIC_PRICING }),
    };
  }
  if (env.CHAT_URL) {
    return {
      model: createOpenAICompatible({ name: 'local', baseURL: env.CHAT_URL })(
        env.CHAT_MODEL || 'qwen3:8b',
      ),
      // Local reasoning models (qwen3) think for ~30 s per step by default;
      // measured 0.4 s without. Ignored by models that don't reason.
      providerOptions: { local: { reasoningEffort: 'none' } },
    };
  }
  return null;
}
