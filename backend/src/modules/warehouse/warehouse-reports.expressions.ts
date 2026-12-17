import type { Document, Filter, ObjectId } from 'mongodb';
import { localizedName } from '../../db/localized-name.ts';
import { containsExpression } from '../../shared/http/search-rank.ts';
import { escapeRegExp } from '../../shared/http/list.ts';
import type { ListConfig } from '../../shared/http/list.ts';
import { either } from '../sales/sales.filters.ts';
import type { StockFilters } from './warehouse-reports.schemas.ts';

/** The cost fields of a product (`lastAveragePrice.total`) a stock can be valued at. */
export const VALUATION_FIELDS = Object.freeze({ weighted: 'weightedAveragePrice', average: 'averagePrice', last: 'lastPrice' } as const);

/** `true` for a number that is neither `NaN` nor infinite (a historical stock may be `NaN`): the aggregation never adds anything else. */
const finite = (expression: unknown): Document => ({ $and: [{ $isNumber: expression }, { $gt: [expression, -1e308] }, { $lt: [expression, 1e308] }] });

/** The stored path of the entry of a storage of a place in the stock of a product: `quantity.__<placeId>.__<storageId>`. */
export function stockPath(placeId: ObjectId, storageId: ObjectId): string {
  return `quantity.__${placeId.toHexString()}.__${storageId.toHexString()}`;
}

/** The entry of the storage in the stock of the product, as an aggregation expression (the keys are literals made of validated ids, never of anything the client sent as text). */
const entryOf = (placeId: ObjectId, storageId: ObjectId): Document => ({
  $getField: { field: { $literal: `__${storageId.toHexString()}` }, input: { $getField: { field: { $literal: `__${placeId.toHexString()}` }, input: '$quantity' } } },
});

/**
 * The stock a product has in a storage, in the unit of load, as an aggregation expression: `0` for a product that was never moved there (no entry), the stored number, or `null` when the stored value is not a finite number (a historical `NaN`, a text): such a stock
 * is an anomaly, shown as such and never added to anything.
 *
 * @param placeId The point of sale.
 * @param storageId The storage.
 */
export function quantityExpression(placeId: ObjectId, storageId: ObjectId): Document {
  const raw: Document = { $getField: { field: { $literal: 'value' }, input: entryOf(placeId, storageId) } };
  return { $let: { vars: { raw }, in: { $cond: [{ $in: [{ $type: '$$raw' }, ['missing', 'null']] }, 0, { $cond: [finite('$$raw'), '$$raw', null] }] } } };
}

/** The minimum stock of the product in the storage as an aggregation expression: the stored number, `null` when there is none or it is not a finite number. */
function minimumExpression(placeId: ObjectId, storageId: ObjectId): Document {
  const raw: Document = { $getField: { field: { $literal: 'min' }, input: entryOf(placeId, storageId) } };
  return { $let: { vars: { raw }, in: { $cond: [finite('$$raw'), '$$raw', null] } } };
}

/** The ratio between the unit of load and the unit of sale of the product (`measureConversionRatio`), `1` when it is not a finite number greater than zero. */
const RATIO: Document = { $cond: [{ $and: [finite('$measureConversionRatio'), { $gt: ['$measureConversionRatio', 0] }] }, '$measureConversionRatio', 1] };

/** The unit cost of the product for a valuation, in the unit of load: the stored number, `0` when it is not a finite one. */
function costExpression(valuation: keyof typeof VALUATION_FIELDS): Document {
  const path = `$lastAveragePrice.total.${VALUATION_FIELDS[valuation]}`;
  return { $cond: [finite(path), path, 0] };
}

/**
 * The condition on the stock of the products a `quantity` filter stands for, `null` for `all`. A product whose stock is an anomaly (not a number) meets none of them, so it is only listed by `all`.
 *
 * @param kind The filter.
 * @param placeId The point of sale.
 * @param storageId The storage.
 */
