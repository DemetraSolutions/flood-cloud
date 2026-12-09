import { TestBed } from '@angular/core/testing';
import { EMPTY, Subject, throwError } from 'rxjs';
import { HttpEventType } from '@angular/common/http';
import { API, backend, failStream } from '../../../../testing/api';
import {
  cardControl,
  compareAnswer,
  compareResult,
  compareRow,
  openStats,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
} from '../../../../testing/stats';
import { ApiError } from '../../../core/api/api-error';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { StatsExportApi } from '../stats-export-api';
import { StatsProgress } from '../stats-stream';
import { AnyViewResponse, DailyResult } from '../stats-views';
import { StatsRow } from '../stats.types';
import { SALES_VIEWS } from './sales-views';

const BASE = `/groups/${STATS_GROUP}/stats/sales`;
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';

/**
 * What the view `salesByDay` derives (`derive.ts` of the service) from the answers of the query by
 * day of each test: the days with their moving average and the calendar of the period.
 */
/** A single day, 17 November, as the whole period. */
const DAY_ONE: DailyResult = {
  measure: 'revenue',
  window: 7,
  period: { from: '2026-11-17', to: '2026-11-17' },
  days: [{ day: '2026-11-17', value: 40, average: null }],
  calendar: {
    weeks: ['2026-11-16'],
    rows: [[null], [{ day: '2026-11-17', value: 40 }], [null], [null], [null], [null], [null]],
  },
};

/** Three days (1, 7 and 9 November) over 1 to 28 November: four weeks and a day, the first of them starting on Sunday the 1st. */
const DAYS_28: DailyResult = {
  measure: 'revenue',
  window: 7,
  period: { from: '2026-11-01', to: '2026-11-28' },
  days: [
    { day: '2026-11-01', value: 7, average: null },
    { day: '2026-11-07', value: 14, average: 3 },
    { day: '2026-11-09', value: 7, average: 3 },
  ],
  calendar: {
    weeks: ['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'],
    rows: [
      [
        null,
        { day: '2026-11-02', value: 0 },
        { day: '2026-11-09', value: 7 },
        { day: '2026-11-16', value: 0 },
        { day: '2026-11-23', value: 0 },
      ],
      [
        null,
        { day: '2026-11-03', value: 0 },
        { day: '2026-11-10', value: 0 },
        { day: '2026-11-17', value: 0 },
        { day: '2026-11-24', value: 0 },
      ],
      [
        null,
        { day: '2026-11-04', value: 0 },
        { day: '2026-11-11', value: 0 },
        { day: '2026-11-18', value: 0 },
        { day: '2026-11-25', value: 0 },
      ],
      [
        null,
        { day: '2026-11-05', value: 0 },
        { day: '2026-11-12', value: 0 },
        { day: '2026-11-19', value: 0 },
        { day: '2026-11-26', value: 0 },
      ],
      [
        null,
        { day: '2026-11-06', value: 0 },
        { day: '2026-11-13', value: 0 },
        { day: '2026-11-20', value: 0 },
        { day: '2026-11-27', value: 0 },
      ],
      [
        null,
        { day: '2026-11-07', value: 14 },
        { day: '2026-11-14', value: 0 },
        { day: '2026-11-21', value: 0 },
        { day: '2026-11-28', value: 0 },
      ],
      [
        { day: '2026-11-01', value: 7 },
        { day: '2026-11-08', value: 0 },
        { day: '2026-11-15', value: 0 },
        { day: '2026-11-22', value: 0 },
        null,
      ],
    ],
  },
};

/** The days of side B of a comparison (1 to 3 November), and the ones of its reference A (1 to 4 October). */
const DAYS_B: DailyResult = {
  measure: 'revenue',
  window: 7,
  period: { from: '2026-11-01', to: '2026-11-03' },
  days: [
    { day: '2026-11-01', value: 5, average: null },
    { day: '2026-11-02', value: 25, average: null },
    { day: '2026-11-03', value: 7, average: null },
  ],
  calendar: {
    weeks: ['2026-10-26', '2026-11-02'],
    rows: [
      [null, { day: '2026-11-02', value: 25 }],
      [null, { day: '2026-11-03', value: 7 }],
      [null, null],
      [null, null],
      [null, null],
      [null, null],
      [{ day: '2026-11-01', value: 5 }, null],
    ],
  },
};
const DAYS_A: DailyResult = {
  measure: 'revenue',
  window: 7,
  period: { from: '2026-10-01', to: '2026-10-04' },
  days: [
    { day: '2026-10-01', value: 10, average: null },
    { day: '2026-10-02', value: 20, average: null },
    { day: '2026-10-04', value: 3, average: null },
  ],
  calendar: {
    weeks: ['2026-09-28'],
    rows: [
      [null],
      [null],
      [null],
      [{ day: '2026-10-01', value: 10 }],
      [{ day: '2026-10-02', value: 20 }],
      [{ day: '2026-10-03', value: 0 }],
      [{ day: '2026-10-04', value: 3 }],
    ],
  },
};

/** Two days (7 and 9 November) over 2 to 28 November: 27 days. */
const DAYS_27: DailyResult = {
  measure: 'revenue',
  window: 7,
  period: { from: '2026-11-02', to: '2026-11-28' },
  days: [
    { day: '2026-11-07', value: 14, average: null },
    { day: '2026-11-09', value: 7, average: 3 },
  ],
  calendar: {
    weeks: ['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23'],
    rows: [
      [
        { day: '2026-11-02', value: 0 },
        { day: '2026-11-09', value: 7 },
        { day: '2026-11-16', value: 0 },
        { day: '2026-11-23', value: 0 },
      ],
      [
        { day: '2026-11-03', value: 0 },
        { day: '2026-11-10', value: 0 },
        { day: '2026-11-17', value: 0 },
        { day: '2026-11-24', value: 0 },
      ],
      [
        { day: '2026-11-04', value: 0 },
        { day: '2026-11-11', value: 0 },
        { day: '2026-11-18', value: 0 },
        { day: '2026-11-25', value: 0 },
      ],
      [
        { day: '2026-11-05', value: 0 },
        { day: '2026-11-12', value: 0 },
        { day: '2026-11-19', value: 0 },
        { day: '2026-11-26', value: 0 },
      ],
      [
        { day: '2026-11-06', value: 0 },
        { day: '2026-11-13', value: 0 },
        { day: '2026-11-20', value: 0 },
        { day: '2026-11-27', value: 0 },
      ],
      [
        { day: '2026-11-07', value: 14 },
        { day: '2026-11-14', value: 0 },
        { day: '2026-11-21', value: 0 },
        { day: '2026-11-28', value: 0 },
      ],
      [
        { day: '2026-11-08', value: 0 },
        { day: '2026-11-15', value: 0 },
        { day: '2026-11-22', value: 0 },
        null,
      ],
    ],
  },
};

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ');

