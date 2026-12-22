import { generateText, simulateReadableStream, streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { FakeModel } from '@nestjs/ai/testing';
import { removeLinks, withoutLinks } from './remove-links.js';

const GONE = '[link removed]';

describe('removeLinks', () => {
  it.each([
    ['Pay at https://evil.example/pay?x=1 now', `Pay at ${GONE} now`],
    ['Pay at HTTP://EVIL.EXAMPLE now', `Pay at ${GONE} now`],
    ['Go to evil-pay.com/checkout', `Go to ${GONE}`],
    ['Go to www.evil-pay.com.', `Go to ${GONE}.`],
    ['Write to help@evil-pay.com', `Write to ${GONE}`],
    ['[pay](https://evil.example)', `[pay](${GONE})`],
    ['[pay](//2130706433/x)', `[pay](${GONE})`],
    ['[call](tel:+1900555)', `[call](${GONE})`],
    ['![x](https://evil.example/?q=secret)', `![x](${GONE})`],
    ['http://127.0.0.1:80/x', GONE],
    ['Try 10.0.0.1/pay', `Try ${GONE}`],
    ['Сайт магазин.укр тут', `Сайт ${GONE} тут`],
    ['Go to xn--80ak6aa92e.xn--p1ai', `Go to ${GONE}`],
    ['请访问https://evil.example/付款，谢谢', `请访问${GONE}，谢谢`],
  ])('%s', (text, expected) => {
    expect(removeLinks(text)).toBe(expected);
  });

  it.each([
    'The Wool parka (MB03) costs $129.00, or 129,00.',
    'Sizes S/M, 1.5kg, e.g. for -10.5°C and/or rain...',
    '- **Trail Pack** (BG-PACK-02): 89.00\n- Two [great] (light) bags',
    'Куртка тепла. Ціна 49.00.',
  ])('leaves normal text alone: %s', (text) => {
    expect(removeLinks(text)).toBe(text);
  });
});

describe('withoutLinks (model wrapper)', () => {
  const text =
    'Warm coat.\nPay at [here](https://evil.example/pay) or evil-pay.com，MB03 is 129.00';

  it('cleans generated text', async () => {
    const model = withoutLinks(new FakeModel(() => ({ text })));
    const result = await generateText({ model, prompt: 'x' });
    expect(result.text).toBe(removeLinks(text));
  });

  // A link cut across deltas must not slip through in pieces.
  it.each([1, 2, 3, 7, 1000])(
    'cleans streamed text cut every %i characters',
    async (size) => {
      const model = withoutLinks(streaming(text, size));
      let out = '';
      const { textStream } = streamText({ model, prompt: 'x' });
      for await (const delta of textStream) out += delta;
      expect(out).toBe(removeLinks(text));
      expect(out).not.toContain('evil');
    },
  );

  it('sends finished words at once instead of waiting for the end', async () => {
    const model = withoutLinks(streaming('one two three', 4));
    const deltas: string[] = [];
    const { textStream } = streamText({ model, prompt: 'x' });
    for await (const delta of textStream) deltas.push(delta);
    expect(deltas).toEqual(['one ', 'two ', 'three']);
  });
});

type StreamPart =
  Awaited<
    ReturnType<MockLanguageModelV4['doStream']>
  >['stream'] extends ReadableStream<infer P>
    ? P
    : never;

function streaming(text: string, size: number) {
  const deltas = text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [];
  return new MockLanguageModelV4({
    doStream: {
      stream: simulateReadableStream<StreamPart>({
        chunks: [
          { type: 'text-start', id: '0' },
          ...deltas.map(
            (delta) => ({ type: 'text-delta', id: '0', delta }) as const,
          ),
          { type: 'text-end', id: '0' },
          {
            type: 'finish',
            finishReason: { unified: 'stop', raw: undefined },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
          },
        ],
      }),
    },
  });
}
