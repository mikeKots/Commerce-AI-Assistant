# Commerce AI Assistant

Smart product search and an AI shopping assistant for a Magento store, on your
own server. Give it the store's address: it copies the catalog and answers
questions like _"something warm for winter"_, _"bakpack"_ or _"рюкзак для
ноутбука"_, even when the products are described in English.

- **No changes in the store.** It reads the public storefront API: no module,
  no token.
- **Works without AI too.** With no AI provider, search still works by words
  and product codes.
- **Three ways to use it:** HTTP API, chat, and MCP (for Claude and other AI
  clients).

It is a backend service: it has no chat window or admin page. You connect it to
your storefront through the API.

## Does it search better than Magento?

Both searched the same 181-product Hyvä demo store with 54 queries. The score
is nDCG@10: 100 means the best possible order of results.

| Queries                                 | This project | Magento |
| --------------------------------------- | ------------ | ------- |
| Product codes (`WSH12`, `WSH12-28-Red`) | 97           | **99**  |
| Simple words (`yoga pants`)             | **99**       | 89      |
| Colour, material (`red shorts`)         | **88**       | 76      |
| Colour, second set written after a fix  | **79**       | 77      |
| Meaning (`stay dry while hiking`)       | **77**       | 53      |
| Typos (`bakpack`)                       | **92**       | 39      |
| Ukrainian                               | **77**       | 0       |
| German, Spanish, French                 | **95**       | 14      |
| **All 54**                              | **86**       | **57**  |

Magento found nothing at all for 12 of 54 queries, this project for none.

Read it with care: it is one small English-only demo catalog, Magento had its
default settings, and the relevance labels come from an AI judge that did not
know which system found a product. In a check of 45 random labels, 3–4 were
debatable; no person has reviewed them yet. The first run **lost** on colours
(59 against 80) because colours were not imported. The queries, the
[labels](api/eval/magento-judgments.json) and the script are in the repo:
`npm run search:compare`.

