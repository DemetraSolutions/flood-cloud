import { HttpError } from '../http/errors.ts';
import type { Route } from '../http/router.ts';
import { guideLang } from './guide.ts';
import type { GuideLang, LocalizedGuide } from './guide.ts';
import { guidesFor } from './guides.ts';
import { GUIDES_PATH } from './paths.ts';

/** The whole answer of `POST /internal/v1/guides`. */
export interface GuidesAnswer {
  readonly lang: GuideLang;
  readonly guides: LocalizedGuide[];
}

/**
 * The route that answers every guide (the glossary and the guides of each page of the backoffice) in the language of the token. The body must be the empty object: nothing in it is read, anything else is refused.
 * The guides do not depend on the group, so the route reads no database.
 *
 * @returns The route.
 */
export function createGuidesRoutes(): Route[] {
  return [
    {
      method: 'POST',
      path: GUIDES_PATH,
      handler: async ({ context, body }): Promise<GuidesAnswer> => {
        const unknown = Object.keys(body);
        if (unknown.length > 0) {
          throw new HttpError(422, 'VALIDATION_ERROR', 'The request is not valid', unknown.map((field) => ({ field, issue: 'unknown' })));
        }
        return { lang: guideLang(context.lang), guides: guidesFor(context.lang, context.customerData) };
      },
    },
  ];
}
