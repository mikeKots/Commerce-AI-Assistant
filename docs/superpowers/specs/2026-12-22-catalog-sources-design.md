# Catalog sources: Magento and Shopify

Status: approved, then built smaller (2026-12-22). One store per installation, set
by `MAGENTO_URL`; no `stores` table, no `X-Store`, no Shopify. SKU stays the unique
key, prices stay `integer`. Sync rules and variant SKUs are as described here.
What exists: [api/README](../../../api/README.md#catalog-import).

## Why

The service works, but the catalog is empty until somebody fills it over the
API. A developer installing it for a client should give a store URL and get
search over that store's products.

First user: the developer. Browser setup for a non-technical owner comes later.

## Goals

- Connect a Magento or Shopify store by URL, with no token.
- Import its products, keep them in step, show the right currency.
- Results carry a link, an image and availability.
- Several stores in one installation, never mixed in one answer.

Not now: admin API, webhooks, storefront widget, admin page, customer-group
prices, categories and attributes as filters.

It would be a failure if: a broken import empties the catalog; a price appears
in the wrong currency; core modules import platform code.

## Approaches

| | For | Against |
| --- | --- | --- |
| **A. Public storefront API (chosen)** | URL only, no secrets, sees only what shoppers see | reads the whole catalog each time; Shopify throttles bots |
| B. Admin API | changed products only, webhooks | tokens to store; drafts visible; Shopify tokens last 24 h and the simple grant works only inside one organization |
| C. A module in the store pushes to us | instant | two extra modules, most work |

B can be added later behind the same interface if a catalog is too big for A.

## Data

New table `stores`: `code` (unique, used in requests), `platform`
(`manual` / `magento` / `shopify`), `url`, `view` (Magento store view),
`currency` (ISO 4217, read from the store), `last_synced_at`. Only `manual` may
have no currency.

`products` gets:

- `store_id` and `external_id`, unique together. This replaces the global
  unique `sku`: two stores may use the same one.
- `sku` becomes optional (Shopify allows none).
- `variant_skus` (lowercased array), `url`, `image_url`, `in_stock`.
- `price_cents` becomes `bigint`: 21 million VND (about $850) overflows today's
  type. It always means hundredths of the currency unit, also for yen.

The migration creates one `manual` store and moves existing products into it
with `external_id = sku`, so `POST /products` behaves as today, 409 included.
Changing or deleting an imported product over the API → 409: the next sync
would undo it.

## Interface

```ts
interface CatalogSource {
  describe(): Promise<{ currency: string }>;
  // One array per page; `total` when the platform reports it.
  pages(): AsyncIterable<{ products: SourceProduct[]; total?: number }>;
}
```

`SourceProduct` is plain data: external id, SKU, variant SKUs, name, description
as text (HTML removed), price, link, image, availability. Adapters live in
`src/catalog/<platform>/`. Core never imports them.

A product with variants is one row with the lowest price. An exact variant SKU
(`WSH12-28-Red`) finds its product. Partial variant SKUs do not match.

## Sync

One run per store at a time (existing Postgres locks):

1. Read a page, upsert it. Unchanged rows are not written.
2. After the last page, delete products that were not seen.
3. Existing scheduled reindex embeds only new or changed text.

Deletion is skipped, with a warning, when the read failed, returned nothing, saw
a different number of products than the store reports, or would remove more than
half of the store's products. `--force` overrides only the last rule.

Commands: `store:add` (checks the store, then imports), `store:sync`,
`store:list`. `CATALOG_SYNC_CRON` runs a sync hourly by default; empty = off. So
a price can be up to one hour old.

## Which store a request is for

Header `X-Store: <code>`, the same for HTTP, agent and MCP. With one store that
has products it is optional. With several, a missing or unknown code → 400. The
language model never chooses the store.

Search, suggest and list return only that store's products. Every product
carries `currency`; the agent's instructions change to use it.

## Checked on 2026-12-22

- Local Hyvä Magento: no token needed; 181 products, one page of 200 in 0.16 s
  (id and SKU only); currency, link, stock, variants and lowest price available;
  no "updated since" filter.
- Shopify's public test API `mock.shop`: every needed field is there. SKU and
  `onlineStoreUrl` can be null, so the link falls back to `/products/<handle>`.
- Shopify without a token allows a query cost of 1,000; 250 products with 100
  variants each cost 25,500. Pages must be small.

## To check first, in the plan

- Whether Magento returns more than 10,000 products through this API. If not,
  the count rule above prevents wrong deletions, but the import is partial.
- Whether a real Shopify store throttles a full import, and whether a
  password-protected development store answers without a token. Needs a free
  development store, created by the project owner.

## Tests

Adapters: recorded responses from Hyvä and `mock.shop`. Sync: e2e against a fake
source, covering each "do not delete" rule. Isolation: two stores with the same
SKU never see each other's products. Live run on Hyvä before the PR.

## Order

1. Core: tables, store selection, currency, interface, sync.
2. Magento adapter, checked on Hyvä.
3. Shopify adapter, checked on `mock.shop`, then on a development store.

One PR each. Docs change in the same PR.

## Left to the builder

Page sizes, retry and timeout values, HTML-to-text method, file names inside
`src/catalog/`.
