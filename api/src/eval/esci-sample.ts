import { join } from 'node:path';
import type { NewProduct } from '../products/products.schema.js';

// ESCI products parquet columns we read.
export interface EsciProductRow {
  product_id: string;
  product_title: string | null;
  product_description: string | null;
  product_bullet_point: string | null;
}

const DESCRIPTION_MAX = 2000;

// 32-bit FNV-1a: tiny, stable across runs and machines.
function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

// Seeded order for sampling: same seed → same order, whatever the input order.
export function rankFor(seed: number, id: string | number): number {
  return fnv1a(`${seed}:${id}`);
}

export function pickQueries(ids: number[], seed: number, n: number): number[] {
  return [...new Set(ids)]
    .sort((a, b) => rankFor(seed, a) - rankFor(seed, b) || a - b)
    .slice(0, n);
}

const ENTITIES: Record<string, string> = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

// HTML → plain lines: tags and entities out, spaces collapsed, blank lines dropped.
function plain(html: string | null): string {
  return (html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[#a-z0-9]+;/gi, (e) => ENTITIES[e.toLowerCase()] ?? ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

// null = unusable row (products.name must not be blank).
export function toProduct(row: EsciProductRow): NewProduct | null {
  const name = row.product_title?.trim();
  if (!name) return null;
  const description = [
    plain(row.product_description),
    plain(row.product_bullet_point),
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, DESCRIPTION_MAX);
  return {
    sku: row.product_id,
    name,
    description: description || null,
    // ESCI has no prices: synthetic but reproducible, for budget checks.
    priceCents: 500 + (fnv1a(row.product_id) % 49500),
  };
}

export type Label = 'E' | 'S' | 'C' | 'I';
export interface Judgment {
  queryId: number;
  query: string;
  labels: Record<string, Label>; // sku (ASIN) → label
}

export const CACHE_DIR = join(import.meta.dirname, '../../.cache/esci');

export function judgmentsPath(seed: number, queries: number): string {
  return join(CACHE_DIR, `judgments-${seed}-${queries}.json`);
}
