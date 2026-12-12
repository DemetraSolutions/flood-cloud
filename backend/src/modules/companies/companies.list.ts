import type { ListConfig } from '../../shared/http/list.ts';

/**
 * How the list of the companies is sorted and searched: by `name` (default, ascending; `-name` descending), `vatNumber` (the stored `code`), `city` or `expirationDate`, each also in its `-` form (a missing or irregular value sorts as null: first ascending, last descending), and `q` is looked for in the name and the
 * VAT number (`code`), case-insensitive, as literal text.
 */
export const COMPANIES_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    name: Object.freeze({ field: 'name', kind: 'string' as const }),
    vatNumber: Object.freeze({ field: 'code', kind: 'string' as const }),
    city: Object.freeze({ field: 'city', kind: 'string' as const }),
    expirationDate: Object.freeze({ field: 'expirationDate', kind: 'date' as const }),
  }),
  defaultSort: 'name',
  searchFields: Object.freeze(['name', 'code']),
});
