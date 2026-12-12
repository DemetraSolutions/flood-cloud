import type { ListConfig } from '../../shared/http/list.ts';

/** The legacy encrypted format of a personal text (`<ciphertext hex>$<iv hex>`), the same the user mapper refuses to show. */
const ENCRYPTED = '^([0-9a-f]{32})+\\$[0-9a-f]{32}$';

/**
 * How the user lists are sorted and searched. The public sort names map to the legacy fields
 * (`username` is `userName`, `lastName` is `surname`, `createdAt` is `insertDate`); `username` ascending
 * is the default. `role` sorts by the role as the list shows it (a user without a role is an employee, `E`), as text,
 * not by rank; `email` sorts by the e-mail as the list shows it (a missing, empty or non-text e-mail, or one in the legacy encrypted format, sorts as null,
 * so a ciphertext never reaches a cursor). `q` is searched in the user name, the first and last name, the e-mail and the telephone.
 */
export const USERS_LIST: ListConfig = Object.freeze({
  sorts: Object.freeze({
    username: Object.freeze({ field: 'userName', kind: 'string' as const }),
    lastName: Object.freeze({ field: 'surname', kind: 'string' as const }),
    createdAt: Object.freeze({ field: 'insertDate', kind: 'date' as const }),
    role: Object.freeze({ field: 'role', kind: 'string' as const, expression: Object.freeze({ $ifNull: ['$role', 'E'] }) }),
    email: Object.freeze({
      field: 'email',
      kind: 'string' as const,
      expression: Object.freeze({
        $let: {
          vars: { text: { $cond: [{ $eq: [{ $type: '$email' }, 'string'] }, '$email', ''] } },
          in: { $cond: [{ $or: [{ $eq: ['$$text', ''] }, { $regexMatch: { input: '$$text', regex: ENCRYPTED } }] }, null, '$$text'] },
        },
      }),
    }),
  }),
  defaultSort: 'username',
  searchFields: Object.freeze(['userName', 'name', 'surname', 'email', 'telephone']),
});
