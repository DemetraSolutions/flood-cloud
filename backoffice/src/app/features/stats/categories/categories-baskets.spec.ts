import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import {
  categoryAttachResult,
  openStats,
  productPairsResult,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsStreamText,
  stoppedProductsResult,
  viewAnswer,
} from '../../../../testing/stats';

const BASE = `/groups/${STATS_GROUP}/stats/categories?tab=baskets`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;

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
  /** The requests of a view that are still running. */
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
    async answerCard(view: string, result: unknown) {
      sent(view)[0]!.flush(statsStreamText(viewAnswer(view, result, {}, {})));
      await page.settle();
    },
  };
}

/** The three cards of the tab of the baskets, each with a view of its own. */
const CARDS = [
  {
    view: 'stoppedProducts',
    tag: 'fc-stats-stopped-products',
    title: 'STATS.SECTION.STOPPED_PRODUCTS',
    guide: 'categories.stoppedProducts',
    result: () => stoppedProductsResult(),
  },
  {
    view: 'categoryAttach',
    tag: 'fc-stats-category-attach',
    title: 'STATS.SECTION.CATEGORY_ATTACH',
    guide: 'categories.categoryAttach',
    result: () => categoryAttachResult(),
  },
  {
    view: 'productPairs',
    tag: 'fc-stats-product-pairs',
    title: 'STATS.SECTION.PRODUCT_PAIRS',
    guide: 'categories.productPairs',
    result: () => productPairsResult(),
  },
] as const;

describe('the tab of the baskets', () => {
  it('asks the three views alone, with the period of the filters and nothing of the category, and no query of its own', async () => {
    const { sent, root } = await open(`${BASE}&category=665f1c2e9b1d4a0012ab3501`);
    for (const { view } of CARDS) {
      const asked = sent(view);
      expect(asked, view).toHaveLength(1);
      expect(asked[0]!.request.body).toEqual({ view, period: 'thisMonth' });
    }
    backend().expectNone(STATS_QUERY_URL);
    expect(root.querySelector('fc-stats-view')).toBeNull();
    expect(root.querySelector('#stats-categories-panel fc-select')).toBeNull();
    expect(
      [...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim()).at(-1),
    ).toBe('STATS.CATEGORIES.TAB.baskets');
  });

  it('asks nothing of the views in the other tabs', async () => {
    const { sent } = await open(`/groups/${STATS_GROUP}/stats/categories?tab=margins`);
    for (const { view } of CARDS) {
      expect(sent(view), view).toEqual([]);
    }
  });

  it('sends the hours and the stores of the filters', async () => {
    const { sent } = await open(`${BASE}&fromTime=08:00&toTime=12:00`);
    expect(sent('productPairs')[0]!.request.body).toMatchObject({
      fromTime: '08:00',
      toTime: '12:00',
    });
  });
});

