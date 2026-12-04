import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { API, backend, failRequest } from '../../../../testing/api';
import {
  cardControl,
  compareAnswer,
  compareResult,
  compareRow,
  openStats,
  plainText,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  tableCells,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { Guide } from '../stats-guides';
import { ABC_VIEWS, categoriesViewOf } from './categories-views';

const BASE = `/groups/${STATS_GROUP}/stats/categories`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;
const [C1, C2, C3, C4] = ['01', '02', '03', '04'].map((end) => `665f1c2e9b1d4a0012ab35${end}`);

const node = (id: string, name: string, children: unknown[] = []) => ({
  id,
  name,
  parentId: null,
  position: null,
  enabled: true,
  children,
});
const TREE = [node(C1, 'Bibite', [node(C2, 'Caffè')]), node(C3, 'Dolci', [node(C4, 'Torte')])];

/** Opens the page and answers what it reads besides the statistics: the catalog and the group. */
async function open(
  url: string,
  options: {
    tree?: 'fail';
    providers?: Parameters<typeof openStats>[1];
    guides?: readonly Guide[];
  } = {},
) {
  const page = await openStats(url, {
    ...options.providers,
    ...(options.guides === undefined ? {} : { guides: options.guides }),
  });
  if (options.tree === 'fail') {
    failRequest(backend(), `/v1/groups/${STATS_GROUP}/product-categories/tree`, 'FORBIDDEN');
  } else {
    backend().expectOne(TREE_URL).flush({ data: TREE });
  }
  backend()
    .expectOne(GROUP_URL)
    .flush({ data: { statsSettings: { compressProductsCategories: false } } });
  await page.settle();
  return {
    ...page,
    plain: () => backend().expectOne(STATS_QUERY_URL),
    compare: () => backend().expectOne(STATS_COMPARE_URL),
    async answer(body: Parameters<typeof statsAnswer>[0]) {
      backend()
        .expectOne(STATS_QUERY_URL)
        .flush(statsStreamText(statsAnswer(body)));
      await page.settle();
    },
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
    async pick(label: string, value: string) {
      const select = cardControl(page.root, label)!;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await page.settle();
    },
    url: () => TestBed.inject(Router).url,
  };
}

type Page = Awaited<ReturnType<typeof open>>;

/** A card of the page, by its title. */
function cardOf(root: HTMLElement, title: string): HTMLElement {
  return [...root.querySelectorAll<HTMLElement>('fc-widget-card')].find(
    (card) => card.querySelector('h2')!.textContent === title,
  )!;
}

/** The texts of the cells of the rows of a table. */
const rowsOf = (table: Element, part: 'tbody' | 'tfoot' = 'tbody') =>
  [...table.querySelectorAll(`${part} tr`)].map((row) =>
    [...row.children].map((cell) => plainText(cell.textContent!.trim())),
  );

/** The rows of the data table of a chart. */
const chartRows = (block: Element) => rowsOf(block.querySelector('fc-chart table')!);

const body = (request: { request: { body: unknown } }) =>
  request.request.body as { queries: { id: string }[] };

const product = (code: string, figures: Record<string, number | null>) => ({
  product: code,
  productCode: `#${code}`,
  productName: `Product ${code}`,
  ...figures,
});

/** The last option the chart of a block was drawn with. */
const lastOption = (page: Page) => page.charts.options.at(-1) as Record<string, any>;

describe('Categories: treemap and margins by root category', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const answerTree = (page: Page) =>
    page.answer({
      tree: statsResult(
        [
          { category: C1, categoryLevel: 0, quantity: 5, lineRevenue: 20 },
          { category: C2, categoryLevel: 1, quantity: 2, lineRevenue: 8 },
          // Nothing sold: not drawn, and neither is what is below it.
          { category: C3, categoryLevel: 0, quantity: 0, lineRevenue: 0 },
          { category: '665f1c2e9b1d4a0012ab3599', categoryLevel: 0, quantity: 1, lineRevenue: 3 },
          { category: '665f1c2e9b1d4a0012ab3598', quantity: 0, lineRevenue: 0 },
          { category: '665f1c2e9b1d4a0012ab3597', categoryLevel: 0, quantity: 0 },
          { category: null, quantity: 1, lineRevenue: 2 },
        ],
        { quantity: 8, lineRevenue: 25 },
      ),
    });

  it('draws the categories as a treemap sized by the sold with the hierarchy of the catalog, and the same numbers in its table', async () => {
    const page = await open(`${BASE}`);
    await answerTree(page);
    const block = page.section('STATS.SECTION.CATEGORY_TREEMAP');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.CATEGORY_TREEMAP_NOTE');
    expect(chartRows(block)).toEqual([
      ['Bibite', '20,00 €'],
      ['Bibite › Caffè', '8,00 €'],
      ['STATS.CATEGORY.DELETED', '3,00 €'],
      ['STATS.CATEGORY.NONE', '2,00 €'],
    ]);
    const [series] = lastOption(page)['series'];
    expect(series.type).toBe('treemap');
    expect(series.data.map((root: any) => root.name)).toEqual([
      'Bibite',
      'STATS.CATEGORY.DELETED',
      'STATS.CATEGORY.NONE',
    ]);
    // Name, sold and share of the total of the first level (20 + 3 + 2 + 0 + 0 = 25).
    expect(plainText(series.data[0].label.formatter())).toBe('Bibite\n20,00 € · 80%');
    expect(plainText(series.data[0].children[0].label.formatter())).toBe('Caffè\n8,00 € · 32%');
  });

  it('draws the roots the statistics name when the catalog cannot be read', async () => {
    const page = await open(BASE, { tree: 'fail' });
    await page.answer({
      tree: statsResult(
        [
          { category: C1, categoryLabel: 'Bibite', categoryLevel: 0, quantity: 5, lineRevenue: 20 },
          { category: C2, categoryLevel: 1, quantity: 2, lineRevenue: 8 },
          // No level and no name: a root without a name.
          { category: C3, quantity: 1, lineRevenue: 5 },
        ],
        { lineRevenue: 25 },
      ),
    });
    expect(chartRows(page.section('STATS.SECTION.CATEGORY_TREEMAP'))).toEqual([
      ['Bibite', '20,00 €'],
      ['PRODUCT_CATEGORIES.NO_NAME', '5,00 €'],
    ]);
  });

  it('has no share to write when the first level adds up to nothing', async () => {
    const page = await open(BASE);
    await page.answer({
      tree: statsResult([
        { category: C1, categoryLevel: 0, quantity: 1, lineRevenue: 10 },
        { category: '665f1c2e9b1d4a0012ab3599', categoryLevel: 0, quantity: 1, lineRevenue: -10 },
      ]),
    });
    expect(plainText(lastOption(page)['series'][0].data[0].label.formatter())).toBe(
      'Bibite\n10,00 € · –',
    );
  });

  it('draws nothing when nothing was sold', async () => {
    const page = await open(BASE);
    await page.answer({
      tree: statsResult([{ category: C1, categoryLevel: 0, quantity: 0, lineRevenue: -4 }]),
    });
    expect(
      page.section('STATS.SECTION.CATEGORY_TREEMAP').querySelector('fc-chart table'),
    ).toBeNull();
  });

  it('tells the margins by root category, with the partial mark, the dash and the marginality of the average cost', async () => {
    const page = await open(BASE);
    await page.answer({
      rootMargins: statsResult(
        [
          {
            rootCategory: C1,
            rootCategoryLabel: 'Bibite',
            lineRevenue: 100,
            lineNet: 90,
            marginAverage: 30,
            lineNetWithAverageCost: 60,
          },
          {
            rootCategory: C3,
            rootCategoryLabel: 'Dolci',
            lineRevenue: 50,
            lineNet: 45,
            marginAverage: 18,
            lineNetWithAverageCost: 45,
          },
          { rootCategory: null, lineRevenue: 10, lineNet: 9, lineNetWithAverageCost: 0 },
        ],
        { lineRevenue: 160, lineNet: 144, marginAverage: 48, lineNetWithAverageCost: 105 },
      ),
    });
    const table = page.section('STATS.SECTION.ROOT_MARGINS');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.ROOT_MARGINS_NOTE');
    expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'STATS.COLUMN.rootCategory',
      'STATS.COLUMN.lineRevenue',
      'STATS.COLUMN.mainShare',
      'STATS.COLUMN.lineNet',
      'STATS.COLUMN.marginAverage',
      'STATS.COLUMN.marginAveragePct',
    ]);
    expect(tableCells(table)).toEqual([
      ['Bibite', '100,00 €', '62,5%', '90,00 €', '30,00 € (STATS.PARTIAL)', '50%'],
      ['Dolci', '50,00 €', '31,3%', '45,00 €', '18,00 €', '40%'],
      ['STATS.CATEGORY.NONE', '10,00 €', '6,3%', '9,00 €', '–', '–'],
    ]);
    expect(tableCells(table, 'tfoot')).toEqual([
      ['STATS.TOTAL', '160,00 €', '100%', '144,00 €', '48,00 € (STATS.PARTIAL)', '45,7%'],
    ]);
  });
});

