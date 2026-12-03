import { StatsResult, StatsRow } from '../stats.types';
import { ATTENTION_MIN_SALES, ATTENTION_SIGNALS, AttentionAnswers, attentionOf } from './attention';

const P1 = 'p1';
const P2 = 'p2';

function result(rows: StatsRow[], truncated = false): StatsResult {
  return { rows, totals: {}, truncated };
}

/** A sale row of an operator in a store. */
const sale = (operator: string | null, place: string, figures: Record<string, number | null>) =>
  ({ operator, operatorLabel: operator, place, placeLabel: place, ...figures }) as StatsRow;

/** A row of a store alone. */
const store = (place: string, figures: Record<string, number | null>) =>
  ({ place, placeLabel: place, ...figures }) as StatsRow;

/** The four answers: the sales by operator and store and by store, and the log by operator and store and by store. */
function answers(parts: {
  sales?: StatsRow[];
  salesByPlace?: StatsRow[];
  log?: StatsRow[];
  logByPlace?: StatsRow[];
}): AttentionAnswers {
  return {
    sales: result(parts.sales ?? []),
    salesByPlace: result(parts.salesByPlace ?? []),
    log: result(parts.log ?? []),
    logByPlace: result(parts.logByPlace ?? []),
  };
}

/** A store of 1000 sold in 100 sales, with 10 refunded (1%) and a ticket of 10. */
const STORE = store(P1, {
  salesCount: 100,
  revenue: 1000,
  averageTicket: 10,
  refundAmount: 10,
  canceledAmount: 10,
  discount: 100,
});

const cellOf = (row: ReturnType<typeof attentionOf>['rows'][number], id: string) =>
  row.signals.find((signal) => signal.id === id)!;