export function quantityCondition(kind: NonNullable<StockFilters['quantity']>, placeId: ObjectId, storageId: ObjectId): Filter<Document> | null {
  const test: Record<Exclude<typeof kind, 'all'>, Document> = {
    positive: { $gt: ['$$qty', 0] },
    negative: { $lt: ['$$qty', 0] },
    zero: { $eq: ['$$qty', 0] },
    nonNegative: { $gte: ['$$qty', 0] },
    belowMin: { $and: [{ $ne: ['$$min', null] }, { $lt: ['$$qty', '$$min'] }] },
  };
  if (kind === 'all') {
    return null;
  }
  return { $expr: { $let: { vars: { qty: quantityExpression(placeId, storageId), min: minimumExpression(placeId, storageId) }, in: { $and: [{ $ne: ['$$qty', null] }, test[kind]] } } } };
}

/** The title of a product in a language, `''` for none: what the search and the order of the products look at. */
export const titleExpression = (language: string): Document => ({ $ifNull: [localizedName(language), ''] });

/**
 * The conditions that choose the products of a report: not in the trash, kept in the warehouse, of a category and matching a search text (name containing it, code starting with it, or the barcode equal to it), each one only when asked for.
 *
 * @param filters The category and the text.
 * @param language The language the names are searched in.
 */
export function productConditions(filters: { readonly categoryId?: ObjectId | undefined; readonly q?: string | undefined }, language: string): Filter<Document>[] {
  const conditions: Filter<Document>[] = [{ trash: { $ne: true }, 'availability.warehouse': true }];
  if (filters.categoryId !== undefined) {
    conditions.push({ categories: either(filters.categoryId) });
  }
  if (filters.q !== undefined) {
    conditions.push({ $or: [containsExpression(titleExpression(language), filters.q), { code: { $regex: `^${escapeRegExp(filters.q)}`, $options: 'i' } }, { 'barcode.value': filters.q }] });
  }
  return conditions;
}

/** The list configuration of the products of a report: ordered by their name in the language of the caller (then by id), with the cursor of the lists. */
export function productsListConfig(language: string): ListConfig {
  return { sorts: { name: { field: 'name', kind: 'string', expression: localizedName(language) } }, defaultSort: 'name', searchFields: [] };
}

/** The fields of a product a row of the current stock shows (the entry of the storage as `value`, `min` and `max`, the costs and the title in the language of the caller). */
export function stockProjection(placeId: ObjectId, storageId: ObjectId, language: string): Record<string, 1 | Document> {
  const path = stockPath(placeId, storageId);
  return {
    code: 1,
    'barcode.value': 1,
    'barcode.lotId': 1,
    measureLoad: 1,
    measureDownload: 1,
    measureConversionRatio: 1,
    [[path, 'value'].join('.')]: 1,
    [[path, 'min'].join('.')]: 1,
    [[path, 'max'].join('.')]: 1,
    'lastAveragePrice.total.weightedAveragePrice': 1,
    'lastAveragePrice.total.averagePrice': 1,
    'lastAveragePrice.total.lastPrice': 1,
    title: titleExpression(language),
  };
}

/**
 * The totals of the products a filter selects, as one `$group`: how many products, how many have a stock that is an anomaly, the stock in the unit of load and of sale, the value at the unit cost of the valuation, and how many are below their minimum and negative.
 * An anomaly adds nothing to any sum.
 *
 * @param placeId The point of sale.
 * @param storageId The storage.
 * @param valuation The cost the stock is valued at.
 */
