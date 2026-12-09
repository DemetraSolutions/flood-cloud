import { OTHERS } from '../semantic/compile.ts';
import type { QueryResult } from '../semantic/execute.ts';
import { ATTENTION_FACTOR, ATTENTION_MIN_SALES, HIDDEN_OPERATORS } from './constants.ts';
import { OPERATOR_FIELDS, PLACE_FIELDS, pickFields } from './fields.ts';
import type { ViewRow } from './fields.ts';
import { enumParams } from './params.ts';
import type { OnePeriodView } from './registry-types.ts';
import { VIEW_TEXTS } from './texts.ts';

/**
 * The operators worth a look, ported literally from the backoffice (`operators/attention.ts`): the same plain float sums in the order of the rows, the same
 * comparisons on whole thousandths in `BigInt`, the same stable sort. A flag is a reason to look, never a proof of anything.
 *
 * Two rules the backoffice did not need are the ones of the safety of the data (the view also answers to an AI client):
 *
 * - an operator hidden from the statistics (`operatorHidden === true`, on the rows of the sales and of the log alike) is one bucket per store, named only by
 *   {@link HIDDEN_OPERATORS}: its id, its label and its flag are never copied;
 * - only the measures the view asks for are summed, never "every number of the row".
 */

/** What a signal is the ratio of: the sold, or the gross sold (sold plus discounts). */
export type AttentionBase = 'revenue' | 'gross';

/** The signals of the view, in the order of the columns of the page. */
export type AttentionSignalId = 'refunds' | 'canceled' | 'productsSent' | 'tablesSent' | 'tablesPrebilling' | 'discount';

/** How a signal is computed. */
interface AttentionSignalSpec {
  readonly id: AttentionSignalId;
  /** The measure that is its numerator. */
  readonly amount: string;
  /** Which answers carry it: the sales, or the operations log. */
  readonly from: 'sales' | 'log';
  /** What it is a ratio of. */
  readonly base: AttentionBase;
}

/** The signals, each a ratio on the sold of the operator in the store compared with the same ratio of the whole store. */
export const ATTENTION_SIGNALS: readonly AttentionSignalSpec[] = [
  { id: 'refunds', amount: 'refundAmount', from: 'sales', base: 'revenue' },
  { id: 'canceled', amount: 'canceledAmount', from: 'sales', base: 'revenue' },
  { id: 'productsSent', amount: 'logDeletedProductsSentAmount', from: 'log', base: 'revenue' },
  { id: 'tablesSent', amount: 'logDeletedTablesSentAmount', from: 'log', base: 'revenue' },
  { id: 'tablesPrebilling', amount: 'logDeletedTablesPrebillingAmount', from: 'log', base: 'revenue' },
  { id: 'discount', amount: 'discount', from: 'sales', base: 'gross' },
];

/** The measures of the sales the view compares: what an operator made in a store and what the whole store made. */
export const ATTENTION_SALES = ['salesCount', 'revenue', 'averageTicket', 'refundAmount', 'canceledAmount', 'discount'] as const;

/** The measures of the operations log the view compares. */
export const ATTENTION_LOG = ['logDeletedProductsSentCount', 'logDeletedProductsSentAmount', 'logDeletedTablesSentCount', 'logDeletedTablesSentAmount', 'logDeletedTablesPrebillingAmount'] as const;

/** The most rows each query reads (the "others" row of a cut answer is left out). */
export const ATTENTION_LIMIT = 1000;

