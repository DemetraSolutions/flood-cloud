import { boolean, integer, object, objectId, optional, personName, refine, string } from '../../shared/validation/schema.ts';
import type { Infer } from '../../shared/validation/schema.ts';

/** Body limit of the creation of a token: a name, a number of days and a password. */
export const MCP_TOKENS_BODY_LIMIT = '2kb';

/** The lifetimes a token may be created with, in days. */
export const MCP_TOKEN_EXPIRY_DAYS = Object.freeze([7, 30, 90] as const);

/** Lifetime of a token when the request does not say, in days. */
export const MCP_TOKEN_DEFAULT_DAYS = 30;

/** Longest password accepted in a request, in UTF-16 units. */
const MAX_PASSWORD_LENGTH = 1024;

/**
 * Body of `POST /v1/me/mcp-tokens`: the name of the token (1 to 60 characters, trimmed, without control characters), the lifetime in days (7, 30 by default, or 90), the password of the user, which is asked again (kept exactly as sent), and `customerTrends`, the explicit choice to give the token
 * the aggregated trends of the customers (`mcp:customer-trends`; absent means no). Nothing else is accepted.
 */
export const createMcpTokenBody = object({
  name: personName(60),
  expiresInDays: optional(
    refine(
      integer(),
      (days) => ((MCP_TOKEN_EXPIRY_DAYS as readonly number[]).includes(days) ? [] : ['']),
      'enum',
    ),
  ),
  password: string({ min: 1, max: MAX_PASSWORD_LENGTH, normalize: false }),
  customerTrends: optional(boolean()),
});

/** Validated body of `POST /v1/me/mcp-tokens`. */
export type CreateMcpTokenBody = Infer<typeof createMcpTokenBody>;

/** Path parameters of `DELETE /v1/me/mcp-tokens/{tokenId}`. */
export const mcpTokenParams = object({ tokenId: objectId() });
