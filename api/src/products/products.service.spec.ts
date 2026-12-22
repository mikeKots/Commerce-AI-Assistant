import { ProductsService } from './products.service.js';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { SpendGuard } from '../usage/spend-guard.js';
import { QueryEmbeddingCache } from '../embeddings/query-embedding-cache.js';
import { DRIZZLE } from '../database/database.constants.js';
import type { Product } from './products.schema.js';

describe('ProductsService.list', () => {
  let service: ProductsService;
  const db = {
    select: vi.fn().mockReturnThis(), // returns db, now can use from
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn(), // end of the chain, add in every test
  };
  const row = (id: number) => ({ id, sku: `SKU${id}` }) as Product;

  beforeEach(async () => {
    vi.clearAllMocks(); // clear mocks but not a mockReturnThis
    const module = await Test.createTestingModule({
      providers: [
        ProductsService,
        { provide: DRIZZLE, useValue: db },
        { provide: ConfigService, useValue: { get: vi.fn() } },
        { provide: QueryEmbeddingCache, useValue: new QueryEmbeddingCache() },
        { provide: SpendGuard, useValue: { refusal: () => null } },
      ],
    }).compile();
    service = module.get(ProductsService);
  });

  it.each([
    { rows: [1, 2, 3], expectedIds: [1, 2], cursor: 2 },
    { rows: [1, 2], expectedIds: [1, 2], cursor: null },
    { rows: [], expectedIds: [], cursor: null },
  ])('rows=$rows → cursor=$cursor', async ({ rows, expectedIds, cursor }) => {
    const limit = 2;
    db.limit.mockResolvedValue(rows.map(row));
    const page = await service.list({ limit });
    expect(page).toEqual({ items: expectedIds.map(row), nextCursor: cursor });
    expect(db.limit).toHaveBeenCalledWith(limit + 1);
  });

  it('does not filter when after is not given', async () => {
    db.limit.mockResolvedValue([]);
    await service.list({ limit: 2 });
    expect(db.where).toHaveBeenCalledWith(undefined);
  });

  it('filters by cursor when after is given', async () => {
    db.limit.mockResolvedValue([]);
    await service.list({ limit: 2, after: 5 });
    expect(db.where).toHaveBeenCalledOnce();
    expect(db.where).not.toHaveBeenCalledWith(undefined);
  });
});
