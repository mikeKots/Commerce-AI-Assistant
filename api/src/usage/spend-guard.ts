import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config'; // value import: DI token
import { selectChatModel } from '../agent/select-chat-model.js';
import { aiEnv } from '../config/ai-env.js';
import type { Env } from '../config/env.schema.js';
import { selectEmbeddingModel } from '../embeddings/select-embedding-model.js';
import { UsageMeter } from './usage-meter.js'; // value import: DI token

export type CappedLabel = 'agent' | 'search';
export type SpendRefusal = 'limit' | 'tracking-down';

const CAP = {
  agent: 'AGENT_SPEND_CAP_USD_DAILY',
  search: 'SEARCH_SPEND_CAP_USD_DAILY',
} as const;

// Daily spend caps per label, checked before each paid call. No I/O: spend
// comes from the meter, refreshed every flush (so a cap can be overshot by
// one flush interval per instance).
@Injectable()
export class SpendGuard implements OnModuleInit {
  private readonly logger = new Logger(SpendGuard.name);
  private readonly warnedDay = new Map<CappedLabel, string>();

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly meter: UsageMeter,
  ) {}

  /** null = the paid call may run. Unknown spend refuses a capped label (fail closed). */
  refusal(label: CappedLabel, now = new Date()): SpendRefusal | null {
    const cap = this.cap(label);
    if (cap === undefined) return null;
    if (!this.meter.healthy) return 'tracking-down';
    if (this.meter.spentNanoUsd(label, now) < cap * 1e9) return null;
    const day = now.toISOString().slice(0, 10);
    if (this.warnedDay.get(label) !== day) {
      this.warnedDay.set(label, day);
      this.logger.warn(
        `${label} daily spend limit of $${cap} reached: paid calls refused until 00:00 UTC`,
      );
    }
    return 'limit';
  }

  // A cap over a model with no price would never trigger: refuse to start.
  onModuleInit() {
    const env = aiEnv(this.config);
    const chat = selectChatModel(env);
    const embedding = selectEmbeddingModel(env);
    if (this.cap('agent') !== undefined && chat && !chat.pricing) {
      const id = (chat.model as { modelId: string }).modelId;
      throw new Error(
        `${CAP.agent} is set but chat model "${id}" has no price: set CHAT_PRICE_INPUT and CHAT_PRICE_OUTPUT`,
      );
    }
    if (this.cap('search') !== undefined && embedding && !embedding.pricing) {
      throw new Error(
        `${CAP.search} is set but embedding model "${embedding.id}" has no price: set EMBEDDINGS_PRICE_INPUT`,
      );
    }
    if (env.ANTHROPIC_API_KEY && this.cap('agent') === undefined) {
      this.logger.warn(
        `ANTHROPIC_API_KEY is set without ${CAP.agent}: agent spend is unlimited`,
      );
    }
    if (env.VOYAGE_API_KEY && this.cap('search') === undefined) {
      this.logger.warn(
        `VOYAGE_API_KEY is set without ${CAP.search}: search spend is unlimited`,
      );
    }
  }

  private cap(label: CappedLabel): number | undefined {
    return this.config.get(CAP[label], { infer: true });
  }
}
