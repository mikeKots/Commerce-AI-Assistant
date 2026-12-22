// Max cosine distance (0..2) for a vector match to count as relevant.
// Without it the vector side always returns its nearest products, so an
// unrelated query still gets results. Values come from the ESCI eval
// (see api/README.md); a model not listed here gets no threshold.
// Tightest value that loses ≤ 1 point of nDCG@10 and foreign recall@10 vs
// no threshold on ESCI 20k (2026-12-22). voyage-4: not calibrated (no billing).
const MAX_DISTANCE: Record<string, number> = {
  'nomic-embed-text': 0.39,
  'bge-m3': 0.5,
};

// null = no threshold (keep every vector candidate).
export function maxVectorDistance(
  model: string,
  override?: number,
): number | null {
  return override ?? MAX_DISTANCE[model] ?? null;
}
