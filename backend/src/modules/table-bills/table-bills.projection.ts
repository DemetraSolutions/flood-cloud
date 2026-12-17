import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { sanitizeName } from '../table-qr/table-qr.names.ts';

/** Most lines of a bill a read lists: a bill with more is read as a bill whose lines are not available (the amount can still be paid). */
export const MAX_BILL_LINES = 500;

/** Deepest a line may be nested under its parents (a menu, its item, the variant of the item is 3). */
export const MAX_LINE_DEPTH = 6;

/** Largest amount in units of currency a bill, a line or a payment may have: a billion, what the rest of the backend accepts. A number beyond it is data that cannot be trusted. */
export const MAX_AMOUNT = 1e9;

/** The shape of the `timestampId` of a line the integrators can be given a line for: letters, digits, dash and underscore, 64 at most. Another shape makes the lines of the bill unusable. */
export const LINE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Largest quantity of a line, as for the sales of the backend. */
export const MAX_QUANTITY = 1e6;

/** Why a bill does not accept payments (`null` when it does). */
export type BillReason = 'notSynced' | 'billSplit' | 'placeOffline' | 'notAccepting' | 'paid';

/** What a line of a bill is: a product (with its variants and menu items as children), the covers, the service charge, the tip or a discount line. */
export type BillLineKind = 'product' | 'seats' | 'service' | 'tip' | 'discountLine';

/** A line of the bill as the integrators see it: a plain allowlist, never a field of the stored line that is not listed here. */
export interface BillLine {
  /** An opaque identifier of the line (a keyed HMAC of the bill and the `timestampId` of the line, never the `timestampId`): stable across reads of the same bill, different for another bill, and valid only with the `ETag` it was read with (a move, a merge or the recalculation of the service charge change the line). */
  readonly lineId: string;
  readonly kind: BillLineKind;
  readonly name: string;
  readonly quantity: number;
  /** The gross unit price before the line discount, in cents. */
  readonly unitPriceCents: number;
  readonly discountPercent: number;
  /** The total of the line **with its children** (variants and menu items), in cents. */
  readonly totalCents: number;
  /** How much of the line the payments of the cloud that were confirmed (or applied by the till) paid: `0` for a line nothing paid and for a child. Only the payments of the cloud say it: the till never marks a line. */
  readonly paidQuantity: number;
  /** How much of the line the holds of the cloud that are alive now reserve (`0` for a child). */
  readonly heldQuantity: number;
  /** Whether the line can be chosen to be paid (only a top-level product or the covers, with a positive total and something left that is neither paid nor held, when the lines of the bill are available). */
  readonly selectable: boolean;
  readonly children: readonly BillLine[];
}

/** The bill of a table as the integrators see it. */
export interface TableBill {
  /** The opaque reference of the bill, `null` when the bill is not one of the new store (`notSynced`). */
  readonly ref: string | null;
  readonly currency: string;
  readonly lines: readonly BillLine[];
  readonly totalCents: number;
  readonly linesTotalCents: number;
  /** What the total is more or less than the lines: the discount or surcharge on the bill, the returns. */
  readonly adjustmentCents: number;
  readonly paidCents: number;
  readonly heldCents: number;
  readonly remainingCents: number;
  readonly linesAvailable: boolean;
  readonly acceptingPayments: boolean;
  readonly reason: BillReason | null;
  /** When the till saved the bill, ISO 8601, `null` when unknown. */
  readonly savedAt: string | null;
}

/** What was paid and held of one line, in the unit of its quantity. */
export interface LineQuantities {
  readonly paid: number;
  readonly held: number;
}

/**
 * What the payments of the cloud say about one bill (the ledger of step PG4), computed from the stored payments of the bill: the ids of the payments the till may name in its own list of payments (so they are not counted twice), the amounts, and the quantities by line.
 * The lines are named by the `timestampId` the till gave them, never by the opaque id the integrators see.
 */
export interface LedgerFacts {
  /** The ids (hexadecimal) of the payments of the cloud of this bill that were confirmed, applied or rejected: a payment of the till whose `cloudPaymentId` is one of them is the same payment and is not a payment of the till. */
  readonly cloudPaymentIds: ReadonlySet<string>;
  /** What the payments of the cloud paid: the amount of a confirmed one, the amount and the tip of one the till applied (the tip is then a line of the bill). */
  readonly paidCents: number;
  /** What the holds that are alive reserve. */
  readonly heldCents: number;
  /** Paid and held quantities by `timestampId` of a line. */
  readonly quantities: ReadonlyMap<string, LineQuantities>;
}

