import { statsResult } from '../../../../testing/stats';
import { MAX_PLACES, placesByHourOf } from './place-hours';

const place = (id: string, revenue: number) => ({ place: id, placeLabel: id, revenue });
const hour = (id: string, at: number, revenue: number, salesCount = 1) => ({
  place: id,
  hour: at,
  revenue,
  salesCount,
});

describe('placesByHourOf', () => {
  it('has nothing to compare with fewer than two stores', () => {
    expect(placesByHourOf(undefined, undefined)).toBeNull();
    expect(placesByHourOf(statsResult([place('a', 5)]), statsResult([hour('a', 9, 5)]))).toBeNull();
    expect(
      placesByHourOf(
        statsResult([
          place('a', 5),
          { place: '__others__', revenue: 9 },
          { place: null, revenue: 1 },
        ]),
        statsResult([hour('a', 9, 5)]),
      ),
    ).toBeNull();
  });

  it('has nothing to draw without rows by hour', () => {
    const byPlace = statsResult([place('a', 5), place('b', 4)]);
    expect(placesByHourOf(byPlace, undefined)).toBeNull();
    expect(
      placesByHourOf(byPlace, statsResult([{ place: 'a', hour: null, revenue: 1 }])),
    ).toBeNull();
  });

  it('draws the stores by what they sold on the same hours and the same scale', () => {
    const model = placesByHourOf(
      statsResult([place('a', 5), place('b', 50)]),
      statsResult([
        hour('a', 10, 3),
        hour('a', 12, 2),
        hour('b', 11, 40, 4),
        hour('b', 12, 10),
        { place: 'zzz', hour: 3, revenue: 999 },
        { place: 'b', hour: 14, revenue: 7 },
        { place: null, hour: 5, revenue: 1 },
        { place: 'b', hour: 15 },
      ]),
    )!;
    expect(model.places.map((one) => one.key)).toEqual(['b', 'a']);
    expect(model.hours).toEqual([10, 11, 12, 13, 14, 15]);
    expect(model.max).toBe(40);
    expect(model.more).toBe(0);
    expect(model.truncated).toBe(false);
    expect(model.places[1].hours.map((one) => one.revenue)).toEqual([3, 0, 2, 0, 0, 0]);
    expect(model.places[0].hours[1]).toEqual({ hour: 11, revenue: 40, salesCount: 4 });
    expect(model.places[0].hours[5]).toEqual({ hour: 15, revenue: 0, salesCount: 0 });
  });

  it('keeps the 12 stores that sold the most and counts the others', () => {
    const ids = Array.from({ length: 15 }, (_, index) => `p${index}`);
    const model = placesByHourOf(
      statsResult(
        ids.map((id, index) => place(id, index + 1)),
        {},
        false,
      ),
      statsResult([hour('p14', 9, 14), hour('p0', 9, 1)], {}, true),
    )!;
    expect(model.places).toHaveLength(MAX_PLACES);
    expect(model.places[0].key).toBe('p14');
    expect(model.places.some((one) => one.key === 'p0')).toBe(false);
    expect(model.more).toBe(3);
    expect(model.truncated).toBe(true);
  });

  it('has a scale of 0 when nothing sold', () => {
    const model = placesByHourOf(
      statsResult([place('a', 0), { place: 'b' }]),
      statsResult([hour('a', 9, 0)]),
    )!;
    expect(model.max).toBe(0);
  });
});