describe.each(CARDS)('the card $tag', ({ view, tag, title, guide, result }) => {
  it('shows the extraction with "Annulla", a failure with "Riprova", and the answer after it', async () => {
    const { sent, root, settle, texts } = await open(BASE);
    const card = (selector: string) => root.querySelector<HTMLElement>(`${tag} ${selector}`);
    expect(root.querySelectorAll(`${tag} fc-stats-extraction-status`)).toHaveLength(1);
    expect(texts(`${tag} h2`)).toEqual([title]);
    expect(root.querySelectorAll(`${tag} fc-stats-guide`)).toHaveLength(1);
    expect(root.querySelector(`${tag} fc-stats-guide`)!.getAttribute('guide')).toBe(guide);
    card('fc-stats-extraction-status button')!.click();
    await settle();
    expect(card('.cancelled')).not.toBeNull();
    card('.cancelled button')!.click();
    await settle();
    sent(view)[0]!.flush(JSON.stringify({ error: { code: 'STATS_TOO_HEAVY', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    expect(card('.state')!.textContent).toContain('STATS.ERROR.TOO_HEAVY');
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
      statsStreamText(viewAnswer(view, { sales: 'many' }, {}, {})),
      statsStreamText(statsAnswer({})),
    ];
    for (const answer of answers) {
      const page = await open(BASE);
      page.sent(view)[0]!.flush(answer);
      await page.settle();
      expect(page.root.querySelector(`${tag} fc-empty-state`), answer).not.toBeNull();
      expect(page.root.querySelector(`${tag} table`), answer).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('asks nothing while the filters have no period to send', async () => {
    const { sent, root } = await open(`${BASE}&period=custom`);
    expect(sent(view)).toEqual([]);
    expect(root.querySelector(`${tag} fc-empty-state`)).toBeNull();
  });
});

describe('the stopped products', () => {
  const TAG = 'fc-stats-stopped-products';

  it('writes the days of the previous period, the three figures and a line for each product', async () => {
    const { answerCard, rows, texts, root } = await open(BASE);
    await answerCard('stoppedProducts', stoppedProductsResult());
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.STOPPED_PRODUCTS.NOTE {"days":"STATS.COMPARISON.RANGE {\\"from\\":\\"01/10\\",\\"to\\":\\"30/10\\"}"}',
    ]);
    expect(texts(`${TAG} .figures div`)).toEqual([
      'STATS.STOPPED_PRODUCTS.STOPPED2',
      'STATS.STOPPED_PRODUCTS.WAS_SELLING70,00 €',
      'STATS.STOPPED_PRODUCTS.SOLD_PRODUCTS5',
    ]);
    expect(texts(`${TAG} thead th`)).toEqual([
      'STATS.COLUMN.product',
      'STATS.STOPPED_PRODUCTS.REVENUE',
      'STATS.STOPPED_PRODUCTS.QUANTITY',
      'STATS.STOPPED_PRODUCTS.SALES',
      'STATS.STOPPED_PRODUCTS.LAST',
    ]);
    expect(root.querySelectorAll(`${TAG} thead th[scope=col]`)).toHaveLength(5);
    expect(root.querySelectorAll(`${TAG} tbody th[scope=row]`)).toHaveLength(2);
    expect(rows(TAG)).toEqual([
      ['Cornetto C2', '60,00 €', '40,5', '12', '28/10'],
      ['p9', '10,00 €', '2', '1', '–'],
    ]);
    expect(texts(`${TAG} .note`)).toHaveLength(1);
  });

  it('says when only the first 200 products are listed', async () => {
    const { answerCard, texts } = await open(BASE);
    await answerCard('stoppedProducts', stoppedProductsResult({ truncated: true }));
    expect(texts(`${TAG} .note`).at(-1)).toBe('STATS.STOPPED_PRODUCTS.TRUNCATED');
  });

  it('says "no stopped product" when every product kept selling, and why when the view has nothing', async () => {
    const none = await open(BASE);
    await none.answerCard(
      'stoppedProducts',
      stoppedProductsResult({ products: [], totals: { products: 0, previousRevenue: 0 } }),
    );
    expect(none.texts(`${TAG} fc-empty-state`)[0]).toContain('STATS.STOPPED_PRODUCTS.EMPTY');
    expect(none.texts(`${TAG} fc-empty-state`)[0]).not.toContain('NO_HISTORY');
    TestBed.resetTestingModule();
    const nothing = await open(BASE);
    await nothing.answerCard('stoppedProducts', null);
    expect(nothing.texts(`${TAG} fc-empty-state`)[0]).toContain(
      'STATS.STOPPED_PRODUCTS.EMPTY_NO_HISTORY',
    );
  });
});

describe('the categories that sell together', () => {
  const TAG = 'fc-stats-category-attach';

  it('draws the matrix of the shares, the sales of each category at its end and the strongest pairs', async () => {
    const { answerCard, rows, texts, root } = await open(BASE);
    await answerCard('categoryAttach', categoryAttachResult());
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.CATEGORY_ATTACH.NOTE {"sales":"100","min":"5"}',
    ]);
    expect(texts(`${TAG} fc-stats-matrix thead th`)).toEqual([
      'STATS.CATEGORY_ATTACH.CORNER',
      'Bibite',
      'Cibo',
      'STATS.CATEGORY.NONE',
      'STATS.CATEGORY_ATTACH.SALES',
    ]);
    expect(rows(`${TAG} fc-stats-matrix`)).toEqual([
      ['Bibite', '–', '50%', '0%', '6060%'],
      ['Cibo', '60%', '–', '20%', '5050%'],
      ['STATS.CATEGORY.NONE', '0%', '100%', '–', '1010%'],
    ]);
    const levels = [...root.querySelectorAll<HTMLElement>(`${TAG} td.heat`)].map((cell) =>
      cell.style.getPropertyValue('--level'),
    );
    expect(levels).toEqual(['0.5', '0', '0.6', '0.2', '0', '1']);
    expect(texts(`${TAG} h3`)).toEqual(['STATS.CATEGORY_ATTACH.PAIRS']);
    expect(texts(`${TAG} h3 ~ .scroll thead th`)).toEqual([
      'STATS.CATEGORY_ATTACH.FROM',
      'STATS.CATEGORY_ATTACH.TO',
      'STATS.CATEGORY_ATTACH.TOGETHER',
      'STATS.CATEGORY_ATTACH.ATTACH',
      'STATS.CATEGORY_ATTACH.LIFT',
    ]);
    const pairs = [...root.querySelectorAll(`${TAG} h3 ~ .scroll tbody tr`)].map((row) =>
      [...row.children].map((cell) => plain(cell.textContent!)),
    );
    expect(pairs).toEqual([
      ['STATS.CATEGORY.NONE', 'Cibo', '10', '100%', '2,00'],
      ['Cibo', 'Bibite', '30', '60%', '1,00'],
      ['Cibo', 'STATS.CATEGORY.NONE', '10', '20%', '–'],
    ]);
    expect(root.querySelectorAll(`${TAG} h3 ~ .scroll th[scope=col]`)).toHaveLength(5);
    expect(root.querySelectorAll(`${TAG} h3 ~ .scroll th[scope=row]`)).toHaveLength(3);
  });

  it('says when the categories or the pairs were cut, and when no pair reaches the minimum', async () => {
    const { answerCard, texts, root } = await open(BASE);
    await answerCard('categoryAttach', categoryAttachResult({ truncated: true, pairs: [] }));
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.CATEGORY_ATTACH.NOTE {"sales":"100","min":"5"}',
      'STATS.CATEGORY_ATTACH.TRUNCATED',
      'STATS.CATEGORY_ATTACH.NO_PAIRS {"min":5}',
    ]);
    expect(root.querySelectorAll(`${TAG} h3 ~ .scroll`)).toHaveLength(0);
  });

  it('shows the empty state with fewer than two categories', async () => {
    const good = categoryAttachResult();
    const { answerCard, texts, root } = await open(BASE);
    await answerCard(
      'categoryAttach',
      categoryAttachResult({
        categories: [good.categories[0]!],
        cells: [[null]],
        pairs: [],
      }),
    );
    expect(texts(`${TAG} fc-empty-state`)[0]).toContain('STATS.CATEGORY_ATTACH.EMPTY');
    expect(root.querySelector(`${TAG} fc-stats-matrix`)).toBeNull();
  });
});

