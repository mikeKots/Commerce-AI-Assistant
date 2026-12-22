import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { MAX_INT4 } from '../products/products.schemas.js';
import type {
  CatalogSource,
  SourcePage,
  SourceProduct,
} from './catalog-source.js';
import { htmlToText } from './html-to-text.js';

const PAGE_SIZE = 100;
const TIMEOUT_MS = 60_000; // a cold Magento cache took 7 s for 100 products
const ATTEMPTS = 3;
// Between pages: the import must not compete with shoppers for PHP workers.
const PAUSE_MS = 500;
const MAX_DESCRIPTION = 5000; // same limit as POST /products

// Public storefront API: no token, and only what a guest shopper can see.
// A filter is required; "price from 0" matches every product.
const QUERY = `query ($page: Int!) {
  storeConfig { secure_base_link_url product_url_suffix }
  products(filter: { price: { from: "0" } }, pageSize: ${PAGE_SIZE}, currentPage: $page) {
    total_count
    page_info { total_pages }
    items {
      sku name url_key stock_status
      description { html }
      short_description { html }
      small_image { url }
      price_range { minimum_price { final_price { value currency } } }
      categories { name breadcrumbs { category_name } }
      ... on ConfigurableProduct {
        configurable_options { label values { label } }
        variants { product { sku } }
      }
    }
  }
}`;

const html = z.object({ html: z.string() }).nullish();
const itemSchema = z.object({
  sku: z.string().trim().min(1).max(255),
  name: z.string().trim().min(1),
  url_key: z.string().nullish(),
  stock_status: z.string().nullish(),
  description: html,
  short_description: html,
  small_image: z.object({ url: z.string().nullish() }).nullish(),
  price_range: z.object({
    minimum_price: z.object({
      final_price: z.object({
        value: z
          .number()
          .nonnegative()
          .max(MAX_INT4 / 100),
        currency: z.string().regex(/^[A-Z]{3}$/),
      }),
    }),
  }),
  categories: z
    .array(
      z.object({
        name: z.string().nullish(),
        breadcrumbs: z
          .array(z.object({ category_name: z.string().nullish() }))
          .nullish(),
      }),
    )
    .nullish(),
  configurable_options: z
    .array(
      z.object({
        label: z.string().nullish(),
        values: z.array(z.object({ label: z.string().nullish() })).nullish(),
      }),
    )
    .nullish(),
  variants: z
    .array(z.object({ product: z.object({ sku: z.string() }).nullish() }))
    .nullish(),
});
const responseSchema = z.object({
  data: z.object({
    storeConfig: z.object({
      secure_base_link_url: z.url({ protocol: /^https?$/ }),
      product_url_suffix: z.string().nullish(),
    }),
    products: z.object({
      total_count: z.number(),
      page_info: z.object({ total_pages: z.number() }),
      // Items are checked one by one: a broken product must not stop the rest.
      items: z.array(z.unknown()),
    }),
  }),
});
type Response = z.infer<typeof responseSchema>['data'];

// Postgres text can't hold a NUL character.
const clean = (s: string) => s.replaceAll('\0', '');

function toProduct(
  raw: unknown,
  store: Response['storeConfig'],
): SourceProduct | null {
  const parsed = itemSchema.safeParse(raw);
  if (!parsed.success) return null;
  const p = parsed.data;
  const name = clean(htmlToText(p.name)); // names carry entities: Cool&trade;
  if (!name) return null;
  const price = p.price_range.minimum_price.final_price;
  const text = [p.short_description, p.description]
    .map((d) => htmlToText(d?.html ?? ''))
    .filter(Boolean)
    .join('\n\n');
  const image = p.small_image?.url;
  return {
    sku: clean(p.sku),
    name,
    description: clean(text).slice(0, MAX_DESCRIPTION) || null,
    attributes: clean(facts(p)).slice(0, 1000) || null,
    priceCents: Math.round(price.value * 100),
    currency: price.currency,
    url: p.url_key
      ? new URL(
          encodeURIComponent(p.url_key) + (store.product_url_suffix ?? ''),
          store.secure_base_link_url,
        ).href
      : null,
    imageUrl: image && /^https?:\/\//i.test(image) ? clean(image) : null,
    inStock: p.stock_status !== 'OUT_OF_STOCK',
    variantSkus: (p.variants ?? []).flatMap((v) =>
      v.product ? [clean(v.product.sku).toLowerCase()] : [],
    ),
  };
}

// "Color: Black, Red. Category: Women, Jackets".
function facts(p: z.infer<typeof itemSchema>): string {
  const list = (label: string, values: (string | null | undefined)[]) => {
    const known = [...new Set(values.filter(Boolean))];
    return known.length ? [`${label}: ${known.join(', ')}`] : [];
  };
  return [
    ...(p.configurable_options ?? []).flatMap((o) =>
      list(
        o.label ?? 'Options',
        (o.values ?? []).map((v) => v.label),
      ),
    ),
    ...list(
      'Category',
      (p.categories ?? []).flatMap((c) => [
        ...(c.breadcrumbs ?? []).map((b) => b.category_name),
        c.name,
      ]),
    ),
  ].join('. ');
}

const skuOf = (raw: unknown): string => {
  const sku = (raw as { sku?: unknown } | null)?.sku;
  return typeof sku === 'string' ? sku : '(no sku)';
};

export class MagentoSource implements CatalogSource {
  readonly name = 'magento';
  private readonly endpoint: string;

  constructor(
    storeUrl: string,
    // Magento store view code; empty = the default view.
    private readonly storeView = '',
    private readonly pauseMs = PAUSE_MS,
  ) {
    this.endpoint = `${storeUrl.replace(/\/+$/, '')}/graphql`;
  }

  async *pages(): AsyncIterable<SourcePage> {
    for (let page = 1, last = 1; page <= last; page++) {
      if (page > 1) await sleep(this.pauseMs);
      const { storeConfig, products } = await this.fetchPage(page);
      last = products.page_info.total_pages;
      const result: SourcePage = {
        products: [],
        skipped: [],
        total: products.total_count,
      };
      for (const raw of products.items) {
        const product = toProduct(raw, storeConfig);
        if (product) result.products.push(product);
        else result.skipped.push(skuOf(raw));
      }
      yield result;
    }
  }

  private async fetchPage(page: number): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.request(page);
      } catch (err) {
        if (attempt >= ATTEMPTS) {
          throw new Error(
            `Magento page ${page} failed after ${ATTEMPTS} attempts: ${err instanceof Error ? err.message : String(err)}`,
            { cause: err },
          );
        }
        await sleep(this.pauseMs * 2 ** attempt);
      }
    }
  }

  private async request(page: number): Promise<Response> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.storeView && { store: this.storeView }),
      },
      body: JSON.stringify({ query: QUERY, variables: { page } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const parsed = responseSchema.safeParse(await res.json());
    // GraphQL errors come with 200 and no usable data.
    if (!parsed.success) {
      throw new Error(`unexpected response: ${z.prettifyError(parsed.error)}`);
    }
    return parsed.data.data;
  }
}