/** No payment of the cloud: what a bill that has none (and the reads that do not know the ledger) is. */
export const EMPTY_LEDGER: LedgerFacts = Object.freeze({ cloudPaymentIds: new Set<string>(), paidCents: 0, heldCents: 0, quantities: new Map<string, LineQuantities>() });

/** What the decision on a bill needs from outside the bill itself. */
export interface BillContext {
  /** The currency of the company of the bill, a code of three capital letters. */
  readonly currency: string;
  /** The reference of the bill (`billRef`). */
  readonly ref: string;
  /** The opaque id of a line of this bill from its stored `timestampId` (`lineRef`). */
  readonly lineIdOf: (timestampId: string) => string;
  /** Whether the server of the point of sale was seen in the last 150 seconds. */
  readonly placeOnline: boolean;
  /** Whether the store declared that it takes payments of tables (the capability of its channel, see {@link TABLE_PAYMENTS_CAPABILITY}). */
  readonly storeAccepts: boolean;
  /** What the payments of the cloud say of the bill; none when absent. */
  readonly ledger?: LedgerFacts;
}

/** The capability a server of a point of sale declares when it takes payments of tables from the cloud (step PG5 brings the route that declares it; it is tied to the store key and forgotten whenever that key ends). */
export const TABLE_PAYMENTS_CAPABILITY = 'tablePayments';

/** A plain object: what a document read from the database is made of. */
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A finite number, nothing else. */
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * An amount in units of currency as whole cents, symmetric about zero: `sign × round(|x| × 100)`. For the numbers the till rounds to two decimals already (the total of the bill, a payment) the result is exact.
 *
 * @param amount A finite number.
 * @returns The cents (`0` for `-0`).
 */
export function euroToCents(amount: number): number {
  return Math.sign(amount) * Math.round(Math.abs(amount) * 100) || 0;
}

/**
 * The commercial rounding of the till to the cent, for the total of one line: `sign × round(|v| × 100 + 0.00001)`. It is the same rule as `roundCommercial` of the point of sale (`round(|v| + 0.0000001, 2)`, symmetric, half up), done on the cents: a value that is half a cent in decimal
 * but a hair under it as a binary number (`1.005 × 100 = 100.49999999999999`) rounds up like it does there, which is what makes the sum of the lines equal the total the till worked out.
 *
 * @param value The exact total of a line in units of currency, a finite number.
 * @returns The cents.
 */
export function lineTotalCents(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value) * 100 + 0.00001) || 0;
}

/** The name of a line: a text as it is, or the one of a map by language (Italian, English, else the first that is a text). */
function lineNameOf(value: unknown): string {
  if (typeof value === 'string') {
    return sanitizeName(value);
  }
  if (!isRecord(value)) {
    return '';
  }
  const preferred = [value['it'], value['en'], ...Object.values(value)].find((candidate) => typeof candidate === 'string' && sanitizeName(candidate) !== '');
  return sanitizeName(preferred);
}

/** The kind of a line from its code. */
function kindOf(code: unknown): BillLineKind {
  switch (code) {
    case '000-seats':
      return 'seats';
    case '000-service':
      return 'service';
    case '000-tip':
      return 'tip';
    case '000-discount':
      return 'discountLine';
    default:
      return 'product';
  }
}

/** A line as read from the stored bill, before the tree is made. */
interface FlatLine {
  readonly lineId: string;
  readonly parentId: string | null;
  readonly kind: BillLineKind;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly discountPercent: number;
  readonly ownCents: number;
}

/** Largest total of a line in cents: the line is unreliable beyond it. */
const MAX_CENTS = MAX_AMOUNT * 100;

/** The text of a link to a parent: a non-empty text, else no parent. */
const linkOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Reads one stored line, or `null` when it cannot be trusted: no id, an id that is not a text of at most 64 characters, a quantity, a price or a discount that is not a finite number in range. */
function flatLineOf(stored: unknown): FlatLine | null {
  if (!isRecord(stored)) {
    return null;
  }
  const id = stored['timestampId'];
  const price = stored['price'];
  if (typeof id !== 'string' || !LINE_ID.test(id) || !isRecord(price)) {
    return null;
  }
  const quantity = stored['qt'];
  const taxed = price['taxed'];
  const discount = price['discount'];
  if (!isFiniteNumber(quantity) || quantity < 0 || quantity > MAX_QUANTITY || !isFiniteNumber(taxed) || Math.abs(taxed) > MAX_AMOUNT || !isFiniteNumber(discount) || discount < 0 || discount > 100) {
    return null;
  }
  const ownCents = lineTotalCents(taxed * (1 - discount / 100) * quantity);
  if (Math.abs(ownCents) > MAX_CENTS) {
    return null;
  }
  return {
    lineId: id,
    parentId: linkOf(stored['variantParentId']) ?? linkOf(stored['menuParentId']),
    kind: kindOf(stored['code']),
    name: lineNameOf(stored['name']),
    quantity,
    unitPriceCents: euroToCents(taxed),
    discountPercent: discount,
    ownCents,
  };
}

