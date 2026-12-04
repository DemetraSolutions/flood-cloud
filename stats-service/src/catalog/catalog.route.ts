import { HttpError } from '../http/errors.ts';
import type { Route } from '../http/router.ts';
import { describeCatalog } from './describe.ts';

/** Path of the description of the semantic layer. */
export const CATALOG_PATH = '/internal/v1/catalog';

/**
 * The route that describes the semantic layer (measures, dimensions, filters, rules, JSON Schemas of the bodies) for clients that compose queries, human or AI.
 * The body must be the empty object: nothing in it is read, anything else is refused. The language and the data of the customers the description may mention (`customerData`: with `aggregate` it has no dimension `customer` and no filter `customers`) come only from the signed token (`it`, else `en`); the
 * description does not depend on the group, so it reads no database.
 *
 * @returns The route.
 */
export function createCatalogRoutes(): Route[] {
  return [
    {
      method: 'POST',
      path: CATALOG_PATH,
      handler: async ({ context, body }) => {
        const unknown = Object.keys(body);
        if (unknown.length > 0) {
          throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', unknown.map((field) => ({ field, issue: 'unknown' })));
        }
        return describeCatalog(context.lang, context.customerData);
      },
    },
  ];
}
