import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import { openStats, STATS_GROUP, STATS_GUIDES_URL } from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { StatsFilters } from '../stats-filters';
import { Compare } from './compare';
import { Guide } from '../stats-guides';
import { cmp } from '../../../../testing/compare';
import { StatsViewResponse, StatsViewSidesMeta, WaterfallsResult } from '../stats-views';
import { CompareResult, CompareRow, TOTAL_MEASURES } from './compare-views';

const BASE = `/groups/${STATS_GROUP}/stats/compare`;
const URL_COMPARE = `${API}/v1/groups/${STATS_GROUP}/stats/views/stream`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const P1 = '665f1c2e9b1d4a0012ab3421';
const U1 = '665f1c2e9b1d4a0012ab3601';

const rowOf = (
  fields: Record<string, unknown>,
  a: number,
  b: number,
  measure: string,
  extra: Partial<CompareRow> = {},
): CompareRow => ({
  ...fields,
  values: { [measure]: cmp(a, b) },
  presence: a === 0 ? 'b' : b === 0 ? 'a' : 'both',
  others: false,
  ...extra,
});
const result = (rows: CompareRow[], measure: string, totalA = 0, totalB = 0): CompareResult => ({
  rows,
  totals: { [measure]: cmp(totalA, totalB) },
  truncated: { a: false, b: false },
});

/** What the server derived from the tables of `answerOf` (the waterfalls of the page, with their steps in euros). */
const WATERFALLS: WaterfallsResult = {
  // 101 sales at 100 and 150 sales at 150: 48,76 of the difference is the number of sales, 1,24 the average ticket
  ticket: {
    steps: [
      { kind: 'start', value: 100 },
      { kind: 'volume', value: 48.76 },
      { kind: 'ticket', value: 1.24 },
      { kind: 'end', value: 150 },
    ],
  },
  categories: {
    steps: [
      { kind: 'start', value: 0 },
      { kind: 'row', value: -5, key: { category: 'c1', categoryLabel: 'Vini' } },
      { kind: 'others', value: 5 },
      { kind: 'end', value: 0 },
    ],
  },
  places: {
    steps: [
      { kind: 'start', value: 101 },
      { kind: 'row', value: -20, key: { place: P1, placeLabel: 'Bar Roma' } },
      { kind: 'end', value: 81 },
    ],
  },
};

function answerOf(): StatsViewResponse<WaterfallsResult> {
  return {
    view: 'compareWaterfalls',
    params: {},
    meta: {
      a: { period: { from: '2026-10-01', to: '2026-10-31' } },
      b: { period: { from: '2026-11-05', to: '2026-11-05' } },
    } as unknown as StatsViewSidesMeta,
    result: WATERFALLS,
    tables: {
      total: {
        rows: [],
        totals: Object.fromEntries(
          TOTAL_MEASURES.map((measure, index) => [measure, cmp(100 + index, 150)]),
        ),
        truncated: { a: false, b: false },
      },
      byDay: result(
        [
          rowOf({ dayIndex: 1, dayA: '2026-10-01', dayB: '2026-11-05' }, 10, 20, 'revenue'),
          rowOf({ dayIndex: 2, dayA: '2026-10-02', dayB: null }, 10, 0, 'revenue'),
        ],
        'revenue',
      ),
      products: result(
        [
          rowOf(
            { product: 'p1', productName: 'Caffè', productCode: '001' },
            100,
            80,
            'lineRevenue',
          ),
          rowOf({ product: 'p2', productName: 'Tè' }, 50, 60, 'lineRevenue'),
          rowOf({ product: 'p3', productName: 'Birra' }, 0, 90, 'lineRevenue'),
        ],
        'lineRevenue',
      ),
      categories: result(
        [rowOf({ category: 'c1', categoryLabel: 'Vini' }, 10, 5, 'lineRevenue')],
        'lineRevenue',
      ),
      departments: result([rowOf({ department: null }, 10, 5, 'lineRevenue')], 'lineRevenue'),
      companies: result(
        [
          rowOf({ company: 'k1', companyLabel: 'Azienda Uno' }, 70, 50, 'revenue'),
          rowOf({ company: null }, 30, 30, 'revenue'),
          rowOf({ company: 'k9' }, 0, 1, 'revenue'),
        ],
        'revenue',
        100,
        81,
      ),
      places: result(
        [
          rowOf({ place: P1, placeLabel: 'Bar Roma' }, 100, 80, 'revenue'),
          rowOf({ place: 'x' }, 1, 1, 'revenue'),
        ],
        'revenue',
        101,
        81,
      ),
      operators: result(
        [
          rowOf({ operator: U1, operatorLabel: 'Rossi' }, 80, 70, 'revenue'),
          rowOf({ operator: 'h1', operatorHidden: true }, 5, 4, 'revenue'),
          rowOf({ operator: 'h2', operatorHidden: true }, 5, 6, 'revenue'),
          rowOf({ operator: '__others__' }, 10, 1, 'revenue', { others: true }),
        ],
        'revenue',
        100,
        81,
      ),
    },
  };
}

