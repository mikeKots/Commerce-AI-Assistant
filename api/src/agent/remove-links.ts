import { wrapLanguageModel, type LanguageModelMiddleware } from 'ai';

// Product text is written by other people and can talk the model into sending
// a shopper to a fake payment page; the instructions alone don't stop that.
// The catalog has no product URLs, so no link in an answer is legitimate.
// shortcut: removes every link; allow the store's own domain once products have URLs.
const REPLACEMENT = '[link removed]';

// None of these can be inside a match, so text can be cleaned piece by piece
// between them (CJK punctuation: those languages put no spaces around links).
const BREAK = '\\s，。！？；：、';
const REST = `[^${BREAK}<>()\\[\\]"'*]*`;

const LINK = new RegExp(
  [
    `(?<=\\]\\()[^${BREAK})]+`, // any target of a markdown link or image
    `(?:[a-z][a-z0-9+.-]*:)?//${REST}`, // https://x, //x
    `\\b\\d{1,3}(?:\\.\\d{1,3}){3}\\b(?:[:/]${REST})?`, // 10.0.0.1/pay
    // evil.com, evil.com/pay, help@evil.com, магазин.укр
    `(?:[\\p{L}\\p{N}._%+-]+@)?(?:[\\p{L}\\p{N}_-]+\\.)+(?:xn--[a-z0-9-]+|\\p{L}{2,})(?:[:/?#]${REST})?`,
  ].join('|'),
  'giu',
);
const UP_TO_LAST_BREAK = new RegExp(`^[^]*[${BREAK}]`, 'u');

export function removeLinks(text: string): string {
  return text.replace(LINK, REPLACEMENT);
}

const middleware: LanguageModelMiddleware = {
  specificationVersion: 'v4',
  wrapGenerate: async ({ doGenerate }) => {
    const result = await doGenerate();
    return {
      ...result,
      content: result.content.map((part) =>
        part.type === 'text' ? { ...part, text: removeLinks(part.text) } : part,
      ),
    };
  },
  wrapStream: async ({ doStream }) => {
    const { stream, ...rest } = await doStream();
    // Unfinished last word of each text block: it may be the start of a link.
    const pending = new Map<string, string>();
    type Part = typeof stream extends ReadableStream<infer P> ? P : never;
    return {
      ...rest,
      stream: stream.pipeThrough(
        new TransformStream<Part, Part>({
          transform(part, controller) {
            if (part.type === 'text-delta') {
              const text = (pending.get(part.id) ?? '') + part.delta;
              const ready = UP_TO_LAST_BREAK.exec(text)?.[0] ?? '';
              pending.set(part.id, text.slice(ready.length));
              if (ready) {
                controller.enqueue({ ...part, delta: removeLinks(ready) });
              }
              return;
            }
            if (part.type === 'text-end') {
              const text = pending.get(part.id);
              pending.delete(part.id);
              if (text) {
                controller.enqueue({
                  type: 'text-delta',
                  id: part.id,
                  delta: removeLinks(text),
                });
              }
            }
            controller.enqueue(part);
          },
        }),
      ),
    };
  },
};

// Around the model, not in the controller: every caller (chat, eval) is covered.
export function withoutLinks(
  model: Parameters<typeof wrapLanguageModel>[0]['model'],
) {
  return wrapLanguageModel({ model, middleware });
}
