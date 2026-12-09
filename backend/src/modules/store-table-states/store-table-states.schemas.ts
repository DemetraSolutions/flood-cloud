import { looseIssueOf, looseObject, walkJson } from '../../shared/validation/loose-json.ts';
import type { LooseJsonLimits } from '../../shared/validation/loose-json.ts';
import { INVALID, integer, integerString, object, objectId, optional, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema, ValidationContext, ValidationIssue } from '../../shared/validation/schema.ts';
import { RESERVED_CHECKOUT_KEYS } from './store-table-states.allowlists.ts';
import { isPlainObject, reduceCheckout } from './store-table-states.reduce.ts';
import type { PlainObject } from './store-table-states.reduce.ts';

/** Largest body the write of a bill may have (`413` above it): above the largest bill seen in production (5.1 MB, the whole `device` of the point of sale included). */
export const TABLE_STATE_BODY_LIMIT = '8mb';

/** Most bills a page of the recovery holds. */
export const TABLE_STATES_MAX_LIMIT = 20;

/** The shape of the id of a table: lower case letters and digits (25 to 32 of them in production) and, for a subtable, the number of the subtable after a dash. */
export const TABLE_ID_PATTERN = /^[a-z0-9]{1,40}(-[0-9]{1,3})?$/;

/**
 * The limits of safety applied to the **whole** bill that is received, `device` and the fields that are dropped included, which are never stored: 15 levels (16 with the envelope of the body) and 400,000 values (the largest bill seen in production has
 * 313,000 with the `device`, the 99th percentile 39,000; at 8 MB the count of values is what bounds the work), JSON types, finite numbers, well-formed Unicode and no key that is an operator, a path, a NUL or a prototype name. No limit on the texts and lists
 * here: what is not kept is not judged.
 */
export const TABLE_STATE_RECEIVED_LIMITS: LooseJsonLimits = Object.freeze({ depth: 15, nodes: 400_000 });

/** The limits of what is **kept** of a bill (after the reduction): the same depth and count, texts of at most 1,000 characters and lists of at most 2,000 elements (the most lines seen in a bill is 1,334). */
export const TABLE_STATE_KEPT_LIMITS: LooseJsonLimits = Object.freeze({ depth: 15, nodes: 400_000, text: 1000, list: 2000 });

/** A bill after validation: the id of the table it says it belongs to and the reduced document (the keys of the allowlist, as they arrived). */
export interface ValidatedCheckout {
  readonly tableId: string;
  readonly document: Readonly<Record<string, unknown>>;
}

/** The id of a table in the path and in the bill. */
export const tableIdSchema = string({ min: 1, max: 44, pattern: TABLE_ID_PATTERN });

/** The path parameters of the routes of a table. */
export const tableIdParams = object({ tableId: tableIdSchema });

/** The query of the recovery: the page size (at most {@link TABLE_STATES_MAX_LIMIT}) and where the previous page ended. */
export const tableStatesQuery = object({ limit: optional(integerString({ min: 1, max: TABLE_STATES_MAX_LIMIT })), cursor: optional(objectId()) });

/** The validated query of the recovery. */
export type TableStatesQuery = Infer<typeof tableStatesQuery>;

const received = looseObject(TABLE_STATE_RECEIVED_LIMITS);

/** Checks the fields of the bill the backend reads, once it is known to be an object: `table.originalTable.id` (the table it belongs to), the lists and the customer. Returns the id of the table, or `INVALID` after reporting. */
function readTableId(checkout: PlainObject, path: string, context: ValidationContext): string | typeof INVALID {
  const table = checkout['table'];
  if (table === undefined) {
    return context.report(`${path}.table`, 'required');
  }
  if (!isPlainObject(table) || !isPlainObject(table['originalTable'])) {
    return context.report(`${path}.table`, 'type');
  }
  const id = table['originalTable']['id'];
  return typeof id === 'string' && TABLE_ID_PATTERN.test(id) ? id : context.report(`${path}.table.originalTable.id`, id === undefined ? 'required' : 'pattern');
}

/**
 * The bill of a table: it must be an object within {@link TABLE_STATE_RECEIVED_LIMITS}, without any of the keys only the server writes, with the table it belongs to (`table.originalTable.id`), a list for `products` and `returnedGoods` and an object or `null` for the
 * `customer`; it is then reduced to the allowlist and what is kept is judged against {@link TABLE_STATE_KEPT_LIMITS}. A problem is reported at the path of the field (`checkout.products`), never with the received value.
 */
export const checkoutSchema: Schema<ValidatedCheckout, false> = Object.freeze({
  optional: false as const,
  parse: ((value, path, context, depth) => {
    const checkout = received.parse(value, path, context, depth);
    if (checkout === INVALID) {
      return INVALID;
    }
    let valid = true;
    const reject = (field: string, issue: ValidationIssue): void => {
      valid = false;
      context.report(field, issue);
    };
    for (const key of RESERVED_CHECKOUT_KEYS) {
      if (Object.hasOwn(checkout, key)) {
        reject(`${path}.${key}`, 'notAllowed');
      }
    }
    for (const key of ['products', 'returnedGoods']) {
      if (checkout[key] !== undefined && !Array.isArray(checkout[key])) {
        reject(`${path}.${key}`, 'type');
      }
    }
    if (checkout['customer'] !== undefined && checkout['customer'] !== null && !isPlainObject(checkout['customer'])) {
      reject(`${path}.customer`, 'type');
    }
    const tableId = readTableId(checkout, path, context);
    if (!valid || tableId === INVALID) {
      return INVALID;
    }
    const document = reduceCheckout(checkout);
    const count = { nodes: 0 };
    for (const [key, member] of Object.entries(document)) {
      const problem = walkJson(member, 2, count, TABLE_STATE_KEPT_LIMITS);
      if (problem !== null) {
        reject(`${path}.${key}`, looseIssueOf(problem));
      }
    }
    return valid ? { tableId, document } : INVALID;
  }) as Schema<ValidatedCheckout, false>['parse'],
});

/** The body of the write of a bill: the instant the point of sale saved it (epoch milliseconds, the order of the writes of a table) and the bill. */
export const putTableStateBody = object({ savedAt: integer({ min: 1 }), checkout: checkoutSchema });

/** The validated body of the write of a bill. */
export type PutTableStateBody = Infer<typeof putTableStateBody>;
