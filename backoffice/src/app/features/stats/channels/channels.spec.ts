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

  it('draws the sold by channel of the order and the stores by channel, with totals', async () => {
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
    expect(chart.querySelector('fc-stats-table')).toBeNull();
    const table = section('STATS.SECTION.PLACE_ORDER_CHANNEL');
    expect(cells(table)).toEqual([
      ['Bar Roma', 'STATS.CODE.orderChannel.counter', '6', '85,7%', '10,00 €', '60,00 €'],
      ['Bar Roma', 'STATS.CODE.orderChannel.eatHere', '1', '14,3%', '10,00 €', '10,00 €'],
    ]);
    expect(cells(table, 'tfoot')).toEqual([['STATS.TOTAL', '', '7', '100%', '10,00 €', '70,00 €']]);
  });
});
