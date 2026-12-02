import { Test } from '@nestjs/testing';
import { HealthService } from './health.service.js';
import { ServiceUnavailableException } from '@nestjs/common';
import { DRIZZLE } from '../database/database.constants.js';

describe('HealthService', () => {
  let service: HealthService;
  let db: { execute: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        HealthService,
        { provide: DRIZZLE, useValue: { execute: vi.fn() } },
      ],
    }).compile();
    service = module.get(HealthService);
    db = module.get(DRIZZLE); // той самий мок, що отримав сервіс
  });

  it('returns up when db responds', async () => {
    db.execute.mockResolvedValue({ rows: [] });
    await expect(service.check()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('throws 503 when db fails', async () => {
    db.execute.mockRejectedValue(new Error('connection refused'));
    await expect(service.check()).rejects.toThrow(ServiceUnavailableException);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
