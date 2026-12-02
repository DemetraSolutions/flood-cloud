import { statsResult } from '../../../../testing/stats';
import { customerFiguresOf } from './customer-figures';

const ROWS = [
  { customer: null, salesCount: 90, revenue: 800 },
  { customer: 'c1', salesCount: 6, revenue: 120 },
  { customer: 'unregistered', salesCount: 4, revenue: 80 },
];
const DISTINCT = statsResult([], { customersCount: 1 });

describe('customerFiguresOf', () => {
  it('takes the row of the sales with no customer out of the totals', () => {
    expect(
      customerFiguresOf(statsResult(ROWS, { salesCount: 100, revenue: 1000 }), DISTINCT),
    ).toEqual({ distinct: 1, revenue: 200, averageTicket: 20 });
  });

  it('counts every sale as one with a customer when no row is without one', () => {
    expect(
      customerFiguresOf(statsResult(ROWS.slice(1), { salesCount: 10, revenue: 200 }), DISTINCT),
    ).toEqual({ distinct: 1, revenue: 200, averageTicket: 20 });
  });

  it('has no average ticket without sales with a customer', () => {
    expect(
      customerFiguresOf(statsResult(ROWS.slice(0, 1), { salesCount: 90, revenue: 800 }), DISTINCT),
    ).toEqual({ distinct: 1, revenue: 0, averageTicket: null });
  });

  it('cannot tell the sold with a customer when the rows were cut and the row without one is not among them', () => {
    expect(
      customerFiguresOf(
        statsResult(ROWS.slice(1), { salesCount: 10, revenue: 200 }, true),
        DISTINCT,
      ),
    ).toEqual({ distinct: 1, revenue: null, averageTicket: null });
  });

  it('knows the sold when the rows were cut but the row without a customer is among them', () => {
    expect(
      customerFiguresOf(statsResult(ROWS, { salesCount: 100, revenue: 1000 }, true), DISTINCT)
        .revenue,
    ).toBe(200);
  });

  it('is zero without answers', () => {
    expect(customerFiguresOf(undefined, undefined)).toEqual({
      distinct: 0,
      revenue: 0,
      averageTicket: null,
    });
    expect(
      customerFiguresOf(statsResult([{ customer: null, revenue: 'x' }], {}), statsResult([], {})),
    ).toEqual({ distinct: 0, revenue: 0, averageTicket: null });
  });
});
