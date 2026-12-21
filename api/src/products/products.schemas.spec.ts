import {
  createProductSchema,
  idParamSchema,
  listProductsQuerySchema,
  suggestProductsQuerySchema,
  updateProductSchema,
} from './products.schemas.js';

describe('listProductsQuerySchema', () => {
  it.each([
    ['empty query uses default limit', {}, { limit: 20 }],
    ['coerces string limit', { limit: '5' }, { limit: 5 }],
    ['limit lower bound', { limit: '1' }, { limit: 1 }],
    ['limit upper bound', { limit: '100' }, { limit: 100 }],
    ['coerces string after', { after: '42' }, { limit: 20, after: 42 }],
    [
      'limit and after together',
      { limit: '10', after: '7' },
      { limit: 10, after: 7 },
    ],
  ])('accepts: %s', (_name, input, expected) => {
    const result = listProductsQuerySchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(expected);
  });

  it.each([
    ['limit zero', { limit: '0' }],
    ['limit above max', { limit: '101' }],
    ['limit negative', { limit: '-1' }],
    ['limit fractional', { limit: '1.5' }],
    ['limit not a number', { limit: 'abc' }],
    ['after zero', { after: '0' }],
    ['after negative', { after: '-3' }],
    ['after fractional', { after: '2.5' }],
    ['after not a number', { after: 'abc' }],
  ])('rejects: %s', (_name, input) => {
    expect(listProductsQuerySchema.safeParse(input).success).toBe(false);
  });
});

describe('createProductSchema', () => {
  const valid = { sku: 'MB03', name: 'Backpack', priceCents: 1999 };

  it.each([
    ['required fields only', valid, valid],
    [
      'with description',
      { ...valid, description: 'Sturdy' },
      { ...valid, description: 'Sturdy' },
    ],
    ['zero price', { ...valid, priceCents: 0 }, { ...valid, priceCents: 0 }],
    [
      'trims sku, name, description',
      {
        sku: '  MB03 ',
        name: '  Backpack  ',
        priceCents: 1,
        description: ' d ',
      },
      { sku: 'MB03', name: 'Backpack', priceCents: 1, description: 'd' },
    ],
    [
      'name at max length',
      { ...valid, name: 'a'.repeat(255) },
      { ...valid, name: 'a'.repeat(255) },
    ],
    [
      'description at max length',
      { ...valid, description: 'a'.repeat(5000) },
      { ...valid, description: 'a'.repeat(5000) },
    ],
  ])('accepts: %s', (_name, input, expected) => {
    const result = createProductSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(expected);
  });

  it.each([
    ['empty name', { ...valid, name: '' }],
    ['whitespace-only name', { ...valid, name: '   ' }],
    ['name too long', { ...valid, name: 'a'.repeat(256) }],
    ['empty sku', { ...valid, sku: '' }],
    ['whitespace-only sku', { ...valid, sku: '  ' }],
    ['sku too long', { ...valid, sku: 'a'.repeat(256) }],
    ['negative price', { ...valid, priceCents: -1 }],
    ['fractional price', { ...valid, priceCents: 9.99 }],
    ['string price', { ...valid, priceCents: '100' }],
    ['description too long', { ...valid, description: 'a'.repeat(5001) }],
    ['missing sku', { name: 'x', priceCents: 1 }],
    ['missing name', { sku: 'x', priceCents: 1 }],
    ['missing price', { sku: 'x', name: 'x' }],
  ])('rejects: %s', (_name, input) => {
    expect(createProductSchema.safeParse(input).success).toBe(false);
  });
});

describe('updateProductSchema', () => {
  it.each([
    ['name only', { name: 'New' }, { name: 'New' }],
    ['price only', { priceCents: 0 }, { priceCents: 0 }],
    ['description only', { description: 'd' }, { description: 'd' }],
    ['trims name', { name: '  New ' }, { name: 'New' }],
    [
      'all fields',
      { sku: 'A', name: 'B', priceCents: 1, description: 'C' },
      { sku: 'A', name: 'B', priceCents: 1, description: 'C' },
    ],
  ])('accepts: %s', (_name, input, expected) => {
    const result = updateProductSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(expected);
  });

  it.each([
    ['empty object', {}],
    ['blank name', { name: '   ' }],
    ['negative price', { priceCents: -5 }],
    ['fractional price', { priceCents: 1.5 }],
    ['description too long', { description: 'a'.repeat(5001) }],
  ])('rejects: %s', (_name, input) => {
    expect(updateProductSchema.safeParse(input).success).toBe(false);
  });

  it('reports the refine message for an empty object', () => {
    const result = updateProductSchema.safeParse({});
    expect(result.error?.issues[0]?.message).toBe(
      'at least one field required',
    );
  });
});

describe('idParamSchema', () => {
  it.each([
    ['numeric string', '12', 12],
    ['smallest id', '1', 1],
    ['number', 7, 7],
  ])('accepts: %s', (_name, input, expected) => {
    const result = idParamSchema.safeParse(input);
    expect(result.success).toBe(true);
    expect(result.data).toBe(expected);
  });

  it.each([
    ['zero', '0'],
    ['negative', '-1'],
    ['fractional', '1.5'],
    ['not a number', 'abc'],
  ])('rejects: %s', (_name, input) => {
    expect(idParamSchema.safeParse(input).success).toBe(false);
  });
});

describe('suggestProductsQuerySchema', () => {
  it.each([
    ['default limit 5, q trimmed', { q: ' park ' }, { q: 'park', limit: 5 }],
    ['limit upper bound', { q: 'p', limit: '10' }, { q: 'p', limit: 10 }],
    [
      'q at max length',
      { q: 'a'.repeat(100) },
      { q: 'a'.repeat(100), limit: 5 },
    ],
  ])('accepts: %s', (_name, input, expected) => {
    expect(suggestProductsQuerySchema.parse(input)).toEqual(expected);
  });

  it.each([
    ['missing q', {}],
    ['blank q', { q: '   ' }],
    ['q too long', { q: 'a'.repeat(101) }],
    ['limit zero', { q: 'p', limit: '0' }],
    ['limit above max', { q: 'p', limit: '11' }],
  ])('rejects: %s', (_name, input) => {
    expect(suggestProductsQuerySchema.safeParse(input).success).toBe(false);
  });
});
