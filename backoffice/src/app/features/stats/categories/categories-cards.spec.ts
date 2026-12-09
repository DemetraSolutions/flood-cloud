import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import {
  openStats,
  pendingPageView,
  PRODUCT_CARD_VIEWS,
  productPriceLine,
  productPriceTrendResult,
  productsByPlaceResult,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
} from '../../../../testing/stats';
import { ProductsByPlace } from '../stats-views';
import { StatsRow } from '../stats.types';

const BASE = `/groups/${STATS_GROUP}/stats/categories`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;
const [C1, C2] = ['01', '02'].map((end) => `665f1c2e9b1d4a0012ab35${end}`);

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ').trim();

async function open(url: string) {
  const page = await openStats(url);
  backend().expectOne(TREE_URL).flush({ data: [] });
  backend()
    .expectOne(GROUP_URL)
    .flush({ data: { statsSettings: { compressProductsCategories: false } } });
  await page.settle();
  const texts = (selector: string) =>
    [...page.root.querySelectorAll(selector)].map((node) => plain(node.textContent!));
  const rows = (selector: string, part: 'tbody' | 'tfoot' = 'tbody') =>
    [...page.root.querySelectorAll(`${selector} ${part} tr`)].map((row) =>
      [...row.children].map((cell) => plain(cell.textContent!)),
    );
  /** The requests of a view of a card that are still running (taken: ask once). */
  const sent = (view: string) =>
    backend()
      .match(
        (request) =>
          request.url === STATS_VIEW_URL && (request.body as { view: string }).view === view,
      )
      .filter((request) => !request.cancelled);
  return {
    ...page,
    texts,
    rows,
    sent,
    request: () => backend().expectOne(STATS_QUERY_URL),
    async answerCard(view: string, result: unknown) {
      sent(view)[0]!.flush(statsStreamText(viewAnswer(view, result, {}, {})));
      await page.settle();
    },
    async answerPage(results: Parameters<typeof statsAnswer>[0]) {
      backend()
        .expectOne(STATS_QUERY_URL)
        .flush(statsStreamText(statsAnswer(results)));
      await page.settle();
    },
    /** What the page asks besides the cards (the tab of the products asks its tables as a query). */
    pageViews: () =>
      backend().match(
        (request) =>
          request.url === STATS_VIEW_URL &&
          !PRODUCT_CARD_VIEWS.includes((request.body as { view: string }).view),
      ),
  };
}

const quantity = (value: number) => `STATS.CATEGORY_SLOTS.QUANTITY {"value":"${value}"}`;