describe('attentionOf, the ratios and their flags', () => {
  it('has the six signals of the page, each on the answers it comes from', () => {
    expect(ATTENTION_SIGNALS.map((signal) => [signal.id, signal.from, signal.base])).toEqual([
      ['refunds', 'sales', 'revenue'],
      ['canceled', 'sales', 'revenue'],
      ['productsSent', 'log', 'revenue'],
      ['tablesSent', 'log', 'revenue'],
      ['tablesPrebilling', 'log', 'revenue'],
      ['discount', 'sales', 'gross'],
    ]);
  });

  it('flags a ratio over twice the one of the store, with the two ratios', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10, refundAmount: 15 }),
        ],
        salesByPlace: [STORE],
      }),
    );
    const [row] = model.rows;
    expect(cellOf(row, 'refunds')).toEqual({
      id: 'refunds',
      amount: 15,
      ratio: 0.03,
      placeRatio: 0.01,
      flagged: true,
    });
    expect(row.flags).toBe(1);
    expect(model.flagged).toBe(1);
  });

  it('does not flag a ratio of exactly twice the one of the store, but flags one cent more', () => {
    const at = (refund: number) =>
      attentionOf(
        answers({
          sales: [
            sale('u1', P1, {
              salesCount: 50,
              revenue: 500,
              averageTicket: 10,
              refundAmount: refund,
            }),
          ],
          salesByPlace: [STORE],
        }),
      ).rows[0];
    expect(cellOf(at(10), 'refunds').flagged).toBe(false);
    expect(cellOf(at(10.01), 'refunds').flagged).toBe(true);
  });

  it('compares exactly even where decimals are not (1.1 over 100 against 2.2 over 100)', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 50, revenue: 100, averageTicket: 2, refundAmount: 2.2 }),
        ],
        salesByPlace: [
          store(P1, { salesCount: 100, revenue: 100, averageTicket: 1, refundAmount: 1.1 }),
        ],
      }),
    );
    expect(cellOf(model.rows[0], 'refunds').flagged).toBe(false);
  });

  it('flags only with at least 20 sales in the store: 19 is listed, never flagged; 20 is flagged', () => {
    const at = (salesCount: number) =>
      attentionOf(
        answers({
          sales: [
            sale('u1', P1, { salesCount, revenue: 500, averageTicket: 10, refundAmount: 50 }),
          ],
          salesByPlace: [STORE],
        }),
      );
    expect(ATTENTION_MIN_SALES).toBe(20);
    const few = at(19);
    expect(few.rows[0].lowSales).toBe(true);
    expect(few.rows[0].flags).toBe(0);
    expect(few.analysed).toBe(0);
    expect(few.flagged).toBe(0);
    const enough = at(20);
    expect(enough.rows[0].lowSales).toBe(false);
    expect(enough.rows[0].flags).toBe(1);
    expect(enough.analysed).toBe(1);
  });

  it('flags any amount when the ratio of the store is 0, and shows the 0', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10, canceledAmount: 0.01 }),
        ],
        salesByPlace: [
          store(P1, { salesCount: 100, revenue: 1000, averageTicket: 10, canceledAmount: 0 }),
        ],
      }),
    );
    expect(cellOf(model.rows[0], 'canceled')).toMatchObject({
      ratio: 0.01 / 300,
      placeRatio: 0,
      flagged: true,
    });
  });

  it('flags nothing when both ratios are 0, or the operator has none, or the amount is 0', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10, refundAmount: 0 }),
        ],
        salesByPlace: [
          store(P1, { salesCount: 100, revenue: 1000, averageTicket: 10, refundAmount: 0 }),
        ],
      }),
    );
    expect(cellOf(model.rows[0], 'refunds')).toMatchObject({
      ratio: 0,
      placeRatio: 0,
      flagged: false,
    });
  });

  it('has no ratio and no flag without a base: no sold for the operator, no sold or no row for the store', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 25, revenue: 0, averageTicket: 0, refundAmount: 5 }),
          sale('u2', P2, { salesCount: 25, revenue: 100, averageTicket: 4, refundAmount: 5 }),
          sale('u3', 'p3', { salesCount: 25, revenue: 100, averageTicket: 4, refundAmount: 5 }),
        ],
        salesByPlace: [
          STORE,
          store('p3', { salesCount: 25, revenue: 0, averageTicket: 0, refundAmount: 5 }),
        ],
      }),
    );
    const byKey = (key: string) => model.rows.find((row) => row.key === key)!;
    expect(cellOf(byKey('p1|u1'), 'refunds')).toMatchObject({
      amount: 5,
      ratio: null,
      flagged: false,
    });
    expect(cellOf(byKey('p2|u2'), 'refunds')).toMatchObject({
      ratio: 0.05,
      placeRatio: null,
      flagged: false,
    });
    expect(cellOf(byKey('p3|u3'), 'refunds')).toMatchObject({ placeRatio: null, flagged: false });
  });

  it('takes the discount over the gross sold (sold plus discounts), the others over the sold', () => {
    const model = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 50, revenue: 90, averageTicket: 2, discount: 10 })],
        salesByPlace: [STORE],
      }),
    );
    // 10 over 100 against 100 over 1100.
    expect(cellOf(model.rows[0], 'discount')).toMatchObject({
      ratio: 0.1,
      placeRatio: 100 / 1100,
      flagged: false,
    });
  });

  it('reads the deletions of the log, with the sold of the sales as their base', () => {
    const model = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })],
        salesByPlace: [STORE],
        log: [
          sale('u1', P1, {
            logDeletedProductsSentAmount: 30,
            logDeletedTablesSentAmount: 10,
            logDeletedTablesPrebillingAmount: 0,
          }),
        ],
        logByPlace: [
          store(P1, {
            logDeletedProductsSentAmount: 100,
            logDeletedTablesSentAmount: 100,
            logDeletedTablesPrebillingAmount: 10,
          }),
        ],
      }),
    );
    const [row] = model.rows;
    expect(cellOf(row, 'productsSent')).toMatchObject({
      ratio: 0.06,
      placeRatio: 0.1,
      flagged: false,
    });
    expect(cellOf(row, 'tablesSent')).toMatchObject({
      ratio: 0.02,
      placeRatio: 0.1,
      flagged: false,
    });
    expect(cellOf(row, 'tablesPrebilling')).toMatchObject({
      ratio: 0,
      placeRatio: 0.01,
      flagged: false,
    });
    const flagged = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })],
        salesByPlace: [STORE],
        log: [sale('u1', P1, { logDeletedTablesPrebillingAmount: 50 })],
        logByPlace: [store(P1, { logDeletedTablesPrebillingAmount: 10 })],
      }),
    );
    expect(cellOf(flagged.rows[0], 'tablesPrebilling').flagged).toBe(true);
  });

  it('takes a missing log of the store as 0', () => {
    const model = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })],
        salesByPlace: [STORE],
        log: [sale('u1', P1, { logDeletedProductsSentAmount: 5 })],
      }),
    );
    expect(cellOf(model.rows[0], 'productsSent')).toMatchObject({ placeRatio: 0, flagged: true });
  });
});

