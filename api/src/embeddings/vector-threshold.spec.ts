import { describe, expect, it } from 'vitest';
import { maxVectorDistance } from './vector-threshold.js';

describe('maxVectorDistance', () => {
  it('returns null (no threshold) for a model without a calibrated value', () => {
    expect(maxVectorDistance('x')).toBeNull();
  });

  it('uses the override when given', () => {
    expect(maxVectorDistance('x', 0.4)).toBe(0.4);
  });
});
