import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { QueryResult } from '../../src/semantic/execute.ts';
import { ATTENTION_FACTOR, ATTENTION_MIN_SALES, HIDDEN_OPERATORS } from '../../src/views/constants.ts';
import { ATTENTION_LIMIT, ATTENTION_LOG, ATTENTION_SALES, ATTENTION_SIGNALS, ATTENTION_VIEW, attentionOf } from '../../src/views/attention.ts';
import type { AttentionResult, AttentionRow } from '../../src/views/attention.ts';

type Row = Record<string, unknown>;
const P1 = 'p1';
const P2 = 'p2';
const PERIOD = { period: { from: '2026-05-01', to: '2026-05-31' } };

const result = (rows: Row[], truncated = false): QueryResult => ({ rows, totals: {}, truncated });

/** A row of an operator in a store. */
const sale = (operator: string | null, place: string, figures: Record<string, number | null>): Row => ({ operator, operatorLabel: operator === null ? undefined : `L-${operator}`, place, placeLabel: `L-${place}`, ...figures });
/** A row of a store alone. */
const store = (place: string, figures: Record<string, number | null>): Row => ({ place, placeLabel: `L-${place}`, ...figures });

/** The four answers of the view. */
function answers(parts: { sales?: Row[]; salesByPlace?: Row[]; log?: Row[]; logByPlace?: Row[] }): AttentionResult {
  return attentionOf({ sales: result(parts.sales ?? []), salesByPlace: result(parts.salesByPlace ?? []), log: result(parts.log ?? []), logByPlace: result(parts.logByPlace ?? []) });
}

/** A store of 1000 sold in 100 sales, with 10 refunded (1%) and a ticket of 10. */
const STORE = store(P1, { salesCount: 100, revenue: 1000, averageTicket: 10, refundAmount: 10, canceledAmount: 10, discount: 100 });

const cellOf = (row: AttentionRow, id: string): AttentionRow['signals'][number] => row.signals.find((signal) => signal.id === id) as AttentionRow['signals'][number];
const opOf = (row: AttentionRow): unknown => row.operator['operator'];

test('the constants are the ones of the page and the six signals read the answers they come from', () => {
  assert.equal(ATTENTION_MIN_SALES, 20);
  assert.equal(ATTENTION_FACTOR, 2);
  assert.deepEqual(
    ATTENTION_SIGNALS.map((signal) => [signal.id, signal.from, signal.base]),
    [
      ['refunds', 'sales', 'revenue'],
      ['canceled', 'sales', 'revenue'],
      ['productsSent', 'log', 'revenue'],
      ['tablesSent', 'log', 'revenue'],
      ['tablesPrebilling', 'log', 'revenue'],
      ['discount', 'sales', 'gross'],
    ],
  );
  const out = answers({});
  assert.deepEqual([out.minSales, out.factor, out.signals], [20, 2, ['refunds', 'canceled', 'productsSent', 'tablesSent', 'tablesPrebilling', 'discount']]);
});

test('flags a ratio over twice the one of the store, with the two ratios', () => {
  const out = answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10, refundAmount: 15 })], salesByPlace: [STORE] });
  const [row] = out.rows as [AttentionRow];
  assert.deepEqual(cellOf(row, 'refunds'), { id: 'refunds', amount: 15, ratio: 0.03, placeRatio: 0.01, flagged: true });
  assert.equal(row.flags, 1);
  assert.equal(out.flagged, 1);
  // the operator and the store are named by their id and label only
  assert.deepEqual(row.operator, { operator: 'u1', operatorLabel: 'L-u1' });
  assert.deepEqual(row.place, { place: P1, placeLabel: 'L-p1' });
  assert.deepEqual(Object.keys(row), ['operator', 'place', 'salesCount', 'revenue', 'noSales', 'lowSales', 'signals', 'ticket', 'flags']);
});

test('does not flag a ratio of exactly twice the one of the store, but flags one cent more; exact on decimals', () => {
  const at = (refund: number): AttentionRow => answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10, refundAmount: refund })], salesByPlace: [STORE] }).rows[0] as AttentionRow;
  assert.equal(cellOf(at(10), 'refunds').flagged, false);
  assert.equal(cellOf(at(10.01), 'refunds').flagged, true);
  // 2.2 over 100 against 1.1 over 100: exactly twice
  const decimals = answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 100, averageTicket: 2, refundAmount: 2.2 })], salesByPlace: [store(P1, { salesCount: 100, revenue: 100, averageTicket: 1, refundAmount: 1.1 })] });
  assert.equal(cellOf(decimals.rows[0] as AttentionRow, 'refunds').flagged, false);
});

