import { describe, expect, it } from 'vitest';
import { QueryEmbeddingCache } from './query-embedding-cache.js';

describe('QueryEmbeddingCache', () => {
  it('misses, then hits after set', () => {
    const cache = new QueryEmbeddingCache();

    expect(cache.get('k')).toBeUndefined();
    cache.set('k', [1, 2]);
    expect(cache.get('k')).toEqual([1, 2]);
    expect(cache.stats()).toEqual({ hits: 1, misses: 1, size: 1 });
  });

  it('evicts the least recently used entry past maxEntries', () => {
    const cache = new QueryEmbeddingCache(2);
    cache.set('a', [1]);
    cache.set('b', [2]);
    cache.set('c', [3]);

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toEqual([2]);
    expect(cache.get('c')).toEqual([3]);
    expect(cache.stats().size).toBe(2);
  });

  it('get refreshes recency', () => {
    const cache = new QueryEmbeddingCache(2);
    cache.set('a', [1]);
    cache.set('b', [2]);
    cache.get('a');
    cache.set('c', [3]);

    expect(cache.get('a')).toEqual([1]);
    expect(cache.get('b')).toBeUndefined();
  });
});
