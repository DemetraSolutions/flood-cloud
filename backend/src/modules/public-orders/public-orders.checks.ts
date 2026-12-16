import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { instantOf } from '../products/products.pricing.ts';
import { productPlacesOf } from '../products/products.availability.ts';
import { isRecord, recordsOf, textOf } from '../groups/catalogs/kit.ts';
import { isOpenAt, serviceOf } from './public-orders.ordering.ts';
import type { PlaceOrdering } from './public-orders.ordering.ts';
import type { PublicOrderBody } from './public-orders.schemas.ts';
import type { PublicOrderType } from './public-orders.states.ts';

/** The earliest a delivery date may be: 5 minutes before now (the clocks of the integrator and of the server differ a little). */
export const DELIVERY_PAST_MS = 5 * 60_000;

/** The latest a delivery date may be: 30 days from now. */
export const DELIVERY_AHEAD_MS = 30 * 24 * 60 * 60_000;

/** An order that is to be prepared within this time (or at once) needs a server that was seen lately: 60 minutes. */
export const NEEDS_SERVER_WITHIN_MS = 60 * 60_000;

/** The reasons the business checks of an order give, as the `issue` of an `ErrorDetail` (plain texts: they are not the ones of the schemas). */
export const ORDER_ISSUES = Object.freeze({
  required: 'required',
  incorrect: 'incorrect',
  notAllowed: 'notAllowed',
  notFound: 'notFound',
  notAvailable: 'notAvailable',
  notOrderable: 'notOrderable',
  range: 'range',
  closed: 'closed',
  minimumOrder: 'minimumOrder',
});

const issue = (field: string, reason: keyof typeof ORDER_ISSUES): ErrorDetail => ({ field, issue: ORDER_ISSUES[reason] });

/** The kind of order a body asks for: the table when `tableId` is there, else the one `deliveryType` names; `null` when neither. */
export function typeOfBody(body: PublicOrderBody): PublicOrderType | null {
  return body.tableId != null ? 'table' : (body.deliveryType ?? null);
}

/** The value of a field the client may have sent as `null`, which means absent. */
const present = <T>(value: T | null | undefined): value is T => value !== null && value !== undefined;

/** The goods of an order in cents: every line by its quantity, with the extras (the modifiers `add`, by their quantity for each unit of the line). */
export function goodsOf(body: PublicOrderBody): number {
  return body.products.reduce((sum, line) => sum + line.quantity * (line.grossCents + (line.modifiers ?? []).reduce((extra, modifier) => extra + (modifier.type === 'add' ? modifier.quantity * modifier.grossCents : 0), 0)), 0);
}

/** What the customer must have for a delivery and for a pickup, as the paths the details name. */
function customerIssues(body: PublicOrderBody, type: 'delivery' | 'pickup'): ErrorDetail[] {
  const customer = body.customer ?? null;
  const address = customer?.address ?? null;
  return [
    ...(present(customer?.name) ? [] : [issue('customer.name', 'required')]),
    ...(present(customer?.telephone) ? [] : [issue('customer.telephone', 'required')]),
    ...(type === 'pickup' ? [] : address === null ? [issue('customer.address', 'required')] : [...(present(address.street) ? [] : [issue('customer.address.street', 'required')]), ...(present(address.city) ? [] : [issue('customer.address.city', 'required')])]),
  ];
}

/**
 * The checks of an order that need nothing but the body: the discriminant (`tableId` and `deliveryType`), what each kind of order must and must not have, the modifiers without a price, and the arithmetic (the total, the discount, the payments). It reports all it finds.
 *
 * @param body The validated body.
 */
