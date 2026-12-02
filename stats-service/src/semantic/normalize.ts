import type { Document } from 'mongodb';
import { finite, finiteOrNull, lets, text } from './expressions.ts';
import type { Expr } from './expressions.ts';

/** A place as the normalization needs it to compute the accounting day and the local hour. */
export interface PlaceTiming {
  /** 24 lowercase hex characters. */
  readonly id: string;
  /** A valid IANA time zone. */
  readonly timezone: string;
  /** Start of the accounting day, minutes since midnight. */
  readonly startMinutes: number;
  /** Company of the place (hex text), `null` when it has none: only the winnings read it (they carry no company of their own). */
  readonly companyId?: string | null;
}

/** Codes of the special lines of a sale. */
export const LINE_CODES = Object.freeze({
  seats: '000-seats',
  tip: '000-tip',
  service: '000-service',
  discount: '000-discount',
  fullMeal: '000-fullMeal',
  ticketDifference: '000-ticket-difference',
  unallocated: '000-unallocated',
});

/**
 * Lines that are not products: their value is spread over the others by the factor `k`, so they never count as lines. The "full meal" line of a
 * part of a split bill is replaced by the parent's lines ({@link splitBillStages}); it counts as a line only when the parent is not found.
 */
export const EXCLUDED_LINE_CODES: readonly string[] = [LINE_CODES.discount, LINE_CODES.ticketDifference];

/**
 * The line a sale gets when none of its lines can carry its revenue (see {@link normalizationStages}); it reads the `_revenue` of the sale. In the
 * product dimension it is the row `code:000-unallocated`, without a name.
 */
export const UNALLOCATED_LINE: Readonly<Document> = Object.freeze({
  i: -1,
  pid: null,
  code: LINE_CODES.unallocated,
  name: null,
  qt: 0,
  qty: 0,
  gross: 0,
  ld: 0,
  excl: false,
  ret: 0,
  cats: [],
  dep: null,
  ptype: null,
  sentBy: null,
  rate: 0,
  free: false,
  avg: null,
  simple: null,
  fee: null,
  rev: '$_revenue',
  net: '$_revenue',
  avgc: 0,
  netA: 0,
  simc: 0,
  netS: 0,
  comm: 0,
});

/** Tolerance of the check that the payments add up to the total of a sale. */
export const PAYMENT_TOLERANCE = 0.02;

/**
 * The only fields of a sale that leave the first stage: an allowlist. Never `device.settings` beyond `id` and `name`, never `fidelityCard`,
 * of the customer only the id and the copied name. Nothing else of a sale is read, whatever the document holds.
 */
export const SALE_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  placeId: 1,
  companyId: 1,
  userId: 1,
  date: 1,
  receiptType: 1,
  sType: 1,
  fiscalState: 1,
  finalTotalCheckout: 1,
  finalTotalTaxable: 1,
  finalTotalTax: 1,
  unpaid: 1,
  cashAmount: 1,
  electronicAmount: 1,
  chequeAmount: 1,
  ticketsAmount: 1,
  paymentDiscountAmount: 1,
  paymentTypeId: 1,
  adjustmentType: 1,
  discountValue: 1,
  specificPayments: 1,
  posTerminalId: 1,
  'device.settings.id': 1,
  'device.settings.name': 1,
  'table.originalTable.roomId': 1,
  'table.originalTable.id': 1,
  'table.startDate': 1,
  'table.userId': 1,
  'delivery.date': 1,
  'delivery.type': 1,
  'delivery.userId': 1,
  'reservation.date': 1,
  'customer._id': 1,
  'customer.companyName': 1,
  'customer.name': 1,
  'customer.surname': 1,
  'refund.canceled': 1,
  'refund.returnedGoodsValue.priceTaxed': 1,
  'refund.returnedGoodsValue.totalNoTax': 1,
  'refund.returnedGoodsValue.taxValue': 1,
  'refund.returnedGoods._id': 1,
  'refund.returnedGoods.index': 1,
  'refund.returnedGoods.returnedQt': 1,
  'products._id': 1,
  'products.code': 1,
  'products.name': 1,
  'products.freeProduct': 1,
  'products.qt': 1,
  'products.type': 1,
  'products.sentBy': 1,
  'products.categories': 1,
  'products.price.price': 1,
  'products.price.taxed': 1,
  'products.price.discount': 1,
  'products.price.tax': 1,
  'products.price.taxData.department': 1,
  'products.simpleCost': 1,
  'products.lastAveragePrice.total.averagePrice': 1,
  'products.roomsSettings.percentageFee': 1,
});

/** How long after a part of a split bill its parent bill may be written (the parent is written once the last part is paid). */
export const PARENT_BILL_WINDOW_MS = 2 * 86_400_000;

/** The fields of a parent bill that its parts take over. */
const PARENT_PROJECTION: Readonly<Record<string, 0 | 1>> = Object.freeze({
  _id: 0,
  finalTotalCheckout: 1,
  adjustmentType: 1,
  discountValue: 1,
  ...Object.fromEntries(Object.keys(SALE_PROJECTION).filter((key) => key.startsWith('products.')).map((key) => [key, 1])),
});

