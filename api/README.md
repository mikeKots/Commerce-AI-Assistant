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

| Variable           | Required | Default            | Notes                                             |
| ------------------ | -------- | ------------------ | ------------------------------------------------- |
| `DATABASE_URL`     | yes      | —                  | `postgres://user:pass@host:5432/db`               |
| `PORT`             | no       | `3000`             |                                                   |
| `NODE_ENV`         | no       | `development`      | `development` \| `test` \| `production`           |
| `VOYAGE_API_KEY`   | no       | —                  | Voyage AI key → model `voyage-4` (1024 dims)      |
| `EMBEDDINGS_URL`   | no       | —                  | Any OpenAI-compatible `/v1` endpoint, e.g. Ollama |
| `EMBEDDINGS_MODEL` | no       | `nomic-embed-text` | Model name for `EMBEDDINGS_URL`                   |

Embedding provider: `VOYAGE_API_KEY` wins if both are set; with neither, the
app still runs and search is full-text only. Empty values count as unset.
Keep real keys in `api/.env` only, never in `.env.example` or `.env.test`.

## Search

`GET /products/search?q=<text>&limit=<1–50, default 10>`

Two rankings, merged with Reciprocal Rank Fusion (k = 60):

- **Full-text** (PostgreSQL `tsvector`): exact codes and words. SKU weighs
  most, then name, then description. `MB03` finds `MB03`.
- **Vector** (pgvector, cosine): meaning. `something warm for winter` finds
  coats and sweaters with no shared words.

A product found by both lists ranks above one found by a single list.

| `/health` → `search` | When                     | Behaviour                                      |
| -------------------- | ------------------------ | ---------------------------------------------- |
| `hybrid`             | a provider is configured | full-text + vector                             |
| `full-text-only`     | no provider              | full-text only, a warning is logged at startup |

If the provider fails on a query (down, rate-limited), that query falls back
to full-text and logs a warning; it does not return an error.

### Set up vector search

Local and free, with Ollama:

```bash
ollama pull nomic-embed-text
# api/.env
EMBEDDINGS_URL=http://localhost:11434/v1
```

Or Voyage AI: set `VOYAGE_API_KEY` in `api/.env`.

Then build the embeddings and restart the app:

```bash
npm run embeddings:reindex   # embeds new/changed products only
```

- Reindex is incremental: a product is re-embedded only when its name or
  description changed. **It does not run automatically yet**: run it after
  importing or editing products, or new products are found by full-text only.
- Vectors are stored per model (`product_embeddings.model`). Switching
  provider needs a reindex; old vectors stay and are ignored.
- `voyage-4` and `nomic-embed-text` have HNSW indexes. Another model works,
  but scans all its vectors (fine for small catalogs); add a partial index
  in a migration for large ones.

## Authentication

Reads are public. Writes (`POST`, `PATCH`, `DELETE`) need an API key:

```bash
curl -X POST localhost:3000/products \
  -H "Authorization: Bearer cas_<id>_<secret>" \
  -H "Content-Type: application/json" \
  -d '{"sku":"MB01","name":"Bag","priceCents":4900}'
```

Missing, wrong, revoked or expired key → `401`.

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
- Every route is closed by default (global guard); only routes marked
  `@Public()` are open. A new endpoint needs a key unless made public.
- The `cas_` prefix lets secret scanners (e.g. GitHub push protection) spot
  leaked keys.

## API

| Method   | Path               | Auth | Success          | Errors                                     |
| -------- | ------------------ | ---- | ---------------- | ------------------------------------------ |
| `GET`    | `/health`          | —    | 200              | 503 when the database is down              |
| `GET`    | `/products`        | —    | 200, one page    | 400 invalid `limit` / `after`              |
| `GET`    | `/products/search` | —    | 200, ranked list | 400 empty or too long `q`, invalid `limit` |
| `GET`    | `/products/:id`    | —    | 200              | 404                                        |
| `POST`   | `/products`        | key  | 201, the product | 400 invalid body, 401, 409 duplicate       |
| `PATCH`  | `/products/:id`    | key  | 200              | 400 empty or invalid body, 401, 404, 409   |
| `DELETE` | `/products/:id`    | key  | 204              | 401, 404                                   |

Product body: `sku` (string), `name` (string), `priceCents` (integer cents,
≥ 0), `description` (optional, ≤ 5000 chars). `PATCH` accepts any subset,
but not an empty object.

Pagination is keyset, not offset: `GET /products?limit=20&after=<last id>`.
`limit` is 1–100 (default 20); pass the last `id` of a page as `after` to get
the next one. Stable under concurrent inserts, fast on large tables.

## Commands

| Command                                   | What it does                           |
| ----------------------------------------- | -------------------------------------- |
| `npm run start:dev`                       | API with reload on :3000               |
| `npm run db:migrate`                      | apply migrations                       |
| `npm run db:generate -- --name <name>`    | new migration from schema changes      |
| `npm run db:seed`                         | load demo products (not in production) |
| `npm run embeddings:reindex`              | embed new/changed products             |
| `npm run api-key:create -- <name> [days]` | issue an API key                       |
| `npm run api-key:revoke -- <id>`          | revoke an API key                      |
| `npm test` / `npm run test:e2e`           | unit / e2e tests                       |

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
- The database must allow `CREATE EXTENSION vector` (the first migrations
  enable pgvector). The `pgvector/pgvector` image does.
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
npm run db:migrate   # before starting the new version
npm run start:prod
```

The app closes connections on `SIGTERM` (shutdown hooks are enabled).

> **Known limitations** (tracked for the deploy stage):
>
> - `db:migrate` needs the `drizzle-kit` dev dependency, so installs with
>   `--omit=dev` cannot run migrations yet.
> - No rate limiting yet: with a paid embedding provider, every search costs
>   one embedding request.
> - Embeddings are refreshed only by `npm run embeddings:reindex`.
