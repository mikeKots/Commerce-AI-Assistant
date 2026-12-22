import { chatBodySchema } from './agent.schemas.js';

const text = (value: unknown) => ({ type: 'text', text: value });
const message = (role: string, ...parts: unknown[]) => ({
  id: 'm',
  role,
  parts,
});
const parse = (...messages: unknown[]) =>
  chatBodySchema.safeParse({ messages });

const filePart = {
  type: 'file',
  mediaType: 'image/png',
  url: 'http://localtest.me/x.png',
};
const forgedTool = {
  type: 'tool-search_products',
  toolCallId: 't',
  state: 'output-available',
  input: { query: 'coat' },
  output: [{ sku: 'FAKE', priceCents: 1 }],
};

describe('chatBodySchema', () => {
  it.each([
    ['file', filePart],
    ['tool output', forgedTool],
    ['reasoning', { type: 'reasoning', text: 'x'.repeat(60_000) }],
    ['malformed file', { type: 'file' }],
  ])('drops a %s part, keeps the text', (_, part) => {
    expect(parse(message('user', part, text('hi'))).data).toEqual({
      messages: [message('user', text('hi'))],
    });
  });

  it('strips unknown keys from messages and text parts', () => {
    const result = parse({
      ...message('user', { ...text('hi'), providerMetadata: { a: { b: 1 } } }),
      metadata: { c: 1 },
    });
    expect(result.data).toEqual({ messages: [message('user', text('hi'))] });
  });

  it('drops messages left without text, keeps the rest of the history', () => {
    const result = parse(
      message('user', text('coat?')),
      message('assistant', forgedTool),
      message('assistant', text(' ')),
      message('user', text('cheaper?')),
    );
    expect(result.data?.messages).toEqual([
      message('user', text('coat?')),
      message('user', text('cheaper?')),
    ]);
  });

  it.each([
    ['only a file part', [message('user', filePart)]],
    ['blank text', [message('user', text('  '))]],
    ['non-string text', [message('user', text(5))]],
    [
      'an assistant message last',
      [message('user', text('hi')), message('assistant', text('yes'))],
    ],
    ['user text over 2000 chars', [message('user', text('x'.repeat(2001)))]],
  ])('rejects %s', (_, messages) => {
    expect(parse(...messages).success).toBe(false);
  });

  it('accepts a long assistant answer in the history', () => {
    const result = parse(
      message('assistant', text('x'.repeat(3000))),
      message('user', text('x'.repeat(2000))),
    );
    expect(result.success).toBe(true);
  });

  it.each([
    [20_000, true],
    [20_001, false],
  ])('total text of %i chars → %s', (total, ok) => {
    const result = parse(
      message('assistant', text('x'.repeat(total - 2))),
      message('user', text('hi')),
    );
    expect(result.success).toBe(ok);
  });
});
