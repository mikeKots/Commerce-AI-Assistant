import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';
import type { CreateProduct, UpdateProduct } from './products.schemas.js';

const pgError = (code: string) => Object.assign(new Error('pg'), { code });
// drizzle wraps the driver error: the PG code lives on `cause`
const wrapped = (code: string) =>
  new Error('Failed query', { cause: pgError(code) });

describe('ProductsController', () => {
  let controller: ProductsController;
  const service = {
    list: vi.fn(),
    create: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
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
      '$name: direct 23505 → ConflictException',
      async ({ mock, call, sku }) => {
        mock().mockRejectedValue(pgError('23505'));
        const err = await call().catch((e: unknown) => e);
        expect(err).toBeInstanceOf(ConflictException);
        expect((err as Error).message).toContain(sku);
      },
    );

    it.each(cases)(
      '$name: wrapped (cause) 23505 → ConflictException',
      async ({ mock, call }) => {
        mock().mockRejectedValue(wrapped('23505'));
        await expect(call()).rejects.toBeInstanceOf(ConflictException);
      },
    );

    it.each(cases)(
      '$name: unknown error is rethrown as-is',
      async ({ mock, call }) => {
        const boom = pgError('08006');
        mock().mockRejectedValue(boom);
        await expect(call()).rejects.toBe(boom);
      },
    );
  });
});
