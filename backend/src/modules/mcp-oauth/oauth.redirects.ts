import type { McpOAuthConfig } from '../../config.ts';
import { OAUTH_MAX_REDIRECT_URI_LENGTH } from './oauth.constants.ts';

/** What the redirect URIs are judged against: the exact HTTPS URIs and the loopback rules of the configuration. */
export type RedirectPolicy = Pick<McpOAuthConfig, 'redirectUris' | 'loopback' | 'loopbackPaths'>;

/** A loopback redirect URI read apart (RFC 8252 section 7.3). */
export interface LoopbackUri {
  /** `127.0.0.1`, `[::1]` or `localhost`. */
  readonly host: string;
  /** The port, 1 to 65535. */
  readonly port: number;
  /** The path, as written. */
  readonly path: string;
}

/** The whole shape of a loopback redirect URI: scheme `http` in lower case, one of the three hosts exactly, a port written without leading zeros, a path of safe characters, no query, no fragment, no credentials. */
const LOOPBACK = /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost):([1-9][0-9]{0,4})(\/[A-Za-z0-9._~\-/]*)$/;

/**
 * Reads a loopback redirect URI. The text is judged as it is, character by character: nothing is parsed, decoded or normalized first, so a URI that only becomes a loopback one after a parser worked on it (`LOCALHOST`, `localhost.evil.com`, `127.0.0.1.nip.io`, a userinfo, a trailing dot) is not one.
 *
 * @param uri The redirect URI, untrusted.
 * @returns Its parts, or `null` when it is not a loopback URI of that exact shape.
 */
export function parseLoopback(uri: string): LoopbackUri | null {
  const match = uri.length > OAUTH_MAX_REDIRECT_URI_LENGTH ? null : LOOPBACK.exec(uri);
  const port = match === null ? 0 : Number(match[2]);
  return match === null || port > 65_535 ? null : { host: match[1]!, port, path: match[3]! };
}

/**
 * Tells whether a redirect URI may be registered: exactly one of the HTTPS URIs of the configuration, or (when the configuration allows the loopback) a loopback URI whose path is one of the allowed ones. No other URI is ever accepted.
 *
 * @param uri The redirect URI, untrusted.
 * @param policy The configuration.
 */
export function isAllowedRedirect(uri: string, policy: RedirectPolicy): boolean {
  if (policy.redirectUris.includes(uri)) {
    return true;
  }
  const loopback = policy.loopback ? parseLoopback(uri) : null;
  return loopback !== null && policy.loopbackPaths.includes(loopback.path);
}

/**
 * Tells whether the redirect URI an authorization request presents is the one a client registered: the same string, character by character, or (for a loopback URI, where the program picks a free port at every start) the same scheme, host and path with any port.
 * The presented URI must also be allowed now: a URI the configuration no longer allows is refused even if it was registered.
 *
 * @param registered The URIs of the client.
 * @param presented The `redirect_uri` of the request, untrusted.
 * @param policy The configuration.
 */
export function isRegisteredRedirect(registered: readonly string[], presented: string, policy: RedirectPolicy): boolean {
  if (!isAllowedRedirect(presented, policy)) {
    return false;
  }
  if (registered.includes(presented)) {
    return true;
  }
  const wanted = parseLoopback(presented);
  return wanted !== null && registered.some((uri) => {
    const known = parseLoopback(uri);
    return known !== null && known.host === wanted.host && known.path === wanted.path;
  });
}

/** What a person is told about where an authorization sends him back to. */
export interface RedirectDescription {
  /** `local` for a program on this computer (a loopback URI), `web` for a site. */
  readonly kind: 'local' | 'web';
  /** The host of the redirect URI (the host and the port for a site that has one). */
  readonly host: string;
}

/**
 * Describes a redirect URI the server already accepted, for the consent page and the activity log.
 *
 * @param uri An accepted redirect URI.
 */
export function describeRedirect(uri: string): RedirectDescription {
  const loopback = parseLoopback(uri);
  return loopback === null ? { kind: 'web', host: new URL(uri).host } : { kind: 'local', host: loopback.host };
}
