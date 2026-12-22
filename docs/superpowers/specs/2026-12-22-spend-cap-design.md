# Spend cap — design (short)

## Why

`/agent/chat` and `/products/search` call paid providers for anyone who can reach
the API. Before a public deploy, a daily limit must stop paid calls, so a bug or
abuse costs at most a known amount per day. Builds on spend visibility
(`provider_usage_daily`, `UsageMeter`).

## Goals / non-goals

- Goal: two daily caps (UTC day, all instances): agent and search, in USD.
- Goal: over cap → agent answers 503 "unavailable"; search keeps working on full-text
  and already cached query vectors (no paid embed).
- Goal (user): flush insert gets a statement timeout; when the meter cannot write,
  paid calls are blocked (fail closed), free paths keep working.
- Goal (user): prices overridable via env.
- Non-goal: per-key / per-IP budgets (rate limiting covers that), monthly caps,
  capping reindex (counted, never blocked: cost bounded by catalog size, blocking
  would leave embeddings stale).
- Anti-goal: a DB query per request; an outage of search because of a cap.

## Approaches

- A. One shared cap — simplest, but agent abuse would drop search to full-text until
  midnight UTC. Rejected.
- **B (chosen by user). Two caps, `AGENT_SPEND_CAP_USD_DAILY` and
  `SEARCH_SPEND_CAP_USD_DAILY`:** abuse of one does not degrade the other.

## Design

- Env (zod, optional positive numbers, USD): `AGENT_SPEND_CAP_USD_DAILY`,
  `SEARCH_SPEND_CAP_USD_DAILY`. Unset = no cap; startup warning when a paid
  provider (Voyage key or Anthropic key) is configured and its cap is unset.
- Env prices (USD per 1M tokens, optional, override the built-in ones):
  `CHAT_PRICE_INPUT`, `CHAT_PRICE_OUTPUT`, `CHAT_PRICE_CACHED_INPUT`,
  `EMBEDDINGS_PRICE_INPUT`. Startup fails when a cap is set for a model that has no
  price (built-in or env): a cap over a $0 model would never trigger (fail closed).
  Local URL providers count as free unless priced via env.
- Today's spend per label: after every successful flush the meter reads
  `sum(cost_nano_usd) group by label` for the current UTC day and keeps it in memory.
  Spent = that total + this instance's unflushed buffer for the label. Day change resets.
- Meter health: unhealthy after a failed write or failed read, healthy again after the
  next success. Unhealthy → caps treat spend as unknown → paid calls blocked.
- Flush runs in a transaction with `SET LOCAL statement_timeout = '5s'`.
- `SpendGuard` (in `src/usage/`): `allows(label: 'agent' | 'search'): boolean` =
  meter healthy && (no cap || spent < cap). Synchronous, no I/O.
- Agent: `AgentController.chat` checks before `streamText`; refused → 503
  `Agent is unavailable: daily spend limit reached` (or `... spend tracking is down`).
- Search: `ProductsService.search` checks only before a paid embed (cache hit stays
  allowed); refused → full-text fallback, same as a provider error.
- One `warn` log per UTC day and label when its cap is first reached.

## Limitations (to api/README)

- Up to ~10 s × instances of overshoot (flush interval); one agent request in flight
  may finish past the cap (bounded by maxSteps 5 × maxOutputTokens 1024).
- Caps are as accurate as prices: list prices, no free tiers, no taxes.

## Left to the builder

Exact log text, where env price overrides are applied (selectors), test split (unit for
guard/health/day reset, e2e for 503 and full-text fallback on `shop_test`).
