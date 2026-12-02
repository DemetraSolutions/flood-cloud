import { StatsViewSpec } from '../stats-spec';

/** The tabs of the time slots page, in order. */
export const TIME_SLOTS_TABS = ['hours', 'slots', 'heatmap'] as const;

/** A tab of the time slots page. */
export type TimeSlotsTab = (typeof TIME_SLOTS_TABS)[number];

const FIGURES = ['salesCount', 'averageTicket', 'revenue'] as const;

const HOURS: StatsViewSpec = {
  title: 'STATS.TIME_SLOTS.REPORT_TITLE.HOURS',
  queries: [{ id: 'hours', measures: [...FIGURES], dimensions: ['hour'] }],
  sections: [
    {
      kind: 'table',
      id: 'hours',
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
      title: 'STATS.SECTION.BY_SLOT',
      query: 'slots',
      columns: ['timeSlot', ...FIGURES],
      chart: { kind: 'bar', measure: 'revenue' },
    },
  ],
};

const HEATMAP: StatsViewSpec = {
  title: 'STATS.TIME_SLOTS.REPORT_TITLE.HEATMAP',
  queries: [{ id: 'heat', measures: ['revenue', 'salesCount'], dimensions: ['weekday', 'hour'] }],
  sections: [
    {
      kind: 'heatmap',
      id: 'heat',
      title: 'STATS.SECTION.HEATMAP',
      query: 'heat',
      measures: ['revenue', 'salesCount'],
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