test('flags only with at least 20 sales in the store: 19 is listed, never flagged; 20 is flagged', () => {
  const at = (salesCount: number): AttentionResult => answers({ sales: [sale('u1', P1, { salesCount, revenue: 500, averageTicket: 10, refundAmount: 50 })], salesByPlace: [STORE] });
  const few = at(19);
  assert.deepEqual([few.rows[0]?.lowSales, few.rows[0]?.flags, few.analysed, few.flagged], [true, 0, 0, 0]);
  const enough = at(20);
  assert.deepEqual([enough.rows[0]?.lowSales, enough.rows[0]?.flags, enough.analysed], [false, 1, 1]);
});

test('flags any amount when the ratio of the store is 0, and nothing when both are 0 or the amount is 0', () => {
  const zero = answers({ sales: [sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10, canceledAmount: 0.01, refundAmount: 0 })], salesByPlace: [store(P1, { salesCount: 100, revenue: 1000, averageTicket: 10, canceledAmount: 0, refundAmount: 0 })] });
  const row = zero.rows[0] as AttentionRow;
  assert.deepEqual(cellOf(row, 'canceled'), { id: 'canceled', amount: 0.01, ratio: 0.01 / 300, placeRatio: 0, flagged: true });
  assert.deepEqual(cellOf(row, 'refunds'), { id: 'refunds', amount: 0, ratio: 0, placeRatio: 0, flagged: false });
});

test('has no ratio and no flag without a base: no sold for the operator, no sold or no row for the store', () => {
  const out = answers({
    sales: [sale('u1', P1, { salesCount: 25, revenue: 0, averageTicket: 0, refundAmount: 5 }), sale('u2', P2, { salesCount: 25, revenue: 100, averageTicket: 4, refundAmount: 5 }), sale('u3', 'p3', { salesCount: 25, revenue: 100, averageTicket: 4, refundAmount: 5 })],
    salesByPlace: [STORE, store('p3', { salesCount: 25, revenue: 0, averageTicket: 0, refundAmount: 5 })],
  });
  const of = (operator: string): AttentionRow => out.rows.find((row) => opOf(row) === operator) as AttentionRow;
  assert.deepEqual([cellOf(of('u1'), 'refunds').amount, cellOf(of('u1'), 'refunds').ratio, cellOf(of('u1'), 'refunds').flagged], [5, null, false]);
  assert.deepEqual([cellOf(of('u2'), 'refunds').ratio, cellOf(of('u2'), 'refunds').placeRatio, cellOf(of('u2'), 'refunds').flagged], [0.05, null, false]);
  assert.deepEqual([cellOf(of('u3'), 'refunds').placeRatio, cellOf(of('u3'), 'refunds').flagged], [null, false]);
});

test('takes the discount over the gross sold, the others over the sold', () => {
  const out = answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 90, averageTicket: 2, discount: 10 })], salesByPlace: [STORE] });
  // 10 over 100 against 100 over 1100
  const cell = cellOf(out.rows[0] as AttentionRow, 'discount');
  assert.deepEqual([cell.ratio, cell.placeRatio, cell.flagged], [0.1, 100 / 1100, false]);
});