/** A line of the tree while it is being made. */
interface Node {
  readonly line: FlatLine;
  readonly children: Node[];
}

/** The tree of the lines with their totals, or `null` if it is not a tree. */
interface BuiltLines {
  readonly lines: readonly BillLine[];
  readonly linesTotalCents: number;
  /** The `timestampId` of every line of the bill, children included. */
  readonly ids: ReadonlySet<string>;
}

/** Nothing paid and nothing held. */
const NONE: LineQuantities = Object.freeze({ paid: 0, held: 0 });

/** Makes the lines of a node and its descendants: the total of a line is its own plus the totals of its children. */
function nodeLine(node: Node, depth: number, lineIdOf: (timestampId: string) => string, quantities: ReadonlyMap<string, LineQuantities>): BillLine {
  const children = node.children.map((child) => nodeLine(child, depth + 1, lineIdOf, quantities));
  const totalCents = node.line.ownCents + children.reduce((sum, child) => sum + child.totalCents, 0);
  const { line } = node;
  const { paid, held } = depth === 1 ? (quantities.get(line.lineId) ?? NONE) : NONE;
  return {
    lineId: lineIdOf(line.lineId),
    kind: line.kind,
    name: line.name,
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    discountPercent: line.discountPercent,
    totalCents,
    paidQuantity: paid,
    heldQuantity: held,
    selectable: depth === 1 && (line.kind === 'product' || line.kind === 'seats') && totalCents > 0 && line.quantity - paid - held > 0,
    children,
  };
}

/** How deep a node tree goes. */
const depthOf = (node: Node): number => 1 + Math.max(0, ...node.children.map(depthOf));

/**
 * Makes the tree of lines of a bill from its stored `products`: the variants (`variantParentId`) and the items of a menu (`menuParentId`) are the children of the line whose `timestampId` they name, and a line's total comprises its children's. The copies in `selectedVariants` are not read at all,
 * so nothing is counted twice. The sum of the top-level lines is the sum of every stored line, which is what the till adds up.
 *
 * @param products The stored `products` of the bill (any value).
 * @param lineIdOf The id a line leaves the server with (opaque in a real read; the stored `timestampId` by default).
 * @param quantities What the payments of the cloud paid and hold of the top-level lines, by `timestampId`: a line with nothing left is not selectable.
 * @returns The lines and their sum in cents, or `null` when the lines cannot be trusted: not a list, more than {@link MAX_BILL_LINES}, a line that cannot be read (see `flatLineOf`: an id of another shape than {@link LINE_ID}, numbers out of range, a total beyond a billion), two lines with the same id, a line whose parent is not in the bill, a loop of parents, or nesting deeper than {@link MAX_LINE_DEPTH}.
 */
export function buildLines(products: unknown, lineIdOf: (timestampId: string) => string = (timestampId) => timestampId, quantities: ReadonlyMap<string, LineQuantities> = EMPTY_LEDGER.quantities): BuiltLines | null {
  if (!Array.isArray(products) || products.length > MAX_BILL_LINES) {
    return null;
  }
  const nodes = new Map<string, Node>();
  const order: Node[] = [];
  for (const stored of products as unknown[]) {
    const line = flatLineOf(stored);
    if (line === null || nodes.has(line.lineId)) {
      return null;
    }
    const node: Node = { line, children: [] };
    nodes.set(line.lineId, node);
    order.push(node);
  }
  const roots: Node[] = [];
  for (const node of order) {
    if (node.line.parentId === null) {
      roots.push(node);
    } else {
      const parent = nodes.get(node.line.parentId);
      if (parent === undefined) {
        return null;
      }
      parent.children.push(node);
    }
  }
  // A loop of parents leaves its lines out of every root: counting what the roots reach finds them (and a line that is its own parent).
  const reached = (node: Node): number => 1 + node.children.reduce((sum, child) => sum + reached(child), 0);
  if (roots.length === 0 ? order.length > 0 : roots.some((root) => depthOf(root) > MAX_LINE_DEPTH) || roots.reduce((sum, root) => sum + reached(root), 0) !== order.length) {
    return null;
  }
  const lines = roots.map((root) => nodeLine(root, 1, lineIdOf, quantities));
  return { lines, linesTotalCents: lines.reduce((sum, line) => sum + line.totalCents, 0), ids: new Set(nodes.keys()) };
}

