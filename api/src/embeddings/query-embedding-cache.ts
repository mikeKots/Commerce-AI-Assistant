// In-process LRU of query vectors: a repeated query costs no provider call.
// shortcut: per instance and lost on restart; move to Postgres/Redis if the
// hit rate across instances matters (spend cap, step 5).
export class QueryEmbeddingCache {
  private readonly entries = new Map<string, number[]>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly maxEntries = 1000) {}

  get(key: string): number[] | undefined {
    const vector = this.entries.get(key);
    if (!vector) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    // Map keeps insertion order: re-insert = most recently used.
    this.entries.delete(key);
    this.entries.set(key, vector);
    return vector;
  }

  set(key: string, vector: number[]): void {
    this.entries.delete(key);
    this.entries.set(key, vector);
    if (this.entries.size > this.maxEntries) {
      this.entries.delete(this.entries.keys().next().value!);
    }
  }

  // Fresh counters too: the eval reports hit rate per run.
  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats() {
    return { hits: this.hits, misses: this.misses, size: this.entries.size };
  }
}
