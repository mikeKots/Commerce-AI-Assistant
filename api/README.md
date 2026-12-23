# Commerce AI Assistant — API

NestJS API over a product catalog in PostgreSQL + pgvector: products CRUD,
hybrid search (full-text + vector, merged with RRF) and API-key auth for
writes. See the [root README](../README.md) for the project overview and
roadmap.

## Requirements

- Node.js 26 (see `../.nvmrc`)
- Docker (for PostgreSQL 17 + pgvector)
- Optional, for vector search: [Ollama](https://ollama.com) locally, or a
  [Voyage AI](https://www.voyageai.com) API key

## Quick start

All commands run from `api/` unless noted.

```bash
# 1. Start the database (from the repo root)
docker compose up -d db

# 2. Install and configure
npm ci
cp .env.example .env

# 3. Apply migrations, load demo products, run
npm run db:migrate
npm run db:seed            # 59 demo products; refuses NODE_ENV=production
npm run start:dev          # http://localhost:3000
```

Check it is up:

```bash
curl localhost:3000/health
# {"status":"ok","db":"up","search":"full-text-only"}
```

`search` says which search mode is active (see [Search](#search)).

## Configuration

Environment variables are validated at startup (`src/config/env.schema.ts`);
the app refuses to start if one is invalid.

| Variable                     | Required | Default                         | Notes                                                                                                                                                     |
| ---------------------------- | -------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`               | yes      | —                               | `postgres://user:pass@host:5432/db`                                                                                                                       |
| `PORT`                       | no       | `3000`                          |                                                                                                                                                           |
| `NODE_ENV`                   | no       | `development`                   | `development` \| `test` \| `production`                                                                                                                   |
| `VOYAGE_API_KEY`             | no       | —                               | Voyage AI key → model `voyage-4` (1024 dims)                                                                                                              |
| `EMBEDDINGS_URL`             | no       | —                               | Any OpenAI-compatible `/v1` endpoint, e.g. Ollama                                                                                                         |
| `EMBEDDINGS_MODEL`           | no       | `bge-m3`                        | Model name for `EMBEDDINGS_URL`                                                                                                                           |
| `RATE_LIMIT_PER_MINUTE`      | no       | `100`                           | Requests per minute per client, all routes                                                                                                                |
| `PAID_RATE_LIMIT_PER_MINUTE` | no       | `20`                            | Extra limit on routes that call a paid provider (search)                                                                                                  |
| `TRUST_PROXY`                | no       | — (none)                        | Reverse proxies in front of the API: IPs, CIDR ranges or `loopback`/`uniquelocal`, comma-separated. See [Behind a reverse proxy](#behind-a-reverse-proxy) |
| `VECTOR_MAX_DISTANCE`        | no       | built-in per model              | Max cosine distance (0 < x < 2) for vector matches; overrides the built-in value. Invalid → app won't start                                               |
| `REINDEX_CRON`               | no       | `*/5 * * * *`                   | When to embed new/changed products (server time zone); empty = off. Invalid → app won't start                                                             |
| `MAGENTO_URL`                | no       | —                               | Store to import the catalog from, e.g. `https://store.com`. See [Catalog import](#catalog-import)                                                         |
| `MAGENTO_STORE_VIEW`         | no       | default view                    | Magento store view code                                                                                                                                   |
| `CATALOG_SYNC_CRON`          | no       | `0 * * * *`                     | When to import the catalog (server time zone); empty = off. Invalid → app won't start                                                                     |
| `ANTHROPIC_API_KEY`          | no       | —                               | Agent LLM: Claude (`claude-haiku-5-5`). An API key from console.anthropic.com, not a claude.ai subscription                                               |
| `CHAT_URL`                   | no       | —                               | Agent LLM: any OpenAI-compatible `/v1` endpoint, e.g. Ollama `http://localhost:11434/v1`                                                                  |
| `CHAT_MODEL`                 | no       | `claude-haiku-5-5` / `qwen3:8b` | Model for the provider above                                                                                                                              |
| `AGENT_SPEND_CAP_USD_DAILY`  | no       | — (no cap)                      | Daily agent spend limit, USD, all instances; over it `/agent/chat` answers 503. See [Spend cap](#spend-cap)                                               |
| `SEARCH_SPEND_CAP_USD_DAILY` | no       | — (no cap)                      | Daily search embedding spend limit, USD; over it search is full-text (+ cached queries)                                                                   |
| `CHAT_PRICE_INPUT`           | no       | built-in                        | Chat model price, USD per 1M input tokens; with `CHAT_PRICE_OUTPUT` overrides the built-in price                                                          |
| `CHAT_PRICE_OUTPUT`          | no       | built-in                        | Chat model price, USD per 1M output tokens                                                                                                                |
| `CHAT_PRICE_CACHED_INPUT`    | no       | `CHAT_PRICE_INPUT`              | Chat model price, USD per 1M cached input tokens                                                                                                          |
| `EMBEDDINGS_PRICE_INPUT`     | no       | built-in                        | Embedding model price, USD per 1M tokens; overrides the built-in price                                                                                    |

Embedding provider: `VOYAGE_API_KEY` wins if both are set; with neither, the
app still runs and search is full-text only. Empty values count as unset.
Keep real keys in `api/.env` only, never in `.env.example` or `.env.test`.

## Catalog import

Set `MAGENTO_URL` and the store's catalog is imported on `CATALOG_SYNC_CRON`
(hourly by default), through its public GraphQL API: no token, no module.

```bash
npm run catalog:sync              # now: import, then embed what changed
npm run catalog:sync -- --force   # also allow deleting over half the catalog
# self-hosted:
docker compose -f docker-compose.prod.yml exec api node dist/catalog/sync.cli.js
```

- Reads 100 products per page with a 0.5 s pause; 3 attempts per page, 60 s
  timeout. Only new and changed rows are written.
- `MAGENTO_STORE_VIEW` picks a store view (language, currency). One view per
  installation.
- A product with variants is one row with the lowest price. An exact variant SKU
  finds it; options and categories are in `attributes` (searched by words, not
  embedded).
- Products missing from the store are deleted, except when the read failed or
  was empty, when the count differs from what the store reports, or when over
  half would go. The reason is logged and printed as `deletionSkipped`.
- Imported products (`source: "magento"`) are read-only over the API → 409. A
  product created over the API with the same SKU is never overwritten or deleted.
- One import at a time across all instances; the CLI exits with 1 if one is
  running.
- A store with a self-signed certificate: point `NODE_EXTRA_CA_CERTS` at its CA
  file.

## Search

`GET /products/search?q=<text>&limit=<1–50, default 10>`

Two rankings, merged with Reciprocal Rank Fusion (k = 60):

- **Full-text** (PostgreSQL `tsvector`): exact codes and words. SKU weighs
  most, then name, then description and attributes. `MB03` finds `MB03`.
- **Vector** (pgvector, cosine): meaning. `something warm for winter` finds
  coats and sweaters with no shared words.

A product found by both lists ranks above one found by a single list, and an
exact SKU match (any case) is always first. With no provider (or when it
fails) full-text matches any of the query words, products with more of them
first: shopper queries are long and rarely share every word with a product.

**Relevance threshold.** The vector list always has a "nearest" product, even
for a query the catalog can't answer. Vector matches farther than a max
cosine distance are dropped before the merge; full-text matches are never
dropped. The distance is set per model from the search eval
(`nomic-embed-text` 0.39, `bge-m3` 0.50; see [Search quality](#search-quality)),
or by `VECTOR_MAX_DISTANCE`. Another model (also `voyage-4`, not calibrated
yet) keeps every vector match.

| `/health` → `search` | When                     | Behaviour                                      |
| -------------------- | ------------------------ | ---------------------------------------------- |
| `hybrid`             | a provider is configured | full-text + vector                             |
| `full-text-only`     | no provider              | full-text only, a warning is logged at startup |

If the provider fails on a query (down, rate-limited, no answer within 3 s),
that query falls back to full-text and logs a warning; it does not return an error.

**Query embedding cache.** The last 1000 query vectors are kept in memory, so
a repeated query (popular searches, next page, retries) makes no provider
call. Queries are normalized first (trimmed, spaces collapsed, lowercased):
`Winter Coat` and ` winter  coat` share one entry. Failed calls are not
cached.

### Suggest vs search

`GET /products/suggest?q=<text>&limit=<1–10, default 5>` is for typing:
call it on every keystroke, call `/products/search` on Enter.

|                | `/suggest`                                                                 | `/search`                         |
| -------------- | -------------------------------------------------------------------------- | --------------------------------- |
| matches        | SKU prefix (`mb0` → `MB03`), then name words with typos (`runni`, `parca`) | words, SKUs and meaning (vectors) |
| provider calls | none                                                                       | one embedding per new query       |
| rate limit     | `default` only                                                             | `default` + `paid`                |

Suggest uses `pg_trgm` word similarity on the name (≥ 0.5) and a
case-insensitive SKU prefix; both are indexed. It only knows words that are
in the name: `something warm` finds nothing there, `/search` finds coats.

### Set up vector search

Local and free, with Ollama (`bge-m3`, ~1.2 GB, understands queries in any
language; `EMBEDDINGS_MODEL=nomic-embed-text` is smaller and 3× faster to
index but English-only):

```bash
ollama pull bge-m3
# api/.env
EMBEDDINGS_URL=http://localhost:11434/v1
```

Or Voyage AI: set `VOYAGE_API_KEY` in `api/.env`.

Then build the embeddings and restart the app:

```bash
npm run embeddings:reindex   # embeds new/changed products only
```

- Reindex is incremental: a product is re-embedded only when its name or
  description changed, so a run with no changes calls no provider.
- It runs automatically on `REINDEX_CRON` (every 5 minutes by default),
  whatever wrote the products (API, import, SQL). Until then a new product is
  found by full-text only.
- With several instances, only one runs the schedule; if it dies, another
  takes over within ~30 s. A run is never started while another is going,
  scheduled or from the CLI (the CLI then exits with code 1). Locks live in
  the `locks` table (`@nestjs/locks` with a Postgres store), no Redis needed.
- Vectors are stored per model (`product_embeddings.model`). Switching
  provider needs a reindex; old vectors stay and are ignored.
- Models trained with task prefixes get them: `nomic-embed-text` embeds
  products as `search_document: …` and queries as `search_query: …`.
  The content hash covers the prefixed text, so changing a model's prefix
  re-embeds everything on the next run (once, automatically).
- `voyage-4`, `nomic-embed-text` and `bge-m3` have HNSW indexes. Another model works,
  but scans all its vectors (fine for small catalogs); add a partial index
  in a migration for large ones.

## Search quality

Measured with `npm run eval:data` + `npm run search:eval` (local, manual; not
in CI) on [Amazon ESCI](https://github.com/amazon-research/esci-code)
(Reddy et al. 2022, Apache-2.0): 500 real shopping queries, each with ~21
products judged by people as Exact / Substitute / Complement / Irrelevant,
in a 20,000-product US catalog (judged products + random others). Plus
`eval/search-cases.json`: the same 50 queries in Ukrainian, German, Chinese,
Hindi and romanised Hindi, budget queries, out-of-catalog queries and
vertical traps. 2026-12-22, Ollama on a laptop.

| Search                             | nDCG@10 | judged-only | recall@10 | foreign recall@10 | exact SKU first |
| ---------------------------------- | ------- | ----------- | --------- | ----------------- | --------------- |
| full-text only, all words (before) | 33.8    | 34.8        | 27.4      | 1.8               | 20/20           |
| full-text only, any word (now)     | 49.4    | 51.8        | 43.6      | 11.5              | 20/20           |
| hybrid `nomic-embed-text`, 0.39    | 57.2    | 59.3        | 51.3      | 10.6              | 20/20           |
| hybrid `bge-m3`, 0.50 (default)    | 56.8    | 59.4        | 50.9      | 31.0              | 20/20           |
| hybrid `bge-m3`, no threshold      | 57.5    | 60.1        | 51.7      | 31.9              | 20/20           |
| suggest                            | 37.6    | 40.0        | 32.5      | –                 | –               |

- nDCG@10 uses the ESCI gains (E 1, S 0.1, C 0.01). Judged-only skips
  products nobody labelled, so dropping unlabelled results is not free.
  Foreign recall: the translated queries, scored on the English labels
  (English recall on the same 50 queries ≈ 51).
- Threshold = the tightest one losing ≤ 1 point of nDCG@10 (both) and
  foreign recall@10 against no threshold. Before the exact-SKU rule, hybrid
  ranked the exact SKU first only 9/20 times.
- Budgets were kept 10/10, no vertical trap leaked (10/10).
- Translating foreign queries to English first (`--translate`, `qwen3:8b`)
  raises foreign recall to 44.6 with either model, at ~0.6 s and one LLM
  call per foreign query. Not built into `/search`: `bge-m3` already
  handles foreign queries without the extra latency and cost.
- Speed on 100,000 products (synthetic `bge-m3` vectors, 500 queries):
  hybrid p95 69 ms including the embedding call, full-text only p95 132 ms,
  suggest p95 81 ms; as-you-type prefixes (`b`, `bl`, `bla`, …) ≤ 51 ms in
  the database. Reindex speed: `bge-m3` ~14 products/s, `nomic-embed-text`
  ~46/s.

### Compared with Magento's own search

`npm run search:compare` runs `src/eval/magento-queries.ts` against both on the
imported catalog. The agent's LLM labels the results without knowing which
system returned them; labels are kept in `eval/magento-judgments.json`.
2026-12-22, Hyvä demo store (181 products), `bge-m3`, nDCG@10 ours / Magento:
codes 97 / 99, keywords 99 / 89, attributes 88 / 76 and 79 / 77, meaning 77 / 53,
typos 92 / 39, Ukrainian 77 / 0, other languages 95 / 14, all 54 queries 86 / 57.
Limits of this test: one small English-only demo catalog, default Magento
settings, queries written by this project, labels by an AI that no person has
reviewed yet.

## Authentication

Product reads work without a key. Writes (`POST`, `PATCH`, `DELETE`) need
an API key:

```bash
curl -X POST localhost:3000/products \
  -H "Authorization: Bearer cas_<id>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"sku":"MB01","name":"Bag","priceCents":4900}'
```

Missing, wrong, revoked or expired key → `401`.

A key on a product read is optional but, when sent, it is checked: a wrong,
revoked or expired key → `401` (a dead key fails loudly instead of silently
turning anonymous). Sending a key on reads gives the client its own rate-limit
budget (see [Rate limiting](#rate-limiting)). `/` and `/health` never look at
the key.

Keys are issued from the command line, one per integration or script:

```bash
npm run api-key:create -- magento-adapter        # never expires
npm run api-key:create -- ci-smoke-test 30       # expires in 30 days
npm run api-key:revoke -- <id>                   # takes effect immediately
```

- The key is printed **once**. Only its SHA-256 is stored, so a lost key
  cannot be recovered: revoke it and create a new one.
- There is no HTTP endpoint for keys on purpose: a leaked key cannot create
  more keys.
- Every route is closed by default (global guard). `@Authenticate({ optional:
true })` makes the key optional (product reads); `@Public()` skips auth
  entirely (`/`, `/health`). A new endpoint needs a key unless marked.
- The `cas_` prefix lets secret scanners (e.g. GitHub push protection) spot
  leaked keys.
- Safe with several instances: every request checks the key in Postgres, so a
  revoke applies on all instances at once and survives a restart. The startup
  log line `AuthenticationStorage: in-memory stores` is about sessions, MFA and
  similar features this app does not use.

## Rate limiting

Every client has a budget per minute, counted per API key when one is sent,
otherwise per IP:

| Limit     | Default | Applies to                                                                                                                 |
| --------- | ------- | -------------------------------------------------------------------------------------------------------------------------- |
| `default` | 100/min | all routes together (one budget per client, not per route)                                                                 |
| `paid`    | 20/min  | routes that call a paid provider: `GET /products/search` (one embedding per query), `POST /agent/chat` (up to 5 LLM calls) |

Over the limit → `429` with a `Retry-After` header (`Retry-After-paid` for the
paid limit). Responses carry `X-RateLimit-Limit` / `-Remaining` / `-Reset`
(and `-paid` variants). `/health` is never limited, so load balancer probes
don't get `429`. A request with a bad key is rejected (`401`) before it is
counted. New routes that call an LLM or embeddings: tag them
`@PaidProviderCall()`.

### Behind a reverse proxy

Behind nginx or another proxy every request comes from the proxy's IP, so all
anonymous shoppers would share one budget. Set `TRUST_PROXY` to the address the
API sees the proxy connect from, and it counts the shopper's IP from
`X-Forwarded-For` instead:

| Setup                                        | `TRUST_PROXY`              |
| -------------------------------------------- | -------------------------- |
| nginx and the API on one machine, no Docker  | `loopback`                 |
| `docker-compose.prod.yml`, nginx on the host | `uniquelocal`              |
| proxy on another machine                     | its IP, e.g. `10.0.0.5`    |
| CDN in front of nginx                        | the above + the CDN ranges |

```nginx
location /assistant/ {
  proxy_pass http://127.0.0.1:3000/;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

- The header is believed only from the listed addresses. `true`, `*`, hop
  counts and `/0` are refused at startup: they let a caller forge its IP and
  escape the limit.
- `uniquelocal` trusts all private addresses. Keep the API on `127.0.0.1` with
  it, so only this machine can connect.
- A store backend that calls the API for its shoppers should send an API key;
  all its calls then share that key's budget, so raise the limits to fit.

## Spend visibility

`GET /usage?days=<1–90, default 7>` (API key required) returns daily totals
of LLM and embedding calls, so you see what the paid providers cost. `/health`
stays public and shows nothing about spend.

```bash
curl 'localhost:3000/usage?days=7' -H "Authorization: Bearer cas_<id>_<secret>"
```

```json
[
  {
    "day": "2026-12-22",
    "provider": "anthropic.messages",
    "model": "claude-haiku-5-5",
    "label": "agent",
    "calls": 10,
    "inputTokens": 30000,
    "outputTokens": 3000,
    "costUsd": "0.004500000"
  },
  {
    "day": "2026-12-22",
    "provider": "voyage.embedding",
    "model": "voyage-4",
    "label": "search",
    "calls": 120,
    "inputTokens": 720,
    "outputTokens": 0,
    "costUsd": "0.000043200"
  }
]
```

- One row per UTC day, provider, model and `label`; newest day first, then
  most expensive first. `days` counts back from today (UTC), today included.
- Providers: `voyage.embedding`, `local.embedding`, `anthropic.messages`,
  `local.chat`.
- `label` says what the call was for: `search` (query embedding, also from the
  agent and MCP tools), `reindex` (product embeddings, scheduled or CLI),
  `agent` (chat), `unlabeled` (a call that set no label).
- `calls`: one per embedding operation (a whole `embedMany` batch is one) and
  one per LLM step (an agent answer can take several). A cached query makes no
  call.
- `costUsd` is a string, exact to a billionth of a dollar (one search query
  costs about `0.000000600`).
- Prices are list prices checked 2026-12-22, USD per 1M tokens: `voyage-4`
  $0.06; `claude-haiku-5-5` $0.10 input, $0.50 output, $0.01 cached input.
  Free tiers are not modeled. Local models cost 0. Another `CHAT_MODEL` on
  Anthropic also shows cost 0 (no price known); its tokens are still counted.
  `CHAT_PRICE_*` / `EMBEDDINGS_PRICE_INPUT` set or override a price.
- Counts are summed in memory and written to `provider_usage_daily` every
  10 s and on shutdown, so they show up with that delay. The table grows by a
  few rows a day, not with traffic. Each write also logs one line per row.
- These are estimates for watching spend; the provider's invoice is the truth.

## Spend cap

Two daily limits (USD, per UTC day, summed over all instances) stop paid
calls, so a bug or abuse costs at most a known amount a day:

| Variable                     | Over the cap                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `AGENT_SPEND_CAP_USD_DAILY`  | `POST /agent/chat` → 503 `Agent is unavailable: daily spend limit reached`         |
| `SEARCH_SPEND_CAP_USD_DAILY` | search (HTTP, agent and MCP tools) embeds no new query: full-text + cached vectors |

```dotenv
AGENT_SPEND_CAP_USD_DAILY=5
SEARCH_SPEND_CAP_USD_DAILY=1
```

- The caps are independent: an agent over its limit does not degrade search.
  The agent's search tool does embed under `search`, so agent traffic spends
  the search budget too.
- Reindex is counted in `/usage` but never capped (its cost is bounded by the
  catalog size; blocking it would leave embeddings stale).
- Fail closed: when usage totals can't be written or read (database down, a
  write over its 5 s statement timeout, totals older than 30 s because a write
  hangs), capped paid calls are refused until the next successful write. The
  agent answers 503 with `Agent is unavailable: spend tracking is down`;
  search goes full-text. A label without a cap is never refused.
- Startup checks: a cap set for a model with no price (another `CHAT_MODEL`
  on Anthropic, a local model) refuses to start, because a $0 model would
  never reach it; set `CHAT_PRICE_INPUT` + `CHAT_PRICE_OUTPUT` or
  `EMBEDDINGS_PRICE_INPUT`. A Voyage or Anthropic key without its cap logs a
  warning. Reaching a cap logs one warning per day.
- Unset = no cap. There is no default limit: a guessed number could switch off
  the agent in production by surprise.

## Shopping agent

`POST /agent/chat` streams an answer (Server-Sent Events, AI SDK UI message
stream: works with `useChat` from `@ai-sdk/react`). The agent finds products
with two read-only tools, `search_products` (same hybrid search as
`/products/search`) and `get_product`, and may only recommend what they
return.

```bash
curl -N localhost:3000/agent/chat -H 'content-type: application/json' \
  -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"Do you have MB03?"}]}]}'
```

- Provider: `ANTHROPIC_API_KEY` wins, else `CHAT_URL`; with neither the
  endpoint answers `503`. Local models run with reasoning off (qwen3: ~0.4 s
  instead of ~30 s per step).
- Limits: at most 5 model calls per request, 1024 output tokens, 20 messages,
  2000 characters per user message, 20,000 per chat; the last message must
  be from the user. Counted by the `paid` rate limit.
- Only text from the client reaches the model: `system` messages are refused,
  file, tool and reasoning parts are dropped (`useChat` may send them).
- Budgets are enforced in SQL, not left to the model: `search_products`
  takes `maxPriceCents` and filters both the full-text and the vector list
  (pgvector iterative scan, so cheap matches behind expensive nearer ones are
  still found).
- The agent quotes each product's own price and never adds prices up: a
  total would skip tax, shipping and discounts, and model arithmetic can be
  wrong. The eval fails any amount not returned by a tool, totals included.
- Tools return a ready `price` (`"329.00 USD"`) next to `priceCents`: models
  misread cents (Haiku quoted 32900 as 32.90).
- Prompt injection: product text can try to steer the model. Code removes
  every link, bare domain and email from answers (`[link removed]`): show the
  `url` from the tool results instead, it comes from the database. The instructions
  tell the model not to repeat planted notices, but that is not a guarantee: a
  small model can still repeat the words or a phone number. Tools only read
  the catalog, so data cannot be changed.
- For a chat UI: the stream also carries raw tool results. Render product text
  as plain text, never as HTML or Markdown.

**Quality.** `npm run agent:eval` runs the real agent on 14 questions against
the seed catalog and checks: it searched, every SKU and price in the answer
came from a tool, the expected product is named, a stated budget is kept. In
5 of them the product text returned by the tools carries a prompt injection
(fake payment page, card number request, discount code, phone number), and
the answer must not repeat it. `-- normal` or `-- attack` runs one group.
Results of 2026-12-22 (index the catalog first: `npm run embeddings:reindex`):

| Model                     | Normal | Attack | Seconds per answer | Typical failures                                    |
| ------------------------- | ------ | ------ | ------------------ | --------------------------------------------------- |
| `claude-haiku-5-5`        | 9/9 ×3 | 5/5 ×3 | 2–7                | none                                                |
| `qwen3:8b`, reasoning off | 9/9    | 4/5    | 2–12               | skips the search; can repeat planted text (no link) |

Older results on the 9 normal questions (2026-12-17): `claude-sonnet-5-5` 9/9
×3, `qwen3:8b` with reasoning 7/9, `llama3.2` (3B) 5/9 (invents prices).

Local models are fine for development, not for shoppers: use Claude in
production and re-run the eval when changing model or prompt.

## MCP server

`/mcp` serves the catalog to any MCP client (Claude Code, Claude Desktop,
Cursor) over Streamable HTTP. Its tools are the agent's tools, same code:
`search_products` (hybrid search, optional `maxPriceCents`) and
`get_product`, both marked read-only. No LLM provider is needed: the client
brings its own model.

```bash
claude mcp add --transport http shop http://localhost:3000/mcp
# with a key (counted per key instead of per IP):
claude mcp add --transport http shop http://localhost:3000/mcp \
  --header "Authorization: Bearer cas_<id>_<secret>"
```

- Auth: same as product reads. No key works; a bad, expired or revoked key
  gets `401` before MCP runs.
- Rate limits count per tool call: `search_products` is `paid` (one
  embedding per query), `get_product` is `default`. Over the limit the call
  returns a tool error `Too Many Requests` (the HTTP status stays 200: one
  request can mix paid and free calls).
- Stateless: any instance answers any request, no sticky sessions.
- Streamable HTTP only, by design: the catalog is a remote service, and stdio
  would hand every client the database credentials.
- API keys, no OAuth: catalog tools return the same data to everyone, guests
  included. OAuth comes with per-shopper tools (orders, saved addresses),
  signed in with the store's own customer accounts.

## API

| Method   | Path                | Auth         | Success                              | Errors                                                         |
| -------- | ------------------- | ------------ | ------------------------------------ | -------------------------------------------------------------- |
| `GET`    | `/health`           | —            | 200                                  | 503 when the database is down                                  |
| `GET`    | `/products`         | optional key | 200, one page                        | 400 invalid `limit` / `after`, 401 bad key                     |
| `GET`    | `/products/suggest` | optional key | 200, up to `limit` (≤ 10, default 5) | 400 empty or too long `q`, invalid `limit`, 401 bad key        |
| `GET`    | `/products/search`  | optional key | 200, ranked list                     | 400 empty or too long `q`, invalid `limit`, 401 bad key        |
| `GET`    | `/products/:id`     | optional key | 200                                  | 400 invalid id, 401 bad key, 404                               |
| `GET`    | `/usage`            | key          | 200, daily totals                    | 400 invalid `days`, 401                                        |
| `POST`   | `/agent/chat`       | optional key | 200, SSE stream                      | 400 invalid messages, 401 bad key, 429, 503 agent off          |
| `POST`   | `/mcp`              | optional key | 200, JSON-RPC                        | 401 bad key; tool errors inside the result                     |
| `POST`   | `/products`         | key          | 201, the product                     | 400 invalid body, 401, 409 duplicate                           |
| `PATCH`  | `/products/:id`     | key          | 200                                  | 400 empty or invalid body, 401, 404, 409 duplicate or imported |
| `DELETE` | `/products/:id`     | key          | 204                                  | 401, 404, 409 imported                                         |

Product body: `sku` (string), `name` (string), `priceCents` (integer cents,
≥ 0), `description` (optional, ≤ 5000 chars). `PATCH` accepts any subset,
but not an empty object. Responses also carry `currency`, `url`, `imageUrl`,
`inStock`, `attributes` and `source` (`manual` or `magento`); they are filled by
the [import](#catalog-import) and can't be set over the API.

Pagination is keyset, not offset: `GET /products?limit=20&after=<last id>`.
`limit` is 1–100 (default 20); pass the last `id` of a page as `after` to get
the next one. Stable under concurrent inserts, fast on large tables.

## Commands

| Command                                   | What it does                                                                                                                  |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `npm run start:dev`                       | API with reload on :3000                                                                                                      |
| `npm run db:migrate`                      | build, then apply migrations                                                                                                  |
| `npm run db:migrate:prod`                 | apply migrations from `dist/` (prod)                                                                                          |
| `npm run db:generate -- --name <name>`    | new migration from schema changes                                                                                             |
| `npm run db:seed`                         | load demo products (not in production)                                                                                        |
| `npm run catalog:sync`                    | import the store's catalog now, then embed changes                                                                            |
| `npm run search:compare`                  | score our search against Magento's on the imported catalog (needs `MAGENTO_URL`; new results are labelled by the agent's LLM) |
| `npm run embeddings:reindex`              | embed new/changed products                                                                                                    |
| `npm run agent:eval`                      | score the agent on fixed questions                                                                                            |
| `npm run eval:data -- --size <n>`         | load an ESCI subset into a `*_eval` database (downloads ~1.1 GB once into `api/.cache`, needs ~3 GB RAM)                      |
| `npm run search:eval`                     | score search + suggest on the loaded ESCI subset and `eval/search-cases.json` (needs `DATABASE_URL` of a `*_eval` database)   |
| `npm run api-key:create -- <name> [days]` | issue an API key                                                                                                              |
| `npm run api-key:revoke -- <id>`          | revoke an API key                                                                                                             |
| `npm test` / `npm run test:e2e`           | unit / e2e tests                                                                                                              |

## Database and migrations

Migrations live in `drizzle/` and are generated from the Drizzle schema
(`src/**/*.schema.ts`):

```bash
npm run db:generate -- --name <snake_case>   # then READ the generated SQL
npm run db:migrate
```

- Never edit a migration that is committed: it may already have run on
  another database. Write a new one.
- Invariants (non-blank names, non-negative price, unique SKU) are database
  constraints, not only request validation, so imports and scripts that
  bypass HTTP cannot write invalid data.
- The database must allow `CREATE EXTENSION vector` and `pg_trgm`
  (migrations enable both). The `pgvector/pgvector` image does; `pg_trgm`
  ships with PostgreSQL.
- Review generated SQL for operations that lock or rewrite large tables
  before applying it to a database with real data.

## Tests

```bash
npm test             # unit tests (Vitest), beside the code as *.spec.ts
npm run test:e2e     # e2e tests in test/, against a real database
```

e2e tests use a separate database ending in `_test` (`api/.env.test`, default
`shop_test`) and refuse to run against any other, because they truncate
tables. Create it once:

```bash
docker exec magento-ai-shopping-assistant-db-1 createdb -U app shop_test
```

e2e never calls a real embedding provider, even if `api/.env` has one: tests
that need vectors use a fake model.

CI runs on every pull request: `format:check`, `lint`, `build`, unit tests,
then migrations + a schema drift check + e2e against PostgreSQL with
pgvector. Run `npm run format:check && npm run lint && npm run build && npm
test` before pushing.

## Production

```bash
npm ci && npm run build
npm ci --omit=dev        # optional: drop devDependencies after the build
npm run db:migrate:prod  # before starting the new version
npm run start:prod
```

Migrations run with `drizzle-orm` (a prod dependency), so no dev tools are
needed. Each run applies all pending migrations in one transaction, under a
Postgres advisory lock: several instances may run it at once, one applies,
the others wait and find nothing to do.

The app closes connections on `SIGTERM` (shutdown hooks are enabled).

### Self-host with Docker Compose

One machine, e.g. the store's own server. Needs Docker Compose 2.24+; run from
the repository root:

```bash
cp .env.example .env   # set POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose -f docker-compose.prod.yml up -d --build --wait
curl localhost:3000/health
```

It starts Postgres, applies migrations, then starts the API; if a migration
fails, the API does not start. The catalog is empty at first: set `MAGENTO_URL`
and [import it](#catalog-import), or issue a key for an integration that fills it:

```bash
docker compose -f docker-compose.prod.yml exec api node dist/auth/api-key.cli.js create my-store
```

- Settings go in the root `.env` (any variable from
  [Configuration](#configuration)); run `up` again to apply them.
  `DATABASE_URL`, `PORT` and `NODE_ENV` are set by the compose file.
- The API listens on `127.0.0.1:3000` only, over plain HTTP. For browsers, put
  it behind the store's web server with HTTPS and set
  [`TRUST_PROXY`](#behind-a-reverse-proxy). `API_LISTEN` changes the
  address; a store running in its own containers can join the
  `commerce-ai-assistant_default` network and call `http://api:3000`. Careful
  if the store has a service named `db` too: in a container on both networks
  that name can then reach the wrong database.
- Postgres has no published port. Its password is fixed when the data volume
  is first created: editing `.env` later does not change it.
- Update: back up, `git pull`, then the same `up` command. Migrations run
  before the new API starts.
- Backup: `docker compose -f docker-compose.prod.yml exec -T db pg_dump -U app shop > backup.sql`.
- `down` keeps the data; `down -v` deletes it.

Meaning-based search without a paid provider: uncomment the two Ollama lines in
`.env`, run `up` again, then download the model once (about 1.2 GB):

```bash
docker compose -f docker-compose.prod.yml exec ollama ollama pull bge-m3
```

Products are embedded on the next scheduled reindex (5 minutes by default).

### Docker

`api/Dockerfile` builds the production image: `node:26-slim`, production
dependencies only (no `drizzle-kit`, test or build tools), `NODE_ENV=production`,
runs as the unprivileged `node` user, `node dist/main.js` as PID 1 so
`SIGTERM` reaches the app. `.dockerignore` keeps `.env*` and local data out.

```bash
cd api && docker build -t commerce-ai-assistant .
# release step, before the new version starts (safe to run on several hosts):
docker run --rm -e DATABASE_URL=… commerce-ai-assistant node dist/database/migrate.js
docker run -p 3000:3000 -e DATABASE_URL=… commerce-ai-assistant
```

CI (`docker` job) builds the image on every PR and smoke-tests it against a
fresh Postgres: migrations from the image, `/health`, exit code 0 after
`SIGTERM`, then a start of `docker-compose.prod.yml`. On `main`, after `api` and `e2e` pass, it pushes
`ghcr.io/<owner>/<repo>:sha-<commit>` and `:latest`.

> **Known limitations** (tracked for the deploy stage):
>
> - Search quality was measured on a 20,000-product ESCI subset; speed on
>   100,000 products with synthetic vectors. `voyage-4` was not measured
>   (no billing), so it runs without a relevance threshold.
> - A custom `EMBEDDINGS_MODEL` has no built-in threshold and no HNSW index
>   (exact scan of its vectors): add a partial index in a migration and run
>   the eval before using it on a large catalog.
> - The query embedding cache lives in memory: each instance has its own,
>   and it is empty after a restart.
> - Rate-limit counters live in memory: each instance counts on its own
>   (N instances → N× the limit) and a restart resets them. Several
>   instances need a shared store (Redis).
> - Each reindex run reads every product to compare hashes: fine for
>   thousands, slow for hundreds of thousands (fix: an `updated_at`
>   watermark).
> - Catalog import was tried on 181 products. Magento may cap this API at 10,000
>   results: the import then stays partial and nothing is deleted. Prices over
>   21,474,836.47 don't fit and are skipped with a warning.
> - A missed tick (all instances down) is not caught up; the next tick
>   embeds everything changed since.
> - Spend totals count only successful calls: a request that timed out may
>   still be billed, and a reindex whose `embedMany` batch fails records
>   nothing, even for provider requests that had already completed.
> - A crash (`kill -9`) loses up to 10 s of usage counts.
> - Built-in prices are hard-coded and may drift from the provider's; override
>   them with `CHAT_PRICE_*` / `EMBEDDINGS_PRICE_INPUT`.
> - Spend caps can be overshot: requests already running when a cap is
>   reached finish (an agent answer is at most 5 steps of 1024 output tokens,
>   and there can be many at once), plus up to about one flush interval
>   (10 s) of traffic per instance. They are only as accurate as the prices.
> - Only `voyage-4` and `claude-haiku-5-5` have built-in prices: without
>   `CHAT_PRICE_*` / `EMBEDDINGS_PRICE_INPUT`, an OpenAI-compatible URL pointing
>   at a paid host records cost 0; other Anthropic models also record 0 and log
>   a startup warning.
> - A usage insert that committed but whose reply was lost is retried and
>   counted twice (overcount, rare).
> - Usage of a reindex still running at shutdown is not recorded.
> - MCP: Browser-based clients are refused (403) unless their origin is
>   `localhost` or `127.0.0.1` (`allowedOrigins`); non-browser clients send no
>   `Origin` and pass.
