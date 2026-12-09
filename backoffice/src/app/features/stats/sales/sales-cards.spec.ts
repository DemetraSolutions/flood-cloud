import { TestBed } from '@angular/core/testing';
import { backend } from '../../../../testing/api';
import {
  compareResult,
  compareRow,
  dailyExtras,
  openStats,
  placePoint,
  placesProfileResult,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
  weekdayProfile,
} from '../../../../testing/stats';
import { DailyResult, PlacesProfile } from '../stats-views';

const BASE = `/groups/${STATS_GROUP}/stats/sales`;

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ').replace(/\s+/g, ' ').trim();

/** The result of the view `salesByDay` with what the cards of the days read (and a calendar of one empty week). */
function daily(extras: object = dailyExtras()): DailyResult {
  return {
    measure: 'revenue',
    window: 7,
    period: { from: '2026-11-01', to: '2026-11-30' },
    days: [],
    calendar: { weeks: ['2026-10-26'], rows: Array.from({ length: 7 }, () => [null]) },
    ...extras,
  };
}

async function open(url: string) {
  const page = await openStats(url);
  const texts = (selector: string) =>
    [...page.root.querySelectorAll(selector)].map((node) => plain(node.textContent!));
  const tableRows = (selector: string) =>
    [...page.root.querySelectorAll(`${selector} fc-stats-table tbody tr`)].map((row) =>
      [...row.children].map((cell) => plain(cell.textContent!)),
    );
  return {
    ...page,
    texts,
    tableRows,
    view: () => backend().expectOne(STATS_VIEW_URL),
    async answer(view: string, model: unknown) {
      backend()
        .expectOne(STATS_VIEW_URL)
        .flush(statsStreamText(viewAnswer(view, model, {}, {})));
      await page.settle();
    },
  };
}

