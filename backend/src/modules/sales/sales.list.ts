import type { ListConfig } from '../../shared/http/list.ts';

/** The sort the index of the table serves: the date. */
export const SALES_INDEXED_SORT = 'date';

/**
 * How the table of the sales is sorted: by `date` (served by the index `date, _id`, read backwards for the ascending order), by `number` (the number of the fiscal receipt in its daily report, `fiscalReceiptInfo.number`) and by `total` (what the customer paid, `finalTotalCheckout`).
 * A sale without the value (no fiscal receipt, no total) sorts as one without it: first when ascending, last when descending. The default is `-date`.
 */
export const SALES_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    date: Object.freeze({ field: 'date', kind: 'date' as const }),
    number: Object.freeze({ field: 'fiscalReceiptInfo.number', kind: 'number' as const }),
    total: Object.freeze({ field: 'finalTotalCheckout', kind: 'number' as const }),
  }),
  defaultSort: '-date',
  searchFields: Object.freeze([]),
});
