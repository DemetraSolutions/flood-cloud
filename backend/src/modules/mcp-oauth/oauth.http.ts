import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { HIDDEN_CHARACTERS } from '../../shared/validation/schema.ts';
import { OAUTH_DEFAULT_CLIENT_NAME, OAUTH_MAX_CLIENT_NAME_LENGTH } from './oauth.constants.ts';
import { OAuthError } from './oauth.errors.ts';

const HIDDEN_EVERYWHERE = new RegExp(HIDDEN_CHARACTERS.source, 'g');

/** Sets the headers of a response that carries (or may carry) a credential: never stored by a cache (RFC 6749 section 5.1). */
export function noStore(res: Response): void {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
}

/**
 * Reads the parameters of a form (`application/x-www-form-urlencoded`) the token and revocation endpoints take: every parameter must be one string. A parameter that is repeated (an array) or built by the parser into anything else is `invalid_request`, never silently the first or the last.
 *
 * @param req The request, its body already parsed by `express.urlencoded` (`extended: false`).
 * @returns The parameters, in an object with no prototype.
 * @throws {OAuthError} `invalid_request` when the body is missing or a parameter is not a single string.
 */
export function formParameters(req: Request): Readonly<Record<string, string>> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null) {
    throw new OAuthError('invalid_request', 'The request must be a form');
  }
  const parameters: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [name, value] of Object.entries(body)) {
    if (typeof value !== 'string') {
      throw new OAuthError('invalid_request', 'Every parameter must be given once');
    }
    parameters[name] = value;
  }
  return parameters;
}

/**
 * Cleans the name a client declared before anybody reads it (the consent page, the list of the connected apps, the activity log): the hidden and control characters (including the bidirectional overrides) go, whitespace is collapsed, the text is normalized, cut at
 * {@link OAUTH_MAX_CLIENT_NAME_LENGTH} without splitting a surrogate pair, and a name left empty becomes {@link OAUTH_DEFAULT_CLIENT_NAME}. It is a text typed by a stranger: it is never verified and never used as anything but a label.
 *
 * @param name The declared name (any value).
 */
export function cleanClientName(name: unknown): string {
  if (typeof name !== 'string') {
    return OAUTH_DEFAULT_CLIENT_NAME;
  }
  const flat = name.replace(HIDDEN_EVERYWHERE, ' ').normalize('NFC').replace(/\s+/g, ' ').trim();
  const cut = flat.slice(0, OAUTH_MAX_CLIENT_NAME_LENGTH);
  const whole = (/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).toWellFormed().trim();
  return whole === '' ? OAUTH_DEFAULT_CLIENT_NAME : whole;
}

/**
 * The PKCE challenge of a verifier (RFC 7636 `S256`): the base64url of the SHA-256 of the verifier, without padding.
 *
 * @param verifier The code verifier.
 */
export function s256(verifier: string): string {
  return createHash('sha256').update(verifier, 'utf8').digest('base64url');
}