/**
 * The stages that give each part of a split bill the lines of its parent bill (`receiptType: 'partitioned'`).
 *
 * A split bill is written as a parent with the real lines and one sale per part, each with a single "full meal" line (`000-fullMeal`);
 * the parts are the fiscal documents and are dated before the parent. The parent is never counted itself: each part takes the parent's lines
 * (and its receipt discount), so the products, the covers, the tips and the discounts of the bill are counted in proportion to what each part
 * paid, on the day of the part and only for the parts the request counts (a non-fiscal or canceled part, or one outside the period, takes nothing).
 * A part is linked to its parent by place, table (`table.originalTable.id`) and opening of the table (`table.startDate`), the parent written within
 * {@link PARENT_BILL_WINDOW_MS} after the part; a part whose parent is not found keeps its own line.
 *
 * Only the parts run these stages (see {@link sourceStages}): a `$lookup` per sale would cost a query per sale.
 *
 * Fields set: `_linked` (the parent was found), `products` (the parent's lines for a linked part), `refund[].returnedGoods` emptied for a linked part (its refunds name the part's
 * own line, so they become amounts), `_share` (part total / parent total, `1` for any other sale), `adjustmentType` and `discountValue` (the
 * parent's, scaled by the share).
 *
 * @returns The stages, to put after the allowlist projection of the parts.
 */
export function splitBillStages(): Document[] {
  return [
    {
      $lookup: {
        from: 'sales',
        let: {
          pl: '$placeId',
          t: '$table.originalTable.id',
          st: '$table.startDate',
          lo: '$date',
          hi: { $add: ['$date', PARENT_BILL_WINDOW_MS] },
        },
        pipeline: [
          { $match: { $expr: { $and: [{ $eq: ['$placeId', '$$pl'] }, { $gte: ['$date', '$$lo'] }, { $lt: ['$date', '$$hi'] }] } } },
          { $match: { receiptType: 'partitioned', $expr: { $and: [{ $eq: ['$table.originalTable.id', '$$t'] }, { $eq: ['$table.startDate', '$$st'] }] } } },
          { $sort: { date: 1 } },
          { $limit: 1 },
          { $project: { ...PARENT_PROJECTION } },
        ],
        as: '_parentBill',
      },
    },
    { $addFields: { _parentBill: { $arrayElemAt: ['$_parentBill', 0] } } },
    {
      $addFields: {
        _linked: { $eq: [{ $type: '$_parentBill' }, 'object'] },
        _share: {
          $cond: [
            { $eq: [{ $type: '$_parentBill' }, 'object'] },
            lets([['pt', finite('$_parentBill.finalTotalCheckout')]], { $cond: [{ $eq: ['$$pt', 0] }, 0, { $divide: [finite('$finalTotalCheckout'), '$$pt'] }] }),
            1,
          ],
        },
      },
    },
    {
      $addFields: {
        products: { $cond: [{ $eq: [{ $type: '$_parentBill' }, 'object'] }, '$_parentBill.products', '$products'] },
        refund: {
          $cond: [
            { $and: [{ $eq: [{ $type: '$_parentBill' }, 'object'] }, { $isArray: '$refund' }] },
            { $map: { input: '$refund', as: 'r', in: { $cond: [{ $eq: [{ $type: '$$r' }, 'object'] }, { $mergeObjects: ['$$r', { returnedGoods: [] }] }, '$$r'] } } },
            '$refund',
          ],
        },
        adjustmentType: { $cond: [{ $eq: [{ $type: '$_parentBill' }, 'object'] }, '$_parentBill.adjustmentType', '$adjustmentType'] },
        discountValue: { $cond: [{ $eq: [{ $type: '$_parentBill' }, 'object'] }, { $multiply: [finite('$_parentBill.discountValue'), '$_share'] }, '$discountValue'] },
      },
    },
    { $project: { _parentBill: 0 } },
  ];
}

/** The sales that are parts of a split bill: a "full meal" line, not a parent. A query filter (not an expression), applied after the perimeter. */
export const PART_FILTER: Readonly<Document> = Object.freeze({ receiptType: { $ne: 'partitioned' }, 'products.code': LINE_CODES.fullMeal });

/** Every other sale: the complement of {@link PART_FILTER}. */
export const NOT_PART_FILTER: Readonly<Document> = Object.freeze({ $or: [{ 'products.code': { $ne: LINE_CODES.fullMeal } }, { receiptType: 'partitioned' }] });

/**
 * The stages that read the sales of a perimeter: the sales that are not parts of a split bill, then (`$unionWith`, a second read of the same
 * perimeter) the parts, each given the lines of its parent ({@link splitBillStages}). Both go through the allowlist projection {@link SALE_PROJECTION},
 * and every sale leaves with `_share` (`1` but for a linked part).
 *
 * @param match The query filter of the perimeter (places, period, fiscal filter): it comes first in both reads, so the `{ placeId, date }` index is used.
 * @returns The stages that start a pipeline on the sales; {@link normalizationStages} follow.
 */
export function sourceStages(match: Readonly<Document>): Document[] {
  return [
    { $match: { $and: [match, NOT_PART_FILTER] } },
    { $project: { ...SALE_PROJECTION } },
    { $addFields: { _share: 1, _linked: false } },
    { $unionWith: { coll: 'sales', pipeline: [{ $match: { $and: [match, PART_FILTER] } }, { $project: { ...SALE_PROJECTION } }, ...splitBillStages()] } },
  ];
}

