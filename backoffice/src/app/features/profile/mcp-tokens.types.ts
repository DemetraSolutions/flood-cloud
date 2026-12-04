/** Lifetimes (in days) a personal MCP token can be created with. */
export const MCP_EXPIRY_DAYS = [7, 30, 90] as const;

/** One of the allowed lifetimes of a token, in days. */
export type McpExpiryDays = (typeof MCP_EXPIRY_DAYS)[number];

/** Lifetime proposed by default. */
export const DEFAULT_MCP_EXPIRY_DAYS: McpExpiryDays = 30;

/** A personal MCP token as the list shows it (never carries the secret). */
export interface McpToken {
  readonly id: string;
  readonly name: string;
  /** Non-secret beginning of the token, to tell tokens apart. */
  readonly prefix: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly lastUsedAt: string | null;
  /** The token can also read the anonymous customer trends. */
  readonly customerTrends: boolean;
  /** Present only when the token was revoked. */
  readonly revokedAt?: string | null;
}

/** Body of `POST /v1/me/mcp-tokens`. The password travels only in the body. */
export interface McpTokenRequest {
  readonly name: string;
  readonly expiresInDays: McpExpiryDays;
  readonly password: string;
  /** Also allow the anonymous customer trends (needs `crm:read`). */
  readonly customerTrends?: boolean;
}

/** The answer of the creation: the only time the secret `token` is ever returned. */
export interface CreatedMcpToken {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly expiresAt: string;
  readonly token: string;
}

/** State of a token in the list. */
export type McpTokenState = 'active' | 'expired' | 'revoked';

/**
 * State of a token at a given time: revoked wins over expired.
 *
 * @param token The token.
 * @param now Current time.
 */
export function mcpTokenState(token: McpToken, now: Date): McpTokenState {
  if (token.revokedAt !== undefined && token.revokedAt !== null) {
    return 'revoked';
  }
  return new Date(token.expiresAt).getTime() <= now.getTime() ? 'expired' : 'active';
}
