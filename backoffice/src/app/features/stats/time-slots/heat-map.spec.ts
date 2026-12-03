import { statsResult } from '../../../../testing/stats';
import { heatMeasureOf, heatOf, hourSpan } from './heat-map';
import { HEAT_MEASURES } from './time-slots-views';

describe('heatMeasureOf', () => {
  it('reads a measure of the URL and defaults to the sold', () => {
    for (const measure of HEAT_MEASURES) {
      expect(heatMeasureOf(measure)).toBe(measure);
    }
    expect(heatMeasureOf('weird')).toBe('revenue');
    expect(heatMeasureOf(undefined)).toBe('revenue');
  });
});

describe('hourSpan', () => {
  it('starts after the longest stretch without data and ends at the last hour with data', () => {
    expect(hourSpan([9, 10, 12])).toEqual([9, 10, 11, 12]);
    expect(hourSpan([23, 1, 18, 0, 18])).toEqual([18, 19, 20, 21, 22, 23, 0, 1]);
  });

  it('is the one hour alone, every hour when all have data, and none without data', () => {
    expect(hourSpan([7])).toEqual([7]);
    expect(hourSpan(Array.from({ length: 24 }, (_, hour) => hour))).toHaveLength(24);
    expect(hourSpan(Array.from({ length: 24 }, (_, hour) => hour))[0]).toBe(0);
    expect(hourSpan([])).toEqual([]);
  });
});

describe('heatOf', () => {
  const result = statsResult([
    {
      weekday: 1,
      hour: 10,
      revenue: 100,
      salesCount: 4,
      averageTicket: 25,
      covers: 8,
      averagePerCover: 12.5,
    },
    {
      weekday: 2,
      hour: 12,
      revenue: 0,
      salesCount: 0,
      averageTicket: 0,
      covers: 0,
      averagePerCover: 0,
    },
    {
      weekday: 3,
      hour: 11,
      revenue: 30,
      salesCount: 2,
      averageTicket: null,
      covers: 0,
      averagePerCover: 0,
    },
    { weekday: 4, hour: '__others__', revenue: 1 },
    { weekday: 4, hour: null, revenue: 1 },
  ]);

  it('has the hours with data and a value per cell', () => {
    const heat = heatOf(result, 'revenue');
    expect(heat.hours).toEqual([10, 11, 12]);
    expect(heat.cell(1, 10)).toBe(100);
    expect(heat.cell(2, 12)).toBe(0);
  });

  it('leaves a cell without a row empty', () => {
    expect(heatOf(result, 'revenue').cell(5, 10)).toBeNull();
    expect(heatOf(result, 'covers').cell(7, 7)).toBeNull();
  });

  it('leaves the ratios over no sales or no covers empty, not 0', () => {
    expect(heatOf(result, 'averageTicket').cell(1, 10)).toBe(25);
    expect(heatOf(result, 'averageTicket').cell(2, 12)).toBeNull();
    expect(heatOf(result, 'averageTicket').cell(3, 11)).toBeNull();
    expect(heatOf(result, 'averagePerCover').cell(1, 10)).toBe(12.5);
    expect(heatOf(result, 'averagePerCover').cell(3, 11)).toBeNull();
  });

  it('treats a missing denominator as none', () => {
    const bare = statsResult([{ weekday: 1, hour: 9, averageTicket: 5 }]);
    expect(heatOf(bare, 'averageTicket').cell(1, 9)).toBeNull();
  });
});