test('reads the deletions of the log, with the sold of the sales as their base, and a missing log of the store as 0', () => {
  const out = answers({
    sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })],
    salesByPlace: [STORE],
    log: [sale('u1', P1, { logDeletedProductsSentAmount: 30, logDeletedTablesSentAmount: 10, logDeletedTablesPrebillingAmount: 0 })],
    logByPlace: [store(P1, { logDeletedProductsSentAmount: 100, logDeletedTablesSentAmount: 100, logDeletedTablesPrebillingAmount: 10 })],
  });
  const row = out.rows[0] as AttentionRow;
  assert.deepEqual([cellOf(row, 'productsSent').ratio, cellOf(row, 'productsSent').placeRatio, cellOf(row, 'productsSent').flagged], [0.06, 0.1, false]);
  assert.deepEqual([cellOf(row, 'tablesSent').ratio, cellOf(row, 'tablesSent').flagged], [0.02, false]);
  assert.deepEqual([cellOf(row, 'tablesPrebilling').ratio, cellOf(row, 'tablesPrebilling').placeRatio], [0, 0.01]);
  const flagged = answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })], salesByPlace: [STORE], log: [sale('u1', P1, { logDeletedTablesPrebillingAmount: 50 })], logByPlace: [store(P1, { logDeletedTablesPrebillingAmount: 10 })] });
  assert.equal(cellOf(flagged.rows[0] as AttentionRow, 'tablesPrebilling').flagged, true);
  const missing = answers({ sales: [sale('u1', P1, { salesCount: 50, revenue: 500, averageTicket: 10 })], salesByPlace: [STORE], log: [sale('u1', P1, { logDeletedProductsSentAmount: 5 })] });
  assert.deepEqual([cellOf(missing.rows[0] as AttentionRow, 'productsSent').placeRatio, cellOf(missing.rows[0] as AttentionRow, 'productsSent').flagged], [0, true]);
});

test('the average ticket: flagged under half or over twice the one of the store, never at exactly half or twice, never without a ticket or with too few sales', () => {
  const at = (ticket: number | null, placeTicket: number | null, salesCount = 30): AttentionRow['ticket'] => {
    const figures = ticket === null ? { salesCount, revenue: 300 } : { salesCount, revenue: 300, averageTicket: ticket };
    const placeFigures = placeTicket === null ? { salesCount: 100, revenue: 1000 } : { salesCount: 100, revenue: 1000, averageTicket: placeTicket };
    return (answers({ sales: [sale('u1', P1, figures)], salesByPlace: [store(P1, placeFigures)] }).rows[0] as AttentionRow).ticket;
  };
  assert.deepEqual(at(5, 10), { value: 5, place: 10, flagged: false });
  assert.equal(at(4.99, 10).flagged, true);
  assert.equal(at(20, 10).flagged, false);
  assert.equal(at(20.01, 10).flagged, true);
  assert.equal(at(0, 10).flagged, true);
  assert.equal(at(10, 10).flagged, false);
  assert.deepEqual(at(null, 10), { value: null, place: 10, flagged: false });
  assert.deepEqual(at(5, null), { value: 5, place: null, flagged: false });
  assert.equal(at(5, 0).flagged, false);
  assert.equal(at(1, 10, 19).flagged, false);
  const model = answers({ sales: [sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 1 })], salesByPlace: [STORE] });
  assert.equal(model.rows[0]?.flags, 1);
});

test('lists the operators with few sales as such, an operator only the log names without a ratio, and counts it', () => {
  const few = answers({ sales: [sale('u1', P1, { salesCount: 3, revenue: 30, averageTicket: 1, refundAmount: 30 })], salesByPlace: [STORE] });
  assert.deepEqual([few.rows.length, few.rows[0]?.lowSales, few.rows[0]?.noSales, few.rows[0]?.flags, few.analysed], [1, true, false, 0, 0]);
  const logged = answers({ salesByPlace: [STORE], log: [sale('u9', P1, { logDeletedProductsSentAmount: 40 })], logByPlace: [store(P1, { logDeletedProductsSentAmount: 40 })] });
  const row = logged.rows[0] as AttentionRow;
  assert.deepEqual([row.noSales, row.lowSales, row.revenue, row.salesCount, row.flags], [true, true, 0, 0, 0]);
  assert.deepEqual(cellOf(row, 'productsSent'), { id: 'productsSent', amount: 40, ratio: null, placeRatio: 0.04, flagged: false });
  assert.deepEqual(row.ticket, { value: null, place: 10, flagged: false });
  assert.equal(logged.noSales, 1);
  // placeRatio is 0.04 here: 40 over the 1000 sold of the store
});

