// The port between the platform-free core and one store platform. An adapter
// turns the store's API into plain products; sync knows nothing about Magento.
export interface SourceProduct {
  sku: string;
  name: string;
  description: string | null; // plain text, no HTML
  // Options and categories, "Color: Black, Red. Category: Women".
  attributes: string | null;
  priceCents: number;
  currency: string; // ISO 4217
  url: string | null;
  imageUrl: string | null;
  inStock: boolean;
  variantSkus: string[]; // lowercase
}

export interface SourcePage {
  products: SourceProduct[];
  // Products we can't store (no name, price out of range). Reported so that
  // sync doesn't take them for deleted ones.
  skipped: string[];
  // How many products the store says it has.
  total: number;
}

export interface CatalogSource {
  name: 'magento';
  pages(): AsyncIterable<SourcePage>;
}
