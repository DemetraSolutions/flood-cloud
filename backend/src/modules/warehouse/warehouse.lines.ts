import type { StockLine } from '../stock/stock.resolve.ts';
import type { StockRecordDetail } from '../stock/stock.service.ts';
import type { ManualMovementLine } from './warehouse.schemas.ts';

/** Decimal digits a price is rounded to (the finest the line of a movement may have). */
const PRICE_DECIMALS = 8;

/**
 * The price after three discounts in cascade (each applies to what the previous left: 10% then 20% is 28% off, not 30%), rounded to eight decimals.
 *
 * @param price The unit price.
 * @param discounts The three discounts, in percent (0 to 100).
 * @returns The discounted price.
 * @example
 * discountedPriceOf(100, [10, 20, 0]); // 72
 */
export function discountedPriceOf(price: number, discounts: readonly [number, number, number]): number {
  const factor = discounts.reduce((product, discount) => product * (1 - discount / 100), 1);
  return Math.round(price * factor * 10 ** PRICE_DECIMALS) / 10 ** PRICE_DECIMALS;
}

/**
 * The lines the stock service moves for the lines of a manual movement: always in the unit of load, with the barcode that was read, whose `qtLoad` the stock reads from the catalog (never from the client), and the lots and serial numbers the line names.
 *
 * @param lines The validated lines.
 */
export function stockLinesOf(lines: readonly ManualMovementLine[]): StockLine[] {
  return lines.map((line) => ({
    productId: line.productId.toHexString(),
    quantity: line.quantity,
    unit: 'load',
    ...(line.barcode === undefined ? {} : { barcode: line.barcode }),
    ...(line.lots === undefined ? {} : { lots: line.lots.map((lot) => ({ lotId: lot.lotId.toHexString(), quantity: lot.quantity })) }),
    ...(line.newLot === undefined ? {} : { newLot: { code: line.newLot.code, expiry: line.newLot.expiry ?? null } }),
    ...(line.serials === undefined ? {} : { serials: line.serials }),
  }));
}

/**
 * What each line says of its product, for the record of the movement: the barcode, the supplier list, code and name, the price, the tax rate, the three discounts (none: `0`) and the price the server calculates after them.
 *
 * @param lines The validated lines.
 * @returns The detail of each product, by hexadecimal id.
 */
export function recordDetailsOf(lines: readonly ManualMovementLine[]): Map<string, StockRecordDetail> {
  return new Map(
    lines.map((line) => {
      const price = line.price ?? 0;
      const discounts = [line.discount1 ?? 0, line.discount2 ?? 0, line.discount3 ?? 0] as const;
      return [
        line.productId.toHexString(),
        {
          barcode: line.barcode ?? null,
          listId: line.supplierListId ?? null,
          supplierCode: line.supplierCode ?? null,
          supplierName: line.supplierName ?? null,
          price,
          tax: line.tax ?? 0,
          discount1: discounts[0],
          discount2: discounts[1],
          discount3: discounts[2],
          discountedPrice: discountedPriceOf(price, discounts),
        },
      ];
    }),
  );
}