async function open(url: string, providers: Parameters<typeof openStats>[1] = {}) {
  const page = await openStats(url, providers);
  return {
    ...page,
    /** The request of the page. */
    request: () => backend().expectOne(STATS_QUERY_URL),
    /** The request of a page that is a view of the server. */
    view: () => backend().expectOne(STATS_VIEW_URL),
    /** The comparison of a page that compares its queries. */
    compare: () => backend().expectOne(STATS_COMPARE_URL),
    /** Answers the view of the page. */
    async answerView(data: AnyViewResponse) {
      backend().expectOne(STATS_VIEW_URL).flush(statsStreamText(data));
      await page.settle();
    },
    /** Picks an option of the control of a card. */
    async pick(label: string, value: string) {
      const select = cardControl(page.root, label)!;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await page.settle();
    },
    async answer(body: ReturnType<typeof statsAnswer>) {
      backend().expectOne(STATS_QUERY_URL).flush(statsStreamText(body));
      // The mix of the types has its own request beside the page: it has no series here.
      for (const request of backend().match(STATS_VIEW_URL)) {
        request.flush(statsStreamText(viewAnswer('shareSeries', null, {}, {})));
      }
      await page.settle();
    },
    /** Answers the view of a tab that carries the answers of its queries as `tables`. */
    async answerTables(
      view: string,
      body: ReturnType<typeof statsAnswer>,
      model: unknown = null,
      params: Record<string, string> = {},
    ) {
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(
          statsStreamText({ ...viewAnswer(view, model, params, body.results), meta: body.meta }),
        );
      await page.settle();
    },
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
  };
}

/** The cells of the rows (or of the totals line) of the table of a block. */
function cells(block: Element, part: 'tbody' | 'tfoot' = 'tbody') {
  return [...block.querySelectorAll(`fc-stats-table ${part} tr`)].map((row) =>
    [...row.children].map((cell) => plain(cell.textContent!.trim())),
  );
}