describe('attentionOf, the average ticket', () => {
  const at = (ticket: number | null, placeTicket: number | null, salesCount = 30) => {
    const figures: Record<string, number | null> =
      ticket === null
        ? { salesCount, revenue: 300 }
        : { salesCount, revenue: 300, averageTicket: ticket };
    const placeFigures: Record<string, number | null> =
      placeTicket === null
        ? { salesCount: 100, revenue: 1000 }
        : { salesCount: 100, revenue: 1000, averageTicket: placeTicket };
    return attentionOf(
      answers({ sales: [sale('u1', P1, figures)], salesByPlace: [store(P1, placeFigures)] }),
    ).rows[0].ticket;
  };

  it('is flagged under half or over twice the one of the store, not at exactly half or twice', () => {
    expect(at(5, 10)).toEqual({ value: 5, place: 10, flagged: false });
    expect(at(4.99, 10).flagged).toBe(true);
    expect(at(20, 10).flagged).toBe(false);
    expect(at(20.01, 10).flagged).toBe(true);
    expect(at(0, 10).flagged).toBe(true);
    expect(at(10, 10).flagged).toBe(false);
  });

  it('is never flagged without a ticket on either side, with a store ticket of 0, or with too few sales', () => {
    expect(at(null, 10)).toEqual({ value: null, place: 10, flagged: false });
    expect(at(5, null)).toEqual({ value: 5, place: null, flagged: false });
    expect(at(5, 0).flagged).toBe(false);
    expect(at(1, 10, 19).flagged).toBe(false);
  });

  it('counts as a flag of the row', () => {
    const model = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 1 })],
        salesByPlace: [STORE],
      }),
    );
    expect(model.rows[0].flags).toBe(1);
  });
});