/** The id of a payment of the cloud a payment of the till names, as text: the text of `cloudPaymentId` or its hexadecimal form when it is an `ObjectId`; `null` for anything else. */
function cloudPaymentIdOf(value: unknown): string | null {
  return typeof value === 'string' ? value : value instanceof ObjectId ? value.toHexString() : null;
}

/** What the payments registered at the till say. */
export interface PaymentFacts {
  /** The sum in cents of the payments that count: an amount that is a finite number, not negative, with a `metadata.status` that is absent or `completed`. */
  readonly paidCents: number;
  /** Whether the bill has any payment entry of the till at all (counted or not: a pending one may still become a payment); an entry that is a payment of the cloud does not count. */
  readonly any: boolean;
}

/**
 * Reads the payments registered at the till. A pending payment (`metadata.status` of Satispay that is not `completed`) is not paid; an amount that is not a finite non-negative number (nor above {@link MAX_AMOUNT}) is not counted. A payment that names (`cloudPaymentId`) a payment of the cloud of the same bill
 * is that payment, which the ledger counts: it is left out here, so it is never counted twice; a `cloudPaymentId` that is none of them (another bill, a made-up one) is a payment of the till like any other.
 *
 * @param payments The stored `payments` (any value).
 * @param cloudPaymentIds The ids of the payments of the cloud of this bill.
 */
export function paymentFacts(payments: unknown, cloudPaymentIds: ReadonlySet<string> = EMPTY_LEDGER.cloudPaymentIds): PaymentFacts {
  const list: unknown[] = (Array.isArray(payments) ? (payments as unknown[]) : []).filter((payment) => {
    const named = isRecord(payment) ? cloudPaymentIdOf(payment['cloudPaymentId']) : null;
    return named === null || !cloudPaymentIds.has(named);
  });
  let paidCents = 0;
  for (const payment of list) {
    if (!isRecord(payment)) {
      continue;
    }
    const amount = payment['amount'];
    const metadata = payment['metadata'];
    const status = isRecord(metadata) ? metadata['status'] : undefined;
    if (isFiniteNumber(amount) && amount >= 0 && amount <= MAX_AMOUNT && (status === undefined || status === 'completed')) {
      paidCents += euroToCents(amount);
    }
  }
  return { paidCents: Math.min(paidCents, MAX_CENTS), any: list.some(isRecord) };
}

/**
 * Whether the bill is split: the table has subtables, or the till split the bill by separation (`separation`, `groupsSeparation`) or partition (`partition`, `table.partition.quantity` above one). Such a bill is not paid from the cloud.
 *
 * @param stored The projected stored bill.
 */
export function isBillSplit(stored: Document): boolean {
  const table = isRecord(stored['table']) ? stored['table'] : {};
  const partition = isRecord(table['partition']) ? table['partition'] : {};
  const groups: unknown = stored['groupsSeparation'];
  const hasGroups = Array.isArray(groups) ? groups.length > 0 : isRecord(groups) ? Object.keys(groups).length > 0 : Boolean(groups);
  const quantity = partition['quantity'];
  return (
    (isFiniteNumber(stored['subtablesCount']) && stored['subtablesCount'] > 0) ||
    stored['separation'] === true ||
    stored['partition'] === true ||
    hasGroups ||
    (isFiniteNumber(quantity) && quantity > 1)
  );
}

/** The facts the reason of a bill is decided from. */
export interface ReasonFacts {
  readonly synced: boolean;
  readonly split: boolean;
  /** What is still to pay, **holds not subtracted**: zero is `paid`. A bill whose rest is all held is not `paid`: its holds may be released. */
  readonly remainingCents: number;
  readonly placeOnline: boolean;
  readonly storeAccepts: boolean;
}

/**
 * Why a bill does not take payments, the first that holds: `notSynced` (not a bill of the new store, or without a usable total), `billSplit`, `paid` (nothing left to pay), `placeOffline` (the server of the point of sale not seen in the last 150 seconds), `notAccepting` (the store did not declare the capability).
 *
 * @param facts What is known of the bill and of the store.
 * @returns The reason, or `null` when the bill accepts payments.
 */
