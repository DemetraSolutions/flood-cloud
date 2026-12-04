import { boolean, enumOf, object, optional, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Body limit of the decision on a consent: the decision and a password. */
export const OAUTH_CONSENT_BODY_LIMIT = '2kb';

/** Longest password accepted in a request, in UTF-16 units. */
const MAX_PASSWORD_LENGTH = 1024;

/**
 * Body of `POST /v1/oauth/consent/{request}`: `decision` (`approve` or `deny`), to approve the password of the user, asked again (kept exactly as sent), and `customerTrends`, the explicit choice to also give the connection the aggregated trends of the customers (`mcp:customer-trends`; absent or `false`
 * means no, whatever the client asked for). A refusal needs no password. Nothing else is accepted.
 */
export const consentBody = refine(
  object({
    decision: enumOf(['approve', 'deny'] as const),
    password: optional(string({ min: 1, max: MAX_PASSWORD_LENGTH, normalize: false })),
    customerTrends: optional(boolean()),
  }),
  (body) => (body.decision === 'approve' && body.password === undefined ? ['password'] : []),
  'required',
);

/** Validated body of the decision on a consent. */
export type ConsentBody = Infer<typeof consentBody>;