test('sorts by the number of flags, then by the sold (a stable sort); counts each operator once however many stores it is in', () => {
  const out = answers({
    sales: [
      sale('a', P1, { salesCount: 30, revenue: 100, averageTicket: 10 }),
      sale('b', P1, { salesCount: 30, revenue: 400, averageTicket: 10 }),
      sale('c', P1, { salesCount: 30, revenue: 200, averageTicket: 10, refundAmount: 20, canceledAmount: 20 }),
      sale('d', P1, { salesCount: 30, revenue: 50, averageTicket: 10, refundAmount: 5 }),
      sale('e', P1, { salesCount: 30, revenue: 400, averageTicket: 10 }),
    ],
    salesByPlace: [STORE],
  });
  assert.deepEqual(out.rows.map((row) => [opOf(row), row.flags]), [['c', 2], ['d', 1], ['b', 0], ['e', 0], ['a', 0]]);
  const many = answers({
    sales: [sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10, refundAmount: 30 }), sale('u1', P2, { salesCount: 30, revenue: 300, averageTicket: 10, refundAmount: 30 }), sale('u2', P1, { salesCount: 30, revenue: 300, averageTicket: 10 })],
    salesByPlace: [STORE, store(P2, { salesCount: 100, revenue: 1000, averageTicket: 10, refundAmount: 10 })],
  });
  assert.deepEqual([many.rows.length, many.analysed, many.flagged], [3, 2, 1]);
});

test('sums the operators hidden from the statistics in one row per store, named only by the hidden value, with the ticket of their sum', () => {
  const hidden = (operator: string, place: string, figures: Record<string, number | null>): Row => ({ ...sale(operator, place, figures), operatorHidden: true });
  const out = answers({
    sales: [
      hidden('h1', P1, { salesCount: 10, revenue: 100, averageTicket: 10 }),
      hidden('h2', P1, { salesCount: 20, revenue: 400, averageTicket: 20, refundAmount: 4 }),
      hidden('h1', P2, { salesCount: 5, revenue: 50, averageTicket: 10 }),
      hidden('h1', 'p3', { salesCount: 0, revenue: 0, averageTicket: null }),
      hidden('h2', 'p3', { salesCount: 0, revenue: 0, averageTicket: null }),
    ],
    salesByPlace: [STORE],
  });
  const at = (place: string): AttentionRow => out.rows.find((row) => row.place['place'] === place) as AttentionRow;
  assert.deepEqual(at(P1).operator, { operator: HIDDEN_OPERATORS });
  assert.deepEqual([at(P1).salesCount, at(P1).revenue, at(P1).ticket.value, cellOf(at(P1), 'refunds').amount], [30, 500, 500 / 30, 4]);
  // one hidden operator in a store keeps the average ticket of the server; none with sales has no ticket
  assert.equal(at(P2).ticket.value, 10);
  assert.equal(at('p3').ticket.value, null);
  assert.deepEqual(at('p3').place, { place: 'p3', placeLabel: 'L-p3' });
  // the id of a hidden operator, its label and the flag are nowhere
  const text = JSON.stringify(out);
  for (const word of ['h1', 'h2', 'L-h1', 'operatorHidden', 'operatorLabel']) {
    assert.ok(!text.includes(word), word);
  }
  // all the hidden operators of the three stores are one operator each, counted once
  assert.equal(out.analysed, 1);
});

test('a hidden operator of the log only, or with a label, never leaves: the flag is read before anything is copied', () => {
  const out = answers({
    sales: [{ operator: 'secret-id', operatorLabel: 'Secret Name', operatorHidden: true, place: P1, placeLabel: 'L-p1', salesCount: 30, revenue: 300 }],
    salesByPlace: [STORE],
    log: [{ operator: 'log-secret', operatorLabel: 'Log Name', operatorHidden: true, place: P2, placeLabel: 'L-p2', logDeletedProductsSentAmount: 5 }],
  });
  assert.deepEqual(out.rows.map((row) => [row.operator, row.place]), [[{ operator: HIDDEN_OPERATORS }, { place: P1, placeLabel: 'L-p1' }], [{ operator: HIDDEN_OPERATORS }, { place: P2, placeLabel: 'L-p2' }]]);
  const text = JSON.stringify(out);
  for (const word of ['secret', 'Secret', 'log-secret', 'Log Name', 'operatorHidden']) {
    assert.ok(!text.includes(word), word);
  }
});

test('an operator literally named like the hidden value, without the flag, is a normal row; the sales without an operator are one row with a null operator', () => {
  const out = answers({
    sales: [
      { operator: HIDDEN_OPERATORS, place: P1, salesCount: 1, revenue: 1 },
      { operator: null, place: P1, salesCount: 1, revenue: 1 },
      { place: P2, salesCount: 1, revenue: 1 },
    ],
  });
  assert.deepEqual(out.rows.map((row) => row.operator), [{ operator: HIDDEN_OPERATORS }, { operator: null }, {}]);
  assert.equal(out.rows.length, 3);
});

