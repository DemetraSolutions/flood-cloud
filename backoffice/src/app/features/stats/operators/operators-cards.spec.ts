import { TestBed } from '@angular/core/testing';
import { API, backend } from '../../../../testing/api';
import {
  openStatsPage as open,
  plainText as plain,
  STATS_GROUP,
  statsAnswer,
  statsResult,
  statsStreamText,
  tableCells as cells,
} from '../../../../testing/stats';
import { StatsRow } from '../stats.types';
import { LOGS_VIEW, OPERATOR_HOUR_QUERY, OPERATORS_VIEWS } from './operators-views';

const BASE = `/groups/${STATS_GROUP}/stats/operators`;
const USERS_URL = `${API}/v1/groups/${STATS_GROUP}/users`;
const [U1, U2, U3, U4] = ['01', '02', '03', '04'].map((end) => `665f1c2e9b1d4a0012ab36${end}`);

async function openPage(url: string) {
  const page = await open(url);
  backend()
    .expectOne((request) => request.url === USERS_URL)
    .flush({ data: [], page: { limit: 100, next: null } });
  await page.settle();
  return page;
}

const sales = (count: number) => `STATS.HOUR_MATRIX.SALES {"value":"${count}"}`;

/** What the matrix of the card says: the header, the lines and the totals, each cell as its figure and its detail. */
function matrixOf(root: Element) {
  const text = (cell: Element) =>
    [...cell.querySelectorAll('.figure, .detail')].map((part) => plain(part.textContent!)).join('|') ||
    plain(cell.textContent!);
  const lines = (part: 'tbody' | 'tfoot') =>
    [...root.querySelectorAll(`fc-stats-hour-matrix ${part} tr`)].map((row) =>
      [...row.children].map(text),
    );
  return {
    head: [...root.querySelectorAll('fc-stats-hour-matrix thead th')].map((cell) =>
      plain(cell.textContent!),
    ),
    body: lines('tbody'),
    foot: lines('tfoot'),
  };
}

