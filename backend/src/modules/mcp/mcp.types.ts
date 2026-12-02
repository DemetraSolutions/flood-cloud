import type { ObjectId } from 'mongodb';

/** The languages of the fixed texts of the MCP server (the summary of a result): the one of the user when it is Italian, English otherwise. */
export type McpLanguage = 'it' | 'en';

/**
 * Verified context of a request authenticated with a personal MCP token or an OAuth access token, stored in `res.locals.mcp` (next to `res.locals.auth`, the principal rebuilt from the user of the token). Everything in it is computed by the server
 * on every request, never taken from the client.
 */
export interface McpPrincipal {
  /** Marks the MCP principal. */
  readonly kind: 'mcp';
  /** Id of the credential whose limits the request counts in: the personal token, or the OAuth grant (not the access token, which rotates: the limits of a grant survive the rotation). */
  readonly tokenId: ObjectId;
  /** Owner of the token or of the grant. */
  readonly userId: ObjectId;
  /** `oauth` when the request came with an OAuth access token (`tokenId` is then the id of the grant); absent for a personal token. */
  readonly via?: 'oauth';
}
