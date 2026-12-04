import { EMPTY } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { findControl } from '../../../testing/forms';
import { API, backend } from '../../../testing/api';
import {
  cardControl,
  compareAnswer,
  compareResult,
  compareRow,
  openStats,
  plainText,
  STATS_COMPARE_URL,
  STATS_GROUP,
  STATS_QUERY_URL,
  statsAnswer,
  statsResult,
  statsStreamText,
  tableCells,
} from '../../../testing/stats';
import { StatsExportApi } from './stats-export-api';
import { SALES_VIEWS } from './sales/sales-views';

const SALES = `/groups/${STATS_GROUP}/stats/sales`;
const CATEGORIES = `/groups/${STATS_GROUP}/stats/categories`;

/** The measures of the daily view, all of them with the same pair of numbers. */
const DAILY_MEASURES = SALES_VIEWS.daily.queries[0]!.measures;

const day = (index: number, a: string | null, b: string | null, revenue: [number, number]) =>
  compareRow(
    { dayIndex: index, dayA: a, dayB: b },
    Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, revenue])),
    a === null ? 'b' : b === null ? 'a' : 'both',
  );

/** Opens a page and gives the pending requests and a way to answer them. */
async function open(url: string, providers: Parameters<typeof openStats>[1] = {}) {
  const page = await openStats(url, providers);
  return {
    ...page,
    compare: () => backend().expectOne(STATS_COMPARE_URL),
    plain: () => backend().expectOne(STATS_QUERY_URL),
    section: (title: string) =>
      [...page.root.querySelectorAll('fc-stats-section')].find(
        (node) => node.querySelector('h2')!.textContent === title,
      )!,
    url: () => TestBed.inject(Router).url,
    async pick(label: string, value: string) {
      const select =
        cardControl(page.root, label) ??
        (findControl(page.harness.fixture, label) as HTMLSelectElement);
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await page.settle();
    },
  };
}

