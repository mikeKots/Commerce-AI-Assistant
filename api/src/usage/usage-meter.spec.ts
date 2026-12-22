import { Logger } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { UsageMeter } from './usage-meter.js';

const key = { provider: 'voyage', model: 'voyage-4', label: 'search' };
const delta = { calls: 1, inputTokens: 10, outputTokens: 2, costUsd: 0 };

describe('UsageMeter', () => {
  const onConflictDoUpdate = vi.fn();
  const values = vi.fn(() => ({ onConflictDoUpdate }));
  const insert = vi.fn(() => ({ values }));
  const txExecute = vi.fn();
  const transaction = vi.fn((write: (tx: unknown) => Promise<void>) =>
    write({ execute: txExecute, insert }),
  );
  // today's totals read: rows of { label, spent }
  const execute = vi.fn();
  let meter: UsageMeter;
  let warn: ReturnType<typeof vi.spyOn>;
  // rows passed to the n-th insert
  const written = (n = 0) =>
    (values.mock.calls[n] as unknown as [Record<string, unknown>[]])[0];

  beforeEach(() => {
    vi.clearAllMocks();
    onConflictDoUpdate.mockReset().mockResolvedValue(undefined);
    execute.mockReset().mockResolvedValue({ rows: [] });
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    meter = new UsageMeter({
      transaction,
      execute,
    } as unknown as NodePgDatabase);
  });

  const today = () => new Date();
  const tomorrow = () => new Date(Date.now() + 86_400_000);

  it("reads today's totals at startup", async () => {
    execute.mockResolvedValue({ rows: [{ label: 'agent', spent: '1500' }] });
    await meter.onModuleInit();
    await meter.onApplicationShutdown(); // stops the timer

    expect(meter.spentNanoUsd('agent')).toBe(1500);
    expect(meter.spentNanoUsd('search')).toBe(0);
  });

  it('refreshes totals on a tick with an empty buffer', async () => {
    // another instance wrote this spend
    execute.mockResolvedValue({ rows: [{ label: 'search', spent: '700' }] });
    await meter.flush();

    expect(insert).not.toHaveBeenCalled();
    expect(meter.spentNanoUsd('search')).toBe(700);
  });

  it('adds the unflushed buffer to the stored total', async () => {
    execute.mockResolvedValue({ rows: [{ label: 'search', spent: '1000' }] });
    await meter.flush();
    meter.record(key, { ...delta, costUsd: 2e-6 });

    expect(meter.spentNanoUsd('search')).toBe(3000);
  });

  it('ignores totals of another UTC day', async () => {
    execute.mockResolvedValue({ rows: [{ label: 'search', spent: '1000' }] });
    await meter.flush();
    meter.record(key, { ...delta, costUsd: 1e-6 }, today());

    expect(meter.spentNanoUsd('search', tomorrow())).toBe(0);
  });

  it('is unhealthy until totals are read', async () => {
    expect(meter.healthy).toBe(false);
    await meter.flush();
    expect(meter.healthy).toBe(true);
  });

  it('is unhealthy after a failed write and healthy after the next success', async () => {
    onConflictDoUpdate.mockRejectedValueOnce(new Error('db down'));
    meter.record(key, delta);
    await meter.flush();
    expect(meter.healthy).toBe(false);

    await meter.flush();
    expect(meter.healthy).toBe(true);
  });

  // A flush that hangs (pool wait, dead connection) never fails: stale totals
  // must count as unknown spend, or other instances' spend goes unseen.
  it('is unhealthy when totals are older than three flush intervals', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await meter.flush();
      vi.setSystemTime(Date.now() + 30_000);
      expect(meter.healthy).toBe(true);
      vi.setSystemTime(Date.now() + 1);
      expect(meter.healthy).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is unhealthy when the totals read fails', async () => {
    await meter.flush();
    execute.mockRejectedValueOnce(new Error('db down'));
    await meter.flush();

    expect(meter.healthy).toBe(false);
  });

  it('runs the insert in a transaction with a 5s statement timeout', async () => {
    meter.record(key, delta);
    await meter.flush();

    const statement = txExecute.mock.calls[0][0] as SQL;
    expect(new PgDialect().sqlToQuery(statement).sql).toBe(
      "set local statement_timeout = '5s'",
    );
    expect(txExecute.mock.invocationCallOrder[0]).toBeLessThan(
      insert.mock.invocationCallOrder[0],
    );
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
