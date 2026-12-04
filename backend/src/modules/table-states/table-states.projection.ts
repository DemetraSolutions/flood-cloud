import type { Document } from 'mongodb';

/** `$cond` that keeps a number the aggregation can add (not a text, a `NaN` or an infinity) and gives `0` for any other value. */
function finite(expression: string): Document {
  return {
    $let: {
      vars: { n: expression },
      in: { $cond: [{ $and: [{ $in: [{ $type: '$$n' }, ['double', 'int', 'long']] }, { $gt: ['$$n', -Infinity] }, { $lt: ['$$n', Infinity] }] }, '$$n', 0] },
    },
  };
}

/** The lines of a bill: `products`, or none when it is not a list. */
const LINES: Document = { $cond: [{ $isArray: '$products' }, '$products', []] };

/** The code of the line that holds the covers (the seats of a table). */
export const SEATS_CODE = '000-seats';

/** The code of the line that holds the service charge. */
export const SERVICE_CODE = '000-service';

/**
 * The covers of a bill, computed by the database so the lines never leave it: the sum of `qt` of the lines whose `code` is `000-seats` (a `qt` that is not a finite number counts as `0`, a list of lines that is not a list as no line).
 */
export const COVERS_EXPRESSION: Document = {
  $reduce: { input: LINES, initialValue: 0, in: { $add: ['$$value', { $cond: [{ $eq: ['$$this.code', SEATS_CODE] }, finite('$$this.qt'), 0] }] } },
};

/** The total of a bill (`finalTotalCheckout`) as a number the aggregation can add: `0` for anything that is not a finite number. */
export const TOTAL_EXPRESSION: Document = finite('$finalTotalCheckout');

/** How many subtables a bill has (`table.subtables`), `0` when it is not a list. */
const SUBTABLES_EXPRESSION: Document = { $cond: [{ $isArray: '$table.subtables' }, { $size: '$table.subtables' }, 0] };

/** What the rows of the list read of a bill, and nothing else: the place, the table, its state, the total and the two computed values (never the lines, the customer or the device). */
export const ROW_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  placeId: 1,
  'table.originalTable.id': 1,
  'table.originalTable.roomId': 1,
  'table.originalTable.name': 1,
  'table.originalTable.seats': 1,
  'table.status': 1,
  'table.startDate': 1,
  finalTotalCheckout: 1,
  savedTimestamp: 1,
  covers: COVERS_EXPRESSION,
  subtablesCount: SUBTABLES_EXPRESSION,
});

/**
 * What the detail of a bill reads besides the rows: the note, the operator, the name of the customer and, of each line, the code, the name, the quantity, the unit price, the exit, the state of sending and the modifiers (name, quantity and price).
 * Never the payments, the other data of the customer, the loyalty card, the delivery, the hotel, the reservation, the appointment, the device or `floodCloud`.
 */
export const DETAIL_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  ...ROW_PROJECTION,
  'table.note': 1,
  'table.userId': 1,
  customerType: 1,
  'customer.name': 1,
  'customer.surname': 1,
  'customer.companyName': 1,
  'products.code': 1,
  'products.name': 1,
  'products.qt': 1,
  'products.price.taxed': 1,
  'products.exit': 1,
  'products.sent': 1,
  'products.variant.status': 1,
  'products.selectedVariants.plus.name': 1,
  'products.selectedVariants.plus.qt': 1,
  'products.selectedVariants.plus.price.taxed': 1,
  'products.selectedVariants.minus.name': 1,
  'products.selectedVariants.minus.qt': 1,
  'products.selectedVariants.minus.price.taxed': 1,
  'products.selectedVariants.info.name': 1,
  'products.selectedVariants.info.qt': 1,
  'products.selectedVariants.info.price.taxed': 1,
});
