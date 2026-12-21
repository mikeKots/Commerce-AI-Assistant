# Search quality at catalog scale — design

Date: 2026-12-18. Branch: `feat/search-quality` (before the Docker/deploy work).

## Intent

Prove, with numbers, that product search is correct on a large, mixed
catalog — ~100,000 products, anything from pills to car tyres — and fix the
gaps found in the 2026-12-18 RAG audit. "Correct" must be a measured score,
not a feeling. Everything learned here also feeds the human-readable
explainer at the end of the project (roadmap step 7).

Catalog text is English. Shoppers type in any language (Ukrainian, German,
Chinese, Hindi, …).

## Goals

1. A repeatable search eval on a realistic catalog (quality on 20k, latency
   on 100k — see Scope) with human relevance
   labels, plus a small hand-made set for what that data lacks.
2. Fix every audit gap:
   - query/document formatting per embedding model (nomic needs
     `search_query:` / `search_document:` prefixes; we send none);
   - no relevance threshold: the vector side always returns its nearest
     products, so an unrelated query still gets results;
   - no retrieval eval (only the 9-question agent eval);
   - a custom `EMBEDDINGS_MODEL` has no HNSW index (exact scan), undocumented;
   - (embedding text richness is step 6: needs adapter fields.)
3. Any-language queries: a multilingual embedding model as the Ollama
   default (Voyage `voyage-4` already is).
4. Two HTTP search modes:
   - `GET /products/suggest?q=` — as-you-type: < 100 ms p95 on 100k, no
     provider calls, `default` rate limit (free);
   - `GET /products/search?q=` — on Enter: quality first, ~1 s acceptable,
     `paid` limit (as today).
5. Latency and correctness measured at 100k for both modes.

## Non-goals

- Changing the agent or MCP (the model already writes English queries).
- Richer embedding text (category, brand, attributes) — step 6 with adapters.
- Incremental reindex by `updated_at` watermark — step 6 (catalog sync).
- Committing the ESCI data to the repo.

## Anti-goals (failure even if it "works")

- Metrics measured on data we labelled to suit ourselves (synthetic only).
- A threshold picked by eye, or one that silently empties good results.
- Suggest that calls a paid provider per keystroke.
- e2e/CI depending on the 100k dataset or a real provider (eval is a
  separate command, like `agent:eval`).

## Approaches considered (test catalog)

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | Amazon ESCI (Apache-2.0): real queries with human E/S/C/I labels, Amazon catalog; subsample 100k US products | realistic, honest metrics; no prices (synthesised), large download |
| B | Template generator, ~20 verticals | cheap, but artificial text → inflated metrics |
| C | LLM-generated catalog | realistic text, slow/paid for 100k, labels still ours |

Chosen with the user: A + a hand-made set.

## Approaches considered (non-English queries on HTTP search)

1. Multilingual embeddings only: zero latency/cost; full-text helps only
   with SKUs, brands, numbers in foreign queries.
2. Translate non-English queries, search all in English: full-text works for
   every language; +0.3–1 s and cost per foreign query; translation may
   mangle brands/sizes.
3. Hybrid: vector on the original (multilingual model), full-text on the
   translation.

Decision (with the user): build 1 now; measure 3 on the eval; add
translation to `/search` only if it measurably helps. If added: reuse the
configured chat model (no new provider), local language detection (skip
English), cache translations, fail open (no translation → search without).

## Scope: lean MVP run (user, 2026-12-18)

The full plan (4 models, real vectors at 100k) is ~2–3 h of machine time.
The MVP measures:

- **Quality and threshold on a 20k ESCI subset** (judged products of the
  sampled queries + distractors), real embeddings, **2 models**:
  `nomic-embed-text` (current) and `bge-m3` (multilingual).
- **Latency at 100k**: real ESCI text (full-text and suggest measured
  honestly) + **synthetic, well-spread vectors** for the vector side (HNSW
  speed does not depend on what the vectors mean). Minutes, not an hour.
- Translation experiment on `qwen3:8b` (free, local).

Deferred, same scripts, one command each: real vectors at 100k; extra
models (`qwen3-embedding:0.6b`, `nomic-embed-text-v2-moe`). README states
exactly what was measured on what.

## Data

### ESCI ingestion (`npm run eval:data`, script, not committed data)

- Download `shopping_queries_dataset_products.parquet` and
  `shopping_queries_dataset_examples.parquet` (amazon-research/esci-code)
  into a gitignored cache folder.
- Locale `us` only (English catalog).
- Pick N test-split queries (default 500, seeded random) with their judged
  products (~20 each), then fill with random other `us` products up to the
  catalog size: 20,000 for the quality run, 100,000 for the latency run
  (distractors). Same seed → the 20k set is contained in the 100k set.
- Product text: `name` = `product_title`; `description` =
  `product_description` + `product_bullet_point` (HTML stripped, capped
  length). `sku` = ESCI `product_id` (ASIN).
- Price: deterministic from a hash of the product id, in a realistic range,
  so budget tests are reproducible.
