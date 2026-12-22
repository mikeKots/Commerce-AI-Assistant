import { z } from 'zod';

export const usageQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(90).default(7),
});

export type UsageQuery = z.infer<typeof usageQuerySchema>;