describe('Sales', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
  });

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the stores', async () => {
    const { root, view } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.SALES.TAB.places',
      'STATS.SALES.TAB.daily',
      'STATS.SALES.TAB.types',
      'STATS.SALES.TAB.payments',
      'STATS.SALES.TAB.discounts',
      'STATS.SALES.TAB.seasonality',
      'STATS.SALES.TAB.rooms',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.SALES.TAB.places',
    );
    expect(root.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(
      root.querySelector('[role=tab][aria-selected=true]')!.id,
    );
    view().flush(statsStreamText(viewAnswer('placesProfile', null)));
  });

  it('sends the period, the hours and the stores of the filter bar, and the queries of the tab', async () => {
    const { view, settle, root } = await open(
      `${BASE}?period=lastWeek&fromTime=08:00&toTime=23:00&places=${P1},${P2}`,
    );
    const sent = view();
    expect(sent.request.body).toEqual({
      view: 'placesProfile',
      period: 'lastWeek',
      fromTime: '08:00',
      toTime: '23:00',
      places: [P1, P2],
      tables: true,
    });
    sent.flush(
      statsStreamText({
        ...viewAnswer('placesProfile', null),
        meta: statsAnswer({}, { period: { from: '2026-11-23', to: '2026-11-29' } }).meta,
      }),
    );
    await settle();
    expect(root.querySelector('.resolved')!.textContent).toContain(
      'STATS.FILTER.RESOLVED {"from":"23 nov 2026","to":"29 nov 2026"}',
    );
  });

  it('shows the progress of the server in every card while it works, and cancels the extraction on "Annulla"', async () => {
    const { view, settle, root } = await open(BASE);
    const sent = view();
    const statuses = () => [
      ...root.querySelectorAll('fc-stats-section fc-stats-extraction-status'),
    ];
    expect(statuses()).toHaveLength(root.querySelectorAll('fc-stats-section').length);
    expect(root.querySelector('.sections')!.getAttribute('aria-busy')).toBe('true');
    expect(statuses()[0]!.querySelector('progress')!.hasAttribute('value')).toBe(false);
    const line = `${JSON.stringify({ type: 'progress', done: 2, total: 5 })}\n`;
    sent.event({ type: HttpEventType.DownloadProgress, loaded: line.length, partialText: line });
    await settle();
    expect(statuses().map((status) => status.querySelector('.blocks')!.textContent)).toEqual(
      statuses().map(() => 'STATS.PROGRESS.BLOCK {"current":3,"total":5}'),
    );
    statuses()[0]!.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    expect(sent.cancelled).toBe(true);
    expect(root.querySelector('fc-stats-section progress')).toBeNull();
    expect(root.querySelector('.sections')!.hasAttribute('aria-busy')).toBe(false);
    const cancelled = statuses().at(-1)!.querySelector('.cancelled')!;
    expect(cancelled.textContent).toContain('STATS.PROGRESS.CANCELLED');
    cancelled.querySelector<HTMLButtonElement>('button')!.click();
    await settle();
    view().flush(statsStreamText(viewAnswer('placesProfile', null)));
    await settle();
    expect(root.querySelector('fc-stats-extraction-status')).toBeNull();
    expect(root.querySelector('fc-stats-section .state')).toBeNull();
  });

  it('sends no new request when a parameter that is not a filter changes, and one when the period or the stores do', async () => {
    const { harness, answerTables, settle } = await open(`${BASE}?places=${P1}&vs=off`);
    await answerTables('placesProfile', statsAnswer({}));
    await harness.navigateByUrl(`${BASE}?places=${P1}&vs=off&heat=revenue`);
    await settle();
    backend().expectNone(STATS_VIEW_URL);
    await harness.navigateByUrl(`${BASE}?places=${P1},${P2}&vs=off&heat=revenue`);
    await settle();
    expect(backend().expectOne(STATS_VIEW_URL).request.body).toMatchObject({
      places: [P1, P2],
    });
  });

  it('sends the days of a custom period as they are', async () => {
    const { view } = await open(`${BASE}?from=2026-10-01&to=2026-10-31`);
    expect(view().request.body).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('sends nothing, and cannot export, while the filters are wrong', async () => {
    const { root } = await open(`${BASE}?from=2026-10-10&to=2026-10-01`);
    backend().expectNone(STATS_VIEW_URL);
    backend().expectNone(STATS_QUERY_URL);
    expect(root.querySelector('.issue')!.textContent).toContain('STATS.ISSUE.ORDER');
    expect(root.querySelector<HTMLButtonElement>('fc-stats-export button')!.disabled).toBe(true);
  });

  describe('the stores', () => {
    const ANSWER = statsAnswer(
      {
        places: statsResult(
          [
            {
              place: P1,
              placeLabel: 'Bar Roma',
              salesCount: 10,
              averageTicket: 5,
              revenue: 50,
              refundCount: 1,
              refundAmount: 2,
              canceledCount: 0,
              canceledAmount: 0,
            },
          ],
          {
            salesCount: 10,
            averageTicket: 5,
            revenue: 50,
            refundCount: 1,
            refundAmount: 2,
            canceledCount: 0,
            canceledAmount: 0,
          },
        ),
        creditNotes: statsResult(
          [
            { place: P1, placeLabel: 'Bar Roma', creditNotesCount: 2, creditNotesAmount: 8 },
            { place: P2, placeLabel: 'Bar Milano', creditNotesCount: 1, creditNotesAmount: 3 },
          ],
          { creditNotesCount: 3, creditNotesAmount: 11 },
        ),
      },
      { period: { from: '2026-11-01', to: '2026-11-30' } },
    );

    it('draws the sold by store and the table with the credit notes joined by store, with totals', async () => {
      const { answerTables, section, root } = await open(BASE);
      await answerTables('placesProfile', ANSWER);
      const block = section('STATS.SECTION.BY_PLACE');
      expect(
        [...block.querySelectorAll('fc-stats-table thead th')].map((cell) => cell.textContent),
      ).toEqual([
        'STATS.COLUMN.place',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.averageTicket',
        'STATS.COLUMN.revenue',
        'STATS.COLUMN.mainShare',
        'STATS.COLUMN.refundCount',
        'STATS.COLUMN.refundAmount',
        'STATS.COLUMN.canceledCount',
        'STATS.COLUMN.canceledAmount',
        'STATS.COLUMN.creditNotesCount',
        'STATS.COLUMN.creditNotesAmount',
      ]);
      expect(cells(block)).toEqual([
        [
          'Bar Roma',
          '10',
          '5,00 €',
          '50,00 €',
          '100%',
          '1',
          '2,00 €',
          '0',
          '0,00 €',
          '2',
          '8,00 €',
        ],
        ['Bar Milano', '0', '0,00 €', '0,00 €', '0%', '0', '0,00 €', '0', '0,00 €', '1', '3,00 €'],
      ]);
      expect(cells(block, 'tfoot')).toEqual([
        [
          'STATS.TOTAL',
          '10',
          '5,00 €',
          '50,00 €',
          '100%',
          '1',
          '2,00 €',
          '0',
          '0,00 €',
          '3',
          '11,00 €',
        ],
      ]);
      expect(
        [...block.querySelectorAll('fc-chart tbody tr')].map((row) => plain(row.textContent!)),
      ).toEqual(['Bar Roma50,00 €', 'Bar Milano0,00 €']);
      expect(root.querySelector('.resolved')!.textContent).toContain(
        'STATS.FILTER.RESOLVED {"from":"1 nov 2026","to":"30 nov 2026"}',
      );
    });

    it('exports a table of the stores and another of the credit notes by store', async () => {
      const download = vi.fn(() => EMPTY);
      const { answerTables, root, settle } = await open(BASE, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
      await answerTables('placesProfile', ANSWER);
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[2].click();
      await settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        {
          format: string;
          query: { period: string };
          report: { sections: { query: string; columns: { key: string }[] }[] };
        },
      ];
      expect(sent.format).toBe('pdf');
      expect(sent.query.period).toBe('thisMonth');
      expect(sent.report.sections.map((section) => section.query)).toEqual([
        'places',
        'creditNotes',
      ]);
      expect(sent.report.sections[1].columns.map((column) => column.key)).toEqual([
        'place',
        'creditNotesCount',
        'creditNotesAmount',
      ]);
    });
  });

  describe('the days', () => {
    /** The answer of the view for the days of a period (the rows of the query by day, and what the view derived from them). */
    const served = (
      rows: readonly StatsRow[],
      totals: Record<string, number | null>,
      result: DailyResult | null,
      period = result?.period ?? { from: '2026-11-01', to: '2026-11-28' },
    ) => ({
      ...viewAnswer('salesByDay', result, {}, { daily: statsResult(rows, totals) }),
      meta: statsAnswer({}, { period }).meta,
    });
    const DAYS = [
      { day: '2026-11-01', revenue: 7 },
      { day: '2026-11-07', revenue: 14 },
      { day: '2026-11-09', revenue: 7 },
    ];
    const chartRows = (block: Element) =>
      [...block.querySelectorAll('fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => plain(cell.textContent!.trim())),
      );

    it('asks the view with the answer of the query by day in one request, never the query or the comparison', async () => {
      const { view, settle, section } = await open(`${BASE}?tab=daily&period=today`);
      const sent = view();
      // The perimeter of the page and the answers of the queries; no parameters, no queries, no filters.
      expect(sent.request.body).toEqual({ view: 'salesByDay', period: 'today', tables: true });
      backend().expectNone(STATS_QUERY_URL);
      backend().expectNone(STATS_COMPARE_URL);
      // The days have no calendar before the answer says the period.
      expect(section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
      sent.flush(statsStreamText(served(DAYS, { revenue: 28 }, DAYS_28)));
      await settle();
      expect(section('STATS.SECTION.DAY_CALENDAR')).toBeDefined();
    });

    it('draws the sold by day with the refunds and the canceled sales, with totals', async () => {
      const { answerView, section } = await open(`${BASE}?tab=daily`);
      await answerView(
        served(
          [
            {
              day: '2026-11-17',
              salesCount: 4,
              averageTicket: 10,
              revenue: 40,
              refundCount: 0,
              refundAmount: 0,
              canceledCount: 1,
              canceledAmount: 9,
            },
          ],
          { salesCount: 4, averageTicket: 10, revenue: 40, canceledCount: 1, canceledAmount: 9 },
          DAY_ONE,
          { from: '2026-11-01', to: '2026-11-30' },
        ),
      );
      const block = section('STATS.SECTION.BY_DAY');
      expect(cells(block)).toEqual([
        ['17 nov 2026', '4', '10,00 €', '40,00 €', '100%', '0', '0,00 €', '1', '9,00 €'],
      ]);
      expect(cells(block, 'tfoot')[0].slice(0, 4)).toEqual([
        'STATS.TOTAL',
        '4',
        '10,00 €',
        '40,00 €',
      ]);
      expect(block.querySelector('fc-chart')).not.toBeNull();
      // The only day has no average: the window would reach before the period.
      expect(chartRows(block)).toEqual([['17 nov 2026', '40,00 €', '–']]);
    });

    it('draws the 7-day moving average of the server next to the sold by day: none in the first 6 days', async () => {
      const { answerView, section } = await open(`${BASE}?tab=daily`);
      await answerView(served(DAYS, { revenue: 28 }, DAYS_28));
      expect(chartRows(section('STATS.SECTION.BY_DAY'))).toEqual([
        ['1 nov 2026', '7,00 €', '–'],
        ['7 nov 2026', '14,00 €', '3,00 €'],
        ['9 nov 2026', '7,00 €', '3,00 €'],
      ]);
      expect(
        [...section('STATS.SECTION.BY_DAY').querySelectorAll('fc-chart thead th')].map((cell) =>
          cell.textContent!.trim(),
        ),
      ).toEqual([
        'CHART.CATEGORY',
        'STATS.COLUMN.revenue',
        'STATS.SERIES.MOVING_AVERAGE {"days":7}',
      ]);
    });

    it('draws the calendar of the server for a period of 28 days, not for one of 27', async () => {
      const { answerView, section } = await open(`${BASE}?tab=daily`);
      await answerView(served(DAYS, { revenue: 28 }, DAYS_28));
      const block = section('STATS.SECTION.DAY_CALENDAR');
      expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.DAY_CALENDAR_NOTE');
      const rows = chartRows(block);
      // Five weeks of 26 Oct, 2, 9, 16 and 23 Nov; Sunday 1 Nov is the first day of the period.
      expect(rows).toHaveLength(5);
      expect(rows[0]).toEqual([
        // The first week starts at the first day of the period.
        'STATS.WEEK.FROM {"day":"01/11"}',
        '–',
        '–',
        '–',
        '–',
        '–',
        '–',
        '7,00 €',
      ]);
      expect(rows[1]!.slice(1)).toEqual([
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '14,00 €',
        '0,00 €',
      ]);
      expect(rows[2]![1]).toBe('7,00 €');
      TestBed.resetTestingModule();
      const short = await open(`${BASE}?tab=daily`);
      await short.answerView(served(DAYS.slice(1), { revenue: 21 }, DAYS_27));
      expect(short.section('STATS.SECTION.BY_DAY')).toBeDefined();
      expect(short.section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
    });

    it('has nothing to draw when the server has no day, a day-less calendar included', async () => {
      const { answerView, section } = await open(`${BASE}?tab=daily`);
      await answerView(served([], {}, null, { from: '2026-11-01', to: '2026-11-28' }));
      expect(
        section('STATS.SECTION.BY_DAY').querySelector('fc-stats-table fc-empty-state'),
      ).not.toBeNull();
      expect(chartRows(section('STATS.SECTION.DAY_CALENDAR'))).toEqual([]);
    });

    it('has the CSV of the calendar: a row per day of the period, from the first to the last', async () => {
      const saveText = vi.fn();
      const { answerView, section, settle } = await open(`${BASE}?tab=daily`, {
        providers: [{ provide: StatsExportApi, useValue: { saveText } }],
      });
      await answerView(served(DAYS, { revenue: 28 }, DAYS_28));
      section('STATS.SECTION.DAY_CALENDAR')
        .querySelector<HTMLButtonElement>('fc-widget-card header .actions button:last-of-type')!
        .click();
      await settle();
      const [text, type] = saveText.mock.calls[0] as [string, string];
      expect(type).toBe('text/csv;charset=utf-8');
      const lines = text.replace('﻿', '').split('\r\n').slice(4);
      expect(lines.slice(0, 4)).toEqual([
        '"STATS.SECTION.DAY_CALENDAR"',
        '"STATS.COLUMN.day";"STATS.COLUMN.revenue"',
        '"1 nov 2026";7,00',
        '"2 nov 2026";0,00',
      ]);
      // Title, header, the 28 days of the period (7 and 9 November sold) and the closing empty line.
      expect(lines).toHaveLength(2 + 28 + 1);
      expect(lines.slice(8, 10)).toEqual(['"7 nov 2026";14,00', '"8 nov 2026";0,00']);
      expect(lines.at(-2)).toBe('"28 nov 2026";0,00');
    });

    it('asks the view with the reference in one request when comparing, and draws the days of B with the change beside, and the days of A as a dashed series', async () => {
      const { view, settle, section } = await open(`${BASE}?tab=daily&period=today&vs=`);
      const sent = view();
      expect(sent.request.body).toEqual({
        view: 'salesByDay',
        period: 'today',
        reference: 'previous',
        tables: true,
      });
      backend().expectNone(STATS_COMPARE_URL);
      backend().expectNone(STATS_QUERY_URL);
      const measures = SALES_VIEWS.daily.queries[0]!.measures;
      const day = (index: number, a: string | null, b: string | null, revenue: [number, number]) =>
        compareRow(
          { dayIndex: index, dayA: a, dayB: b },
          Object.fromEntries(measures.map((measure) => [measure, revenue])),
          a === null ? 'b' : b === null ? 'a' : 'both',
        );
      const answer = viewCompareAnswer(
        'salesByDay',
        DAYS_B,
        {
          daily: compareResult(
            [
              day(2, '2026-10-02', '2026-11-02', [20, 25]),
              day(1, '2026-10-01', '2026-11-01', [10, 5]),
              day(3, null, '2026-11-03', [0, 7]),
              day(4, '2026-10-04', null, [3, 0]),
            ],
            Object.fromEntries(measures.map((measure) => [measure, [33, 37]] as const)),
          ),
        },
        DAYS_A,
      );
      sent.flush(
        statsStreamText({
          ...answer,
          meta: compareAnswer(
            {},
            {
              a: { period: { from: '2026-10-01', to: '2026-10-04' } },
              b: { period: { from: '2026-11-01', to: '2026-11-03' } },
            },
          ).meta,
        }),
      );
      await settle();
      const block = section('STATS.SECTION.BY_DAY');
      // The days of B in order of the calendar; the day only A has is left out, the day A did not have is new.
      const cell = (count: string, amount: string, change: string, share: string) => {
        const glyph = change.startsWith(' ') ? change.trim() : change;
        return [
          `${count}${change}`,
          `${amount}${change}`,
          amount,
          share,
          glyph,
          `${count}${change}`,
          `${amount}${change}`,
          `${count}${change}`,
          `${amount}${change}`,
        ];
      };
      expect(cells(block)).toEqual([
        ['1 nov 2026', ...cell('5', '5,00 €', '▼ −50%', '13,5%')],
        ['2 nov 2026', ...cell('25', '25,00 €', '▲ +25%', '67,6%')],
        ['3 nov 2026', ...cell('7', '7,00 €', ' STATS.COMPARISON.NEW', '18,9%')],
      ]);
      expect(cells(block, 'tfoot')[0]!.slice(4, 6)).toEqual(['100%', '▲ +12,1%']);
      // The average of the server (none yet) and the reference, a dashed series by the number of the day, with a gap where A has no such day.
      expect(chartRows(block)).toEqual([
        ['1 nov 2026', '5,00 €', '–', '10,00 €'],
        ['2 nov 2026', '25,00 €', '–', '20,00 €'],
        ['3 nov 2026', '7,00 €', '–', '–'],
      ]);
    });

    describe('by week or month', () => {
      it('goes back to the query: no view, no calendar and no moving average', async () => {
        const page = await open(`${BASE}?tab=daily&grain=week`);
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
        backend().expectNone(STATS_VIEW_URL);
        const sent = page.request();
        expect(sent.request.body).toEqual({
          period: 'thisMonth',
          queries: [{ ...SALES_VIEWS.daily.queries[0]!, dimensions: ['week'] }],
        });
        sent.flush(
          statsStreamText(
            statsAnswer(
              { daily: statsResult([{ week: '2026-10-26', revenue: 7 }], { revenue: 7 }) },
              { period: { from: '2026-11-01', to: '2026-11-30' } },
            ),
          ),
        );
        await page.settle();
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
        expect(
          page.section('STATS.SECTION.BY_DAY').querySelectorAll('fc-chart thead th'),
        ).toHaveLength(2);
      });

      it('compares the query, not the view, when comparing', async () => {
        const page = await open(`${BASE}?tab=daily&grain=month&vs=`);
        backend().expectNone(STATS_VIEW_URL);
        const sent = page.compare();
        expect(sent.request.body).toEqual({
          a: { reference: 'previous' },
          b: { period: 'thisMonth' },
          queries: [{ ...SALES_VIEWS.daily.queries[0]!, dimensions: ['month'] }],
        });
        sent.flush(statsStreamText(compareAnswer({})));
        await page.settle();
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
      });

      it('changes from the view to the query and back when the granularity changes in the card', async () => {
        const page = await open(`${BASE}?tab=daily&vs=off`);
        await page.answerView(served(DAYS, { revenue: 28 }, DAYS_28));
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeDefined();
        await page.pick('STATS.FILTER.GRAIN', 'week');
        backend().expectNone(STATS_VIEW_URL);
        const week = page.request();
        expect(
          (week.request.body as { queries: { dimensions: string[] }[] }).queries[0]!.dimensions,
        ).toEqual(['week']);
        week.flush(
          statsStreamText(
            statsAnswer({
              daily: statsResult([{ week: '2026-10-26', revenue: 7 }], { revenue: 7 }),
            }),
          ),
        );
        await page.settle();
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeUndefined();
        await page.pick('STATS.FILTER.GRAIN', 'day');
        backend().expectNone(STATS_QUERY_URL);
        const day = page.view();
        expect(day.request.body).toEqual({
          view: 'salesByDay',
          period: 'thisMonth',
          tables: true,
        });
        day.flush(statsStreamText(served(DAYS, { revenue: 28 }, DAYS_28)));
        await page.settle();
        expect(page.section('STATS.SECTION.DAY_CALENDAR')).toBeDefined();
      });
    });

    it('shows the extraction while the view works, and the error of the server with "Riprova" that asks the view again', async () => {
      const { root, settle, section } = await open(`${BASE}?tab=daily`);
      expect(root.querySelector('.sections')!.getAttribute('aria-busy')).toBe('true');
      expect(root.querySelector('fc-stats-section fc-stats-extraction-status')).not.toBeNull();
      failStream(backend(), STATS_VIEW_URL.slice(API.length), 'RATE_LIMITED', {
        headers: { 'X-Request-Id': 'req-days' },
      });
      await settle();
      expect(section('STATS.SECTION.BY_DAY').querySelector('.error-text')!.textContent).toBe(
        'STATS.ERROR.BUSY',
      );
      expect(section('STATS.SECTION.BY_DAY').querySelector('.request-id')!.textContent).toContain(
        'req-days',
      );
      section('STATS.SECTION.BY_DAY').querySelector<HTMLButtonElement>('.state button')!.click();
      await settle();
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(statsStreamText(served(DAYS, { revenue: 28 }, DAYS_28)));
      await settle();
      expect(root.querySelector('.error-text')).toBeNull();
    });
  });

  describe('the document types', () => {
    const ANSWER = statsAnswer({
      types: statsResult(
        [
          { documentType: 'receipt', salesCount: 8, revenue: 40, averageTicket: 5 },
          { documentType: 'invoice', salesCount: 2, revenue: 10, averageTicket: 5 },
        ],
        { salesCount: 10, revenue: 50, averageTicket: 5 },
      ),
      excludedSales: statsResult([], {
        refundCount: 2,
        refundAmount: 7,
        canceledCount: 1,
        canceledAmount: 3,
      }),
      excludedDocuments: statsResult([], {
        creditNotesCount: 4,
        creditNotesAmount: 20,
        deferredInvoicesCount: 1,
        deferredInvoicesAmount: 12,
      }),
      placeType: statsResult(
        [
          {
            place: P1,
            placeLabel: 'Bar Roma',
            documentType: 'receipt',
            salesCount: 8,
            revenue: 40,
          },
        ],
        { salesCount: 8, revenue: 40 },
      ),
    });

    it('shows the sold by type, what the sold leaves out apart with its note, and the stores by type', async () => {
      const { answer, section } = await open(`${BASE}?tab=types`);
      await answer(ANSWER);
      expect(cells(section('STATS.SECTION.BY_TYPE'))).toEqual([
        ['STATS.CODE.documentType.receipt', '8', '5,00 €', '40,00 €', '80%'],
        ['STATS.CODE.documentType.invoice', '2', '5,00 €', '10,00 €', '20%'],
      ]);
      const excluded = section('STATS.SECTION.EXCLUDED');
      expect(excluded.querySelector('.note')!.textContent).toBe('STATS.SECTION.EXCLUDED_NOTE');
      expect(cells(excluded)).toEqual([
        ['STATS.SUMMARY.CREDIT_NOTES', '4', '20,00 €'],
        ['STATS.SUMMARY.DEFERRED_INVOICES', '1', '12,00 €'],
        ['STATS.SUMMARY.REFUNDS', '2', '7,00 €'],
        ['STATS.SUMMARY.CANCELED', '1', '3,00 €'],
      ]);
      expect(cells(excluded, 'tfoot')).toEqual([]);
      expect(cells(section('STATS.SECTION.PLACE_TYPE'))).toEqual([
        ['Bar Roma', 'STATS.CODE.documentType.receipt', '8', '100%', '40,00 €'],
      ]);
    });

    it('exports one section per query, the document types with their names', async () => {
      const download = vi.fn(() => EMPTY);
      const { answer, root, settle } = await open(`${BASE}?tab=types`, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
      await answer(ANSWER);
      root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await settle();
      root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[1].click();
      await settle();
      const [, sent] = download.mock.calls[0] as unknown as [
        string,
        {
          report: {
            sections: {
              query: string;
              totals?: boolean;
              columns: { key: string; values?: Record<string, string> }[];
            }[];
          };
        },
      ];
      expect(sent.report.sections.map((section) => section.query)).toEqual([
        'types',
        'excludedDocuments',
        'excludedSales',
        'placeType',
      ]);
      expect(sent.report.sections[0].columns[0].values).toEqual({
        receipt: 'STATS.CODE.documentType.receipt',
        invoice: 'STATS.CODE.documentType.invoice',
        charge: 'STATS.CODE.documentType.charge',
        quote: 'STATS.CODE.documentType.quote',
        other: 'STATS.CODE.documentType.other',
      });
      expect(sent.report.sections[1].totals).toBe(false);
    });

    it('exports the CSV of one block only, one block at a time, and says when it fails', async () => {
      const server = new Subject<StatsProgress>();
      const download = vi.fn(() => server.asObservable());
      const { answer, root, settle, section } = await open(`${BASE}?tab=types`, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
      const exportOf = (title: string) =>
        section(title).querySelector<HTMLButtonElement>('.actions button');
      expect(exportOf('STATS.SECTION.BY_TYPE')).toBeNull();
      await answer(ANSWER);
      exportOf('STATS.SECTION.EXCLUDED')!.click();
      await settle();
      expect(download).toHaveBeenCalledTimes(1);
      const [groupId, sent] = download.mock.calls[0] as unknown as [
        string,
        {
          format: string;
          query: { period: string; queries: { id: string }[] };
          report: { sections: { query: string }[] };
        },
      ];
      expect(groupId).toBe(STATS_GROUP);
      expect(sent.format).toBe('csv');
      expect(sent.query.period).toBe('thisMonth');
      expect(sent.query.queries.map((query) => query.id)).toEqual([
        'excludedSales',
        'excludedDocuments',
      ]);
      expect(sent.report.sections.map((one) => one.query)).toEqual([
        'excludedDocuments',
        'excludedSales',
      ]);
      expect(exportOf('STATS.SECTION.EXCLUDED')!.getAttribute('aria-busy')).toBe('true');
      // One at a time: another block waits for the first file.
      exportOf('STATS.SECTION.BY_TYPE')!.click();
      await settle();
      expect(download).toHaveBeenCalledTimes(1);
      server.complete();
      await settle();
      expect(exportOf('STATS.SECTION.EXCLUDED')!.hasAttribute('aria-busy')).toBe(false);

      download.mockReturnValueOnce(
        throwError(() => new ApiError({ status: 503, code: 'STATS_TOO_HEAVY', message: 'x' })),
      );
      exportOf('STATS.SECTION.BY_TYPE')!.click();
      await settle();
      download.mockReturnValueOnce(throwError(() => new Error('x')));
      exportOf('STATS.SECTION.BY_TYPE')!.click();
      await settle();
      expect(
        TestBed.inject(ToastService)
          .toasts()
          .map((one) => one.message),
      ).toEqual(['STATS.ERROR.TOO_HEAVY', 'ERRORS.GENERIC.MESSAGE']);
      expect(exportOf('STATS.SECTION.BY_TYPE')!.disabled).toBe(false);
    });
  });

  describe('the payments', () => {
    it('draws the methods, the channels by their current name (deleted or none when they have none) and the stores by channel', async () => {
      const { answer, section } = await open(`${BASE}?tab=payments`);
      await answer(
        statsAnswer({
          methods: statsResult(
            [
              { paymentChannel: 'cash', paymentAmount: 30 },
              { paymentChannel: 'fidelityCredit', paymentAmount: 5 },
            ],
            { paymentAmount: 35 },
          ),
          channels: statsResult(
            [
              { paymentType: 'c1', paymentTypeLabel: 'Satispay', salesCount: 5, revenue: 20 },
              { paymentType: 'c9', salesCount: 2, revenue: 10 },
              { paymentType: null, salesCount: 1, revenue: 5 },
            ],
            { salesCount: 8, revenue: 35 },
          ),
          placeChannel: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                paymentType: 'c1',
                paymentTypeLabel: 'Satispay',
                salesCount: 5,
                revenue: 20,
              },
            ],
            { salesCount: 5, revenue: 20 },
          ),
        }),
      );
      const methods = section('STATS.SECTION.METHODS');
      expect(cells(methods)).toEqual([
        ['STATS.CODE.paymentChannel.cash', '30,00 €', '85,7%'],
        ['STATS.CODE.paymentChannel.fidelityCredit', '5,00 €', '14,3%'],
      ]);
      expect(cells(methods, 'tfoot')).toEqual([['STATS.TOTAL', '35,00 €', '100%']]);
      expect(methods.querySelector('fc-chart')).not.toBeNull();
      const channels = section('STATS.SECTION.CHANNELS');
      expect(cells(channels)).toEqual([
        ['Satispay', '5', '20,00 €', '57,1%'],
        ['STATS.PAYMENT_TYPE.DELETED', '2', '10,00 €', '28,6%'],
        ['STATS.PAYMENT_TYPE.NONE', '1', '5,00 €', '14,3%'],
      ]);
      expect(cells(section('STATS.SECTION.PLACE_CHANNEL'))).toEqual([
        ['Bar Roma', 'Satispay', '5', '100%', '20,00 €'],
      ]);
    });
  });

  describe('the discounts', () => {
    it('lists the discounts by operator, the largest first, with the rate and the hidden operators in one row', async () => {
      const { settle, section, request } = await open(`${BASE}?tab=discounts`);
      const sent = request();
      expect(
        (sent.request.body as { queries: unknown[] }).queries.find(
          (query) => (query as { id: string }).id === 'byOperator',
        ),
      ).toEqual({
        id: 'byOperator',
        measures: ['discount', 'discountedSales', 'revenue'],
        dimensions: ['operator', 'place'],
        sort: { measure: 'discount', direction: 'desc' },
      });
      sent.flush(
        statsStreamText(
          statsAnswer({
            discounts: statsResult([], {}),
            byPlace: statsResult([], {}),
            byOperator: statsResult(
              [
                {
                  operator: 'u1',
                  operatorLabel: 'Anna',
                  place: P1,
                  placeLabel: 'Bar Roma',
                  discount: 20,
                  discountedSales: 4,
                  revenue: 80,
                },
                {
                  operator: 'u2',
                  operatorHidden: true,
                  place: P1,
                  placeLabel: 'Bar Roma',
                  discount: 3,
                  discountedSales: 1,
                  revenue: 7,
                },
                {
                  operator: 'u3',
                  operatorHidden: true,
                  place: P1,
                  placeLabel: 'Bar Roma',
                  discount: 2,
                  discountedSales: 1,
                  revenue: 3,
                },
                {
                  operator: 'u4',
                  operatorLabel: 'Bruno',
                  place: P1,
                  placeLabel: 'Bar Roma',
                  discount: 0,
                  discountedSales: 0,
                  revenue: 0,
                },
              ],
              { discount: 25, discountedSales: 6, revenue: 90 },
            ),
          }),
        ),
      );
      await settle();
      const block = section('STATS.SECTION.DISCOUNTS_BY_OPERATOR');
      expect(cells(block)).toEqual([
        ['Anna', 'Bar Roma', '4', '20,00 €', '80%', '80,00 €', '20%'],
        ['Bruno', 'Bar Roma', '0', '0,00 €', '0%', '0,00 €', '–'],
        // As in the page of the operators, the hidden ones are summed in one row after the others.
        ['STATS.OPERATOR.HIDDEN', 'Bar Roma', '2', '5,00 €', '20%', '10,00 €', '33,3%'],
      ]);
      expect(cells(block, 'tfoot')).toEqual([
        ['STATS.TOTAL', '', '6', '25,00 €', '100%', '90,00 €', '21,7%'],
      ]);
    });
    it('shows the figures, the three forms with their total and the stores', async () => {
      const { answer, section } = await open(`${BASE}?tab=discounts`);
      await answer(
        statsAnswer({
          discounts: statsResult([], {
            revenue: 88,
            discountedSales: 6,
            averageDiscount: 2,
            discount: 12,
            surcharge: 3,
            surchargeCount: 2,
            receiptDiscount: 5,
            lineDiscount: 6,
            discountLines: 1,
          }),
          byPlace: statsResult(
            [
              {
                place: P1,
                placeLabel: 'Bar Roma',
                discountedSales: 6,
                averageDiscount: 2,
                discount: 12,
                surcharge: 3,
                revenue: 88,
              },
            ],
            { discountedSales: 6, averageDiscount: 2, discount: 12, surcharge: 3, revenue: 88 },
          ),
        }),
      );
      expect(
        [...section('STATS.SECTION.DISCOUNT_FIGURES').querySelectorAll('dd')].map((dd) =>
          plain(dd.textContent!),
        ),
      ).toEqual(['6', '2,00 €', '12,00 €', '3,00 €', '2', '12%']);
      const forms = section('STATS.SECTION.DISCOUNT_FORMS');
      expect(cells(forms)).toEqual([
        ['STATS.COLUMN.receiptDiscount', '5,00 €'],
        ['STATS.COLUMN.lineDiscount', '6,00 €'],
        ['STATS.COLUMN.discountLines', '1,00 €'],
      ]);
      expect(cells(forms, 'tfoot')).toEqual([['STATS.TOTAL', '12,00 €']]);
      const byPlace = section('STATS.SECTION.DISCOUNTS_BY_PLACE');
      expect(cells(byPlace)).toEqual([
        ['Bar Roma', '6', '2,00 €', '12,00 €', '100%', '3,00 €', '88,00 €', '12%'],
      ]);
      expect(cells(byPlace, 'tfoot')).toEqual([
        ['STATS.TOTAL', '6', '2,00 €', '12,00 €', '100%', '3,00 €', '88,00 €', '12%'],
      ]);
    });
  });

  describe('the rooms', () => {
    const ANSWER = statsAnswer({
      rooms: statsResult(
        [
          {
            room: 'r1',
            roomLabel: 'Sala',
            salesCount: 4,
            averageTicket: 10,
            revenue: 40,
            covers: 8,
            revenueWithCovers: 32,
            averagePerCover: 4,
          },
          {
            room: null,
            salesCount: 1,
            averageTicket: 5,
            revenue: 5,
            covers: 0,
            revenueWithCovers: 0,
            averagePerCover: 0,
          },
        ],
        {
          salesCount: 5,
          averageTicket: 9,
          revenue: 45,
          covers: 8,
          revenueWithCovers: 32,
          averagePerCover: 4,
        },
      ),
      slots: statsResult(
        [
          { timeSlot: '12:00-15:00', covers: 8, revenueWithCovers: 32, averagePerCover: 4 },
          { timeSlot: null, covers: 2, revenueWithCovers: 6, averagePerCover: 3 },
          { timeSlot: '19:00-23:00', covers: 4, revenueWithCovers: 20, averagePerCover: 5 },
        ],
        { covers: 14, revenueWithCovers: 58, averagePerCover: 4.14 },
      ),
      roomSlot: statsResult(
        [
          {
            room: 'r1',
            roomLabel: 'Sala',
            timeSlot: '12:00-15:00',
            covers: 8,
            revenueWithCovers: 32,
          },
        ],
        { covers: 8, revenueWithCovers: 32 },
      ),
    });

    it('asks the three queries in one request and reads the covers by room, by time slot and by both', async () => {
      const { request, section, settle } = await open(`${BASE}?tab=rooms`);
      const sent = request();
      expect(sent.request.body).toEqual({
        period: 'thisMonth',
        queries: SALES_VIEWS.rooms.queries,
      });
      sent.flush(statsStreamText(ANSWER));
      await settle();
      const rooms = section('STATS.SECTION.BY_ROOM');
      expect(
        [...rooms.querySelectorAll('fc-stats-table thead th')].map((cell) => cell.textContent),
      ).toEqual([
        'STATS.COLUMN.room',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.averageTicket',
        'STATS.COLUMN.revenue',
        'STATS.COLUMN.mainShare',
        'STATS.COLUMN.covers',
        'STATS.COLUMN.revenueWithCovers',
        'STATS.COLUMN.averagePerCover',
      ]);
      expect(cells(rooms).map((row) => [row[0], row[3], row[5], row[6], row[7]])).toEqual([
        ['Sala', '40,00 €', '8', '32,00 €', '4,00 €'],
        ['STATS.ROOM.NONE', '5,00 €', '0', '0,00 €', '0,00 €'],
      ]);
      expect(rooms.querySelector('fc-chart')).not.toBeNull();
      // The sales outside every slot come last.
      expect(cells(section('STATS.SECTION.COVERS_BY_SLOT')).map((row) => row[0])).toEqual([
        '12:00-15:00',
        '19:00-23:00',
        'STATS.TIME_SLOT.OUTSIDE',
      ]);
      expect(cells(section('STATS.SECTION.ROOM_SLOT'))).toEqual([
        ['Sala', '12:00-15:00', '8', '100%', '32,00 €'],
      ]);
    });

    it('compares the rooms with the reference when comparing', async () => {
      const { compare, settle, section } = await open(`${BASE}?tab=rooms&vs=`);
      const sent = compare();
      expect(sent.request.body).toMatchObject({ queries: SALES_VIEWS.rooms.queries });
      const measures = SALES_VIEWS.rooms.queries[0]!.measures;
      sent.flush(
        statsStreamText(
          compareAnswer({
            rooms: compareResult(
              [
                compareRow(
                  { room: 'r1', roomLabel: 'Sala' },
                  Object.fromEntries(measures.map((measure) => [measure, [20, 40]] as const)),
                ),
              ],
              Object.fromEntries(measures.map((measure) => [measure, [20, 40]] as const)),
            ),
            slots: compareResult([]),
            roomSlot: compareResult([]),
          }),
        ),
      );
      await settle();
      expect(cells(section('STATS.SECTION.BY_ROOM'))[0]![0]).toBe('Sala');
      expect(
        cells(section('STATS.SECTION.BY_ROOM'))[0]!.some((cell) => cell.includes('+100%')),
      ).toBe(true);
    });
  });

  describe('the seasonality', () => {
    it('is a card of its own: no view of the page, the filter bar of the tab only keeps the stores, and the bar comes back with the other tabs', async () => {
      const { root, settle, harness } = await open(`${BASE}?tab=seasonality`);
      expect(root.querySelector('fc-stats-view')).toBeNull();
      expect(root.querySelector('fc-stats-seasonality')).not.toBeNull();
      expect(root.querySelector('fc-stats-filter-bar fc-select.period')).toBeNull();
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(statsStreamText(viewAnswer('yearSeasonality', null)));
      await settle();
      await harness.navigateByUrl(`${BASE}?tab=payments&vs=off`);
      await settle();
      expect(root.querySelector('fc-stats-seasonality')).toBeNull();
      expect(root.querySelector('fc-stats-filter-bar fc-select.period')).not.toBeNull();
      backend()
        .expectOne(STATS_QUERY_URL)
        .flush(statsStreamText(statsAnswer({})));
      await settle();
    });
  });

  it('opens on the stores for a tab that does not exist', async () => {
    const { view, root } = await open(`${BASE}?tab=nope`);
    expect(view().request.body).toMatchObject({ view: 'placesProfile' });
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.SALES.TAB.places',
    );
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, view, settle, answerTables } = await open(BASE);
    await answerTables('placesProfile', statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    // The tab of the days is the view of the server: its tables, not its queries.
    const sent = view();
    expect(sent.request.body).toMatchObject({ view: 'salesByDay', tables: true });
    sent.flush(statsStreamText(viewAnswer('salesByDay', null, {}, {})));
    await settle();
  });
});
