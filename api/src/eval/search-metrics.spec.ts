import { describe, expect, it } from 'vitest';
import { ndcgAt10, percentile, recallAt10 } from './search-metrics.js';

describe('ndcgAt10', () => {
  it('perfect ranking → 1', () => {
    const labels = { a: 'E', b: 'S', c: 'C' } as const;
    expect(ndcgAt10(['a', 'b', 'c'], labels, false)).toBeCloseTo(1);
  });

  it('[I, E] vs ideal [E] → 1/log2(3)', () => {
    const labels = { i: 'I', e: 'E' } as const;
    expect(ndcgAt10(['i', 'e'], labels, false)).toBeCloseTo(1 / Math.log2(3));
  });

  it('unjudged results count as irrelevant (standard)', () => {
    const labels = { e: 'E' } as const;
    expect(ndcgAt10(['x', 'e'], labels, false)).toBeCloseTo(1 / Math.log2(3));
  });

  it('judgedOnly skips unjudged results before ranking', () => {
    const labels = { e: 'E' } as const;
    expect(ndcgAt10(['x', 'e'], labels, true)).toBeCloseTo(1);
  });

  it('only the top 10 count', () => {
    const ranked = [...Array.from({ length: 10 }, (_, i) => `x${i}`), 'e'];
    expect(ndcgAt10(ranked, { e: 'E' }, false)).toBe(0);
  });

  it('uses ESCI gains E=1, S=0.1, C=0.01', () => {
    // [S, E] = 0.1 + 1/log2(3); ideal [E, S] = 1 + 0.1/log2(3)
    const got = ndcgAt10(['s', 'e'], { s: 'S', e: 'E' }, false);
    expect(got).toBeCloseTo(
      (0.1 + 1 / Math.log2(3)) / (1 + 0.1 / Math.log2(3)),
    );
    const c = ndcgAt10(['x', 'c'], { c: 'C', e: 'E' }, false);
    // [x, C] = 0.01/log2(3); ideal [E, C] = 1 + 0.01/log2(3)
    expect(c).toBeCloseTo(0.01 / Math.log2(3) / (1 + 0.01 / Math.log2(3)));
  });

  it('no relevant labels → null (query skipped, not 0)', () => {
    expect(ndcgAt10(['a'], { a: 'I' }, false)).toBeNull();
  });
});

describe('recallAt10', () => {
  it('counts only Exact products', () => {
    const labels = { e1: 'E', e2: 'E', s: 'S' } as const;
    expect(recallAt10(['s', 'e1'], labels)).toBe(0.5);
  });

  it('no Exact labels → null', () => {
    expect(recallAt10(['s'], { s: 'S' })).toBeNull();
  });
});

describe('percentile', () => {
  it('nearest rank: p95 of 1..100 = 95, p50 = 50', () => {
    const ms = Array.from({ length: 100 }, (_, i) => 100 - i);
    expect(percentile(ms, 95)).toBe(95);
    expect(percentile(ms, 50)).toBe(50);
  });
});
