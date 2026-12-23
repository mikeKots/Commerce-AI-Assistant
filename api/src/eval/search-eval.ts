import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { AiEmbeddingModels } from '@nestjs/ai';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Product } from '../products/products.schema.js';
import { assertEvalDatabase } from './eval-db.js';
import { CACHE_DIR, judgmentsPath, type Judgment } from './esci-sample.js';
import { ndcgAt10, percentile, recallAt10 } from './search-metrics.js';

// Scores /products/search and /products/suggest on the ESCI subset loaded by
// npm run eval:data, plus a hand-made set (api/eval/search-cases.json).
//   DATABASE_URL=…/shop_eval npm run search:eval [-- --json out.json]
//   EMBEDDINGS_URL= npm run search:eval        # full-text only
//   VECTOR_MAX_DISTANCE=0.4 npm run search:eval
//   npm run search:eval -- --latency-only      # 100k synthetic-vector runs

interface Cases {
  multilingual: { queryId: number; lang: string; query: string }[];
  budget: { query: string; maxPriceCents: number }[];
  outOfCatalog: string[];
  verticalTraps: { query: string; mustNotMatch: string }[];
}

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '42' },
    queries: { type: 'string', default: '500' },
    mode: { type: 'string', default: 'search,suggest' },
    json: { type: 'string' },
    'latency-only': { type: 'boolean', default: false },
    // Experiment: also search an English translation of each foreign query
    // (local Ollama chat model; translations cached in .cache/esci).
    translate: { type: 'boolean', default: false },
  },
});

if (existsSync('.env')) process.loadEnvFile();
const url = process.env.DATABASE_URL;
if (!url) throw new Error('search:eval: DATABASE_URL is not set');
assertEvalDatabase(url);
process.env.REINDEX_CRON = ''; // one-off process: no schedule
process.env.CATALOG_SYNC_CRON = '';

const { AppModule } = await import('../app.module.js');
const { ProductsService } = await import('../products/products.service.js');
const { QueryEmbeddingCache } =
  await import('../embeddings/query-embedding-cache.js');
const { DRIZZLE } = await import('../database/database.constants.js');
const { defaultModelId } = await import('../embeddings/default-model-id.js');
const { maxVectorDistance } = await import('../embeddings/vector-threshold.js');

const judgments = JSON.parse(
  readFileSync(
    judgmentsPath(Number(values.seed), Number(values.queries)),
    'utf8',
  ),
) as Judgment[];
const cases = JSON.parse(
  readFileSync(
    join(import.meta.dirname, '../../eval/search-cases.json'),
    'utf8',
  ),
) as Cases;
const byId = new Map(judgments.map((j) => [j.queryId, j]));

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error'],
});
const service = app.get(ProductsService);
const cache = app.get(QueryEmbeddingCache);
const db = app.get<NodePgDatabase>(DRIZZLE);
// No provider configured → AiModule is not registered at all.
let models: AiEmbeddingModels | undefined;
try {
  models = app.get(AiEmbeddingModels, { strict: false });
} catch {
  models = undefined;
}
const model = defaultModelId(models);
const override = process.env.VECTOR_MAX_DISTANCE;
const threshold = model
  ? maxVectorDistance(model, override ? Number(override) : undefined)
  : null;

const mean = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
};
const pts = (x: number) => (Number.isNaN(x) ? '-' : (x * 100).toFixed(1));

type Run = (q: string, maxPriceCents?: number) => Promise<Product[]>;

const TRANSLATE_MODEL = process.env.CHAT_MODEL || 'qwen3:8b';
const translationsFile = join(
  CACHE_DIR,
  `translations-${TRANSLATE_MODEL.replace(/[^\w.-]/g, '_')}.json`,
);
const translations: Record<string, string> = existsSync(translationsFile)
  ? (JSON.parse(readFileSync(translationsFile, 'utf8')) as Record<
      string,
      string
    >)
  : {};

async function translate(q: string): Promise<string> {
  if (translations[q]) return translations[q];
  const base = process.env.CHAT_URL || process.env.EMBEDDINGS_URL;
  if (!base)
    throw new Error('--translate needs CHAT_URL or EMBEDDINGS_URL (Ollama)');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: TRANSLATE_MODEL,
      reasoning_effort: 'none', // qwen3 thinks for seconds otherwise
      temperature: 0,
      messages: [
        {
          role: 'system',
          content:
            'Translate the shopping search query to English. Keep brand names, model numbers and sizes. Reply with the translation only.',
        },
        { role: 'user', content: q },
      ],
    }),
  });
  if (!res.ok) throw new Error(`translate: HTTP ${res.status}`);
  const body = (await res.json()) as {
    choices: { message: { content: string } }[];
  };
  translations[q] = body.choices[0].message.content.trim();
  await writeFile(translationsFile, JSON.stringify(translations, null, 2));
  return translations[q];
}

async function timed(
  run: Run,
  q: string,
  ms: number[],
  maxPriceCents?: number,
) {
  const t = performance.now();
  const rows = await run(q, maxPriceCents);
  ms.push(performance.now() - t);
  return rows;
}

// Ids among `ids` that full-text matches for `q`: the rest came from vectors.
async function ftsMatches(q: string, ids: number[]): Promise<Set<number>> {
  if (ids.length === 0) return new Set();
  const { rows } = await db.execute<{ id: number }>(sql`
    select id from products
    where id in ${ids}
      and search @@ (websearch_to_tsquery('english', ${q})
                  || websearch_to_tsquery('simple', ${q}))`);
  return new Set(rows.map((r) => r.id));
}

