import { reportOf } from '../stats-spec';
import {
  HEAT_MEASURES,
  HEAT_WEEKDAYS,
  heatMeasureOf,
  TIME_SLOTS_TABS,
  TIME_SLOTS_VIEWS,
  timeSlotsTabOf,
} from './time-slots-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('timeSlotsTabOf', () => {
  it('reads a tab of the URL and defaults to the hours', () => {
    expect(timeSlotsTabOf('heatmap')).toBe('heatmap');
    expect(timeSlotsTabOf('weird')).toBe('hours');
    expect(timeSlotsTabOf(undefined)).toBe('hours');
  });
});

describe('heatMeasureOf', () => {
  it('reads a measure of the URL and defaults to the sold', () => {
    for (const measure of HEAT_MEASURES) {
      expect(heatMeasureOf(measure)).toBe(measure);
    }
    expect(heatMeasureOf('weird')).toBe('revenue');
    expect(heatMeasureOf(undefined)).toBe('revenue');
  });
});

describe('HEAT_WEEKDAYS', () => {
  it('are the seven days, Monday first (ISO numbering)', () => {
    expect([...HEAT_WEEKDAYS]).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('TIME_SLOTS_VIEWS', () => {
  it('names the guide of every block, one per block', () => {
    const expected: Record<string, Record<string, string>> = {
      hours: {
        hours: 'timeSlots.hours',
      },
      slots: {
        slots: 'timeSlots.slots',
      },
      heatmap: {
        heat: 'timeSlots.heatmap',
      },
    };
    for (const [tab, view] of Object.entries(TIME_SLOTS_VIEWS)) {
      expect(
        Object.fromEntries(view.sections.map((section) => [section.id, section.guide])),
      ).toEqual(expected[tab]);
    }
  });

  it('has a view per tab, each one a request of queries of at most 2 dimensions', () => {
    expect(Object.keys(TIME_SLOTS_VIEWS)).toEqual([...TIME_SLOTS_TABS]);
    for (const view of Object.values(TIME_SLOTS_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      expect(view.queries.every((query) => (query.dimensions?.length ?? 0) <= 2)).toBe(true);
    }
  });

  it('asks the heat map as weekday by hour with every measure it can draw, in one request', () => {
    expect(TIME_SLOTS_VIEWS.heatmap.queries).toHaveLength(1);
    expect(TIME_SLOTS_VIEWS.heatmap.queries[0].dimensions).toEqual(['weekday', 'hour']);
    expect(TIME_SLOTS_VIEWS.heatmap.queries[0].measures).toEqual([...HEAT_MEASURES]);
  });

  it('carries the table of the heat map in the file, which the page draws', () => {
    const [section] = reportOf(TIME_SLOTS_VIEWS.heatmap, texts).sections;
    expect(section.columns.map((column) => column.key)).toEqual([
      'weekday',
      'hour',
      ...HEAT_MEASURES,
    ]);
    expect(section.chart).toBeUndefined();
  });

  it('asks the hours as the view placeHours with its tables, so the stores come in the same request', () => {
    expect(TIME_SLOTS_VIEWS.hours.server).toEqual({ view: 'placeHours', tables: true });
    expect(TIME_SLOTS_VIEWS.hours.comparison).toBeUndefined();
    const ids = TIME_SLOTS_VIEWS.hours.queries.map((query) => query.id);
    expect(ids).toEqual(['hours', 'byPlace', 'placeHours']);
    expect(TIME_SLOTS_VIEWS.hours.queries[2].dimensions).toEqual(['place', 'hour']);
  });

  it('asks the heat map as the view weekdayHourHeat and never compares it; the time slots stay a plain query', () => {
    expect(TIME_SLOTS_VIEWS.heatmap.server).toEqual({ view: 'weekdayHourHeat' });
    expect(TIME_SLOTS_VIEWS.heatmap.comparison).toBe('never');
    expect(TIME_SLOTS_VIEWS.slots.server).toBeUndefined();
  });
});
