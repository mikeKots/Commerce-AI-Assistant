// Max cosine distance (0..2) for a vector match to count as relevant.
// Without it the vector side always returns its nearest products, so an
// unrelated query still gets results. Values come from the ESCI eval
// (see api/README.md); a model not listed here gets no threshold.
const MAX_DISTANCE: Record<string, number> = {};

// null = no threshold (keep every vector candidate).
export function maxVectorDistance(
  model: string,
  override?: number,
): number | null {
  return override ?? MAX_DISTANCE[model] ?? null;
}
