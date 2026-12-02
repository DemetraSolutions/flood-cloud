import { defineRoute } from '../../shared/http/routes.ts';
import type { RouteDefinition } from '../../shared/http/routes.ts';
import type { RateLimitRules } from '../../shared/security/rate-limit/rules.ts';
import { validateBody, validateParams } from '../../shared/validation/middleware.ts';
import type { McpTokensController } from './mcp-tokens.controller.ts';
import { MCP_TOKENS_BODY_LIMIT, createMcpTokenBody, mcpTokenParams } from './mcp-tokens.schemas.ts';

/**
 * The routes of the personal tokens of the MCP server of the statistics, on `/v1` (so with the proof of possession of the session and the check on the requests that do not look like a browser's, like every user route):
 *
 * - `GET /me/mcp-tokens` lists the live tokens of the user, never a secret. `POST /me/mcp-tokens` creates one (`stats:read`, group administrator only, policy `mcpTokens` enabled, the password asked again): `201` with the secret, shown once.
 *   Rate limited per user before the body is read: ten creations an hour, and the login threshold on the attempts (the password is asked again).
 * - `DELETE /me/mcp-tokens/{tokenId}` revokes one of the own tokens: `204`.
 *
 * The list and the revocation are open to the owner whatever the policy says and whatever his role, so a token can always be seen and revoked. No `Idempotency-Key`: a creation is never repeated for the client. Not open to a store key.
 *
 * @param controller Handlers.
 * @param rules Rate limit rules.
 * @returns The route definitions to mount on `/v1`.
 */
export function createMcpTokensRoutes(controller: McpTokensController, rules: RateLimitRules): RouteDefinition[] {
  return [
    defineRoute({ method: 'GET', path: '/me/mcp-tokens', auth: { kind: 'user', permission: 'profile:read' }, handler: controller.list }),
    defineRoute({
      method: 'POST',
      path: '/me/mcp-tokens',
      auth: { kind: 'user', permission: 'stats:read' },
      bodyLimit: MCP_TOKENS_BODY_LIMIT,
      rateLimit: [rules.mcpTokenCreatePerUser, rules.mcpTokenPasswordPerUser],
      middleware: [validateBody(createMcpTokenBody)],
      handler: controller.create,
    }),
    // The permission of the revocation is `profile:read`, which every backoffice user holds, on purpose: a token is always revocable by its owner, even when his role or his permissions changed after he created it (the same reason the policy does not
    // stop the list and the revocation). The check that matters is the ownership, made by the repository (`userId` of the session, never a parameter): a token of another user is a 404.
    defineRoute({ method: 'DELETE', path: '/me/mcp-tokens/:tokenId', auth: { kind: 'user', permission: 'profile:read' }, sustainedExempt: true, middleware: [validateParams(mcpTokenParams)], handler: controller.revoke }),
  ];
}
