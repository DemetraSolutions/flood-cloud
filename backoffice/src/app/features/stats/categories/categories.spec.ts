import { EMPTY } from 'rxjs';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest } from '../../../../testing/api';
import {
  answerProductCards,
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import {
  ABC_VIEWS,
  CATEGORIES_VIEWS,
  categoriesTabOf,
  DEPARTMENTS_FILTERS,
} from './categories-views';

const BASE = `/groups/${STATS_GROUP}/stats/categories`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;
const C1 = '665f1c2e9b1d4a0012ab3501';
const C2 = '665f1c2e9b1d4a0012ab3502';

const node = (id: string, name: string, children: unknown[] = []) => ({
  id,
  name,
  parentId: null,
  position: null,
  enabled: true,
  children,
});
const TREE = [node(C1, 'Bibite', [node(C2, 'Caffè')])];

async function openPage(url: string, options: { compress?: boolean; tree?: 'fail' } = {}) {
  const page = await open(url);
  if (options.tree === 'fail') {
    failRequest(backend(), `/v1/groups/${STATS_GROUP}/product-categories/tree`, 'FORBIDDEN');
  } else {
    backend().expectOne(TREE_URL).flush({ data: TREE });
  }
  backend()
    .expectOne(GROUP_URL)
    .flush({ data: { statsSettings: { compressProductsCategories: options.compress ?? false } } });
  await page.settle();
  return page;
}

const bodyOf = (request: { request: { body: unknown } }) =>
  request.request.body as { filters?: unknown; queries: { id: string }[] };

describe('Categories', () => {
  afterEach(() => {
    answerProductCards();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the categories', async () => {
    const { root, request } = await openPage(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.CATEGORIES.TAB.categories',
      'STATS.CATEGORIES.TAB.products',
      'STATS.CATEGORIES.TAB.abc',
      'STATS.CATEGORIES.TAB.margins',
      'STATS.CATEGORIES.TAB.growth',
      'STATS.CATEGORIES.TAB.kind',
      'STATS.CATEGORIES.TAB.departments',
      'STATS.CATEGORIES.TAB.baskets',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.CATEGORIES.TAB.categories',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    expect(root.querySelector('fc-stats-categories fc-select')).toBeNull();
    const sent = request();
    expect(bodyOf(sent)).toMatchObject({ queries: CATEGORIES_VIEWS.categories.queries });
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the tree of the catalog with the values by id, the charts on the first level and the totals of the roots', async () => {
    const { answer, section, root } = await openPage(BASE);
    await answer(
      statsAnswer({
        topQuantity: statsResult([{ rootCategory: C1, rootCategoryLabel: 'Bibite', quantity: 5 }]),
        topRevenue: statsResult([{ rootCategory: null, lineRevenue: 2 }]),
        tree: statsResult(
          [
            { category: C1, categoryLevel: 0, quantity: 5, lineRevenue: 20 },
            { category: C2, categoryLevel: 1, quantity: 2, lineRevenue: 8 },
            { category: '665f1c2e9b1d4a0012ab3599', categoryLevel: 0, quantity: 1, lineRevenue: 3 },
            { category: null, quantity: 1, lineRevenue: 2 },
          ],
          { quantity: 7, lineRevenue: 25 },
        ),
      }),
    );
    expect(
      section('STATS.SECTION.CATEGORIES_BY_QUANTITY').querySelector('fc-chart'),
    ).not.toBeNull();
    expect(section('STATS.SECTION.CATEGORIES_BY_REVENUE').querySelector('fc-chart')).not.toBeNull();
    const tree = section('STATS.SECTION.CATEGORY_TREE');
    expect(tree.querySelector('.note')!.textContent).toBe('STATS.SECTION.CATEGORY_TREE_NOTE');
    expect(
      [...tree.querySelectorAll('tbody tr')].map((row) => [
        row.querySelector('th')!.textContent!.replace(/[▾▸]/, '').trim(),
        ...[...row.querySelectorAll('td')].map((cell) =>
          cell.textContent!.trim().replace(/[\u00a0\u202f]/g, ' '),
        ),
      ]),
    ).toEqual([
      ['Bibite', '5', '4,00 €', '20,00 €'],
      ['Caffè', '2', '4,00 €', '8,00 €'],
      ['STATS.CATEGORY.DELETED', '1', '3,00 €', '3,00 €'],
      ['STATS.CATEGORY.NONE', '1', '2,00 €', '2,00 €'],
    ]);
    expect(
      [...tree.querySelectorAll('tfoot td')].map((cell) =>
        cell.textContent!.trim().replace(/[\u00a0\u202f]/g, ' '),
      ),
    ).toEqual(['7', '3,57 €', '25,00 €']);
    expect(
      root.querySelector('fc-stats-category-tree button.toggle')!.getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('starts with the tree closed when the group compresses its categories', async () => {
    const { answer, section } = await openPage(BASE, { compress: true });
    await answer(
      statsAnswer({
        tree: statsResult([{ category: C1, categoryLevel: 0, quantity: 5, lineRevenue: 20 }]),
      }),
    );
    expect(section('STATS.SECTION.CATEGORY_TREE').querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('opens the products of a category from its name, sending the filter on that category', async () => {
    const { answer, section, request, settle, root } = await openPage(BASE);
    await answer(
      statsAnswer({
        tree: statsResult([{ category: C1, categoryLevel: 0, quantity: 5, lineRevenue: 20 }]),
      }),
    );
    section('STATS.SECTION.CATEGORY_TREE').querySelector<HTMLButtonElement>('tbody .link')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&tab=products&category=${C1}`);
    const sent = request();
    expect(bodyOf(sent).filters).toEqual({ categories: [C1] });
    expect(bodyOf(sent).queries.map((query) => query.id)).toEqual([
      'topQuantity',
      'topRevenue',
      'products',
    ]);
    expect(root.querySelector('fc-stats-categories fc-select select')).toBeInstanceOf(
      HTMLSelectElement,
    );
    expect(
      (root.querySelector('fc-stats-categories fc-select select') as HTMLSelectElement).value,
    ).toBe(C1);
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('lists the categories of the catalog indented by level to limit the products to one of them or to none', async () => {
    const { answer, root, request, settle } = await openPage(`${BASE}?tab=products`);
    await answer(statsAnswer({}));
    const select = root.querySelector('fc-stats-categories fc-select select') as HTMLSelectElement;
    expect([...select.options].map((option) => [option.value, option.textContent!.trim()])).toEqual(
      [
        ['', 'STATS.CATEGORIES.ALL'],
        [C1, 'Bibite'],
        [C2, 'Caffè'],
      ],
    );
    expect(select.options[2].textContent).toContain(' ');
    select.value = C2;
    select.dispatchEvent(new Event('change'));
    await settle();
    let sent = request();
    expect(bodyOf(sent).filters).toEqual({ categories: [C2] });
    sent.flush(statsStreamText(statsAnswer({})));
    await settle();
    select.value = '';
    select.dispatchEvent(new Event('change'));
    await settle();
    sent = request();
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    expect(TestBed.inject(Router).url).toBe(`${BASE}?tab=products&vs=off`);
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('changes tab from the tab list, in the URL', async () => {
    const { answer, root, request, settle } = await openPage(BASE);
    await answer(statsAnswer({}));
    root.querySelectorAll<HTMLElement>('[role=tab]')[5].click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&tab=kind`);
    request().flush(statsStreamText(statsAnswer({})));
  });

  it('ignores a category of the URL that is not an id', async () => {
    const { request } = await openPage(`${BASE}?tab=products&category=bibite`);
    const sent = request();
    expect(bodyOf(sent)).not.toHaveProperty('filters');
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the products with code, average and margins, the dash and the partial mark included, the totals and the top 10', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=products`);
    await answer(
      statsAnswer({
        topQuantity: statsResult([{ product: 'a', productName: 'Caffè', quantity: 4 }]),
        topRevenue: statsResult([{ product: 'a', productName: 'Caffè', lineRevenue: 8 }]),
        products: statsResult(
          [
            {
              product: 'a',
              productCode: '001',
              productName: 'Caffè',
              quantity: 4,
              lineRevenue: 8,
              lineNet: 7,
              marginAverage: 3.5,
              lineNetWithAverageCost: 7,
              marginSimple: 1,
              lineNetWithSimpleCost: 3.5,
            },
            {
              product: 'b',
              productCode: '002',
              productName: 'Tè',
              quantity: 1,
              lineRevenue: 2,
              lineNet: 2,
            },
          ],
          {
            quantity: 5,
            lineRevenue: 10,
            lineNet: 9,
            marginAverage: 3.5,
            lineNetWithAverageCost: 7,
            marginSimple: 1,
            lineNetWithSimpleCost: 3.5,
          },
        ),
      }),
    );
    expect(section('STATS.SECTION.PRODUCTS_BY_QUANTITY').querySelector('fc-chart')).not.toBeNull();
    expect(section('STATS.SECTION.PRODUCTS_BY_REVENUE').querySelector('fc-chart')).not.toBeNull();
    const table = section('STATS.SECTION.PRODUCTS');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.PRODUCTS_NOTE');
    expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent)).toEqual([
      'STATS.COLUMN.productCode',
      'STATS.COLUMN.product',
      'STATS.COLUMN.quantity',
      'STATS.COLUMN.averagePrice',
      'STATS.COLUMN.lineRevenue',
      'STATS.COLUMN.mainShare',
      'STATS.COLUMN.lineNet',
      'STATS.COLUMN.marginAverage',
      'STATS.COLUMN.marginAveragePct',
      'STATS.COLUMN.marginSimple',
      'STATS.COLUMN.marginSimplePct',
    ]);
    expect(cells(table)).toEqual([
      [
        '001',
        'Caffè',
        '4',
        '2,00 €',
        '8,00 €',
        '80%',
        '7,00 €',
        '3,50 €',
        '50%',
        '1,00 € (STATS.PARTIAL)',
        '28,6%',
      ],
      ['002', 'Tè', '1', '2,00 €', '2,00 €', '20%', '2,00 €', '–', '–', '–', '–'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([
      [
        'STATS.TOTAL',
        '',
        '5',
        '2,00 €',
        '10,00 €',
        '100%',
        '9,00 €',
        '3,50 € (STATS.PARTIAL)',
        '50%',
        '1,00 € (STATS.PARTIAL)',
        '28,6%',
      ],
    ]);
  });

  it('draws the sold by kind with its chart and the average', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=kind`);
    await answer(
      statsAnswer({
        kind: statsResult(
          [
            { productKind: 'food', quantity: 3, lineRevenue: 15 },
            { productKind: 'other', quantity: 1, lineRevenue: 1 },
          ],
          { quantity: 4, lineRevenue: 16 },
        ),
      }),
    );
    const table = section('STATS.SECTION.BY_KIND');
    expect(table.querySelector('fc-chart')).not.toBeNull();
    expect(cells(table)).toEqual([
      ['STATS.CODE.productKind.food', '3', '5,00 €', '15,00 €', '93,8%'],
      ['STATS.CODE.productKind.other', '1', '1,00 €', '1,00 €', '6,3%'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([['STATS.TOTAL', '4', '4,00 €', '16,00 €', '100%']]);
  });

  it('asks the departments for the lines of the products with a free price only', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=departments`);
    await answer(
      statsAnswer({
        departments: statsResult([{ department: null, quantity: 2, lineRevenue: 9 }], {
          quantity: 2,
          lineRevenue: 9,
        }),
      }),
    );
    expect(cells(section('STATS.SECTION.BY_DEPARTMENT'))).toEqual([
      ['STATS.DEPARTMENT.NONE', '2', '9,00 €', '100%'],
    ]);
  });

  it('sends the departments filter in the request', async () => {
    const { request } = await openPage(`${BASE}?tab=departments`);
    const sent = request();
    expect(bodyOf(sent).filters).toEqual(DEPARTMENTS_FILTERS);
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('lists the roots the statistics name when the user cannot read the catalog', async () => {
    const { answer, section, root } = await openPage(BASE, { tree: 'fail' });
    await answer(
      statsAnswer({
        tree: statsResult(
          [
            {
              category: C1,
              categoryLabel: 'Bibite',
              categoryLevel: 0,
              quantity: 5,
              lineRevenue: 20,
            },
            { category: C2, categoryLabel: 'Caffè', categoryLevel: 1, quantity: 2, lineRevenue: 8 },
          ],
          {},
        ),
      }),
    );
    expect(section('STATS.SECTION.CATEGORY_TREE').querySelectorAll('tbody tr')).toHaveLength(1);
    expect(root.querySelector('fc-stats-category-tree button.toggle')).toBeNull();
  });

  it('exports the tree as the flat table of its query', async () => {
    const download = vi.fn(() => EMPTY);
    const { answer, root, settle } = await (async () => {
      const page = await open(BASE, [{ provide: StatsExportApi, useValue: { download } }]);
      backend().expectOne(TREE_URL).flush({ data: TREE });
      backend()
        .expectOne(GROUP_URL)
        .flush({ data: { statsSettings: { compressProductsCategories: false } } });
      await page.settle();
      return page;
    })();
    await answer(statsAnswer({}));
    root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
    await settle();
    root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[1].click();
    await settle();
    const [, sent] = download.mock.calls[0] as unknown as [
      string,
      { report: { sections: { query: string; columns: { key: string }[] }[] } },
    ];
    // The treemap is only on the page: the file has the tree and the margins by root category.
    expect(sent.report.sections.map((section) => section.query)).toEqual([
      'topQuantity',
      'topRevenue',
      'tree',
      'rootMargins',
    ]);
    expect(sent.report.sections[2].columns.map((column) => column.key)).toEqual([
      'category',
      'quantity',
      'averagePrice',
      'lineRevenue',
    ]);
    expect(sent.report.sections[3].columns.map((column) => column.key)).toEqual([
      'rootCategory',
      'lineRevenue',
      'lineNet',
      'marginAverage',
      'marginAveragePct',
    ]);
  });
});

describe('CATEGORIES_VIEWS', () => {
  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      categories: {
        topQuantity: 'categories.categoriesByQuantity',
        topRevenue: 'categories.categoriesByRevenue',
        treemap: 'categories.treemap',
        tree: 'categories.tree',
        rootMargins: 'categories.rootMargins',
      },
      products: {
        topQuantity: 'categories.productsByQuantity',
        topRevenue: 'categories.productsByRevenue',
        products: 'categories.products',
      },
      abc: { abc: 'categories.abc' },
      margins: { margins: 'categories.margins' },
      growth: { growth: 'categories.growth' },
      kind: { kind: 'categories.kind' },
      departments: { departments: 'categories.departments' },
      // The cards of the baskets are components of their own, with their guide each.
      baskets: {},
    };
    for (const [tab, view] of Object.entries(CATEGORIES_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
    // The ABC analysis has one view per measure it classes by: the same guide for each.
    for (const view of Object.values(ABC_VIEWS)) {
      expect(view.sections.map((section) => section.guide)).toEqual(['categories.abc']);
    }
  });
});

describe('categoriesTabOf', () => {
  it('knows the tabs and falls back to the categories', () => {
    expect(categoriesTabOf('kind')).toBe('kind');
    expect(categoriesTabOf('unknown')).toBe('categories');
    expect(categoriesTabOf(undefined)).toBe('categories');
  });
});