/** One signal of a row. */
export interface AttentionSignal {
  readonly id: AttentionSignalId;
  /** The numerator, 0 when the operator has none. */
  readonly amount: number;
  /** The ratio of the operator (1 being 100%), `null` when it has no base (no sold). */
  readonly ratio: number | null;
  /** The same ratio of the whole store, `null` when the store has no base. */
  readonly placeRatio: number | null;
  /** The ratio is more than {@link ATTENTION_FACTOR} times the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** The average ticket of a row against the one of the store. */
export interface AttentionTicket {
  /** The average ticket of the operator, `null` when it has no sales. */
  readonly value: number | null;
  /** The average ticket of the store, `null` when it has none. */
  readonly place: number | null;
  /** The ticket is under half or over twice the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** An operator in a store. */
export interface AttentionRow {
  /**
   * The operator: its id and label, or only `{ operator: '__hidden__' }` for the operators hidden from the statistics of the store (one row). `operator` is
   * `null` for the sales without an operator.
   */
  readonly operator: Readonly<Record<string, unknown>>;
  /** The store: its id and label. */
  readonly place: Readonly<Record<string, unknown>>;
  /** Sales of the operator in the store (0 when only the log has it). */
  readonly salesCount: number;
  /** What the operator sold in the store. */
  readonly revenue: number;
  /** The operator has no sale in the period in this store: only the log names it. */
  readonly noSales: boolean;
  /** Fewer than {@link ATTENTION_MIN_SALES} sales: the row is never flagged. */
  readonly lowSales: boolean;
  readonly signals: readonly AttentionSignal[];
  readonly ticket: AttentionTicket;
  /** How many signals (the ticket included) are flagged. */
  readonly flags: number;
}

/** The result of the view `operatorAttention`. */
export interface AttentionResult {
  readonly minSales: number;
  readonly factor: number;
  /** The ids of the signals, in the order of the columns. */
  readonly signals: readonly AttentionSignalId[];
  /** The rows by number of flags, then by sold, the largest first. */
  readonly rows: readonly AttentionRow[];
  /** Operators with at least {@link ATTENTION_MIN_SALES} sales in some store: the ones that can be flagged. */
  readonly analysed: number;
  /** Operators with a flag in some store. */
  readonly flagged: number;
  /** Rows of the log of an operator who has no sale row in that store. */
  readonly noSales: number;
  /** Some answer was cut: the rows beyond the limit are not listed. */
  readonly truncated: boolean;
}

/** The numbers of the rows of an operator in a store (or of a store) summed. */
interface Bucket {
  readonly place: string;
  /** The id the operator is counted by (the hidden operators are all {@link HIDDEN_OPERATORS}). */
  readonly operatorId: string;
  /** What the operator is named by in the result. */
  readonly operator: Readonly<Record<string, unknown>>;
  readonly placeFields: Readonly<Record<string, unknown>>;
  readonly sums: Record<string, number>;
  /** Rows of the answer summed in (several only for the operators hidden from the statistics). */
  rows: number;
}

/** A value as whole thousandths, so that the comparison of two ratios is exact (a cross product of integers). */
function milli(value: number): bigint {
  return BigInt(Math.round(value * 1000));
}

/** A number of a bucket, 0 when it has none. */
function sumOf(bucket: Bucket | undefined, key: string): number {
  return bucket?.sums[key] ?? 0;
}

/** The ratio of an amount over a base, `null` when there is no base. */
function ratioOf(amount: number, base: number): number | null {
  return base > 0 ? amount / base : null;
}

/** The base of a ratio: the sold, or the sold plus the discounts. */
function baseOf(base: AttentionBase, bucket: Bucket | undefined): number {
  const revenue = sumOf(bucket, 'revenue');
  return base === 'gross' ? revenue + sumOf(bucket, 'discount') : revenue;
}

/**
 * Whether `amount / base` is more than {@link ATTENTION_FACTOR} times `placeAmount / placeBase`, compared as integers (`amount * placeBase > factor *
 * placeAmount * base`), so that a ratio of exactly twice the store's is not flagged and a store ratio of 0 flags any amount above 0. Nothing is flagged without
 * an amount above 0 or without a base on either side.
 */
function exceeds(amount: number, base: number, placeAmount: number, placeBase: number): boolean {
  if (amount <= 0 || base <= 0 || placeBase <= 0) {
    return false;
  }
  return milli(amount) * milli(placeBase) > BigInt(ATTENTION_FACTOR) * milli(placeAmount) * milli(base);
}

/** The average ticket of a bucket: the server's when one row made it, the sold over the sales when rows were summed. */
function ticketOf(bucket: Bucket | undefined): number | null {
  if (bucket === undefined) {
    return null;
  }
  if (bucket.rows === 1) {
    return bucket.sums['averageTicket'] ?? null;
  }
  const count = sumOf(bucket, 'salesCount');
  return count > 0 ? sumOf(bucket, 'revenue') / count : null;
}

/** Whether a ticket is under `1 / factor` or over `factor` times the one of the store (exactly half or twice is not), compared as integers. */
function ticketOff(value: number | null, place: number | null): boolean {
  if (value === null || place === null || place <= 0) {
    return false;
  }
  const own = milli(value);
  const reference = milli(place);
  const factor = BigInt(ATTENTION_FACTOR);
  return own * factor < reference || own > factor * reference;
}

/**
 * The rows of an answer summed by store, or by operator and store. The "others" rows of a cut answer are left out, and the operators hidden from the statistics
 * (`operatorHidden === true`, checked before anything of the row is copied) are one bucket per store that never holds their id or their label.
 *
 * @param result The answer.
 * @param byOperator Whether the rows are by operator and store (else by store).
 * @param measures The only measures that are summed.
 */
function bucketsOf(result: QueryResult, byOperator: boolean, measures: readonly string[]): Map<string, Bucket> {
  const buckets = new Map<string, Bucket>();
  for (const row of result.rows as readonly ViewRow[]) {
    if (row['operator'] === OTHERS || row['place'] === OTHERS) {
      continue;
    }
    const place = String(row['place']);
    const hidden = byOperator && row['operatorHidden'] === true;
    const key = byOperator ? `${place}|${hidden ? HIDDEN_OPERATORS : String(row['operator'] ?? '')}` : place;
    const numbers = measures.flatMap((name): Array<[string, number]> => (typeof row[name] === 'number' ? [[name, row[name]]] : []));
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, {
        place,
        operatorId: hidden ? HIDDEN_OPERATORS : String(row['operator']),
        operator: hidden ? { operator: HIDDEN_OPERATORS } : pickFields(row, OPERATOR_FIELDS),
        placeFields: pickFields(row, PLACE_FIELDS),
        sums: Object.fromEntries(numbers),
        rows: 1,
      });
    } else {
      for (const [name, value] of numbers) {
        bucket.sums[name] = (bucket.sums[name] ?? 0) + value;
      }
      bucket.rows += 1;
    }
  }
  return buckets;
}

