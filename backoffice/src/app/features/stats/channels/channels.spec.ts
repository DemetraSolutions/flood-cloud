import { TestBed } from '@angular/core/testing';
import { API, backend, failStream } from '../../../../testing/api';
import {
  compareResult,
  compareRow,
  openStatsPage as open,
  plainText as plain,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  STATS_VIEW_URL,
  statsResult,
  tableCells as cells,
  statsStreamText,
  viewAnswer,
  viewCompareAnswer,
} from '../../../../testing/stats';
import { StatsExportApi } from '../stats-export-api';
import { ShareResult } from '../stats-views';
import { StatsResult } from '../stats.types';
import { CHANNELS_VIEW } from './channels';

const BASE = `/groups/${STATS_GROUP}/stats/channels`;
const P1 = '665f1c2e9b1d4a0012ab3421';

/** The parameters the server answers for the channels by day. */
const MIX = { mix: 'orderChannels', grain: 'day' } as const;

/** What the view derives (`derive.ts` of the service) when the query by time has no row. */
const NO_SERIES: ShareResult = { series: { orderChannel: null } };

/** What the view derives from the counter and the delivery over two days, the second one with nothing sold. */
const SERIES: ShareResult = {
  series: {
    orderChannel: {
      times: ['2026-11-01', '2026-11-02'],
      lines: [
        { key: { orderChannel: 'counter' }, amounts: [30, 0], shares: [0.75, null] },
        { key: { orderChannel: 'delivery' }, amounts: [10, 0], shares: [0.25, null] },
      ],
      cut: false,
    },
  },
};

/** The answer of the view with these answers of the queries of the page (side B, `tables`). */
const served = (
  tables: Readonly<Record<string, StatsResult>>,
  result: ShareResult | null = NO_SERIES,
  params: Readonly<Record<string, string>> = MIX,
) => viewAnswer('shareSeries', result, params, tables);

/** The sold by channel and by store of the page. */
const TABLES = {
  channels: statsResult(
    [
      { orderChannel: 'counter', revenue: 60 },
      { orderChannel: 'deliveryOther', revenue: 10 },
    ],
    { revenue: 70 },
  ),
  placeChannel: statsResult(
    [
      {
        place: P1,
        placeLabel: 'Bar Roma',
        orderChannel: 'counter',
        salesCount: 6,
        averageTicket: 10,
        revenue: 60,
      },
      {
        place: P1,
        placeLabel: 'Bar Roma',
        orderChannel: 'eatHere',
        salesCount: 1,
        averageTicket: 10,
        revenue: 10,
      },
    ],
    { salesCount: 7, averageTicket: 10, revenue: 70 },
  ),
};

describe('CHANNELS_VIEW', () => {
  it('names the guide of every block, one per block', () => {
    expect(
      Object.fromEntries(CHANNELS_VIEW.sections.map((section) => [section.id, section.guide])),
    ).toEqual({
      channels: 'channels.revenue',
      placeChannel: 'channels.placeChannel',
      channelTime: 'channels.mix',
    });
  });

  it('is the view of the mix of the order channels by day, week or month, with the answers of its queries', () => {
    expect(CHANNELS_VIEW.server).toEqual({
      view: 'shareSeries',
      params: { mix: 'orderChannels' },
      grain: true,
      tables: true,
    });
  });
});

