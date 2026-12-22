import { describe, expect, it } from 'vitest';
import { pickQueries, rankFor, toProduct } from './esci-sample.js';

const row = {
  product_id: 'B000TEST01',
  product_title: '  Wool Parka  ',
  product_description: '<p>Warm <b>wool</b>&nbsp;coat</p>',
  product_bullet_point: 'Machine wash\nHood',
};

describe('toProduct', () => {
  it('maps title → name, ASIN → sku, description + bullets → description', () => {
    expect(toProduct(row)).toMatchObject({
      sku: 'B000TEST01',
      name: 'Wool Parka',
      description: 'Warm wool coat\nMachine wash\nHood',
    });
  });

  it('strips HTML tags and entities', () => {
    const p = toProduct({ ...row, product_bullet_point: null });
    expect(p?.description).toBe('Warm wool coat');
  });

  it('caps the description at 2000 chars', () => {
    const p = toProduct({ ...row, product_description: 'x'.repeat(5000) });
    expect(p?.description).toHaveLength(2000);
  });

  it('description is null when there is no text', () => {
    const p = toProduct({
      ...row,
      product_description: null,
      product_bullet_point: ' ',
    });
    expect(p?.description).toBeNull();
  });

  it('returns null for a blank title (products.name must not be blank)', () => {
    expect(toProduct({ ...row, product_title: '  ' })).toBeNull();
    expect(toProduct({ ...row, product_title: null })).toBeNull();
  });

  it('price is deterministic and within 500..49999 cents', () => {
    const prices = Array.from(
      { length: 1000 },
      (_, i) => toProduct({ ...row, product_id: `ID${i}` })!.priceCents,
    );
    expect(Math.min(...prices)).toBeGreaterThanOrEqual(500);
    expect(Math.max(...prices)).toBeLessThanOrEqual(49999);
    expect(new Set(prices).size).toBeGreaterThan(900); // spread, not constant
    expect(toProduct(row)!.priceCents).toBe(toProduct(row)!.priceCents);
  });
});

describe('pickQueries', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => i);

  it('same seed → same ids; different seed → different ids', () => {
    const a = pickQueries(ids, 42, 50);
    expect(a).toHaveLength(50);
    expect(pickQueries([...ids].reverse(), 42, 50)).toEqual(a);
    expect(pickQueries(ids, 7, 50)).not.toEqual(a);
  });

  it('ignores duplicate ids', () => {
    expect(pickQueries([1, 1, 2, 2], 42, 10).sort((a, b) => a - b)).toEqual([
      1, 2,
    ]);
  });
});

describe('rankFor', () => {
  it('is deterministic per seed, differs across seeds', () => {
    expect(rankFor(42, 'B01')).toBe(rankFor(42, 'B01'));
    expect(rankFor(42, 'B01')).not.toBe(rankFor(7, 'B01'));
  });
});
