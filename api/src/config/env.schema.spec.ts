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