describe('the sold by operator and hour', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const HOURS: StatsRow[] = [
    { operator: U1, operatorLabel: 'Rossi Mario', hour: 12, revenue: 100, salesCount: 4 },
    { operator: U1, operatorLabel: 'Rossi Mario', hour: 13, revenue: 50, salesCount: 2 },
    { operator: U2, operatorLabel: 'Bianchi', hour: 12, revenue: 200, salesCount: 5 },
    { operator: U3, operatorHidden: true, hour: 12, revenue: 10, salesCount: 1 },
    { operator: U4, operatorHidden: true, hour: 13, revenue: 5, salesCount: 1 },
    { operator: null, hour: 0, revenue: 20, salesCount: 2 },
  ];

  it('asks the query with the others of the tab and draws the biggest operators first, the hidden ones in one line last, from the opening hour', async () => {
    const { request, settle, root } = await openPage(BASE);
    const asked = request();
    const queries = (asked.request.body as { queries: { id: string }[] }).queries;
    expect(queries.find((query) => query.id === OPERATOR_HOUR_QUERY)).toEqual({
      id: 'operatorHour',
      measures: ['revenue', 'salesCount'],
      dimensions: ['operator', 'hour'],
    });
    asked.flush(statsStreamText(statsAnswer({ operatorHour: statsResult(HOURS) })));
    await settle();
    const card = root.querySelector('fc-stats-hour-matrix')!;
    expect(card.querySelector('h2')!.textContent).toBe('STATS.SECTION.OPERATOR_HOUR');
    expect(card.querySelectorAll('fc-stats-guide')).toHaveLength(1);
    expect(card.querySelector('.note')!.textContent).toBe('STATS.HOUR_MATRIX.OPERATOR_NOTE');
    // The store opens at 05:00: the hours after midnight come last.
    expect(matrixOf(root)).toEqual({
      head: ['STATS.COLUMN.operator', '12:00', '13:00', '00:00', 'STATS.TOTAL'],
      body: [
        ['Bianchi', `200,00 €|${sales(5)}`, '–', '–', `200,00 €|${sales(5)}`],
        [
          'Rossi Mario',
          `100,00 €|${sales(4)}`,
          `50,00 €|${sales(2)}`,
          '–',
          `150,00 €|${sales(6)}`,
        ],
        ['STATS.OPERATOR.NONE', '–', '–', `20,00 €|${sales(2)}`, `20,00 €|${sales(2)}`],
        [
          'STATS.OPERATOR.HIDDEN',
          `10,00 €|${sales(1)}`,
          `5,00 €|${sales(1)}`,
          '–',
          `15,00 €|${sales(2)}`,
        ],
      ],
      foot: [
        [
          'STATS.TOTAL',
          `310,00 €|${sales(10)}`,
          `55,00 €|${sales(3)}`,
          `20,00 €|${sales(2)}`,
          `385,00 €|${sales(15)}`,
        ],
      ],
    });
    const levels = [...root.querySelectorAll<HTMLElement>('fc-stats-hour-matrix tbody td.heat')].map(
      (cell) => Number(cell.style.getPropertyValue('--level')).toFixed(2),
    );
    expect(levels).toEqual(['1.00', '0.50', '0.25', '0.10', '0.05', '0.03']);
    // The ids of the hidden operators never reach the page.
    expect(root.textContent).not.toContain(U3);
  });

  it('starts at the first hour of the day when the answer does not say when the store opens', async () => {
    const { answer, root } = await openPage(BASE);
    await answer(statsAnswer({ operatorHour: statsResult(HOURS) }, { places: [] }));
    expect(matrixOf(root).head).toEqual([
      'STATS.COLUMN.operator',
      '00:00',
      '12:00',
      '13:00',
      'STATS.TOTAL',
    ]);
  });

  it('keeps the colour off where nothing sold', async () => {
    const { answer, root } = await openPage(BASE);
    await answer(
      statsAnswer({
        operatorHour: statsResult([{ ...HOURS[0]!, revenue: 0, salesCount: 0 }]),
      }),
    );
    expect(
      root
        .querySelector<HTMLElement>('fc-stats-hour-matrix td.heat')!
        .style.getPropertyValue('--level'),
    ).toBe('0');
  });

  it('is not there without rows of it, nor in the other tabs, and shows the extraction while it runs', async () => {
    const running = await openPage(BASE);
    expect(
      running.root.querySelectorAll('fc-stats-hour-matrix fc-stats-extraction-status'),
    ).toHaveLength(1);
    await running.answer(statsAnswer({}));
    expect(running.root.querySelector('fc-stats-hour-matrix fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const empty = await openPage(BASE);
    await empty.answer(statsAnswer({ operatorHour: statsResult([]) }));
    expect(empty.root.querySelector('fc-stats-hour-matrix fc-widget-card')).toBeNull();
    TestBed.resetTestingModule();
    const tips = await openPage(`${BASE}?tab=tips`);
    expect(tips.root.querySelector('fc-stats-hour-matrix')).toBeNull();
    tips.request().flush(statsStreamText(statsAnswer({})));
  });

  it('forgets the answer of the takings when the tab changes', async () => {
    const { answer, root, request, settle } = await openPage(BASE);
    await answer(statsAnswer({ operatorHour: statsResult(HOURS) }));
    expect(root.querySelector('fc-stats-hour-matrix fc-widget-card')).not.toBeNull();
    root.querySelectorAll<HTMLElement>('[role=tab]')[4].click();
    await settle();
    request().flush(statsStreamText(statsAnswer({})));
    await settle();
    expect(root.querySelector('fc-stats-hour-matrix')).toBeNull();
  });
});

describe('the tips over time', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const TIPS = {
    tips: statsResult([], { tipsCount: 0, tips: 0 }),
    tipsTime: statsResult(
      [
        { day: '2026-11-01', tipsCount: 2, tips: 6 },
        { day: '2026-11-02', tipsCount: 0, tips: 0 },
      ],
      { tipsCount: 2, tips: 6 },
    ),
  };

  it('draws the amount and the number of tips of each day, with their average, a chart and the totals', async () => {
    const { answer, section } = await openPage(`${BASE}?tab=tips`);
    await answer(statsAnswer(TIPS));
    const block = section('STATS.SECTION.TIPS_TIME');
    expect(block.querySelector('fc-chart')).not.toBeNull();
    expect(cells(block)).toEqual([
      ['1 nov 2026', '2', '3,00 €', '6,00 €', '100%'],
      ['2 nov 2026', '0', '–', '0,00 €', '0%'],
    ]);
    expect(cells(block, 'tfoot')).toEqual([['STATS.TOTAL', '2', '3,00 €', '6,00 €', '100%']]);
  });

  it('is read by week or by month with the granularity of the page, the question changes with it', async () => {
    const { request, settle } = await openPage(`${BASE}?tab=tips&grain=week`);
    const asked = request();
    const queries = (asked.request.body as { queries: { id: string; dimensions: string[] }[] })
      .queries;
    expect(queries.find((query) => query.id === 'tipsTime')!.dimensions).toEqual(['week']);
    asked.flush(statsStreamText(statsAnswer({})));
    await settle();
  });
});

