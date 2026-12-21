# Search Quality at Catalog Scale Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the RAG audit gaps (per-model input formatting, relevance threshold, multilingual model, suggest mode) and prove search quality and speed with an ESCI-based eval (quality on 20k, latency on 100k).

**Architecture:** Two small embedding helpers (`model-format.ts`, `vector-threshold.ts`) used by both the indexer and `ProductsService`; a new `/products/suggest` on `pg_trgm`; eval tooling in `src/eval/` (ESCI loader + search eval runner, like `agent:eval`) against a separate `shop_eval` database. Calibrated numbers (threshold, default model) are set from eval results in the last task.

**Tech Stack:** NestJS 12 (ESM), Drizzle + Postgres 17 + pgvector 0.8 + pg_trgm, `@nestjs/ai` (FakeEmbeddingModel in tests), Vitest, `hyparquet` (dev-only parquet reader), Ollama (`nomic-embed-text`, `bge-m3`, `qwen3:8b`).

**Spec:** `docs/superpowers/specs/2026-12-18-search-quality-design.md`

## Global Constraints

- Branch `feat/search-quality` from `main` (after `chore/prod-migrations` is merged). Never commit to `main`.
- The human commits: each "Commit" step = run the checks, then propose a Conventional Commit message (`-m '…' -m '…'`, single quotes, no backticks). Do not run `git commit`.
- Before calling a task done, in `api/`: `npm run format:check && npm run lint && npm run build && npm test` (+ `npm run test:e2e` when e2e changed).
- ESM: relative imports end in `.js`; mocks are `vi.fn()`.
- Never edit an applied migration; new ones via `npm run db:generate -- --name <snake_case>` (custom SQL: `--custom`).
- Services return values / `null`, never HTTP exceptions.
- Code and comments in English.
- e2e and CI never use ESCI data or a real provider; eval commands are local and manual.
- Eval tooling refuses any database whose name does not end in `_eval`.
- Threshold rule (user): never lose good results — vs. no threshold, nDCG@10 (standard and judged-only) and foreign recall@10 each drop ≤ 1 point.
- Voyage is not calibrated (no billing): threshold off for `voyage-4`, documented.
- Every behaviour change updates root `README.md` and `api/README.md` in the same task.
- Mutation-check new tests (backup → mutate → run → restore → `cmp`), report kills.

## Review Focus

1. `/products/suggest?q=` with only punctuation, quotes or `%`/`_` (`"%%"`, `"'"`, `"__"`) → 200 and `[]` or 400, never 500, and `%`/`_` never act as wildcards. → Task 4 test `treats LIKE wildcards literally`.
2. Suggest with non-Latin input (`"шини"`, `"轮胎"`, `"टायर"`) → 200, no error (empty list allowed). → Task 4 test `non-Latin input does not error`.
3. Embedding model switched, reindex not run yet → `/search` still returns full-text matches (vector side empty, not an error). → Task 3 test `model with no embeddings yet still returns full-text matches`.
4. `VECTOR_MAX_DISTANCE` invalid (`-1`, `abc`, `3`) → app refuses to start (env validation). → Task 3 unit tests in `env.schema.spec.ts`.
5. Suggest by SKU in another case (`"mb0"`) → finds `MB03` first. → Task 4 test `matches SKU prefix case-insensitively, first`.

---

### Task 1: Per-model query/document formatting

**Files:**
- Create: `api/src/embeddings/model-format.ts`, `api/src/embeddings/model-format.spec.ts`
- Modify: `api/src/embeddings/embeddings-indexer.ts` (text sent to provider + hash), `api/src/products/products.service.ts:46-52` (query embed)
- Test: `api/test/hybrid-search.e2e-spec.ts`, `api/test/embeddings-indexer.e2e-spec.ts`

**Interfaces:**
- Produces: `formatDocument(model: string, text: string): string`, `formatQuery(model: string, text: string): string`. Map: `nomic-embed-text` → `search_document: ` / `search_query: ` prefixes; every other model → text unchanged.

