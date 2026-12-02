import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import { object, objectId } from '../../shared/validation/schema.ts';
import { validateParams } from '../../shared/validation/middleware.ts';
import type { OAuthGrantsController } from './oauth-grants.controller.ts';

/** Path parameters of `DELETE /v1/me/mcp-oauth-grants/{grantId}`. */
export const oauthGrantParams = object({ grantId: objectId() });

/**
 * The routes of the apps a user connected to the MCP server, on `/v1` (DPoP session like every user route):
 *
 * - `GET /me/mcp-oauth-grants` lists the live connections of the user (client name as declared, where it connects from, created, last used, expires): never a token.
 * - `DELETE /me/mcp-oauth-grants/{grantId}` ends one of the own connections: `204`; another user's, an ended or an unknown one is `404`.
 *
 * Both are open to the owner whatever the policy says and whatever his role (the permission is `profile:read`, which every backoffice user holds, on purpose: a connection must always be seen and ended by its owner), and the revocation is exempt from the hourly and daily limits like the one of the
 * personal tokens. Not open to a store key.
 *
 * @param controller Handlers.
 * @returns The route definitions to mount on `/v1`.
 */
export function createOAuthGrantsRoutes(controller: OAuthGrantsController): RouteDefinition[] {
  return [
    defineRoute({ method: 'GET', path: '/me/mcp-oauth-grants', auth: { kind: 'user', permission: 'profile:read' }, handler: controller.list }),
    defineRoute({ method: 'DELETE', path: '/me/mcp-oauth-grants/:grantId', auth: { kind: 'user', permission: 'profile:read' }, sustainedExempt: true, middleware: [validateParams(oauthGrantParams)], handler: controller.revoke }),
  ];
}
