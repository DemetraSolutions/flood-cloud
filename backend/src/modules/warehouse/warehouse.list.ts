import type { ListConfig } from '../../shared/http/list.ts';

/** The sort the indexes of the movements serve: the date. */
export const MOVEMENTS_INDEXED_SORT = 'date';

/**
 * How the list of the movements is sorted: by `date` (served by the indexes of the list, `<filter>, date, _id`, read backwards for the ascending order), by `documentDate` and `documentNumber` (the date and the number, with the sectional, of the document that justified the movement:
 * a text, sorted as text) and by `lineCount` (how many lines the movement has). The amount of a movement is not stored (it is computed from its lines), so it cannot be sorted by. A movement without the value sorts as one without it: first when ascending, last when descending. The default is `-date`.
 */
export const MOVEMENTS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    date: Object.freeze({ field: 'date', kind: 'date' as const }),
    documentDate: Object.freeze({ field: 'documentDate', kind: 'date' as const }),
    documentNumber: Object.freeze({ field: 'documentNumber', kind: 'string' as const }),
    lineCount: Object.freeze({ field: 'records', kind: 'number' as const, expression: Object.freeze({ $size: Object.freeze({ $cond: Object.freeze([Object.freeze({ $isArray: '$records' }), '$records', Object.freeze([])]) }) }) }),
  }),
  defaultSort: '-date',
  searchFields: Object.freeze([]),
});
