# Commerce AI Assistant

Platform-agnostic AI shopping assistant: NestJS API over a product catalog with
hybrid search (pgvector + full-text), an LLM agent and an MCP server.
Magento is the first catalog source; others (Shopify, WooCommerce) plug in as
adapters later (`src/catalog/`) — keep core modules (products, search, agent)
free of platform-specific code.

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
  - Every feature/behaviour change updates the docs in the same PR:
    root `README.md` (feature status table, quick start) and `api/README.md`
    (config, commands, API table, known limitations). Docs that lag the code
    mislead whoever installs it.
  - Before saying work is done, run in `api/` the same steps as CI:
    `npm run format:check && npm run lint && npm run build && npm test`.
  - The human commits and pushes; you propose commit messages
    (Conventional Commits, body explains why).
