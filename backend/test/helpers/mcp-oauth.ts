import { createHash, randomBytes } from 'node:crypto';
import type { Document, ObjectId } from 'mongodb';
import { TEST_PASSWORD } from './backoffice.ts';
import { startMcpWorld } from './mcp.ts';
import type { McpWorld } from './mcp.ts';
import type { Reply } from './users.ts';

/** The origin of the backoffice the OAuth worlds are configured with (it is also in the CORS allowlist). */
export const BACKOFFICE = 'https://backoffice.example.test';

/** The redirect URI of claude.ai that the default configuration allows. */
export const CLAUDE_CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

/** What a raw HTTP exchange with the OAuth server looks like once read. */
export interface Raw {
  readonly status: number;
  readonly headers: Headers;
  readonly text: string;
  readonly json: any;
}

/** The PKCE pair of a flow. */
export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}

/** The pair of a verifier and its `S256` challenge. */
export function pkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** A world with the OAuth server turned on, and the helpers of its flows. */
export interface OAuthWorld extends McpWorld {
  /** `https://api.example.test/api` and `/mcp` of it: what the server announces. */
  readonly issuer: string;
  readonly resource: string;
  /** A request to the OAuth server (no redirect followed), the body read. */
  raw(method: string, path: string, init?: { headers?: Record<string, string>; body?: string }): Promise<Raw>;
  /** `POST /oauth/register` with a JSON body. */
  register(body?: unknown, headers?: Record<string, string>): Promise<Raw>;
  /** The id of a client registered with the redirect URI of claude.ai. */
  newClient(overrides?: Record<string, unknown>): Promise<{ clientId: string; redirectUri: string }>;
  /** `GET /oauth/authorize` with these parameters (an `undefined` value leaves the parameter out; an array repeats it). */
  authorize(params: Record<string, string | string[] | undefined>): Promise<Raw>;
  /** `POST /oauth/token` with a form. */
  token(form: Record<string, string | string[] | undefined>, headers?: Record<string, string>): Promise<Raw>;
  /** `POST /oauth/revoke` with a form. */
  revokeToken(form: Record<string, string | undefined>): Promise<Raw>;
  /** Registers a client and authorizes: the id of the pending request, the PKCE pair and the client. */
  start(options?: { scope?: string; redirectUri?: string; state?: string | null; client?: { clientId: string; redirectUri: string } }): Promise<{ id: string; clientId: string; redirectUri: string; pkce: Pkce; state: string | null }>;
  /** `POST /v1/oauth/consent/<id>` as a user. */
  decide(actor: ObjectId, id: string, body: Record<string, unknown>): Promise<Reply<any>>;
  /** A whole flow up to the tokens: registers, authorizes, approves as `actor` and exchanges the code. */
  connect(actor: ObjectId, options?: { scope?: string; customerTrends?: boolean; redirectUri?: string; client?: { clientId: string; redirectUri: string } }): Promise<{ accessToken: string; refreshToken: string; clientId: string; grantId: ObjectId; code: string; verifier: string; redirectUri: string; response: Raw }>;
  /** The documents of `mcpOAuthGrants`. */
  grants(filter?: Document): Promise<Document[]>;
}

/**
 * Starts the MCP world with the OAuth server configured (`BACKOFFICE_PUBLIC_URL` and its CORS origin) and the policy `mcpTokens` enabled.
 *
 * @param env Environment overrides.
 * @param enabled Whether the policy starts `enabled` (the default).
 */
