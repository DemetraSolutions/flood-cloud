import { backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { DEVICES_VIEW } from './devices';

const BASE = `/groups/${STATS_GROUP}/stats/devices`;
const P1 = '665f1c2e9b1d4a0012ab3421';

describe('DEVICES_VIEW', () => {
  it('names the guide of every block, one per block', () => {
    expect(
      Object.fromEntries(DEVICES_VIEW.sections.map((section) => [section.id, section.guide])),
    ).toEqual({
      devices: 'devices.revenue',
      placeDevice: 'devices.placeDevice',
    });
  });
});

describe('Devices', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('sends the queries of the page with the filters of the bar', async () => {
    const { request } = await open(`${BASE}?period=lastWeek`);
    const sent = request();
    expect(sent.request.body).toEqual({ period: 'lastWeek', queries: DEVICES_VIEW.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the sold by device and the stores by device with the methods, the refunds and the sold', async () => {
    const { answer, section } = await open(BASE);
    await answer(
      statsAnswer({
        devices: statsResult([{ device: 'd1', deviceLabel: 'Cassa 1', revenue: 90 }], {
          revenue: 90,
        }),
        placeDevice: statsResult(
          [
            {
              place: P1,
              placeLabel: 'Bar Roma',
              device: 'd1',
              deviceLabel: 'Cassa 1',
              salesCount: 10,
              cash: 40,
              electronic: 50,
              cheque: 1,
              tickets: 2,
              fidelityCredit: 3,
              unpaid: 4,
              refundAmount: 5,
              revenue: 90,
            },
            { place: P1, placeLabel: 'Bar Roma', device: null, salesCount: 1, revenue: 7 },
          ],
          { salesCount: 11, cash: 40, revenue: 97 },
        ),
      }),
    );
    const chart = section('STATS.SECTION.REVENUE_BY_DEVICE');
    expect(chart.querySelector('fc-chart')).not.toBeNull();
    expect(chart.querySelector('fc-stats-table')).toBeNull();
    const table = section('STATS.SECTION.PLACE_DEVICE');
    expect(table.querySelector('.note')!.textContent).toBe('STATS.SECTION.DEVICES_NOTE');
    expect([...table.querySelectorAll('thead th')].map((cell) => cell.textContent!.trim())).toEqual(
      [
        'STATS.COLUMN.place',
        'STATS.COLUMN.device',
        'STATS.COLUMN.salesCount',
        'STATS.COLUMN.mainShare',
        'STATS.COLUMN.cash',
        'STATS.COLUMN.electronic',
        'STATS.COLUMN.cheque',
        'STATS.COLUMN.tickets',
        'STATS.COLUMN.fidelityCredit',
        'STATS.COLUMN.unpaid',
        'STATS.COLUMN.refundAmount',
        'STATS.COLUMN.revenue',
      ],
    );
    expect(cells(table)).toEqual([
      [
        'Bar Roma',
        'Cassa 1',
        '10',
        '90,9%',
        '40,00 €',
        '50,00 €',
        '1,00 €',
        '2,00 €',
        '3,00 €',
        '4,00 €',
        '5,00 €',
        '90,00 €',
      ],
      [
        'Bar Roma',
        'STATS.DEVICE.NONE',
        '1',
        '9,1%',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '0,00 €',
        '7,00 €',
      ],
    ]);
    expect(cells(table, 'tfoot')[0][0]).toBe('STATS.TOTAL');
  });
});
