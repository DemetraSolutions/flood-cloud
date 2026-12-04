import { TestBed } from '@angular/core/testing';
import { backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { CHANNELS_VIEW } from './channels';

const BASE = `/groups/${STATS_GROUP}/stats/channels`;
const P1 = '665f1c2e9b1d4a0012ab3421';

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
});

describe('Channels', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('sends the queries of the page with the filters of the bar', async () => {
    const { request } = await open(`${BASE}?period=today`);
    const sent = request();
    expect(sent.request.body).toEqual({ period: 'today', queries: CHANNELS_VIEW.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the sold by channel of the order with sales and ticket summed from the stores, and the stores by channel, with totals', async () => {
    const { answer, section } = await open(BASE);
    await answer(
      statsAnswer({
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
      }),
    );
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

  it('draws the mix of the channels over time as shares of 100%, by day, week or month', async () => {
    const { section, request, settle } = await open(BASE);
    const sent = request();
    const queries = (sent.request.body as { queries: { id: string }[] }).queries;
    expect(queries.find((query) => query.id === 'channelTime')).toEqual({
      id: 'channelTime',
      measures: ['revenue'],
      dimensions: ['day', 'orderChannel'],
    });
    sent.flush(
      statsStreamText(
        statsAnswer({
          channelTime: statsResult([
            { day: '2026-11-01', orderChannel: 'counter', revenue: 30 },
            { day: '2026-11-01', orderChannel: 'delivery', revenue: 10 },
            { day: '2026-11-02', orderChannel: 'counter', revenue: 0 },
          ]),
        }),
      ),
    );
    await settle();
    const block = section('STATS.SECTION.CHANNEL_MIX_TIME');
    expect(
      [...block.querySelectorAll('fc-chart tbody tr')].map((row) =>
        [...row.children].map((cell) => cell.textContent!.trim().replace(/[\u00a0\u202f]/g, ' ')),
      ),
    ).toEqual([
      ['1 nov 2026', '75% (30,00 €)', '25% (10,00 €)'],
      ['2 nov 2026', '–', '–'],
    ]);
    TestBed.resetTestingModule();
    const week = await open(`${BASE}?grain=week`);
    const weekly = (
      week.request().request.body as { queries: { id: string; dimensions: string[] }[] }
    ).queries;
    expect(weekly.find((query) => query.id === 'channelTime')!.dimensions).toEqual([
      'week',
      'orderChannel',
    ]);
  });
});
