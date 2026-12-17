import { SetMetadata } from '@nestjs/common';

export const PAID_PROVIDER_CALL = 'paidProviderCall';

// Marks a route whose every request calls a paid provider (embeddings, LLM).
// RateLimitModule applies the stricter "paid" limit to these routes only.
export const PaidProviderCall = () => SetMetadata(PAID_PROVIDER_CALL, true);
