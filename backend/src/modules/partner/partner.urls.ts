import { API_PREFIXES } from '../../shared/http/surfaces.ts';

/**
 * The public URL of the token endpoint of the partner API, derived from `API_PUBLIC_BASE_URL` and nothing else (never rebuilt from `Host` or `X-Forwarded-*`): it is the `aud` an assertion must carry, character by character, and the
 * `htu` of the DPoP proof of the token request.
 *
 * @param base `API_PUBLIC_BASE_URL`, normalized (no trailing slash).
 * @returns The URL.
 */
export function partnerTokenUrlOf(base: string): string {
  return `${base}${API_PREFIXES.partner}/oauth/token`;
}