export async function startOAuthWorld(env: Record<string, string | undefined> = {}, enabled = true): Promise<OAuthWorld> {
  const base = await startMcpWorld({ BACKOFFICE_PUBLIC_URL: BACKOFFICE, CORS_ALLOWED_ORIGINS: BACKOFFICE, ...env }, enabled);
  const baseUrl = base.world.office.app.baseUrl;
  const issuer = 'https://api.example.test/api';
  const raw: OAuthWorld['raw'] = async (method, path, init = {}) => {
    const response = await fetch(`${baseUrl}${path}`, { method, redirect: 'manual', headers: init.headers ?? {}, ...(init.body === undefined ? {} : { body: init.body }) });
    const text = await response.text();
    let json: unknown;
    try {
      json = text === '' ? undefined : JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: response.status, headers: response.headers, text, json };
  };
  const form = (values: Record<string, string | string[] | undefined>): string => {
    const search = new URLSearchParams();
    for (const [name, value] of Object.entries(values)) {
      for (const item of value === undefined ? [] : Array.isArray(value) ? value : [value]) {
        search.append(name, item);
      }
    }
    return search.toString();
  };
  const register: OAuthWorld['register'] = (body = { redirect_uris: [CLAUDE_CALLBACK], client_name: 'Claude' }, headers = {}) =>
    raw('POST', '/oauth/register', { headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const newClient: OAuthWorld['newClient'] = async (overrides = {}) => {
    const made = await register({ redirect_uris: [CLAUDE_CALLBACK], client_name: 'Claude', ...overrides });
    if (made.status !== 201) {
      throw new Error(`registering a client answered ${String(made.status)}: ${made.text}`);
    }
    return { clientId: made.json.client_id as string, redirectUri: (made.json.redirect_uris as string[])[0]! };
  };
  const authorize: OAuthWorld['authorize'] = (params) => raw('GET', `/oauth/authorize?${form(params)}`);
  const start: OAuthWorld['start'] = async (options = {}) => {
    const client = options.client ?? (await newClient());
    const challenge = pkce();
    const state = options.state === undefined ? 'state-1' : options.state;
    const redirectUri = options.redirectUri ?? client.redirectUri;
    const reply = await authorize({ response_type: 'code', client_id: client.clientId, redirect_uri: redirectUri, state: state ?? undefined, code_challenge: challenge.challenge, code_challenge_method: 'S256', scope: options.scope ?? 'mcp:stats', resource: `${issuer}/mcp` });
    const location = reply.headers.get('location');
    if (reply.status !== 302 || location === null || !location.startsWith(`${BACKOFFICE}/oauth/consent#request=fc_mrq_`)) {
      throw new Error(`authorizing answered ${String(reply.status)} ${String(location)}`);
    }
    return { id: new URLSearchParams(new URL(location).hash.slice(1)).get('request')!, clientId: client.clientId, redirectUri, pkce: challenge, state };
  };
  const token: OAuthWorld['token'] = (values, headers = {}) => raw('POST', '/oauth/token', { headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: form(values) });
  const decide: OAuthWorld['decide'] = (actor, id, body) => base.as(actor, 'POST', `/oauth/consent/${id}`, body);
  return {
    ...base,
    issuer,
    resource: `${issuer}/mcp`,
    raw,
    register,
    newClient,
    authorize,
    token,
    revokeToken: (values) => raw('POST', '/oauth/revoke', { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(values) }),
    start,
    decide,
    connect: async (actor, options = {}) => {
      const flow = await start(options);
      const approved = await decide(actor, flow.id, { decision: 'approve', password: TEST_PASSWORD, ...(options.customerTrends === undefined ? {} : { customerTrends: options.customerTrends }) });
      if (approved.status !== 200) {
        throw new Error(`approving answered ${String(approved.status)}: ${JSON.stringify(approved.body)}`);
      }
      const code = new URL(approved.body.data.redirectUrl as string).searchParams.get('code')!;
      const response = await token({ grant_type: 'authorization_code', code, code_verifier: flow.pkce.verifier, redirect_uri: flow.redirectUri, client_id: flow.clientId });
      if (response.status !== 200) {
        throw new Error(`exchanging the code answered ${String(response.status)}: ${response.text}`);
      }
      const grant = (await base.ctx.databases.common().collection('mcpOAuthGrants').findOne({ clientId: flow.clientId }))!;
      return { accessToken: response.json.access_token as string, refreshToken: response.json.refresh_token as string, clientId: flow.clientId, grantId: grant['_id'] as ObjectId, code, verifier: flow.pkce.verifier, redirectUri: flow.redirectUri, response };
    },
    grants: (filter = {}) => base.ctx.databases.common().collection('mcpOAuthGrants').find(filter).toArray(),
  };
}
