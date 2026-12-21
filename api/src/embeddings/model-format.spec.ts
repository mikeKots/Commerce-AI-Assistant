import { describe, expect, it } from 'vitest';
import { formatDocument, formatQuery } from './model-format.js';

describe('model-format', () => {
  it('adds the nomic query prefix', () => {
    expect(formatQuery('nomic-embed-text', 'tent')).toBe('search_query: tent');
  });

  it('adds the nomic document prefix', () => {
    expect(formatDocument('nomic-embed-text', 'Tent')).toBe(
      'search_document: Tent',
    );
  });

  it.each([
    ['bge-m3', 'tent'],
    ['voyage-4', 'x'],
  ])('leaves %s input unchanged', (model, text) => {
    expect(formatQuery(model, text)).toBe(text);
    expect(formatDocument(model, text)).toBe(text);
  });
});
