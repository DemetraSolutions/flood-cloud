import type { ListConfig } from '../../shared/http/list.ts';

/** How the registry of the integrators is sorted: newest first, or by name; the search looks at the name and the legal name. */
export const INTEGRATORS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({ createdAt: Object.freeze({ field: 'createdAt', kind: 'date' as const }), name: Object.freeze({ field: 'nameKey', kind: 'string' as const }) }),
  defaultSort: '-createdAt',
  searchFields: Object.freeze(['name', 'legalName']),
});

/** How the grants of a group are sorted: newest first, and nothing else. */
export const INTEGRATOR_GRANTS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({ createdAt: Object.freeze({ field: 'grantedAt', kind: 'date' as const }) }),
  defaultSort: '-createdAt',
  searchFields: Object.freeze([] as string[]),
});
