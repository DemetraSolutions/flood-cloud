import { backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  tableCells as cells,
  statsStreamText,
} from '../../../../testing/stats';
import { TIME_SLOTS_VIEWS } from './time-slots-views';

const BASE = `/groups/${STATS_GROUP}/stats/time-slots`;

describe('TimeSlots', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  it('has a tab per view, in the URL, and opens on the hours', async () => {
    const { root, request } = await open(BASE);
    expect([...root.querySelectorAll('[role=tab]')].map((tab) => tab.textContent!.trim())).toEqual([
      'STATS.TIME_SLOTS.TAB.hours',
      'STATS.TIME_SLOTS.TAB.slots',
      'STATS.TIME_SLOTS.TAB.heatmap',
    ]);
    expect(root.querySelector('[role=tab][aria-selected=true]')!.textContent!.trim()).toBe(
      'STATS.TIME_SLOTS.TAB.hours',
    );
    const sent = request();
    expect(sent.request.body).toMatchObject({ queries: TIME_SLOTS_VIEWS.hours.queries });
    sent.flush(statsStreamText(statsAnswer({})));
  });

  it('draws the 24 hours from the opening of the first store, with zeros and totals', async () => {
    const { answer, section } = await open(BASE);
    await answer(
      statsAnswer({
        hours: statsResult(
          [
            { hour: 5, salesCount: 2, averageTicket: 5, revenue: 10 },
            { hour: 0, salesCount: 1, averageTicket: 7, revenue: 7 },
          ],
          { salesCount: 3, averageTicket: 5.67, revenue: 17 },
        ),
      }),
    );
    const block = section('STATS.SECTION.BY_HOUR');
    expect(block.querySelector('fc-chart')).not.toBeNull();
    const rows = cells(block);
    expect(rows).toHaveLength(24);
    expect(rows[0]).toEqual(['05:00', '2', '5,00 €', '10,00 €', '58,8%']);
    expect(rows[1]).toEqual(['06:00', '0', '0,00 €', '0,00 €', '0%']);
    expect(rows[19]).toEqual(['00:00', '1', '7,00 €', '7,00 €', '41,2%']);
    expect(cells(block, 'tfoot')).toEqual([['STATS.TOTAL', '3', '5,67 €', '17,00 €', '100%']]);
  });

  it('draws the sold by time slot, the sales outside every slot last', async () => {
    const { answer, section } = await open(`${BASE}?tab=slots`);
    await answer(
      statsAnswer({
        slots: statsResult(
          [
            { timeSlot: null, salesCount: 1, averageTicket: 3, revenue: 3 },
            { timeSlot: '06:00-12:00', salesCount: 4, averageTicket: 5, revenue: 20 },
            { timeSlot: '12:00-18:00', salesCount: 2, averageTicket: 5, revenue: 10 },
          ],
          { salesCount: 7, averageTicket: 4.71, revenue: 33 },
        ),
      }),
    );
    const block = section('STATS.SECTION.BY_SLOT');
    expect(block.querySelector('fc-chart')).not.toBeNull();
    expect(cells(block)).toEqual([
      ['06:00-12:00', '4', '5,00 €', '20,00 €', '60,6%'],
      ['12:00-18:00', '2', '5,00 €', '10,00 €', '30,3%'],
      ['STATS.TIME_SLOT.OUTSIDE', '1', '3,00 €', '3,00 €', '9,1%'],
    ]);
  });

  it('draws the heat map of weekday by hour, with the choice of the measure', async () => {
    const { answer, section, charts } = await open(`${BASE}?tab=heatmap`);
    await answer(
      statsAnswer({
        heat: statsResult([{ weekday: 1, hour: 5, revenue: 10, salesCount: 2 }], {}),
      }),
    );
    const block = section('STATS.SECTION.HEATMAP');
    expect(block.querySelector('fc-chart')).not.toBeNull();
    const select = block.querySelector<HTMLSelectElement>('fc-select select')!;
    expect([...select.options].map((option) => option.textContent!.trim())).toEqual([
      'STATS.COLUMN.revenue',
      'STATS.COLUMN.salesCount',
    ]);
    expect(
      [...block.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
    ).toEqual([
      'CHART.CATEGORY',
      'STATS.CODE.weekday.1',
      'STATS.CODE.weekday.2',
      'STATS.CODE.weekday.3',
      'STATS.CODE.weekday.4',
      'STATS.CODE.weekday.5',
      'STATS.CODE.weekday.6',
      'STATS.CODE.weekday.7',
    ]);
    expect(
      [...block.querySelectorAll('fc-chart tbody tr')][0].children[0].textContent!.trim(),
    ).toBe('05:00');
    expect(charts.options.length).toBeGreaterThan(0);
  });

  it('opens on the hours for a tab that does not exist', async () => {
    const { request } = await open(`${BASE}?tab=nope`);
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('hours');
  });

  it('changes the tab in the URL and reads that tab', async () => {
    const { root, request, settle, answer } = await open(BASE);
    await answer(statsAnswer({}));
    root
      .querySelectorAll<HTMLButtonElement>('[role=tab]')[1]
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();
    expect((request().request.body as { queries: { id: string }[] }).queries[0].id).toBe('slots');
  });
});