export function structureIssues(body: PublicOrderBody): ErrorDetail[] {
  const type = typeOfBody(body);
  const issues: ErrorDetail[] = [];
  if (type === null) {
    issues.push(issue('deliveryType', 'required'));
  } else if (type === 'table') {
    issues.push(
      ...(present(body.deliveryType) ? [issue('deliveryType', 'notAllowed')] : []),
      ...(present(body.deliveryDate) ? [issue('deliveryDate', 'notAllowed')] : []),
      ...(present(body.customer?.address) ? [issue('customer.address', 'notAllowed')] : []),
      ...((body.shippingCents ?? 0) > 0 ? [issue('shippingCents', 'notAllowed')] : []),
    );
  } else {
    issues.push(...(present(body.seats) ? [issue('seats', 'notAllowed')] : []), ...customerIssues(body, type));
  }
  body.products.forEach((line, index) =>
    (line.modifiers ?? []).forEach((modifier, position) => {
      if (modifier.type !== 'add' && modifier.grossCents !== 0) {
        issues.push(issue(`products.${String(index)}.modifiers.${String(position)}.grossCents`, 'incorrect'));
      }
    }),
  );
  const goods = goodsOf(body);
  const discount = body.discountCents ?? 0;
  const total = goods + (body.shippingCents ?? 0) - discount;
  if (discount > goods) {
    issues.push(issue('discountCents', 'incorrect'));
  }
  if (body.totalCents !== total) {
    issues.push(issue('totalCents', 'incorrect'));
  }
  const payments = body.payments ?? [];
  if (payments.reduce((sum, payment) => sum + payment.amountCents, 0) > body.totalCents) {
    issues.push(issue('payments', 'incorrect'));
  }
  const seen = new Set<string>();
  payments.forEach((payment, index) => {
    if (seen.has(payment.id)) {
      issues.push(issue(`payments.${String(index)}.id`, 'incorrect'));
    }
    seen.add(payment.id);
  });
  return issues;
}

/** The result of the checks that need the place. */
export interface PlaceChecks {
  readonly issues: readonly ErrorDetail[];
  /** The price list the order is priced with: the one the order names, else the one of its service (of its room, for a table); `null` for none. */
  readonly priceListId: string | null;
  /** The instant the order is for: its date, or now. */
  readonly usefulMs: number;
}

/**
 * The checks of an order that need the rules of its place: the delivery date (the range, then the hours), the table, the price list and the minimum order. They are the same rules the description of the ordering shows.
 *
 * @param body The validated body.
 * @param type The kind of order.
 * @param ordering The rules of the place.
 * @param nowMs The current instant.
 */
export function placeChecks(body: PublicOrderBody, type: PublicOrderType, ordering: PlaceOrdering, nowMs: number): PlaceChecks {
  const issues: ErrorDetail[] = [];
  const dateMs = body.deliveryDate?.getTime() ?? null;
  if (dateMs !== null && (dateMs < nowMs - DELIVERY_PAST_MS || dateMs > nowMs + DELIVERY_AHEAD_MS)) {
    issues.push(issue('deliveryDate', 'range'));
  } else if (type !== 'table' && !isOpenAt(ordering, dateMs ?? nowMs)) {
    // The hours are the ones of the delivery and of the take away: a guest at a table is in the place already.
    issues.push(issue('deliveryDate', 'closed'));
  }
  let serviceList = serviceOf(ordering, type).priceListId;
  if (type === 'table') {
    const room = ordering.table.rooms.find((candidate) => candidate.tables.some((table) => table.id === body.tableId));
    if (room === undefined) {
      issues.push(issue('tableId', 'notFound'));
    } else {
      serviceList = room.priceListId;
    }
  }
  if (present(body.priceListId) && body.priceListId !== serviceList && !ordering.priceListIds.includes(body.priceListId)) {
    issues.push(issue('priceListId', 'notAvailable'));
  }
  const minimum = type === 'table' ? null : ordering[type].minimumCents;
  if (minimum !== null && goodsOf(body) < minimum) {
    issues.push(issue('totalCents', 'minimumOrder'));
  }
  return { issues, priceListId: body.priceListId ?? serviceList, usefulMs: dateMs ?? nowMs };
}

/** The ids a stored list holds, as hexadecimal text: the `ObjectId`s and the hexadecimal texts the legacy also wrote. */
function hexIdsOf(raw: unknown): Set<string> {
  return new Set((Array.isArray(raw) ? (raw as unknown[]) : []).flatMap((item) => (item instanceof ObjectId ? [item.toHexString()] : typeof item === 'string' && /^[0-9a-f]{24}$/.test(item) ? [item] : [])));
}

