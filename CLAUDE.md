# Magento AI Shopping Assistant

Platform-agnostic AI shopping assistant: NestJS API over a product catalog with
hybrid search (pgvector + full-text), an LLM agent and an MCP server.
Magento is the first catalog source; others (Shopify, WooCommerce) plug in as
adapters later — keep core modules (products, search, agent) free of
platform-specific code.

## Layout

  - `api/` — NestJS app (all code lives here; see `api/CLAUDE.md`)
  - `docker-compose.yml` — Postgres 17 + pgvector (`db` service, user/db `app`/`shop`)
  - `.github/workflows/ci.yml` — CI: format:check → lint → build → test

## Database

  - Start: `docker compose up -d db`
  - psql (no local client installed):
    `docker exec -it magento-ai-shopping-assistant-db-1 psql -U app -d shop`
  - GUI: `cd api && npx drizzle-kit studio`

## Workflow

  - `main` is protected: branch → PR → CI must pass. Never commit or push to `main`.
  - Branch names: `feat/…`, `test/…`, `chore/…`, `ci/…`.
  - Before saying work is done, run in `api/` the same steps as CI:
    `npm run format:check && npm run lint && npm run build && npm test`.
  - The human commits and pushes; you propose commit messages
    (Conventional Commits, body explains why).