describe('Categories: ABC tab', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  /** Three products and the row of the others: 70, 15, 10 and 5 of 100. */
  const ANSWER = {
    abc: statsResult(
      [
        product('p2', { lineRevenue: 15 }),
        product('p1', { lineRevenue: 70 }),
        product('p3', { lineRevenue: 10 }),
        { product: '__others__', lineRevenue: 5 },
      ],
      { lineRevenue: 100 },
      true,
    ),
  };

  it('asks only for the products sorted by the measure, the plain query even when the comparison is on, and does not offer the comparison', async () => {
    const page = await open(`${BASE}?tab=abc&vs=`);
    const sent = page.plain();
    expect(sent.request.body).toMatchObject({
      queries: [
        {
          id: 'abc',
          measures: ['lineRevenue'],
          dimensions: ['product'],
          limit: 1000,
          sort: { measure: 'lineRevenue', direction: 'desc' },
        },
      ],
    });
    backend().expectNone(STATS_COMPARE_URL);
    expect(page.root.textContent).not.toContain('STATS.FILTER.COMPARE');
    sent.flush(statsStreamText(statsAnswer({})));
    await page.settle();
    // Nothing to class: no figures, a table with its empty state.
    expect(page.root.querySelector('fc-stats-abc dl')).toBeNull();
    expect(page.root.querySelector('fc-stats-abc fc-empty-state')).not.toBeNull();
  });

  it('classes the products on the cumulative share, with the figures of each class, the others row in the class C and the note on the cut', async () => {
    const page = await open(`${BASE}?tab=abc`);
    await page.answer(ANSWER);
    const block = page.section('STATS.SECTION.ABC');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.ABC_NOTE');
    expect(
      [...block.querySelectorAll('.figure')].map((figure) =>
        [...figure.children].map((child) => plainText(child.textContent!.trim())),
      ),
    ).toEqual([
      [
        'STATS.ABC.CLASS.A',
        'STATS.ABC.PRODUCTS {"count":"2"}',
        'STATS.ABC.SHARES {"products":"66,7%","measure":"85%","name":"stats.abc.measure.revenue"}',
      ],
      [
        'STATS.ABC.CLASS.B',
        'STATS.ABC.PRODUCTS {"count":"1"}',
        'STATS.ABC.SHARES {"products":"33,3%","measure":"10%","name":"stats.abc.measure.revenue"}',
      ],
      [
        'STATS.ABC.CLASS.C',
        'STATS.ABC.PRODUCTS {"count":"0"}',
        'STATS.ABC.SHARES {"products":"0%","measure":"5%","name":"stats.abc.measure.revenue"}',
      ],
    ]);
    expect(block.textContent).toContain('STATS.ABC.TRUNCATED');
    expect(block.textContent).not.toContain('STATS.ABC.EXCLUDED');
    expect(block.textContent).not.toContain('STATS.ABC.NEGATIVES');
    expect(rowsOf(block.querySelector('fc-stats-table')!)).toEqual([
      ['#p1', 'Product p1', '70,00 €', '70%', '70%', 'A'],
      ['#p2', 'Product p2', '15,00 €', '15%', '85%', 'A'],
      ['#p3', 'Product p3', '10,00 €', '10%', '95%', 'B'],
      ['', 'STATS.OTHERS', '5,00 €', '5%', '100%', 'C'],
    ]);
  });

  it('draws the Pareto chart: the bars of the products, the cumulative line and the thresholds of the classes', async () => {
    const page = await open(`${BASE}?tab=abc`);
    await page.answer(ANSWER);
    const block = page.section('STATS.SECTION.ABC');
    // Every product is a bar; what the answer left out closes the line.
    expect(chartRows(block)).toEqual([
      ['Product p1', '70,00 €', '70%'],
      ['Product p2', '15,00 €', '85%'],
      ['Product p3', '10,00 €', '95%'],
      ['STATS.ABC.REST_ONLY {"count":"0"}', '–', '100%'],
    ]);
    const option = lastOption(page);
    expect(option['series'][1]).toMatchObject({ type: 'line', yAxisIndex: 1 });
    expect(
      option['series'][1].markLine.data.map((line: any) => [line.yAxis, line.label.formatter()]),
    ).toEqual([
      [80, 'STATS.ABC.GUIDE {"value":"80%"}'],
      [95, 'STATS.ABC.GUIDE {"value":"95%"}'],
    ]);
  });

  it('draws the first products one by one and the rest as the point that closes the line, counted when the answer was not cut', async () => {
    const page = await open(`${BASE}?tab=abc`);
    const rows = Array.from({ length: 45 }, (_, index) =>
      product(`n${index}`, { lineRevenue: 45 - index }),
    );
    await page.answer({ abc: statsResult(rows, { lineRevenue: 1035 }) });
    const chart = chartRows(page.section('STATS.SECTION.ABC'));
    expect(chart).toHaveLength(41);
    expect(chart[40]).toEqual(['STATS.ABC.REST {"count":"5"}', '–', '100%']);
  });

  it('names the point that closes the line with the products listed when the answer was cut', async () => {
    const page = await open(`${BASE}?tab=abc`);
    const rows = [
      ...Array.from({ length: 41 }, (_, index) =>
        product(`n${index}`, { lineRevenue: 41 - index }),
      ),
      { product: '__others__', lineRevenue: 9 },
    ];
    await page.answer({ abc: statsResult(rows, { lineRevenue: 879 }, true) });
    expect(chartRows(page.section('STATS.SECTION.ABC')).at(-1)![0]).toBe(
      'STATS.ABC.REST_CUT {"count":"1"}',
    );
  });

  it('changes the measure from the picker, in the URL, with its own query', async () => {
    const page = await open(`${BASE}?tab=abc`);
    page.plain().flush(statsStreamText(statsAnswer({})));
    await page.settle();
    const select = cardControl(page.root, 'STATS.ABC.MEASURE_LABEL')!;
    expect([...select.options].map((option) => [option.value, option.textContent!.trim()])).toEqual(
      [
        ['revenue', 'STATS.ABC.MEASURE.revenue'],
        ['quantity', 'STATS.ABC.MEASURE.quantity'],
        ['margin', 'STATS.ABC.MEASURE.margin'],
      ],
    );
    await page.pick('STATS.ABC.MEASURE_LABEL', 'quantity');
    expect(page.url()).toBe(`${BASE}?tab=abc&vs=off&abc=quantity`);
    let sent = page.plain();
    expect(sent.request.body).toMatchObject({
      queries: [{ measures: ['quantity'], sort: { measure: 'quantity', direction: 'desc' } }],
    });
    sent.flush(
      statsStreamText(
        statsAnswer({ abc: statsResult([product('a', { quantity: 2.5 })], { quantity: 2.5 }) }),
      ),
    );
    await page.settle();
    expect(rowsOf(page.root.querySelector('fc-stats-abc fc-stats-table')!)).toEqual([
      ['#a', 'Product a', '2,5', '100%', '100%', 'A'],
    ]);
    await page.pick('STATS.ABC.MEASURE_LABEL', 'margin');
    sent = page.plain();
    expect(sent.request.body).toMatchObject({
      queries: [
        {
          measures: ['marginAverage', 'lineNet', 'lineNetWithAverageCost', 'lineRevenue'],
          sort: { measure: 'marginAverage', direction: 'desc' },
        },
      ],
    });
    sent.flush(statsStreamText(statsAnswer({})));
    await page.settle();
    await page.pick('STATS.ABC.MEASURE_LABEL', 'revenue');
    expect(page.url()).toBe(`${BASE}?tab=abc&vs=off`);
    page.plain().flush(statsStreamText(statsAnswer({})));
  });

  it('reads the margin only of the products with a full cost, lists the negative ones apart and says how many were excluded', async () => {
    const page = await open(`${BASE}?tab=abc&abc=margin`);
    const costed = (code: string, margin: number, net: number) =>
      product(code, {
        lineRevenue: net,
        lineNet: net,
        marginAverage: margin,
        lineNetWithAverageCost: net,
      });
    await page.answer({
      abc: statsResult(
        [
          costed('top', 90, 100),
          costed('low', 10, 50),
          costed('loss', -4, 20),
          product('partial', {
            lineRevenue: 30,
            lineNet: 30,
            marginAverage: 2,
            lineNetWithAverageCost: 5,
          }),
          product('free', {
            lineRevenue: 30,
            lineNet: 30,
            marginAverage: null,
            lineNetWithAverageCost: 0,
          }),
        ],
        { lineRevenue: 230, marginAverage: 98 },
      ),
    });
    const block = page.section('STATS.SECTION.ABC');
    expect(block.textContent).toContain('STATS.ABC.EXCLUDED {"count":2,"share":"26,1%"}');
    expect(block.textContent).toContain('STATS.ABC.NEGATIVES {"count":1}');
    expect(block.textContent).not.toContain('STATS.ABC.TRUNCATED');
    expect(rowsOf(block.querySelector('fc-stats-table')!)).toEqual([
      ['#top', 'Product top', '90,00 €', '90%', '90%', 'A'],
      ['#low', 'Product low', '10,00 €', '10%', '100%', 'B'],
      ['#loss', 'Product loss', '-4,00 €', '–', '–', '—'],
    ]);
  });

  it('shows no share of the sold when the margin answer has no total', async () => {
    const page = await open(`${BASE}?tab=abc&abc=margin`);
    await page.answer({
      abc: statsResult(
        [
          product('a', { lineRevenue: 5, lineNet: 5, marginAverage: 1, lineNetWithAverageCost: 5 }),
          product('b', { lineRevenue: 5 }),
        ],
        {},
      ),
    });
    expect(page.section('STATS.SECTION.ABC').textContent).toContain(
      'STATS.ABC.EXCLUDED {"count":1,"share":"–"}',
    );
  });

  it('writes an empty code for a product that has none', async () => {
    const page = await open(`${BASE}?tab=abc`);
    const { productCode: _code, ...nameless } = product('n', { lineRevenue: 5 });
    await page.answer({ abc: statsResult([nameless], { lineRevenue: 5 }) });
    expect(rowsOf(page.root.querySelector('fc-stats-abc fc-stats-table')!)[0]![0]).toBe('');
  });

  it('ignores an unknown measure of the URL', async () => {
    const page = await open(`${BASE}?tab=abc&abc=nonsense`);
    expect(body(page.plain()).queries).toEqual(ABC_VIEWS.revenue.queries);
  });

  it('has a file of nothing: the export is off', async () => {
    const page = await open(`${BASE}?tab=abc`);
    await page.answer(ANSWER);
    expect(page.root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(
      true,
    );
    expect(categoriesViewOf('abc', 'margin')).toBe(ABC_VIEWS.margin);
  });
});

