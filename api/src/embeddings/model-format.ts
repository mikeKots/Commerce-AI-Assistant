// Some models are trained with task prefixes and rank worse without them
// (nomic-embed-text model card). Unknown models get the text unchanged.
const PREFIXES: Record<string, { query: string; document: string }> = {
  'nomic-embed-text': {
    query: 'search_query: ',
    document: 'search_document: ',
  },
};

export function formatQuery(model: string, text: string): string {
  return (PREFIXES[model]?.query ?? '') + text;
}

export function formatDocument(model: string, text: string): string {
  return (PREFIXES[model]?.document ?? '') + text;
}
