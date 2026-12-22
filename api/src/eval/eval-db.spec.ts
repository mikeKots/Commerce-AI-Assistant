import { describe, expect, it } from 'vitest';
import { assertEvalDatabase } from './eval-db.js';

describe('assertEvalDatabase', () => {
  it.each([
    'postgres://app:app@localhost:5432/shop',
    'postgres://app:app@localhost:5432/shop_test',
    'postgres://app:app@localhost:5432/shop_eval_backup',
  ])('refuses %s', (url) => {
    expect(() => assertEvalDatabase(url)).toThrow(/_eval/);
  });

  it('accepts a *_eval database', () => {
    expect(() =>
      assertEvalDatabase('postgres://app:app@localhost:5432/shop_eval'),
    ).not.toThrow();
  });
});
