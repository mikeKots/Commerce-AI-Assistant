import { createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { asyncBufferFromFile, parquetReadObjects } from 'hyparquet';
import { Pool } from 'pg';
import { runMigrations } from '../database/migrations.js';
import { productEmbeddings } from '../embeddings/product-embeddings.schema.js';
import { products } from '../products/products.schema.js';
import type { NewProduct } from '../products/products.schema.js';
import { assertEvalDatabase } from './eval-db.js';
import {
  pickQueries,
  rankFor,
  toProduct,
  type EsciProductRow,
} from './esci-sample.js';

// CLI: npm run eval:data -- --size 20000 [--queries 500] [--seed 42]
//        [--synthetic-vectors bge-m3:1024]
// Loads an ESCI subset (Reddy et al. 2022, Apache-2.0) into a *_eval
// database and writes the matching relevance labels for npm run search:eval.

export type Label = 'E' | 'S' | 'C' | 'I';
export interface Judgment {
  queryId: number;
  query: string;
  labels: Record<string, Label>; // sku (ASIN) → label
}

export const CACHE_DIR = join(import.meta.dirname, '../../.cache/esci');
const SOURCE =
  'https://github.com/amazon-research/esci-code/raw/main/shopping_queries_dataset';
const FILES = {
  examples: {
    name: 'shopping_queries_dataset_examples.parquet',
    bytes: 51_286_808,
  },
  products: {
    name: 'shopping_queries_dataset_products.parquet',
    bytes: 1_108_857_465,
  },
};
// The products file is ONE row group: read it in row ranges so only one
// range of decoded strings is alive at a time.
const ROWS_PER_READ = 100_000;
const INSERT_BATCH = 1000;

export function judgmentsPath(seed: number, queries: number): string {
  return join(CACHE_DIR, `judgments-${seed}-${queries}.json`);
}

async function download(file: { name: string; bytes: number }) {
  const path = join(CACHE_DIR, file.name);
  if (existsSync(path) && statSync(path).size === file.bytes) return path;
  console.log(`eval:data: downloading ${file.name} (${file.bytes} bytes)…`);
  const res = await fetch(`${SOURCE}/${file.name}`); // follows the LFS redirect
  if (!res.ok || !res.body) throw new Error(`download failed: ${res.status}`);
  const part = `${path}.part`;
  await pipeline(res.body, createWriteStream(part));
  const size = statSync(part).size;
  if (size !== file.bytes) {
    throw new Error(`${file.name}: got ${size} bytes, expected ${file.bytes}`);
  }
  await rename(part, path); // only a complete file gets the real name
  return path;
}

// Seeded unit vector with real spread (HNSW latency runs only).
function syntheticVector(seed: number, dims: number): number[] {
  let x = seed + 1;
  const v = Array.from({ length: dims }, () => {
    x = (x * 1103515245 + 12345) % 2 ** 31;
    return x / 2 ** 31 - 0.5;
  });
  const norm = Math.hypot(...v);
  return v.map((n) => n / norm);
}

async function main() {
  const { values } = parseArgs({
    options: {
      size: { type: 'string' },
      queries: { type: 'string', default: '500' },
      seed: { type: 'string', default: '42' },
      'synthetic-vectors': { type: 'string' },
    },
  });
  const size = Number(values.size);
  const queryCount = Number(values.queries);
  const seed = Number(values.seed);
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error('eval:data: --size <n> is required');
  }
  let synthetic: { model: string; dims: number } | undefined;
  if (values['synthetic-vectors']) {
    const [model, dims] = values['synthetic-vectors'].split(':');
    synthetic = { model, dims: Number(dims) };
    if (!model || !Number.isInteger(synthetic.dims)) {
      throw new Error('--synthetic-vectors <model>:<dims>, e.g. bge-m3:1024');
    }
  }

  // Same env loading as the other CLIs: real env vars win over api/.env.
  if (existsSync('.env')) process.loadEnvFile();
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('eval:data: DATABASE_URL is not set');
  assertEvalDatabase(url);

  mkdirSync(CACHE_DIR, { recursive: true });
  const examplesPath = await download(FILES.examples);
  const productsPath = await download(FILES.products);

  // 1. Queries: ESCI test split, US, the fully judged "small version".
  const examples = (await parquetReadObjects({
    file: await asyncBufferFromFile(examplesPath),
    columns: [
      'query_id',
      'query',
      'product_id',
      'product_locale',
      'esci_label',
      'small_version',
      'split',
    ],
  })) as {
    query_id: bigint | number;
    query: string;
    product_id: string;
    product_locale: string;
    esci_label: Label;
    small_version: bigint | number;
    split: string;
  }[];
  const byQuery = new Map<number, Judgment>();
  for (const e of examples) {
    if (e.split !== 'test' || e.product_locale !== 'us') continue;
    if (Number(e.small_version) !== 1) continue;
    const id = Number(e.query_id);
    const j = byQuery.get(id) ?? {
      queryId: id,
      query: e.query.trim(),
      labels: {},
    };
    j.labels[e.product_id] = e.esci_label;
    byQuery.set(id, j);
  }
  const picked = pickQueries([...byQuery.keys()], seed, queryCount).map((id) =>
    byQuery.get(id)!,
  );
  const judged = new Set(picked.flatMap((j) => Object.keys(j.labels)));
  if (judged.size > size) {
    throw new Error(`--size ${size} < ${judged.size} judged products`);
  }

  // 2. Distractors: other US products, lowest seeded rank first, so with the
  //    same seed a smaller catalog is contained in a bigger one.
  const productsFile = await asyncBufferFromFile(productsPath);
  const ids = (await parquetReadObjects({
    file: productsFile,
    columns: ['product_id', 'product_locale'],
  })) as { product_id: string; product_locale: string }[];
  const fillers = [
    ...new Set(
      ids
        .filter((r) => r.product_locale === 'us' && !judged.has(r.product_id))
        .map((r) => r.product_id),
    ),
  ]
    .map((id) => ({ id, rank: rankFor(seed, id) }))
    .sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1))
    .slice(0, size - judged.size)
    .map((r) => r.id);
  const wanted = new Set([...judged, ...fillers]);
  const total = ids.length;

  // 3. Texts of the wanted products, one row range at a time.
  const catalog = new Map<string, NewProduct>();
  for (let start = 0; start < total; start += ROWS_PER_READ) {
    const rows = (await parquetReadObjects({
      file: productsFile,
      columns: [
        'product_id',
        'product_title',
        'product_description',
        'product_bullet_point',
        'product_locale',
      ],
      rowStart: start,
      rowEnd: Math.min(start + ROWS_PER_READ, total),
    })) as (EsciProductRow & { product_locale: string })[];
    for (const r of rows) {
      if (r.product_locale !== 'us' || !wanted.has(r.product_id)) continue;
      const p = toProduct(r);
      if (p) catalog.set(p.sku, p); // Map: an ASIN listed twice loads once
    }
  }

  // 4. Load. Labels of products that could not be loaded (blank title) are
  //    dropped, so the ideal ranking only has products the search can find.
  const pool = new Pool({ connectionString: url });
  try {
    await runMigrations(url);
    const db = drizzle({ client: pool });
    await db.execute(
      sql`truncate products, product_embeddings restart identity`,
    );
    const rows = [...catalog.values()];
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      await db.insert(products).values(rows.slice(i, i + INSERT_BATCH));
    }

    if (synthetic) {
      const { model, dims } = synthetic;
      const all = await db.select({ id: products.id }).from(products);
      for (let i = 0; i < all.length; i += INSERT_BATCH) {
        await db.insert(productEmbeddings).values(
          all.slice(i, i + INSERT_BATCH).map(({ id }) => ({
            productId: id,
            model,
            // Never matches a real text hash: a real reindex replaces these.
            contentHash: 'synthetic',
            embedding: syntheticVector(id, dims),
          })),
        );
      }
      console.log(`eval:data: ${all.length} synthetic ${model} vectors`);
    }
  } finally {
    await pool.end();
  }

  const judgments = picked
    .map((j) => ({
      ...j,
      labels: Object.fromEntries(
        Object.entries(j.labels).filter(([sku]) => catalog.has(sku)),
      ),
    }))
    .filter((j) => Object.keys(j.labels).length > 0);
  const out = judgmentsPath(seed, queryCount);
  await writeFile(out, JSON.stringify(judgments));

  const judgedLoaded = [...judged].filter((sku) => catalog.has(sku)).length;
  console.log(
    `eval:data: ${catalog.size} products (${judgedLoaded}/${judged.size} judged, ` +
      `${catalog.size - judgedLoaded} distractors), ${judgments.length} queries → ${out}`,
  );
}

await main();