describe('Channels', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const rows = (block: Element) =>
    [...block.querySelectorAll('fc-chart tbody tr')].map((row) =>
      [...row.children].map((cell) => plain(cell.textContent!.trim())),
    );

  it('sends one request, the view of the mix with the filters of the bar and the answers of its queries, and no queries', async () => {
    const { view, settle } = await open(`${BASE}?period=today&places=${P1}&fromTime=08:00`);
    const sent = view();
    expect(sent.request.body).toEqual({
      view: 'shareSeries',
      params: { mix: 'orderChannels', grain: 'day' },
      period: 'today',
      fromTime: '08:00',
      places: [P1],
      tables: true,
    });
    backend().expectNone(STATS_QUERY_URL);
    backend().expectNone(STATS_COMPARE_URL);
    sent.flush(statsStreamText(served({})));
    await settle();
  });

  it('draws the sold by channel of the order with sales and ticket summed from the stores, and the stores by channel, with totals', async () => {
    const { answerView, section } = await open(BASE);
    await answerView(served(TABLES));
    const chart = section('STATS.SECTION.REVENUE_BY_CHANNEL');
    expect(chart.querySelector('fc-chart')).not.toBeNull();
    // Sales and average ticket by channel, summed from the stores (a channel no store has is
    // zero, a channel only the stores have is left out): the ticket is over the totals.
    expect(cells(chart)).toEqual([
      ['STATS.CODE.orderChannel.counter', '6', '10,00 €', '60,00 €', '85,7%'],
      ['STATS.CODE.orderChannel.deliveryOther', '0', '0,00 €', '10,00 €', '14,3%'],
    ]);
    expect(cells(chart, 'tfoot')).toEqual([['STATS.TOTAL', '7', '10,00 €', '70,00 €', '100%']]);
    const table = section('STATS.SECTION.PLACE_ORDER_CHANNEL');
    expect(cells(table)).toEqual([
      ['Bar Roma', 'STATS.CODE.orderChannel.counter', '6', '85,7%', '10,00 €', '60,00 €'],
      ['Bar Roma', 'STATS.CODE.orderChannel.eatHere', '1', '14,3%', '10,00 €', '10,00 €'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([['STATS.TOTAL', '', '7', '100%', '10,00 €', '70,00 €']]);
  });

  it('draws the mix of the channels over time as shares of 100%, with a gap where the period sold nothing', async () => {
    const { answerView, section } = await open(BASE);
    await answerView(served({}, SERIES));
    const block = section('STATS.SECTION.CHANNEL_MIX_TIME');
    expect(block.querySelector('.note')!.textContent).toBe('STATS.SECTION.SHARE_TIME_NOTE');
    expect(
      [...block.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
    ).toEqual([
      'CHART.CATEGORY',
      'STATS.CODE.orderChannel.counter',
      'STATS.CODE.orderChannel.delivery',
    ]);
    expect(rows(block)).toEqual([
      ['1 nov 2026', '75% (30,00 €)', '25% (10,00 €)'],
      ['2 nov 2026', '–', '–'],
    ]);
    expect(block.querySelectorAll('.note')).toHaveLength(1);
  });

  it('asks the granularity as a parameter of the view and draws the weeks, saying when the series was cut', async () => {
    const week = await open(`${BASE}?grain=week`);
    const sent = week.view();
    expect(sent.request.body).toMatchObject({ params: { mix: 'orderChannels', grain: 'week' } });
    sent.flush(
      statsStreamText(
        served(
          {},
          {
            series: {
              orderChannel: {
                times: ['2026-10-26', '2026-11-02'],
                lines: [
                  { key: { orderChannel: 'counter' }, amounts: [30, 0], shares: [1, 0] },
                  { key: { orderChannel: 'delivery' }, amounts: [0, 10], shares: [0, 1] },
                ],
                cut: true,
              },
            },
          },
          { mix: 'orderChannels', grain: 'week' },
        ),
      ),
    );
    await week.settle();
    const block = week.section('STATS.SECTION.CHANNEL_MIX_TIME');
    expect(rows(block)).toEqual([
      ['STATS.WEEK.FROM {"day":"01/11"}', '100% (30,00 €)', '0% (0,00 €)'],
      ['STATS.WEEK.FROM {"day":"02/11"}', '0% (0,00 €)', '100% (10,00 €)'],
    ]);
    expect(block.querySelectorAll('.note')[1]!.textContent).toBe('STATS.SERIES.CUT');
    TestBed.resetTestingModule();
    const month = await open(`${BASE}?grain=month`);
    expect(month.view().request.body).toMatchObject({
      params: { mix: 'orderChannels', grain: 'month' },
    });
  });

  it('draws nothing to share when the server has no row for the series', async () => {
    const { answerView, section } = await open(BASE);
    await answerView(served(TABLES, NO_SERIES));
    expect(rows(section('STATS.SECTION.CHANNEL_MIX_TIME'))).toEqual([]);
    expect(section('STATS.SECTION.CHANNEL_MIX_TIME').textContent).not.toContain('STATS.SERIES.CUT');
  });

  it('has the CSV of the shares: a row per period and channel, with the amount and the share', async () => {
    const saveText = vi.fn();
    const { answerView, section, settle } = await open(BASE, [
      { provide: StatsExportApi, useValue: { saveText } },
    ]);
    await answerView(served({}, SERIES));
    section('STATS.SECTION.CHANNEL_MIX_TIME')
      .querySelector<HTMLButtonElement>('fc-widget-card header .actions button:last-of-type')!
      .click();
    await settle();
    const [text, type] = saveText.mock.calls[0] as [string, string];
    expect(type).toBe('text/csv;charset=utf-8');
    expect(text.replace('\uFEFF', '').split('\r\n').slice(4)).toEqual([
      '"STATS.SECTION.CHANNEL_MIX_TIME"',
      '"STATS.COLUMN.day";"STATS.COLUMN.orderChannel";"STATS.COLUMN.revenue";"STATS.ABC.SHARE"',
      '"1 nov 2026";"STATS.CODE.orderChannel.counter";30,00;75,00',
      '"1 nov 2026";"STATS.CODE.orderChannel.delivery";10,00;25,00',
      '"2 nov 2026";"STATS.CODE.orderChannel.counter";0,00;',
      '"2 nov 2026";"STATS.CODE.orderChannel.delivery";0,00;',
      '',
    ]);
  });

  it('compares in one request with the reference, and draws side B with its change and the shares of B only', async () => {
    const { view, settle, section } = await open(`${BASE}?period=today&vs=year`);
    const sent = view();
    expect(sent.request.body).toEqual({
      view: 'shareSeries',
      params: { mix: 'orderChannels', grain: 'day' },
      period: 'today',
      reference: 'previousYear',
      tables: true,
    });
    backend().expectNone(STATS_COMPARE_URL);
    backend().expectNone(STATS_QUERY_URL);
    sent.flush(
      statsStreamText(
        viewCompareAnswer(
          'shareSeries',
          SERIES,
          {
            placeChannel: compareResult(
              [
                compareRow(
                  { place: P1, placeLabel: 'Bar Roma', orderChannel: 'counter' },
                  { salesCount: [2, 3], averageTicket: [10, 10], revenue: [20, 30] },
                ),
              ],
              { salesCount: [2, 3], averageTicket: [10, 10], revenue: [20, 30] },
            ),
          },
          NO_SERIES,
          MIX,
        ),
      ),
    );
    await settle();
    expect(cells(section('STATS.SECTION.PLACE_ORDER_CHANNEL'))[0]![0]).toBe('Bar Roma');
    expect(cells(section('STATS.SECTION.PLACE_ORDER_CHANNEL'))[0]!.at(-1)).toBe('30,00 €▲ +50%');
    expect(rows(section('STATS.SECTION.CHANNEL_MIX_TIME'))).toEqual([
      ['1 nov 2026', '75% (30,00 €)', '25% (10,00 €)'],
      ['2 nov 2026', '–', '–'],
    ]);
  });

  it('shows the extraction while it works, is empty without an answer and says the error with "Riprova"', async () => {
    const { root, settle, section } = await open(BASE);
    expect(root.querySelector('.sections')!.getAttribute('aria-busy')).toBe('true');
    expect(
      section('STATS.SECTION.REVENUE_BY_CHANNEL').querySelector('fc-empty-state'),
    ).not.toBeNull();
    failStream(backend(), STATS_VIEW_URL.slice(API.length), 'FORBIDDEN');
    await settle();
    const card = root.querySelector('fc-stats-section')!;
    expect(card.querySelector('.error-text')!.textContent).toBe('ERRORS.API.FORBIDDEN');
    card.querySelector<HTMLButtonElement>('.state button')!.click();
    await settle();
    backend()
      .expectOne(STATS_VIEW_URL)
      .flush(statsStreamText(served(TABLES, SERIES)));
    await settle();
    expect(root.querySelector('.error-text')).toBeNull();
  });
});
