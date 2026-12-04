import { EMPTY } from 'rxjs';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest, failStream } from '../../../../testing/api';
import {
  answerGuides,
  cardControl,
  openStatsPage as open,
  pendingComparisons,
  pendingQueries,
  pendingViews,
  plainText as plain,
  STATS_GROUP,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
} from '../../../../testing/stats';
import { GroupFeatures } from '../../../core/groups/group-features';
import { StatsExportApi } from '../stats-export-api';
import { StatsFilters } from '../stats-filters';
import { BalanceResult, TrendResult } from '../stats-views';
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

/** The perimeter of the page in the body of a view: the days of the month (the server fixes the filters). */
const PERIMETER = { period: 'thisMonth' };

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
    /** What the server derives for the sold by game and the winnings of the period (the view `gamesBalance`). */
    const BALANCE: BalanceResult = {
      lines: [
        {
          key: 'g1',
          product: { product: 'g1', productName: 'Lotto' },
          winProduct: { winProduct: 'g1', winProductLabel: 'Lotto' },
          soldAmount: 300,
          winsCount: 2,
          winsAmount: 40,
        },
        {
          key: 'g2',
          product: { product: 'g2', productLabel: 'Gratta' },
          winProduct: null,
          soldAmount: 200,
          winsCount: 0,
          winsAmount: 0,
        },
        {
          key: '__none__',
          product: null,
          winProduct: { winProduct: null },
          soldAmount: 0,
          winsCount: 1,
          winsAmount: 10,
        },
      ],
      soldTotal: 500,
      winsCountTotal: 3,
      winsAmountTotal: 50,
      soldTruncated: false,
      winsTruncated: false,
    };
    /** The same for the reference period: it has the game Lotto and another one, Bingo, and not the others. */
    const REFERENCE: BalanceResult = {
      lines: [
        {
          key: 'g1',
          product: { product: 'g1', productName: 'Lotto' },
          winProduct: { winProduct: 'g1', winProductLabel: 'Lotto' },
          soldAmount: 250,
          winsCount: 1,
          winsAmount: 20,
        },
        {
          key: 'g3',
          product: { product: 'g3', productName: 'Bingo' },
          winProduct: { winProduct: 'g3', winProductLabel: 'Bingo' },
          soldAmount: 150,
          winsCount: 1,
          winsAmount: 5,
        },
      ],
      soldTotal: 400,
      winsCountTotal: 2,
      winsAmountTotal: 25,
      soldTruncated: false,
      winsTruncated: false,
    };
    const NO_GAMES: BalanceResult = {
      lines: [],
      soldTotal: 0,
      winsCountTotal: 0,
      winsAmountTotal: 0,
      soldTruncated: false,
      winsTruncated: false,
    };
    const answer = (result: BalanceResult | null) => viewAnswer('gamesBalance', result);
    const compared = (result: BalanceResult, reference: BalanceResult) =>
      viewCompareAnswer('gamesBalance', result, undefined, reference);

    it('asks the balance of the games in one request: the view, the perimeter and no filters (the server fixes them)', async () => {
      const { view } = await openPage(`${BASE}?tab=wins`);
      const sent = view();
      expect(sent.request.method).toBe('POST');
      expect(sent.request.body).toEqual({ view: 'gamesBalance', ...PERIMETER });
      expect(pendingQueries()).toHaveLength(0);
      expect(pendingComparisons()).toHaveLength(0);
      sent.flush(statsStreamText(answer(NO_GAMES)));
    });

    it('draws a row per game with the sold, the winnings and the balance, the winnings with no game last, and the totals', async () => {
      const { answerView, section } = await openPage(`${BASE}?tab=wins`);
      await answerView(answer(BALANCE));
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
      expect(table.querySelectorAll('.note')).toHaveLength(1);
    });

    it('says the games may be missing when the sold of the period was cut', async () => {
      const { answerView, section } = await openPage(`${BASE}?tab=wins`);
      await answerView(answer({ ...BALANCE, soldTruncated: true }));
      const notes = [...section('STATS.SECTION.WINS_BALANCE').querySelectorAll('.note')];
      expect(notes.map((note) => note.textContent)).toEqual([
        'STATS.SECTION.WINS_NOTE',
        'STATS.SECTION.WINS_CUT',
      ]);
    });

    it('shows its empty state without games and winnings', async () => {
      const { answerView, section } = await openPage(`${BASE}?tab=wins`);
      await answerView(answer(NO_GAMES));
      expect(section('STATS.SECTION.WINS_BALANCE').querySelector('fc-empty-state')).not.toBeNull();
    });

    it('waits for the answer with the extraction in the card, and shows a failure with "Riprova"', async () => {
      const { root, view, settle } = await openPage(`${BASE}?tab=wins`);
      const card = () => root.querySelector('fc-stats-section fc-widget-card')!;
      expect(card().querySelector('fc-stats-extraction-status')).not.toBeNull();
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR', {
        headers: { 'X-Request-Id': 'req-wins' },
      });
      await settle();
      expect(card().querySelector('.error-text')!.textContent).toBe('STATS.ERROR.VALIDATION');
      expect(card().querySelector('.request-id')!.textContent).toContain('req-wins');
      card().querySelector<HTMLButtonElement>('.state button')!.click();
      await settle();
      view().flush(statsStreamText(answer(NO_GAMES)));
      await settle();
      expect(card().querySelector('.error-text')).toBeNull();
    });

    describe('comparing with the reference period', () => {
      it('asks one request with the reference, never a query nor a comparison', async () => {
        const { view } = await openPage(`${BASE}?tab=wins&vs=`);
        const sent = view();
        expect(sent.request.body).toEqual({
          view: 'gamesBalance',
          ...PERIMETER,
          reference: 'previous',
        });
        expect(pendingQueries()).toHaveLength(0);
        expect(pendingComparisons()).toHaveLength(0);
        sent.flush(statsStreamText(compared(BALANCE, REFERENCE)));
      });

      it('shows the change of each figure against the same game of the reference, "nuovo" for a game it has not, and of the totals', async () => {
        const { answerView, section } = await openPage(`${BASE}?tab=wins&vs=`);
        await answerView(compared(BALANCE, REFERENCE));
        const table = section('STATS.SECTION.WINS_BALANCE');
        expect(cells(table)).toEqual([
          ['Lotto', '300,00 €▲ +20%', '2▲ +100%', '40,00 €▲ +100%', '260,00 €▲ +13%'],
          [
            'Gratta',
            '200,00 € STATS.COMPARISON.NEW',
            '0 STATS.COMPARISON.NEW',
            '0,00 € STATS.COMPARISON.NEW',
            '200,00 € STATS.COMPARISON.NEW',
          ],
          [
            'STATS.WIN_PRODUCT.NONE',
            '0,00 € STATS.COMPARISON.NEW',
            '1 STATS.COMPARISON.NEW',
            '10,00 € STATS.COMPARISON.NEW',
            plain('-10,00 € STATS.COMPARISON.NEW'),
          ],
        ]);
        expect(cells(table, 'tfoot')).toEqual([
          ['STATS.TOTAL', '500,00 €▲ +25%', '3▲ +50%', '50,00 €▲ +100%', '450,00 €▲ +20%'],
        ]);
      });

      it.each([
        ['sold', { soldTruncated: true }],
        ['winnings', { winsTruncated: true }],
      ])('cannot say "nuovo" for a game when the %s of the reference were cut', async (_, cut) => {
        const { answerView, section } = await openPage(`${BASE}?tab=wins&vs=`);
        await answerView(compared(BALANCE, { ...REFERENCE, ...cut }));
        const table = section('STATS.SECTION.WINS_BALANCE');
        expect(cells(table)[1][1]).toBe('200,00 € STATS.COMPARISON.UNKNOWN');
        expect(table.textContent).not.toContain('STATS.COMPARISON.NEW');
      });

      it('has no change beside the figures when the answer has no reference result', async () => {
        const { answerView, section } = await openPage(`${BASE}?tab=wins&vs=`);
        await answerView(viewCompareAnswer('gamesBalance', BALANCE));
        expect(cells(section('STATS.SECTION.WINS_BALANCE'))[0]).toEqual([
          'Lotto',
          '300,00 €',
          '2',
          '40,00 €',
          '260,00 €',
        ]);
      });
    });

    it('exports the winnings by game and the sold by type of product, not the balance', async () => {
      const download = vi.fn(() => EMPTY);
      const { answerView, root, settle } = await openPage(`${BASE}?tab=wins`, {}, [
        { provide: StatsExportApi, useValue: { download } },
      ]);
      await answerView(answer(BALANCE));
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
      // The file is the plain query, which reads the lines of the TGM only.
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
    /** What the server derives (the view `tgmTrend`) for the sold by kind, the sold of the games and the winnings of the period, by day. */
    const TREND: TrendResult = {
      dimension: 'day',
      periods: ['2026-11-01', '2026-11-02'],
      kinds: [
        { kind: 'tobacco', values: [50, 0] },
        { kind: 'games', values: [20, 30] },
      ],
      games: [20.1, 30],
      wins: [5.05, 40],
      balance: [15.05, -10],
      totals: { games: 50.1, wins: 45.05, balance: 5.05 },
      truncated: false,
    };
    const NOTHING: TrendResult = {
      dimension: 'day',
      periods: [],
      kinds: [],
      games: [],
      wins: [],
      balance: [],
      totals: { games: 0, wins: 0, balance: 0 },
      truncated: false,
    };
    const answer = (result: TrendResult, grain = 'day') =>
      viewAnswer('tgmTrend', result, { grain });
    const body = (request: { request: { body: unknown } }) =>
      request.request.body as { params?: { grain: string } };

    const table = (chart: Element) =>
      [...chart.querySelectorAll('tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );
    const heads = (chart: Element) =>
      [...chart.querySelectorAll('thead th')].map((cell) => cell.textContent!.trim());

    it('asks the trend in one request: the view, the grain and the perimeter, with no filters (the server fixes them)', async () => {
      const { view } = await openPage(`${BASE}?tab=trend`);
      const sent = view();
      expect(sent.request.body).toEqual({
        view: 'tgmTrend',
        params: { grain: 'day' },
        ...PERIMETER,
      });
      expect(pendingQueries()).toHaveLength(0);
      expect(pendingComparisons()).toHaveLength(0);
      sent.flush(statsStreamText(answer(NOTHING)));
    });

    it('has its three cards showing the extraction of the page until the answer arrives', async () => {
      const { root, view } = await openPage(`${BASE}?tab=trend`);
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
      view().flush(statsStreamText(answer(NOTHING)));
    });

    it('stops the extraction from any of its cards, reads again, and shows a failure with "Riprova"', async () => {
      const { root, view, settle } = await openPage(`${BASE}?tab=trend`);
      const cards = () => [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      const first = view();
      cards()[0]!.querySelector<HTMLButtonElement>('fc-stats-extraction-status button')!.click();
      await settle();
      expect(first.cancelled).toBe(true);
      cards()[2]!.querySelector<HTMLButtonElement>('.cancelled button')!.click();
      await settle();
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'VALIDATION_ERROR', {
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
      view().flush(statsStreamText(answer(NOTHING)));
      await settle();
      expect(root.querySelector('fc-stats-trend .error-text')).toBeNull();
    });

    it('keeps its cards loading when the answer has nothing derived', async () => {
      const { answerView, root } = await openPage(`${BASE}?tab=trend`);
      await answerView(viewAnswer('tgmTrend', null, { grain: 'day' }));
      const cards = [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      expect(cards.every((card) => card.querySelector('fc-skeleton') !== null)).toBe(true);
      expect(root.querySelector('fc-stats-trend fc-chart')).toBeNull();
    });

    describe('comparing with the reference period', () => {
      /** The games sold this amount and paid out nothing. */
      const sold = (amount: number): TrendResult => ({
        dimension: 'day',
        periods: ['2026-11-01'],
        kinds: [{ kind: 'games', values: [amount] }],
        games: [amount],
        wins: [0],
        balance: [amount],
        totals: { games: amount, wins: 0, balance: amount },
        truncated: false,
      });

      it('asks one request with the reference and the grain, never a query nor a comparison', async () => {
        const { view } = await openPage(`${BASE}?tab=trend&vs=`);
        const sent = view();
        expect(sent.request.body).toEqual({
          view: 'tgmTrend',
          params: { grain: 'day' },
          ...PERIMETER,
          reference: 'previous',
        });
        expect(pendingQueries()).toHaveLength(0);
        expect(pendingComparisons()).toHaveLength(0);
        sent.flush(statsStreamText(viewCompareAnswer('tgmTrend', sold(50), undefined, sold(40))));
      });

      it('has the change of each total against the reference, none where both are 0', async () => {
        const { root, answerView } = await openPage(`${BASE}?tab=trend&vs=`);
        await answerView(
          viewCompareAnswer('tgmTrend', sold(50), undefined, sold(40), { grain: 'day' }),
        );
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

      it('has no change when the answer has no reference result', async () => {
        const { root, answerView } = await openPage(`${BASE}?tab=trend&vs=`);
        await answerView(viewCompareAnswer('tgmTrend', sold(50)));
        expect(root.querySelectorAll('fc-stats-trend .figure .change')).toHaveLength(0);
      });
    });

    it('draws the totals, the sold by kind and the sold, winnings and balance of the games by day', async () => {
      const { answerView, root } = await openPage(`${BASE}?tab=trend`);
      await answerView(answer(TREND));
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

    it('draws the weeks the answer has and says when the rows were cut', async () => {
      const { view, root, settle } = await openPage(`${BASE}?tab=trend&grain=week`);
      const sent = view();
      expect(body(sent).params).toEqual({ grain: 'week' });
      sent.flush(
        statsStreamText(
          answer(
            {
              dimension: 'week',
              periods: ['2026-11-02'],
              kinds: [{ kind: null, values: [4] }],
              games: [0],
              wins: [1],
              balance: [-1],
              totals: { games: 0, wins: 1, balance: -1 },
              truncated: true,
            },
            'week',
          ),
        ),
      );
      await settle();
      const trend = root.querySelector('fc-stats-trend')!;
      expect(trend.querySelector('.note + .note')!.textContent).toBe('STATS.TGM.TREND.TRUNCATED');
      expect(heads(trend.querySelector('fc-chart')!)[1]).toBe('STATS.TGM.TREND.KIND.OTHER');
    });

    it('shows the name of a kind the group declares as it is', async () => {
      const { answerView, root } = await openPage(`${BASE}?tab=trend`);
      await answerView(
        answer({
          ...NOTHING,
          periods: ['2026-11-01'],
          kinds: [{ kind: 'lotto', values: [1] }],
          games: [0],
          wins: [0],
          balance: [0],
        }),
      );
      expect(heads(root.querySelector('fc-stats-trend fc-chart')!)[1]).toBe('lotto');
    });

    it('puts the info button of its guide next to the title, when the server has it', async () => {
      const { answerView, root } = await openPage(
        `${BASE}?tab=trend`,
        {},
        [],
        [{ id: 'tgm.trend', title: 'Andamento', text: 'Che cosa è.', related: [] }],
      );
      await answerView(answer(TREND));
      expect(
        root.querySelectorAll('fc-stats-trend fc-widget-card fc-stats-guide button'),
      ).toHaveLength(3);
    });

    it('has no CSV nor the granularity on the two charts of a period with no data', async () => {
      const { answerView, root } = await openPage(`${BASE}?tab=trend`);
      await answerView(answer(NOTHING));
      const [figures, kinds, games] = [...root.querySelectorAll('fc-stats-trend fc-widget-card')];
      expect(kinds.querySelector('fc-empty-state')).not.toBeNull();
      expect(games.querySelector('fc-empty-state')).not.toBeNull();
      expect(kinds.querySelector('.actions button')).toBeNull();
      expect(figures.querySelector('.actions button')).not.toBeNull();
    });

    it('reads the granularity the card chooses: the request starts again with that grain', async () => {
      const { answerView, root, settle } = await openPage(`${BASE}?tab=trend`);
      await answerView(answer(TREND));
      expect(
        [...cardControl(root, 'STATS.FILTER.GRAIN')!.options].map((option) => option.value),
      ).toEqual(['', 'day', 'week', 'month']);
      expect(root.querySelectorAll('fc-stats-trend label.stats-control')).toHaveLength(2);
      const select = cardControl(root, 'STATS.FILTER.GRAIN')!;
      select.value = 'month';
      select.dispatchEvent(new Event('change'));
      await settle();
      const sent = backend().expectOne(STATS_VIEW_URL);
      expect(sent.request.body).toEqual({
        view: 'tgmTrend',
        params: { grain: 'month' },
        ...PERIMETER,
      });
      expect(pendingQueries()).toHaveLength(0);
      expect(cardControl(root, 'STATS.FILTER.GRAIN')!.value).toBe('month');
      sent.flush(statsStreamText(answer(TREND, 'month')));
      select.value = '';
      select.dispatchEvent(new Event('change'));
      await settle();
      const auto = backend().expectOne(STATS_VIEW_URL);
      expect(body(auto).params).toEqual({ grain: 'day' });
      auto.flush(statsStreamText(answer(TREND)));
      await settle();
      expect(cardControl(root, 'STATS.FILTER.GRAIN')!.value).toBe('');
      const games = root.querySelectorAll<HTMLSelectElement>('fc-stats-trend label select')[1];
      games.value = 'week';
      games.dispatchEvent(new Event('change'));
      await settle();
      const week = backend().expectOne(STATS_VIEW_URL);
      expect(body(week).params).toEqual({ grain: 'week' });
      week.flush(statsStreamText(answer(TREND, 'week')));
    });

    describe('Esporta CSV', () => {
      const save = async (index: number, period = true) => {
        const saveText = vi.fn();
        const page = await openPage(`${BASE}?tab=trend`, {}, [
          { provide: StatsExportApi, useValue: { saveText } },
        ]);
        await page.answerView(answer(TREND));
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
      const { answerView, root } = await openPage(`${BASE}?tab=wins`);
      await answerView(viewAnswer('gamesBalance', null));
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
    const { root, view, settle, answer } = await openPage(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[2]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(view().request.body).toMatchObject({ view: 'gamesBalance' });
  });
});
