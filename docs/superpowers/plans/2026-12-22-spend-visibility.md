# Spend Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Daily totals of paid provider calls (calls, tokens, cost) per provider/model/use in Postgres, visible via `GET /usage` and logs.

**Architecture:** `@nestjs/ai` module hooks (`onUsage`, `onEmbeddingUsage`) feed an in-memory `UsageMeter`; every 10 s (and on shutdown) it flushes one upsert-increment per key into `provider_usage_daily`. Model `pricing` makes the hooks report cost.

**Tech Stack:** NestJS 11, `@nestjs/ai` 1.0.0, Drizzle + Postgres, zod, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-spend-visibility-design.md`

## Global Constraints

- Branch `feat/spend-visibility` from `main`. User commits/pushes; Claude proposes messages.
- Table `provider_usage_daily`, PK `(day, provider, model, label)`, `day` = UTC date.
- Counters `calls`, `input_tokens`, `output_tokens`, `cost_nano_usd`: `bigint`, CHECK `>= 0`, constraint names `provider_usage_daily_<column>_nonnegative`; `provider_usage_daily_label_not_blank`.
- Labels: `search`, `reindex`, `agent`; missing label → `unlabeled`.
- Flush interval 10 s; `GET /usage?days=N` default 7, max 90, API key required.
- Done = in `api/`: `npm run format:check && npm run lint && npm run build && npm test && npm run test:e2e`, plus root + api README updated.

## Review Focus

- Flush while a previous flush is still running (slow DB) → no double-counting, no lost deltas. Test in Task 1.
- DB down during flush → deltas kept and written on next successful flush. Test in Task 1.
- Day boundary: events of 23:59:59 and 00:00:01 UTC go to different rows (key computed at record time, not flush time). Test in Task 1.
- Provider without usage (Ollama embeddings may report `tokens: undefined`) → counted as a call with 0 tokens, never `NaN` in a bigint. Test in Task 1.
- Tiny cost (6e-7 USD) must not round to 0 after summing many events: sum floats in the buffer, round to nano once at flush. Test in Task 1.

---

### Task 1: `provider_usage_daily` table + `UsageMeter`

**Files:**
- Create: `api/src/usage/provider-usage.schema.ts`, `api/src/usage/usage-meter.ts`, `api/src/usage/usage.module.ts`, `api/src/usage/usage-meter.spec.ts`, `api/test/usage-meter.e2e-spec.ts`
- Create (generated): `api/drizzle/00NN_add_provider_usage_daily.sql`

**Interfaces:**
- Produces:
  - `interface UsageKey { day: string /* YYYY-MM-DD UTC */; provider: string; model: string; label: string }`
  - `interface UsageDelta { calls: number; inputTokens: number; outputTokens: number; costUsd: number }`
  - `class UsageMeter implements OnModuleInit, OnApplicationShutdown` (`@Injectable`, `@Inject(DRIZZLE) db`):
    - `record(key: Omit<UsageKey,'day'>, delta: UsageDelta, now = new Date()): void`
    - `flush(): Promise<void>` — serialized (a call during a running flush awaits it, then flushes the rest)
    - `onModuleInit` starts a 10 s `setInterval(...).unref()`; `onApplicationShutdown` clears it and flushes
  - `UsageModule` exports `UsageMeter`.

- [ ] **Step 1: Schema + migration.** Table per Global Constraints, `cost_nano_usd` etc. `bigint({ mode: 'number' })`, defaults 0. `npm run db:generate -- --name add_provider_usage_daily`, review SQL (CHECK names), `npm run db:migrate`.
- [ ] **Step 2: Failing unit tests** (`usage-meter.spec.ts`, db mocked: `insert().values().onConflictDoUpdate()` chain):
  - `sums deltas of the same key into one upsert` — 2× record same key → 1 values() row with calls 2, tokens summed
  - `splits keys by UTC day` — record at `2026-12-22T23:59:59Z` and `2026-12-23T00:00:01Z` → 2 rows, days `2026-12-22`/`2026-12-23`
  - `rounds summed cost to nano-USD once` — 10× costUsd 6e-7 → `costNanoUsd: 6000`
  - `treats missing token counts as 0` — `inputTokens: NaN|undefined` path → 0
  - `keeps deltas when the write fails and writes them on the next flush` — 1st flush rejects, 2nd writes calls 1 (not 0, not 2)
  - `does not double-count overlapping flushes` — 1st write pending, record + 2nd flush → total written calls equal recorded calls
  - `skips the DB when nothing was recorded`
- [ ] **Step 3: Run** `npx vitest run src/usage` → FAIL (module missing).
- [ ] **Step 4: Implement `UsageMeter`.** Buffer `Map<string, {key, delta}>` keyed by JSON of key; flush swaps the map, one `insert ... onConflictDoUpdate` with `set` = column + `excluded.column` for all rows; on error merge back and `logger.warn`; after success `logger.log` one line per row (`usage search voyage/voyage-4: 3 calls, 30 in / 0 out tokens, $0.0000018`).
- [ ] **Step 5: Run** unit → PASS.
- [ ] **Step 6: e2e** `test/usage-meter.e2e-spec.ts` on `shop_test` (truncate `provider_usage_daily` only): `two flushes increment the same row` (calls 1 → 3); `CHECK rejects negative calls` (raw insert → constraint `provider_usage_daily_calls_nonnegative`). Run `npm run test:e2e -- usage-meter` → PASS.
- [ ] **Step 7: Mutations** (bash, backup → mutate → run → restore, verify clean): drop merge-back, use `set calls = excluded.calls` (no increment), compute day at flush. Each must fail a test.

### Task 2: Pricing, labels and hooks wiring

**Files:**
- Create: `api/src/usage/usage-hooks.ts`, `api/src/usage/usage-hooks.spec.ts`
- Modify: `api/src/embeddings/select-embedding-model.ts` (+ spec), `api/src/agent/select-chat-model.ts` (+ spec), `api/src/app.module.ts` (AiModule factory), `api/src/products/products.service.ts:66` (`label: 'search'`), `api/src/embeddings/embeddings-indexer.ts:77` (`label: 'reindex'`), `api/src/agent/agent.options.ts` (`label: 'agent'`)
- Test: `api/test/usage.e2e-spec.ts`

**Interfaces:**
- Consumes: `UsageMeter.record`, `UsageModule` (Task 1).
- Produces: `usageHooks(meter: UsageMeter): Pick<AiModuleOptions, 'onUsage' | 'onEmbeddingUsage'>` — maps `event.model.provider/modelId`, `event.label ?? 'unlabeled'`, LLM: `usage.inputTokens/outputTokens`, embedding: `usage.tokens` → inputTokens, outputs 0; `cost ?? 0`; calls 1 per event.
- `SelectedEmbeddingModel` gains `pricing?: AiEmbeddingModelPricing`; voyage-4 → `{ input: 0.06 }`; local → none. Chat: claude-haiku-5-5 → `{ input: 0.1, output: 0.5 }` only when `CHAT_MODEL` unset or equal; other Anthropic ids → no pricing (cost 0, logged tokens still visible). Verify both prices on provider pages first; comment `// USD per 1M tokens, checked 2026-12-22`.

