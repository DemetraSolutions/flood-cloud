import { cmp } from '../../../../testing/compare';
import { CompareResult, CompareRow } from './compare-views';
import { contributionWaterfall, ticketWaterfall } from './waterfall';

const ticketNames = { a: 'A', volume: 'Scontrini', ticket: 'Scontrino medio', b: 'B' };
const names = { a: 'A', b: 'B', others: 'Altri' };

const totals = (ra: number, rb: number, na: number, nb: number): CompareResult['totals'] => ({
  revenue: cmp(ra, rb),
  salesCount: cmp(na, nb),
});

describe('ticketWaterfall', () => {
  it('splits the difference in the effect of the sales and the one of the average ticket', () => {
    // tA = 100, tB = 75: volume = 10 * 87.5 = 875, ticket = -25 * 15 = -375
    const data = ticketWaterfall(totals(1000, 1500, 10, 20), ticketNames)!;
    expect(data.categories).toEqual(['A', 'Scontrini', 'Scontrino medio', 'B']);
    expect(data.values).toEqual([1000, 875, -375, 1500]);
  });

  it('rounds the volume effect half away from zero, also when it is negative', () => {
    // volume = -(100 + 2 * 1) / 4 cents = -25.5 -> -26; ticket = -99 + 26 = -73
    const data = ticketWaterfall(totals(1, 0.01, 2, 1), ticketNames)!;
    expect(data.values).toEqual([1, -0.26, -0.73, 0.01]);
  });

  it('rounds a positive half up', () => {
    // volume = (1 * (100 * 2 + 1 * 1)) / (2 * 1 * 2) = 201 / 4 ... use ra=100c, rb=2c: (1*(100*2+2*1))/4 = 50.5 -> 51
    const data = ticketWaterfall(totals(1, 0.02, 1, 2), ticketNames)!;
    expect(data.values).toEqual([1, 0.51, -1.49, 0.02]);
  });

  it('adds up to the end exactly to the cent', () => {
    const data = ticketWaterfall(totals(1234.56, 987.65, 37, 41), ticketNames)!;
    const [start, volume, ticket, end] = data.values.map((value) => Math.round(value * 100));
    expect(start! + volume! + ticket!).toBe(end);
  });

  it('gives the whole difference to the sales when A has none', () => {
    const data = ticketWaterfall(totals(0, 500, 0, 5), ticketNames)!;
    expect(data.values).toEqual([0, 500, 0, 500]);
  });

  it('gives the whole difference to the sales when B has none', () => {
    const data = ticketWaterfall(totals(300, 0, 3, 0), ticketNames)!;
    expect(data.values).toEqual([300, -300, 0, 0]);
  });

  it('has the same effects when only the ticket changes', () => {
    const data = ticketWaterfall(totals(100, 200, 10, 10), ticketNames)!;
    expect(data.values).toEqual([100, 0, 100, 200]);
  });

  it('has nothing to show without sales and revenue, or without the totals', () => {
    expect(ticketWaterfall(totals(0, 0, 0, 0), ticketNames)).toBeNull();
    expect(ticketWaterfall(undefined, ticketNames)).toBeNull();
    expect(ticketWaterfall({ revenue: cmp(1, 2) }, ticketNames)).toBeNull();
    expect(ticketWaterfall({ salesCount: cmp(1, 2) }, ticketNames)).toBeNull();
  });

  it('shows revenue without sales (a refund-only side)', () => {
    expect(ticketWaterfall(totals(0, 50, 0, 0), ticketNames)!.values).toEqual([0, 50, 0, 50]);
  });
});

const row = (key: string, a: number, b: number, extra: Partial<CompareRow> = {}): CompareRow => ({
  place: key,
  values: { revenue: cmp(a, b) },
  presence: 'both',
  others: false,
  ...extra,
});
const result = (rows: CompareRow[], total: { a: number; b: number }): CompareResult => ({
  rows,
  totals: { revenue: cmp(total.a, total.b) },
  truncated: { a: false, b: false },
});
const label = (r: CompareRow) => String(r['place']);

describe('contributionWaterfall', () => {
  it('orders the rows by the size of the difference and adds up to the end', () => {
    const data = contributionWaterfall(
      result([row('x', 10, 15), row('y', 10, 2), row('z', 10, 11)], { a: 30, b: 28 }),
      'revenue',
      label,
      names,
    )!;
    expect(data.categories).toEqual(['A', 'y', 'x', 'z', 'B']);
    expect(data.values).toEqual([30, -8, 5, 1, 28]);
  });

  it('keeps the order of the server on ties and skips the rows that did not change', () => {
    const data = contributionWaterfall(
      result([row('x', 10, 12), row('same', 5, 5), row('y', 10, 8), row('z', 3, 5)], {
        a: 28,
        b: 30,
      }),
      'revenue',
      label,
      names,
    )!;
    expect(data.categories).toEqual(['A', 'x', 'y', 'z', 'B']);
  });

  it('folds the others row, the rows after the tenth and what is cut in a step "Altri"', () => {
    const rows = Array.from({ length: 12 }, (_, index) => row(`r${index}`, 0, 12 - index));
    const others = row('o', 5, 9, { others: true });
    const data = contributionWaterfall(
      result([...rows, others], { a: 105, b: 200 }),
      'revenue',
      label,
      names,
    )!;
    // top ten diffs: 12..3 = 75; total diff = 95 -> Altri = 20 (the two rows after the tenth, the others row and what the server cut)
    expect(data.categories).toHaveLength(13);
    expect(data.categories.at(-2)).toBe('Altri');
    expect(data.values.at(-2)).toBe(20);
    expect(data.values.slice(1, -2)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(data.values[0]! + data.values.slice(1, -1).reduce((s, v) => s + v, 0)).toBe(200);
  });

  it('leaves out Altri when the rows explain the whole difference', () => {
    const data = contributionWaterfall(
      result([row('x', 1, 4)], { a: 1, b: 4 }),
      'revenue',
      label,
      names,
    )!;
    expect(data.categories).toEqual(['A', 'x', 'B']);
  });

  it('works when the running total crosses zero, with exact cents', () => {
    const data = contributionWaterfall(
      result([row('x', 0.3, -0.1), row('y', 0, 0.1)], { a: 0.3, b: 0 }),
      'revenue',
      label,
      names,
    )!;
    expect(data.values).toEqual([0.3, -0.4, 0.1, 0]);
    expect(Math.round(data.values.slice(0, -1).reduce((s, v) => s + v * 100, 0))).toBe(0);
  });

  it('has nothing to show without a result, the measure, or any money', () => {
    expect(contributionWaterfall(undefined, 'revenue', label, names)).toBeNull();
    expect(
      contributionWaterfall(result([], { a: 0, b: 0 }), 'lineRevenue', label, names),
    ).toBeNull();
    expect(contributionWaterfall(result([], { a: 0, b: 0 }), 'revenue', label, names)).toBeNull();
  });

  it('shows the totals when nothing changed row by row but A and B differ', () => {
    const data = contributionWaterfall(result([], { a: 0, b: 5 }), 'revenue', label, names)!;
    expect(data.categories).toEqual(['A', 'Altri', 'B']);
    expect(data.values).toEqual([0, 5, 5]);
  });
});
