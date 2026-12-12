import type { ListConfig } from '../../shared/http/list.ts';

/** The company name of an account: the one of its first company, whatever the stored type of the list. */
const COMPANY_NAME = { $let: { vars: { company: { $cond: [{ $isArray: '$companies' }, { $arrayElemAt: ['$companies', 0] }, null] } }, in: '$$company.companyName' } };

/**
 * How the list of the fLite accounts is sorted and searched: by `email` (default, ascending), `surname`, `companyName`, `subscriptionExpiration` or `createdAt` (a `-` in front for descending; an account without the value sorts first
 * ascending and last descending), always with the id as the tie-breaker. `q` is looked for, case-insensitively and as literal text, in the e-mail, the name, the surname, the company name, the VAT number and the name of the stores.
 */
export const FLITE_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    email: Object.freeze({ field: 'email', kind: 'string' as const }),
    surname: Object.freeze({ field: 'surname', kind: 'string' as const }),
    companyName: Object.freeze({ field: 'companies', kind: 'string' as const, expression: COMPANY_NAME }),
    subscriptionExpiration: Object.freeze({ field: 'subscriptionExpiration', kind: 'date' as const }),
    createdAt: Object.freeze({ field: 'createdAt', kind: 'date' as const }),
  }),
  defaultSort: 'email',
  searchFields: Object.freeze(['email', 'name', 'surname', 'companies.companyName', 'companies.vatNumber', 'companies.stores.name']),
});
