import { HIDDEN_OPERATORS } from '../stats-format';
import { OTHERS, StatsMeasure, StatsResult, StatsRow } from '../stats.types';

/** Sales an operator needs in a store, in the period, for the page to flag anything: below it the row is listed but never flagged. */
export const ATTENTION_MIN_SALES = 20;

/** An operator is flagged when a ratio is more than this many times the one of the store (the average ticket also when it is less than its share). */
export const ATTENTION_FACTOR = 2;

/** What a signal is the ratio of: the sold, or the gross sold (sold plus discounts). */
export type AttentionBase = 'revenue' | 'gross';

/** The signals of the page, in the order of its columns. */
export type AttentionSignalId =
  'refunds' | 'canceled' | 'productsSent' | 'tablesSent' | 'tablesPrebilling' | 'discount';

/** How a signal is computed. */
export interface AttentionSignalSpec {
  readonly id: AttentionSignalId;
  /** The measure that is its numerator. */
  readonly amount: StatsMeasure;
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
  {
    id: 'tablesPrebilling',
    amount: 'logDeletedTablesPrebillingAmount',
    from: 'log',
    base: 'revenue',
  },
  { id: 'discount', amount: 'discount', from: 'sales', base: 'gross' },
];

/** The four answers the analysis reads (`null` for one that is missing). */
export interface AttentionAnswers {
  /** The sales by operator and store. */
  readonly sales: StatsResult | null;
  /** The same measures by store. */
  readonly salesByPlace: StatsResult | null;
  /** The operations log by operator and store. */
  readonly log: StatsResult | null;
  /** The same measures by store. */
  readonly logByPlace: StatsResult | null;
}