describe('attentionOf, the rows', () => {
  it('lists the operators with few sales as such, never flagged', () => {
    const model = attentionOf(
      answers({
        sales: [sale('u1', P1, { salesCount: 3, revenue: 30, averageTicket: 1, refundAmount: 30 })],
        salesByPlace: [STORE],
      }),
    );
    expect(model.rows).toHaveLength(1);
    expect(model.rows[0]).toMatchObject({
      lowSales: true,
      noSales: false,
      flags: 0,
      salesCount: 3,
      revenue: 30,
    });
    expect(model.analysed).toBe(0);
  });

  it('lists an operator that only the log names without a ratio, never flagged, and counts it', () => {
    const model = attentionOf(
      answers({
        salesByPlace: [STORE],
        log: [sale('u9', P1, { logDeletedProductsSentAmount: 40 })],
        logByPlace: [store(P1, { logDeletedProductsSentAmount: 40 })],
      }),
    );
    const [row] = model.rows;
    expect(row).toMatchObject({
      noSales: true,
      lowSales: true,
      revenue: 0,
      salesCount: 0,
      flags: 0,
    });
    expect(cellOf(row, 'productsSent')).toMatchObject({ amount: 40, ratio: null, flagged: false });
    expect(row.ticket).toEqual({ value: null, place: 10, flagged: false });
    expect(model.noSales).toBe(1);
  });

  it('sorts by the number of flags, then by the sold, the largest first', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('a', P1, { salesCount: 30, revenue: 100, averageTicket: 10 }),
          sale('b', P1, { salesCount: 30, revenue: 400, averageTicket: 10 }),
          sale('c', P1, {
            salesCount: 30,
            revenue: 200,
            averageTicket: 10,
            refundAmount: 20,
            canceledAmount: 20,
          }),
          sale('d', P1, { salesCount: 30, revenue: 50, averageTicket: 10, refundAmount: 5 }),
        ],
        salesByPlace: [STORE],
      }),
    );
    expect(model.rows.map((row) => [row.key, row.flags])).toEqual([
      ['p1|c', 2],
      ['p1|d', 1],
      ['p1|b', 0],
      ['p1|a', 0],
    ]);
  });

  it('counts each operator once, however many stores it is in', () => {
    const model = attentionOf(
      answers({
        sales: [
          sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10, refundAmount: 30 }),
          sale('u1', P2, { salesCount: 30, revenue: 300, averageTicket: 10, refundAmount: 30 }),
          sale('u2', P1, { salesCount: 30, revenue: 300, averageTicket: 10 }),
        ],
        salesByPlace: [
          STORE,
          store(P2, { salesCount: 100, revenue: 1000, averageTicket: 10, refundAmount: 10 }),
        ],
      }),
    );
    expect(model.rows).toHaveLength(3);
    expect(model.analysed).toBe(2);
    expect(model.flagged).toBe(1);
  });

  it('sums the operators hidden from the statistics in one row per store, with the average ticket of their sum', () => {
    const model = attentionOf(
      answers({
        sales: [
          {
            ...sale('h1', P1, { salesCount: 10, revenue: 100, averageTicket: 10 }),
            operatorHidden: true,
          },
          {
            ...sale('h2', P1, { salesCount: 20, revenue: 400, averageTicket: 20, refundAmount: 4 }),
            operatorHidden: true,
          },
          {
            ...sale('h1', P2, { salesCount: 5, revenue: 50, averageTicket: 10 }),
            operatorHidden: true,
          },
          {
            ...sale('h1', 'p3', { salesCount: 0, revenue: 0, averageTicket: null }),
            operatorHidden: true,
          },
          {
            ...sale('h2', 'p3', { salesCount: 0, revenue: 0, averageTicket: null }),
            operatorHidden: true,
          },
        ],
        salesByPlace: [STORE],
      }),
    );
    const merged = model.rows.find((row) => row.key === 'p1|__hidden__')!;
    expect(merged).toMatchObject({ salesCount: 30, revenue: 500 });
    expect(merged.operatorRow).toEqual({ operator: '__hidden__', place: P1, placeLabel: P1 });
    expect(merged.ticket.value).toBe(500 / 30);
    expect(cellOf(merged, 'refunds').amount).toBe(4);
    // One hidden operator in a store keeps the average ticket of the server.
    expect(model.rows.find((row) => row.key === 'p2|__hidden__')!.ticket.value).toBe(10);
    // Hidden operators without sales have no ticket, and no label of the store is lost.
    expect(model.rows.find((row) => row.key === 'p3|__hidden__')!.ticket.value).toBeNull();
    expect(model.rows.find((row) => row.key === 'p3|__hidden__')!.operatorRow['placeLabel']).toBe(
      'p3',
    );
  });

  it('names a hidden operator with no label of its store, and the sales with no operator', () => {
    const model = attentionOf(
      answers({
        sales: [
          { operator: 'h', operatorHidden: true, place: P1, salesCount: 1, revenue: 1 },
          { operator: null, place: P1, salesCount: 1, revenue: 1 },
        ],
      }),
    );
    expect(model.rows.map((row) => row.key).sort()).toEqual(['p1|', 'p1|__hidden__']);
    expect(
      model.rows.find((row) => row.key === 'p1|__hidden__')!.operatorRow['placeLabel'],
    ).toBeNull();
    expect(model.rows.find((row) => row.key === 'p1|')!.operatorRow['operator']).toBeNull();
  });

  it('leaves the "others" rows out and says when an answer was cut', () => {
    const cut = (flag: keyof AttentionAnswers) => {
      const base = answers({
        sales: [
          sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10 }),
          sale('__others__', P1, { salesCount: 90, revenue: 900 }),
          { operator: 'u2', place: '__others__', salesCount: 90, revenue: 900 },
        ],
        salesByPlace: [STORE, store('__others__', { salesCount: 5, revenue: 5 })],
      });
      return attentionOf({ ...base, [flag]: { ...base[flag]!, truncated: true } });
    };
    const model = cut('sales');
    expect(model.rows.map((row) => row.key)).toEqual(['p1|u1']);
    expect(model.truncated).toBe(true);
    for (const flag of ['salesByPlace', 'log', 'logByPlace'] as const) {
      expect(cut(flag).truncated).toBe(true);
    }
    expect(attentionOf(answers({})).truncated).toBe(false);
  });

  it('is empty without answers', () => {
    expect(attentionOf({ sales: null, salesByPlace: null, log: null, logByPlace: null })).toEqual({
      rows: [],
      analysed: 0,
      flagged: 0,
      noSales: 0,
      truncated: false,
    });
  });
});
