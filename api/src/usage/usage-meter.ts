import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { sql, type Column } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { DRIZZLE } from '../database/database.constants.js';
import { formatUsd } from './format-usd.js';
import { providerUsageDaily as usage } from './provider-usage.schema.js';

const FLUSH_INTERVAL_MS = 10_000;
const utcDay = (now: Date) => now.toISOString().slice(0, 10);

export interface UsageKey {
  day: string; // YYYY-MM-DD, UTC
  provider: string;
  model: string;
  label: string;
}

export interface UsageDelta {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

type Totals = Map<string, { key: UsageKey; delta: UsageDelta }>;

// Provider numbers are untrusted: all rows go in one insert, so one value the DB
// rejects would fail the batch on every retry.
const num = (x: number) => (Number.isFinite(x) && x > 0 ? x : 0);
const count = (x: number) => Math.round(num(x)); // bigint columns

function add(buffer: Totals, key: UsageKey, delta: UsageDelta): void {
  const id = JSON.stringify([key.day, key.provider, key.model, key.label]);
  const sum = buffer.get(id)?.delta;
  buffer.set(id, {
    key,
    delta: {
      calls: count(delta.calls) + (sum?.calls ?? 0),
      inputTokens: count(delta.inputTokens) + (sum?.inputTokens ?? 0),
      outputTokens: count(delta.outputTokens) + (sum?.outputTokens ?? 0),
      costUsd: num(delta.costUsd) + (sum?.costUsd ?? 0),
    },
  });
}

// drizzle's message is the whole query; the cause says what went wrong
function reasonOf(error: unknown): string {
  const { message, cause } = error as Error;
  return (cause as Error)?.message ?? message;
}

// column = column + the value this statement tried to insert
const increment = (column: Column) =>
  sql`${column} + ${sql.raw(`excluded.${column.name}`)}`;

// Sums provider usage in memory and writes it every few seconds, so a paid call
// never costs a DB write. shortcut: a crash loses up to one interval of counts,
// write through if the spend cap ever needs to be exact.
@Injectable()
export class UsageMeter implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(UsageMeter.name);
  private buffer: Totals = new Map();
  private running: Promise<void> = Promise.resolve();
  private timer?: NodeJS.Timeout;
  private closing = false;
  // Today's DB totals per label (all instances), refreshed on every tick.
  private totals?: {
    day: string;
    nanoUsd: Map<string, number>;
    readAt: number;
  };
  private writeFailed = false;

  /** False until totals are read, after a failed write or read, and when a hung flush left them stale: spend unknown. */
  get healthy(): boolean {
    return (
      !!this.totals &&
      !this.writeFailed &&
      Date.now() - this.totals.readAt <= 3 * FLUSH_INTERVAL_MS
    );
  }

  constructor(@Inject(DRIZZLE) private readonly db: NodePgDatabase) {}

  // Totals first: the spend cap blocks paid calls until they are known.
  async onModuleInit() {
    await this.flush();
    this.timer = setInterval(
      () => void this.flush(),
      FLUSH_INTERVAL_MS,
    ).unref();
  }

  async onApplicationShutdown() {
    clearInterval(this.timer);
    // A write already running is still retried by the last one below.
    await this.running;
    this.closing = true;
    await this.flush();
  }

  record(
    key: Omit<UsageKey, 'day'>,
    delta: UsageDelta,
    now = new Date(),
  ): void {
    // The day is fixed when the call happens, not when it is written.
    const label = key.label.trim() || 'unlabeled'; // the DB rejects blank
    add(this.buffer, { ...key, label, day: utcDay(now) }, delta);
  }

  /** Today's (UTC) spend for a label: all instances' DB total + this one's unflushed calls. */
  spentNanoUsd(label: string, now = new Date()): number {
    const day = utcDay(now);
    let spent =
      this.totals?.day === day ? (this.totals.nanoUsd.get(label) ?? 0) : 0;
    for (const { key, delta } of this.buffer.values()) {
      if (key.day === day && key.label === label) spent += delta.costUsd * 1e9;
    }
    return spent;
  }

  // One write at a time; never rejects.
  flush(): Promise<void> {
    this.running = this.running.then(() => this.write());
    return this.running;
  }

  private async write(): Promise<void> {
    await this.writeBuffer();
    await this.readTotals();
  }

  private async readTotals(): Promise<void> {
    const day = utcDay(new Date());
    try {
      const { rows } = await this.db.execute<{ label: string; spent: string }>(
        sql`select ${usage.label} as label, sum(${usage.costNanoUsd}) as spent
            from ${usage} where ${usage.day} = ${day} group by ${usage.label}`,
      );
      this.totals = {
        day,
        nanoUsd: new Map(rows.map((r) => [r.label, Number(r.spent)])),
        readAt: Date.now(),
      };
    } catch (error) {
      this.totals = undefined;
      this.logger.warn(`usage totals not read: ${reasonOf(error)}`);
    }
  }

  private async writeBuffer(): Promise<void> {
    if (this.buffer.size === 0) return;
    // Swap first: calls recorded during the write go to the next one.
    const batch = this.buffer;
    this.buffer = new Map();
    // Same order on every instance: two upserts cannot deadlock on row locks.
    const sorted = [...batch].sort(([a], [b]) => (a < b ? -1 : 1));
    const rows = sorted.map(([, { key, delta }]) => ({
      ...key,
      calls: delta.calls,
      inputTokens: delta.inputTokens,
      outputTokens: delta.outputTokens,
      costNanoUsd: Math.round(delta.costUsd * 1e9),
    }));
    try {
      await this.db.transaction(async (tx) => {
        // A hung insert must not stall the meter (and the spend cap) forever.
        await tx.execute(sql`set local statement_timeout = '5s'`);
        await tx
          .insert(usage)
          .values(rows)
          .onConflictDoUpdate({
            target: [usage.day, usage.provider, usage.model, usage.label],
            set: {
              calls: increment(usage.calls),
              inputTokens: increment(usage.inputTokens),
              outputTokens: increment(usage.outputTokens),
              costNanoUsd: increment(usage.costNanoUsd),
            },
          });
      });
      this.writeFailed = false;
    } catch (error) {
      this.writeFailed = true;
      for (const { key, delta } of batch.values()) {
        add(this.buffer, key, delta);
      }
      const reason = reasonOf(error);
      if (this.closing) {
        const calls = rows.reduce((sum, r) => sum + r.calls, 0);
        const cost = rows.reduce((sum, r) => sum + r.costNanoUsd, 0);
        this.logger.error(
          `usage lost on shutdown: ${calls} calls, $${formatUsd(cost)}: ${reason}`,
        );
      } else {
        this.logger.warn(`usage not saved, will retry: ${reason}`);
      }
      return;
    }
    for (const r of rows) {
      this.logger.log(
        `usage ${r.label} ${r.provider}/${r.model}: ${r.calls} calls, ${r.inputTokens} in / ${r.outputTokens} out tokens, $${formatUsd(r.costNanoUsd)}`,
      );
    }
  }
}
