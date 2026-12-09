import { API, backend } from '../../../testing/api';
import {
  cardCsvButton,
  csvSaver,
  openStatsPage,
  STATS_GROUP,
  statsAnswer,
  statsResult,
} from '../../../testing/stats';
import { StatsRow } from './stats.types';

const BOM = '﻿';
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const RANGE =
  '"STATS.CARD.CSV_PERIOD";"STATS.COMPARISON.RANGE {""from"":""01/11"",""to"":""30/11""}"';

async function open(url: string, users: boolean) {
  const saver = csvSaver();
  const page = await openStatsPage(url, [saver.provider]);
  if (users) {
    backend()
      .expectOne((request) => request.url === USERS_URL)
      .flush({ data: [], page: { limit: 100, next: null } });
    await page.settle();
  }
  const card = () => page.root.querySelector('fc-stats-hour-matrix')!;
  return { ...page, saver, button: () => cardCsvButton(card()), card };
}

describe('the CSV of the matrices by hour', () => {
  afterEach(() => backend().verify());

  it('saves the sold and the sales of each operator in each hour, the hidden operators in one line', async () => {
    const operators: StatsRow[] = [
      { operator: 'u1', operatorLabel: 'Rossi Mario', hour: 12, revenue: 100, salesCount: 4 },
      { operator: 'u1', operatorLabel: 'Rossi Mario', hour: 13, revenue: 50, salesCount: 2 },
      { operator: 'u2', operatorLabel: 'Bianchi', hour: 12, revenue: 200, salesCount: 5 },
      { operator: 'u3', operatorHidden: true, hour: 12, revenue: 10, salesCount: 1 },
    ];
    const { answer, button, card, saver, settle } = await open(
      `/groups/${STATS_GROUP}/stats/operators`,
      true,
    );
    // Nothing to export while the extraction runs.
    expect(button()).toBeNull();
    await answer(statsAnswer({ operatorHour: statsResult(operators) }));
    button()!.click();
    await settle();
    const file = saver.saved();
    expect(file.type).toBe('text/csv;charset=utf-8');
    expect(file.name).toBe('stats-section-operator-hour-2026-11-01_2026-11-30.csv');
    expect(file.lines).toEqual([
      `${BOM}"STATS.SECTION.OPERATOR_HOUR"`,
      RANGE,
      '',
      '"STATS.COLUMN.revenue"',
      '"STATS.COLUMN.operator";"12:00";"13:00";"STATS.TOTAL"',
      '"Bianchi";200,00;;200,00',
      '"Rossi Mario";100,00;50,00;150,00',
      '"STATS.OPERATOR.HIDDEN";10,00;;10,00',
      '"STATS.TOTAL";310,00;50,00;360,00',
      '',
      '"STATS.COLUMN.salesCount"',
      '"STATS.COLUMN.operator";"12:00";"13:00";"STATS.TOTAL"',
      '"Bianchi";5;;5',
      '"Rossi Mario";4;2;6',
      '"STATS.OPERATOR.HIDDEN";1;;1',
      '"STATS.TOTAL";10;2;12',
      '',
    ]);
    expect(card().querySelector('h2')!.textContent).toBe('STATS.SECTION.OPERATOR_HOUR');
  });

  it('saves the types of order by hour', async () => {
    const { answer, button, saver, settle } = await open(
      `/groups/${STATS_GROUP}/stats/channels?tab=delivery`,
      false,
    );
    await answer(
      statsAnswer({
        orderTypeHour: statsResult([
          { orderType: 'delivery', hour: 20, revenue: 60, salesCount: 3 },
          { orderType: null, hour: 12, revenue: 400, salesCount: 30 },
        ]),
      }),
    );
    button()!.click();
    await settle();
    const file = saver.saved();
    expect(file.name).toBe('stats-section-order-type-hour-2026-11-01_2026-11-30.csv');
    expect(file.lines.slice(3, 9)).toEqual([
      '"STATS.COLUMN.revenue"',
      '"STATS.COLUMN.orderType";"12:00";"20:00";"STATS.TOTAL"',
      '"STATS.ORDER_TYPE.NONE";400,00;;400,00',
      '"STATS.CODE.orderType.delivery";;60,00;60,00',
      '"STATS.TOTAL";400,00;60,00;460,00',
      '',
    ]);
  });

  it('has no button without rows', async () => {
    const { answer, button } = await open(
      `/groups/${STATS_GROUP}/stats/channels?tab=delivery`,
      false,
    );
    await answer(statsAnswer({ orderTypeHour: statsResult([]) }));
    expect(button()).toBeNull();
  });
});
