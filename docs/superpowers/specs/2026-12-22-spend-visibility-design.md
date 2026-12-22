# Spend visibility — design (short)

## Why

Before a public deploy (open `/agent/chat`, paid query embeddings in `/products/search`)
the operator must see what paid providers cost: calls, tokens and dollars per provider,
model and use. Next step (spend cap) reads the same totals to stop paid calls over a
daily limit, so the totals must survive restarts and be shared by all instances.

## Goals / non-goals

- Goal: daily totals per (provider, model, use) in Postgres, visible over the API and in logs.
- Goal: totals the spend cap can read with one query (sum for today).
- Non-goal: a billing ledger. The provider's invoice is the truth (see limitations).
- Non-goal: per-request history (logs cover that), dashboards, metrics export.
- Anti-goal: a table that grows with traffic, or a DB write on every paid call.

## Approaches

- A. In-memory counters per instance — simplest, but reset on restart and split across
  instances; the cap would have to be rebuilt. Rejected.
- B. Postgres row per event — exact, but grows with traffic (GBs a year). Rejected.
- **C (chosen by user). Postgres daily aggregate + in-memory buffer:** events summed in
  memory, flushed every ~10 s as one upsert-increment per key. ~4 rows a day (~150 KB a
  year); 2–4 statements per flush instead of one per call (no hot-row lock queue).

## Design

- Source of events: `@nestjs/ai` module hooks `onUsage` (LLM steps) and
  `onEmbeddingUsage` (embed/embedMany), set once in the `AiModule` factory in
  `app.module.ts` — no counting code at call sites.
- Use = the call's `label`: `search` (query embed), `reindex` (embedMany), `agent`
  (chat). Call sites pass `label`; a missing label counts as `unlabeled`.
- Cost: model `pricing` (USD per 1M tokens) set where models are selected
  (`select-embedding-model.ts`, `select-chat-model.ts`); prices verified against the
  provider's page at implementation, dated in a comment. Local models (Ollama) have no
  pricing → cost 0, tokens still counted.
- Table `provider_usage_daily`: PK `(day, provider, model, label)`, `day` = UTC date;
  `calls`, `input_tokens`, `output_tokens`, `cost_nano_usd` — all `bigint`, CHECK `>= 0`;
  label CHECK not blank. Money as integer nano-USD (one short query on voyage-4 ≈ 600
  nano-USD; micro-USD would round it to 0).
- `UsageMeter` service: `record(key, delta)` adds to a Map; flush every 10 s
  (`unref`'d timer) and on `onApplicationShutdown`. Flush swaps the buffer first; on a DB
  error the deltas are merged back and retried next tick, with a warning.
- Each non-empty flush logs one line per key (calls, tokens, cost).
- `GET /usage?days=N` (default 7, max 90), API key required (not `@Public`): daily rows,
  newest first, cost as USD string. `/health` stays public and shows no spend.

## Limitations (go to api/README)

- Hooks fire only for successful operations: a request that timed out may still be billed.
- A crash (kill -9) loses up to 10 s of counts; the cap sees spend up to 10 s late.
- Prices are hard-coded and can drift from the provider's.

## Left to the builder

Timer mechanics, exact log format, flush interval constant, test split (unit for
buffer/merge, e2e on `shop_test` with fake models for hooks → row).
