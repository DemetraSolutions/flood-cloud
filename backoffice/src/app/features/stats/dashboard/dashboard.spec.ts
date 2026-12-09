import { EMPTY } from 'rxjs';
import { TestRequest } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { backend, failStream } from '../../../../testing/api';
import {
  openStats,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { DASHBOARD_VIEWS } from './dashboard-views';

const BASE = `/groups/${STATS_GROUP}/stats`;
const PLACE = '665f1c2e9b1d4a0012ab3421';

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ');

const ANSWER = statsAnswer({
  kpi: statsResult([], {
    revenue: 1234.5,
    salesCount: 100,
    averageTicket: 12.35,
    revenueWithCovers: 800,
    covers: 40,
    averagePerCover: 20,
  }),
  byType: statsResult(
    [
      { documentType: 'receipt', revenue: 1000 },
      { documentType: 'invoice', revenue: 234.5 },
    ],
    { revenue: 1234.5 },
  ),
  byHour: statsResult(
    [
      { hour: 5, revenue: 10 },
      { hour: 23, revenue: 90 },
    ],
    { revenue: 100 },
  ),
  byPlace: statsResult([{ place: PLACE, placeLabel: 'Bar Roma', revenue: 1234.5 }], {
    revenue: 1234.5,
  }),
  placeType: statsResult(
    [
      {
        place: PLACE,
        placeLabel: 'Bar Roma',
        documentType: 'receipt',
        salesCount: 90,
        revenue: 1000,
      },
      {
        place: PLACE,
        placeLabel: 'Bar Roma',
        documentType: 'invoice',
        salesCount: 10,
        revenue: 234.5,
      },
    ],
    { salesCount: 100, revenue: 1234.5 },
  ),
});

async function open(url = BASE, providers: Parameters<typeof openStats>[1] = {}) {
  const page = await openStats(url, providers);
  let taken: TestRequest | null = null;
  return {
    ...page,
    /** Answers the request of the page (the one looked at with `request`) and lets it draw. */
    async answer(body = ANSWER) {
      (taken ?? backend().expectOne(STATS_QUERY_URL)).flush(statsStreamText(body));
      taken = null;
      await page.settle();
    },
    /** The request of the page, to look at it (it is answered by `answer`). */
    request: () => (taken ??= backend().expectOne(STATS_QUERY_URL)),
    /** Forgets the request looked at (it was answered by hand). */
    forget: () => (taken = null),
    texts: (selector: string) =>
      [...page.root.querySelectorAll(selector)].map((node) => plain(node.textContent!.trim())),
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
  };
}

describe('Dashboard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
  });

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is the first page of the statistics and opens on the current month', async () => {
    const { root, request, answer } = await open();
    const sent = request().request;
    expect(sent.method).toBe('POST');
    expect(sent.body).toEqual({
      period: 'thisMonth',
      queries: DASHBOARD_VIEWS.thisMonth.queries,
    });
    await answer();
    expect(root.querySelector('fc-stats-dashboard')).not.toBeNull();
    const tab = root.querySelector('[role=tab][aria-selected=true]')!;
    expect(tab.textContent!.trim()).toBe('Dicembre');
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(tab.id);
  });

  it('puts the info button of its guide next to the title of a block, when the server has it', async () => {
    const { root, answer, section } = await open(BASE, {
      guides: [{ id: 'dashboard.sales', title: 'Venduto', text: 'Che cosa è.', related: [] }],
    });
    await answer();
    expect(section('STATS.SECTION.SALES').querySelector('fc-stats-guide button')).not.toBeNull();
    expect(section('STATS.SECTION.COVERS').querySelector('fc-stats-guide button')).toBeNull();
    expect(root.querySelectorAll('fc-stats-guide button')).toHaveLength(1);
  });

  it('has a tab per period, the months and the year named', async () => {
    const { texts, request } = await open();
    expect(texts('[role=tab]')).toEqual([
      'STATS.PERIOD.TODAY',
      'STATS.PERIOD.YESTERDAY',
      'STATS.DASHBOARD.WEEK',
      'Dicembre',
      'Novembre',
      'STATS.DASHBOARD.YEAR {"year":2026}',
    ]);
    request().flush(statsStreamText(ANSWER));
  });

  it('shows the sales and the covers as big numbers, and says the days the server resolved', async () => {
    const { texts, answer, root, section } = await open();
    await answer();
    expect(texts('fc-stats-section:nth-of-type(1) dd.value')).toEqual([
      '1234,50 €',
      '100',
      '12,35 €',
    ]);
    expect(texts('fc-stats-section:nth-of-type(2) dd.value')).toEqual([
      '800,00 €',
      '40',
      '20,00 €',
    ]);
    expect(section('STATS.SECTION.SALES')).not.toBeNull();
    expect(root.querySelector('.resolved')!.textContent).toContain(
      'STATS.FILTER.RESOLVED {"from":"1 nov 2026","to":"30 nov 2026"}',
    );
  });

  it('draws the sold by document type and by store, and the table of stores and types with its totals', async () => {
    const { answer, section } = await open();
    await answer();
    const rows = (title: string, selector: string) =>
      [...section(title).querySelectorAll(selector)].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );
    expect(rows('STATS.SECTION.REVENUE_BY_TYPE', 'fc-chart tbody tr')).toEqual([
      ['STATS.CODE.documentType.receipt', '1000,00 €'],
      ['STATS.CODE.documentType.invoice', '234,50 €'],
    ]);
    expect(rows('STATS.SECTION.REVENUE_BY_PLACE', 'fc-chart tbody tr')).toEqual([
      ['Bar Roma', '1234,50 €'],
    ]);
    // The table sits under the chart, in the same card, with the share of each row.
    expect(rows('STATS.SECTION.REVENUE_BY_TYPE', 'fc-stats-table tbody tr')).toEqual([
      ['STATS.CODE.documentType.receipt', '1000,00 €', '81%'],
      ['STATS.CODE.documentType.invoice', '234,50 €', '19%'],
    ]);
    expect(
      [...section('STATS.SECTION.PLACE_TYPE').querySelectorAll('thead th')].map(
        (cell) => cell.textContent,
      ),
    ).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.documentType',
      'STATS.COLUMN.salesCount',
      'STATS.COLUMN.mainShare',
      'STATS.COLUMN.revenue',
    ]);
    expect(rows('STATS.SECTION.PLACE_TYPE', 'tbody tr')).toEqual([
      ['Bar Roma', 'STATS.CODE.documentType.receipt', '90', '90%', '1000,00 €'],
      ['Bar Roma', 'STATS.CODE.documentType.invoice', '10', '10%', '234,50 €'],
    ]);
    expect(rows('STATS.SECTION.PLACE_TYPE', 'tfoot tr')).toEqual([
      ['STATS.TOTAL', '', '100', '100%', '1234,50 €'],
    ]);
  });

  it('has no chart by hour for a month', async () => {
    const { answer, root } = await open();
    await answer();
    expect(root.textContent).not.toContain('STATS.SECTION.REVENUE_BY_HOUR');
  });

  it('keeps the tab in the URL and reads it again: today asks the day in progress apart from the breakdowns', async () => {
    const { root, answer, request, settle } = await open();
    await answer();
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[0]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect(TestBed.inject(Router).url).toBe(`${BASE}?vs=off&tab=today`);
    expect(request().request.body).toEqual({
      period: 'today',
      queries: DASHBOARD_VIEWS.today.queries,
    });
    // The figures and the chart by hour are the view `todayPace`, one request with the stores only.
    const view = backend().expectOne(STATS_VIEW_URL);
    expect(view.request.body).toEqual({ view: 'todayPace' });
    expect(root.querySelector('fc-today-pace')).not.toBeNull();
    await answer();
    view.flush(statsStreamText(viewAnswer('todayPace', null)));
    await settle();
    expect(root.querySelector('fc-stats-section dl.figures')).toBeNull();
  });

  it('shows the day in progress only on the tab of today', async () => {
    const { root, answer } = await open();
    await answer();
    expect(root.querySelector('fc-today-pace')).toBeNull();
    backend().expectNone(STATS_VIEW_URL);
  });

  it('draws the trend under each figure: by day for a month, the sold in each day', async () => {
    const { root, answer } = await open();
    await answer(
      statsAnswer({
        ...ANSWER.results,
        trend: statsResult(
          [
            { day: '2026-11-01', revenue: 10, salesCount: 1, averageTicket: 10 },
            { day: '2026-11-02', revenue: 30, salesCount: 2, averageTicket: 15 },
          ],
          {},
        ),
      }),
    );
    const sparks = [...root.querySelectorAll('fc-stats-section fc-sparkline svg')];
    // The covers have no value in these rows: nothing to draw.
    expect(sparks).toHaveLength(3);
    expect(sparks[0]!.getAttribute('aria-label')).toBe(
      'STATS.SPARK.DAY {"measure":"STATS.COLUMN.revenue"}',
    );
    expect(sparks[0]!.querySelector('path.line')!.getAttribute('d')).toBe('M2 26 L2 26 L98 2');
    // No comparison here: nothing dashed.
    expect(root.querySelector('fc-sparkline path.reference')).toBeNull();
  });

  it('opens on the tab of the URL, ignoring a wrong one, and keeps only the stores of the filters', async () => {
    const { request, answer, root } = await open(
      `${BASE}?tab=yesterday&period=lastWeek&fromTime=08:00&places=${PLACE}`,
    );
    expect(request().request.body).toEqual({
      period: 'yesterday',
      places: [PLACE],
      queries: DASHBOARD_VIEWS.yesterday.queries,
    });
    await answer();
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.PERIOD.YESTERDAY',
    );
  });

  it('opens on the month for a tab that does not exist', async () => {
    const { request, root } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { period: string }).period).toBe('thisMonth');
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'Dicembre',
    );
  });

  it('asks the filter bar for the stores only, and gives back the period and the hours when it goes', async () => {
    const { root, answer, settle, harness } = await open();
    await answer();
    expect(root.querySelector('form select')).toBeNull();
    expect(root.querySelector('form input[type="time"]')).toBeNull();
    expect(root.querySelector('form details.places')).not.toBeNull();
    await harness.navigateByUrl(`${BASE}/sales?tab=payments&vs=off`);
    await settle();
    expect(root.querySelector('form select')).not.toBeNull();
    backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(ANSWER));
  });

  it('shows 0 for every big number when there are no sales, and the empty states for the rest', async () => {
    const { texts, answer, root } = await open();
    await answer(statsAnswer({}));
    expect(texts('dd.value')).toEqual(['0,00 €', '0', '0,00 €', '0,00 €', '0', '0,00 €']);
    // Without rows there is no trend to draw.
    expect(root.querySelector('fc-sparkline svg')).toBeNull();
    expect(root.querySelectorAll('fc-chart fc-empty-state')).toHaveLength(2);
    expect(root.querySelector('fc-stats-table fc-empty-state')).not.toBeNull();
  });

  it('says when the period is too heavy, and tries again on request', async () => {
    const { root, settle, request, forget } = await open();
    request().flush(
      { error: { code: 'STATS_TOO_HEAVY', message: 'x' } },
      { status: 503, statusText: 'x' },
    );
    forget();
    await settle();
    // Every card says it, and each one tries the whole page again.
    const errors = [...root.querySelectorAll('fc-stats-section .state')];
    expect(errors).toHaveLength(root.querySelectorAll('fc-stats-section').length);
    expect(errors[0]!.textContent).toContain('STATS.ERROR.TOO_HEAVY');
    expect(root.querySelector('fc-stats-section .data')).toBeNull();
    errors[0]!.querySelector('button')!.click();
    await settle();
    request().flush(statsStreamText(ANSWER));
    forget();
    await settle();
    expect(root.querySelector('fc-stats-section .state')).toBeNull();
    expect(root.querySelector('fc-stats-section .data')).not.toBeNull();
  });

  it('reports a failure of the service with the generic words', async () => {
    const { root, settle } = await open();
    failStream(backend(), `/v1/groups/${STATS_GROUP}/stats/query/stream`, 'STATS_UNAVAILABLE');
    await settle();
    expect(root.querySelector('fc-stats-section .state')!.textContent).toContain(
      'STATS.ERROR.UNAVAILABLE',
    );
  });

  it('exports what it shows: the same request and a report of its charts and tables', async () => {
    const download = vi.fn(() => EMPTY);
    const { root, answer, settle, request } = await open(BASE, {
      providers: [{ provide: StatsExportApi, useValue: { download } }],
    });
    const button = root.querySelector<HTMLButtonElement>('fc-stats-export button')!;
    expect(button.disabled).toBe(true);
    await answer();
    expect(button.disabled).toBe(false);
    button.click();
    await settle();
    root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[0].click();
    await settle();
    expect(download).toHaveBeenCalledOnce();
    const [groupId, sent] = download.mock.calls[0] as unknown as [
      string,
      {
        format: string;
        query: unknown;
        report: { title: string; sections: { title: string; chart?: { kind: string } }[] };
      },
    ];
    expect(groupId).toBe(STATS_GROUP);
    expect(sent.format).toBe('csv');
    // The query of the sparklines is for the page only: the file does not say it.
    expect(sent.query).toEqual({
      period: 'thisMonth',
      queries: DASHBOARD_VIEWS.thisMonth.queries.filter((query) => query.id !== 'trend'),
    });
    expect(sent.report.title).toBe('STATS.DASHBOARD.REPORT_TITLE');
    expect(sent.report.sections.map((section) => section.title)).toEqual([
      'STATS.SECTION.SALES',
      'STATS.SECTION.COVERS',
      'STATS.SECTION.REVENUE_BY_TYPE',
      'STATS.SECTION.REVENUE_BY_PLACE',
      'STATS.SECTION.PLACE_TYPE',
    ]);
    expect(sent.report.sections.map((section) => section.chart?.kind)).toEqual([
      undefined,
      undefined,
      'bar-horizontal',
      'bar-horizontal',
      undefined,
    ]);
    expect(request).toBeDefined();
  });
});