/**
 * The operators of each store worth a look: for every operator and store, the ratios of refunds, cancelled sales, products and tables deleted after being sent,
 * tables deleted after the pre-bill and discounts, each against the same ratio of the whole store, and the average ticket against the store's. A ratio is
 * flagged when it is more than {@link ATTENTION_FACTOR} times the store's (also when the store's is 0 and the operator's is above it), the ticket when it is
 * under half or over twice the store's, and only for an operator with at least {@link ATTENTION_MIN_SALES} sales in that store: the others are listed, never
 * flagged. An operator that the log names but has no sale in that store has no ratio (no sold), only the amounts. A flag is a reason to look, not a proof.
 *
 * @param answers The sales and the log, by operator and store and by store.
 * @returns The analysis.
 */
export function attentionOf(answers: Readonly<{ sales: QueryResult; salesByPlace: QueryResult; log: QueryResult; logByPlace: QueryResult }>): AttentionResult {
  const sales = bucketsOf(answers.sales, true, ATTENTION_SALES);
  const log = bucketsOf(answers.log, true, ATTENTION_LOG);
  const placeSales = bucketsOf(answers.salesByPlace, false, ATTENTION_SALES);
  const placeLog = bucketsOf(answers.logByPlace, false, ATTENTION_LOG);
  const rows: Array<AttentionRow & { readonly operatorId: string }> = [];
  for (const key of new Set([...sales.keys(), ...log.keys()])) {
    const sale = sales.get(key);
    const logged = log.get(key);
    const origin = (sale ?? logged) as Bucket;
    const salesCount = sumOf(sale, 'salesCount');
    const eligible = salesCount >= ATTENTION_MIN_SALES;
    const storeSales = placeSales.get(origin.place);
    const signals = ATTENTION_SIGNALS.map((spec): AttentionSignal => {
      const own = spec.from === 'sales' ? sale : logged;
      const store = spec.from === 'sales' ? storeSales : placeLog.get(origin.place);
      const amount = sumOf(own, spec.amount);
      const base = baseOf(spec.base, sale);
      const placeAmount = sumOf(store, spec.amount);
      const placeBase = baseOf(spec.base, storeSales);
      return { id: spec.id, amount, ratio: ratioOf(amount, base), placeRatio: ratioOf(placeAmount, placeBase), flagged: eligible && exceeds(amount, base, placeAmount, placeBase) };
    });
    const value = ticketOf(sale);
    const place = ticketOf(storeSales);
    const ticket: AttentionTicket = { value, place, flagged: eligible && ticketOff(value, place) };
    rows.push({
      operatorId: origin.operatorId,
      operator: origin.operator,
      place: origin.placeFields,
      salesCount,
      revenue: sumOf(sale, 'revenue'),
      noSales: sale === undefined,
      lowSales: !eligible,
      signals,
      ticket,
      flags: signals.filter((signal) => signal.flagged).length + (ticket.flagged ? 1 : 0),
    });
  }
  rows.sort((x, y) => y.flags - x.flags || y.revenue - x.revenue);
  return {
    minSales: ATTENTION_MIN_SALES,
    factor: ATTENTION_FACTOR,
    signals: ATTENTION_SIGNALS.map((spec) => spec.id),
    // every field is copied by name: the id the operators were counted by is not part of the result
    rows: rows.map(({ operator, place, salesCount, revenue, noSales, lowSales, signals, ticket, flags }) => ({ operator, place, salesCount, revenue, noSales, lowSales, signals, ticket, flags })),
    analysed: new Set(rows.filter((row) => !row.lowSales).map((row) => row.operatorId)).size,
    flagged: new Set(rows.filter((row) => row.flags > 0).map((row) => row.operatorId)).size,
    noSales: rows.filter((row) => row.noSales).length,
    truncated: [answers.sales, answers.salesByPlace, answers.log, answers.logByPlace].some((result) => result.truncated),
  };
}

