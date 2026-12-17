import type { ObjectId } from 'mongodb';
import { array, integer, object, optional, refine } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { MAX_LOTS } from '../products/products.tracking.ts';
import type { StockLine } from '../stock/stock.resolve.ts';
import { roundStock } from '../stock/stock.resolve.ts';
import { distinctLots, lotShare, newLotOf, serialList } from '../warehouse/warehouse.schemas.ts';
import { trackedProblems } from '../warehouse/warehouse.tracking.ts';
import type { TrackedLine, TrackedProductView } from '../warehouse/warehouse.tracking.ts';
import type { CalcProduct } from './documents.calc.ts';
import { MAX_DOCUMENT_LINES } from './documents.limits.ts';

/**
 * What a document that loads the goods (a supplier order, a passive invoice) says of the lots and the serial numbers of a line (step LT3): the same fields a manual load has. Shared by the bodies of the two documents and by the checks and the lines of the warehouse they make.
 *
 * @module
 */

/** The fields that name the lots and the serial numbers of one line: existing lots, or a lot the line creates (a load), or serial numbers. */
export const lineTrackingFields = {
  lots: optional(refine(array(lotShare, { min: 1, max: MAX_LOTS }), distinctLots, 'incorrect')),
  newLot: optional(newLotOf),
  serials: optional(serialList(1)),
};

/** A line of a body of a document, with the position of the line it is about (the one the document keeps) and its lots and serial numbers. */
export const trackedLineBody = object({ index: integer({ min: 0, max: MAX_DOCUMENT_LINES - 1 }), ...lineTrackingFields });

/** The lines of a body that name lots and serial numbers: a position is named at most once. */
export const trackedLinesBody = () =>
  refine(
    array(trackedLineBody, { max: MAX_DOCUMENT_LINES }),
    (lines) => lines.flatMap((line, position) => (lines.findIndex((other) => other.index === line.index) === position ? [] : [`${String(position)}.index`])),
    'incorrect',
  );

/** What a line says of its lots and serial numbers, validated. */
export type LineTracking = Pick<Infer<typeof trackedLineBody>, 'lots' | 'newLot' | 'serials'>;

/** One line of a load (or of the unload of a credit note of a supplier) to judge: the product, the field names of the line in the request, its quantity in the unit it is written in and in load units, and what it says of lots and serial numbers. */
export interface TrackedEntry {
  readonly productId: ObjectId;
  /** The prefix of the field names of the line in the request (`lines.3.`, `matches.2.`). */
  readonly prefix: string;
  readonly side: 'load' | 'unload';
  /** The quantity in the unit the lots are written in (the unit of the line). */
  readonly quantity: number;
  /** The quantity in load units, as many as the serial numbers of a product tracked by serial number. */
  readonly loadQuantity: number;
  readonly tracking: LineTracking | undefined;
}

/** The quantity of a line in load units: the one it already has when it is written in them, else the quantity over the conversion ratio of the product (`1` when it is not usable). */
export function loadQuantityOf(product: CalcProduct | undefined, quantity: number, unit: StockLine['unit']): number {
  const ratio = product !== undefined && typeof product.conversionRatio === 'number' && Number.isFinite(product.conversionRatio) && product.conversionRatio > 0 ? product.conversionRatio : 1;
  return unit === 'load' ? quantity : roundStock(quantity / ratio);
}

/**
 * The problems of the lots and serial numbers of the lines of a document that moves the goods, found before anything is written: as for a manual load (`notTracked`, `lotRequired`, `serialsRequired`, `serialQuantity`), and lots that do not add up to the quantity of the line (`lots` `incorrect`).
 *
 * @param entries The lines.
 * @param products The products of the lines, as the calculation reads them, by hexadecimal id.
 * @param enabled Whether the group tracks lots and serial numbers.
 */
export function trackingProblems(entries: readonly TrackedEntry[], products: ReadonlyMap<string, CalcProduct>, enabled: boolean): ErrorDetail[] {
  const views = new Map<string, TrackedProductView>([...products].map(([id, product]) => [id, { id: product.id, inStock: product.warehouse, tracking: product.tracking }]));
  const lines: TrackedLine[] = entries.map((entry) => ({ productId: entry.productId, prefix: entry.prefix, side: entry.side, quantity: entry.loadQuantity, lots: entry.tracking?.lots, newLot: entry.tracking?.newLot, serials: entry.tracking?.serials }));
  const sums = entries.flatMap((entry): ErrorDetail[] => (entry.tracking?.lots !== undefined && roundStock(entry.tracking.lots.reduce((sum, lot) => sum + lot.quantity, 0)) !== roundStock(entry.quantity) ? [{ field: `${entry.prefix}lots`, issue: 'incorrect' }] : []));
  return [...trackedProblems(lines, views, enabled), ...sums];
}

/** The fields of a line of the warehouse a line of a document adds: its lots (as `lots`, in the unit of the line), the lot it creates and its serial numbers. */
export function trackingLineFields(tracking: LineTracking | undefined): Pick<StockLine, 'lots' | 'newLot' | 'serials'> {
  return {
    ...(tracking?.lots === undefined ? {} : { lots: tracking.lots.map((lot) => ({ lotId: lot.lotId.toHexString(), quantity: lot.quantity })) }),
    ...(tracking?.newLot === undefined ? {} : { newLot: { code: tracking.newLot.code, expiry: tracking.newLot.expiry ?? null } }),
    ...(tracking?.serials === undefined ? {} : { serials: [...tracking.serials] }),
  };
}

/**
 * The prefix of the field names of the line of a document a refusal of the warehouse is about: `lines.N.`, with N the position of the first line of the product in the document the user wrote.
 *
 * @param prepared What the document was prepared as: the calculated lines are in the order of the body.
 */
export function linePrefixOf(prepared: { readonly calculated: { readonly lines: readonly { readonly product: { readonly id: ObjectId } | null }[] } }): (productId: string) => string {
  return (productId) => `lines.${String(prepared.calculated.lines.findIndex((line) => line.product?.id.toHexString() === productId))}.`;
}
