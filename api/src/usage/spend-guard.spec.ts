import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { SpendGuard } from './spend-guard.js';
import type { UsageMeter } from './usage-meter.js';

describe('SpendGuard', () => {
  let meter: { healthy: boolean; spentNanoUsd: ReturnType<typeof vi.fn> };
  let warn: ReturnType<typeof vi.spyOn>;

  const guard = (env: Partial<Env>) =>
    new SpendGuard(
      { get: (k: keyof Env) => env[k] } as unknown as ConfigService<Env, true>,
      meter as unknown as UsageMeter,
    );

  beforeEach(() => {
    meter = { healthy: true, spentNanoUsd: vi.fn(() => 0) };
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
  });

  afterEach(() => vi.restoreAllMocks());

  describe('refusal', () => {
    const capped = { AGENT_SPEND_CAP_USD_DAILY: 1 };

    it('allows under the cap', () => {
      meter.spentNanoUsd.mockReturnValue(999_999_999);
      expect(guard(capped).refusal('agent')).toBeNull();
      expect(meter.spentNanoUsd).toHaveBeenCalledWith(
        'agent',
        expect.any(Date),
      );
    });

    it('refuses at the cap', () => {
      meter.spentNanoUsd.mockReturnValue(1_000_000_000);
      expect(guard(capped).refusal('agent')).toBe('limit');
    });

    it('allows any spend without a cap', () => {
      meter.spentNanoUsd.mockReturnValue(1e15);
      expect(guard({}).refusal('agent')).toBeNull();
    });

    it('refuses a capped label when spend tracking is down', () => {
      meter.healthy = false;
      expect(guard({ SEARCH_SPEND_CAP_USD_DAILY: 1 }).refusal('search')).toBe(
        'tracking-down',
      );
    });

    // No cap = nothing to protect: metering trouble must not switch features off.
    it('allows an uncapped label when spend tracking is down', () => {
      meter.healthy = false;
      expect(guard({}).refusal('search')).toBeNull();
    });

    it('checks each label against its own cap', () => {
      meter.spentNanoUsd.mockImplementation((label: string) =>
        label === 'agent' ? 5e9 : 0,
      );
      const g = guard({ ...capped, SEARCH_SPEND_CAP_USD_DAILY: 1 });
      expect(g.refusal('agent')).toBe('limit');
      expect(g.refusal('search')).toBeNull();
    });

    it('warns once per UTC day and label when the limit is reached', () => {
      meter.spentNanoUsd.mockReturnValue(2e9);
      const g = guard(capped);
      const day1 = new Date('2026-12-22T10:00:00Z');
      g.refusal('agent', day1);
      g.refusal('agent', day1);
      g.refusal('agent', new Date('2026-12-23T00:00:01Z'));

      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(
        'agent daily spend limit of $1 reached: paid calls refused until 00:00 UTC',
      );
    });
  });

  describe('onModuleInit', () => {
    it('fails when the agent cap is set but the chat model has no price', () => {
      const g = guard({
        AGENT_SPEND_CAP_USD_DAILY: 1,
        ANTHROPIC_API_KEY: 'k',
        CHAT_MODEL: 'claude-sonnet-5-5',
      });
      expect(() => g.onModuleInit()).toThrow(
        'AGENT_SPEND_CAP_USD_DAILY is set but chat model "claude-sonnet-5-5" has no price: set CHAT_PRICE_INPUT and CHAT_PRICE_OUTPUT',
      );
    });

    it('fails when the search cap is set but the embedding model has no price', () => {
      const g = guard({
        SEARCH_SPEND_CAP_USD_DAILY: 1,
        EMBEDDINGS_URL: 'http://x/v1',
      });
      expect(() => g.onModuleInit()).toThrow(
        'SEARCH_SPEND_CAP_USD_DAILY is set but embedding model "bge-m3" has no price: set EMBEDDINGS_PRICE_INPUT',
      );
    });

    it('starts when capped models are priced', () => {
      const g = guard({
        AGENT_SPEND_CAP_USD_DAILY: 1,
        SEARCH_SPEND_CAP_USD_DAILY: 1,
        ANTHROPIC_API_KEY: 'k',
        EMBEDDINGS_URL: 'http://x/v1',
        EMBEDDINGS_PRICE_INPUT: 0.01,
      });
      expect(() => g.onModuleInit()).not.toThrow();
      expect(warn).not.toHaveBeenCalled();
    });

    it('starts when a cap is set but its provider is not configured', () => {
      const g = guard({
        AGENT_SPEND_CAP_USD_DAILY: 1,
        SEARCH_SPEND_CAP_USD_DAILY: 1,
      });
      expect(() => g.onModuleInit()).not.toThrow();
    });

    it('warns when a paid provider has no cap', () => {
      guard({ ANTHROPIC_API_KEY: 'k', VOYAGE_API_KEY: 'v' }).onModuleInit();

      expect(warn).toHaveBeenCalledWith(
        'ANTHROPIC_API_KEY is set without AGENT_SPEND_CAP_USD_DAILY: agent spend is unlimited',
      );
      expect(warn).toHaveBeenCalledWith(
        'VOYAGE_API_KEY is set without SEARCH_SPEND_CAP_USD_DAILY: search spend is unlimited',
      );
    });

    it('does not warn about local providers without a cap', () => {
      guard({
        CHAT_URL: 'http://x/v1',
        EMBEDDINGS_URL: 'http://x/v1',
      }).onModuleInit();
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