describe('the changes and deletions over time', () => {
  afterEach(() => {
    backend().verify();
    vi.unstubAllGlobals();
  });

  const LOGS = [
    'logQuantityChanges',
    'logPriceChanges',
    'logDeletedProductsSentCount',
    'logDeletedProductsUnsentCount',
    'logDeletedTablesSentCount',
    'logDeletedTablesUnsentCount',
  ];

  const row = (day: string, values: number[]): StatsRow => ({
    day,
    ...Object.fromEntries(LOGS.map((measure, index) => [measure, values[index]!])),
  });

  it('is a block under the analysis with a question of its own: the six counts by day, never the operators of the URL nor a reference', async () => {
    const { view, request, settle, root } = await open(`${BASE}?tab=attention&operators=${U1}&vs=year`);
    backend()
      .expectOne((one) => one.url === USERS_URL)
      .flush({ data: [], page: { limit: 100, next: null } });
    await settle();
    const logs = request();
    expect(logs.request.body).toMatchObject({
      queries: [{ id: 'logsTime', measures: LOGS, dimensions: ['day'] }],
    });
    expect(logs.request.body).not.toHaveProperty('filters');
    expect(logs.request.body).not.toHaveProperty('reference');
    expect(root.querySelectorAll('fc-stats-view')).toHaveLength(2);
    logs.flush(statsStreamText(statsAnswer({})));
    view().flush('');
    await settle();
  });

  it('draws a row per day with the six counts and a line chart of them, with the totals', async () => {
    const { view, request, settle, section } = await open(`${BASE}?tab=attention`);
    backend()
      .expectOne((one) => one.url === USERS_URL)
      .flush({ data: [], page: { limit: 100, next: null } });
    await settle();
    view().flush('');
    request().flush(
      statsStreamText(
        statsAnswer({
          logsTime: statsResult(
            [row('2026-11-01', [3, 1, 2, 0, 1, 4]), row('2026-11-02', [1, 0, 0, 5, 0, 0])],
            Object.fromEntries(
              LOGS.map((measure, index) => [measure, [4, 1, 2, 5, 1, 4][index]!]),
            ),
          ),
        }),
      ),
    );
    await settle();
    const block = section('STATS.SECTION.LOGS_TIME');
    expect(cells(block)).toEqual([
      ['1 nov 2026', '3', '75%', '1', '2', '0', '1', '4'],
      ['2 nov 2026', '1', '25%', '0', '0', '5', '0', '0'],
    ]);
    expect(cells(block, 'tfoot')).toEqual([['STATS.TOTAL', '4', '100%', '1', '2', '5', '1', '4']]);
    expect(
      [...block.querySelectorAll('fc-chart thead th')].map((cell) => cell.textContent!.trim()),
    ).toEqual(['CHART.CATEGORY', ...LOGS.map((measure) => `STATS.COLUMN.${measure}`)]);
  });

});

describe('the views of the new cards of the operators', () => {
  it('has the guide of the logs and of the tips over time, and never compares the logs', () => {
    expect(LOGS_VIEW.comparison).toBe('never');
    expect(LOGS_VIEW.sections.map((section) => [section.id, section.guide])).toEqual([
      ['logsTime', 'operators.logsTime'],
    ]);
    expect(OPERATORS_VIEWS.tips.sections.map((section) => section.guide)).toEqual([
      'operators.tips',
      'operators.tipsTime',
    ]);
  });
});
