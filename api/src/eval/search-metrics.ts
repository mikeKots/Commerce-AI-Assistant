import type { Label } from './esci-sample.js';

// ESCI paper gains: Exact, Substitute, Complement, Irrelevant.
const GAIN: Record<Label, number> = { E: 1, S: 0.1, C: 0.01, I: 0 };
const K = 10;

const dcg = (gains: number[]) =>
  gains.slice(0, K).reduce((sum, g, i) => sum + g / Math.log2(i + 2), 0);

// judgedOnly: unjudged results are skipped (not counted as irrelevant), so
// cutting unjudged results never looks free. null = no relevant label.
export function ndcgAt10(
  ranked: string[],
  labels: Record<string, Label>,
  judgedOnly: boolean,
): number | null {
  const ideal = dcg(
    Object.values(labels)
      .map((l) => GAIN[l])
      .sort((a, b) => b - a),
  );
  if (ideal === 0) return null;
  const list = judgedOnly ? ranked.filter((sku) => sku in labels) : ranked;
  return dcg(list.map((sku) => GAIN[labels[sku]] ?? 0)) / ideal;
}

// Share of Exact products found in the top 10. null = no Exact label.
export function recallAt10(
  ranked: string[],
  labels: Record<string, Label>,
): number | null {
  const exact = Object.keys(labels).filter((sku) => labels[sku] === 'E');
  if (exact.length === 0) return null;
  const top = new Set(ranked.slice(0, K));
  return exact.filter((sku) => top.has(sku)).length / exact.length;
}

// Nearest-rank percentile.
export function percentile(ms: number[], p: number): number {
  const sorted = [...ms].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