/** Whether a product may be ordered at a place now: it exists, is not in the trash, is active, is published for the orders of Flood, is inside its period of validity and is sold at the place. */
function orderable(product: Document | undefined, placeHex: string, nowMs: number): product is Document {
  if (product === undefined || product['trash'] === true || product['status'] !== true || !isRecord(product['integrations']) || product['integrations']['floodOrders'] !== true) {
    return false;
  }
  const start = instantOf(product['startDate']);
  const end = instantOf(product['endDate']);
  const places = productPlacesOf(product['placesAvailability']);
  return (start === null || nowMs >= Date.parse(start)) && (end === null || nowMs <= Date.parse(end)) && (places.length === 0 || places.entries.some((entry) => entry.placeId === placeHex));
}

const isModifier = (product: Document): boolean => isRecord(product['variant']) && product['variant']['status'] === true;

/** Whether a product is composable (a menu or with choices of modifiers): the format of the order cannot carry the choices. */
const composable = (product: Document): boolean => recordsOf(product['selectableBundleProducts']).length > 0 || recordsOf(product['selectableVariantsBundleProducts']).length > 0;

/** Whether a modifier may be chosen on a product: given by the product itself (required, optional or by category of modifiers), or by one of its categories and not excluded. */
function allowedOn(modifier: Document, modifierHex: string, product: Document, categories: ReadonlyMap<string, Document>): boolean {
  const modifierCategories = hexIdsOf(modifier['categories']);
  const overlaps = (ids: Set<string>): boolean => [...ids].some((id) => modifierCategories.has(id));
  if (hexIdsOf(product['variantsRequired']).has(modifierHex) || hexIdsOf(product['variants']).has(modifierHex) || overlaps(hexIdsOf(product['variantsCategories']))) {
    return true;
  }
  const given = [...hexIdsOf(product['categories'])].some((id) => {
    const category = categories.get(id);
    return category !== undefined && (hexIdsOf(category['variants']).has(modifierHex) || overlaps(hexIdsOf(category['variantsCategories'])));
  });
  return given && !hexIdsOf(product['variantsExcluded']).has(modifierHex);
}

/** The kinds of change a modifier of each stored type accepts: `p` an extra, `m` a removal, `pm` both, `i` an information; any other value or none accepts all. */
const KINDS_OF: Readonly<Record<string, readonly string[]>> = Object.freeze({ p: ['add'], m: ['remove'], pm: ['add', 'remove'], i: ['info'] });

/**
 * The checks of the products and the modifiers of an order against the documents read: every line exists, is orderable at the place, is not a modifier and is not composable; every modifier is orderable, is a modifier, is allowed on its product and has a kind its type accepts.
 * It reports all it finds, with the path of the field.
 *
 * @param body The validated body.
 * @param placeId The point of sale.
 * @param products The documents of the products and of the modifiers by id in hexadecimal.
 * @param categories The documents of the categories of the products by id in hexadecimal.
 * @param nowMs The current instant.
 */
export function catalogIssues(body: PublicOrderBody, placeId: ObjectId, products: ReadonlyMap<string, Document>, categories: ReadonlyMap<string, Document>, nowMs: number): ErrorDetail[] {
  const placeHex = placeId.toHexString();
  const issues: ErrorDetail[] = [];
  body.products.forEach((line, index) => {
    const path = `products.${String(index)}`;
    const product = products.get(line.productId.toHexString());
    const lineOk = orderable(product, placeHex, nowMs) && !isModifier(product);
    if (!lineOk) {
      issues.push(issue(`${path}.productId`, 'notAvailable'));
    } else if (composable(product)) {
      issues.push(issue(`${path}.productId`, 'notOrderable'));
    }
    (line.modifiers ?? []).forEach((modifier, position) => {
      const modifierPath = `${path}.modifiers.${String(position)}`;
      const hex = modifier.productId.toHexString();
      const stored = products.get(hex);
      if (!orderable(stored, placeHex, nowMs) || !isModifier(stored)) {
        issues.push(issue(`${modifierPath}.productId`, 'notAvailable'));
        return;
      }
      if (lineOk && !allowedOn(stored, hex, product, categories)) {
        issues.push(issue(`${modifierPath}.productId`, 'notAllowed'));
      }
      const kinds = KINDS_OF[textOf((stored['variant'] as Document)['type']) ?? ''];
      if (kinds !== undefined && !kinds.includes(modifier.type)) {
        issues.push(issue(`${modifierPath}.type`, 'incorrect'));
      }
    });
  });
  return issues;
}
