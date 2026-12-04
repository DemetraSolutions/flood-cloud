import { EMPTY } from 'rxjs';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest, failStream } from '../../../../testing/api';
import {
  answerGuides,
  cardControl,
  compareAnswer,
  compareResult,
  compareRow,
  openStatsPage as open,
  plainText as plain,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { GroupFeatures } from '../../../core/groups/group-features';
import { StatsExportApi } from '../stats-export-api';
import { StatsFilters } from '../stats-filters';
import { Tgm } from './tgm';
import { TGM_FILTERS, TGM_VIEWS } from './tgm-views';

const BASE = `/groups/${STATS_GROUP}/stats/tgm`;
const TREE_URL = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
const GROUP_URL = `${API}/v1/groups/${STATS_GROUP}`;
const C1 = '665f1c2e9b1d4a0012ab3501';
const C2 = '665f1c2e9b1d4a0012ab3502';
const FEATURES = {
  provide: GroupFeatures,
  useValue: { isEnabledFor: async () => true, enabledFor: () => true },
};

const node = (id: string, name: string, children: unknown[] = []) => ({
  id,
  name,
  parentId: null,
  position: null,
  enabled: true,
  children,
});
const TREE = [node(C1, 'Tabacchi', [node(C2, 'Sigarette')]), node('c9', 'Bar')];

async function openPage(
  url: string,
  options: { tree?: 'fail' } = {},
  extra: object[] = [],
  guides: Parameters<typeof answerGuides>[0] = [],
) {
  const page = await open(url, [FEATURES, ...extra] as never, guides);
  if (options.tree === 'fail') {
    failRequest(backend(), `/v1/groups/${STATS_GROUP}/product-categories/tree`, 'FORBIDDEN');
  } else {
    backend().expectOne(TREE_URL).flush({ data: TREE });
  }
  backend()
    .expectOne(GROUP_URL)
    .flush({ data: { statsSettings: { compressProductsCategories: false } } });
  await page.settle();
  return page;
}

const bodyOf = (request: { request: { body: unknown } }) =>
  request.request.body as { filters?: unknown; queries: { id: string }[] };

describe('Tgm', () => {
  afterEach(() => {
    // The info buttons of the guides ask for them once they are drawn (the trend only after its answer).
    answerGuides();
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, opens on the categories and reads only the lines of the tobaccos, games and monopoly', async () => {
    const { root, request } = await openPage(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.TGM.TAB.categories',
      'STATS.TGM.TAB.products',
      'STATS.TGM.TAB.wins',
      'STATS.TGM.TAB.trend',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.TGM.TAB.categories',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    expect(root.querySelector('fc-stats-tgm fc-select')).toBeNull();
    const sent = request();
    expect(bodyOf(sent)).toMatchObject({
      queries: TGM_VIEWS.categories.queries,
      filters: TGM_FILTERS,
    });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the sold by type of product and only the categories that have sales', async () => {
    const { answer, section } = await openPage(BASE);
    await answer(
      statsAnswer({
        types: statsResult(
          [
            {
              productType: 'tobaccos',
              quantity: 10,
              lineRevenue: 100,
              lineNet: 80,
              marginAverage: 10,
              lineNetWithAverageCost: 80,
              marginSimple: 10,
              lineNetWithSimpleCost: 80,
            },
            {
              productType: 'games',
              quantity: 2,
              lineRevenue: 20,
              lineNet: 20,
              marginAverage: 0,
              lineNetWithAverageCost: 0,
              marginSimple: 0,
              lineNetWithSimpleCost: 0,
            },
          ],
          { quantity: 12, lineRevenue: 120 },
        ),
        tree: statsResult(
          [
            { category: C1, categoryLevel: 0, quantity: 12, lineRevenue: 120 },
            { category: C2, categoryLevel: 1, quantity: 10, lineRevenue: 100 },
          ],
          { quantity: 12, lineRevenue: 120 },
        ),
      }),
    );
    const types = section('STATS.SECTION.TGM_TYPES');
    expect(types.querySelector('.note')!.textContent).toBe('STATS.SECTION.TGM_NOTE');
    expect(types.querySelector('fc-chart')).not.toBeNull();
    expect(cells(types)).toEqual([
      [
        'STATS.CODE.productType.tobaccos',
        '10',
        '10,00 €',
        '100,00 €',
        '83,3%',
        '80,00 €',
        '10,00 €',
        '12,5%',
        '10,00 €',
        '12,5%',
      ],
      [
        'STATS.CODE.productType.games',
        '2',
        '10,00 €',
        '20,00 €',
        '16,7%',
        '20,00 €',
        '–',
        '–',
        '–',
        '–',
      ],
    ]);
    const tree = section('STATS.SECTION.CATEGORY_TREE');
    expect(
      [...tree.querySelectorAll('tbody tr')].map((line) =>
        line.querySelector('th')!.textContent!.replace(/[▾▸]/, '').trim(),
      ),
    ).toEqual(['Tabacchi', 'Sigarette']);
  });

  it('opens the products of a category from the tree, in the URL', async () => {
    const { answer, section, request, settle } = await openPage(BASE);
    await answer(
      statsAnswer({
        tree: statsResult([{ category: C1, categoryLevel: 0, quantity: 1, lineRevenue: 1 }], {}),
      }),
    );
    section('STATS.SECTION.CATEGORY_TREE').querySelector<HTMLButtonElement>('tbody .link')!.click();
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&tab=products&category=${C1}`);
    const sent = request();
    expect(bodyOf(sent)).toMatchObject({ filters: { tgm: true, categories: [C1] } });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  describe('the products', () => {
    it('offers the categories, indented, and limits the products to the one chosen, still to the TGM lines', async () => {
      const { root, request, settle } = await openPage(`${BASE}?tab=products`);
      const sent = request();
      expect(bodyOf(sent)).toMatchObject({ filters: { tgm: true } });
      expect(bodyOf(sent).filters).not.toHaveProperty('categories');
      sent.flush(
        statsStreamText(
          statsAnswer({
            used: statsResult([
              { category: C2, quantity: 1 },
              { category: null, quantity: 1 },
            ]),
          }),
        ),
      );
      await settle();
      const options = [...root.querySelectorAll('fc-stats-tgm fc-select option')];
      expect(options.map((option) => option.textContent!.trim())).toEqual(
        ['STATS.TGM.ALL', 'Tabacchi', 'Sigarette', 'Bar'].slice(0, 3),
      );
      const select = root.querySelector<HTMLSelectElement>('fc-stats-tgm fc-select select')!;
      select.value = C2;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(TestBed.inject(Router).url).toBe(`${BASE}?tab=products&vs=off&category=${C2}`);
      const next = request();
      expect(bodyOf(next)).toMatchObject({ filters: { tgm: true, categories: [C2] } });
      // The answer limited to one category does not shrink the list.
      next.flush(
        statsStreamText(statsAnswer({ used: statsResult([{ category: C2, quantity: 1 }]) })),
      );
      await settle();
      expect(root.querySelectorAll('fc-stats-tgm fc-select option')).toHaveLength(3);
      select.value = '';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
      expect(TestBed.inject(Router).url).toBe(`${BASE}?tab=products&vs=off`);
      request().flush(statsStreamText(statsAnswer({})));
    });

    it('ignores a category of the URL that is not an id, and draws the products with their margins', async () => {
      const { section, request, settle } = await openPage(`${BASE}?tab=products&category=nope`);
      const sent = request();
      expect(bodyOf(sent).filters).toEqual(TGM_FILTERS);
      sent.flush(
        statsStreamText(
          statsAnswer({
            products: statsResult(
              [
                {
                  product: 'p1',
                  productName: 'Lotto',
                  productCode: '001',
                  quantity: 2,
                  lineRevenue: 8,
                  lineNet: 8,
                  marginAverage: 2,
                  lineNetWithAverageCost: 8,
                  marginSimple: 2,
                  lineNetWithSimpleCost: 4,
                },
              ],
              { quantity: 2, lineRevenue: 8 },
            ),
          }),
        ),
      );
      await settle();
      expect(cells(section('STATS.SECTION.PRODUCTS'))[0].slice(0, 5)).toEqual([
        '001',
        'Lotto',
        '2',
        '4,00 €',
        '8,00 €',
      ]);
    });

    it('lists the categories of the first answer when the page opens on one category', async () => {
      const { root, request, settle } = await openPage(`${BASE}?tab=products&category=${C2}`);
      request().flush(
        statsStreamText(statsAnswer({ used: statsResult([{ category: C2, quantity: 1 }]) })),
      );
      await settle();
      expect(
        [...root.querySelectorAll('fc-stats-tgm fc-select option')].map((o) =>
          o.textContent!.trim(),
        ),
      ).toEqual(['STATS.TGM.ALL', 'Tabacchi', 'Sigarette']);
    });

    it('lists only the all-categories option when the catalog cannot be read', async () => {
      const { root } = await openPage(`${BASE}?tab=products`, { tree: 'fail' });
      expect(root.querySelectorAll('fc-stats-tgm fc-select option')).toHaveLength(1);
      backend()
        .expectOne(`${API}/v1/groups/${STATS_GROUP}/stats/query/stream`)
        .flush(statsStreamText(statsAnswer({})));
    });
  });

  describe('the games and the winnings', () => {
    const ANSWER = statsAnswer({
      soldTypes: statsResult([
        { productType: 'games', lineRevenue: 500 },
        { productType: 'tobaccos', lineRevenue: 900 },
      ]),
      sold: statsResult([
        { productType: 'games', product: 'g1', productName: 'Lotto', lineRevenue: 300 },
        { productType: 'tobaccos', product: 't1', productName: 'Sigari', lineRevenue: 900 },
        { productType: 'games', product: 'g2', productLabel: 'Gratta', lineRevenue: 200 },
      ]),
      wins: statsResult(
        [
          { winProduct: 'g1', winProductLabel: 'Lotto', winsCount: 2, winsAmount: 40 },
          { winProduct: null, winsCount: 1, winsAmount: 10 },
        ],
        { winsCount: 3, winsAmount: 50 },
      ),
    });

    it('asks for the sold by game and the winnings in one request, the lines of the TGM only', async () => {
      const { request } = await openPage(`${BASE}?tab=wins`);
      const sent = request();
      expect(bodyOf(sent)).toMatchObject({ queries: TGM_VIEWS.wins.queries, filters: TGM_FILTERS });
      sent.flush(statsStreamText(statsAnswer({})));
    });

    it('draws a row per game with the sold, the winnings and the balance, the winnings with no game last, and the totals', async () => {
      const { answer, section } = await openPage(`${BASE}?tab=wins`);
      await answer(ANSWER);
      const table = section('STATS.SECTION.WINS_BALANCE');
      expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.WINS_NOTE');
      expect(cells(table)).toEqual([
        ['Lotto', '300,00 €', '2', '40,00 €', '260,00 €'],
        ['Gratta', '200,00 €', '0', '0,00 €', '200,00 €'],
        ['STATS.WIN_PRODUCT.NONE', '0,00 €', '1', '10,00 €', plain('-10,00 €')],
      ]);
      expect(cells(table, 'tfoot')).toEqual([
        ['STATS.TOTAL', '500,00 €', '3', '50,00 €', '450,00 €'],
      ]);
    });

    it('shows its empty state without games and winnings', async () => {
      const { answer, section } = await openPage(`${BASE}?tab=wins`);
      await answer(statsAnswer({}));
      expect(section('STATS.SECTION.WINS_BALANCE').querySelector('fc-empty-state')).not.toBeNull();
    });

    it('exports the winnings by game and the sold by type of product, not the balance', async () => {
      const download = vi.fn(() => EMPTY);
      const { answer, root, settle } = await openPage(`${BASE}?tab=wins`, {}, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await answer(ANSWER);
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[1].click();
      await settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        {
          query: { filters: unknown };
          report: { sections: { query: string; columns: { key: string }[] }[] };
        },
      ];
      expect(sent.query.filters).toEqual(TGM_FILTERS);
      expect(
        sent.report.sections.map((part) => [part.query, ...part.columns.map((c) => c.key)]),
      ).toEqual([
        ['wins', 'winProduct', 'winsCount', 'winsAmount'],
        ['soldTypes', 'productType', 'lineRevenue'],
      ]);
    });
  });

  describe('the trend over time', () => {
    const kinds = statsResult([
      { day: '2026-11-01', tgmKind: 'tobacco', lineRevenue: 50 },
      { day: '2026-11-01', tgmKind: 'games', lineRevenue: 20 },
      { day: '2026-11-02', tgmKind: 'games', lineRevenue: 30 },
    ]);
    const games = statsResult([
      { day: '2026-11-01', productType: 'games', lineRevenue: 20.1 },
      { day: '2026-11-01', productType: 'tobaccos', lineRevenue: 50 },
      { day: '2026-11-02', productType: 'games', lineRevenue: 30 },
    ]);
    const wins = statsResult([
      { day: '2026-11-01', winsAmount: 5.05 },
      { day: '2026-11-02', winsAmount: 40 },
    ]);
    const ANSWER = statsAnswer({ kinds, games, wins });

    const body = (request: { request: { body: unknown } }) =>
      request.request.body as { queries: { id: string; dimensions: string[] }[] };
    const table = (chart: Element) =>
      [...chart.querySelectorAll('tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );
    const heads = (chart: Element) =>
      [...chart.querySelectorAll('thead th')].map((cell) => cell.textContent!.trim());

    it('asks the sold by kind, by product type and the winnings by day, the lines of the TGM only', async () => {
      const { request } = await openPage(`${BASE}?tab=trend`);
      const sent = request();
      expect(bodyOf(sent)).toMatchObject({
        queries: TGM_VIEWS.trend.queries,
        filters: TGM_FILTERS,
      });
      expect(body(sent).queries.map((query) => query.dimensions)).toEqual([
        ['day', 'tgmKind'],
        ['day', 'productType'],
        ['day'],
      ]);
      sent.flush(statsStreamText(statsAnswer({})));
    });

    it('has its three cards showing the extraction of the page until the answer arrives', async () => {
      const { root, request } = await openPage(`${BASE}?tab=trend`);
      const cards = [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      expect(cards.map((card) => card.querySelector('h2')!.textContent)).toEqual([
        'STATS.TGM.TREND.FIGURES',
        'STATS.TGM.TREND.BY_KIND',
        'STATS.TGM.TREND.GAMES',
      ]);
      expect(cards.every((card) => card.querySelector('fc-stats-extraction-status') !== null)).toBe(
        true,
      );
      expect(root.querySelector('fc-stats-trend fc-chart')).toBeNull();
      expect(root.querySelector('fc-stats-trend .actions button')).toBeNull();
      request().flush(statsStreamText(statsAnswer({})));
    });

    it('stops the extraction from any of its cards, reads again, and shows a failure with "Riprova"', async () => {
      const { root, request, settle } = await openPage(`${BASE}?tab=trend`);
      const cards = () => [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      const first = request();
      cards()[0]!.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
      await settle();
      expect(first.cancelled).toBe(true);
      cards()[2]!.querySelector<HTMLButtonElement>('.cancelled button')!.click();
      await settle();
      failStream(backend(), STATS_QUERY_URL.slice(API.length), 'VALIDATION_ERROR', {
        headers: { 'X-Request-Id': 'req-tgm' },
      });
      await settle();
      expect(cards().map((card) => card.querySelector('.error-text')?.textContent)).toEqual([
        'STATS.ERROR.VALIDATION',
        'STATS.ERROR.VALIDATION',
        'STATS.ERROR.VALIDATION',
      ]);
      expect(cards()[1]!.querySelector('.request-id')!.textContent).toContain('req-tgm');
      // "Riprova" of every card reads again (a second ask while it runs changes nothing).
      for (const card of cards()) {
        card.querySelector<HTMLButtonElement>('.state button')?.click();
        await settle();
      }
      request().flush(statsStreamText(statsAnswer({})));
      await settle();
      expect(root.querySelector('fc-stats-trend .error-text')).toBeNull();
    });

    it('has the change of each total against the reference, none where both are 0', async () => {
      const { root, settle } = await openPage(`${BASE}?tab=trend&vs=`);
      const days = { dayIndex: 1, dayA: '2026-10-01', dayB: '2026-11-01' };
      backend()
        .expectOne(STATS_COMPARE_URL)
        .flush(
          statsStreamText(
            compareAnswer({
              kinds: compareResult([
                compareRow({ ...days, tgmKind: 'games' }, { lineRevenue: [40, 50] }),
              ]),
              games: compareResult([
                compareRow({ ...days, productType: 'games' }, { lineRevenue: [40, 50] }),
              ]),
              wins: compareResult([compareRow(days, { winsAmount: [0, 0] })]),
            }),
          ),
        );
      await settle();
      const reference = `STATS.COMPARISON.REFERENCE ${JSON.stringify({
        value: '40,00 €',
        period: `STATS.COMPARISON.RANGE ${JSON.stringify({ from: '01/10', to: '30/10' })}`,
      })}`;
      expect(
        [...root.querySelectorAll('fc-stats-trend .figure')].map((figure) =>
          [...figure.querySelectorAll('dd')].map((dd) => plain(dd.textContent!.trim())),
        ),
      ).toEqual([
        ['50,00 €', '▲ +25%', reference],
        // Both sides are 0: nothing to say.
        ['0,00 €'],
        ['50,00 €', '▲ +25%', reference],
      ]);
    });

    it('draws the totals, the sold by kind and the sold, winnings and balance of the games by day', async () => {
      const { answer, root } = await openPage(`${BASE}?tab=trend`);
      await answer(ANSWER);
      const trend = root.querySelector('fc-stats-trend')!;
      const cards = [...trend.querySelectorAll('fc-widget-card')];
      expect(cards.map((card) => card.getAttribute('data-span'))).toEqual(['full', 'full', 'full']);
      expect(cards.map((card) => card.querySelector('h2')!.textContent)).toEqual([
        'STATS.TGM.TREND.FIGURES',
        'STATS.TGM.TREND.BY_KIND',
        'STATS.TGM.TREND.GAMES',
      ]);
      expect(cards.map((card) => card.querySelector('.subtitle')!.textContent)).toEqual([
        'STATS.COMPARISON.RANGE {"from":"01/11","to":"30/11"}',
        'STATS.COMPARISON.RANGE {"from":"01/11","to":"30/11"}',
        'STATS.COMPARISON.RANGE {"from":"01/11","to":"30/11"}',
      ]);
      expect(
        [...trend.querySelectorAll('.figure')].map((figure) => plain(figure.textContent!.trim())),
      ).toEqual([
        'STATS.TGM.TREND.TOTAL.games50,10 €',
        'STATS.TGM.TREND.TOTAL.wins45,05 €',
        'STATS.TGM.TREND.TOTAL.balance5,05 €',
      ]);
      const [byKind, games] = [...trend.querySelectorAll('fc-chart')];
      expect(heads(byKind)).toEqual([
        'CHART.CATEGORY',
        'STATS.TGM.TREND.KIND.tobacco',
        'STATS.TGM.TREND.KIND.games',
      ]);
      expect(table(byKind).map((row) => row.slice(1))).toEqual([
        ['50,00 €', '20,00 €'],
        ['0,00 €', '30,00 €'],
      ]);
      expect(heads(games)).toEqual([
        'CHART.CATEGORY',
        'STATS.TGM.TREND.SOLD',
        'STATS.TGM.TREND.WINS',
        'STATS.TGM.TREND.BALANCE',
      ]);
      expect(table(games).map((row) => row.slice(1))).toEqual([
        ['20,10 €', '5,05 €', '15,05 €'],
        ['30,00 €', '40,00 €', plain('-10,00 €')],
      ]);
      expect(trend.querySelectorAll('.note')).toHaveLength(1);
    });

    it('has a balance that adds up to the one of the page of the wins', async () => {
      const { answer, section } = await openPage(`${BASE}?tab=wins`);
      await answer(
        statsAnswer({
          soldTypes: statsResult([{ productType: 'games', lineRevenue: 50.1 }]),
          sold: statsResult([
            { productType: 'games', product: 'g1', productName: 'Lotto', lineRevenue: 50.1 },
          ]),
          wins: statsResult([{ winProduct: 'g1', winProductLabel: 'Lotto', winsAmount: 45.05 }], {
            winsAmount: 45.05,
          }),
        }),
      );
      expect(cells(section('STATS.SECTION.WINS_BALANCE'), 'tfoot')[0][4]).toBe('5,05 €');
    });

    it('reads the weeks the bar chooses and says when the rows were cut', async () => {
      const { request, root, settle } = await openPage(`${BASE}?tab=trend&grain=week`);
      const sent = request();
      expect(body(sent).queries.map((query) => query.dimensions)).toEqual([
        ['week', 'tgmKind'],
        ['week', 'productType'],
        ['week'],
      ]);
      sent.flush(
        statsStreamText(
          statsAnswer({
            kinds: statsResult([{ week: '2026-11-02', tgmKind: null, lineRevenue: 4 }], {}, true),
            games: statsResult([]),
            wins: statsResult([{ week: '2026-11-02', winsAmount: 1 }]),
          }),
        ),
      );
      await settle();
      const trend = root.querySelector('fc-stats-trend')!;
      expect(trend.querySelector('.note + .note')!.textContent).toBe('STATS.TGM.TREND.TRUNCATED');
      expect(heads(trend.querySelector('fc-chart')!)[1]).toBe('STATS.TGM.TREND.KIND.OTHER');
    });

    it('shows the name of a kind the group declares as it is', async () => {
      const { answer, root } = await openPage(`${BASE}?tab=trend`);
      await answer(
        statsAnswer({
          kinds: statsResult([{ day: '2026-11-01', tgmKind: 'lotto', lineRevenue: 1 }]),
          games: statsResult([]),
          wins: statsResult([]),
        }),
      );
      expect(heads(root.querySelector('fc-stats-trend fc-chart')!)[1]).toBe('lotto');
    });

    it('puts the info button of its guide next to the title, when the server has it', async () => {
      const { answer, root } = await openPage(
        `${BASE}?tab=trend`,
        {},
        [],
        [{ id: 'tgm.trend', title: 'Andamento', text: 'Che cosa è.', related: [] }],
      );
      await answer(ANSWER);
      expect(
        root.querySelectorAll('fc-stats-trend fc-widget-card fc-stats-guide button'),
      ).toHaveLength(3);
    });

    it('has no CSV nor the granularity on the two charts of a period with no data', async () => {
      const { answer, root } = await openPage(`${BASE}?tab=trend`);
      await answer(
        statsAnswer({ kinds: statsResult([]), games: statsResult([]), wins: statsResult([]) }),
      );
      const [figures, kinds, games] = [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      expect(kinds.querySelector('fc-empty-state')).not.toBeNull();
      expect(games.querySelector('fc-empty-state')).not.toBeNull();
      expect(kinds.querySelector('.actions button')).toBeNull();
      expect(figures.querySelector('.actions button')).not.toBeNull();
    });

    it('reads the granularity the card chooses', async () => {
      const { answer, root, settle } = await openPage(`${BASE}?tab=trend`);
      await answer(ANSWER);
      expect(
        [...cardControl(root, 'STATS.FILTER.GRAIN')!.options].map((option) => option.value),
      ).toEqual(['', 'day', 'week', 'month']);
      expect(root.querySelectorAll('fc-stats-trend label.stats-control')).toHaveLength(2);
      const select = cardControl(root, 'STATS.FILTER.GRAIN')!;
      select.value = 'month';
      select.dispatchEvent(new Event('change'));
      await settle();
      const sent = backend().expectOne(STATS_QUERY_URL);
      expect(body(sent).queries.map((query) => query.dimensions)).toEqual([
        ['month', 'tgmKind'],
        ['month', 'productType'],
        ['month'],
      ]);
      expect(cardControl(root, 'STATS.FILTER.GRAIN')!.value).toBe('month');
      sent.flush(statsStreamText(ANSWER));
      select.value = '';
      select.dispatchEvent(new Event('change'));
      await settle();
      backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(ANSWER));
      await settle();
      expect(cardControl(root, 'STATS.FILTER.GRAIN')!.value).toBe('');
      const games = root.querySelectorAll<HTMLSelectElement>('fc-stats-trend label select')[1];
      games.value = 'week';
      games.dispatchEvent(new Event('change'));
      await settle();
      const week = backend().expectOne(STATS_QUERY_URL);
      expect(body(week).queries[2].dimensions).toEqual(['week']);
      week.flush(statsStreamText(ANSWER));
    });

    describe('Esporta CSV', () => {
      const save = async (index: number, period = true) => {
        const saveText = vi.fn();
        const page = await openPage(`${BASE}?tab=trend`, {}, [
          { provide: StatsExportApi, useValue: { saveText } },
        ]);
        await page.answer(ANSWER);
        if (!period) {
          page.harness.fixture.debugElement
            .query(By.directive(Tgm))
            .injector.get(StatsFilters)
            .showResolved(null);
          await page.settle();
        }
        const cards = page.root.querySelectorAll('fc-stats-trend fc-widget-card');
        cards[index].querySelector<HTMLButtonElement>('.actions button:last-of-type')!.click();
        const [text, , name] = saveText.mock.calls[0] as [string, string, string];
        return { lines: text.split('\r\n'), name };
      };

      it('has the three totals in the card of the figures', async () => {
        const { lines, name } = await save(0);
        expect(name).toBe('stats-tgm-trend-figures-2026-11-01_2026-11-30.csv');
        expect(lines.slice(4)).toEqual([
          '"STATS.TGM.TREND.ITEM";"STATS.TGM.TREND.AMOUNT"',
          '"STATS.TGM.TREND.TOTAL.games";50,10',
          '"STATS.TGM.TREND.TOTAL.wins";45,05',
          '"STATS.TGM.TREND.TOTAL.balance";5,05',
          '',
        ]);
      });

      it('has a row per period and a column per kind in the card of the kinds', async () => {
        const { lines } = await save(1);
        expect(lines.slice(4)).toEqual([
          '"STATS.TGM.TREND.PERIOD";"STATS.TGM.TREND.KIND.tobacco";"STATS.TGM.TREND.KIND.games"',
          '"1 nov 2026";50,00;20,00',
          '"2 nov 2026";0,00;30,00',
          '',
        ]);
      });

      it('has the sold, the winnings and the balance in the card of the games, without a period when the page has none', async () => {
        const { lines, name } = await save(2, false);
        expect(name).toBe('stats-tgm-trend-games.csv');
        expect(lines).not.toContain('"STATS.CARD.CSV_PERIOD"');
        expect(lines.slice(2, 4)).toEqual([
          '"STATS.TGM.TREND.GAMES"',
          '"STATS.TGM.TREND.PERIOD";"STATS.TGM.TREND.SOLD";"STATS.TGM.TREND.WINS";"STATS.TGM.TREND.BALANCE"',
        ]);
      });
    });

    it('is not on the other tabs', async () => {
      const { answer, root } = await openPage(`${BASE}?tab=wins`);
      await answer(ANSWER);
      expect(root.querySelector('fc-stats-trend')).toBeNull();
    });
  });

  it('opens on the categories for a tab that does not exist', async () => {
    const { request, root } = await openPage(`${BASE}?tab=nope`);
    expect(bodyOf(request()).queries[0].id).toBe('types');
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.TGM.TAB.categories',
    );
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await openPage(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[2]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(bodyOf(request()).queries[0].id).toBe('soldTypes');
  });
});
