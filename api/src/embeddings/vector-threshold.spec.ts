import { describe, expect, it } from 'vitest';
import { maxVectorDistance } from './vector-threshold.js';

describe('maxVectorDistance', () => {
  it('returns null (no threshold) for a model without a calibrated value', () => {
    expect(maxVectorDistance('x')).toBeNull();
  });

  it('uses the override when given', () => {
    expect(maxVectorDistance('x', 0.4)).toBe(0.4);
    expect(maxVectorDistance('bge-m3', 0.3)).toBe(0.3);
  });

  // Tightest value losing ≤ 1 point of nDCG@10 (both) and foreign recall@10
  // vs no threshold, ESCI 20k (api/README.md "Search quality").
  it.each([
    ['nomic-embed-text', 0.39],
    ['bge-m3', 0.5],
  ])('calibrated value for %s = %d', (model, value) => {
    expect(maxVectorDistance(model)).toBe(value);
  });

  it('Voyage is not calibrated (no threshold)', () => {
    expect(maxVectorDistance('voyage-4')).toBeNull();
  });
});
