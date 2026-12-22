# Commerce AI Assistant

Platform-agnostic AI shopping assistant for e-commerce catalogs: a NestJS API
with hybrid product search (pgvector + full-text), and, on the roadmap, an
LLM agent and an MCP server. Commerce platforms plug in as catalog adapters;
Magento is the first, with Shopify and WooCommerce planned.

## What it does today

| Feature           | Status  | Notes                                                                |
| ----------------- | ------- | -------------------------------------------------------------------- |
| Products API      | ✅ done | CRUD, keyset pagination, DB-level constraints                        |
| Full-text search  | ✅ done | PostgreSQL `tsvector`: exact SKUs and words                          |
| Vector search     | ✅ done | pgvector + HNSW; Voyage AI or any OpenAI-compatible server (Ollama)  |
| Hybrid ranking    | ✅ done | Reciprocal Rank Fusion of both; falls back to full-text              |
| Search quality    | ✅ done | ESCI eval: nDCG, multilingual recall, calibrated relevance threshold |
| Suggest           | ✅ done | as-you-type by name/SKU prefix, typo-tolerant, no provider calls     |
| API-key auth      | ✅ done | writes need a key, reads work without one                            |
| Rate limiting     | ✅ done | per key or IP; stricter limit on search (paid embedding calls)       |
| Automatic reindex | ✅ done | every 5 min on one instance (Postgres locks); CLI for manual runs    |
| Spend visibility  | ✅ done | daily calls, tokens and cost of LLM/embedding calls; `GET /usage`    |
| Spend cap         | ✅ done | daily USD limits for agent and search; fail closed, search degrades  |
| LLM agent         | 🧪 beta | SSE chat, read-only catalog tools; Claude or OpenAI-compatible; eval |
| MCP server        | ✅ done | `/mcp` (Streamable HTTP): the agent's tools for any MCP client       |
| Deploy            | ✅ done | self-host with one compose file; image in GHCR, smoke-tested in CI   |
| Magento adapter   | 🔜      | first catalog source                                                 |

Why hybrid: vector search understands intent (`something warm for winter` →
coats, sweaters) but misses exact codes; full-text finds `MB03` exactly but
not meaning. Ranking both and merging them gets both right.

## Try it in 5 minutes

Needs Node.js 26 and Docker.

```bash
docker compose up -d db
cd api
npm ci && cp .env.example .env
npm run db:migrate && npm run db:seed
npm run start:dev
```

```bash
curl 'localhost:3000/products/search?q=MB03'
```

That is full-text only. For meaning-based search, stop the server (Ctrl+C)
and add a free local model:

```bash
ollama pull bge-m3
echo 'EMBEDDINGS_URL=http://localhost:11434/v1' >> .env
npm run embeddings:reindex
npm run start:dev

curl 'localhost:3000/products/search?q=something%20warm%20for%20winter'
```

To create products, issue an API key: `npm run api-key:create -- my-script`.

## Self-host

Runs beside the store or on any machine with Docker (no Node.js needed):

```bash
cp .env.example .env   # set POSTGRES_PASSWORD
docker compose -f docker-compose.prod.yml up -d --build --wait
```

Database, migrations and API start in order. Details, updates and backups:
[Self-host with Docker Compose](api/README.md#self-host-with-docker-compose).

Full setup, configuration, API reference and operations:
[`api/README.md`](api/README.md).

## Architecture

```
            HTTP          LLM agent           MCP
                 \              |              /
                  ProductsService.search()            ← one entry point
                   /                      \
        full-text (tsvector)        vector (pgvector HNSW)
                   \                      /
                    RRF merge in one SQL query
                              |
                   PostgreSQL 17 + pgvector
                              ^
               catalog adapters (Magento first)       ← import, later
```

- **Core stays platform-agnostic.** Products, search, embeddings, agent and
  MCP never import platform code; each platform is an import adapter.
- **One service, three front doors.** HTTP, the agent and MCP call the same
  services, which return data or `null`, never HTTP errors.
- **Pluggable embeddings.** No provider → full-text only; provider down →
  full-text for that query. Search never breaks because an AI service did.

## Repository

- `api/` — the NestJS application ([README](api/README.md))
- `docker-compose.yml` — PostgreSQL 17 + pgvector for development
- `docker-compose.prod.yml` — self-host: database, migrations, API
- `.github/workflows/ci.yml` — CI: format, lint, build, unit, migrations +
  drift check, e2e
- `.claude/` — Claude Code tooling for contributors (below)

## Contributing with Claude Code

The repo ships Claude Code tooling in `.claude/`: hooks (`.claude/hooks/*.sh`)
and subagents (`.claude/agents/`). It is for contributors only; running the
API does not need it.

Requirements:

- `bash` and `jq` on `PATH`. Hooks need both to work; without `bash` no
  hook runs at all.
- Windows: run Claude Code from Git Bash or WSL; `.sh` hooks do not run in
  plain PowerShell/cmd.
- Hooks run only after you accept the workspace trust dialog for this folder.
  Non-interactive `claude -p` sessions do not count as accepting it, so the
  `test-writer` agent's spec-only guard is not active there.

## License

[MIT](LICENSE)