/** The answer of a server that has nothing to say: no tables and no waterfall. */
const emptyAnswer = (): StatsViewResponse<WaterfallsResult> => ({
  ...answerOf(),
  result: { ticket: null, categories: null, places: null },
  tables: {},
});

const stream = (data: StatsViewResponse<WaterfallsResult>) =>
  `${JSON.stringify({ type: 'progress', done: 1, total: 2 })}\n${JSON.stringify({ type: 'result', data })}\n`;

const user = (id: string) => ({
  id,
  username: 'rossi',
  firstName: 'Mario',
  lastName: 'Rossi',
  hiddenInStats: false,
});

async function openPage(
  url = BASE,
  users: object[] | 'fail' = [user(U1)],
  guides: readonly Guide[] = [],
) {
  const page = await openStats(url, { guides });
  const pending = backend().expectOne((request) => request.url === USERS_URL);
  if (users === 'fail') {
    pending.flush(
      { error: { code: 'FORBIDDEN', message: 'no', requestId: 'r' } },
      { status: 403, statusText: 'Forbidden' },
    );
  } else {
    pending.flush({ data: users, page: { limit: 100, next: null } });
  }
  await page.settle();
  const instance = () =>
    page.harness.fixture.debugElement.query(By.directive(Compare)).componentInstance as Record<
      string,
      any
    >;
  const change = async (element: HTMLElement, value: string) => {
    (element as HTMLSelectElement | HTMLInputElement).value = value;
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input'));
    await page.settle();
  };
  return {
    ...page,
    instance,
    change,
    request: () => backend().expectOne(URL_COMPARE),
    async answer(
      data: StatsViewResponse<WaterfallsResult> = answerOf(),
      request = backend().expectOne(URL_COMPARE),
    ) {
      request.flush(stream(data));
      await page.settle();
    },
    side: (index: 0 | 1) => page.root.querySelectorAll('fc-stats-compare-side')[index]!,
    section: (title: string) =>
      [...page.root.querySelectorAll('.sections fc-widget-card')].find(
        (node) => node.querySelector('h2')!.textContent!.trim() === title,
      )!,
    cells: (node: Element) =>
      [...node.querySelectorAll('fc-stats-compare-table tbody tr')].map((tr) =>
        [...tr.children].map((cell) =>
          cell.textContent!.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim(),
        ),
      ),
  };
}

