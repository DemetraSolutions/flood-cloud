/** Kind of redirect an OAuth client registered: a Claude web callback or a loopback one (a program on this computer). */
export type OAuthRedirectKind = 'web' | 'local';

/** Where the authorization will be handed back to, as the server declares it. */
export interface OAuthRedirect {
  readonly kind: OAuthRedirectKind;
  readonly host: string;
}

/** What the consent page shows about a pending authorization request (`GET /v1/oauth/consent/{request}`). */
export interface ConsentRequest {
  /** Name the app declared at registration: NOT verified. */
  readonly clientName: string;
  readonly redirect: OAuthRedirect;
  readonly scope: string;
  /** The app asked for the customer trends scope too. */
  readonly customerTrendsRequested: boolean;
  /** The user can grant the customer trends (holds `crm:read`). */
  readonly customerTrendsAvailable: boolean;
  readonly grantDays: number;
  readonly startedAt: string;
  readonly expiresAt: string;
}

/** Body of `POST /v1/oauth/consent/{request}`. The password travels only in the body and only to approve. */
export type ConsentDecision =
  | {
      readonly decision: 'approve';
      readonly password: string;
      /** Also grant the anonymous customer trends; absent or `false` grants only the statistics. */
      readonly customerTrends?: boolean;
    }
  | { readonly decision: 'deny' };

/** Answer of the decision: where to send the browser back. */
export interface ConsentResult {
  readonly redirectUrl: string;
}

const REQUEST_ID = /^fc_mrq_[A-Za-z0-9_-]{43}$/;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

/** Whether a value has the shape of a pending request id (`fc_mrq_` plus 43 base64url characters). */
export function isRequestId(value: unknown): value is string {
  return typeof value === 'string' && REQUEST_ID.test(value);
}

/**
 * Defence in depth before navigating to the URL the server returned: its host must be the one
 * the server declared for the redirect, and the scheme `https` (without credentials) or, only for
 * a local program, `http` on a loopback host.
 *
 * @param value The URL declared by the server.
 * @param redirect The redirect (kind and host) the server declared when the request was read.
 */
export function isSafeRedirectUrl(value: unknown, redirect: OAuthRedirect): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username !== '' || url.password !== '') {
    return false;
  }
  const local = redirect.kind === 'local';
  if (url.protocol === 'https:') {
    return (local ? url.hostname : url.host) === redirect.host;
  }
  return (
    url.protocol === 'http:' &&
    local &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.hostname === redirect.host
  );
}

/** Dictionary key of the title shown for a redirect, derived from where it points and never from the declared name. */
export function redirectTitleKey(redirect: OAuthRedirect): string {
  return redirect.kind === 'web' ? 'OAUTH_CONSENT.APP_WEB' : 'OAUTH_CONSENT.APP_LOCAL';
}
