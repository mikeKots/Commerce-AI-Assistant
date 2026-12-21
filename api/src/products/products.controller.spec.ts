import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import type { CreateProduct, UpdateProduct } from './products.schemas.js';

const pgError = (code: string, constraint?: string) =>
  Object.assign(new Error('pg'), { code, constraint });
// drizzle wraps the driver error: the PG code lives on `cause`
const wrapped = (code: string, constraint?: string) =>
  new Error('Failed query', { cause: pgError(code, constraint) });

describe('ProductsController', () => {
  let controller: ProductsController;
  const service = {
    list: vi.fn(),
    create: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    suggest: vi.fn(),
  };
  const createBody = { sku: 'SKU1' } as CreateProduct;
  const updateBody = { sku: 'SKU2' } as UpdateProduct;

  beforeEach(async () => {
    vi.resetAllMocks();
    const module = await Test.createTestingModule({
      controllers: [ProductsController],
      providers: [{ provide: ProductsService, useValue: service }],
    }).compile();
    controller = module.get(ProductsController);
  });

  describe('null → 404', () => {
    it.each([
      {
        name: 'findOne',
        mock: service.findById,
        call: () => controller.findOne(1),
      },
      {
        name: 'update',
        mock: service.update,
        call: () => controller.update(1, updateBody),
      },
      {
        name: 'remove',
        mock: service.remove,
        call: () => controller.remove(1),
      },
    ])('$name throws NotFoundException', async ({ mock, call }) => {
      mock.mockResolvedValue(mock === service.remove ? false : null);
      await expect(call()).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('success paths', () => {
    it('findOne returns the product', async () => {
      service.findById.mockResolvedValue({ id: 1 });
      await expect(controller.findOne(1)).resolves.toEqual({ id: 1 });
    });

    it('update returns the product', async () => {
      service.update.mockResolvedValue({ id: 1 });
      await expect(controller.update(1, updateBody)).resolves.toEqual({
        id: 1,
      });
      expect(service.update).toHaveBeenCalledWith(1, updateBody);
    });

    it('remove resolves undefined when deleted', async () => {
      service.remove.mockResolvedValue(true);
      await expect(controller.remove(1)).resolves.toBeUndefined();
    });

    it('create returns the created product', async () => {
      service.create.mockResolvedValue({ id: 1 });
      await expect(controller.create(createBody)).resolves.toEqual({ id: 1 });
    });
  });

  describe('error mapping', () => {
    const cases = [
      {
        name: 'create',
        mock: () => service.create,
        call: () => controller.create(createBody),
        sku: 'SKU1',
      },
      {
        name: 'update',
        mock: () => service.update,
        call: () => controller.update(1, updateBody),
        sku: 'SKU2',
      },
    ];

    it.each(cases)(
      '$name: sku constraint → ConflictException naming the sku',
      async ({ mock, call, sku }) => {
        mock().mockRejectedValue(pgError('23505', 'products_sku_key'));
        const err = await call().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as Error).message).toContain(sku);
      },
    );

    it.each(cases)(
      '$name: wrapped (cause) 23505 → ConflictException',
      async ({ mock, call }) => {
        mock().mockRejectedValue(wrapped('23505', 'products_sku_key'));
        const err = await call().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as Error).message).toContain('already exists');
      },
    );

    // Other or unnamed unique constraints must still be a 409, never a 500,
    // and must not guess that the sku is the culprit.
    it.each(
      cases.flatMap((c) => [
        { ...c, constraint: 'products_source_external_id_unique' },
        { ...c, constraint: undefined },
      ]),
    )(
      '$name: 23505 on constraint $constraint → generic ConflictException',
      async ({ mock, call, sku, constraint }) => {
        mock().mockRejectedValue(wrapped('23505', constraint));
        const err = await call().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as Error).message).not.toContain(sku);
        expect((err as Error).message).toContain('conflicts');
      },
    );

    it('update without sku never reports sku "undefined"', async () => {
      service.update.mockRejectedValue(wrapped('23505', 'other_unique'));
      const err = await controller
        .update(1, { name: 'x' } as UpdateProduct)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as Error).message).not.toContain('undefined');
    });

    it.each(cases)(
      '$name: unknown error is rethrown as-is',
      async ({ mock, call }) => {
        const boom = pgError('08006');
        mock().mockRejectedValue(boom);
        await expect(call()).rejects.toBe(boom);
      },
    );
  });

  describe('list', () => {
    it.each([
      { name: 'empty query', query: {} },
      { name: 'limit only', query: { limit: 5 } },
      { name: 'limit and cursor', query: { limit: 20, after: 42 } },
    ])(
      'forwards $name to the service and returns its page as-is',
      async ({ query }) => {
        const page = { items: [{ id: 43 }], nextCursor: 43, hasMore: true };
        service.list.mockResolvedValue(page);
        const result = await controller.list(query as never);
        expect(service.list).toHaveBeenCalledTimes(1);
        expect(service.list).toHaveBeenCalledWith(query);
        expect(result).toBe(page);
      },
    );

    it('propagates service errors', async () => {
      const boom = new Error('db down');
      service.list.mockRejectedValue(boom);
      await expect(controller.list({} as never)).rejects.toBe(boom);
    });
  });

  describe('suggest', () => {
    it('forwards q and limit and returns the service result as-is', async () => {
      const rows = [{ id: 1 }];
      service.suggest.mockResolvedValue(rows);

      await expect(controller.suggest({ q: 'parka', limit: 3 })).resolves.toBe(
        rows,
      );
      expect(service.suggest).toHaveBeenCalledWith('parka', 3);
    });
  });

  describe('argument forwarding', () => {
    it('create passes the body to the service', async () => {
      service.create.mockResolvedValue({ id: 1 });
      await controller.create(createBody);
      expect(service.create).toHaveBeenCalledWith(createBody);
    });

    it.each([
      {
        name: 'findOne',
        mock: service.findById,
        call: () => controller.findOne(7),
        value: { id: 7 },
      },
      {
        name: 'remove',
        mock: service.remove,
        call: () => controller.remove(7),
        value: true,
      },
    ])('$name passes the id to the service', async ({ mock, call, value }) => {
      mock.mockResolvedValue(value);
      await call();
      expect(mock).toHaveBeenCalledWith(7);
    });
  });

  describe('404 message', () => {
    it.each([
      {
        name: 'findOne',
        mock: service.findById,
        call: () => controller.findOne(99),
        result: null,
      },
      {
        name: 'update',
        mock: service.update,
        call: () => controller.update(99, updateBody),
        result: null,
      },
      {
        name: 'remove',
        mock: service.remove,
        call: () => controller.remove(99),
        result: false,
      },
    ])('$name mentions the id', async ({ mock, call, result }) => {
      mock.mockResolvedValue(result);
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(NotFoundException);
      expect((err as Error).message).toContain('99');
    });
  });
});