- [ ] **Step 1: Unit tests** in `model-format.spec.ts`: `formatQuery('nomic-embed-text','tent') === 'search_query: tent'`; `formatDocument('nomic-embed-text','Tent') === 'search_document: Tent'`; `formatQuery('bge-m3','tent') === 'tent'`; `formatDocument('voyage-4','x') === 'x'`.
- [ ] **Step 2:** `npm test -- model-format` → FAIL (module missing).
- [ ] **Step 3: Implement** `model-format.ts` (a `Record<string, {query, document}>` lookup, identity fallback).
- [ ] **Step 4: Wire in.** Indexer: `const text = formatDocument(model, embeddingText(r))` — hash the formatted text, so a formatting change re-embeds by itself. Search: `ai.embed({ value: formatQuery(model, q), … })`.
- [ ] **Step 5: e2e** — `hybrid-search.e2e-spec.ts` test `sends the nomic query prefix to the provider`: the FakeEmbeddingModel's recorded input equals `'search_query: <q>'`. `embeddings-indexer.e2e-spec.ts` test `embeds documents with the nomic document prefix`: recorded values start with `'search_document: '`; existing hash tests updated to the formatted text.
- [ ] **Step 6:** `npm test && npm run test:e2e` → PASS. Mutations: drop prefix in search; drop it in indexer; hash unformatted text (rerun must re-embed 0 — test `formatting change re-embeds` asserts a model with a new format re-embeds all).
- [ ] **Step 7: Commit** (propose): `fix(embeddings): send per-model query/document prefixes`.

### Task 2: `bge-m3` support (index)

**Files:**
- Modify: `api/src/embeddings/product-embeddings.schema.ts` (new partial index)
- Create: migration `api/drizzle/<ts>_add_bge_m3_hnsw/` via `npm run db:generate -- --name add_bge_m3_hnsw`
- Test: `api/test/embeddings-indexer.e2e-spec.ts`

**Interfaces:**
- Produces: index `product_embeddings_bge_m3_hnsw` on `(embedding::vector(1024)) vector_cosine_ops WHERE model = 'bge-m3'`.

- [ ] **Step 1: e2e test** `bge-m3 rows must be 1024 dims`: inserting a 768-dim embedding with `model='bge-m3'` throws `expected 1024 dimensions`.
- [ ] **Step 2:** run → FAIL (no index, insert succeeds).
- [ ] **Step 3:** add the index to the schema (same pattern as the two existing ones), generate migration, review SQL, `npm run db:migrate`.
- [ ] **Step 4:** run → PASS. Also `npx drizzle-kit check` clean.
- [ ] **Step 5: Commit** (propose): `feat(embeddings): HNSW index for bge-m3`.

### Task 3: Relevance threshold

**Files:**
- Create: `api/src/embeddings/vector-threshold.ts`, `api/src/embeddings/vector-threshold.spec.ts`
- Modify: `api/src/config/env.schema.ts` (+ `.spec.ts`), `api/.env.example`, `api/src/products/products.service.ts` (vec CTE), `api/src/app.module.ts` only if config must be passed explicitly
- Test: `api/test/hybrid-search.e2e-spec.ts`

**Interfaces:**
- Produces: env `VECTOR_MAX_DISTANCE` (optional, `z.coerce.number().gt(0).lt(2)`; cosine distance range is 0–2); `maxVectorDistance(model: string, override?: number): number | null` — override wins, else built-in `MAX_DISTANCE: Record<string, number>` (empty in this task; filled in Task 7), else `null` = no threshold. `ProductsService` reads the override via `ConfigService`.

