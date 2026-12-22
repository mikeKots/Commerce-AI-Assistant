import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SourcePage } from './catalog-source.js';
import { MagentoSource } from './magento-source.js';

// Shape and values recorded from a Hyvä demo store (Magento 2.4), shortened.
const item = (over: object = {}) => ({
  sku: 'WSH12',
  name: 'Erika Running Short&trade;',
  url_key: 'erika-running-short',
  stock_status: 'IN_STOCK',
  description: { html: '<p>Snug fit.</p>\n<p>&bull; 4&#39;&#39; inseam.</p>' },
  short_description: { html: '' },
  small_image: { url: 'https://shop.test/media/wsh12.jpg' },
  price_range: {
    minimum_price: { final_price: { value: 45.1, currency: 'USD' } },
  },
  categories: [{ name: 'Shorts', breadcrumbs: [{ category_name: 'Women' }] }],
  configurable_options: [
    { label: 'Color', values: [{ label: 'Green' }, { label: 'Red' }] },
    { label: 'Size', values: [{ label: '28' }] },
  ],
  variants: [{ product: { sku: 'WSH12-28-Red' } }, { product: null }],
  ...over,
});
const page = (items: unknown[], total = items.length, pages = 1) => ({
  data: {
    storeConfig: {
      secure_base_link_url: 'https://shop.test/en/',
      product_url_suffix: '.html',
    },
    products: {
      total_count: total,
      page_info: { total_pages: pages },
      items,
    },
  },
});

describe('MagentoSource', () => {
  let respond: (
    call: number,
    page: number,
  ) => { status?: number; body: unknown };
  let requests: { url?: string; store?: unknown; page: number }[];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d.toString()));
    req.on('end', () => {
      const { variables } = JSON.parse(body) as { variables: { page: number } };
      requests.push({
        url: req.url,
        store: req.headers.store,
        page: variables.page,
      });
      const answer = respond(requests.length, variables.page);
      res.writeHead(answer.status ?? 200, {
        'content-type': 'application/json',
      });
      res.end(JSON.stringify(answer.body));
    });
  });
  let url: string;

  beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(() => new Promise((done) => server.close(done)));
  beforeEach(() => {
    requests = [];
  });

  async function read(view?: string): Promise<SourcePage[]> {
    const pages: SourcePage[] = [];
    for await (const p of new MagentoSource(url, view, 0).pages()) {
      pages.push(p);
    }
    return pages;
  }

  it('maps a product', async () => {
    respond = () => ({ body: page([item()]) });
    expect(await read()).toEqual([
      {
        total: 1,
        skipped: [],
        products: [
          {
            sku: 'WSH12',
            name: 'Erika Running Short™',
            description: "Snug fit. • 4'' inseam.",
            attributes: 'Color: Green, Red. Size: 28. Category: Women, Shorts',
            priceCents: 4510,
            currency: 'USD',
            url: 'https://shop.test/en/erika-running-short.html',
            imageUrl: 'https://shop.test/media/wsh12.jpg',
            inStock: true,
            variantSkus: ['wsh12-28-red'],
          },
        ],
      },
    ]);
    expect(requests).toEqual([{ url: '/graphql', store: undefined, page: 1 }]);
  });

  it('survives missing optional data and unsafe links', async () => {
    respond = () => ({
      body: page([
        item({
          url_key: null,
          stock_status: 'OUT_OF_STOCK',
          description: null,
          short_description: null,
          small_image: { url: 'javascript:alert(1)' },
          categories: null,
          configurable_options: undefined,
          variants: undefined,
        }),
        item({ url_key: '//evil.example/x' }),
      ]),
    });
    const [{ products }] = await read();
    expect(products[0]).toMatchObject({
      url: null,
      imageUrl: null,
      description: null,
      attributes: null,
      inStock: false,
      variantSkus: [],
    });
    expect(products[1].url).toMatch(/^https:\/\/shop\.test\/en\//);
  });

  it('reports a product it cannot store, keeps the rest', async () => {
    const priced = (value: number) => ({
      price_range: {
        minimum_price: { final_price: { value, currency: 'VND' } },
      },
    });
    respond = () => ({
      body: page([
        item({ sku: 'BAD', name: '&nbsp;' }),
        item({ sku: 'HUGE', ...priced(30_000_000) }),
        item(),
      ]),
    });
    const [result] = await read();
    expect(result.skipped).toEqual(['BAD', 'HUGE']);
    expect(result.products.map((p) => p.sku)).toEqual(['WSH12']);
  });

  it('reads every page and sends the store view', async () => {
    respond = (_, n) => ({ body: page([item({ sku: `P${n}` })], 3, 3) });
    const pages = await read('ua');
    expect(pages.map((p) => p.products[0].sku)).toEqual(['P1', 'P2', 'P3']);
    expect(requests.map((r) => [r.page, r.store])).toEqual([
      [1, 'ua'],
      [2, 'ua'],
      [3, 'ua'],
    ]);
  });

  it('retries a failed page', async () => {
    respond = (call) =>
      call === 1 ? { status: 503, body: {} } : { body: page([item()]) };
    expect(await read()).toHaveLength(1);
    expect(requests).toHaveLength(2);
  });

  it.each([
    ['HTTP errors', { status: 500, body: {} }, /page 1 failed.*HTTP 500/s],
    [
      'a GraphQL error (HTTP 200)',
      { body: { errors: [{ message: 'x' }], data: { products: null } } },
      /unexpected response/,
    ],
  ])('gives up after 3 attempts on %s', async (_, answer, message) => {
    respond = () => answer;
    await expect(read()).rejects.toThrow(message);
    expect(requests).toHaveLength(3);
  });
});
