import { envSchema, type Env } from './env.schema.js';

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

describe('envSchema spend caps and prices', () => {
  const caps = ['AGENT_SPEND_CAP_USD_DAILY', 'SEARCH_SPEND_CAP_USD_DAILY'];
  const prices = [
    'CHAT_PRICE_INPUT',
    'CHAT_PRICE_OUTPUT',
    'CHAT_PRICE_CACHED_INPUT',
    'EMBEDDINGS_PRICE_INPUT',
  ];
  const parse = (name: string, value: string) =>
    envSchema.safeParse({ ...base, [name]: value });

  it.each([...caps, ...prices])('%s: empty = unset', (name) => {
    const result = parse(name, '');
    expect(result.success && result.data[name as keyof Env]).toBeUndefined();
  });

  it.each(caps)('%s: parses dollars', (name) => {
    const result = parse(name, '2.5');
    expect(result.success && result.data[name as keyof Env]).toBe(2.5);
  });

  // A 0 cap would block every paid call: almost surely a typo.
  it.each(
    caps.flatMap((n) => [
      [n, '0'],
      [n, '-1'],
      [n, 'abc'],
    ]),
  )('%s rejects %j', (name, value) => {
    expect(parse(name, value).success).toBe(false);
  });

  it.each(prices)('%s: 0 is a valid price', (name) => {
    const result = parse(name, '0');
    expect(result.success && result.data[name as keyof Env]).toBe(0);
  });

  it.each(prices)('%s rejects a negative price', (name) => {
    expect(parse(name, '-0.1').success).toBe(false);
  });
});

describe('envSchema TRUST_PROXY', () => {
  it.each([
    ['absent = trust nobody', undefined, []],
    ['empty = trust nobody', '', []],
    ['one address', '10.0.0.5', ['10.0.0.5']],
    [
      'a list with spaces',
      'loopback, 172.18.0.0/16, fd00::/8',
      ['loopback', '172.18.0.0/16', 'fd00::/8'],
    ],
  ])('%s', (_, value, expected) => {
    expect(
      envSchema.parse({ ...base, TRUST_PROXY: value }).TRUST_PROXY,
    ).toEqual(expected);
  });

  // Trusting everyone (or a hop count) lets a direct caller forge their IP.
  it.each([
    ['true'],
    ['1'],
    ['*'],
    ['0.0.0.0/0'],
    ['::/0'],
    ['nginx'],
    ['10.0.0.5, true'],
  ])('rejects %j', (value) => {
    expect(envSchema.safeParse({ ...base, TRUST_PROXY: value }).success).toBe(
      false,
    );
  });
});
