/**
 * The protocol of the MCP server of the statistics: JSON-RPC 2.0 messages over the Streamable HTTP transport, stateless, native (no SDK). This module is pure: it classifies what a client sent and builds what the server answers;
 * the HTTP side is `mcp.router.ts`, the tools are `mcp.tools.ts`.
 * @module
 */

/** The revisions of the protocol the server speaks, the latest first. */
export const MCP_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26'] as const);

/** The revision the server answers `initialize` with when the client asks for one it does not know. */
export const MCP_LATEST_PROTOCOL_VERSION = MCP_PROTOCOL_VERSIONS[0];

/** The revision assumed when a request carries no `MCP-Protocol-Version` header (the previous revision, as the transport says). */
export const MCP_DEFAULT_PROTOCOL_VERSION = '2025-03-26';

/** Name and version the server presents in `initialize`. */
export const MCP_SERVER_INFO = Object.freeze({ name: 'flood-cloud-statistics', title: 'Flood Cloud statistics', version: '1.0.0' } as const);

/** Longest string id of a request that is accepted. */
export const MCP_MAX_ID_LENGTH = 64;

/** Longest `progressToken` that is accepted. */
export const MCP_MAX_PROGRESS_TOKEN_LENGTH = 64;

/** The characters a string `progressToken` may have. */
const PROGRESS_TOKEN = /^[A-Za-z0-9._-]+$/;

/** The error codes of JSON-RPC 2.0 the server uses. */
export const RPC_ERRORS = Object.freeze({
  /** The body is not JSON. HTTP `400`. */
  PARSE_ERROR: -32700,
  /** The body is JSON but not a request the server accepts (a batch, a response, a malformed envelope, an unsupported protocol version). HTTP `400`. */
  INVALID_REQUEST: -32600,
  /** The method does not exist. */
  METHOD_NOT_FOUND: -32601,
  /** The parameters of a method are not valid (an unknown tool among them). */
  INVALID_PARAMS: -32602,
} as const);

/** A JSON-RPC request id: a string of at most {@link MCP_MAX_ID_LENGTH} characters or a safe integer (never `null`, never a fraction). */
export type RpcId = string | number;

/** What the server made of the body of a request. */
export type RpcMessage =
  /** A request: it has an `id` and gets a response. */
  | { readonly kind: 'request'; readonly id: RpcId; readonly method: string; readonly params: Readonly<Record<string, unknown>> | undefined }
  /** A notification: no `id`, no response (HTTP `202`). */
  | { readonly kind: 'notification'; readonly method: string }
  /** Anything else: the reason, and the `id` when it could be read (for the error response). */
  | { readonly kind: 'invalid'; readonly reason: string; readonly id: RpcId | null };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Whether a value is an acceptable request id. */
export const isRpcId = (value: unknown): value is RpcId => (typeof value === 'string' && value.length >= 1 && value.length <= MCP_MAX_ID_LENGTH) || (typeof value === 'number' && Number.isSafeInteger(value));

/** The members a message of the protocol may have: nothing else is accepted. */
const MEMBERS: ReadonlySet<string> = new Set(['jsonrpc', 'id', 'method', 'params']);

/**
 * Classifies the parsed body of a request. A batch (an array), a response of the client (the server never sends a request), a message that is not exactly JSON-RPC 2.0 (`jsonrpc`, `id`, `method`, `params` and nothing else),
 * an `id` that is not a string of up to 64 characters or a safe integer, and a `params` that is not an object are `invalid`.
 *
 * @param body What the JSON parser produced.
 * @returns The request, the notification, or why it is invalid.
 */
export function classifyMessage(body: unknown): RpcMessage {
  if (Array.isArray(body)) {
    return { kind: 'invalid', reason: 'Batching is not supported', id: null };
  }
  if (!isRecord(body)) {
    return { kind: 'invalid', reason: 'The message must be a JSON object', id: null };
  }
  const id = Object.hasOwn(body, 'id') ? body['id'] : undefined;
  if (Object.hasOwn(body, 'id') && !isRpcId(id)) {
    return { kind: 'invalid', reason: 'The id must be a string of up to 64 characters or an integer', id: null };
  }
  const known = Object.hasOwn(body, 'id') ? (id as RpcId) : null;
  if (body['jsonrpc'] !== '2.0') {
    return { kind: 'invalid', reason: 'The message must be JSON-RPC 2.0', id: known };
  }
  if (typeof body['method'] !== 'string' || body['method'] === '') {
    return { kind: 'invalid', reason: Object.hasOwn(body, 'result') || Object.hasOwn(body, 'error') ? 'The server does not accept responses' : 'The method is missing', id: known };
  }
  if (Object.keys(body).some((key) => !MEMBERS.has(key))) {
    return { kind: 'invalid', reason: 'The message has members the protocol does not define', id: known };
  }
  const params = body['params'];
  if (Object.hasOwn(body, 'params') && !isRecord(params)) {
    return { kind: 'invalid', reason: 'The params must be an object', id: known };
  }
  const method = body['method'];
  return known === null ? { kind: 'notification', method } : { kind: 'request', id: known, method, params: Object.hasOwn(body, 'params') ? (params as Record<string, unknown>) : undefined };
}

/**
 * The `progressToken` of a request: in `params._meta`, a string of up to 64 characters `[A-Za-z0-9._-]` or a safe integer. Any other value is not a token (the request is then answered without progress).
 *
 * @param params The `params` of the request.
 * @returns The token, or `undefined`.
 */
export function progressTokenOf(params: Readonly<Record<string, unknown>> | undefined): string | number | undefined {
  const meta = params?.['_meta'];
  const token = isRecord(meta) ? meta['progressToken'] : undefined;
  if (typeof token === 'string') {
    return token.length >= 1 && token.length <= MCP_MAX_PROGRESS_TOKEN_LENGTH && PROGRESS_TOKEN.test(token) ? token : undefined;
  }
  return typeof token === 'number' && Number.isSafeInteger(token) ? token : undefined;
}

/**
 * The revision to answer `initialize` with: the one the client asks for when the server speaks it, the latest otherwise (the client then decides whether it can go on).
 *
 * @param requested The `protocolVersion` of the client.
 */
export function negotiatedVersion(requested: unknown): string {
  return (MCP_PROTOCOL_VERSIONS as readonly unknown[]).includes(requested) ? (requested as string) : MCP_LATEST_PROTOCOL_VERSION;
}

/**
 * Whether the `MCP-Protocol-Version` header of a request after `initialize` is acceptable: absent (the default revision is assumed) or one the server speaks.
 *
 * @param header The value of the header, `undefined` when absent.
 */
export const isSupportedVersionHeader = (header: string | undefined): boolean => header === undefined || (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(header);

/** A JSON-RPC response with a result. */
export const rpcResult = (id: RpcId, result: unknown): object => ({ jsonrpc: '2.0', id, result });

/** A JSON-RPC response with an error (`id` is `null` when the request had none that could be read). */
export const rpcError = (id: RpcId | null, code: number, message: string): object => ({ jsonrpc: '2.0', id, error: { code, message } });