/**
 * A value that depends on the place, as an expression over `$_pid`: a constant when every place agrees, otherwise a `$switch` on the
 * place ids grouped by value (one branch per distinct value, not per place).
 *
 * @param places The places of the perimeter (at least one).
 * @param pick The value of a place.
 * @returns The expression.
 */
export function perPlace(places: readonly PlaceTiming[], pick: (place: PlaceTiming) => string | number): Expr {
  const groups = new Map<string | number, string[]>();
  for (const place of places) {
    const value = pick(place);
    groups.set(value, [...(groups.get(value) ?? []), place.id]);
  }
  const entries = [...groups];
  const [first] = entries as [[string | number, string[]], ...Array<[string | number, string[]]>];
  if (entries.length === 1) {
    return { $literal: first[0] };
  }
  return { $switch: { branches: entries.map(([value, ids]) => ({ case: { $in: ['$_pid', ids] }, then: { $literal: value } })), default: { $literal: first[0] } } };
}

/** Expression of the accounting day `YYYY-MM-DD` of `$date`, from the local hour `$_lh`, the local minute `$_lm`, the zone `$_tz` and the start `$_start`. Before the start of the accounting day the instant belongs to the day before (by calendar days, so summer-time changes cannot move it). */
const ACCOUNTING_DAY: Document = {
  $dateToString: {
    format: '%Y-%m-%d',
    timezone: '$_tz',
    date: { $cond: [{ $lt: [{ $add: [{ $multiply: ['$_lh', 60] }, '$_lm'] }, '$_start'] }, { $dateSubtract: { startDate: '$date', unit: 'day', amount: 1, timezone: '$_tz' } }, '$date'] },
  },
};

/** Expression of the ISO weekday (1 Monday to 7 Sunday) of the accounting day `$_day`. */
const ISO_WEEKDAY: Document = { $isoDayOfWeek: { $dateFromString: { dateString: '$_day', format: '%Y-%m-%d' } } };

/**
 * The id of the customer copied in the sale, as lowercase hex text: only an ObjectId or a text of 24 hex characters is an id; anything else (empty, other text, a number) is a copy without id (`null`).
 * The CRM reads it on the sales it narrows by the partial index of the customers.
 */
export const CUSTOMER_ID: Document = lets([['c', text('$customer._id')]], { $cond: [{ $and: [{ $eq: [{ $type: '$$c' }, 'string'] }, { $regexMatch: { input: '$$c', regex: '^[0-9a-fA-F]{24}$' } }] }, { $toLower: '$$c' }, null] }) as Document;

/** The value of a line: `quantity x price with tax x (1 - discount)`. */
const lineGross = (qt: Expr, taxed: Expr, discount: Expr): Document => ({ $multiply: [qt, taxed, { $subtract: [1, { $divide: [discount, 100] }] }] });

/** Sum, over the lines of the sale, of an expression about each line (`$$l`), for the lines that have a code. */
function sumLines(code: string, value: Expr): Document {
  return { $sum: { $map: { input: '$_lines', as: 'l', in: { $cond: [{ $eq: ['$$l.code', code] }, value, 0] } } } };
}

/** The quantity returned of the line at position `$$i`, from the refunds the sale carries (by position when the refund names it, else by product id). */
const returnedOfLine: Document = {
  $sum: {
    $map: {
      input: '$_rg',
      as: 'g',
      in: {
        $cond: [
          {
            $cond: [
              { $isNumber: '$$g.index' },
              { $eq: ['$$g.index', '$$i'] },
              { $and: [{ $ne: ['$$pid', null] }, { $eq: [text('$$g._id'), '$$pid'] }, { $eq: [{ $indexOfArray: ['$_pids', '$$pid'] }, '$$i'] }] },
            ],
          },
          finite('$$g.returnedQt'),
          0,
        ],
      },
    },
  },
};

/** What the lines need from the catalog of the group, read once per request (the same constants go into every slice, so slices add up exactly). */
export interface LineReference {
  /** Unit average cost of the bundle products (`ids[i]` costs `costs[i]`): a line of a bundle that carries no cost of its own takes it. */
  readonly bundleCosts: { readonly ids: readonly string[]; readonly costs: readonly number[] };
  /** The `roomsSettings.percentageFee` of the categories that have one (`ids[i]` has `fees[i]`): a line that carries no fee takes the one of the deepest category of its path that has one. */
  readonly categoryFees: { readonly ids: readonly string[]; readonly fees: readonly number[] };
}

/** A catalog that gives no cost and no fee: every line keeps what it carries. */
export const NO_LINE_REFERENCE: LineReference = Object.freeze({ bundleCosts: { ids: [], costs: [] }, categoryFees: { ids: [], fees: [] } });

/** A cost of the line: a finite number, `null` for anything else and for 0 (a cost of 0 is no cost: the legacy showed "-" and a new product starts with 0). */
const costOrNull = (expr: Expr): Document => lets([['c', finiteOrNull(expr)]], { $cond: [{ $eq: ['$$c', 0] }, null, '$$c'] }) as Document;

