import { formatUsd } from './format-usd.js';

describe('formatUsd', () => {
  it.each([
    [0, '0.000000000'],
    [600, '0.000000600'],
    [600_000, '0.000600000'],
    [1_234_567_890, '1.234567890'],
    [1_999_999_999, '1.999999999'],
  ])('%i nano-USD → %s', (nano, usd) => {
    expect(formatUsd(nano)).toBe(usd);
  });
});
