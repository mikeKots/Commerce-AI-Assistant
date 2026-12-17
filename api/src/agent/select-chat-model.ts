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
export function selectChatModel(env: ChatEnv): AiModelDefinition | null {
  if (env.ANTHROPIC_API_KEY) {
    return {
      model: createAnthropic({ apiKey: env.ANTHROPIC_API_KEY })(
        env.CHAT_MODEL || 'claude-haiku-5-5',
      ),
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
