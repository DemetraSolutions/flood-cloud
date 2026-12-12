import type { ListConfig } from '../../shared/http/list.ts';

/**
 * How the group list is sorted and searched: by `name` (default, ascending; `-name` descending), `createdAt` (the legacy `insertDate`), `plan` or `expirationDate`
 * (both legacy, deprecated fields that are only read), each also in its `-` form; a group without a valid value sorts as null (first ascending, last descending).
 * `q` is searched in the name (case-insensitive, literal text).
 */
export const REFERENCE_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    name: Object.freeze({ field: 'name', kind: 'string' as const }),
    createdAt: Object.freeze({ field: 'insertDate', kind: 'date' as const }),
    plan: Object.freeze({ field: 'plan', kind: 'string' as const }),
    expirationDate: Object.freeze({ field: 'expirationDate', kind: 'date' as const }),
  }),
  defaultSort: 'name',
  searchFields: Object.freeze(['name']),
});