describe('Categories: margins tab', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const full = (code: string, sold: number, margin: number) =>
    product(code, {
      lineRevenue: sold,
      lineNet: sold,
      marginAverage: margin,
      lineNetWithAverageCost: sold,
    });

  const ANSWER = {
    margins: statsResult(
      [
        full('a', 100, 50),
        full('b', 60, 6),
        product('c', {
          lineRevenue: 40,
          lineNet: 40,
          marginAverage: 4,
          lineNetWithAverageCost: 10,
        }),
      ],
      { lineRevenue: 200 },
    ),
  };

  it('asks only for the products with the bases of the cost, the plain query even when the comparison is on', async () => {
    const page = await open(`${BASE}?tab=margins&vs=`);
    const sent = page.plain();
    expect(sent.request.body).toMatchObject({
      queries: [
        {
          id: 'margins',
          measures: ['lineRevenue', 'lineNet', 'marginAverage', 'lineNetWithAverageCost'],
          dimensions: ['product'],
          limit: 1000,
          sort: { measure: 'lineRevenue', direction: 'desc' },
        },
      ],
    });
    backend().expectNone(STATS_COMPARE_URL);
    expect(page.root.textContent).not.toContain('STATS.FILTER.COMPARE');
    sent.flush(statsStreamText(statsAnswer({})));
    await page.settle();
    expect(page.root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(
      true,
    );
  });

  it('puts the info button of its guide next to the title of each table, when the server has it', async () => {
    const page = await open(`${BASE}?tab=margins`, {
      guides: [
        { id: 'categories.marginsReview', title: 'Da rivedere', text: 'Che cosa è.', related: [] },
        { id: 'categories.marginsRanking', title: 'Per margine', text: 'Che cosa è.', related: [] },
      ],
    });
    await page.answer(ANSWER);
    for (const title of ['STATS.MARGINS.REVIEW', 'STATS.MARGINS.RANKING']) {
      expect(cardOf(page.root, title).querySelector('.info fc-stats-guide button')).not.toBeNull();
    }
  });

  it('plots the products with a full cost by what they sold and their marginality, with the medians as reference lines', async () => {
    const page = await open(`${BASE}?tab=margins`);
    await page.answer(ANSWER);
    const block = page.section('STATS.SECTION.MARGINS');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.MARGINS_NOTE');
    expect(rowsOf(block.querySelector('fc-chart table')!)).toEqual([
      ['Product a', '100,00 €', '50%'],
      ['Product b', '60,00 €', '10%'],
    ]);
    const [series] = lastOption(page)['series'];
    expect(series.type).toBe('scatter');
    expect(
      series.markLine.data.map((line: any) => [
        line.xAxis ?? line.yAxis,
        plainText(line.label.formatter()),
      ]),
    ).toEqual([
      [80, 'STATS.MARGINS.MEDIAN_REVENUE {"value":"80,00 €"}'],
      [0.3, 'STATS.MARGINS.MEDIAN_MARGINALITY {"value":"30%"}'],
    ]);
    // The tooltip says the product, the sold, the marginality and the margin.
    expect(
      plainText(
        lastOption(page)['tooltip'].formatter({
          name: 'Product a',
          value: [100, 0.5],
          dataIndex: 0,
        }),
      ),
    ).toBe(
      '<strong>Product a</strong><br/>STATS.COLUMN.lineRevenue: 100,00 €<br/>STATS.MARGINS.MARGINALITY: 50%<br/>STATS.MARGINS.MARGIN {&quot;value&quot;:&quot;50,00 €&quot;}',
    );
  });

  it('says how many products were left out for a missing or partial cost and what they sold', async () => {
    const page = await open(`${BASE}?tab=margins`);
    await page.answer(ANSWER);
    const note = page.root.querySelector('fc-stats-margins > .note')!;
    expect(plainText(note.textContent!.trim())).toBe(
      'STATS.MARGINS.EXCLUDED {"count":1,"share":"20%"}',
    );
  });

  it('says the others beyond the limit are not counted one by one', async () => {
    const page = await open(`${BASE}?tab=margins`);
    await page.answer({
      margins: statsResult(
        [full('a', 100, 50), { product: '__others__', lineRevenue: 100 }],
        { lineRevenue: 200 },
        true,
      ),
    });
    const note = page.root.querySelector('fc-stats-margins > .note')!.textContent!;
    expect(note).toContain('STATS.MARGINS.EXCLUDED {"count":0,"share":"50%"}');
    expect(note).toContain('STATS.MARGINS.TRUNCATED');
  });

  it('lists the products by margin and the ones to review, the lowest marginality first', async () => {
    const page = await open(`${BASE}?tab=margins`);
    await page.answer(ANSWER);
    const [review, ranking] = [...page.root.querySelectorAll('fc-stats-margins fc-stats-table')];
    expect(
      [...page.root.querySelectorAll('fc-widget-card h2')].map((heading) => heading.textContent),
    ).toEqual(['STATS.SECTION.MARGINS', 'STATS.MARGINS.REVIEW', 'STATS.MARGINS.RANKING']);
    expect(cardOf(page.root, 'STATS.MARGINS.REVIEW').getAttribute('data-span')).toBe('half');
    expect([...review!.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'STATS.COLUMN.productCode',
      'STATS.COLUMN.product',
      'STATS.COLUMN.lineRevenue',
      'STATS.COLUMN.marginAverage',
      'STATS.MARGINS.MARGINALITY',
    ]);
    expect(rowsOf(review!)).toEqual([
      ['#b', 'Product b', '60,00 €', '6,00 €', '10%'],
      ['#a', 'Product a', '100,00 €', '50,00 €', '50%'],
    ]);
    expect(rowsOf(ranking!)).toEqual([
      ['#a', 'Product a', '100,00 €', '50,00 €', '50%'],
      ['#b', 'Product b', '60,00 €', '6,00 €', '10%'],
    ]);
  });

  it('writes an empty code for a product that has none', async () => {
    const page = await open(`${BASE}?tab=margins`);
    const { productCode: _code, ...nameless } = full('d', 20, 10);
    await page.answer({ margins: statsResult([nameless], { lineRevenue: 20 }) });
    expect(rowsOf(page.root.querySelector('fc-stats-margins fc-stats-table')!)[0]![0]).toBe('');
  });

  it('has no reference lines and no share without data', async () => {
    const page = await open(`${BASE}?tab=margins`);
    await page.answer({ margins: statsResult([]) });
    expect(page.root.querySelector('fc-stats-margins fc-chart table')).toBeNull();
    expect(page.root.querySelector('fc-stats-margins > .note')!.textContent).toContain(
      'STATS.MARGINS.EXCLUDED {"count":0,"share":"–"}',
    );
  });
});

