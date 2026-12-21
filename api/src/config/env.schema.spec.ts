import { envSchema } from './env.schema.js';

const base = { DATABASE_URL: 'postgres://app:app@localhost:5432/shop' };

describe('envSchema REINDEX_CRON', () => {
  it('defaults to every 5 minutes when unset', () => {
    expect(envSchema.parse(base).REINDEX_CRON).toBe('*/5 * * * *');
  });

  it.each([
    ['empty = off', '', ''],
    ['whitespace only = off', '   ', ''],
    ['5 fields', '0 3 * * *', '0 3 * * *'],
    ['6 fields (seconds)', '*/10 * * * * *', '*/10 * * * * *'],
    ['trimmed', '  0 3 * * *  ', '0 3 * * *'],
  ])('%s', (_, value, expected) => {
    expect(envSchema.parse({ ...base, REINDEX_CRON: value }).REINDEX_CRON).toBe(
      expected,
    );
  });

  // A typo must stop startup, not leave a job that never runs.
  it.each([['every 5 min'], ['* * *'], ['61 * * * *'], ['*/5 * * * * * * *']])(
    'rejects %j',
    (value) => {
      expect(
        envSchema.safeParse({ ...base, REINDEX_CRON: value }).success,
      ).toBe(false);
    },
  );
});

describe('envSchema VECTOR_MAX_DISTANCE', () => {
  it.each([
    ['absent', undefined, undefined],
    ['empty = absent', '', undefined],
    ['a cosine distance', '0.45', 0.45],
  ])('%s', (_, value, expected) => {
    expect(
      envSchema.parse({ ...base, VECTOR_MAX_DISTANCE: value })
        .VECTOR_MAX_DISTANCE,
    ).toBe(expected);
  });

  // Cosine distance is 0..2: anything else is a typo, so startup fails.
  it.each([['-1'], ['0'], ['abc'], ['2'], ['3']])('rejects %j', (value) => {
    expect(
      envSchema.safeParse({ ...base, VECTOR_MAX_DISTANCE: value }).success,
    ).toBe(false);
  });
});