export function reasonOf(facts: ReasonFacts): BillReason | null {
  if (!facts.synced) {
    return 'notSynced';
  }
  if (facts.split) {
    return 'billSplit';
  }
  if (facts.remainingCents === 0) {
    return 'paid';
  }
  if (!facts.placeOnline) {
    return 'placeOffline';
  }
  return facts.storeAccepts ? null : 'notAccepting';
}

/** The moment a bill was saved as an ISO 8601 text, `null` when it is not a usable instant. */
function savedAtOf(value: unknown): string | null {
  return isFiniteNumber(value) && value > 0 && value < 8.64e15 ? new Date(value).toISOString() : null;
}

/** A bill that is open but is not one the cloud can handle (written by the legacy, or without a canonical id): nothing of it but that it is there. */
export function unsyncedBill(currency: string): TableBill {
  return { ref: null, currency, lines: [], totalCents: 0, linesTotalCents: 0, adjustmentCents: 0, paidCents: 0, heldCents: 0, remainingCents: 0, linesAvailable: false, acceptingPayments: false, reason: 'notSynced', savedAt: null };
}

/**
 * The bill of a table as the integrators see it, from the stored bill of the new store (an allowlist: only what is built here leaves).
 *
 * - **Total:** `totalCents` is `finalTotalCheckout` of the till in cents; a bill without a finite total in range is `notSynced` with a total of `0`.
 * - **Lines:** the tree of {@link buildLines}; `linesTotalCents` their sum and `adjustmentCents` the rest of the total (a discount or surcharge on the bill, returns). When the lines cannot be trusted (or are too many) the list is empty, `linesTotalCents` is `0` and the whole total is the adjustment.
 * - **`linesAvailable`:** the lines are trusted, the adjustment is zero, the till registered no payment at all, and the bill is not split and has a total to pay; otherwise only the amount can be paid, and no line is `selectable`.
 * - **Paid:** `paidCents` = what the till registered ({@link paymentFacts}, without the payments that are the ones of the cloud) plus what the payments of the cloud paid; `heldCents` = what the holds that are alive reserve; `remainingCents = max(0, total - paid - held)`.
 *   `reason` is `paid` only when nothing is left to pay even without the holds.
 * - **Lines of the cloud:** a line shows how much of it was paid and is held; one with nothing left is not selectable. When a payment of the cloud names a line the bill no longer has (a move or a merge gave the lines new ids) the lines are no longer reliable: `linesAvailable` is false and only the amount can be paid.
 *
 * @param stored The stored bill as read with the projection of the reader (`products`, `payments`, `finalTotalCheckout`, the split fields, `floodCloud.savedAt`).
 * @param context The reference, the currency and what is known of the store.
 */
export function projectBill(stored: Document, context: BillContext): TableBill {
  const total = stored['finalTotalCheckout'];
  const totalOk = isFiniteNumber(total) && Math.abs(total) <= MAX_AMOUNT;
  const totalCents = totalOk ? euroToCents(total) : 0;
  const ledger = context.ledger ?? EMPTY_LEDGER;
  const built = buildLines(stored['products'], context.lineIdOf, ledger.quantities);
  const payments = paymentFacts(stored['payments'], ledger.cloudPaymentIds);
  const split = isBillSplit(stored);
  const linesTotalCents = built?.linesTotalCents ?? 0;
  const adjustmentCents = totalCents - linesTotalCents;
  const paidCents = Math.min(payments.paidCents + ledger.paidCents, MAX_CENTS);
  const payableCents = Math.max(0, totalCents - paidCents);
  const heldCents = ledger.heldCents;
  const remainingCents = Math.max(0, payableCents - heldCents);
  const reason = reasonOf({ synced: totalOk, split, remainingCents: payableCents, placeOnline: context.placeOnline, storeAccepts: context.storeAccepts });
  const known = built !== null && [...ledger.quantities.keys()].every((id) => built.ids.has(id));
  const linesAvailable = totalOk && built !== null && known && adjustmentCents === 0 && !payments.any && !split && payableCents > 0;
  const mark = (line: BillLine): BillLine => ({ ...line, selectable: linesAvailable && line.selectable, children: line.children.map(mark) });
  return {
    ref: context.ref,
    currency: context.currency,
    lines: built === null ? [] : built.lines.map(mark),
    totalCents,
    linesTotalCents,
    adjustmentCents,
    paidCents,
    heldCents,
    remainingCents,
    linesAvailable,
    acceptingPayments: reason === null,
    reason,
    savedAt: savedAtOf((isRecord(stored['floodCloud']) ? stored['floodCloud'] : {})['savedAt']),
  };
}
