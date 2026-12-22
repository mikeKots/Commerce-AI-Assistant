import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AiService } from '@nestjs/ai';
import { z } from 'zod';
import type { Label } from './esci-sample.js';
import { QUERIES } from './magento-queries.js';
import { ndcgAt10 } from './search-metrics.js';

// Our search against Magento's own (its GraphQL `search`, same engine as the
// storefront) on the same catalog. Import it first: npm run catalog:sync.
//   MAGENTO_URL=https://store.test npm run search:compare
// The judge (the agent's LLM) sees each query with both systems' results mixed
// and unmarked. Labels are kept in magento-judgments.json: a rerun is free and
// anyone can check them.
process.env.REINDEX_CRON = '';
process.env.CATALOG_SYNC_CRON = '';
const { AppModule } = await import('../app.module.js');
const { ProductsService } = await import('../products/products.service.js');

const FILE = join(import.meta.dirname, '../../eval/magento-judgments.json');
type Judgments = Record<string, Record<string, Label>>;
const judged: Judgments = existsSync(FILE)
  ? (JSON.parse(readFileSync(FILE, 'utf8')) as Judgments)
  : {};

const store = process.env.MAGENTO_URL?.replace(/\/+$/, '');
if (!store) throw new Error('compare: MAGENTO_URL is not set');

const responseSchema = z.object({
  data: z.object({
    products: z.object({
      items: z.array(
        z.object({
          sku: z.string(),
          name: z.string(),
          description: z.object({ html: z.string() }),
          variants: z
            .array(z.object({ product: z.object({ sku: z.string() }) }))
            .optional(),
        }),
      ),
    }),
  }),
});

// A JSON string or array is also a valid GraphQL literal.
async function magento(args: string) {
  const res = await fetch(`${store}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `{ products(${args}) { items {
        sku name description { html }
        ... on ConfigurableProduct { variants { product { sku } } } } } }`,
    }),
    signal: AbortSignal.timeout(60_000),
  });
  return responseSchema.parse(await res.json()).data.products.items;
}

const labelSchema = z.object({
  labels: z.array(
    z.object({ sku: z.string(), label: z.enum(['E', 'S', 'I']) }),
  ),
});

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const products = app.get(ProductsService);
  const ai = app.get(AiService);

  const evaluate = async ([group, q]: [string, string]) => {
    const ours = (await products.search(q, 10)).map((p) => p.sku);
    const theirs = (
      await magento(`search: ${JSON.stringify(q)}, pageSize: 10`)
    ).map((p) => p.sku);

    const labels = (judged[q] ??= {});
    const missing = [...new Set([...ours, ...theirs])].filter(
      (sku) => !(sku in labels),
    );
    if (missing.length) {
      const items = await magento(
        `filter: { sku: { in: ${JSON.stringify(missing)} } }, pageSize: 20`,
      );
      // Order by hash: says nothing about who found it or at which rank.
      const order = (sku: string) =>
        createHash('sha256')
          .update(q + sku)
          .digest('hex');
      items.sort((a, b) => (order(a.sku) < order(b.sku) ? -1 : 1));
      const { object } = await ai.generateObject({
        label: 'eval',
        schema: labelSchema,
        instructions: `You judge search results of a sports clothing store. For the shopper's query label EVERY product:
E = fits what the query asks for, the shopper would be glad to see it.
S = related, a partial fit or a fair substitute.
I = does not fit.
The query may be in any language, have typos, or be a product code (then only the product with that code, or its parent product, is E). Colours and sizes a product comes in are in its variant codes: a query with a colour is E only if that colour exists.`,
        prompt: JSON.stringify({
          query: q,
          products: items.map((p) => ({
            sku: p.sku,
            name: p.name,
            description: p.description.html.replace(/<[^>]*>/g, ' '),
            variants: p.variants?.map((v) => v.product.sku).join(' '),
          })),
        }),
        maxOutputTokens: 2000,
      });
      for (const { sku, label } of object.labels) {
        if (missing.includes(sku)) labels[sku] = label;
      }
      const left = missing.filter((sku) => !(sku in labels));
      if (left.length) throw new Error(`"${q}": no label for ${left.join()}`);
    }
    const score = (list: string[]) => ({
      ndcg: ndcgAt10(list, labels, false),
      top3: list.slice(0, 3).some((sku) => labels[sku] === 'E') ? 1 : 0,
      empty: list.length === 0 ? 1 : 0,
    });
    return { group, q, ours: score(ours), theirs: score(theirs) };
  };

  const all = Object.entries(QUERIES).flatMap(([group, qs]) =>
    qs.map((q): [string, string] => [group, q]),
  );
  const results: Awaited<ReturnType<typeof evaluate>>[] = [];
  for (let i = 0; i < all.length; i += 6) {
    results.push(...(await Promise.all(all.slice(i, i + 6).map(evaluate))));
    writeFileSync(FILE, `${JSON.stringify(judged, null, 2)}\n`);
  }

  const summary = (rows: typeof results) => {
    // No relevant product found by either system: says nothing about them.
    const rated = rows.filter((r) => r.ours.ndcg !== null);
    const avg = (f: (r: (typeof results)[number]) => number) =>
      ((100 * rated.reduce((s, r) => s + f(r), 0)) / rated.length).toFixed(0);
    return {
      queries: rows.length,
      rated: rated.length,
      'nDCG ours': avg((r) => r.ours.ndcg ?? 0),
      'nDCG Magento': avg((r) => r.theirs.ndcg ?? 0),
      'good in top 3, ours': avg((r) => r.ours.top3),
      'good in top 3, Magento': avg((r) => r.theirs.top3),
      'empty, ours': rows.filter((r) => r.ours.empty).length,
      'empty, Magento': rows.filter((r) => r.theirs.empty).length,
    };
  };
  console.table(
    Object.fromEntries([
      ...Object.keys(QUERIES).map((g) => [
        g,
        summary(results.filter((r) => r.group === g)),
      ]),
      ['ALL', summary(results)],
    ]),
  );
  console.table(
    results.map((r) => ({
      q: r.q,
      ours: r.ours.ndcg?.toFixed(2) ?? '-',
      magento: r.theirs.ndcg?.toFixed(2) ?? '-',
    })),
  );
} finally {
  await app.close();
}