describe('the pages of the statistics that compare', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 1, 12, 0));
  });

  afterEach(() => {
    backend().verify();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('"Confronta con"', () => {
    it('compares with the previous period unless the URL says otherwise, in one request', async () => {
      const page = await open(`${SALES}?tab=daily&vs=`);
      expect(page.compare().request.body).toEqual({
        a: { reference: 'previous' },
        b: { period: 'thisMonth' },
        queries: SALES_VIEWS.daily.queries,
      });
      backend().expectNone(STATS_QUERY_URL);
    });

    it('offers previous period, previous year and none, with the previous period chosen', async () => {
      const page = await open(`${SALES}?tab=daily&vs=`);
      const select = findControl(page.harness.fixture, 'STATS.FILTER.COMPARE') as HTMLSelectElement;
      expect(select.value).toBe('previous');
      expect([...select.options].map((option) => option.value)).toEqual([
        'previous',
        'year',
        'off',
      ]);
      page.compare().flush(statsStreamText(compareAnswer({})));
    });

    it('compares with the same days of the previous year', async () => {
      const page = await open(`${SALES}?tab=daily&vs=year`);
      expect(page.compare().request.body).toMatchObject({ a: { reference: 'previousYear' } });
      backend().expectNone(STATS_QUERY_URL);
    });

    it('asks exactly the plain query when it is off', async () => {
      const page = await open(`${SALES}?tab=daily&vs=off`);
      expect(page.plain().request.body).toEqual({
        period: 'thisMonth',
        queries: SALES_VIEWS.daily.queries,
      });
      backend().expectNone(STATS_COMPARE_URL);
    });

    it('asks again, writing the choice in the URL, when it changes', async () => {
      const page = await open(`${SALES}?tab=daily&vs=off`);
      page.plain().flush(statsStreamText(statsAnswer({})));
      await page.settle();
      await page.pick('STATS.FILTER.COMPARE', 'year');
      expect(page.url()).toBe(`${SALES}?tab=daily&vs=year`);
      page.compare().flush(statsStreamText(compareAnswer({})));
      await page.settle();
      await page.pick('STATS.FILTER.COMPARE', 'previous');
      expect(page.url()).toBe(`${SALES}?tab=daily`);
      expect(page.compare().request.body).toMatchObject({ a: { reference: 'previous' } });
    });

    it('exports the plain query of what is on the page', async () => {
      const download = vi.fn(() => EMPTY);
      const page = await open(`${SALES}?tab=daily&vs=`, {
        providers: [{ provide: StatsExportApi, useValue: { download } }],
      });
      page.compare().flush(statsStreamText(compareAnswer({})));
      await page.settle();
      page.root.querySelector<HTMLButtonElement>('fc-stats-export button')!.click();
      await page.settle();
      page.root.querySelectorAll<HTMLButtonElement>('fc-stats-export .entries button')[2]!.click();
      await page.settle();
      const [, sent] = download.mock.calls[0] as unknown as [string, { query: object }];
      expect(sent.query).toEqual({ period: 'thisMonth', queries: SALES_VIEWS.daily.queries });
    });
  });

  describe('a table, a series by day', () => {
    /** The cells of a day: count and amount with their change, the main amount with its share and change. */
    const cells = (count: string, amount: string, change: string, share: string) => {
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

    it('draws the days of B with the change beside, and the days of A as a dashed series', async () => {
      const page = await open(`${SALES}?tab=daily&vs=`);
      page.compare().flush(
        statsStreamText(
          compareAnswer(
            {
              daily: compareResult(
                [
                  day(2, '2026-10-02', '2026-11-02', [20, 25]),
                  day(1, '2026-10-01', '2026-11-01', [10, 5]),
                  day(3, null, '2026-11-03', [0, 7]),
                  day(4, '2026-10-04', null, [3, 0]),
                ],
                Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [33, 37]] as const)),
              ),
            },
            { a: { period: { from: '2026-10-01', to: '2026-10-31' } } },
          ),
        ),
      );
      await page.settle();
      const block = page.section('STATS.SECTION.BY_DAY');
      // The days of B in order of the calendar; the day only A has is left out, the day A did not have is new.
      // The other measures carry their change under the value.
      expect(tableCells(block)).toEqual([
        ['1 nov 2026', ...cells('5', '5,00 €', '▼ −50%', '13,5%')],
        ['2 nov 2026', ...cells('25', '25,00 €', '▲ +25%', '67,6%')],
        ['3 nov 2026', ...cells('7', '7,00 €', ' STATS.COMPARISON.NEW', '18,9%')],
      ]);
      expect(tableCells(block, 'tfoot')[0]!.slice(4, 6)).toEqual(['100%', '▲ +12,1%']);
      // The 7-day average (none in the first days of the period) and the reference, a dashed series by the number of the day, with a gap where A has no such day.
      expect(
        [...block.querySelectorAll('fc-chart tbody tr')].map((row) =>
          [...row.children].map((cell) => plainText(cell.textContent!.trim())),
        ),
      ).toEqual([
        ['1 nov 2026', '5,00 €', '–', '10,00 €'],
        ['2 nov 2026', '25,00 €', '–', '20,00 €'],
        ['3 nov 2026', '7,00 €', '–', '–'],
      ]);
      expect(block.querySelector('fc-chart')).not.toBeNull();
    });
  });

  describe('the granularity of a series by day', () => {
    const dailyQueries = (body: unknown) =>
      (body as { queries: { dimensions: string[] }[] }).queries.map((query) => query.dimensions);

    it('breaks a month down by day, and a year by week, by itself', async () => {
      const month = await open(`${SALES}?tab=daily&vs=off`);
      expect(dailyQueries(month.plain().request.body)).toEqual([['day']]);
      TestBed.resetTestingModule();
      const year = await open(`${SALES}?tab=daily&vs=off&period=thisYear`);
      expect(dailyQueries(year.plain().request.body)).toEqual([['week']]);
    });

    it('breaks down by the granularity of the URL, in the comparison too', async () => {
      const month = await open(`${SALES}?tab=daily&vs=&grain=month&period=thisYear`);
      expect(dailyQueries(month.compare().request.body)).toEqual([['month']]);
      TestBed.resetTestingModule();
      const day = await open(`${SALES}?tab=daily&vs=off&period=thisYear&grain=day`);
      expect(dailyQueries(day.plain().request.body)).toEqual([['day']]);
    });

    it('offers it in the cards of the series by day only, and asks again when it changes', async () => {
      const page = await open(`${SALES}?tab=daily&vs=off`);
      const select = cardControl(page.root, 'STATS.FILTER.GRAIN')!;
      expect(select.closest('fc-widget-card')!.querySelector('h2')!.textContent).toBe(
        'STATS.SECTION.BY_DAY',
      );
      expect(page.root.querySelectorAll('label.stats-control')).toHaveLength(1);
      expect([...select.options].map((option) => option.value)).toEqual([
        '',
        'day',
        'week',
        'month',
      ]);
      page.plain().flush(statsStreamText(statsAnswer({})));
      await page.settle();
      await page.pick('STATS.FILTER.GRAIN', 'week');
      expect(page.url()).toBe(`${SALES}?tab=daily&vs=off&grain=week`);
      expect(dailyQueries(page.plain().request.body)).toEqual([['week']]);
      await page.harness.navigateByUrl(`${SALES}?tab=places&vs=off`);
      await page.settle();
      expect(page.root.textContent).not.toContain('STATS.FILTER.GRAIN');
      page.plain();
    });

    it('names a week by its first day (the first of the period when it comes later) and a month by its name', async () => {
      const weeks = await open(`${SALES}?tab=daily&vs=&grain=week`);
      weeks.compare().flush(
        statsStreamText(
          compareAnswer({
            daily: compareResult(
              [
                compareRow(
                  { weekIndex: 1, weekA: '2026-09-28', weekB: '2026-10-26' },
                  Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [1, 2]] as const)),
                ),
                compareRow(
                  { weekIndex: 2, weekA: '2026-10-05', weekB: '2026-11-02' },
                  Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [2, 4]] as const)),
                ),
              ],
              Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [3, 6]] as const)),
            ),
          }),
        ),
      );
      await weeks.settle();
      expect(tableCells(weeks.section('STATS.SECTION.BY_DAY')).map((row) => row[0])).toEqual([
        'STATS.WEEK.FROM {"day":"01/11"}',
        'STATS.WEEK.FROM {"day":"02/11"}',
      ]);
      TestBed.resetTestingModule();
      const months = await open(`${SALES}?tab=daily&vs=&grain=month`);
      months.compare().flush(
        statsStreamText(
          compareAnswer({
            daily: compareResult(
              [
                compareRow(
                  { monthIndex: 1, monthA: '2026-10', monthB: '2026-11' },
                  Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [1, 2]] as const)),
                ),
              ],
              Object.fromEntries(DAILY_MEASURES.map((measure) => [measure, [1, 2]] as const)),
            ),
          }),
        ),
      );
      await months.settle();
      expect(tableCells(months.section('STATS.SECTION.BY_DAY')).map((row) => row[0])).toEqual([
        'Nov 2026',
      ]);
    });
  });

  describe('a ranking', () => {
    const TREE = `${API}/v1/groups/${STATS_GROUP}/product-categories/tree`;
    const GROUP = `${API}/v1/groups/${STATS_GROUP}`;

    it('is read whole when comparing and cut to its limit after sorting by B, with no "others" row', async () => {
      const page = await open(`${CATEGORIES}?vs=`);
      backend().expectOne(TREE).flush({ data: [] });
      backend()
        .expectOne(GROUP)
        .flush({ data: { statsSettings: { compressProductsCategories: false } } });
      await page.settle();
      const sent = page.compare();
      expect(
        (sent.request.body as { queries: { id: string; limit?: number }[] }).queries.map(
          (query) => [query.id, query.limit],
        ),
      ).toEqual([
        ['topQuantity', 1000],
        ['topRevenue', 1000],
        ['tree', undefined],
        ['rootMargins', undefined],
      ]);
      const rows = Array.from({ length: 12 }, (_, index) =>
        compareRow(
          { rootCategory: `c${index}`, rootCategoryLabel: `Cat ${index}` },
          { quantity: [index + 1, 12 - index] },
        ),
      );
      sent.flush(
        statsStreamText(
          compareAnswer({
            topQuantity: compareResult(
              [
                ...rows,
                compareRow({ rootCategory: '__others__' }, { quantity: [50, 500] }, 'both', true),
              ],
              { quantity: [200, 300] },
            ),
          }),
        ),
      );
      await page.settle();
      const chart = page
        .section('STATS.SECTION.CATEGORIES_BY_QUANTITY')
        .querySelectorAll('fc-chart tbody tr');
      // The 10 best of B (not of A), the best first, and nothing for the rest.
      expect(chart).toHaveLength(10);
      expect(chart[0]!.textContent).toContain('Cat 0');
      expect(chart[9]!.textContent).toContain('Cat 9');
    });
  });

  describe('the context of the cards', () => {
    const P1 = '665f1c2e9b1d4a0012ab3601';
    const place = (id: string, name: string | null) => ({
      id,
      name,
      timezone: 'Europe/Rome',
      dayStart: '05:00',
      dayStartSource: 'place',
    });
    const card = (root: HTMLElement) => root.querySelector('fc-widget-card')!;

    it('names the one store read, says the period and the hours under each title', async () => {
      const page = await open(`${SALES}?tab=places&vs=off&places=${P1}&fromTime=10:00`);
      page.plain().flush(statsStreamText(statsAnswer({}, { places: [place(P1, 'Bar Uno')] })));
      await page.settle();
      expect(card(page.root).querySelector('.places')!.textContent!.trim()).toBe('Bar Uno');
      const subtitle = card(page.root).querySelector('.subtitle')!.textContent!;
      expect(subtitle).toContain('STATS.COMPARISON.RANGE');
      expect(subtitle).toContain('STATS.CARD.HOURS {"from":"10:00","to":"…"}');
    });

    it('names the store from its rows when the answer has no name, else counts it', async () => {
      const page = await open(`${SALES}?tab=places&vs=off&places=${P1}&toTime=15:00`);
      page
        .plain()
        .flush(
          statsStreamText(
            statsAnswer(
              { places: statsResult([{ place: P1, placeLabel: 'Bar Riga', revenue: 1 }]) },
              { places: [place(P1, null)] },
            ),
          ),
        );
      await page.settle();
      expect(card(page.root).querySelector('.places')!.textContent!.trim()).toBe('Bar Riga');
      expect(card(page.root).querySelector('.subtitle')!.textContent).toContain(
        'STATS.CARD.HOURS {"from":"…","to":"15:00"}',
      );
      TestBed.resetTestingModule();
      const other = await open(`${SALES}?tab=places&vs=off&places=${P1}`);
      other.plain().flush(statsStreamText(statsAnswer({}, { places: [place(P1, '')] })));
      await other.settle();
      expect(card(other.root).querySelector('.places')!.textContent!.trim()).toBe(
        'STATS.CARD.ONE_PLACE',
      );
    });
  });
});
