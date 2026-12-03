import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import { openStats, STATS_GROUP } from '../../../../testing/stats';
import { StatsFilters } from '../stats-filters';
import { Compare } from './compare';
import { cmp } from '../../../../testing/compare';
import { CompareAnswer, CompareResult, CompareRow, TOTAL_MEASURES } from './compare-views';

const BASE = `/groups/${STATS_GROUP}/stats/compare`;
const URL_COMPARE = `${API}/v1/groups/${STATS_GROUP}/stats/compare/stream`;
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

function answerOf(): CompareAnswer {
  return {
    meta: {
      a: { period: { from: '2026-10-01', to: '2026-10-31' } },
      b: { period: { from: '2026-11-05', to: '2026-11-05' } },
    },
    results: {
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

const stream = (data: CompareAnswer) =>
  `${JSON.stringify({ type: 'progress', done: 1, total: 2 })}\n${JSON.stringify({ type: 'result', data })}\n`;

const user = (id: string) => ({
  id,
  username: 'rossi',
  firstName: 'Mario',
  lastName: 'Rossi',
  hiddenInStats: false,
});

async function openPage(url = BASE, users: object[] | 'fail' = [user(U1)]) {
  const page = await openStats(url);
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
    async answer(data: CompareAnswer = answerOf(), request = backend().expectOne(URL_COMPARE)) {
      request.flush(stream(data));
      await page.settle();
    },
    side: (index: 0 | 1) => page.root.querySelectorAll('fc-stats-compare-side')[index]!,
    section: (title: string) =>
      [...page.root.querySelectorAll('.sections section')].find(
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

  it('asks for the previous month against the current one, with the questions of the page', async () => {
    const page = await openPage();
    const request = page.request();
    const body = request.request.body as { a: unknown; b: unknown; queries: { id: string }[] };
    expect(body.a).toEqual({ period: 'previousMonth' });
    expect(body.b).toEqual({ period: 'thisMonth' });
    expect(body.queries.map((query) => query.id)).toEqual([
      'total',
      'byDay',
      'products',
      'categories',
      'departments',
      'companies',
      'places',
      'operators',
    ]);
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
    await page.harness.navigateByUrl(`/groups/${STATS_GROUP}/stats/sales`);
    expect(filters.scope()).toBe('full');
    backend().match(`${API}/v1/groups/${STATS_GROUP}/stats/query/stream`);
    backend().match(`${API}/v1/groups/${STATS_GROUP}/stats/compare/stream`);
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
    expect(page.root.querySelector('.periods')!.textContent).toContain('STATS.COMPARE.PERIODS');
    expect(page.root.querySelector('.periods')!.textContent).toContain('STATS.COMPARE.RANGE');
    expect(page.root.querySelector('.periods')!.textContent).toContain('5 nov 2026');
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
      await page.answer({ ...answerOf(), results: {} });
      expect(page.instance()['ticketSteps']()).toBeNull();
      expect(page.instance()['breakdowns']()[1].waterfall).toBeNull();
      expect(page.root.querySelector('fc-chart[kind="waterfall"]')).toBeNull();
    });
  });

  it('shows empty tables for the queries the answer does not have', async () => {
    const page = await openPage();
    await page.answer({ ...answerOf(), results: {} });
    expect(page.root.querySelectorAll('fc-empty-state').length).toBeGreaterThan(0);
    expect(page.root.querySelector('.periods')!.textContent).toContain('STATS.COMPARE.PERIODS');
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
    expect(page.root.querySelector('fc-stats-progress-bar')).not.toBeNull();
    page.root.querySelector<HTMLElement>('fc-stats-progress-bar button')!.click();
    await page.settle();
    expect(first.cancelled).toBe(true);
    expect(page.root.querySelector('fc-error-state')!.textContent).toContain(
      'STATS.PROGRESS.CANCELLED',
    );
    page.root.querySelector<HTMLElement>('fc-error-state button')!.click();
    await page.settle();
    page
      .request()
      .flush(
        { error: { code: 'VALIDATION_ERROR', message: 'no', requestId: 'r1' } },
        { status: 422, statusText: 'Unprocessable' },
      );
    await page.settle();
    expect(page.root.querySelector('fc-error-state')!.textContent).toContain(
      'STATS.ERROR.VALIDATION',
    );
    page.root.querySelector<HTMLElement>('fc-error-state button')!.click();
    await page.settle();
    await page.answer();
  });
});