test('only the declared measures are summed and copied: a foreign number of a row is nowhere', () => {
  const out = answers({
    sales: [
      { ...sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10 }), customersCount: 91234, x: 5, customer: 'c-1', operatorHidden: false },
      { ...sale('u1', P1, { salesCount: 1, revenue: 1, averageTicket: 1 }), customersCount: 3, x: 1 },
    ],
    salesByPlace: [STORE],
  });
  const row = out.rows[0] as AttentionRow;
  assert.deepEqual([row.salesCount, row.revenue], [31, 301]);
  const text = JSON.stringify(out);
  for (const word of ['customersCount', 'customer', '91234', '"x"']) {
    assert.ok(!text.includes(word), word);
  }
  assert.deepEqual(Object.keys(row.operator), ['operator', 'operatorLabel']);
});

test('leaves the "others" rows out and says when any answer was cut', () => {
  const cut = (flag: 'sales' | 'salesByPlace' | 'log' | 'logByPlace'): AttentionResult => {
    const parts = {
      sales: result([sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10 }), sale('__others__', P1, { salesCount: 90, revenue: 900 }), { operator: 'u2', place: '__others__', salesCount: 90, revenue: 900 }]),
      salesByPlace: result([STORE, store('__others__', { salesCount: 5, revenue: 5 })]),
      log: result([]),
      logByPlace: result([]),
    };
    return attentionOf({ ...parts, [flag]: { ...parts[flag], truncated: true } });
  };
  const out = cut('sales');
  assert.deepEqual(out.rows.map((row) => opOf(row)), ['u1']);
  for (const flag of ['sales', 'salesByPlace', 'log', 'logByPlace'] as const) {
    assert.equal(cut(flag).truncated, true, flag);
  }
  assert.equal(answers({}).truncated, false);
  assert.deepEqual(answers({}), { minSales: 20, factor: 2, signals: ['refunds', 'canceled', 'productsSent', 'tablesSent', 'tablesPrebilling', 'discount'], rows: [], analysed: 0, flagged: 0, noSales: 0, truncated: false });
});

test('the view: four queries as the page asks them, no filter, no parameter, no tables, no reference, derived from the answers by their id', () => {
  const [sales, salesByPlace, log, logByPlace] = ATTENTION_VIEW.queries({}, false) as Array<{ id: string; measures: string[]; dimensions: string[]; limit: number }>;
  assert.deepEqual(sales, { id: 'sales', measures: [...ATTENTION_SALES], dimensions: ['operator', 'place'], limit: ATTENTION_LIMIT });
  assert.deepEqual(salesByPlace, { id: 'salesByPlace', measures: [...ATTENTION_SALES], dimensions: ['place'], limit: 1000 });
  assert.deepEqual(log, { id: 'log', measures: [...ATTENTION_LOG], dimensions: ['operator', 'place'], limit: 1000 });
  assert.deepEqual(logByPlace, { id: 'logByPlace', measures: [...ATTENTION_LOG], dimensions: ['place'], limit: 1000 });
  assert.deepEqual(ATTENTION_VIEW.queries({}, true), ATTENTION_VIEW.queries({}, false));
  assert.deepEqual([ATTENTION_VIEW.reference, ATTENTION_VIEW.tables, ATTENTION_VIEW.filters, ATTENTION_VIEW.maxLines], ['none', false, { allowed: [] }, 2000]);
  const derived = ATTENTION_VIEW.derive({ sales: result([sale('u1', P1, { salesCount: 30, revenue: 300, averageTicket: 10 })]), salesByPlace: result([STORE]), log: result([]), logByPlace: result([]) }, {}, PERIOD) as AttentionResult;
  assert.equal(derived.rows.length, 1);
});

test('the rows of the worst case stay within the lines of the view', () => {
  const rows = Array.from({ length: ATTENTION_LIMIT }, (_, index) => sale(`u${String(index)}`, `p${String(index)}`, { salesCount: 30, revenue: 100 + index, averageTicket: 3 }));
  const logs = Array.from({ length: ATTENTION_LIMIT }, (_, index) => sale(`v${String(index)}`, `q${String(index)}`, { logDeletedProductsSentAmount: 1 }));
  const out = answers({ sales: rows, log: logs });
  assert.equal(out.rows.length, ATTENTION_VIEW.maxLines);
});
