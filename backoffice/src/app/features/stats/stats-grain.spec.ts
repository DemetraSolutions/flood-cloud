import { hasDailySeries, isDailyGrain, sectionsFor, viewWithGrain } from './stats-grain';
import { StatsViewSpec } from './stats-spec';

const DAILY: StatsViewSpec = {
  title: 'T',
  queries: [
    { id: 'daily', measures: ['revenue'], dimensions: ['day'] },
    { id: 'byPlaceDay', measures: ['revenue'], dimensions: ['place', 'day'] },
    { id: 'byPlace', measures: ['revenue'], dimensions: ['place'] },
    { id: 'total', measures: ['revenue'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'daily',
      title: 'D',
      query: 'daily',
      columns: ['day', 'revenue'],
      chart: { kind: 'line', measure: 'revenue' },
    },
    { kind: 'table', id: 'places', title: 'P', query: 'byPlace', columns: ['place', 'revenue'] },
    { kind: 'kpi', id: 'k', title: 'K', query: 'total', measures: ['revenue'] },
    {
      kind: 'shareSeries',
      id: 'mix',
      title: 'M',
      note: 'N',
      time: 'day',
      dimension: 'paymentChannel',
      measure: 'paymentAmount',
    },
    { kind: 'dayCalendar', id: 'cal', title: 'C', note: 'N', measure: 'revenue' },
  ],
};

const PLAIN: StatsViewSpec = {
  title: 'T',
  queries: [{ id: 'byPlace', measures: ['revenue'], dimensions: ['place'] }],
  sections: [DAILY.sections[1]!],
};

describe('hasDailySeries', () => {
  it('is true for a page with a query by day', () => {
    expect(hasDailySeries(DAILY)).toBe(true);
    expect(hasDailySeries(PLAIN)).toBe(false);
  });
});

describe('viewWithGrain', () => {
  it('is the page itself by day, and for a page with no series by day', () => {
    expect(viewWithGrain(DAILY, 'day')).toBe(DAILY);
    expect(viewWithGrain(PLAIN, 'week')).toBe(PLAIN);
  });

  it.each(['week', 'month'] as const)(
    'breaks the series down by %s: the queries and the tables that had the day',
    (grain) => {
      const view = viewWithGrain(DAILY, grain);
      expect(view.queries.map((query) => query.dimensions)).toEqual([
        [grain],
        ['place', grain],
        ['place'],
        undefined,
      ]);
      expect(view.queries[2]).toBe(DAILY.queries[2]);
      expect(view.sections[0]).toMatchObject({ columns: [grain, 'revenue'] });
      expect(view.sections[1]).toBe(DAILY.sections[1]);
      expect(view.sections[2]).toBe(DAILY.sections[2]);
      // The mix over time follows the granularity; the calendar of the days has no week or month.
      expect(view.sections[3]).toMatchObject({ kind: 'shareSeries', time: grain });
      expect(view.sections).toHaveLength(4);
    },
  );

  it('keeps the calendar of the days by day', () => {
    expect(viewWithGrain(DAILY, 'day').sections.map((section) => section.kind)).toContain(
      'dayCalendar',
    );
  });
});

describe('sectionsFor', () => {
  const kinds = (period: { from: string; to: string } | null) =>
    sectionsFor(DAILY.sections, period).map((section) => section.kind);

  it('draws the calendar of the days only for a period of at least 28 days', () => {
    expect(kinds({ from: '2026-11-01', to: '2026-11-27' })).not.toContain('dayCalendar');
    expect(kinds({ from: '2026-11-01', to: '2026-11-28' })).toContain('dayCalendar');
    expect(kinds({ from: '2026-11-01', to: '2026-11-30' })).toContain('dayCalendar');
  });

  it('leaves it out until the period is known, and keeps the other blocks either way', () => {
    expect(kinds(null)).toEqual(['table', 'table', 'kpi', 'shareSeries']);
    expect(sectionsFor(DAILY.sections, { from: '2026-11-01', to: '2026-11-28' })).toBe(
      DAILY.sections,
    );
  });
});

describe('isDailyGrain', () => {
  it('reads by day while the filters are not valid', () => {
    expect(isDailyGrain(null, null)).toBe(true);
    expect(isDailyGrain(null, 'week')).toBe(true);
  });

  it('follows the choice of the user, else the length of the period', () => {
    expect(isDailyGrain({ period: 'thisMonth' }, null)).toBe(true);
    expect(isDailyGrain({ period: 'thisYear' }, null)).toBe(false);
    expect(isDailyGrain({ period: 'thisYear' }, 'day')).toBe(true);
    expect(isDailyGrain({ period: 'thisMonth' }, 'month')).toBe(false);
    expect(isDailyGrain({ from: '2026-01-01', to: '2026-12-31' }, null)).toBe(false);
  });
});