/** One signal of a row. */
export interface SignalCell {
  readonly id: AttentionSignalId;
  /** The numerator, 0 when the operator has none. */
  readonly amount: number;
  /** The ratio of the operator (a ratio, 1 being 100%), `null` when it has no base (no sold). */
  readonly ratio: number | null;
  /** The same ratio of the whole store, `null` when the store has no base. */
  readonly placeRatio: number | null;
  /** The ratio is more than {@link ATTENTION_FACTOR} times the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** The average ticket of a row against the one of the store. */
export interface TicketCell {
  /** The average ticket of the operator, `null` when it has no sales. */
  readonly value: number | null;
  /** The average ticket of the store, `null` when it has none. */
  readonly place: number | null;
  /** The ticket is under half or over twice the one of the store, with enough sales. */
  readonly flagged: boolean;
}

/** An operator in a store. */
export interface AttentionRow {
  readonly key: string;
  /** A row of the answer to name the operator by (the hidden operators of a store are one row). */
  readonly operatorRow: StatsRow;
  /** A row of the answer to name the store by. */
  readonly placeRow: StatsRow;
  /** Sales of the operator in the store (0 when only the log has it). */
  readonly salesCount: number;
  /** What the operator sold in the store. */
  readonly revenue: number;
  /** The operator has no sale in the period in this store: only the log names it. */
  readonly noSales: boolean;
  /** Fewer than {@link ATTENTION_MIN_SALES} sales: the row is never flagged. */
  readonly lowSales: boolean;
  readonly signals: readonly SignalCell[];
  readonly ticket: TicketCell;
  /** How many signals (the ticket included) are flagged. */
  readonly flags: number;
}

/** The result of the analysis. */
export interface AttentionModel {
  /** Rows by number of flags, then by sold, the largest first. */
  readonly rows: readonly AttentionRow[];
  /** Operators with at least {@link ATTENTION_MIN_SALES} sales in some store: the ones that can be flagged. */
  readonly analysed: number;
  /** Operators with a flag in some store. */
  readonly flagged: number;
  /** Rows of the log of an operator who has no sale row in that store. */
  readonly noSales: number;
  /** Some answer was cut: the rows beyond the limit are not listed (the averages of the stores include them when their own answer is whole). */
  readonly truncated: boolean;
}

/** The numbers of the rows of an operator in a store (or of a store) summed. */
interface Bucket {
  readonly place: string;
  readonly operatorRow: StatsRow;
  readonly placeRow: StatsRow;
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
 * Whether `amount / base` is more than {@link ATTENTION_FACTOR} times `placeAmount / placeBase`,
 * compared as integers (`amount * placeBase > factor * placeAmount * base`), so that a ratio of
 * exactly twice the store's is not flagged and a store ratio of 0 flags any amount above 0.
 * Nothing is flagged without an amount above 0 or without a base on either side.
 */
function exceeds(amount: number, base: number, placeAmount: number, placeBase: number): boolean {
  if (amount <= 0 || base <= 0 || placeBase <= 0) {
    return false;
  }
  return (
    milli(amount) * milli(placeBase) > BigInt(ATTENTION_FACTOR) * milli(placeAmount) * milli(base)
  );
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

/**
 * Whether a ticket is under `1 / factor` or over `factor` times the one of the store (exactly
 * half or twice is not), compared as integers. Nothing is flagged without a ticket on either side
 * or with a store ticket of 0.
 */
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
 * The rows of an answer summed by store, or by operator and store. The "others" rows of a cut
 * answer are left out, and the operators hidden from the statistics are one row per store.
 *
 * @param result The answer.
 * @param byOperator Whether the rows are by operator and store (else by store).
 */
function bucketsOf(result: StatsResult | null, byOperator: boolean): Map<string, Bucket> {
  const buckets = new Map<string, Bucket>();
  for (const row of result?.rows ?? []) {
    if (row['operator'] === OTHERS || row['place'] === OTHERS) {
      continue;
    }
    const place = String(row['place']);
    const hidden = byOperator && row['operatorHidden'] === true;
    const key = byOperator
      ? `${place}|${hidden ? HIDDEN_OPERATORS : String(row['operator'] ?? '')}`
      : place;
    const numbers = Object.entries(row).filter(
      (entry): entry is [string, number] => typeof entry[1] === 'number',
    );
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, {
        place,
        operatorRow: hidden
          ? { operator: HIDDEN_OPERATORS, place, placeLabel: row['placeLabel'] ?? null }
          : row,
        placeRow: row,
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
 * The operators of each store worth a look: for every operator and store, the ratios of refunds,
 * cancelled sales, products and tables deleted after being sent, tables deleted after the
 * pre-bill and discounts, each against the same ratio of the whole store, and the average ticket
 * against the store's. A ratio is flagged when it is more than {@link ATTENTION_FACTOR} times the
 * store's (also when the store's is 0 and the operator's is above it), the ticket when it is under
 * half or over twice the store's, and only for an operator with at least {@link ATTENTION_MIN_SALES}
 * sales in that store: the others are listed, never flagged. An operator that the log names but
 * has no sale in that store has no ratio (no sold), only the amounts. A flag is a reason to look,
 * not a proof of anything.
 *
 * @param answers The sales and the log, by operator and store and by store.
 */
export function attentionOf(answers: AttentionAnswers): AttentionModel {
  const sales = bucketsOf(answers.sales, true);
  const log = bucketsOf(answers.log, true);
  const placeSales = bucketsOf(answers.salesByPlace, false);
  const placeLog = bucketsOf(answers.logByPlace, false);
  const rows: AttentionRow[] = [];
  for (const key of new Set([...sales.keys(), ...log.keys()])) {
    const sale = sales.get(key);
    const logged = log.get(key);
    const origin = (sale ?? logged)!;
    const salesCount = sumOf(sale, 'salesCount');
    const eligible = salesCount >= ATTENTION_MIN_SALES;
    const storeSales = placeSales.get(origin.place);
    const signals = ATTENTION_SIGNALS.map((spec): SignalCell => {
      const own = spec.from === 'sales' ? sale : logged;
      const store = spec.from === 'sales' ? storeSales : placeLog.get(origin.place);
      const amount = sumOf(own, spec.amount);
      const base = baseOf(spec.base, sale);
      const placeAmount = sumOf(store, spec.amount);
      const placeBase = baseOf(spec.base, storeSales);
      return {
        id: spec.id,
        amount,
        ratio: ratioOf(amount, base),
        placeRatio: ratioOf(placeAmount, placeBase),
        flagged: eligible && exceeds(amount, base, placeAmount, placeBase),
      };
    });
    const value = ticketOf(sale);
    const place = ticketOf(storeSales);
    const ticket: TicketCell = { value, place, flagged: eligible && ticketOff(value, place) };
    rows.push({
      key,
      operatorRow: origin.operatorRow,
      placeRow: origin.placeRow,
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
  const operatorOf = (row: AttentionRow) => String(row.operatorRow['operator']);
  return {
    rows,
    analysed: new Set(rows.filter((row) => !row.lowSales).map(operatorOf)).size,
    flagged: new Set(rows.filter((row) => row.flags > 0).map(operatorOf)).size,
    noSales: rows.filter((row) => row.noSales).length,
    truncated: [answers.sales, answers.salesByPlace, answers.log, answers.logByPlace].some(
      (result) => result?.truncated === true,
    ),
  };
}