export function summaryStage(placeId: ObjectId, storageId: ObjectId, valuation: keyof typeof VALUATION_FIELDS): Document {
  const each = (expression: unknown): Document => ({
    $sum: { $let: { vars: { qty: quantityExpression(placeId, storageId), min: minimumExpression(placeId, storageId), ratio: RATIO, cost: costExpression(valuation) }, in: { $cond: [{ $eq: ['$$qty', null] }, 0, expression] } } },
  });
  return {
    $group: {
      _id: null,
      products: { $sum: 1 },
      anomalies: { $sum: { $cond: [{ $eq: [quantityExpression(placeId, storageId), null] }, 1, 0] } },
      quantityLoad: each('$$qty'),
      quantitySale: each({ $multiply: ['$$qty', '$$ratio'] }),
      value: each({ $multiply: ['$$qty', '$$cost'] }),
      belowMin: each({ $cond: [{ $and: [{ $ne: ['$$min', null] }, { $lt: ['$$qty', '$$min'] }] }, 1, 0] }),
      negative: each({ $cond: [{ $lt: ['$$qty', 0] }, 1, 0] }),
    },
  };
}

/** A number the aggregation can add: the value of a record, `0` when it is not a finite number. */
const numberOrZero = (expression: string): Document => ({ $cond: [finite(expression), expression, 0] });

/** A load unit greater than zero, `0` when the expression is not one. */
const positive = (expression: string): Document => ({ $cond: [{ $and: [finite(expression), { $gt: [expression, 0] }] }, expression, 0] });

/**
 * The stages that turn the movements of a storage (already matched) into the stock and the cost of the products they move, one group per product: `quantity` is the sum of `records.value` (the unit of load; for a record of the legacy, whose `value` has no `qtLoad` in it, multiplied by the
 * `qtLoad` of its barcode), `costQuantity` and `cost` are the quantity and the cost of the loads with a supplier (the ones the costs of the products are made of: not cancelled, not a reversal, not of a sale or a document), computed as `warehouse.costs.ts` does.
 *
 * @param ids The products wanted, as `ObjectId` and as text (the legacy wrote either).
 * @param maxGroups The most groups the aggregation may return (a product may appear in both forms).
 */
export function movedPipeline(ids: readonly (ObjectId | string)[], maxGroups: number): Document[] {
  return [
    { $unwind: '$records' },
    { $match: { 'records.product._id': { $in: [...ids] } } },
    {
      $addFields: {
        valueOfLine: numberOrZero('$records.value'),
        quantityOfLine: numberOrZero('$records.quantity'),
        priceOfLine: numberOrZero('$records.discountedPrice'),
        ownLoad: positive('$records.qtLoad'),
        legacyLoad: positive('$records.barcode.qtLoad'),
      },
    },
    { $addFields: { load: { $cond: [{ $gt: ['$ownLoad', 0] }, '$ownLoad', { $cond: [{ $gt: ['$legacyLoad', 0] }, '$legacyLoad', 1] }] } } },
    {
      $addFields: {
        effective: { $cond: [{ $gt: ['$ownLoad', 0] }, '$valueOfLine', { $multiply: ['$valueOfLine', '$load'] }] },
        costQuantity: { $cond: [{ $gt: ['$ownLoad', 0] }, '$quantityOfLine', { $multiply: ['$quantityOfLine', '$load'] }] },
        costed: {
          $and: [
            { $eq: ['$type', 'L'] },
            { $in: [{ $type: '$supplierId' }, ['objectId', 'string']] },
            { $eq: [{ $type: '$floodCloud.canceled' }, 'missing'] },
            { $eq: [{ $type: '$floodCloud.cancels' }, 'missing'] },
            { $not: [{ $in: ['$origin.kind', ['sale', 'document']] }] },
          ],
        },
      },
    },
    {
      $group: {
        _id: { $toString: '$records.product._id' },
        quantity: { $sum: '$effective' },
        costQuantity: { $sum: { $cond: ['$costed', '$costQuantity', 0] } },
        cost: { $sum: { $cond: ['$costed', { $multiply: [{ $divide: ['$costQuantity', '$load'] }, '$priceOfLine'] }, 0] } },
      },
    },
    { $limit: maxGroups },
  ];
}
