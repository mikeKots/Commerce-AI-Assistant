# Commerce AI Assistant — API

NestJS API over a product catalog in PostgreSQL (pgvector image). Products
CRUD is in place; hybrid search, the LLM agent and the MCP server are on the
roadmap. See the [root README](../README.md) for the project overview.

## Requirements

- Node.js 26 (see `../.nvmrc`)
- Docker (for PostgreSQL 17 + pgvector)

## Quick start

All commands run from `api/` unless noted.

```bash
# 1. Start the database (from the repo root)
docker compose up -d db

# 2. Install and configure
npm ci
cp .env.example .env

# 3. Apply migrations, then run
npm run db:migrate
npm run start:dev          # http://localhost:3000
```

Check it is up: `curl localhost:3000/health` → `{"status":"ok","db":"up"}`.

## Configuration

Environment variables are validated at startup (`src/config/env.schema.ts`);
the app refuses to start if one is invalid.

| Variable       | Required | Default       | Notes                                   |
| -------------- | -------- | ------------- | --------------------------------------- |
| `DATABASE_URL` | yes      | —             | `postgres://user:pass@host:5432/db`     |
| `PORT`         | no       | `3000`        |                                         |
| `NODE_ENV`     | no       | `development` | `development` \| `test` \| `production` |

## API

| Method   | Path            | Success          | Errors                                        |
| -------- | --------------- | ---------------- | --------------------------------------------- |
| `GET`    | `/health`       | 200              | 503 when the database is down                 |
| `GET`    | `/products`     | 200, one page    | 400 invalid `limit` / `after`                 |
| `POST`   | `/products`     | 201, the product | 400 invalid body, 409 duplicate               |
| `GET`    | `/products/:id` | 200              | 404                                           |
| `PATCH`  | `/products/:id` | 200              | 400 empty or invalid body, 404, 409 duplicate |
| `DELETE` | `/products/:id` | 204              | 404                                           |

Product body: `sku` (string), `name` (string), `priceCents` (integer cents,
≥ 0), `description` (optional, ≤ 5000 chars). `PATCH` accepts any subset,
but not an empty object.

Pagination is keyset, not offset: `GET /products?limit=20&after=<last id>`.
`limit` is 1–100 (default 20); pass the last `id` of a page as `after` to get
the next one. Stable under concurrent inserts, fast on large tables.

## Database and migrations

Migrations live in `drizzle/` and are generated from the Drizzle schema
(`src/**/*.schema.ts`):

```bash
npm run db:generate -- --name <snake_case>   # then READ the generated SQL
npm run db:migrate
npx drizzle-kit check                        # schema vs migrations drift
```

- Never edit a migration that is committed: it may already have run on
  another database. Write a new one.
- Invariants (non-blank name, non-negative price, unique SKU) are enforced by
  database constraints, not only by request validation, so imports and
  scripts that bypass HTTP cannot write invalid data.
- Review generated SQL for operations that lock or rewrite large tables
  before applying it to a database with real data.

## Tests

```bash
npm test             # unit tests (Vitest), beside the code as *.spec.ts
npm run test:e2e     # e2e tests in test/
```

CI runs `npm run format:check && npm run lint && npm run build && npm test`
on every pull request; run the same before pushing.

## Production

```bash
npm ci && npm run build
npm run db:migrate   # before starting the new version
npm run start:prod
```

The app closes connections on `SIGTERM` (shutdown hooks are enabled).

> **Known limitation:** `db:migrate` currently needs an `api/.env` file
> (`drizzle.config.ts` calls `process.loadEnvFile()`, which throws when the
> file is missing) and the `drizzle-kit` dev dependency. Environments that
> only set variables, or install with `--omit=dev`, cannot run migrations
> yet. Tracked for the deploy stage.