describe('Compare', () => {
  afterEach(() => {
    backend().verify();
  });

  it('asks for the previous month against the current one, in one request to the view of the waterfalls', async () => {
    const page = await openPage();
    const request = page.request();
    // One request to the view of the waterfalls, with the raw tables of the page: the server fixes the queries.
    expect(request.request.body).toEqual({
      view: 'compareWaterfalls',
      a: { period: 'previousMonth' },
      b: { period: 'thisMonth' },
      tables: true,
    });
    request.flush(stream(answerOf()));
  });

  it('hides the shared filter bar while it is open, and brings it back when it is left', async () => {
    const page = await openPage();
    expect(page.root.querySelector('form[aria-label="STATS.FILTER.LABEL"]')).toBeNull();
    const filters = page.harness.fixture.debugElement
      .query(By.directive(Compare))
      .injector.get(StatsFilters);
    expect(filters.scope()).toBe('none');
    await page.answer();
    await page.harness.navigateByUrl(`/groups/${STATS_GROUP}/stats/sales?tab=payments`);
    expect(filters.scope()).toBe('full');
    backend().match(`${API}/v1/groups/${STATS_GROUP}/stats/query/stream`);
    backend().match(`${API}/v1/groups/${STATS_GROUP}/stats/compare/stream`);
    // the blocks of the sales page ask for their guides
    backend().match(STATS_GUIDES_URL);
  });

  it('shows two panels, A and B, each with its period, stores and operators', async () => {
    const page = await openPage();
    await page.answer();
    const legends = [...page.root.querySelectorAll('.side legend')].map((node) =>
      node.textContent!.trim(),
    );
    expect(legends).toEqual(['STATS.COMPARE.SIDE_A', 'STATS.COMPARE.SIDE_B']);
    expect(page.side(0).querySelector<HTMLSelectElement>('select')!.value).toBe('previousMonth');
    expect(page.side(1).querySelector<HTMLSelectElement>('select')!.value).toBe('thisMonth');
    expect(page.side(0).querySelector('fc-stats-operator-filter')).not.toBeNull();
  });

  it('writes both periods of the answer, as a range or as a single day', async () => {
    const page = await openPage();
    await page.answer();
    const subtitles = [...page.root.querySelectorAll('.sections .subtitle')].map(
      (node) => node.textContent!,
    );
    // every card says them
    expect(subtitles).toHaveLength(page.root.querySelectorAll('.sections fc-widget-card').length);
    expect(subtitles[0]).toContain('STATS.COMPARE.PERIODS');
    expect(subtitles[0]).toContain('STATS.COMPARE.RANGE');
    expect(subtitles[0]).toContain('5 nov 2026');
  });

  it('changes the period of one side from its select, in the URL, and asks again', async () => {
    const page = await openPage();
    await page.answer();
    await page.change(page.side(1).querySelector('select')!, 'today');
    expect(TestBed.inject(Router).url).toContain('bPeriod=today');
    const request = page.request();
    expect((request.request.body as { b: unknown }).b).toEqual({ period: 'today' });
    await page.change(page.side(1).querySelector('select')!, 'thisMonth');
    expect(TestBed.inject(Router).url).not.toContain('bPeriod');
    await page.answer(answerOf(), page.request());
  });

  it('asks for the dates of a custom period, and says what is wrong with them', async () => {
    const page = await openPage();
    await page.answer();
    await page.change(page.side(0).querySelector('select')!, 'custom');
    expect(TestBed.inject(Router).url).toContain('aPeriod=custom');
    expect(page.side(0).querySelector('.issue')!.textContent).toContain('STATS.ISSUE.INCOMPLETE');
    expect(backend().match(URL_COMPARE)).toHaveLength(0);
    expect(page.instance()['exportSource']()).toBeNull();
    const [from, to] = page.side(0).querySelectorAll<HTMLInputElement>('input[type=date]');
    await page.change(from!, '2026-11-10');
    await page.change(to!, '2026-11-01');
    expect(page.side(0).querySelector('.issue')!.textContent).toContain('STATS.ISSUE.ORDER');
    await page.change(from!, '2020-01-01');
    await page.change(to!, '2026-11-01');
    expect(page.side(0).querySelector('.issue')!.textContent).toContain('STATS.ISSUE.TOOLONG');
    await page.change(from!, '2026-10-01');
    expect(page.side(0).querySelector('.issue')).toBeNull();
    const request = page.request();
    expect((request.request.body as { a: unknown }).a).toEqual({
      from: '2026-10-01',
      to: '2026-11-01',
    });
    await page.change(to!, '');
    expect(TestBed.inject(Router).url).not.toContain('aTo');
    await page.answer(answerOf(), request).catch(() => undefined);
  });

  it('ignores what the URL carries that is not a period, a day or an id', async () => {
    const page = await openPage(`${BASE}?aPeriod=eternity&aPlaces=zz&aOperators=zz`);
    const request = page.request();
    expect((request.request.body as { a: unknown }).a).toEqual({ period: 'previousMonth' });
    await page.answer(answerOf(), request);
  });

  it('does not ask while a custom period of a side has days that are not real days', async () => {
    const page = await openPage(`${BASE}?bPeriod=custom&bFrom=nope&bTo=2026-02-30`);
    expect(page.side(1).querySelector('.issue')!.textContent).toContain('STATS.ISSUE.INCOMPLETE');
    expect(backend().match(URL_COMPARE)).toHaveLength(0);
  });

  it('limits a side to its stores and operators, and each side has its own', async () => {
    const page = await openPage();
    await page.answer();
    const boxes = page.side(1).querySelectorAll<HTMLInputElement>('.places-panel input');
    boxes[0]!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).toContain(`bPlaces=${P1}`);
    expect(page.side(1).querySelector('.summary-text')!.textContent).toContain(
      'STATS.FILTER.PLACES_CHOSEN',
    );
    expect(page.side(0).querySelector('.summary-text')!.textContent).toContain(
      'STATS.FILTER.ALL_PLACES',
    );
    let request = page.request();
    expect((request.request.body as { b: unknown }).b).toEqual({
      period: 'thisMonth',
      places: [P1],
    });
    await page.answer(answerOf(), request);
    page.side(1).querySelector<HTMLElement>('.places-panel button')!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).not.toContain('bPlaces');
    await page.answer(answerOf(), page.request());
    page.side(0).querySelector<HTMLInputElement>('fc-stats-operator-filter input')!.click();
    await page.settle();
    request = page.request();
    expect((request.request.body as { a: unknown }).a).toEqual({
      period: 'previousMonth',
      filters: { operators: [U1] },
    });
    await page.answer(answerOf(), request);
    page.side(0).querySelector<HTMLInputElement>('fc-stats-operator-filter input')!.click();
    await page.settle();
    expect(TestBed.inject(Router).url).not.toContain('aOperators');
    await page.answer(answerOf(), page.request());
  });

  it('says when the stores or the operators cannot be read', async () => {
    const page = await openPage(BASE, 'fail');
    await page.answer();
    expect(page.instance()['usersState']()).toBe('error');
    page
      .side(0)
      .querySelector<HTMLElement>('fc-stats-operator-filter [role=alert] + button')!
      .click();
    await page.settle();
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [user(U1)], page: { limit: 100, next: null } });
    await page.settle();
    expect(page.instance()['usersState']()).toBe('ready');
  });

  it('reads the operators again from the retry of the second side too', async () => {
    const page = await openPage(BASE, 'fail');
    await page.answer();
    page
      .side(1)
      .querySelector<HTMLElement>('fc-stats-operator-filter [role=alert] + button')!
      .click();
    await page.settle();
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [user(U1)], page: { limit: 100, next: null } });
    await page.settle();
    expect(page.instance()['usersState']()).toBe('ready');
  });

  it('shows the totals, a line per measure with A, B, the difference and the percentage', async () => {
    const page = await openPage();
    await page.answer();
    const lines = page.cells(page.section('STATS.COMPARE.SECTION.total'));
    expect(lines).toHaveLength(TOTAL_MEASURES.length);
    expect(lines[0]).toEqual([
      'STATS.COLUMN.revenue',
      '100,00 €',
      '150,00 €',
      '▲ +50,00 €',
      '▲ +50%',
    ]);
    // a count is not an amount
    expect(lines[1]![1]).toBe('101');
    // a refund that rises is for the worse
    const refunds = [
      ...page.section('STATS.COMPARE.SECTION.total').querySelectorAll('tbody tr'),
    ][4]!;
    expect(refunds.querySelector('.delta')!.getAttribute('data-tone')).toBe('bad');
  });

  it('draws the sold by day number with a series per period', async () => {
    const page = await openPage();
    await page.answer();
    const chart = page.instance()['chart']();
    expect(chart.categories).toEqual(['1', '2']);
    expect(chart.series).toEqual([
      { name: 'STATS.COMPARE.SERIES_A', values: [10, 10] },
      { name: 'STATS.COMPARE.SERIES_B', values: [20, null] },
    ]);
    expect(page.section('STATS.COMPARE.SECTION.byDay').querySelector('fc-chart')).not.toBeNull();
    expect(page.instance()['formatMoney'](5)).toContain('5');
  });

  it('shows the ten best of A with B beside, and apart the best of B that A does not have', async () => {
    const page = await openPage();
    await page.answer();
    const products = page.section('STATS.COMPARE.SECTION.products');
    const [top, only] = [...products.querySelectorAll('fc-stats-compare-table')].map((table) =>
      page.cells(table),
    );
    expect(top!.map((line) => line[0])).toEqual(['Caffè', 'Tè']);
    expect(top![0]).toEqual(['Caffè', '100,00 €', '80,00 €', '▼ −20,00 €', '▼ −20%']);
    expect(only!.map((line) => line[0])).toEqual(['Birra']);
    expect(only![0]![4]).toBe('● –');
    // the categories and departments have no row of their own for B, and no second table
    expect(
      page.section('STATS.COMPARE.SECTION.categories').querySelectorAll('fc-stats-compare-table'),
    ).toHaveLength(1);
    expect(page.cells(page.section('STATS.COMPARE.SECTION.departments'))[0]![0]).toBe(
      'STATS.DEPARTMENT.NONE',
    );
  });

  it('shows the sold by company, store and operator with the total, naming what has no name', async () => {
    const page = await openPage();
    await page.answer();
    const companies = page.cells(page.section('STATS.COMPARE.SECTION.companies'));
    expect(companies.map((line) => line[0])).toEqual([
      'Azienda Uno',
      'STATS.COMPARE.NO_COMPANY',
      'STATS.ADVANCED.UNKNOWN',
      'STATS.COMPARE.TOTAL',
    ]);
    expect(page.cells(page.section('STATS.COMPARE.SECTION.places')).map((line) => line[0])).toEqual(
      ['Bar Roma', 'STATS.ADVANCED.UNKNOWN', 'STATS.COMPARE.TOTAL'],
    );
    expect(
      page.cells(page.section('STATS.COMPARE.SECTION.operators')).map((line) => line[0]),
    ).toEqual(['Rossi', 'STATS.OPERATOR.HIDDEN', 'STATS.OTHERS', 'STATS.COMPARE.TOTAL']);
  });

  describe('waterfalls', () => {
    const charts = (page: { section: (title: string) => Element }, title: string) =>
      [...page.section(title).querySelectorAll('fc-chart')].map(
        (node) =>
          (node as unknown as { __ngContext__: unknown }) && node.getAttribute('ng-reflect-kind'),
      );

    it('shows under the totals the way from the sold of A to the sold of B in two effects', async () => {
      const page = await openPage();
      await page.answer();
      const view = page.instance()['ticketSteps']();
      expect(view.label).toBe('STATS.COMPARE.WATERFALL.TICKET_TITLE');
      expect(view.categories).toEqual([
        'STATS.COMPARE.WATERFALL.START',
        'STATS.COMPARE.WATERFALL.VOLUME',
        'STATS.COMPARE.WATERFALL.TICKET',
        'STATS.COMPARE.WATERFALL.END',
      ]);
      const [start, volume, ticket, end] = view.series[0].values as number[];
      expect([start, end]).toEqual([100, 150]);
      expect(Math.round((start! + volume! + ticket!) * 100)).toBe(end! * 100);
      const section = page.section('STATS.COMPARE.WATERFALL.TICKET_TITLE');
      expect(section.querySelector('fc-chart')).not.toBeNull();
      expect(section.querySelector('.note')!.textContent).toContain(
        'STATS.COMPARE.WATERFALL.TICKET_NOTE',
      );
    });

    it('shows by store and by category the rows that changed, with a step for the rest', async () => {
      const page = await openPage();
      await page.answer();
      const places = page.section('STATS.COMPARE.SECTION.places');
      expect(places.querySelector('fc-chart')).not.toBeNull();
      expect(places.querySelector('h3')!.textContent).toContain(
        'STATS.COMPARE.WATERFALL.PLACES_TITLE',
      );
      const byPlace = page
        .instance()
        ['breakdowns']()
        .find((block: any) => block.id === 'places');
      expect(byPlace.waterfall.categories).toEqual([
        'STATS.COMPARE.WATERFALL.START',
        'Bar Roma',
        'STATS.COMPARE.WATERFALL.END',
      ]);
      expect(byPlace.waterfall.series[0].values).toEqual([101, -20, 81]);
      const byCategory = page
        .instance()
        ['rankings']()
        .find((block: any) => block.id === 'categories');
      expect(byCategory.waterfall.categories).toEqual([
        'STATS.COMPARE.WATERFALL.START',
        'Vini',
        'STATS.OTHERS',
        'STATS.COMPARE.WATERFALL.END',
      ]);
      expect(
        page.section('STATS.COMPARE.SECTION.categories').querySelector('fc-chart'),
      ).not.toBeNull();
    });

    it('has no waterfall in the other tables', async () => {
      const page = await openPage();
      await page.answer();
      for (const id of ['products', 'departments']) {
        expect(page.section(`STATS.COMPARE.SECTION.${id}`).querySelector('fc-chart')).toBeNull();
      }
      for (const id of ['companies', 'operators']) {
        expect(page.section(`STATS.COMPARE.SECTION.${id}`).querySelector('fc-chart')).toBeNull();
      }
    });

    it('shows them empty and loading while the answer is read, and none when there is nothing', async () => {
      const page = await openPage();
      const loading = page.instance()['ticketSteps']();
      expect(loading.categories).toEqual([]);
      expect(page.instance()['breakdowns']()[1].waterfall.categories).toEqual([]);
      await page.answer(emptyAnswer());
      expect(page.instance()['ticketSteps']()).toBeNull();
      expect(page.instance()['breakdowns']()[1].waterfall).toBeNull();
      expect(page.root.querySelector('fc-chart[kind="waterfall"]')).toBeNull();
    });
  });

  it('puts the info button of its guide next to the title of every block, when the server has it', async () => {
    const ids = [
      'compare.total',
      'compare.ticketWaterfall',
      'compare.byDay',
      'compare.rankings',
      'compare.breakdowns',
      'compare.contribution',
    ];
    const page = await openPage(
      BASE,
      [user(U1)],
      ids.map((id) => ({ id, title: id, text: 'Che cosa è.', related: [] })),
    );
    await page.answer();
    const guideOf = (heading: Element) =>
      heading.querySelector('fc-stats-guide button') === null
        ? null
        : heading.querySelector('fc-stats-guide')!.getAttribute('guide');
    // the guide of a card is in its corner, the one of a waterfall by contribution above its chart
    const headings = (title: string) =>
      [...page.section(title).querySelectorAll('.info, .data > .heading')].map(guideOf);
    expect(headings('STATS.COMPARE.SECTION.total')).toEqual(['compare.total']);
    expect(headings('STATS.COMPARE.WATERFALL.TICKET_TITLE')).toEqual(['compare.ticketWaterfall']);
    expect(headings('STATS.COMPARE.SECTION.byDay')).toEqual(['compare.byDay']);
    for (const id of ['products', 'departments']) {
      expect(headings(`STATS.COMPARE.SECTION.${id}`)).toEqual(['compare.rankings']);
    }
    expect(headings('STATS.COMPARE.SECTION.categories')).toEqual([
      'compare.rankings',
      'compare.contribution',
    ]);
    for (const id of ['companies', 'operators']) {
      expect(headings(`STATS.COMPARE.SECTION.${id}`)).toEqual(['compare.breakdowns']);
    }
    expect(headings('STATS.COMPARE.SECTION.places')).toEqual([
      'compare.breakdowns',
      'compare.contribution',
    ]);
  });

  it('shows empty tables for the queries the answer does not have', async () => {
    const page = await openPage();
    await page.answer(emptyAnswer());
    expect(page.root.querySelectorAll('fc-empty-state').length).toBeGreaterThan(0);
    expect(page.root.querySelector('.subtitle')!.textContent).toContain('STATS.COMPARE.PERIODS');
  });

  it('exports the comparison through its own route, with the body and the tables of the page', async () => {
    const page = await openPage();
    expect(page.instance()['exportSource']()).toBeNull();
    await page.answer();
    const source = page.instance()['exportSource']();
    expect(Object.keys(source.query)).toEqual(['a', 'b', 'queries']);
    expect(source.report.sections).toHaveLength(8);
    expect(
      source.report.sections.find((s: { query: string }) => s.query === 'operators').columns[0]
        .values,
    ).toEqual({ h1: 'STATS.OPERATOR.HIDDEN_ONE', h2: 'STATS.OPERATOR.HIDDEN_ONE' });
    expect(
      page.harness.fixture.debugElement.query(By.css('fc-stats-export')).componentInstance.route(),
    ).toBe('compare/export');
  });

  it('shows a failure of the comparison with a retry, and the cancel of a running one', async () => {
    const page = await openPage();
    const first = page.request();
    // every card shows the wait, one of them announces it
    const waits = page.root.querySelectorAll('fc-stats-extraction-status');
    expect(waits).toHaveLength(page.root.querySelectorAll('fc-widget-card').length);
    expect(page.root.querySelectorAll('fc-stats-extraction-status [role=status]').length).toBe(1);
    expect(page.root.querySelector('.data')!.hasAttribute('hidden')).toBe(true);
    page.root.querySelector<HTMLElement>('fc-stats-extraction-status button')!.click();
    await page.settle();
    expect(first.cancelled).toBe(true);
    expect(page.root.querySelector('fc-stats-extraction-status')!.textContent).toContain(
      'STATS.PROGRESS.CANCELLED',
    );
    page.root.querySelector<HTMLElement>('fc-stats-extraction-status button')!.click();
    await page.settle();
    page
      .request()
      .flush(
        { error: { code: 'VALIDATION_ERROR', message: 'no', requestId: 'r1' } },
        { status: 422, statusText: 'Unprocessable' },
      );
    await page.settle();
    const cards = page.root.querySelectorAll('.sections fc-widget-card');
    expect(cards.length).toBeGreaterThan(1);
    for (const card of cards) {
      expect(card.textContent).toContain('STATS.ERROR.VALIDATION');
    }
    // "Riprova" of every card reads again (a second ask while it runs changes nothing)
    for (const card of page.harness.fixture.debugElement.queryAll(By.css('fc-widget-card'))) {
      card.triggerEventHandler('retry');
    }
    await page.settle();
    await page.answer();
    expect(page.root.querySelector('.sections fc-widget-card .state')).toBeNull();
  });

  it('lays every card out on a row of its own, so that no table scrolls', async () => {
    const page = await openPage();
    await page.answer();
    const spans = [...page.root.querySelectorAll('.sections fc-widget-card')].map(
      (card) =>
        `${card.querySelector('h2')!.textContent!.trim()}:${card.getAttribute('data-span')}`,
    );
    expect(spans).toEqual([
      'STATS.COMPARE.SECTION.total:full',
      'STATS.COMPARE.WATERFALL.TICKET_TITLE:full',
      'STATS.COMPARE.SECTION.byDay:full',
      'STATS.COMPARE.SECTION.products:full',
      'STATS.COMPARE.SECTION.categories:full',
      'STATS.COMPARE.SECTION.departments:full',
      'STATS.COMPARE.SECTION.companies:full',
      'STATS.COMPARE.SECTION.places:full',
      'STATS.COMPARE.SECTION.operators:full',
    ]);
  });

  it('saves the CSV of every card: both periods, then what the card shows', async () => {
    const page = await openPage();
    const saveText = vi
      .spyOn(TestBed.inject(StatsExportApi), 'saveText')
      .mockImplementation(() => undefined);
    expect(page.root.querySelector('.sections fc-widget-card .actions > button')).toBeNull();
    const data = answerOf();
    await page.answer({
      ...data,
      tables: {
        ...data.tables,
        byDay: result(
          [
            ...data.tables!['byDay']!.rows,
            rowOf({ dayIndex: 3, dayA: null, dayB: '2026-11-07' }, 0, 5, 'revenue'),
            rowOf({ dayIndex: null, dayA: null, dayB: null }, 1, 1, 'revenue'),
          ],
          'revenue',
        ),
      },
    });
    const cards = [...page.root.querySelectorAll('.sections fc-widget-card')];
    for (const card of cards) {
      card.querySelector<HTMLButtonElement>('.actions > button')!.click();
    }
    const files = saveText.mock.calls.map(([text, type, name]) => ({
      type,
      name,
      lines: text.split('\r\n'),
    }));
    expect(files.map((file) => file.type)).toEqual(cards.map(() => 'text/csv;charset=utf-8'));
    expect(files.map((file) => file.name)).toEqual(
      [
        'section-total',
        'waterfall-ticket-title',
        'section-byday',
        'section-products',
        'section-categories',
        'section-departments',
        'section-companies',
        'section-places',
        'section-operators',
      ].map((name) => `stats-compare-${name}-2026-11-05_2026-11-05.csv`),
    );
    const periods = [
      '"STATS.COMPARE.SIDE_A";"STATS.COMPARISON.RANGE {""from"":""01/10"",""to"":""31/10""}"',
      '"STATS.COMPARE.SIDE_B";"gio 05/11"',
    ];
    for (const file of files) {
      expect(file.lines.slice(1, 3)).toEqual(periods);
    }
    const [total, ticket, byDay, products, categories, , companies, places] = files.map((file) =>
      file.lines.slice(4),
    );
    // Counts as counts, amounts and the change in percent with 2 decimals.
    expect(total!.slice(2, 4)).toEqual([
      '"STATS.COLUMN.revenue";100,00;150,00;50,00;50,00',
      '"STATS.COLUMN.salesCount";101;150;49;48,51',
    ]);
    expect(ticket!.slice(2, 6)).toEqual([
      '"STATS.COMPARE.WATERFALL.START";100,00',
      '"STATS.COMPARE.WATERFALL.VOLUME";48,76',
      '"STATS.COMPARE.WATERFALL.TICKET";1,24',
      '"STATS.COMPARE.WATERFALL.END";150,00',
    ]);
    // The days by number, with no amount where a side has no such day; no row without a number.
    expect(byDay!.slice(2)).toEqual([
      '"1";"2026-10-01";"2026-11-05";10,00;20,00',
      '"2";"2026-10-02";"";10,00;',
      '"3";"";"2026-11-07";;5,00',
      '',
    ]);
    // A ranking: the best of A, then apart the best of B that A does not have.
    expect(products).toEqual([
      '"STATS.COMPARE.TOP_A"',
      '"STATS.COLUMN.product";"STATS.COMPARE.A";"STATS.COMPARE.B";"STATS.COMPARE.DIFF";"STATS.COMPARE.PCT"',
      '"Caffè";100,00;80,00;-20,00;-20,00',
      '"Tè";50,00;60,00;10,00;20,00',
      '',
      '"STATS.COMPARE.ONLY_B"',
      '"STATS.COLUMN.product";"STATS.COMPARE.A";"STATS.COMPARE.B";"STATS.COMPARE.DIFF";"STATS.COMPARE.PCT"',
      '"Birra";0,00;90,00;90,00;',
      '',
    ]);
    // With a waterfall it comes first.
    expect(categories![0]).toBe('"STATS.COMPARE.WATERFALL.CATEGORIES_TITLE"');
    expect(categories!.at(-2)).toBe('"Vini";10,00;5,00;-5,00;-50,00');
    expect(companies!.at(-2)).toBe('"STATS.COMPARE.TOTAL";100,00;81,00;-19,00;-19,00');
    expect(places![0]).toBe('"STATS.COMPARE.WATERFALL.PLACES_TITLE"');
    expect(places!.at(-2)).toBe('"STATS.COMPARE.TOTAL";101,00;81,00;-20,00;-19,80');
  });

  it('gives the whole row to the totals when there is no waterfall beside them', async () => {
    const page = await openPage();
    await page.answer(emptyAnswer());
    expect(page.section('STATS.COMPARE.SECTION.total').getAttribute('data-span')).toBe('full');
  });

  it('says under a ranking or a table that the server cut its rows on a side', async () => {
    const page = await openPage();
    const data = answerOf();
    await page.answer({
      ...data,
      tables: {
        ...data.tables,
        products: { ...data.tables!['products']!, truncated: { a: false, b: true } },
        places: { ...data.tables!['places']!, truncated: { a: true, b: false } },
      },
    });
    const note = (title: string) =>
      [...page.section(title).querySelectorAll('.note')].map((node) => node.textContent);
    expect(note('STATS.COMPARE.SECTION.products')).toEqual([
      'STATS.COMPARE.TRUNCATED {"limit":1000}',
    ]);
    expect(note('STATS.COMPARE.SECTION.places')).toEqual(['STATS.COMPARE.TRUNCATED {"limit":200}']);
    expect(note('STATS.COMPARE.SECTION.companies')).toEqual([]);
    expect(note('STATS.COMPARE.SECTION.categories')).toEqual([]);
  });
});