- [ ] **Step 1: Failing tests:** `usage-hooks.spec.ts` (`records an LLM step with its tokens and cost`, `records an embedding op with tokens as input`, `labels unlabeled calls 'unlabeled'`); selector specs (`prices voyage-4`, `no pricing for local models`, `prices default Haiku`, `no pricing for an unpriced CHAT_MODEL`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `usageHooks`, pricing in selectors, `pricing` passed into `embeddingModels.default` in `app.module.ts`; AiModule `forRootAsync({ imports: [UsageModule], inject: [ConfigService, UsageMeter] })` spreading `usageHooks(meter)`; add labels at the three call sites.
- [ ] **Step 4: Run** unit → PASS.
- [ ] **Step 5: e2e** `test/usage.e2e-spec.ts`: module like `hybrid-search.e2e-spec.ts` createModule, `AiModule.forRoot({ embeddingModels: { default: { model: fake, pricing: { input: 0.06 } } }, ...usageHooks(meter) })` + `UsageModule`; `search() records one 'search' call with tokens and cost` (fake usage tokens 10 → input_tokens 10, cost_nano_usd 600); `cached repeat query records nothing more`; `EmbeddingsIndexer.reindex() records under 'reindex'`.
- [ ] **Step 6: Mutations:** drop `label` in products.service; swap input/output in `usageHooks`; `cost: 0` in `usageHooks`; drop `label` in embeddings-indexer. Each must fail a test.
- [ ] **Step 7: Live check** with Ollama dev setup: `/products/search?q=parka` → wait 10 s → row `local/bge-m3/search` in `provider_usage_daily`, log line printed.

### Task 3: `GET /usage` + docs

**Files:**
- Create: `api/src/usage/usage.controller.ts`, `api/src/usage/usage.schemas.ts`
- Modify: `api/src/usage/usage.module.ts` (controller), `api/README.md`, `README.md`
- Test: extend `api/test/usage.e2e-spec.ts` or `api/test/usage-api.e2e-spec.ts` with full `AppModule` + API key like `test/auth.e2e-spec.ts`

**Interfaces:**
- Consumes: `providerUsageDaily` table (Task 1).
- Produces: `GET /usage?days=7` → `200 [{ day, provider, model, label, calls, inputTokens, outputTokens, costUsd: "0.000600" }]`, rows with `day >= current_date - (days-1)` UTC, ordered `day desc, cost desc`. `costUsd` = string with 6 decimals (nano / 1e9, from integer math, no float drift in output). Controller-level auth: no `@Public`, default guard. `@SkipThrottle()` not set (normal default budget).

- [ ] **Step 1: Failing e2e:** `401 without key`; `returns today's rows with cost as USD string`; `days=1 excludes yesterday`; `400 on days=0 / days=91 / days=abc`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** (zod `z.coerce.number().int().min(1).max(90).default(7)`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Docs.** Root README status table: "Spend visibility ✅". api/README: `/usage` row in API table, section "Spend visibility" (what is counted, labels, prices + date, flush 10 s), Known limitations (3 from spec). 
- [ ] **Step 6: Full CI run** (Global Constraints command) → all green. Propose commit message.