/** The value of a parallel list (`keys[i]` has `values[i]`) for the text `$$<variable>`, `null` when it is not there. */
function lookup(keys: readonly string[], values: readonly number[], variable: string): Expr {
  return lets([['ix', { $indexOfArray: [{ $literal: [...keys] }, variable] }]], { $cond: [{ $gte: ['$$ix', 0] }, { $arrayElemAt: [{ $literal: [...values] }, '$$ix'] }, null] });
}

/**
 * The stages that read a sale and make it comparable: an allowlist projection, then the computed fields every measure and dimension reads.
 * This is the only place that interprets the fields of a sale; it does not depend on where the sales come from, so the summaries of step ST14 can reuse it.
 *
 * Fields computed on every sale: `_pid` (place id as text), `_tz`, `_start`, `_day` (accounting day), `_lh` (local hour), `_wd` (ISO weekday of the accounting day),
 * `_canceled`, `_parent`, `_normal` (neither canceled nor parent), `_doc` (`receipt`, `invoice`, `charge`, `quote`, `other`), `_ch` (`delivery`, `reservation`, `table`, `counter`),
 * the amounts (`_total`, `_revenue`, `_taxable`, ...), the refund sums (`_refAmount`: the returned lines at their value after the receipt discount, spread by `k`, plus the refunds that name no line, which lower every line in proportion through `f`) and `_lines`, the lines with `gross`, `qty`, `rev` (the value spread by the factor `k`), `net`, the costs and the margins.
 *
 * @param places The places of the perimeter (at least one).
 * @param reference The costs of the bundles and the fees of the categories read from the catalog (none by default: the lines keep what they carry).
 * @returns The stages, to put right after {@link sourceStages}.
 */