async function evaluate(mode: string) {
  const run: Run =
    mode === 'suggest'
      ? (q) => service.suggest(q, 10)
      : (q, max) => service.search(q, 10, max);
  cache.clear();
  const ms: number[] = [];
  const std: (number | null)[] = [];
  const judged: (number | null)[] = [];
  const recall: (number | null)[] = [];
  const enRecall = new Map<number, number | null>();
  for (const j of judgments) {
    const skus = (await timed(run, j.query, ms)).map((r) => r.sku);
    std.push(ndcgAt10(skus, j.labels, false));
    judged.push(ndcgAt10(skus, j.labels, true));
    const r = recallAt10(skus, j.labels);
    recall.push(r);
    enRecall.set(j.queryId, r);
  }
  const row: Record<string, string | number> = {
    mode,
    model: mode === 'suggest' ? '-' : (model ?? 'fts'),
    threshold: mode === 'suggest' || !model ? '-' : (threshold ?? 'none'),
    'nDCG@10': pts(mean(std)),
    'nDCG@10 judged': pts(mean(judged)),
    'recall@10': pts(mean(recall)),
  };

  if (!values['latency-only'] && mode === 'search') {
    // Foreign queries reuse the English labels of the same ESCI query.
    const foreign = new Map<string, (number | null)[]>();
    for (const c of cases.multilingual) {
      const j = byId.get(c.queryId);
      if (!j) continue;
      const skus = (await run(c.query)).map((r) => r.sku);
      foreign.set(c.lang, [
        ...(foreign.get(c.lang) ?? []),
        recallAt10(skus, j.labels),
      ]);
    }
    const ids = new Set(cases.multilingual.map((c) => c.queryId));
    row['en recall (hand 50)'] = pts(
      mean([...ids].map((id) => enRecall.get(id) ?? null)),
    );
    row['foreign recall'] = pts(mean([...foreign.values()].flat()));
    for (const [lang, rs] of foreign) row[`recall ${lang}`] = pts(mean(rs));

    if (values.translate) {
      const translated = new Map<string, (number | null)[]>();
      for (const c of cases.multilingual) {
        const j = byId.get(c.queryId);
        if (!j) continue;
        const skus = (await run(await translate(c.query))).map((r) => r.sku);
        translated.set(c.lang, [
          ...(translated.get(c.lang) ?? []),
          recallAt10(skus, j.labels),
        ]);
      }
      row['foreign recall (translated)'] = pts(
        mean([...translated.values()].flat()),
      );
      for (const [lang, rs] of translated)
        row[`recall ${lang} (translated)`] = pts(mean(rs));
    }

    const { rows: skuRows } = await db.execute<{ sku: string }>(
      sql`select sku from products order by md5(sku || ${values.seed}) limit 20`,
    );
    let skuHits = 0;
    for (const { sku } of skuRows) {
      if ((await run(sku))[0]?.sku === sku) skuHits++;
    }
    row['SKU@1'] = `${skuHits}/${skuRows.length}`;

    let kept = 0;
    for (const b of cases.budget) {
      const rows = await service.search(b.query, 10, b.maxPriceCents);
      if (rows.every((r) => r.priceCents <= b.maxPriceCents)) kept++;
    }
    row['budget kept'] = `${kept}/${cases.budget.length}`;

    if (model) {
      let empty = 0;
      for (const q of cases.outOfCatalog) {
        const rows = await run(q);
        const fts = await ftsMatches(
          q,
          rows.map((r) => r.id),
        );
        if (rows.every((r) => fts.has(r.id))) empty++;
      }
      row['out-of-catalog vector-empty'] =
        `${empty}/${cases.outOfCatalog.length}`;
    }

    let traps = 0;
    for (const t of cases.verticalTraps) {
      const re = new RegExp(t.mustNotMatch, 'i');
      if (!(await run(t.query)).some((r) => re.test(r.name))) traps++;
    }
    row['traps passed'] = `${traps}/${cases.verticalTraps.length}`;
  }

  const { hits, misses } = cache.stats();
  row['p50 ms'] = percentile(ms, 50).toFixed(1);
  row['p95 ms'] = percentile(ms, 95).toFixed(1);
  row['embed cache hit/miss'] =
    mode === 'suggest' || !model ? '-' : `${hits}/${misses}`;
  return row;
}

try {
  const rows = [];
  for (const mode of values.mode.split(',')) rows.push(await evaluate(mode));
  console.log(
    `search:eval: ${judgments.length} ESCI queries, ${
      (
        await db.execute<{ n: number }>(
          sql`select count(*)::int as n from products`,
        )
      ).rows[0].n
    } products`,
  );
  // One column per run: rows are long, metrics read top to bottom.
  const table: Record<string, Record<string, string | number>> = {};
  for (const key of new Set(rows.flatMap((r) => Object.keys(r)))) {
    table[key] = Object.fromEntries(
      rows.map((r, i) => [`${i}:${r.mode}`, r[key] ?? '-']),
    );
  }
  console.table(table);
  if (values.json) await writeFile(values.json, JSON.stringify(rows, null, 2));
} finally {
  await app.close();
}
