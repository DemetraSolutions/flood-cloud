import { StatsViewSpec } from '../stats-spec';
import { StatsMeasure } from '../stats.types';

/** The tabs of the time slots page, in order. */
export const TIME_SLOTS_TABS = ['hours', 'slots', 'heatmap'] as const;

/** A tab of the time slots page. */
export type TimeSlotsTab = (typeof TIME_SLOTS_TABS)[number];

/** The measures the heat map of weekday by hour can draw, in the order of the list; the first is the default. */
export const HEAT_MEASURES = [
  'revenue',
  'salesCount',
  'averageTicket',
  'covers',
  'averagePerCover',
] as const satisfies readonly StatsMeasure[];

/** A measure of the heat map. */
export type HeatMeasure = (typeof HEAT_MEASURES)[number];

/** Days of the week, Monday first (ISO numbering, the way the server answers). */
export const HEAT_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/**
 * The measure a text of the URL names, the sold when it names none.
 *
 * @param value The `heat` query parameter.
 */
export function heatMeasureOf(value: string | undefined): HeatMeasure {
  return HEAT_MEASURES.find((measure) => measure === value) ?? 'revenue';
}

const FIGURES = ['salesCount', 'averageTicket', 'revenue'] as const;

/**
 * The hours: the table and chart by hour and, derived by the server (the view `placeHours`), the
 * chart of each store. One request: the answers of the queries come with the view (`tables`), also
 * with the comparison.
 */
const HOURS: StatsViewSpec = {
  title: 'STATS.TIME_SLOTS.REPORT_TITLE.HOURS',
  server: { view: 'placeHours', tables: true },
  queries: [
    { id: 'hours', measures: [...FIGURES], dimensions: ['hour'] },
    // Not drawn by a block: the stores by what they sold, and each one hour by hour (the view reads them).
    {
      id: 'byPlace',
      measures: ['revenue'],
      dimensions: ['place'],
      sort: { measure: 'revenue', direction: 'desc' },
    },
    { id: 'placeHours', measures: ['revenue', 'salesCount'], dimensions: ['place', 'hour'] },
  ],
  sections: [
    {
      kind: 'table',
      id: 'hours',
      guide: 'timeSlots.hours',
      title: 'STATS.SECTION.BY_HOUR',
      query: 'hours',
      columns: ['hour', ...FIGURES],
      chart: { kind: 'line', measure: 'revenue' },
    },
  ],
};

const SLOTS: StatsViewSpec = {
  title: 'STATS.TIME_SLOTS.REPORT_TITLE.SLOTS',
  queries: [{ id: 'slots', measures: [...FIGURES], dimensions: ['timeSlot'] }],
  sections: [
    {
      kind: 'table',
      id: 'slots',
      guide: 'timeSlots.slots',
      title: 'STATS.SECTION.BY_SLOT',
      query: 'slots',
      columns: ['timeSlot', ...FIGURES],
      chart: { kind: 'bar', measure: 'revenue' },
    },
  ],
};

/**
 * The heat map asks every measure it can draw in one request (the view `weekdayHourHeat` has the
 * cells of all of them), so changing the measure (in the URL, from the actions of its card) needs
 * no new one, and it never compares. The file carries the table of every measure, which the
 * server reads with the query of the page.
 */
const HEATMAP: StatsViewSpec = {
  title: 'STATS.TIME_SLOTS.REPORT_TITLE.HEATMAP',
  comparison: 'never',
  server: { view: 'weekdayHourHeat' },
  queries: [{ id: 'heat', measures: [...HEAT_MEASURES], dimensions: ['weekday', 'hour'] }],
  sections: [
    {
      kind: 'heatmap',
      id: 'heat',
      guide: 'timeSlots.heatmap',
      title: 'STATS.SECTION.HEATMAP',
      query: 'heat',
      measures: HEAT_MEASURES,
    },
  ],
};

/** What each tab of the time slots page asks and shows (one request per tab). */
export const TIME_SLOTS_VIEWS: Readonly<Record<TimeSlotsTab, StatsViewSpec>> = {
  hours: HOURS,
  slots: SLOTS,
  heatmap: HEATMAP,
};

/**
 * The tab a text of the URL names, the hours when it names none.
 *
 * @param value The `tab` query parameter.
 */
export function timeSlotsTabOf(value: string | undefined): TimeSlotsTab {
  return TIME_SLOTS_TABS.find((tab) => tab === value) ?? 'hours';
}