- [ ] **Step 1: Unit tests**: `maxVectorDistance('x')` → `null`; `maxVectorDistance('x', 0.4)` → `0.4`; env schema accepts `0.45`, rejects `-1`, `abc`, `3`, and absent → `undefined`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement** helper + env field + `.env.example` line (commented: calibration/custom models). In the vec CTE, filter the `nearest` rows with `dist <= max` when `max !== null` (after the HNSW `order by … limit`, so the index is still used).
- [ ] **Step 4: e2e tests** (FakeEmbeddingModel with controlled vectors): `drops vector matches beyond VECTOR_MAX_DISTANCE`; `keeps full-text matches whatever their vector distance`; `no threshold configured → far vectors still returned` (today's behaviour); `model with no embeddings yet still returns full-text matches` (Review Focus 3).
- [ ] **Step 5:** `npm test && npm run test:e2e` → PASS. Mutations: `<=` → `>=`; filter removed; override ignored; threshold applied to fts.
- [ ] **Step 6:** `api/README.md`: Configuration row `VECTOR_MAX_DISTANCE`; Search section paragraph on the threshold. Commit (propose): `feat(search): drop vector matches beyond a relevance threshold`.

### Task 3b: Query embedding cache (added 2026-12-21)

**Why:** the same query typed again (popular searches, pagination, retries) must not cost another paid embed call.

**Files:**
- Create: `api/src/embeddings/query-embedding-cache.ts`, `api/src/embeddings/query-embedding-cache.spec.ts`
- Modify: `api/src/products/products.service.ts` (query embed goes through the cache), `api/src/eval/search-eval.ts` in Task 6 (print hits/misses)
- Test: `api/test/hybrid-search.e2e-spec.ts`

**Interfaces:**
- Produces: `class QueryEmbeddingCache { constructor(maxEntries = 1000); get(key): number[] | undefined; set(key, vector): void; stats(): { hits: number; misses: number; size: number } }` — in-process LRU on a `Map` (re-insert on hit, evict oldest past `maxEntries`). Key = `${model}\n${normalized}` where `normalized` = query trimmed, whitespace collapsed, lowercased; the provider receives `formatQuery(model, normalized)`, so the cache is exact (same key ⇔ same input). Failed embeds are never cached.

- [ ] **Step 1: Unit tests**: miss then hit; LRU evicts the least recently used past `maxEntries`; `get` refreshes recency; stats count hits/misses.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: e2e**: `same query twice embeds once` (provider spy called once for `Tent` and ` tent `); `different model is a different key`; `provider error is not cached` (error → fallback; next call embeds again).
- [ ] **Step 6:** Mutations: key without model; no normalization; cache on error; no LRU refresh on `get`.
- [ ] **Step 7:** READMEs: Search section (cache, per instance, lost on restart); Known limitations: per-instance in-memory cache. Commit (propose): `feat(search): cache query embeddings to avoid repeat paid calls`.

### Task 4: `GET /products/suggest`

**Decision (plan):** use `pg_trgm`, not prefix `tsquery`: `search` stores *stemmed* English lexemes (`running` → `run`), so the typed prefix `runni:*` never matches. Trigram word similarity on `name` handles prefixes and typos; SKU uses `ilike prefix%`.

**Files:**
- Create: migration `npm run db:generate -- --custom --name enable_pg_trgm` (`create extension if not exists pg_trgm;`), then a schema index + generated migration `add_products_name_trgm` (`gin (lower(name) gin_trgm_ops)` named `products_name_trgm_idx`; plus `products_sku_lower_idx` on `lower(sku) text_pattern_ops`)
- Modify: `api/src/products/products.schemas.ts`, `products.service.ts`, `products.controller.ts` (route before `:id`, `@Authenticate({ optional: true })`, NO `@PaidProviderCall()`)
- Test: `api/test/suggest.e2e-spec.ts` (new), `api/src/products/products.controller.spec.ts`, `products.schemas.spec.ts`

**Interfaces:**
- Produces: `suggestQuerySchema` = `{ q: string trim 1..100, limit: coerce int 1..10 default 5 }`; `ProductsService.suggest(q: string, limit: number): Promise<Product[]>` — order: SKU prefix matches first (`lower(sku) like lower(q_escaped) || '%'`), then `word_similarity(lower(q), lower(name))` desc; only rows with `lower(q) <% lower(name)` (uses the trgm index); escape `\`, `%`, `_` in `q`. Never calls the embedding provider.

- [ ] **Step 1: e2e tests** (`suggest.e2e-spec.ts`, seed: `MB03 Wool parka`, `RS-01 Running shoes`, `TY-205 Winter tyre 205/55 R16`): `finds a product from a word prefix` (`runni` → `RS-01`); `tolerates a typo` (`parca` → `MB03`); `matches SKU prefix case-insensitively, first` (`mb0` → first is `MB03`); `treats LIKE wildcards literally` (`%%` and `__` → `[]`); `non-Latin input does not error` (`шини`, `轮胎`, `टायर` → 200); `limit caps results, default 5`; `empty q → 400`; `never calls the embedding provider` (provider spy not called); `counts against the default limit, not paid` (add to `rate-limit.e2e-spec.ts`: PAID_LIMIT+1 suggests all 200).
- [ ] **Step 2:** run → FAIL (404).
- [ ] **Step 3:** migrations + schema index, `npm run db:migrate`; schema; service; controller.
- [ ] **Step 4:** run → PASS; unit specs for schema bounds and controller forwarding.
- [ ] **Step 5:** Mutations: drop wildcard escaping; remove SKU-first ordering; add `@PaidProviderCall()`; remove `<%` filter (check `EXPLAIN` later in Task 6 for index use).
- [ ] **Step 6:** READMEs: API table row, Search section ("suggest vs search"), root feature table line. Commit (propose): `feat(search): fast as-you-type suggest without provider calls`.

### Task 5: ESCI eval data loader

**Files:**
- Create: `api/src/eval/esci-load.ts` (CLI), `api/src/eval/esci-sample.ts` (pure sampling/mapping, unit-tested), `api/src/eval/esci-sample.spec.ts`, `api/src/eval/eval-db.ts` (`assertEvalDatabase(url: string): void` — throws unless db name ends `_eval`)
- Modify: `api/package.json` (dev dep `hyparquet`; script `"eval:data": "nest build && node dist/eval/esci-load.js"`), `api/.gitignore` (`/.cache`)

**Interfaces:**
- Produces:
  - `npm run eval:data -- --size <n> [--queries 500] [--seed 42] [--synthetic-vectors <model>:<dims>]`. Downloads (once) the two ESCI parquet files from `https://github.com/amazon-research/esci-code/raw/main/shopping_queries_dataset/` into `api/.cache/esci/` (LFS: follow redirects; sizes 1,108,857,465 and 51,286,808 bytes — verify size after download).
  - Reads only `product_locale = 'us'`, columns needed; streams row groups (`parquetRead` with `columns` + `onChunk`) — never loads the whole file.
  - Writes to `DATABASE_URL` (asserted `_eval`): `runMigrations`, `truncate products, product_embeddings restart identity`, batched insert (1000/batch).
  - Writes `api/.cache/esci/judgments-<seed>-<queries>.json`: `Array<{ queryId: number; query: string; labels: Record<string /*sku*/, 'E'|'S'|'C'|'I'> }>`.
  - `--synthetic-vectors bge-m3:1024`: inserts one random unit vector per product (seeded) into `product_embeddings` for that model — latency runs only.
- `esci-sample.ts` exports `toProduct(row): NewProduct` (name = title; description = description + bullet points, HTML stripped, capped 2000 chars; sku = product_id; `priceCents = 500 + (fnv1a(product_id) % 49500)`) and `sample(queryIds, seed, n)` (deterministic).

- [ ] **Step 1: Unit tests**: `toProduct` strips HTML and caps length; price deterministic and within 500..49999; `sample` same seed → same ids, different seed → different; `assertEvalDatabase` rejects `…/shop`, `…/shop_test`, accepts `…/shop_eval`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Live run** (create db once: `docker exec … createdb -U app shop_eval`): `DATABASE_URL=…/shop_eval npm run eval:data -- --size 20000` → prints products inserted = 20000, judged products all present, judgments file written. Record wall time and peak RSS (`/usr/bin/time -l`).
- [ ] **Step 6: Commit** (propose): `feat(eval): ESCI catalog loader for search evaluation`.

### Task 6: Search eval runner + hand set

**Files:**
- Create: `api/src/eval/search-metrics.ts` (+ `.spec.ts`), `api/src/eval/search-eval.ts` (CLI), `api/eval/search-cases.json`
- Modify: `api/package.json` (`"search:eval": "nest build && node dist/eval/search-eval.js"`)

**Interfaces:**
- Consumes: judgments file (Task 5), `ProductsService.search` / `.suggest`, `maxVectorDistance` via `VECTOR_MAX_DISTANCE` env (Task 3).
- Produces: `ndcgAt10(ranked: string[], labels: Record<string,Label>, judgedOnly: boolean): number` (gains E=1.0, S=0.1, C=0.01, I=0; judgedOnly skips unjudged skus before cutting at 10); `recallAt10(ranked, labels): number` (Exact only); `percentile(ms: number[], p: number): number`.
- `search-cases.json`: `{ multilingual: Array<{ queryId: number; lang: 'uk'|'de'|'zh'|'hi'|'hi-Latn'; query: string }>, budget: Array<{ query: string; maxPriceCents: number }>, outOfCatalog: string[], verticalTraps: Array<{ query: string; mustNotMatch: string /* regex on name */ }> }` — ~50 ESCI test queries × 5 language variants (written in this session, reviewed by the user before commit), ~10 budget, ~10 out-of-catalog, ~10 traps (e.g. tyres vs pills).
- CLI output: one table row per run: mode (`search`/`fts`/`suggest`), model, threshold, nDCG@10 std, nDCG@10 judged, recall@10, foreign recall@10 (relative to the English original of the same queryId), SKU@1 (20 random catalog SKUs), budget kept %, out-of-catalog vector-empty %, trap pass %, p50/p95 ms. `--json <file>` to save.

- [ ] **Step 1: Unit tests** for metrics with hand-computed values: perfect ranking → 1.0; `[I,E]` vs ideal `[E]` → `1/log2(3)`; judgedOnly ignores unjudged; recall counts only E; percentile of `[1..100]` p95 = 95.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5: Hand set**: write `search-cases.json`; show it to the user; commit only after review.
- [ ] **Step 6: Smoke run** on the 20k db with `EMBEDDINGS_URL` unset → `fts` row prints, no crash.
- [ ] **Step 7: Commit** (propose): `feat(eval): search quality eval with ESCI labels and a multilingual hand set`.

### Task 7: Measure, calibrate, decide, document

**Files:**
- Modify: `api/src/embeddings/vector-threshold.ts` (`MAX_DISTANCE` values), `api/src/embeddings/select-embedding-model.ts` (Ollama default model, if `bge-m3` wins), `api/.env.example`, `README.md`, `api/README.md`, `api/src/products/products.service.ts` only for scale fixes found below
- Test: `api/src/embeddings/select-embedding-model.spec.ts`, `vector-threshold.spec.ts`

- [ ] **Step 1: Quality runs (20k, real vectors)**: for each model in `nomic-embed-text`, `bge-m3` (`ollama pull bge-m3`): `EMBEDDINGS_MODEL=<m> npm run embeddings:reindex` (record time), then `npm run search:eval` with no threshold, then a sweep `VECTOR_MAX_DISTANCE ∈ {0.2,0.25,…,0.7}` (shell loop). Also `fts` mode (no provider). Save every run with `--json`.
- [ ] **Step 2: Pick** per model the tightest threshold meeting the ≤ 1-point rule; set `MAX_DISTANCE` for that model (unit test asserts the value). Pick the default Ollama model by foreign recall@10 then nDCG@10; if `bge-m3`, change the default and its unit test.
- [ ] **Step 3: Translation experiment**: run foreign queries with full-text on a `qwen3:8b` English translation (eval-only code path in `search-eval.ts`, no service change). Report the foreign nDCG delta to the user; **user decides** whether translation goes into `/search` (separate follow-up task if yes).
- [ ] **Step 4: Latency run (100k)**: `npm run eval:data -- --size 100000 --synthetic-vectors <model>:<dims>`; `npm run search:eval -- --latency-only`; `EXPLAIN (ANALYZE, BUFFERS)` for suggest and both search CTEs with a common word (`black`) and a rare one. Targets: suggest p95 < 100 ms; search p95 recorded. If a target fails or the plan shows a seq scan, fix the cause (e.g. cap fts candidates before `ts_rank`), re-run, add an e2e/EXPLAIN test if the fix is a query change.
- [ ] **Step 5: Docs** — `api/README.md`: eval section (what was measured on what: quality 20k real vectors, latency 100k synthetic vectors, ESCI citation Reddy et al. 2022, Apache-2.0), results table, `ollama pull` for the default model, Known limitations: Voyage threshold off (not calibrated), custom `EMBEDDINGS_MODEL` without built-in threshold/HNSW index → exact scan unless an index migration is added, quality measured on 20k only. Root README feature table: search quality line.
- [ ] **Step 6:** full checks; Commit (propose): `feat(search): calibrated threshold and multilingual default model from ESCI eval`.