export function normalizationStages(places: readonly PlaceTiming[], reference: LineReference = NO_LINE_REFERENCE): Document[] {
  const refunds: Document = {
    $map: {
      input: { $filter: { input: { $cond: [{ $isArray: '$refund' }, '$refund', []] }, as: 'r', cond: { $and: [{ $eq: [{ $type: '$$r' }, 'object'] }, { $ne: ['$$r.canceled', true] }] } } },
      as: 'r',
      in: {
        pt: finite('$$r.returnedGoodsValue.priceTaxed'),
        tn: finite('$$r.returnedGoodsValue.totalNoTax'),
        tv: finite('$$r.returnedGoodsValue.taxValue'),
        goods: { $cond: [{ $isArray: '$$r.returnedGoods' }, '$$r.returnedGoods', []] },
      },
    },
  };
  const refundsNamingLines = (named: boolean): Document => ({
    $sum: { $map: { input: '$_refs', as: 'r', in: { $cond: [{ $eq: [{ $gt: [{ $size: '$$r.goods' }, 0] }, named] }, '$$r.pt', 0] } } },
  });
  const line: Expr = lets(
    [
      ['p', { $arrayElemAt: ['$_prods', '$$i'] }],
      ['qt', finite('$$p.qt')],
      ['taxedUnit', finite('$$p.price.taxed')],
      ['netUnit', finiteOrNull('$$p.price.price')],
      // The unit price with tax. Some lines (an invoice written by an integration) carry only the net price: when `taxed` is missing, 0 or not a number
      // and `price` is a number other than 0, the taxed price is `price x (1 + tax / 100)`. Every value of the line (gross, discount, tips, service, seats) reads this one.
      [
        'taxed',
        { $cond: [{ $and: [{ $eq: ['$$taxedUnit', 0] }, { $ne: ['$$netUnit', null] }, { $ne: ['$$netUnit', 0] }] }, { $multiply: ['$$netUnit', { $add: [1, { $divide: [finite('$$p.price.tax'), 100] }] }] }, '$$taxedUnit'] },
      ],
      ['disc', finite('$$p.price.discount')],
      ['code', text('$$p.code')],
      ['pid', { $arrayElemAt: ['$_pids', '$$i'] }],
      [
        'cats',
        {
          $map: {
            input: { $cond: [{ $isArray: '$$p.categories' }, '$$p.categories', []] },
            as: 'c',
            in: text({ $cond: [{ $eq: [{ $type: '$$c' }, 'object'] }, '$$c._id', '$$c'] }),
          },
        },
      ],
      ['ownAvg', costOrNull('$$p.lastAveragePrice.total.averagePrice')],
      ['ownFee', finiteOrNull('$$p.roomsSettings.percentageFee')],
    ],
    {
      i: '$$i',
      pid: '$$pid',
      code: '$$code',
      name: '$$p.name',
      qt: '$$qt',
      gross: lineGross('$$qt', '$$taxed', '$$disc'),
      ld: { $divide: [{ $multiply: ['$$qt', '$$taxed', '$$disc'] }, 100] },
      excl: { $in: ['$$code', [...EXCLUDED_LINE_CODES]] },
      ret: returnedOfLine,
      cats: '$$cats',
      dep: text('$$p.price.taxData.department'),
      ptype: text('$$p.type'),
      sentBy: text('$$p.sentBy'),
      rate: finite('$$p.price.tax'),
      // a free product (no id in the catalog: seats, tip, service, ...) is told apart for the departments
      free: { $eq: ['$$p.freeProduct', true] },
      // the cost of the line, else (a bundle that carries none) the cost of its components in the current catalog
      avg: reference.bundleCosts.ids.length === 0 ? '$$ownAvg' : { $cond: [{ $ne: ['$$ownAvg', null] }, '$$ownAvg', lookup(reference.bundleCosts.ids, reference.bundleCosts.costs, '$$pid')] },
      simple: costOrNull('$$p.simpleCost'),
      // the fee of the line, else the one of the deepest category of its path that has one (the path goes from the root to the leaf)
      fee:
        reference.categoryFees.ids.length === 0
          ? '$$ownFee'
          : {
              $cond: [
                { $ne: ['$$ownFee', null] },
                '$$ownFee',
                { $reduce: { input: '$$cats', initialValue: null, in: { $let: { vars: { fe: lookup(reference.categoryFees.ids, reference.categoryFees.fees, '$$this') }, in: { $cond: [{ $ne: ['$$fe', null] }, '$$fe', '$$value'] } } } } },
              ],
            },
    },
  );
  const spread: Expr = lets(
    [
      ['qty', { $subtract: ['$$l.qt', '$$l.ret'] }],
      // the quantity a part of a split bill counts: its share of the parent's
      ['sq', { $multiply: [{ $subtract: ['$$l.qt', '$$l.ret'] }, '$_share'] }],
      ['rev', { $cond: [{ $or: ['$$l.excl', { $eq: ['$$l.qt', 0] }] }, 0, { $multiply: ['$$l.gross', '$_k', '$_f', { $divide: ['$$qty', '$$l.qt'] }] }] }],
      ['net', { $divide: ['$$rev', { $add: [1, { $divide: ['$$l.rate', 100] }] }] }],
    ],
    {
      $mergeObjects: [
        '$$l',
        {
          qty: '$$sq',
          gross: { $multiply: ['$$l.gross', '$_share'] },
          rev: '$$rev',
          net: '$$net',
          avgc: { $cond: [{ $eq: ['$$l.avg', null] }, 0, { $multiply: ['$$sq', '$$l.avg'] }] },
          netA: { $cond: [{ $eq: ['$$l.avg', null] }, 0, '$$net'] },
          simc: { $cond: [{ $eq: ['$$l.simple', null] }, 0, { $multiply: ['$$sq', '$$l.simple'] }] },
          netS: { $cond: [{ $eq: ['$$l.simple', null] }, 0, '$$net'] },
          comm: { $cond: [{ $eq: ['$$l.fee', null] }, 0, { $divide: [{ $multiply: ['$$net', '$$l.fee'] }, 100] }] },
        },
      ],
    },
  );
  return [
    {
      $addFields: {
        _pid: text('$placeId'),
        // The id of the customer copied in the sale, as lowercase hex text: only an ObjectId or a text of 24 hex characters is an id; anything else (empty, other text, a number) is a copy without id.
        _cid: CUSTOMER_ID,
        _canceled: { $eq: ['$fiscalState', 'canceled'] },
        _parent: { $eq: ['$receiptType', 'partitioned'] },
        _normal: { $and: [{ $ne: ['$fiscalState', 'canceled'] }, { $ne: ['$receiptType', 'partitioned'] }] },
        _surcharge: { $eq: ['$adjustmentType', 'surcharge'] },
        _total: finite('$finalTotalCheckout'),
        _taxable: finite('$finalTotalTaxable'),
        _tax: finite('$finalTotalTax'),
        _cash: finite('$cashAmount'),
        _electronic: finite('$electronicAmount'),
        _cheque: finite('$chequeAmount'),
        _tickets: finite('$ticketsAmount'),
        _credit: finite('$paymentDiscountAmount'),
        _unpaid: finite('$unpaid'),
        _discount: finite('$discountValue'),
        _doc: {
          $switch: {
            branches: [
              { case: { $not: [{ $in: [{ $ifNull: ['$sType', false] }, [false]] }] }, then: 'quote' },
              { case: { $eq: ['$receiptType', 'receipt'] }, then: 'receipt' },
              { case: { $eq: ['$receiptType', 'invoice'] }, then: 'invoice' },
              { case: { $eq: ['$receiptType', 'charge'] }, then: 'charge' },
            ],
            default: 'other',
          },
        },
        _ch: {
          $switch: {
            branches: [
              { case: { $eq: [{ $type: '$delivery.date' }, 'date'] }, then: 'delivery' },
              { case: { $eq: [{ $type: '$reservation.date' }, 'date'] }, then: 'reservation' },
              { case: { $eq: [{ $type: '$table' }, 'object'] }, then: 'table' },
            ],
            default: 'counter',
          },
        },
        _prods: { $cond: [{ $isArray: '$products' }, '$products', []] },
        _refs: refunds,
      },
    },
    { $addFields: { _tz: perPlace(places, (place) => place.timezone), _start: perPlace(places, (place) => place.startMinutes) } },
    {
      $addFields: {
        _refRaw: { $sum: '$_refs.pt' },
        _refRawNoTax: { $sum: '$_refs.tn' },
        _refRawTax: { $sum: '$_refs.tv' },
        _refCount: { $size: '$_refs' },
        _rg: { $reduce: { input: '$_refs', initialValue: [], in: { $concatArrays: ['$$value', '$$this.goods'] } } },
        _pids: { $map: { input: '$_prods', as: 'p', in: text('$$p._id') } },
        _lh: { $hour: { date: '$date', timezone: '$_tz' } },
        _lm: { $minute: { date: '$date', timezone: '$_tz' } },
        _anomaly: {
          $gt: [{ $abs: { $subtract: ['$_total', { $add: ['$_cash', '$_electronic', '$_cheque', '$_tickets', '$_credit', '$_unpaid'] }] } }, PAYMENT_TOLERANCE],
        },
      },
    },
    {
      $addFields: {
        _day: ACCOUNTING_DAY,
        _lines: { $map: { input: { $range: [0, { $size: '$_prods' }] }, as: 'i', in: line } },
      },
    },
    {
      $addFields: {
        _wd: ISO_WEEKDAY,
        _sumGross: { $sum: { $map: { input: '$_lines', as: 'l', in: { $cond: ['$$l.excl', 0, '$$l.gross'] } } } },
        // A part of a split bill counts its share of the bill's tips, service and discounts; its covers are counted whole on the parent
        // (decision of the user of 2026-11-30: the people served, not a share), so a linked part has none.
        _lineDisc: { $multiply: [{ $sum: '$_lines.ld' }, '$_share'] },
        _discLines: { $multiply: [sumLines(LINE_CODES.discount, { $abs: '$$l.gross' }), '$_share'] },
        _covers: { $cond: ['$_linked', 0, sumLines(LINE_CODES.seats, '$$l.qt')] },
        _hasCovers: { $gt: [sumLines(LINE_CODES.seats, '$$l.qt'), 0] },
        _coversAmount: { $multiply: [sumLines(LINE_CODES.seats, '$$l.gross'), '$_share'] },
        _tips: { $multiply: [sumLines(LINE_CODES.tip, '$$l.gross'), '$_share'] },
        _tipsCount: { $multiply: [sumLines(LINE_CODES.tip, '$$l.qt'), '$_share'] },
        _service: { $multiply: [sumLines(LINE_CODES.service, '$$l.gross'), '$_share'] },
      },
    },
    { $addFields: { _k: { $cond: [{ $eq: ['$_sumGross', 0] }, 1, { $divide: ['$_total', '$_sumGross'] }] } } },
    {
      // A refund that names its lines is worth what those lines were sold for after the receipt discount (spread by `k`). A refund that names no
      // line (or none of the lines of the sale) is an amount: it lowers every line in proportion (`f`). So the revenue of the sales always equals
      // the sum of the line revenue.
      $addFields: {
        _refLines: { $sum: { $map: { input: '$_lines', as: 'l', in: { $cond: [{ $or: ['$$l.excl', { $eq: ['$$l.qt', 0] }] }, 0, { $multiply: ['$$l.gross', '$_k', { $divide: ['$$l.ret', '$$l.qt'] }] }] } } } },
        _refNamed: { $gt: [{ $sum: { $map: { input: '$_lines', as: 'l', in: { $cond: ['$$l.excl', 0, '$$l.ret'] } } } }, 0] },
      },
    },
    {
      $addFields: {
        _refLines: { $cond: ['$_refNamed', '$_refLines', 0] },
        _refAmount: { $add: [{ $cond: ['$_refNamed', '$_refLines', 0] }, { $cond: ['$_refNamed', refundsNamingLines(false), '$_refRaw'] }] },
      },
    },
    {
      $addFields: {
        _f: lets([['base', { $subtract: ['$_total', '$_refLines'] }]], { $cond: [{ $lte: ['$$base', 0] }, 1, { $divide: [{ $subtract: ['$_total', '$_refAmount'] }, '$$base'] }] }),
      },
    },
    { $addFields: { _lines: { $map: { input: '$_lines', as: 'l', in: spread } } } },
    {
      $addFields: {
        _revenue: { $subtract: ['$_total', '$_refAmount'] },
        // Taxable and tax of the refunds follow the same scaling, keeping the split recorded in the refund.
        _refNoTax: { $cond: [{ $eq: ['$_refRaw', 0] }, '$_refRawNoTax', { $multiply: ['$_refRawNoTax', { $divide: ['$_refAmount', '$_refRaw'] }] }] },
        _refTax: { $cond: [{ $eq: ['$_refRaw', 0] }, '$_refRawTax', { $multiply: ['$_refRawTax', { $divide: ['$_refAmount', '$_refRaw'] }] }] },
      },
    },
    {
      // Safety net: the lines of a sale always add up to its revenue. A sale that has money but nothing to spread it over (no line with a value, or a sum that is not
      // a number) gets ONE line, `000-unallocated`: no product, no category, no quantity, no costs, no commission; its revenue and net are the revenue of the sale.
      $addFields: {
        _lines: {
          $cond: [
            { $and: ['$_normal', { $ne: ['$_total', 0] }, { $not: [{ $and: [{ $gt: ['$_sumGross', -Infinity] }, { $lt: ['$_sumGross', Infinity] }, { $ne: ['$_sumGross', 0] }] }] }] },
            { $concatArrays: ['$_lines', [UNALLOCATED_LINE]] },
            '$_lines',
          ],
        },
      },
    },
    { $project: { products: 0, _prods: 0, _pids: 0, _rg: 0, _refs: 0, _refRaw: 0, _refRawNoTax: 0, _refRawTax: 0, _refLines: 0, _refNamed: 0, _f: 0, _share: 0, _linked: 0 } },
  ];
}

