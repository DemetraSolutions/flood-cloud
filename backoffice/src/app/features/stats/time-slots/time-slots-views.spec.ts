import { reportOf } from '../stats-spec';
import { TIME_SLOTS_TABS, TIME_SLOTS_VIEWS, timeSlotsTabOf } from './time-slots-views';

const texts = { t: (key: string) => key, code: (_: string, value: string) => value };

describe('timeSlotsTabOf', () => {
  it('reads a tab of the URL and defaults to the hours', () => {
    expect(timeSlotsTabOf('heatmap')).toBe('heatmap');
    expect(timeSlotsTabOf('weird')).toBe('hours');
    expect(timeSlotsTabOf(undefined)).toBe('hours');
  });
});

describe('TIME_SLOTS_VIEWS', () => {
  it('has a view per tab, each one a request of queries of at most 2 dimensions', () => {
    expect(Object.keys(TIME_SLOTS_VIEWS)).toEqual([...TIME_SLOTS_TABS]);
    for (const view of Object.values(TIME_SLOTS_VIEWS)) {
      expect(view.queries.length).toBeLessThanOrEqual(10);
      expect(view.queries.every((query) => (query.dimensions?.length ?? 0) <= 2)).toBe(true);
    }
  });

  it('asks the heat map as weekday by hour, and draws the first measure of it in the file', () => {
    const [section] = reportOf(TIME_SLOTS_VIEWS.heatmap, texts).sections;
    expect(TIME_SLOTS_VIEWS.heatmap.queries[0].dimensions).toEqual(['weekday', 'hour']);
    expect(section.chart).toEqual({ kind: 'heatmap', measures: ['revenue'] });
  });
});
