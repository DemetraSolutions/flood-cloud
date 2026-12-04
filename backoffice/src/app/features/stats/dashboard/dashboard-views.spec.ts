import { reportOf } from '../stats-spec';
import { DASHBOARD_TABS, DASHBOARD_VIEWS, dashboardTabOf } from './dashboard-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('dashboardTabOf', () => {
  it('reads a tab of the URL and defaults to the current month', () => {
    expect(dashboardTabOf('yesterday')).toBe('yesterday');
    expect(dashboardTabOf('thisYear')).toBe('thisYear');
    expect(dashboardTabOf('weird')).toBe('thisMonth');
    expect(dashboardTabOf(undefined)).toBe('thisMonth');
    expect(dashboardTabOf('weird', 'today')).toBe('today');
    expect(dashboardTabOf('thisYear', 'today')).toBe('thisYear');
  });
});

describe('DASHBOARD_VIEWS', () => {
  it('has a view per tab, each one a single request of at most 10 queries', () => {
    expect(Object.keys(DASHBOARD_VIEWS)).toEqual([...DASHBOARD_TABS]);
    for (const view of Object.values(DASHBOARD_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      const ids = view.queries.map((query) => query.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const section of view.sections) {
        expect(ids).toContain(
          section.kind === 'summary' ? section.rows[0].query : (section as { query: string }).query,
        );
      }
    }
  });

  it('names the guide of each block of the home, one per block', () => {
    for (const view of Object.values(DASHBOARD_VIEWS)) {
      for (const section of view.sections) {
        expect(section.guide).toBe(`dashboard.${section.id}`);
      }
    }
  });

  it('shows the covers in every tab, next to the sales', () => {
    for (const view of Object.values(DASHBOARD_VIEWS)) {
      const kpis = view.sections.filter((section) => section.kind === 'kpi');
      expect(kpis.map((section) => section.measures)).toEqual([
        ['revenue', 'salesCount', 'averageTicket'],
        ['revenueWithCovers', 'covers', 'averagePerCover'],
      ]);
    }
  });

  it('breaks the sold down by hour only for today, yesterday and the week', () => {
    const hours = (tab: (typeof DASHBOARD_TABS)[number]) =>
      DASHBOARD_VIEWS[tab].queries.some((query) => query.id === 'byHour');
    expect(DASHBOARD_TABS.filter(hours)).toEqual(['today', 'yesterday', 'thisWeek']);
    const sections = (tab: (typeof DASHBOARD_TABS)[number]) =>
      DASHBOARD_VIEWS[tab].sections.map((section) => section.id);
    expect(sections('today')).toEqual([
      'sales',
      'covers',
      'byHour',
      'byType',
      'byPlace',
      'placeType',
    ]);
    expect(sections('thisYear')).toEqual(['sales', 'covers', 'byType', 'byPlace', 'placeType']);
  });

  it('sets the figures side by side, the series, the breakdowns and the details by row', () => {
    const spans = (tab: (typeof DASHBOARD_TABS)[number]) =>
      DASHBOARD_VIEWS[tab].sections.map((section) => `${section.id}:${section.span ?? 'full'}`);
    expect(spans('today')).toEqual([
      'sales:half',
      'covers:half',
      'byHour:full',
      'byType:full',
      'byPlace:full',
      'placeType:full',
    ]);
    expect(spans('thisYear')).toEqual([
      'sales:half',
      'covers:half',
      'byType:full',
      'byPlace:full',
      'placeType:full',
    ]);
  });

  it('describes every chart and table in the report', () => {
    const report = reportOf(DASHBOARD_VIEWS.today, texts);
    expect(report.sections.map((section) => section.chart?.kind)).toEqual([
      undefined,
      undefined,
      'line',
      'bar-horizontal',
      'bar-horizontal',
      undefined,
    ]);
    expect(report.sections.at(-1)!.columns.map((column) => column.key)).toEqual([
      'place',
      'documentType',
      'salesCount',
      'revenue',
    ]);
  });
});