describe('the sold by category and time slot', () => {
  const ROWS: StatsRow[] = [
    {
      rootCategory: C1,
      rootCategoryLabel: 'Bibite',
      timeSlot: 'Cena',
      lineRevenue: 20,
      quantity: 5,
    },
    {
      rootCategory: C1,
      rootCategoryLabel: 'Bibite',
      timeSlot: 'Pranzo',
      lineRevenue: 100,
      quantity: 40,
    },
    { rootCategory: C2, rootCategoryLabel: 'Cibo', timeSlot: null, lineRevenue: 10, quantity: 1 },
    {
      rootCategory: C2,
      rootCategoryLabel: 'Cibo',
      timeSlot: 'Pranzo',
      lineRevenue: 300,
      quantity: 30,
    },
    { rootCategory: null, timeSlot: 'Cena', lineRevenue: 50, quantity: 2 },
  ];

  it('asks the query with the others of the page and draws a matrix: the biggest first, outside every slot last, a dash where nothing sold', async () => {
    const { request, settle, rows, texts, root } = await open(BASE);
    const asked = request();
    const queries = (asked.request.body as { queries: { id: string }[] }).queries;
    expect(queries.find((query) => query.id === 'categorySlot')).toEqual({
      id: 'categorySlot',
      measures: ['lineRevenue', 'quantity'],
      dimensions: ['rootCategory', 'timeSlot'],
    });
    asked.flush(statsStreamText(statsAnswer({ categorySlot: statsResult(ROWS) })));
    await settle();
    expect(texts('fc-stats-category-slots h2')).toEqual(['STATS.SECTION.CATEGORY_SLOTS']);
    expect(root.querySelectorAll('fc-stats-category-slots fc-stats-guide')).toHaveLength(1);
    expect(texts('fc-stats-category-slots .note')).toEqual(['STATS.CATEGORY_SLOTS.NOTE']);
    expect(texts('fc-stats-category-slots thead th')).toEqual([
      'STATS.COLUMN.rootCategory',
      'Pranzo',
      'Cena',
      'STATS.TIME_SLOT.OUTSIDE',
      'STATS.TOTAL',
    ]);
    expect(rows('fc-stats-category-slots')).toEqual([
      ['Cibo', `300,00 €${quantity(30)}`, '–', `10,00 €${quantity(1)}`, `310,00 €${quantity(31)}`],
      [
        'Bibite',
        `100,00 €${quantity(40)}`,
        `20,00 €${quantity(5)}`,
        '–',
        `120,00 €${quantity(45)}`,
      ],
      ['STATS.CATEGORY.NONE', '–', `50,00 €${quantity(2)}`, '–', `50,00 €${quantity(2)}`],
    ]);
    expect(rows('fc-stats-category-slots', 'tfoot')).toEqual([
      [
        'STATS.TOTAL',
        `400,00 €${quantity(70)}`,
        `70,00 €${quantity(7)}`,
        `10,00 €${quantity(1)}`,
        `480,00 €${quantity(78)}`,
      ],
    ]);
    const levels = [
      ...root.querySelectorAll<HTMLElement>('fc-stats-category-slots tbody td.heat'),
    ].map((cell) => Number(cell.style.getPropertyValue('--level')).toFixed(2));
    expect(levels).toEqual(['1.00', '0.03', '0.33', '0.07', '0.17']);
  });

  it('keeps the colour off where nothing sold', async () => {
    const { answerPage, root } = await open(BASE);
    await answerPage({
      categorySlot: statsResult([{ ...ROWS[1]!, lineRevenue: 0, quantity: 0 }]),
    });
    expect(
      root
        .querySelector<HTMLElement>('fc-stats-category-slots td.heat')!
        .style.getPropertyValue('--level'),
    ).toBe('0');
  });

  it('is not there when the answer has no rows of it, and is only in the tab of the categories', async () => {
    const none = await open(BASE);
    await none.answerPage({});
    expect(none.root.querySelector('fc-stats-category-slots fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await open(BASE);
    await empty.answerPage({ categorySlot: statsResult([]) });
    expect(empty.root.querySelector('fc-stats-category-slots fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const products = await open(`${BASE}?tab=products`);
    expect(products.root.querySelector('fc-stats-category-slots')).toBeNull();
  });

  it('shows the extraction of the page while it runs', async () => {
    const { root } = await open(BASE);
    expect(
      root.querySelectorAll('fc-stats-category-slots fc-stats-extraction-status'),
    ).toHaveLength(1);
  });
});

/** The two cards of the tab of the products, each with a view of its own. */
const CARDS = [
  {
    view: 'productsByPlace',
    tag: 'fc-stats-products-by-place',
    title: 'STATS.SECTION.PRODUCTS_BY_PLACE',
    guide: 'categories.productsByPlace',
    body: { view: 'productsByPlace', period: 'thisMonth' },
    result: () => productsByPlaceResult(),
  },
  {
    view: 'productPriceTrend',
    tag: 'fc-stats-price-trend',
    title: 'STATS.SECTION.PRICE_TREND',
    guide: 'categories.priceTrend',
    body: { view: 'productPriceTrend', params: { grain: 'day' }, period: 'thisMonth' },
    result: () => productPriceTrendResult(),
  },
] as const;

describe.each(CARDS)('the card $tag of the products', ({ view, tag, title, body, result }) => {
  const url = `${BASE}?tab=products`;

  it('asks its view alone, besides the query of the tables of the tab, and is only in that tab', async () => {
    const { sent, pageViews, request } = await open(url);
    const asked = sent(view);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.request.body).toEqual(body);
    expect(pageViews()).toEqual([]);
    expect(request()).toBeTruthy();
    TestBed.resetTestingModule();
    const other = await open(`${BASE}?tab=margins`);
    expect(other.root.querySelector(tag)).toBeNull();
  });

  it('shows the extraction with "Annulla", a failure with "Riprova", and the answer after it', async () => {
    const { sent, root, settle, texts } = await open(url);
    const card = (selector: string) => root.querySelector<HTMLElement>(`${tag} ${selector}`);
    expect(root.querySelectorAll(`${tag} fc-stats-extraction-status`)).toHaveLength(1);
    expect(texts(`${tag} h2`)).toEqual([title]);
    expect(root.querySelectorAll(`${tag} fc-stats-guide`)).toHaveLength(1);
    card('fc-stats-extraction-status button')!.click();
    await settle();
    card('.cancelled button')!.click();
    await settle();
    sent(view)[0]!.flush(JSON.stringify({ error: { code: 'STATS_UNAVAILABLE', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    expect(card('.state')!.textContent).toContain('STATS.ERROR.UNAVAILABLE');
    card('.state button')!.click();
    await settle();
    sent(view)[0]!.flush(statsStreamText(viewAnswer(view, result(), {}, {})));
    await settle();
    expect(card('.state')).toBeNull();
    expect(card('table')).not.toBeNull();
  });

  it('says there is nothing to show when the view has nothing, when the answer is another view, or when it is not the shape asked for', async () => {
    const answers = [
      statsStreamText(viewAnswer(view, null, {}, {})),
      statsStreamText(viewAnswer('shareSeries', { series: {} }, {}, {})),
      statsStreamText(viewAnswer(view, { limit: 'many' }, {}, {})),
      statsStreamText(statsAnswer({})),
    ];
    for (const answer of answers) {
      const page = await open(url);
      page.sent(view)[0]!.flush(answer);
      await page.settle();
      expect(page.root.querySelector(`${tag} fc-empty-state`), answer).not.toBeNull();
      expect(page.root.querySelector(`${tag} table`), answer).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('asks nothing while the filters have no period to send', async () => {
    const { sent, root } = await open(`${url}&period=custom`);
    expect(sent(view)).toEqual([]);
    expect(root.querySelector(`${tag} fc-empty-state`)).toBeNull();
  });
});

describe('the best selling products by store', () => {
  const TAG = 'fc-stats-products-by-place';

  it('draws the products by store with the sold, the share of the product and the totals, a dash where it did not sell', async () => {
    const { answerCard, rows, texts, root } = await open(`${BASE}?tab=products`);
    await answerCard('productsByPlace', productsByPlaceResult());
    expect(texts(`${TAG} .note`)).toEqual(['STATS.PRODUCTS_BY_PLACE.NOTE {"limit":20}']);
    expect(texts(`${TAG} thead th`)).toEqual([
      'STATS.COLUMN.product',
      'Bar Roma',
      'Bar Milano',
      'STATS.TOTAL',
    ]);
    expect(rows(TAG)).toEqual([
      ['Caffè', '60,00 €75%', '20,00 €25%', '80,00 €'],
      ['Cornetto', '–', '30,00 €100%', '30,00 €'],
    ]);
    expect(rows(TAG, 'tfoot')).toEqual([['STATS.TOTAL', '60,00 €', '50,00 €', '110,00 €']]);
    const levels = [...root.querySelectorAll<HTMLElement>(`${TAG} td.heat`)].map((cell) =>
      cell.style.getPropertyValue('--level'),
    );
    expect(levels).toEqual(['0.75', '0.25', '1']);
    expect(texts(`${TAG} .note`)).toHaveLength(1);
  });

  it('says when the stores were cut, and writes a share that cannot be told as the sold alone', async () => {
    const { answerCard, rows, texts } = await open(`${BASE}?tab=products`);
    const good = productsByPlaceResult();
    const cut: ProductsByPlace = {
      ...good,
      truncatedPlaces: true,
      products: [{ ...good.products[0]!, cells: [{ revenue: 0, quantity: 0, share: null }, null] }],
    };
    await answerCard('productsByPlace', cut);
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.PRODUCTS_BY_PLACE.NOTE {"limit":20}',
      'STATS.PRODUCTS_BY_PLACE.TRUNCATED {"count":2}',
    ]);
    expect(rows(TAG)[0]).toEqual(['Caffè', '0,00 €', '–', '80,00 €']);
  });

  it('is not there with a single store: there is nothing to compare', async () => {
    const { answerCard, root } = await open(`${BASE}?tab=products`);
    const good = productsByPlaceResult();
    await answerCard('productsByPlace', {
      ...good,
      places: [good.places[0]!],
      products: [{ ...good.products[0]!, cells: [good.products[0]!.cells[0]!] }],
    });
    expect(root.querySelector(TAG)!.querySelector('fc-widget-card')).toBeNull();
  });
});

describe('the average price of the best selling products over time', () => {
  const TAG = 'fc-stats-price-trend';
  const NONE_SOLD = productPriceLine({
    key: { product: 'p3', productCode: null, productName: 'Tè' },
    averagePrice: null,
    prices: [null, null],
    quantities: [0, 0],
    first: null,
    last: null,
    change: null,
  });

  it('asks the view by week for a long period', async () => {
    const week = await open(`${BASE}?tab=products&period=thisYear`);
    expect((week.sent('productPriceTrend')[0]!.request.body as { params: object }).params).toEqual({
      grain: 'week',
    });
  });

  it('draws the average, first and last price, the change and a line of the price of each product', async () => {
    const { answerCard, rows, texts, root } = await open(`${BASE}?tab=products`);
    const good = productPriceTrendResult();
    await answerCard('productPriceTrend', { ...good, lines: [...good.lines, NONE_SOLD] });
    expect(texts(`${TAG} .note`)).toEqual(['STATS.PRICE_TREND.NOTE {"limit":20}']);
    expect(texts(`${TAG} thead th`)).toEqual([
      'STATS.COLUMN.product',
      'STATS.PRICE_TREND.AVERAGE',
      'STATS.PRICE_TREND.FIRST',
      'STATS.PRICE_TREND.LAST',
      'STATS.PRICE_TREND.CHANGE',
      'STATS.PRICE_TREND.TREND',
    ]);
    expect(root.querySelectorAll(`${TAG} thead th[scope=col]`)).toHaveLength(6);
    expect(root.querySelectorAll(`${TAG} tbody th[scope=row]`)).toHaveLength(3);
    expect(rows(TAG)).toEqual([
      ['Caffè', '1,10 €', '1,00 €', '1,20 €', '▲ +20%', ''],
      ['Cornetto', '1,50 €', '1,50 €', '1,50 €', '–', ''],
      ['Tè', '–', '–', '–', '–', ''],
    ]);
    // A product that sold in no period has no line to draw.
    expect(
      [...root.querySelectorAll(`${TAG} fc-sparkline svg`)].map((svg) =>
        svg.getAttribute('aria-label'),
      ),
    ).toEqual([
      'STATS.PRICE_TREND.SPARK {"product":"Caffè"}',
      'STATS.PRICE_TREND.SPARK {"product":"Cornetto"}',
    ]);
    expect(root.querySelector(`${TAG} [fc-stats-delta]`)!.getAttribute('data-tone')).toBe('none');
  });

  it('says when the series was cut', async () => {
    const { answerCard, texts } = await open(`${BASE}?tab=products`);
    await answerCard('productPriceTrend', productPriceTrendResult({ cut: true }));
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.PRICE_TREND.NOTE {"limit":20}',
      'STATS.PRICE_TREND.CUT',
    ]);
  });
});
