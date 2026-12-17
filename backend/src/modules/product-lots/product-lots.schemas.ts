import { boolean, nullable, object, objectId, optional, refine, string, transform } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import { hexId } from '../products/products.schemas.ts';
import { atLeastOne } from '../product-catalog/entity.schemas.ts';

/** Largest body of a write of a lot: a code, a date, a supplier and a barcode. */
export const LOT_BODY_LIMIT = '4kb';

const NO_CONTROL = /^[^\u0000-\u001F\u007F]*$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Path parameters of the routes on the lots of a product; the group was already verified by the route. */
export const lotsParams = object({ productId: objectId() }, { allowUnknown: true });

/** Path parameters of the routes on one lot. */
export const lotParams = object({ productId: objectId(), lotId: objectId() }, { allowUnknown: true });

/** The code of a lot: 1 to 50 characters, trimmed, no control character, in Unicode normal form C (so `é` typed as `e` plus an accent is the same code as the one letter). */
export const lotCode = () => transform(string({ min: 1, max: 50, trim: true, pattern: NO_CONTROL }), (value) => value.normalize('NFC'), 'format');

/** An expiry date: a calendar day (`YYYY-MM-DD`, an impossible one such as `2026-02-30` is a `format` problem), stored as a date at 00:00 UTC. */
export const expiryDay = () =>
  transform(
    string({ min: 10, max: 10, pattern: DAY }),
    (value) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : date;
    },
    'format',
  );

/** The barcode of a lot, as the barcodes of the product: 1 to 64 characters, no control character. */
const lotBarcode = () => string({ min: 1, max: 64, pattern: NO_CONTROL });

/** A barcode given and a barcode to generate in the same request are two answers to one question: `generateBarcode` is the one refused. */
const oneBarcodeSource = <T extends { readonly barcode?: string | null | undefined; readonly generateBarcode?: boolean | undefined }>(value: T): string[] => (value.barcode !== undefined && value.generateBarcode === true ? ['generateBarcode'] : []);

const fields = () => ({
  expiry: optional(nullable(expiryDay())),
  supplierId: optional(nullable(hexId())),
  barcode: optional(nullable(lotBarcode())),
  generateBarcode: optional(boolean()),
});

/** Body of `POST .../lots`: the code is required; `barcode` and `generateBarcode: true` exclude each other. */
export const createLotBody = refine(object({ code: lotCode(), ...fields() }), oneBarcodeSource, 'incorrect');

/** Validated body of the creation of a lot. */
export type CreateLotBody = Infer<typeof createLotBody>;

/** Body of `PATCH .../lots/{lotId}`: any of the fields, at least one; `barcode` `null` removes the barcode of the lot. */
export const patchLotBody = atLeastOne(refine(object({ code: optional(lotCode()), ...fields() }), oneBarcodeSource, 'incorrect'));

/** Validated body of the modification of a lot. */
export type PatchLotBody = Infer<typeof patchLotBody>;
