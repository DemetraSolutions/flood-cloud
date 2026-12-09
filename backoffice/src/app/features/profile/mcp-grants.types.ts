import { OAuthRedirect } from '../oauth-consent/oauth-consent.types';

/** An app connected through OAuth as the list shows it (never carries a token). */
export interface McpGrant {
  readonly id: string;
  /** Name the app declared at registration: NOT verified. */
  readonly clientName: string;
  readonly redirect: OAuthRedirect;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly expiresAt: string;
  /** The app can also read the anonymous customer trends. */
  readonly customerTrends: boolean;
}
