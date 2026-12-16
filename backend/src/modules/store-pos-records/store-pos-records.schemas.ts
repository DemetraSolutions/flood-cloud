import { INVALID, array, boolean, enumOf, isoDate, nullable, number, object, objectId, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer, Schema, ValidationContext } from '../../shared/validation/schema.ts';
import { CASH_DENOMINATIONS } from '../pos-records/pos-records.kinds.ts';

/**
 * The bodies of the closures, shifts and work shifts the server of a point of sale writes (`doc/Store-API.md`, step DOC10a). They are in the shape the legacy point of sale sends (names and types of its documents), reduced to an allowlist: every property that is not in the list is dropped
 * (the legacy till also sends `groupId`, `companyId`, `placeId`, `companyData` and `placeData`, which the server never reads: the group, the company and the point of sale are the ones of the store key), a key that is an operator or a path (`$…`, `a.b`) is refused, and every list, number and text has a bound.
 *
 * @module
 */

/** The largest body of a closure, a shift or a work shift: the legacy till sends, with the figures, copies of its company and of its place that are dropped. */
export const POS_RECORD_BODY_LIMIT = '256kb';

/** The most movements of the cash drawer a shift may carry. */
export const MAX_SHIFT_MOVEMENTS = 200;

/** The most tax details (one per rate and nature) a closure may carry in each of its three lists. */
export const MAX_TAX_DETAILS = 40;

/** The key of a request: the text the till made for the closure (`timestampId`) or for the shift (`shiftId`): 1–64 characters of letters, digits, `.`, `_`, `:` and `-`, never only dots (`.` and `..` are path segments every client collapses). */
export const RECORD_KEY_PATTERN = /^(?!\.+$)[A-Za-z0-9._:-]+$/;

/** The schema of the key of a request. */
export const recordKey = (): Schema<string, false> => string({ min: 1, max: 64, pattern: RECORD_KEY_PATTERN, normalize: false });

/** A short text of the record (a name, a description), possibly empty. */
const text = (max: number): Schema<string, false> => string({ min: 0, max, trim: true });

/** An amount of currency, or `null` for what the till left empty (read as `0`). */
const money = (): Schema<number | null, false> => nullable(number({ min: -1_000_000_000, max: 1_000_000_000 }));

/** A count (receipts, banknotes), or `null` for what the till left empty (read as `0`). */
const count = (): Schema<number | null, false> => nullable(number({ min: 0, max: 10_000_000 }));

/** The cash desk the record was made on, reduced to what identifies it: its id, its name, its serial number, its driver and its type. */
const deviceSettings = object(
  { id: optional(nullable(text(64))), name: optional(nullable(text(100))), serialNumber: optional(nullable(text(64))), driver: optional(nullable(text(64))), type: optional(nullable(text(32))) },
  { allowUnknown: true },
);

/** One line of the tax details of a closure: the rate, the nature of an exempt operation, the tax and the taxable amount, as the fiscal printer reported them. */
const taxDetail = object({ value: optional(nullable(number({ min: 0, max: 100 }))), natura: optional(nullable(text(8))), tax: optional(money()), taxable: optional(money()) }, { allowUnknown: true });

/** The tax details of a closure, at most {@link MAX_TAX_DETAILS}. */
const taxDetails = (): Schema<Infer<typeof taxDetail>[], true> => optional(array(taxDetail, { max: MAX_TAX_DETAILS }));

/**
 * The body of a closure (`POST /store-context/closures`). The company, the point of sale and the group are never read: they come from the store key. `timestampId` is the key of the request: the same body sent again gives back the closure the first one made, even days later. The names
 * of the legacy are kept (`refoundedReceiptsTotal`, `refoundedTaxDetails`).
 */
export const closureBody = object(
  {
    timestampId: recordKey(),
    date: isoDate(),
    userId: objectId(),
    settings: optional(deviceSettings),
    amount: number({ min: -1_000_000_000, max: 1_000_000_000 }),
    refoundedReceiptsTotal: optional(money()),
    canceledReceiptsNumber: optional(count()),
    canceledReceiptsTotal: optional(money()),
    receiptsNumber: optional(count()),
    receiptsTotal: optional(money()),
    taxDetails: taxDetails(),
    refoundedTaxDetails: taxDetails(),
    canceledTaxDetails: taxDetails(),
  },
  { allowUnknown: true },
);

