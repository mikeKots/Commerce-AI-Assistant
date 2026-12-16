import { Test } from '@nestjs/testing';
import { AiEmbeddingModels } from '@nestjs/ai';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { HealthService } from './health.service.js';
import { DRIZZLE } from '../database/database.constants.js';

describe('HealthService', () => {
  let db: { execute: ReturnType<typeof vi.fn> };

  // embeddings: undefined → AiModule not registered (no provider configured).
  async function createService(embeddings?: {
    has: (name: string) => boolean;
  }) {
    db = { execute: vi.fn() };
    const providers: Parameters<
      typeof Test.createTestingModule
    >[0]['providers'] = [HealthService, { provide: DRIZZLE, useValue: db }];
    if (embeddings) {
      // Real class token: proves DI resolves it (breaks if imported with `import type`).
      providers.push({ provide: AiEmbeddingModels, useValue: embeddings });
    }
    const module = await Test.createTestingModule({ providers }).compile();
    return module.get(HealthService);
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('check', () => {
    it('returns up with hybrid search when an embedding model is registered', async () => {
      const service = await createService({ has: () => true });
      db.execute.mockResolvedValue({ rows: [] });

      await expect(service.check()).resolves.toEqual({
        status: 'ok',
        db: 'up',
        search: 'hybrid',
      });
    });

    it('returns up with full-text-only search when no provider is configured', async () => {
      const service = await createService();
      db.execute.mockResolvedValue({ rows: [] });

      await expect(service.check()).resolves.toEqual({
        status: 'ok',
        db: 'up',
        search: 'full-text-only',
      });
    });

    it('throws 503 with the search mode when db fails', async () => {
      const service = await createService({ has: () => true });
      db.execute.mockRejectedValue(new Error('connection refused'));

      const error: unknown = await service.check().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect((error as ServiceUnavailableException).getResponse()).toEqual({
        status: 'error',
        db: 'down',
        search: 'hybrid',
      });
    });
  });

  describe('searchMode', () => {
    it('asks the registry for the default embedding model', async () => {
      const has = vi.fn(() => true);
      const service = await createService({ has });

      expect(service.searchMode()).toBe('hybrid');
      expect(has).toHaveBeenCalledWith('default');
    });

    it('is full-text-only when the registry has no default embedding model', async () => {
      // AiModule registered with chat models only.
      const service = await createService({ has: () => false });

      expect(service.searchMode()).toBe('full-text-only');
    });
  });

  describe('onModuleInit', () => {
    it('warns once when search is full-text only', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const service = await createService();

      service.onModuleInit();

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('search is full-text only'),
      );
    });

    it('does not warn when hybrid search is available', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => {});
      const service = await createService({ has: () => true });

      service.onModuleInit();

      expect(warn).not.toHaveBeenCalled();
    });
  });
});
