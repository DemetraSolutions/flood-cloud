import type { Request, Response } from 'express';
import { clientContextOf } from '../../shared/http/client-context.ts';
import { hashSecret, parseSecret } from '../../shared/security/secrets.ts';
import type { OAuthGrantsRepository } from './oauth-grants.repository.ts';
import { OAUTH_MAX_CLIENT_ID_LENGTH } from './oauth.constants.ts';
import { OAuthError } from './oauth.errors.ts';
import type { GrantEvents } from './oauth.grant-events.ts';
import { formParameters, noStore } from './oauth.http.ts';

/** Collaborators of {@link createRevokeHandler}. */
export interface RevokeDeps {
  readonly grants: Pick<OAuthGrantsRepository, 'findByAccessHash' | 'findByRefreshHash'>;
  readonly events: Pick<GrantEvents, 'revoke'>;
}

/**
 * Builds the handler of `POST /oauth/revoke` (RFC 7009), after the router checked the media type, the size and the limits and parsed the form. The `client_id` is required (the clients are public: it says who asks, not who is allowed). Whatever the token is, the answer is `200` with an empty
 * body, so the endpoint is no oracle on what exists: an unknown token, a token of another client, an expired one, one that is not a token at all. Only a refresh or access token of **this client's** live grant revokes it, and revoking either revokes the whole grant (the access and the refresh token together,
 * `mcp.oauthGrantRevoked`). The requests that did not revoke anything are the failures the router counts per address.
 *
 * @param deps Repositories and the revocation with its event.
 * @returns The handler, which resolves to whether a grant was revoked (`false` is a failure for the per-address counter of the router, though the answer is the same `200`).
 * @throws {OAuthError} `invalid_request` when the `client_id` or the `token` is missing.
 */
export function createRevokeHandler(deps: RevokeDeps): (req: Request, res: Response) => Promise<boolean> {
  return async (req, res) => {
    noStore(res);
    const parameters = formParameters(req);
    const clientId = parameters['client_id'];
    const token = parameters['token'];
    if (clientId === undefined || clientId === '' || clientId.length > OAUTH_MAX_CLIENT_ID_LENGTH || token === undefined) {
      throw new OAuthError('invalid_request', 'The request is not valid');
    }
    const refresh = parseSecret(token, 'fc_mor_');
    const access = parseSecret(token, 'fc_moa_');
    const grant =
      refresh !== null
        ? ((await deps.grants.findByRefreshHash(hashSecret(refresh)))?.grant ?? null)
        : access !== null
          ? await deps.grants.findByAccessHash(hashSecret(access))
          : null;
    const revoked = grant !== null && grant.clientId === clientId && (await deps.events.revoke(grant, 'revokedByClient', clientContextOf(req, res)));
    res.status(200).end();
    return revoked;
  };
}
