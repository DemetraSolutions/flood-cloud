import { StatsSection, StatsViewSpec } from '../stats-spec';
import { ServerPeriod, StatsQuery } from '../stats.types';

/** The tabs of the dashboard, in order, with the period each one asks the server for. */
export const DASHBOARD_TABS = [
  'today',
  'yesterday',
  'thisWeek',
  'thisMonth',
  'previousMonth',
  'thisYear',
] as const satisfies readonly ServerPeriod[];

/** A tab of the dashboard (its id is its period). */
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

/** The tabs that break the sold down by hour (a month or a year by hour says little). */
const WITH_HOURS: ReadonlySet<DashboardTab> = new Set<DashboardTab>([
  'today',
  'yesterday',
  'thisWeek',
]);

const KPI: StatsQuery = {
  id: 'kpi',
  measures: [
    'revenue',
    'salesCount',
    'averageTicket',
    'revenueWithCovers',
    'covers',
    'averagePerCover',
  ],
};
const BY_TYPE: StatsQuery = { id: 'byType', measures: ['revenue'], dimensions: ['documentType'] };
const BY_HOUR: StatsQuery = { id: 'byHour', measures: ['revenue'], dimensions: ['hour'] };
const BY_PLACE: StatsQuery = { id: 'byPlace', measures: ['revenue'], dimensions: ['place'] };
const PLACE_TYPE: StatsQuery = {
  id: 'placeType',
  measures: ['salesCount', 'revenue'],
  dimensions: ['place', 'documentType'],
};

const SECTIONS_BEFORE_HOURS: readonly StatsSection[] = [
  {
    kind: 'kpi',
    id: 'sales',
    guide: 'dashboard.sales',
    title: 'STATS.SECTION.SALES',
    query: 'kpi',
    measures: ['revenue', 'salesCount', 'averageTicket'],
    span: 'half',
  },
  {
    kind: 'kpi',
    id: 'covers',
    guide: 'dashboard.covers',
    title: 'STATS.SECTION.COVERS',
    query: 'kpi',
    measures: ['revenueWithCovers', 'covers', 'averagePerCover'],
    span: 'half',
  },
];

const HOURS_SECTION: StatsSection = {
  kind: 'table',
  id: 'byHour',
  guide: 'dashboard.byHour',
  title: 'STATS.SECTION.REVENUE_BY_HOUR',
  query: 'byHour',
  columns: ['hour', 'revenue'],
  chart: { kind: 'line', measure: 'revenue' },
};

const SECTIONS_AFTER_HOURS: readonly StatsSection[] = [
  {
    kind: 'table',
    id: 'byType',
    guide: 'dashboard.byType',
    title: 'STATS.SECTION.REVENUE_BY_TYPE',
    query: 'byType',
    columns: ['documentType', 'revenue'],
    chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
  },
  {
    kind: 'table',
    id: 'byPlace',
    guide: 'dashboard.byPlace',
    title: 'STATS.SECTION.REVENUE_BY_PLACE',
    query: 'byPlace',
    columns: ['place', 'salesCount', 'averageTicket', 'revenue'],
    chart: { kind: 'bar-horizontal', measure: 'revenue', sorted: true },
    // The sales and the average ticket of each store: the documents by store and type, summed by store.
    join: {
      query: 'placeType',
      dimension: 'place',
      measures: ['salesCount', 'averageTicket'],
      title: 'STATS.SECTION.PLACE_TYPE',
      sum: true,
    },
  },
  {
    kind: 'table',
    id: 'placeType',
    guide: 'dashboard.placeType',
    title: 'STATS.SECTION.PLACE_TYPE',
    query: 'placeType',
    columns: ['place', 'documentType', 'salesCount', 'revenue'],
  },
];

function build(tab: DashboardTab): StatsViewSpec {
  const hours = WITH_HOURS.has(tab);
  return {
    title: 'STATS.DASHBOARD.REPORT_TITLE',
    queries: [KPI, BY_TYPE, ...(hours ? [BY_HOUR] : []), BY_PLACE, PLACE_TYPE],
    sections: [
      ...SECTIONS_BEFORE_HOURS,
      ...(hours ? [HOURS_SECTION] : []),
      ...SECTIONS_AFTER_HOURS,
    ],
  };
}

/** What each tab of the dashboard asks and shows (one request per tab; constants, so a tab is read once per visit). */
export const DASHBOARD_VIEWS: Readonly<Record<DashboardTab, StatsViewSpec>> = {
  today: build('today'),
  yesterday: build('yesterday'),
  thisWeek: build('thisWeek'),
  thisMonth: build('thisMonth'),
  previousMonth: build('previousMonth'),
  thisYear: build('thisYear'),
};

/**
 * The tab a text of the URL names, the fallback (the current month by default) when it names none.
 *
 * @param value The `tab` query parameter.
 * @param fallback The tab to use when the value names none.
 */
export function dashboardTabOf(
  value: string | undefined,
  fallback: DashboardTab = 'thisMonth',
): DashboardTab {
  return DASHBOARD_TABS.find((tab) => tab === value) ?? fallback;
}