describe('the cards of the days', () => {
  it('draws the average weekday: the bars of the sold, and a table with the days counted, the sales and the ticket', async () => {
    const { answer, texts, tableRows, root, settle, charts } = await open(`${BASE}?tab=daily`);
    await answer('salesByDay', daily());
    expect(texts('fc-stats-weekday-profile h2')).toEqual(['STATS.SECTION.WEEKDAY_PROFILE']);
    expect(root.querySelectorAll('fc-stats-weekday-profile fc-stats-guide')).toHaveLength(1);
    expect(texts('fc-stats-weekday-profile .subtitle')).toHaveLength(1);
    expect(texts('fc-stats-weekday-profile .note')).toEqual(['STATS.WEEKDAY_PROFILE.NOTE']);
    expect(texts('fc-stats-weekday-profile fc-stats-table thead th')).toEqual([
      'STATS.COLUMN.weekday',
      'STATS.WEEKDAY_PROFILE.DAYS',
      'STATS.WEEKDAY_PROFILE.AVERAGE_REVENUE',
      'STATS.WEEKDAY_PROFILE.AVERAGE_SALES',
      'STATS.COLUMN.averageTicket',
    ]);
    const rows = tableRows('fc-stats-weekday-profile');
    expect(rows).toHaveLength(7);
    expect(rows[0]).toEqual(['STATS.CODE.weekday.1', '4', '100,00 €', '10', '10,00 €']);
    // Tuesday had no day with sales: dashes, never a 0 that is not one.
    expect(rows[1]).toEqual(['STATS.CODE.weekday.2', '0', '–', '–', '–']);
    await settle();
    const bars = charts.options.filter(
      (option) => (option as { series: { type: string }[] }).series[0]?.type === 'bar',
    );
    expect(bars.length).toBeGreaterThan(0);
    expect((bars.at(-1) as { series: { data: (number | null)[] }[] }).series[0]!.data).toEqual([
      100,
      null,
      100,
      100,
      100,
      100,
      100,
    ]);
    // The chart has no button of its own for its data: the table is there.
    expect(root.querySelector('fc-stats-weekday-profile fc-chart .toggle')).toBeNull();
  });

  it('rounds the average sales to whole sales', async () => {
    const { answer, tableRows } = await open(`${BASE}?tab=daily`);
    await answer(
      'salesByDay',
      daily(dailyExtras({ weekdays: weekdayProfile({ 1: { salesCount: 10.6 } }) })),
    );
    expect(tableRows('fc-stats-weekday-profile')[0]![3]).toBe('11');
  });

  it('lists the anomalous days with what they sold, what was expected and the distance, up or down', async () => {
    const { answer, texts, tableRows, root } = await open(`${BASE}?tab=daily`);
    await answer('salesByDay', daily());
    expect(texts('fc-stats-anomalies h2')).toEqual(['STATS.SECTION.ANOMALIES']);
    expect(root.querySelectorAll('fc-stats-anomalies fc-stats-guide')).toHaveLength(1);
    expect(texts('fc-stats-anomalies .note')).toEqual([
      'STATS.ANOMALIES.NOTE {"threshold":"30%","days":4}',
    ]);
    expect(texts('fc-stats-anomalies fc-stats-table thead th')).toEqual([
      'STATS.COLUMN.day',
      'STATS.COLUMN.weekday',
      'STATS.COLUMN.revenue',
      'STATS.ANOMALIES.EXPECTED',
      'STATS.ANOMALIES.DEVIATION',
    ]);
    expect(tableRows('fc-stats-anomalies')).toEqual([
      ['7 nov 2026', 'STATS.CODE.weekday.6', '150,00 €', '100,00 €', '▲ +50%'],
      ['9 nov 2026', 'STATS.CODE.weekday.1', '60,00 €', '100,00 €', '▼ −40%'],
    ]);
    const tones = [...root.querySelectorAll('fc-stats-anomalies td.change')].map((cell) =>
      cell.getAttribute('data-tone'),
    );
    expect(tones).toEqual(['good', 'bad']);
  });

  it('says there is no anomalous day when the server found none', async () => {
    const { answer, root, texts } = await open(`${BASE}?tab=daily`);
    await answer('salesByDay', daily(dailyExtras({ anomalies: [] })));
    expect(texts('fc-stats-anomalies fc-empty-state')[0]).toContain('STATS.ANOMALIES.EMPTY');
    expect(root.querySelector('fc-stats-anomalies fc-stats-table')).toBeNull();
    // The note still says what an anomalous day is.
    expect(texts('fc-stats-anomalies .note')).toHaveLength(1);
  });

  it('has neither card when the server does not derive them (an older answer) or says them wrongly', async () => {
    const old = await open(`${BASE}?tab=daily`);
    await old.answer('salesByDay', daily({}));
    expect(old.root.querySelector('fc-stats-weekday-profile fc-widget-card')).toBeNull();
    expect(old.root.querySelector('fc-stats-anomalies fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const wrong = await open(`${BASE}?tab=daily`);
    await wrong.answer(
      'salesByDay',
      daily({
        weekdays: weekdayProfile().slice(0, 6),
        anomalyThreshold: 0.3,
        anomalyMinDays: 4,
        anomalies: [{ day: 3 }],
      }),
    );
    expect(wrong.root.querySelector('fc-stats-weekday-profile fc-widget-card')).toBeNull();
    expect(wrong.root.querySelector('fc-stats-anomalies fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await open(`${BASE}?tab=daily`);
    await empty.answer('salesByDay', null);
    expect(empty.root.querySelector('fc-stats-weekday-profile fc-widget-card')).toBeNull();
  });

  it('shows the extraction in them while the answer is read, and the failure with "Riprova"', async () => {
    const { root, settle, view } = await open(`${BASE}?tab=daily`);
    expect(
      root.querySelectorAll('fc-stats-weekday-profile fc-stats-extraction-status'),
    ).toHaveLength(1);
    expect(root.querySelectorAll('fc-stats-anomalies fc-stats-extraction-status')).toHaveLength(1);
    view().flush(JSON.stringify({ error: { code: 'STATS_UNAVAILABLE', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    const state = root.querySelector('fc-stats-anomalies .state')!;
    expect(state.textContent).toContain('STATS.ERROR.UNAVAILABLE');
    expect(root.querySelector('fc-stats-weekday-profile .state')).not.toBeNull();
    state.querySelector('button')!.click();
    await settle();
    view().flush(statsStreamText(viewAnswer('salesByDay', daily(), {}, {})));
    await settle();
    expect(root.querySelector('fc-stats-anomalies .state')).toBeNull();
    expect(root.querySelector('fc-stats-anomalies fc-stats-table')).not.toBeNull();
  });

  it('lets the user cancel the extraction in the cards and read again', async () => {
    const { root, settle, view } = await open(`${BASE}?tab=daily`);
    root
      .querySelector<HTMLButtonElement>(
        'fc-stats-weekday-profile fc-stats-extraction-status button',
      )!
      .click();
    await settle();
    const cancelled = root.querySelector<HTMLButtonElement>(
      'fc-stats-weekday-profile fc-stats-extraction-status .cancelled button',
    )!;
    expect(cancelled).not.toBeNull();
    cancelled.click();
    await settle();
    backend()
      .match(STATS_VIEW_URL)
      .find((request) => !request.cancelled)!
      .flush(statsStreamText(viewAnswer('salesByDay', daily(), {}, {})));
    await settle();
    expect(root.querySelector('fc-stats-weekday-profile fc-stats-table')).not.toBeNull();
  });

  it('are only there by day: by week or month the page asks its query, and they are not even waiting', async () => {
    const { root, settle } = await open(`${BASE}?tab=daily&grain=week`);
    expect(root.querySelector('fc-stats-weekday-profile fc-widget-card')).toBeNull();
    expect(root.querySelector('fc-stats-anomalies fc-widget-card')).toBeNull();
    backend().expectNone(STATS_VIEW_URL);
    backend()
      .expectOne(STATS_QUERY_URL)
      .flush(statsStreamText(statsAnswer({})));
    await settle();
  });
});

const ROMA = '665f1c2e9b1d4a0012ab3421';
const MILANO = '665f1c2e9b1d4a0012ab3422';

describe('the cards of the stores', () => {
  it('asks the view with the tables of the page, and the cards have the guides and the period', async () => {
    const { view, root, texts, settle } = await open(`${BASE}?tab=places&period=lastWeek`);
    const sent = view();
    expect(sent.request.body).toEqual({ view: 'placesProfile', period: 'lastWeek', tables: true });
    sent.flush(statsStreamText(viewAnswer('placesProfile', placesProfileResult(), {}, {})));
    await settle();
    expect(texts('fc-stats-places-scatter h2')).toEqual(['STATS.SECTION.PLACES_SCATTER']);
    expect(texts('fc-stats-items-per-sale h2')).toEqual(['STATS.SECTION.ITEMS_PER_SALE']);
    expect(root.querySelectorAll('fc-stats-places-scatter fc-stats-guide')).toHaveLength(1);
    expect(root.querySelectorAll('fc-stats-items-per-sale fc-stats-guide')).toHaveLength(1);
    expect(texts('fc-stats-items-per-sale .subtitle')).toHaveLength(1);
  });

  it('draws a point per store, sales across and average ticket up, with the medians and the data table', async () => {
    const { answer, root, texts, settle, charts } = await open(`${BASE}?tab=places`);
    await answer('placesProfile', placesProfileResult());
    await settle();
    expect(texts('fc-stats-places-scatter .note')).toEqual(['STATS.PLACES_SCATTER.NOTE']);
    expect(root.querySelector('fc-stats-places-scatter fc-chart .toggle')).not.toBeNull();
    const data = [...root.querySelectorAll('fc-stats-places-scatter fc-chart tbody tr')].map(
      (row) => [...row.children].map((cell) => plain(cell.textContent!)),
    );
    expect(data).toEqual([
      ['Bar Roma', '10', '5,00 €'],
      ['Bar Milano', '30', '8,00 €'],
    ]);
    expect(texts('fc-stats-places-scatter fc-chart thead th')).toEqual([
      'CHART.CATEGORY',
      'STATS.COLUMN.salesCount',
      'STATS.COLUMN.averageTicket',
    ]);
    const scatter = charts.options
      .filter((option) => (option as { series: { type: string }[] }).series[0]?.type === 'scatter')
      .at(-1) as {
      series: {
        data: { name: string; value: number[]; detail: string }[];
        markLine: { data: Record<string, unknown>[] };
      }[];
    };
    expect(
      scatter.series[0]!.data.map((point) => ({ ...point, detail: plain(point.detail) })),
    ).toEqual([
      {
        name: 'Bar Roma',
        value: [10, 5],
        detail: 'STATS.PLACES_SCATTER.REVENUE {"value":"50,00 €"}',
      },
      {
        name: 'Bar Milano',
        value: [30, 8],
        detail: 'STATS.PLACES_SCATTER.REVENUE {"value":"240,00 €"}',
      },
    ]);
    expect(scatter.series[0]!.markLine.data.map((line) => ('xAxis' in line ? 'x' : 'y'))).toEqual([
      'x',
      'y',
    ]);
    expect(scatter.series[0]!.markLine.data.map((line) => [line['xAxis'], line['yAxis']])).toEqual([
      [20, undefined],
      [undefined, 6.5],
    ]);
  });

  it('draws no line for a median the server could not tell, and says the stores were cut', async () => {
    const { answer, texts, settle, charts } = await open(`${BASE}?tab=places`);
    await answer(
      'placesProfile',
      placesProfileResult({
        medians: { salesCount: null, averageTicket: null, itemsPerSale: null },
        truncated: true,
      }),
    );
    await settle();
    expect(texts('fc-stats-places-scatter .note')).toEqual([
      'STATS.PLACES_SCATTER.NOTE',
      'STATS.PLACES_SCATTER.TRUNCATED',
    ]);
    const scatter = charts.options
      .filter((option) => (option as { series: { type: string }[] }).series[0]?.type === 'scatter')
      .at(-1) as { series: { markLine?: unknown }[] };
    expect(scatter.series[0]!.markLine).toBeUndefined();
    TestBed.resetTestingModule();
    const half = await open(`${BASE}?tab=places`);
    await half.answer(
      'placesProfile',
      placesProfileResult({ medians: { salesCount: 20, averageTicket: null, itemsPerSale: null } }),
    );
    await half.settle();
    const only = half.charts.options
      .filter((option) => (option as { series: { type: string }[] }).series[0]?.type === 'scatter')
      .at(-1) as { series: { markLine: { data: unknown[] } }[] };
    expect(only.series[0]!.markLine.data).toHaveLength(1);
  });

  it('has no scatter with a single store, no card of the stores without any, and none from an older server', async () => {
    const one = await open(`${BASE}?tab=places`);
    await one.answer('placesProfile', placesProfileResult({ points: [placePoint()] }));
    expect(one.root.querySelector('fc-stats-places-scatter fc-widget-card')).toBeNull();
    // The articles per sale of the only store are still worth saying.
    expect(one.root.querySelector('fc-stats-items-per-sale fc-widget-card')).not.toBeNull();
    TestBed.resetTestingModule();
    const none = await open(`${BASE}?tab=places`);
    await none.answer('placesProfile', placesProfileResult({ points: [] }));
    expect(none.root.querySelector('fc-stats-places-scatter fc-widget-card')).toBeNull();
    expect(none.root.querySelector('fc-stats-items-per-sale fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await open(`${BASE}?tab=places`);
    await empty.answer('placesProfile', null);
    expect(empty.root.querySelector('fc-stats-places-scatter fc-widget-card')).toBeNull();
    expect(empty.root.querySelector('fc-stats-items-per-sale fc-widget-card')).toBeNull();
  });

  it('keeps the table of the stores as it was: it reads the tables of the view', async () => {
    const { root, texts, settle } = await open(`${BASE}?tab=places`);
    backend()
      .expectOne(STATS_VIEW_URL)
      .flush(
        statsStreamText(
          viewAnswer(
            'placesProfile',
            placesProfileResult(),
            {},
            {
              places: statsResult(
                [
                  {
                    place: ROMA,
                    placeLabel: 'Bar Roma',
                    salesCount: 10,
                    averageTicket: 5,
                    revenue: 50,
                  },
                ],
                { salesCount: 10, averageTicket: 5, revenue: 50 },
              ),
            },
          ),
        ),
      );
    await settle();
    expect(root.querySelector('fc-stats-section')).not.toBeNull();
    expect(texts('fc-stats-section h2')[0]).toBe('STATS.SECTION.BY_PLACE');
  });

  it('shows the articles per sale of all the stores, and of each one with a bar as long as its share of the largest', async () => {
    const { answer, root, texts, tableRows } = await open(`${BASE}?tab=places`);
    await answer(
      'placesProfile',
      placesProfileResult({
        points: [
          ...placesProfileResult().points,
          placePoint({
            key: { place: 'p3', placeLabel: 'Bar Torino' },
            salesCount: 0,
            itemsPerSale: null,
          }),
        ],
      }),
    );
    expect(texts('fc-stats-items-per-sale dt')).toEqual(['STATS.SECTION.ITEMS_PER_SALE']);
    expect(texts('fc-stats-items-per-sale dd.value')).toEqual(['2,125']);
    expect(root.querySelector('fc-stats-items-per-sale dd.change')).toBeNull();
    expect(root.querySelector('fc-stats-items-per-sale dd.reference')).toBeNull();
    expect(texts('fc-stats-items-per-sale fc-stats-table thead th')).toEqual([
      'STATS.COLUMN.place',
      'STATS.COLUMN.itemsPerSale',
    ]);
    expect(tableRows('fc-stats-items-per-sale')).toEqual([
      ['Bar Roma', '2,5'],
      ['Bar Milano', '2'],
      ['Bar Torino', '–'],
    ]);
    const bars = [...root.querySelectorAll('fc-stats-items-per-sale .fill')].map(
      (fill) => (fill as HTMLElement).style.inlineSize,
    );
    expect(bars).toEqual(['100%', '80%']);
  });

  it('writes a dash for the figure when there is no sale to divide by, and draws no bar when no store has an article', async () => {
    const { answer, texts, root } = await open(`${BASE}?tab=places`);
    await answer(
      'placesProfile',
      placesProfileResult({
        points: [
          placePoint({ itemsPerSale: 0, quantity: 0 }),
          placePoint({ itemsPerSale: 0, quantity: 0 }),
        ],
        totals: { salesCount: 0, revenue: 0, averageTicket: null, quantity: 0, itemsPerSale: null },
      }),
    );
    expect(root.querySelector('fc-stats-items-per-sale dd.value .visually-hidden')).not.toBeNull();
    expect(texts('fc-stats-items-per-sale fc-stats-table tbody td')).toEqual(['0', '0']);
    expect(root.querySelector('fc-stats-items-per-sale .fill')).toBeNull();
  });

  describe('comparing', () => {
    const reference = (values: Partial<PlacesProfile> = {}): PlacesProfile =>
      placesProfileResult({
        points: [
          placePoint({ itemsPerSale: 2 }),
          placePoint({
            key: { place: 'p4', placeLabel: 'Bar Genova' },
            itemsPerSale: null,
            salesCount: 0,
          }),
          placePoint({
            key: { place: 'p3', placeLabel: 'Bar Torino' },
            itemsPerSale: 3,
          }),
        ],
        totals: {
          salesCount: 40,
          revenue: 290,
          averageTicket: 7.25,
          quantity: 80,
          itemsPerSale: 2,
        },
        ...values,
      });
    const current = placesProfileResult({
      points: [
        ...placesProfileResult().points,
        placePoint({ key: { place: 'p3', placeLabel: 'Bar Torino' }, itemsPerSale: null }),
        placePoint({ key: { place: 'p4', placeLabel: 'Bar Genova' }, itemsPerSale: 1 }),
      ],
    });

    async function compared(referenceResult: PlacesProfile | null) {
      const page = await open(`${BASE}?tab=places&vs=`);
      const answer = viewCompareAnswer(
        'placesProfile',
        current,
        { places: compareResult([]), creditNotes: compareResult([]) },
        referenceResult,
      );
      backend().expectOne(STATS_VIEW_URL).flush(statsStreamText(answer));
      await page.settle();
      return page;
    }

    it('asks the view with the reference, and shows the change of the figure and of each store against it', async () => {
      const page = await open(`${BASE}?tab=places&vs=year`);
      const sent = page.view();
      expect(sent.request.body).toMatchObject({
        view: 'placesProfile',
        reference: 'previousYear',
        tables: true,
      });
      sent.flush(
        statsStreamText(
          viewCompareAnswer(
            'placesProfile',
            current,
            { places: compareResult([]), creditNotes: compareResult([]) },
            reference(),
          ),
        ),
      );
      await page.settle();
      // 2,125 against 2: +6,3%; the reference is the one of the period of comparison.
      expect(page.texts('fc-stats-items-per-sale dd.change')).toEqual(['▲ +6,3%']);
      expect(page.texts('fc-stats-items-per-sale dd.reference')).toEqual([
        'STATS.COMPARISON.REFERENCE {"value":"2","period":"STATS.COMPARISON.RANGE {\\"from\\":\\"01/10\\",\\"to\\":\\"30/10\\"}"}',
      ]);
      expect(page.texts('fc-stats-items-per-sale fc-stats-table thead th')).toEqual([
        'STATS.COLUMN.place',
        'STATS.COLUMN.itemsPerSale',
        'STATS.ITEMS_PER_SALE.CHANGE',
      ]);
      expect(page.tableRows('fc-stats-items-per-sale')).toEqual([
        // 2,5 against 2; a store the reference does not have is new; no sale today or then: a dash.
        ['Bar Roma', '2,5', '▲ +25%'],
        ['Bar Milano', '2', 'STATS.COMPARISON.NEW'],
        ['Bar Torino', '–', '–'],
        ['Bar Genova', '1', '–'],
      ]);
      const tones = [...page.root.querySelectorAll('fc-stats-items-per-sale td.change')].map(
        (cell) => cell.getAttribute('data-tone'),
      );
      expect(tones).toEqual(['good', 'none']);
    });

    it('calls every store new when the reference has none, and says no change of the figure', async () => {
      const page = await compared(null);
      expect(page.root.querySelector('fc-stats-items-per-sale dd.change')).toBeNull();
      expect(page.root.querySelector('fc-stats-items-per-sale dd.reference')).toBeNull();
      expect(page.tableRows('fc-stats-items-per-sale').map((row) => row[2])).toEqual([
        'STATS.COMPARISON.NEW',
        'STATS.COMPARISON.NEW',
        '–',
        'STATS.COMPARISON.NEW',
      ]);
    });

    it('says no change of the figure when the reference has no sale to divide by, or it did not change', async () => {
      const noSales = await compared(
        reference({
          totals: {
            salesCount: 0,
            revenue: 0,
            averageTicket: null,
            quantity: 0,
            itemsPerSale: null,
          },
        }),
      );
      expect(noSales.root.querySelector('fc-stats-items-per-sale dd.change')).toBeNull();
      expect(noSales.root.querySelector('fc-stats-items-per-sale dd.reference')).toBeNull();
    });

    it('says 0% when the figure is the same as the reference', async () => {
      const same = await compared(
        reference({
          totals: {
            salesCount: 40,
            revenue: 290,
            averageTicket: 7.25,
            quantity: 85,
            itemsPerSale: 2.125,
          },
        }),
      );
      expect(same.texts('fc-stats-items-per-sale dd.change')).toEqual(['0%']);
    });
  });
});

describe('the mix of the document types over time', () => {
  const SERIES = {
    series: {
      documentType: {
        times: ['2026-11-01', '2026-11-02'],
        lines: [
          { key: { documentType: 'receipt' }, amounts: [8, 0], shares: [0.8, null] },
          { key: { documentType: 'invoice' }, amounts: [2, 0], shares: [0.2, null] },
        ],
        cut: false,
      },
    },
  };

  /** The card sits beside the page of the types: the page asks its queries, the card its own view. */
  async function types(url = `${BASE}?tab=types`) {
    const page = await open(url);
    const sent = () =>
      backend()
        .match(STATS_VIEW_URL)
        .filter((request) => !request.cancelled);
    return { ...page, sent };
  }

  it('asks the view of the mix alone, by day for a short period, and draws the shares with their amounts', async () => {
    const { sent, root, texts, settle } = await types();
    const [request] = sent();
    expect(request!.request.body).toEqual({
      view: 'shareSeries',
      params: { mix: 'documentTypes', grain: 'day' },
      period: 'thisMonth',
    });
    backend().expectOne(STATS_QUERY_URL);
    request!.flush(statsStreamText(viewAnswer('shareSeries', SERIES, {}, {})));
    await settle();
    expect(texts('fc-stats-types-over-time h2')).toEqual(['STATS.SECTION.TYPE_SHARE_TIME']);
    expect(root.querySelectorAll('fc-stats-types-over-time fc-stats-guide')).toHaveLength(1);
    expect(texts('fc-stats-types-over-time .note')).toEqual(['STATS.SECTION.SHARE_TIME_NOTE']);
    expect(texts('fc-stats-types-over-time fc-chart tbody tr')).toEqual([
      '1 nov 202680% (8,00 €)20% (2,00 €)',
      '2 nov 2026––',
    ]);
  });

  it('reads the series by week for a long period', async () => {
    const { sent } = await types(`${BASE}?tab=types&period=thisYear`);
    expect((sent()[0]!.request.body as { params: object }).params).toEqual({
      mix: 'documentTypes',
      grain: 'week',
    });
  });

  it('asks nothing while the filters have no period to send', async () => {
    const { sent, root } = await types(`${BASE}?tab=types&period=custom`);
    expect(sent()).toEqual([]);
    expect(root.querySelector('fc-stats-types-over-time fc-empty-state')).toBeNull();
  });

  it('says there is nothing to share when the view has no series, and says so for an answer that is not its own', async () => {
    const empty = await types();
    empty
      .sent()[0]!
      .flush(
        statsStreamText(viewAnswer('shareSeries', { series: { documentType: null } }, {}, {})),
      );
    await empty.settle();
    expect(empty.root.querySelector('fc-stats-types-over-time fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const other = await types();
    other.sent()[0]!.flush(statsStreamText(viewAnswer('salesByDay', daily(), {}, {})));
    await other.settle();
    expect(other.root.querySelector('fc-stats-types-over-time fc-empty-state')).not.toBeNull();
    TestBed.resetTestingModule();
    const none = await types();
    none.sent()[0]!.flush(statsStreamText(viewAnswer('shareSeries', null, {}, {})));
    await none.settle();
    expect(none.root.querySelector('fc-stats-types-over-time fc-empty-state')).not.toBeNull();
  });

  it('shows the extraction, the failure with "Riprova" and lets the user cancel', async () => {
    const { sent, root, settle } = await types();
    expect(
      root.querySelectorAll('fc-stats-types-over-time fc-stats-extraction-status'),
    ).toHaveLength(1);
    root
      .querySelector<HTMLButtonElement>(
        'fc-stats-types-over-time fc-stats-extraction-status button',
      )!
      .click();
    await settle();
    root.querySelector<HTMLButtonElement>('fc-stats-types-over-time .cancelled button')!.click();
    await settle();
    sent()[0]!.flush(JSON.stringify({ error: { code: 'STATS_UNAVAILABLE', message: 'x' } }), {
      status: 503,
      statusText: 'x',
    });
    await settle();
    const state = root.querySelector('fc-stats-types-over-time .state')!;
    expect(state.textContent).toContain('STATS.ERROR.UNAVAILABLE');
    state.querySelector('button')!.click();
    await settle();
    sent()[0]!.flush(statsStreamText(viewAnswer('shareSeries', SERIES, {}, {})));
    await settle();
    expect(root.querySelector('fc-stats-types-over-time fc-chart')).not.toBeNull();
  });

  it('is only in the tab of the types', async () => {
    const { root } = await open(`${BASE}?tab=payments`);
    expect(root.querySelector('fc-stats-types-over-time')).toBeNull();
  });
});