A second, public benchmark uses labels made by people:
[Amazon ESCI](https://github.com/amazon-research/esci-code), 500 real shopping
queries over 20,000 products. Search by words and meaning together scores
**56.8** nDCG@10, by words alone 49.4. With 50 queries
translated into Ukrainian, German, Chinese and Hindi, recall@10 is 31.0, by
words alone 11.5.
[Full table and method](api/README.md#search-quality).

## What it can do

| Feature          | In short                                                                |
| ---------------- | ----------------------------------------------------------------------- |
| Magento import   | whole catalog by URL, hourly; a failed import never empties the catalog |
| Search           | by words, product code and meaning, merged into one list                |
| Suggestions      | as you type, with typos, free                                           |
| Chat             | recommends only products it found; prices come from the database        |
| MCP server       | the same tools for Claude Code, Claude Desktop, Cursor                  |
| Spending control | cost per day, daily limits in dollars                                   |
| Protection       | API keys for writes, rate limits, link filter against prompt injection  |
| Self-hosting     | one Docker Compose file                                                 |

## How it works

```
 Magento store ──(every hour)──▶ catalog copy ──(only changed texts)──▶ embeddings
                                       │                                    │
                                       └────────── PostgreSQL ──────────────┘
                                                       │
                          search = words + meaning, merged in one SQL query
                                     ┌─────────────────┼─────────────────┐
                                 HTTP API          chat (LLM)        MCP server
```

1. **Import.** Every hour the service reads the store's products page by page,
   writes what changed and removes what is gone.
2. **Embeddings.** Each product text becomes a list of numbers that describes
   its meaning. Only new and changed texts are processed.
3. **Search.** One query looks for matching words and for close meaning, then
   merges both lists. Products found both ways go first; an exact product code
   is always first.
4. **Chat.** The language model never touches the database. It can call two
   read-only tools, "search products" and "get product", and writes an answer
   from what they return.

Shoppers' searches never touch the store: they read the copy. A price can
therefore be up to one hour old; the store's checkout has the final one.

## Install

You need a machine with Docker (Compose 2.24+). It can be the store's own
server: with the demo catalog the API and database used about 140 MB of memory,
plus the local model if you choose one.

**1. Get the code and create the settings file**

```bash
git clone https://github.com/mikeKots/Commerce-AI-Assistant.git
cd Commerce-AI-Assistant
cp .env.example .env
```

**2. Fill in `.env`**

```bash
POSTGRES_PASSWORD=<result of: openssl rand -hex 24>
MAGENTO_URL=https://your-store.com

# Search by meaning: free model on this machine...
COMPOSE_PROFILES=ollama
EMBEDDINGS_URL=http://ollama:11434/v1
# ...or Voyage AI instead (paid): VOYAGE_API_KEY=...

# Chat (paid, optional): key from console.anthropic.com
ANTHROPIC_API_KEY=
AGENT_SPEND_CAP_USD_DAILY=1
```

Everything except the password is optional. Keep the keys in this file only;
GitHub secrets are not needed.

**3. Start it and import the catalog**

```bash
docker compose -f docker-compose.prod.yml up -d --build --wait
docker compose -f docker-compose.prod.yml exec ollama ollama pull bge-m3   # once, 1.2 GB; skip with Voyage
docker compose -f docker-compose.prod.yml exec api node dist/catalog/sync.cli.js
```

The last command prints how many products were read. After that the import runs
by itself every hour.

**4. Try it**

```bash
curl 'localhost:3000/products/search?q=something%20warm'
```

The API listens on this machine only. To open it to browsers, put it behind the
store's web server with HTTPS:
[nginx example](api/README.md#behind-a-reverse-proxy). Updates and backups:
[self-host guide](api/README.md#self-host-with-docker-compose).

## Use it

**Search and suggestions**

```bash
curl 'localhost:3000/products/search?q=red%20shorts&limit=5'
curl 'localhost:3000/products/suggest?q=backp'
```

Each product has `name`, `sku`, `priceCents`, `currency`, `url`, `imageUrl`,
`inStock` and `attributes`.

**Chat**: answers arrive piece by piece (SSE); works with `useChat` from the
Vercel AI SDK.

```bash
curl -N localhost:3000/agent/chat -H 'content-type: application/json' \
  -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"Black jacket for women under 80 dollars?"}]}]}'
```

**From Claude Code**

```bash
claude mcp add --transport http shop http://localhost:3000/mcp
```

All endpoints, settings and limits: [API reference](api/README.md).

## What it costs

The code is free (MIT). You pay for the server and, if you turn them on, for AI
providers.

| What                      | Free option                                | Paid option                            |
| ------------------------- | ------------------------------------------ | -------------------------------------- |
| Search by words and codes | always free                                | –                                      |
| Search by meaning         | Ollama on your server                      | Voyage AI, $0.06 per 1M tokens         |
| Chat                      | Ollama; weaker answers, needs a strong GPU | Claude Haiku, about $0.0007 per answer |

What that means per month:

| Store                     | Chat with Claude Haiku | Search with Voyage |
| ------------------------- | ---------------------- | ------------------ |
| 100 chat answers a day    | about $2               | under $1           |
| 1,000 chat answers a day  | about $20              | under $1           |
| 10,000 chat answers a day | about $200             | under $1           |

- **Chat** was measured on the demo store: 3 answers cost $0.0019 in total.
  Long conversations cost more, because the history is sent again every time.
- **Search** uses about 6 tokens per query, so a million searches is roughly
  $0.40. Repeated queries are cached and free.
- **Import** needs about 100 tokens per product: 10,000 products once is
  roughly $0.06. Price and stock changes cost nothing.
- Prices are list prices of 2026-12-22, without taxes. Voyage figures are
  calculated, not billed.

Set `AGENT_SPEND_CAP_USD_DAILY` and `SEARCH_SPEND_CAP_USD_DAILY`: over the
limit chat stops until the next day (UTC) and search continues by words.
`GET /usage` shows what was spent.

## What it does not do

- No chat window, admin page, cart or orders.
- One store view per installation. For a second store or language, run a second
  copy.
- Guest prices only: no customer-group prices, and availability is per product,
  not per size.
- Filters: only the maximum price, and only in chat and MCP.
- Single Ukrainian words can fail: `куртка` finds the wrong products, while
  `теплий одяг на зиму` works.
- Tried on a 181-product store. Search speed was measured on 100,000 products,
  the Magento import was not.
- Shopify and WooCommerce are not supported.

## For developers

```bash
docker compose up -d db
cd api && npm ci && cp .env.example .env
npm run db:migrate && npm run db:seed   # 59 demo products
npm run start:dev
```

Needs Node.js 26. TypeScript, NestJS 12, PostgreSQL 17 + pgvector, Drizzle, zod,
Vercel AI SDK, Vitest.

- [API reference](api/README.md): settings, endpoints, commands, operations
- `.claude/`: hooks and agents for contributors who use Claude Code. Hooks need
  `bash` and `jq`; on Windows use Git Bash or WSL.

## License

[MIT](LICENSE)