/** The validated body of a closure. */
export type ClosureBody = Infer<typeof closureBody>;

/** One movement of the cash drawer of a shift: when, why, its type and its value. `print` says the till printed its receipt. */
const movement = object({ date: optional(nullable(isoDate())), description: optional(nullable(text(200))), type: enumOf(['entry', 'exit', 'other'] as const), value: money(), print: optional(boolean()) }, { allowUnknown: true });

/**
 * The cash counted by denomination as the till writes it: `{ '500': n, …, '0.01': n }`. A custom schema because the keys have a dot (`'0.5'`), which the plain object schema refuses as a path: here only the fifteen denominations are accepted, each with a count (or `null`, read as `0`), and
 * every other key is dropped.
 */
const cashDetails: Schema<Record<string, number | null>, true> = Object.freeze({
  optional: true as const,
  parse: (value: unknown, path: string, context: ValidationContext) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return context.report(path, 'type');
    }
    const counted: Record<string, number | null> = {};
    let valid = true;
    for (const denomination of CASH_DENOMINATIONS) {
      const raw = (value as Record<string, unknown>)[denomination];
      if (raw === undefined) {
        continue;
      }
      if (raw !== null && (typeof raw !== 'number' || !Number.isFinite(raw))) {
        valid = false;
        context.report(`${path}.${denomination.replace('.', '_')}`, 'type');
      } else if (raw !== null && (raw < 0 || raw > 10_000_000)) {
        valid = false;
        context.report(`${path}.${denomination.replace('.', '_')}`, raw < 0 ? 'minimum' : 'maximum');
      } else {
        counted[denomination] = raw;
      }
    }
    return valid ? counted : INVALID;
  },
});

/** What the rules between the dates of a shift or a work shift look at. */
interface Period {
  readonly start: Date;
  readonly end?: Date | null | undefined;
  readonly closed?: boolean | undefined;
}

/** The end of a period is not before its start. */
const endAfterStart = (value: Period): string[] => (value.end !== undefined && value.end !== null && value.end.getTime() < value.start.getTime() ? ['end'] : []);

/** A shift the till says is closed has an end. */
const closedHasEnd = (value: Period): string[] => (value.closed === true && (value.end === undefined || value.end === null) ? ['end'] : []);

/** Adds the rules between the dates to the schema of a shift (`withClosed`, which has the flag `closed`) or of a work shift. */
function withPeriodRules<T extends Period>(schema: Schema<T, false>, withClosed: boolean): Schema<T, false> {
  const ordered = refine(schema, endAfterStart, 'incorrect');
  return withClosed ? refine(ordered, closedHasEnd, 'required') : ordered;
}

/**
 * The body of a cash shift (`PUT /store-context/shifts/{shiftId}`). The id of the shift is the one of the path (a body `id` is accepted and must be the same). `closed` is what the till says; when it is absent the shift is closed exactly when it has an `end`. The company, the point of sale
 * and the group are never read: they come from the store key.
 */
export const shiftBody = withPeriodRules(
  object(
  {
    id: optional(nullable(recordKey())),
    start: isoDate(),
    end: optional(nullable(isoDate())),
    closed: optional(boolean()),
    userId: objectId(),
    settings: optional(deviceSettings),
    startCashFound: optional(money()),
    cashFound: optional(money()),
    endCashFound: optional(money()),
    cashDetails,
    details: optional(array(movement, { max: MAX_SHIFT_MOVEMENTS })),
  },
  { allowUnknown: true },
  ),
  true,
);

/** The validated body of a shift. */
export type ShiftBody = Infer<typeof shiftBody>;

/** The body of a work shift (`PUT /store-context/workshifts/{workshiftId}`): the period of a named work shift of the point of sale, open while `end` is `null`. */
export const workshiftBody = withPeriodRules(object({ id: optional(nullable(recordKey())), start: isoDate(), end: optional(nullable(isoDate())), name: optional(nullable(text(100))) }, { allowUnknown: true }), false);

/** The validated body of a work shift. */
export type WorkshiftBody = Infer<typeof workshiftBody>;