describe('Categories: growth tab', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const pair = (code: string, a: number, b: number, presence: 'both' | 'a' | 'b' = 'both') =>
    compareRow(
      { product: code, productName: `Product ${code}`, productCode: `#${code}` },
      { lineRevenue: [a, b], quantity: [a, b] },
      presence,
    );

  const GROWTH_QUERY = {
    id: 'growth',
    measures: ['lineRevenue', 'quantity'],
    dimensions: ['product'],
    limit: 1000,
    sort: { measure: 'lineRevenue', direction: 'desc' },
  };

  const answer = (rows: ReturnType<typeof pair>[], truncated = { a: false, b: false }) =>
    statsStreamText(
      compareAnswer({ growth: compareResult(rows, { lineRevenue: [100, 75] }, truncated) }),
    );

  it('asks nothing while the comparison is off and invites to turn it on, in the URL', async () => {
    const page = await open(`${BASE}?tab=growth`);
    backend().expectNone(STATS_QUERY_URL);
    backend().expectNone(STATS_COMPARE_URL);
    const empty = page.root.querySelector('fc-widget-card fc-empty-state')!;
    expect(empty.textContent).toContain('STATS.GROWTH.OFF_TITLE');
    expect(empty.textContent).toContain('STATS.GROWTH.OFF_MESSAGE');
    expect(page.root.querySelectorAll('fc-widget-card')).toHaveLength(1);
    expect(page.root.querySelector('fc-stats-growth')).toBeNull();
    // The bar still offers it.
    expect(page.root.textContent).toContain('STATS.FILTER.COMPARE');
    empty.querySelector<HTMLButtonElement>('button')!.click();
    await page.settle();
    expect(page.url()).toBe(`${BASE}?tab=growth`);
    const sent = page.compare();
    expect(sent.request.body).toMatchObject({
      a: { reference: 'previous' },
      queries: [GROWTH_QUERY],
    });
    sent.flush(answer([]));
    await page.settle();
    expect(page.root.textContent).not.toContain('STATS.GROWTH.OFF_TITLE');
  });

  it('puts the info button of its guide next to the title of each table, when the server has it', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`, {
      guides: [
        { id: 'categories.growthUp', title: 'In crescita', text: 'Che cosa è.', related: [] },
        { id: 'categories.growthDown', title: 'In calo', text: 'Che cosa è.', related: [] },
      ],
    });
    page.compare().flush(answer([pair('up', 10, 50), pair('down', 50, 10)]));
    await page.settle();
    for (const title of ['STATS.GROWTH.UP_TITLE', 'STATS.GROWTH.DOWN_TITLE']) {
      expect(cardOf(page.root, title).querySelector('.info fc-stats-guide button')).not.toBeNull();
    }
  });

  it('compares with the previous year when the URL says so', async () => {
    const page = await open(`${BASE}?tab=growth&vs=year`);
    expect(page.compare().request.body).toMatchObject({ a: { reference: 'previousYear' } });
    backend().expectNone(STATS_QUERY_URL);
  });

  it('ranks the products by the difference in currency: top ten that grew and top ten that fell, the new ones and the ones no longer sold included', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`);
    page
      .compare()
      .flush(
        answer([
          pair('up', 10, 50),
          pair('new', 0, 20, 'b'),
          pair('flat', 10, 10),
          pair('down', 50, 5),
          pair('gone', 30, 0, 'a'),
          pair('tiny', 100, 99),
          compareRow({ product: '__others__' }, { lineRevenue: [0, 500] }, 'b', true),
        ]),
      );
    await page.settle();
    const block = page.section('STATS.SECTION.GROWTH');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.GROWTH_NOTE');
    expect(block.textContent).not.toContain('STATS.GROWTH.TRUNCATED');
    const [up, down] = [...block.querySelectorAll('fc-stats-table')];
    expect([...up!.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'STATS.COLUMN.product',
      'STATS.GROWTH.REFERENCE',
      'STATS.GROWTH.CURRENT',
      'STATS.GROWTH.DIFFERENCE',
      'STATS.GROWTH.CHANGE',
    ]);
    expect(rowsOf(up!)).toEqual([
      ['Product up', '10,00 €', '50,00 €', '+40,00 €', '▲ +400%'],
      ['Product new', '0,00 €', '20,00 €', '+20,00 €', 'STATS.COMPARISON.NEW'],
    ]);
    expect(rowsOf(down!)).toEqual([
      ['Product down', '50,00 €', '5,00 €', '-45,00 €', '▼ −90%'],
      ['Product gone', '30,00 €', '0,00 €', '-30,00 €', 'STATS.GROWTH.GONE'],
      ['Product tiny', '100,00 €', '99,00 €', '-1,00 €', '▼ −1%'],
    ]);
    // The "no longer sold" mark is bad news, the "new" one is not colored.
    expect(down!.querySelectorAll('tbody td.change')[1]!.getAttribute('data-tone')).toBe('bad');
    expect(up!.querySelectorAll('tbody td.change')[1]!.getAttribute('data-tone')).toBe('none');
    // The chart: green up, red down, in the order of the tables, with the numbers in its table.
    expect(chartRows(block)).toEqual([
      ['Product up', '40,00 €', '–'],
      ['Product new', '20,00 €', '–'],
      ['Product down', '–', '-45,00 €'],
      ['Product gone', '–', '-30,00 €'],
      ['Product tiny', '–', '-1,00 €'],
    ]);
    const option = lastOption(page);
    expect(option['series'].map((one: any) => [one.name, one.itemStyle.color, one.stack])).toEqual([
      ['STATS.GROWTH.UP', expect.any(String), 'total'],
      ['STATS.GROWTH.DOWN', expect.any(String), 'total'],
    ]);
    expect(option['yAxis'].inverse).toBe(true);
  });

  it('says the ranking only covers the first products of each period when a side was cut, and does not know the reference of what is only in B', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`);
    page.compare().flush(answer([pair('new', 0, 20, 'b')], { a: true, b: false }));
    await page.settle();
    const block = page.section('STATS.SECTION.GROWTH');
    expect(block.textContent).toContain('STATS.GROWTH.TRUNCATED');
    expect(rowsOf(block.querySelector('fc-stats-table')!)[0]![4]).toBe('STATS.COMPARISON.UNKNOWN');
  });

  it('also notes a cut of side B, and shows empty tables without products', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`);
    page.compare().flush(answer([], { a: false, b: true }));
    await page.settle();
    const block = page.section('STATS.SECTION.GROWTH');
    expect(block.textContent).toContain('STATS.GROWTH.TRUNCATED');
    expect(block.querySelectorAll('fc-empty-state')).toHaveLength(3);
  });

  it('has no export (the page is the analysis)', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`);
    page.compare().flush(answer([]));
    await page.settle();
    expect(page.root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(
      true,
    );
  });
});

describe('Categories: the tabs', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('runs only the queries of its own tab and keeps the tab in the URL', async () => {
    const page = await open(`${BASE}?tab=products`);
    expect(body(page.plain()).queries.map((query) => query.id)).toEqual([
      'topQuantity',
      'topRevenue',
      'products',
    ]);
    const tabs = [...page.root.querySelectorAll<HTMLElement>('[role=tab]')];
    tabs[3]!.click();
    await page.settle();
    expect(page.url()).toBe(`${BASE}?tab=margins&vs=off`);
    expect(body(page.plain()).queries.map((query) => query.id)).toEqual(['margins']);
    tabs[2]!.click();
    await page.settle();
    expect(page.url()).toBe(`${BASE}?tab=abc&vs=off`);
    expect(body(page.plain()).queries.map((query) => query.id)).toEqual(['abc']);
    tabs[4]!.click();
    await page.settle();
    expect(page.url()).toBe(`${BASE}?tab=growth&vs=off`);
    backend().expectNone(STATS_QUERY_URL);
    tabs[0]!.click();
    await page.settle();
    expect(body(page.plain()).queries.map((query) => query.id)).toEqual([
      'topQuantity',
      'topRevenue',
      'tree',
      'rootMargins',
    ]);
  });

  it('turns the comparison back on for the next tab after leaving one that reads the plain query', async () => {
    const page = await open(`${BASE}?tab=abc&vs=`);
    page.plain().flush(statsStreamText(statsAnswer({})));
    await page.settle();
    page.root.querySelectorAll<HTMLElement>('[role=tab]')[1]!.click();
    await page.settle();
    expect(page.root.textContent).toContain('STATS.FILTER.COMPARE');
    expect(body(page.compare()).queries.map((query) => query.id)).toEqual([
      'topQuantity',
      'topRevenue',
      'products',
    ]);
  });
});

describe('Categories: free-text lines are excluded from the analyses', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it.each(['abc', 'margins'])('sends the filter on the %s tab', async (tab) => {
    const page = await open(`${BASE}?tab=${tab}`);
    expect(page.plain().request.body).toMatchObject({ filters: { freeProduct: 'exclude' } });
  });

  it('sends it on both sides of the comparison of the growth tab', async () => {
    const page = await open(`${BASE}?tab=growth&vs=`);
    expect(page.compare().request.body).toMatchObject({
      a: { filters: { freeProduct: 'exclude' } },
      b: { filters: { freeProduct: 'exclude' } },
    });
  });

  it('does not send it on the other tabs', async () => {
    const page = await open(`${BASE}?tab=products`);
    expect(page.plain().request.body).not.toHaveProperty('filters');
  });
});