/** The view `operatorAttention`: one period, four queries (the sales and the log, by operator and store and by store), no parameter, no reference. */
export const ATTENTION_VIEW: OnePeriodView = {
  id: 'operatorAttention',
  sides: 'one',
  reference: 'none',
  params: enumParams({}),
  filters: { allowed: [] },
  tables: false,
  queries: () => [
    { id: 'sales', measures: [...ATTENTION_SALES], dimensions: ['operator', 'place'], limit: ATTENTION_LIMIT },
    { id: 'salesByPlace', measures: [...ATTENTION_SALES], dimensions: ['place'], limit: ATTENTION_LIMIT },
    { id: 'log', measures: [...ATTENTION_LOG], dimensions: ['operator', 'place'], limit: ATTENTION_LIMIT },
    { id: 'logByPlace', measures: [...ATTENTION_LOG], dimensions: ['place'], limit: ATTENTION_LIMIT },
  ],
  derive: (results) =>
    attentionOf({ sales: results['sales'] as QueryResult, salesByPlace: results['salesByPlace'] as QueryResult, log: results['log'] as QueryResult, logByPlace: results['logByPlace'] as QueryResult }),
  // the rows of the sales and the ones of the log, each up to the limit of its query
  maxLines: 2 * ATTENTION_LIMIT,
  guides: ['operators.attention'],
  ...VIEW_TEXTS.operatorAttention,
};
