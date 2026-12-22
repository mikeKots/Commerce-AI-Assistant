import { z } from 'zod';

// Client-sent chat (AI SDK UIMessage shape), checked at the trust boundary.
// Every message is paid input on every step, so sizes are bounded.
const MAX_USER_TEXT = 2000;
const MAX_TOTAL_TEXT = 20_000;

const textPart = z.object({ type: z.literal('text'), text: z.string() });

const message = z.object({
  id: z.string(),
  // No 'system': a client must not rewrite the instructions.
  role: z.enum(['user', 'assistant']),
  // Only text passes. A file part would make the AI SDK download its URL from
  // our server (SSRF); a tool part could carry forged results. Dropped, not
  // refused: useChat sends the tool parts of earlier answers back.
  parts: z
    .array(z.looseObject({ type: z.string() }))
    .max(50)
    .transform((parts) => parts.filter((p) => p.type === 'text'))
    .pipe(z.array(textPart)),
});

const textLength = (m: z.infer<typeof message>) =>
  m.parts.reduce((sum, p) => sum + p.text.length, 0);

export const chatBodySchema = z.object({
  messages: z
    .array(message)
    .max(20)
    .transform((messages) =>
      messages.filter((m) => m.parts.some((p) => p.text.trim())),
    )
    .refine((messages) => messages.at(-1)?.role === 'user', {
      message: 'the last message with text must be from the user',
    })
    .refine(
      (messages) =>
        messages.every(
          (m) => m.role !== 'user' || textLength(m) <= MAX_USER_TEXT,
        ),
      {
        message: `a user message must be at most ${MAX_USER_TEXT} characters`,
      },
    )
    .refine(
      (messages) =>
        messages.reduce((sum, m) => sum + textLength(m), 0) <= MAX_TOTAL_TEXT,
      { message: `the chat must be at most ${MAX_TOTAL_TEXT} characters` },
    ),
});
export type ChatBody = z.infer<typeof chatBodySchema>;
