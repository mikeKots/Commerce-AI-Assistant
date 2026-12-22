import { Logger } from '@nestjs/common';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { UsageMeter } from './usage-meter.js';

const key = { provider: 'voyage', model: 'voyage-4', label: 'search' };
const delta = { calls: 1, inputTokens: 10, outputTokens: 2, costUsd: 0 };

describe('UsageMeter', () => {
  const onConflictDoUpdate = vi.fn();
  const values = vi.fn(() => ({ onConflictDoUpdate }));
  const insert = vi.fn(() => ({ values }));
  let meter: UsageMeter;
  let warn: ReturnType<typeof vi.spyOn>;
  // rows passed to the n-th insert
  const written = (n = 0) =>
    (values.mock.calls[n] as unknown as [Record<string, unknown>[]])[0];

  beforeEach(() => {
    vi.clearAllMocks();
    onConflictDoUpdate.mockReset().mockResolvedValue(undefined);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    meter = new UsageMeter({ insert } as unknown as NodePgDatabase);
  });

  it('sums deltas of the same key into one upsert', async () => {
    meter.record(key, delta);
    meter.record(key, delta);
    await meter.flush();

    expect(insert).toHaveBeenCalledTimes(1);
    expect(written()).toEqual([
      expect.objectContaining({
        ...key,
        calls: 2,
        inputTokens: 20,
        outputTokens: 4,
      }),
    ]);
  });

  it('splits keys by UTC day', async () => {
    meter.record(key, delta, new Date('2026-12-22T23:59:59Z'));
    meter.record(key, delta, new Date('2026-12-23T00:00:01Z'));
    await meter.flush();

    expect(written().map((r) => [r.day, r.calls])).toEqual([
      ['2026-12-22', 1],
      ['2026-12-23', 1],
    ]);
  });

  it('rounds summed cost to nano-USD once', async () => {
    for (let i = 0; i < 10; i++) {
      meter.record(key, { ...delta, costUsd: 6e-7 });
      // below 1 nano-USD each: rounding per record would lose all of it
      meter.record({ ...key, label: 'agent' }, { ...delta, costUsd: 4e-10 });
    }
    await meter.flush();

    expect(written().map((r) => r.costNanoUsd)).toEqual([4, 6000]);
  });

  it('treats missing token counts as 0', async () => {
    meter.record(key, {
      calls: 1,
      inputTokens: NaN,
      outputTokens: undefined as unknown as number,
      costUsd: 0,
    });
    meter.record(key, delta);
    await meter.flush();

    expect(written()[0]).toMatchObject({ inputTokens: 10, outputTokens: 2 });
  });

  it('sanitizes values the DB would reject', async () => {
    meter.record(
      { ...key, label: '  ' },
      { calls: 1, inputTokens: -5, outputTokens: 2.6, costUsd: -1 },
    );
    await meter.flush();

    expect(written()).toEqual([
      expect.objectContaining({
        label: 'unlabeled',
        calls: 1,
        inputTokens: 0,
        outputTokens: 3,
        costNanoUsd: 0,
      }),
    ]);
  });

  it('keeps deltas when the write fails and writes them on the next flush', async () => {
    onConflictDoUpdate.mockRejectedValueOnce(new Error('db down'));
    meter.record(key, delta);
    await meter.flush();
    await meter.flush();

    expect(insert).toHaveBeenCalledTimes(2);
    expect(written(1)).toEqual([expect.objectContaining({ calls: 1 })]);
  });

  it('does not double-count overlapping flushes', async () => {
    let finish = () => {};
    onConflictDoUpdate.mockReturnValueOnce(
      new Promise<void>((resolve) => (finish = resolve)),
    );
    meter.record(key, delta);
    const tick = () => new Promise((resolve) => setImmediate(resolve));
    const first = meter.flush();
    await tick(); // the first write is now pending
    meter.record(key, delta);
    const second = meter.flush();
    await tick();
    // the second write waits for the first one
    expect(insert).toHaveBeenCalledTimes(1);

    finish();
    await Promise.all([first, second]);
    expect([written(0)[0].calls, written(1)[0].calls]).toEqual([1, 1]);
  });

  it('writes rows sorted by key, so instances lock them in the same order', async () => {
    const at = (day: string) => new Date(`${day}T12:00:00Z`);
    meter.record(key, delta, at('2026-12-23'));
    meter.record({ ...key, label: 'search' }, delta, at('2026-12-22'));
    meter.record({ ...key, label: 'agent' }, delta, at('2026-12-22'));
    await meter.flush();

    expect(written().map((r) => [r.day, r.label])).toEqual([
      ['2026-12-22', 'agent'],
      ['2026-12-22', 'search'],
      ['2026-12-23', 'search'],
    ]);
  });

  it('reports the lost totals when the shutdown write fails', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    onConflictDoUpdate.mockRejectedValue(new Error('db down'));
    meter.record(key, { ...delta, costUsd: 0.5 });
    meter.record({ ...key, label: 'agent' }, { ...delta, costUsd: 0.25 });
    await meter.onApplicationShutdown();

    expect(error).toHaveBeenCalledWith(
      'usage lost on shutdown: 2 calls, $0.750000000: db down',
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('only warns when a write running at shutdown fails and is retried', async () => {
    const error = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});
    onConflictDoUpdate.mockRejectedValueOnce(new Error('db down'));
    meter.record(key, delta);
    void meter.flush();
    await meter.onApplicationShutdown();

    expect(insert).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });

  it('skips the DB when nothing was recorded', async () => {
    await meter.flush();
    expect(insert).not.toHaveBeenCalled();
  });
});
