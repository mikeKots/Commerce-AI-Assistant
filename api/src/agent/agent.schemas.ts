import { z } from 'zod';

// Client-sent chat (AI SDK UIMessage shape), checked at the trust boundary:
// no 'system' role (a client must not rewrite the instructions), bounded
// size (every message is paid input on every step).
const part = z
  .looseObject({ type: z.string() })
  .refine(
    (p) =>
      p.type !== 'text' ||
      (typeof p.text === 'string' && p.text.length <= 2000),
    { message: 'text part must be a string of at most 2000 characters' },
  );

export const chatBodySchema = z.object({
  messages: z
    .array(
      z.looseObject({
        id: z.string(),
        role: z.enum(['user', 'assistant']),
        parts: z.array(part).max(50),
      }),
    )
    .min(1)
    .max(20),
});
export type ChatBody = z.infer<typeof chatBodySchema>;