/** Type of the electronic document (`fattura_elettronica.tipo`) of the deferred invoice, the one that gathers unpaid sales. */
export const DEFERRED_INVOICE_TYPE = 'TD24';

/**
 * The only fields of a fiscal document that leave the first stage (an allowlist): never the XML, the company or the counterpart copies, the records.
 * A document carries no fiscal or canceled flag of its own (the backend writes none, and never makes one for a sale that is not fiscal), so the documents
 * of a place and a period are all counted.
 */
export const DOCUMENT_PROJECTION: Readonly<Record<string, 1>> = Object.freeze({
  type: 1,
  placeId: 1,
  companyId: 1,
  date: 1,
  total: 1,
  'fattura_elettronica.tipo': 1,
  // Of the XML of an invoice ONLY the method and the amount of each payment: never the IBAN, the bank, the counterpart or anything else.
  'XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ModalitaPagamento': 1,
  'XML.FatturaElettronicaBody.DatiPagamento.DettaglioPagamento.ImportoPagamento': 1,
});

/** A value as a list: a list as it is, an object as a list of one, anything else (missing, text) as an empty list. */
const asList = (expr: Expr): Document => ({ $cond: [{ $isArray: expr }, expr, { $cond: [{ $eq: [{ $type: expr }, 'object'] }, [expr], []] }] });

