import type { GroupAccess } from '../security/scope/group-access.ts';
import type { GroupRead } from '../security/scope/group-read.ts';
import type { ValidatedInput } from '../validation/middleware.ts';
import type { ObjectId } from 'mongodb';
import type { McpPrincipal } from '../../modules/mcp/mcp.types.ts';
import type { ApiKeyPrincipal, AuthPrincipal, IntegratorPrincipal, StorePrincipal } from '../security/scope/principal.ts';
import type { StoreOperator } from '../../modules/product-catalog/caller.ts';

declare global {
  namespace Express {
    interface Locals {
      /** Correlation id of the current request (`X-Request-Id`). */
      requestId: string;
      /** Valid `X-Request-Id` sent by the client, logged but never echoed. */
      clientRequestId?: string;
      /** Pattern of the matched route, mount point included (`/v1/groups/:groupId`); never the concrete path. */
      routePattern?: string;
      /** Verified principal, set by the authentication middleware of the surface. */
      auth?: AuthPrincipal;
      /** Verified store principal, set by the store key authentication of `/v1`; never set together with `auth`. */
      store?: StorePrincipal;
      /** The operator of a write of a store, declared in `X-Operator-Id` and verified by the `operator` check of the route; only on the store routes that write. */
      storeOperator?: StoreOperator;
      /** Verified API key principal, set by the API key authentication of `/public/v1`; never set together with `auth` or `store`. */
      apiKey?: ApiKeyPrincipal;
      /** Verified integrator principal, set by the authentication of `/partner/v1`; never set together with `auth`, `store` or `apiKey`. */
      integrator?: IntegratorPrincipal;
      /** Set by the builder on the `/partner/v1` routes that declare `singleUseProof`: the authentication of the integrator then records the `jti` of the DPoP proof once and refuses a proof that was already used. */
      singleUseProof?: true;
      /** Verified MCP token of the request, set by the authentication of `/mcp` (together with `auth`, the principal rebuilt from the user of the token); never set on `/v1` or `/public/v1`. */
      mcp?: McpPrincipal;
      /** Id of the session whose access token authenticated the request, set by the user authentication. */
      sessionId?: ObjectId;
      /** End of the UM elevation of the statistics of the session, set by the user authentication only while it is in the future (step ST4). */
      statsUmUntil?: Date;
      /** Set by the Bearer middleware when the user must change a provisional password before doing anything else. */
      passwordChangeRequired?: true;
      /** What the non-browser signal made of this request: the reason it does not look like a browser's, or `null` when it does. Absent when the signal did not look at it (off, or not a user route). */
      nonBrowserReason?: 'noOrigin' | 'foreignOrigin' | 'inconsistentFetchMetadata' | null;
      /** Set by the route builder for routes that return credentials: the response must not be compressed (BREACH). */
      noCompression?: true;
      /** Validated body, query and params, set by `validateBody`, `validateQuery` and `validateParams`. */
      input?: ValidatedInput;
      /** The version of the `If-Match` header (without quotes), set by `requireIfMatch`. */
      ifMatch?: string;
      /** What the authentication of this request read about the group of its credential, set by `rememberGroupRead` and read only through `recallGroupRead` (which gives it back for that exact group id alone). */
      groupRead?: GroupRead;
      /** Verified group of the path, set by `requireGroupAccess`. */
      groupAccess?: GroupAccess;
      /** Verified groups named in the body of a bulk platform route, by hexadecimal id (`null` for a group the caller cannot reach), set by the middleware of the bulk restore of groups. */
      groupAccesses?: ReadonlyMap<string, GroupAccess | null>;
    }
  }
}

export {};
