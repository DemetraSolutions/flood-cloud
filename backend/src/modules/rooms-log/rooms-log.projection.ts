import type { Document } from 'mongodb';

/** Most lines of a move of products a row shows. */
export const ROOMS_LOG_MAX_MOVED_PRODUCTS = 50;

/** The lines of a move of products (`log.products`), or none when it is not a list. */
const MOVED: Document = { $cond: [{ $isArray: '$log.products' }, '$log.products', []] };

/** The moved lines the row shows: at most {@link ROOMS_LOG_MAX_MOVED_PRODUCTS}, each reduced to its name and its quantity. */
export const MOVED_PRODUCTS_FIELD = 'movedProducts';

/** How many lines the move has, the shown ones included. */
export const MOVED_PRODUCTS_COUNT_FIELD = 'movedProductsCount';

/**
 * What a row of the rooms log reads of a log document, and nothing else: an allowlist, applied by the database right after the match, the sort and the limit, because the document holds the whole bill of the point of sale (up to some
 * megabytes, with the customer, the payments and the device). Of the bill it reads the table, its state, the totals and the discount; of the customer only the fields of his display name; of a line its name, quantity, price and sent
 * flag; of a move of products the table of each bill and, computed by the database, the first lines (name and quantity) with their count. Never the payments, the other data of the customer, the loyalty card, the device or the lines of a bill.
 */
export const ROOMS_LOG_PROJECTION: Readonly<Record<string, 1 | Document>> = Object.freeze({
  companyId: 1,
  placeId: 1,
  userId: 1,
  date: 1,
  'log.operation': 1,
  'log.message': 1,
  'log.modification': 1,
  'log.product.qt': 1,
  'log.product.name': 1,
  'log.product.sent': 1,
  'log.product.price.taxed': 1,
  'log.checkout.table.originalTable.id': 1,
  'log.checkout.table.originalTable.name': 1,
  'log.checkout.table.originalTable.roomId': 1,
  'log.checkout.table.status': 1,
  'log.checkout.finalTotalCheckout': 1,
  'log.checkout.finalTotalCheckoutWithoutDiscount': 1,
  'log.checkout.discountPercentage': 1,
  'log.checkout.discountValue': 1,
  'log.checkout.customerType': 1,
  'log.checkout.customer.name': 1,
  'log.checkout.customer.surname': 1,
  'log.checkout.customer.companyName': 1,
  'log.checkout.delivery.date': 1,
  'log.checkout.orderingSequentialNumber': 1,
  'log.fromCheckout.table.originalTable.id': 1,
  'log.fromCheckout.table.originalTable.name': 1,
  'log.fromCheckout.table.originalTable.roomId': 1,
  'log.toCheckout.table.originalTable.id': 1,
  'log.toCheckout.table.originalTable.name': 1,
  'log.toCheckout.table.originalTable.roomId': 1,
  'log.reservation.dateFrom': 1,
  'log.reservation.seats': 1,
  [MOVED_PRODUCTS_FIELD]: { $slice: [{ $map: { input: MOVED, as: 'line', in: { name: '$$line.name', qt: '$$line.qt' } } }, ROOMS_LOG_MAX_MOVED_PRODUCTS] },
  [MOVED_PRODUCTS_COUNT_FIELD]: { $size: MOVED },
});