describe('the products sold together', () => {
  const TAG = 'fc-stats-product-pairs';

  it('draws a line for each pair with the sales together, the support, the two confidences and the lift', async () => {
    const { answerCard, rows, texts, root } = await open(BASE);
    const good = productPairsResult();
    // A pair whose first product has no code.
    await answerCard('productPairs', {
      ...good,
      pairs: [...good.pairs, { ...good.pairs[0]!, a: { ...good.pairs[0]!.b, sales: 90 } }],
    });
    expect(texts(`${TAG} .note`)).toEqual([
      'STATS.PRODUCT_PAIRS.NOTE {"sales":"200","products":"40","min":"5"}',
    ]);
    expect(texts(`${TAG} thead th`)).toEqual([
      'STATS.PRODUCT_PAIRS.PRODUCT_A',
      'STATS.PRODUCT_PAIRS.PRODUCT_B',
      'STATS.PRODUCT_PAIRS.TOGETHER',
      'STATS.PRODUCT_PAIRS.SUPPORT',
      'STATS.PRODUCT_PAIRS.CONFIDENCE_AB',
      'STATS.PRODUCT_PAIRS.CONFIDENCE_BA',
      'STATS.PRODUCT_PAIRS.LIFT',
    ]);
    expect(root.querySelectorAll(`${TAG} thead th[scope=col]`)).toHaveLength(7);
    expect(root.querySelectorAll(`${TAG} tbody th[scope=row]`)).toHaveLength(3);
    expect(rows(TAG)).toEqual([
      ['Caffè C1', 'Cornetto', '30', '15%', '37,5%', '50%', '1,25'],
      ['Caffè C1', 'p7 X9', '6', '3%', '7,5%', '30%', '0,75'],
      ['Cornetto', 'Cornetto', '30', '15%', '37,5%', '50%', '1,25'],
    ]);
  });

  it('says when the pairs were cut', async () => {
    const { answerCard, texts } = await open(BASE);
    await answerCard('productPairs', productPairsResult({ truncated: true }));
    expect(texts(`${TAG} .note`).at(-1)).toBe('STATS.PRODUCT_PAIRS.TRUNCATED');
  });

  it('says that no pair reaches the minimum', async () => {
    const { answerCard, texts } = await open(BASE);
    await answerCard('productPairs', productPairsResult({ pairs: [] }));
    expect(texts(`${TAG} fc-empty-state`)[0]).toContain('STATS.PRODUCT_PAIRS.EMPTY {"min":"5"}');
  });
});
