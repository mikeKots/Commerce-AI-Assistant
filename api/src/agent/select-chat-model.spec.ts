import { selectChatModel } from './select-chat-model.js';

// Factories only build model objects; no network call happens here.
function describeModel(model: unknown) {
  const { provider, modelId } = model as { provider: string; modelId: string };
  return { provider, modelId };
}

describe('selectChatModel', () => {
  it.each([
    [
      'Anthropic key → Claude Haiku by default',
      { ANTHROPIC_API_KEY: 'k' },
      { provider: 'anthropic.messages', modelId: 'claude-haiku-5-5' },
    ],
    [
      'Anthropic key wins over a URL; CHAT_MODEL overrides the model',
      {
        ANTHROPIC_API_KEY: 'k',
        CHAT_URL: 'http://x/v1',
        CHAT_MODEL: 'claude-sonnet-5-5',
      },
      { provider: 'anthropic.messages', modelId: 'claude-sonnet-5-5' },
    ],
    [
      'URL → OpenAI-compatible with qwen3:8b by default',
      { CHAT_URL: 'http://localhost:11434/v1' },
      { provider: 'local.chat', modelId: 'qwen3:8b' },
    ],
    [
      'URL + CHAT_MODEL',
      { CHAT_URL: 'http://localhost:11434/v1', CHAT_MODEL: 'llama3.2' },
      { provider: 'local.chat', modelId: 'llama3.2' },
    ],
  ])('%s', (_, env, expected) => {
    expect(describeModel(selectChatModel(env)?.model)).toEqual(expected);
  });

  it('turns reasoning off for the local provider only', () => {
    expect(
      selectChatModel({ CHAT_URL: 'http://x/v1' })?.providerOptions,
    ).toEqual({
      local: { reasoningEffort: 'none' },
    });
    expect(
      selectChatModel({ ANTHROPIC_API_KEY: 'k' })?.providerOptions,
    ).toBeUndefined();
  });

  it.each([
    ['nothing set', {}],
    [
      'empty values (copied .env.example)',
      { ANTHROPIC_API_KEY: '', CHAT_URL: '', CHAT_MODEL: 'x' },
    ],
  ])('%s → null (agent off)', (_, env) => {
    expect(selectChatModel(env)).toBeNull();
  });
});