/** Code of a payment method (`MP01`...`MP23` and any other `MPxx`) and of a document type (`TD01`...): anything else is not a code. */
const PAYMENT_METHOD_PATTERN = '^MP[0-9]{2}\\z';
const DOCUMENT_TYPE_PATTERN = '^TD[0-9]{2}\\z';

/** The text if it is a code of the pattern, else `null` (so nothing but a code ever leaves the document). */
const codeOf = (expr: Expr, pattern: string): Expr => lets([['t', text(expr)]], { $cond: [{ $and: [{ $eq: [{ $type: '$$t' }, 'string'] }, { $regexMatch: { input: '$$t', regex: pattern } }] }, '$$t', null] });

/**
 * The payment entries of an invoice, `{ m, a, n }` (method, amount, count): one per `DettaglioPagamento`, read from the projected XML where `FatturaElettronicaBody`,
 * `DatiPagamento` and `DettaglioPagamento` may each be an object or a list (older data). `m` is the `MPxx` code or `null`; `a` the amount (a text in the XML, `0` when it is not a finite number).
 * An invoice with no entry gives ONE, `{ m: null, a: |total|, n: 1 }`, so its total is not lost. Any other document gives none.
 */
const PAYMENT_ENTRIES: Document = {
  $let: {
    vars: {
      entries: {
        $reduce: {
          input: asList('$XML.FatturaElettronicaBody'),
          initialValue: [],
          in: {
            $concatArrays: [
              '$$value',
              {
                $reduce: {
                  input: asList('$$this.DatiPagamento'),
                  initialValue: [],
                  in: {
                    $concatArrays: [
                      '$$value',
                      {
                        $map: {
                          input: { $filter: { input: asList('$$this.DettaglioPagamento'), as: 'e', cond: { $eq: [{ $type: '$$e' }, 'object'] } } },
                          as: 'e',
                          in: { m: codeOf('$$e.ModalitaPagamento', PAYMENT_METHOD_PATTERN), a: finite({ $convert: { input: '$$e.ImportoPagamento', to: 'double', onError: 0, onNull: 0 } }), n: 1 },
                        },
                      },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    },
    in: {
      $cond: [
        { $ne: ['$type', 'invoice'] },
        [],
        { $cond: [{ $gt: [{ $size: '$$entries' }, 0] }, '$$entries', [{ m: null, a: { $abs: '$_total' }, n: 1 }]] },
      ],
    },
  },
};

/** The stages that give a document its timing: the zone and start of the day of the place, the local hour and minute, the accounting day and its ISO weekday (they read `$_pid` and `$date`). */
function timingStages(places: readonly PlaceTiming[]): Document[] {
  return [
    { $addFields: { _tz: perPlace(places, (place) => place.timezone), _start: perPlace(places, (place) => place.startMinutes) } },
    { $addFields: { _lh: { $hour: { date: '$date', timezone: '$_tz' } }, _lm: { $minute: { date: '$date', timezone: '$_tz' } } } },
    { $addFields: { _day: ACCOUNTING_DAY } },
    { $addFields: { _wd: ISO_WEEKDAY } },
  ];
}

/**
 * The stages that make the fiscal documents comparable, like {@link normalizationStages} does for the sales: the same accounting day, local hour and
 * ISO weekday of the place, so documents and sales fall on the same days.
 *
 * Fields computed: `_pid`, `_total` (a finite number), `_deferred` (an invoice of type `TD24`), `_dt` (the `TDxx` type of an electronic invoice, `null` otherwise),
 * `_pe` (the payment entries of an invoice, see {@link PAYMENT_ENTRIES}), `_tz`, `_start`, `_lh`, `_lm`, `_day`, `_wd`.
 *
 * @param places The places of the perimeter (at least one).
 * @returns The stages, to put right after the allowlist projection of the documents.
 */
export function documentNormalizationStages(places: readonly PlaceTiming[]): Document[] {
  return [
    {
      $addFields: {
        _pid: text('$placeId'),
        _total: finite('$total'),
        _deferred: { $and: [{ $eq: ['$type', 'invoice'] }, { $eq: ['$fattura_elettronica.tipo', DEFERRED_INVOICE_TYPE] }] },
        _dt: codeOf('$fattura_elettronica.tipo', DOCUMENT_TYPE_PATTERN),
      },
    },
    { $addFields: { _pe: PAYMENT_ENTRIES } },
    // the XML has given what it had to give
    { $project: { XML: 0 } },
    ...timingStages(places),
  ];
}

/** Longest `winProduct` value kept, in characters: the value is whatever the winning holds as product id, and only a real id is ever named. */
export const WIN_PRODUCT_CHARS = 64;

/** The only fields of a winning of a game (`pos_gameswin`) that leave the first stage: an allowlist, never the `_id` or anything else the document holds. */
export const WIN_PROJECTION: Readonly<Record<string, 0 | 1>> = Object.freeze({ _id: 0, placeId: 1, productId: 1, amount: 1, date: 1 });

/**
 * The stages that make the winnings of the games comparable, like {@link documentNormalizationStages} does for the documents: the same accounting day,
 * local hour and ISO weekday of the place.
 *
 * Fields computed: `_pid`, `_wamount` (a finite number), `_wpid` (the product id as text, `null` when the winning names none or an empty one), `companyId` (the one of the place:
 * the winnings carry none), `_tz`, `_start`, `_lh`, `_lm`, `_day`, `_wd`.
 *
 * @param places The places of the perimeter (at least one), with their company.
 * @returns The stages, to put right after the allowlist projection of the winnings.
 */
export function winNormalizationStages(places: readonly PlaceTiming[]): Document[] {
  return [
    { $addFields: { _pid: text('$placeId'), _wamount: finite('$amount'), _wpid: lets([['p', text('$productId')]], { $cond: [{ $in: ['$$p', [null, '']] }, null, { $substrCP: ['$$p', 0, WIN_PRODUCT_CHARS] }] }) } },
    companyOfPlaceStage(places),
    ...timingStages(places),
  ];
}

/** The stage that gives a record that carries no company (a winning, a log) the one of its place. */
function companyOfPlaceStage(places: readonly PlaceTiming[]): Document {
  return { $addFields: { companyId: lets([['c', perPlace(places, (place) => place.companyId ?? '')]], { $cond: [{ $eq: ['$$c', ''] }, null, '$$c'] }) } };
}

/**
 * The only fields of a log of the rooms (`logs_rooms`) that leave the first stage: an allowlist, never the rest of the checkout, the products, the names or the devices.
 * `_lanysent` is computed IN the same stage (the checkout's products array is read, never projected out of it): whether any product of the checkout had been sent.
 */
export const LOG_PROJECTION: Readonly<Record<string, unknown>> = Object.freeze({
  _id: 0,
  placeId: 1,
  date: 1,
  userId: 1,
  'log.operation': 1,
  'log.product.qt': 1,
  'log.product.price.taxed': 1,
  'log.product.sent': 1,
  'log.checkout.finalTotalCheckout': 1,
  'log.checkout.finalTotalCheckoutWithoutDiscount': 1,
  'log.checkout.table.status': 1,
  _lanysent: {
    $anyElementTrue: [
      {
        $map: {
          input: { $let: { vars: { sent: '$log.checkout.products.sent' }, in: { $cond: [{ $isArray: '$$sent' }, '$$sent', []] } } },
          as: 's',
          in: { $eq: ['$$s', true] },
        },
      },
    ],
  },
});

/**
 * The stages that make the logs of the rooms comparable, like {@link winNormalizationStages} does for the winnings: the same accounting day, local hour and
 * ISO weekday of the place, the company of the place and the numbers of the log as finite numbers (anything else is 0).
 *
 * Fields computed: `_pid`, `_lop` (the operation), `_lqty` and `_lprice` (quantity and unit price with tax of the product), `_lsent` (the product had been sent),
 * `_lfinal` and `_lwithout` (the total of the checkout and the one without its discount), `_lstatus` (status of the table), `companyId`, `_tz`, `_start`, `_lh`, `_lm`, `_day`, `_wd`.
 *
 * @param places The places of the perimeter (at least one), with their company.
 * @returns The stages, to put right after the allowlist projection of the logs.
 */
export function logNormalizationStages(places: readonly PlaceTiming[]): Document[] {
  return [
    {
      $addFields: {
        _pid: text('$placeId'),
        _lop: text('$log.operation'),
        _lqty: finite('$log.product.qt'),
        _lprice: finite('$log.product.price.taxed'),
        _lsent: { $eq: ['$log.product.sent', true] },
        _lfinal: finite('$log.checkout.finalTotalCheckout'),
        _lwithout: finite('$log.checkout.finalTotalCheckoutWithoutDiscount'),
        _lstatus: text('$log.checkout.table.status'),
      },
    },
    companyOfPlaceStage(places),
    ...timingStages(places),
  ];
}