- Load into a separate database **`shop_eval`** (refuse any other name), via
  `runMigrations` + batched inserts. Dev `shop` and e2e `shop_test` are never
  touched.
- Quality run: embed with Ollama via the normal reindex path (also times
  reindex). Latency run: synthetic vectors inserted directly.

### Hand-made set (committed, `api/eval/search-cases.json`)

- ~50 ESCI test queries translated once into Ukrainian, German, Chinese,
  Hindi — Hindi both in Devanagari and romanised ("Hinglish")
  (LLM-translated, reviewed, committed) — they reuse the ESCI labels,
  so foreign-language recall is measured on the same ground truth.
- Exact SKUs (ASINs) → must be rank 1.
- Budget queries → no result above the budget.
- Out-of-catalog queries ("plane tickets", "car insurance", "pizza
  delivery") → the **vector side** must return nothing after the threshold.
  Full-text matches are allowed (a 100k Amazon catalog really has "car" and
  "pizza" items); the threshold never cuts full-text. *(builder's call)*
- Mixed-vertical traps ("tyres 205/55 R16", "ibuprofen 400mg") → top 10
  must not contain the other vertical.

## Metrics (`npm run search:eval`)

Per mode (`suggest`, `search` full-text only, `search` hybrid, later
`search` + translation) and per embedding model:

- nDCG@10 with ESCI gains (E=1.0, S=0.1, C=0.01, I=0) — the ESCI paper's
  ranking metric. Reported twice: standard (unjudged = irrelevant) and
  judged-only (unjudged results skipped), so cutting unjudged results never
  looks free. *(builder's call)*
- Recall@10 of Exact products.
- Foreign-language recall@10 relative to the English original.
- Hand-set pass rate (SKU rank 1, budget kept, out-of-catalog empty,
  no vertical leak).
- Latency p50/p95 per mode, measured on `shop_eval` (100k).
- Output: a table like `agent:eval`, results written to README.

## Changes to the search code

1. **Per-model input formatting**: a small map
   `model id → { query(text), document(text) }` (nomic prefixes; e5-style
   `query:`/`passage:` if such a model is used; identity otherwise). Used by
   the indexer and by search. A model change of formatting changes the
   content hash → reindex happens by itself.
2. **Multilingual Ollama default**: compare `bge-m3` against the baseline
   `nomic-embed-text` on the 20k run (later, optionally:
   `qwen3-embedding:0.6b` at 1024 dims — larger sizes exceed pgvector HNSW's
   2000-dim limit — and `nomic-embed-text-v2-moe`). The winner becomes the
   default `EMBEDDINGS_MODEL` — no installs exist yet, so the change breaks
   nobody; README gets the `ollama pull` step. New migration: partial HNSW
   index for its dimensions (existing indexes stay). Reindex is already
   resumable (finished batches persist). *(builder's call)*
3. **Relevance threshold**: vector candidates farther than a per-model max
   cosine distance are dropped before RRF. Full-text matches are never cut.
   **Priority (user): never lose good results.** Calibrate on the eval:
   the tightest threshold where, versus no threshold, nDCG@10 (both
   variants) and foreign-language recall@10 each drop by at most 1 point;
   within that, maximise out-of-catalog emptiness. Some irrelevant tail
   results may remain — accepted. One threshold per model, not per
   language. Model without a calibrated value → no threshold (today's
   behaviour), documented.
4. **`/products/suggest`**: prefix full-text on name + SKU (`:*` tsquery,
   english + simple), `default` rate limit, `limit` ≤ 10, no embedding call.
   Index and query plan checked at 100k (`EXPLAIN`). If prefix tsquery on
   the GIN index is too slow, fall back to `pg_trgm` — decided on
   measurements, not upfront.
5. **Scale fixes found by measurement**: e.g. `ts_rank` over tens of
   thousands of matches for common words, HNSW build memory
   (`maintenance_work_mem`), reindex time. Each fix only if the 100k
   measurement shows the problem.
6. **README**: custom `EMBEDDINGS_MODEL` without an index = exact scan;
   suggest endpoint; eval command and results; threshold behaviour.

## Testing

- e2e (CI, small data, fake embeddings): per-model formatting reaches the
  provider; threshold drops far vectors but keeps full-text matches;
  `/suggest` prefix matching, limit, rate-limit class, no provider call.
  Mutations as usual.
- Eval (local, manual; quality 20k, latency 100k): the numbers above; not in CI.

## Decided by the user

- English catalog, queries in any language.
- ESCI + hand-made set.
- Both HTTP modes: suggest (fast, free) and search (quality).
- Translation only if the eval shows it helps.
- All audit gaps fixed; explainer document at the end (step 7) covers it.
- Threshold priority: never lose good results (≤ 1 point drop allowed).
- Voyage is not measured now: no billing. In production (Voyage) the
  threshold stays off and this is a documented README limitation, until
  Voyage is calibrated on the eval.

## Left to the builder

- Exact N queries, description cap, price range, translation of the hand
  set (review before commit).
- Final threshold values and default model (from eval).
- Parquet reading library (small, dev-only dependency).
