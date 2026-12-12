import type { ListConfig } from '../../shared/http/list.ts';

/** The sort the index of the table serves: the date, `-date` (the newest first) being the default. */
export const DOCUMENTS_INDEXED_SORT = 'date';

/**
 * How the table of the documents is sorted: by `date` (served by the index `type, date, _id`, read backwards for the ascending order), by `number` (the number of the document) and by `total` (its amount). A document with no number or no total of the expected type
 * (the number a supplier gave a passive invoice is a text) sorts as one without the value: first when ascending, last when descending. The default is `-date`. There is no search text (`q`) on this table: it has its own filter.
 */
export const DOCUMENTS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    date: Object.freeze({ field: 'date', kind: 'date' as const }),
    number: Object.freeze({ field: 'number', kind: 'number' as const }),
    total: Object.freeze({ field: 'total', kind: 'number' as const }),
  }),
  defaultSort: '-date',
  searchFields: Object.freeze([]),
});
