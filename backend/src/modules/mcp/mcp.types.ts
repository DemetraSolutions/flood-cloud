import type { ObjectId } from 'mongodb';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { StatsCredential, StatsStreamRelay } from '../stats/stats.service.ts';

/** The languages of the fixed texts of the MCP server (the summary of a result): the one of the user when it is Italian, English otherwise. */
export type McpLanguage = 'it' | 'en';

/**
 * Verified context of a request authenticated with a personal MCP token or an OAuth access token, stored in `res.locals.mcp` (next to `res.locals.auth`, the principal rebuilt from the user of the token). Everything in it is computed by the server
 * on every request, never taken from the client.
 */
export interface McpPrincipal {
  /** Marks the MCP principal. */
  readonly kind: 'mcp';
  /** Id of the credential whose limits the request counts in: the personal token, or the OAuth grant (not the access token, which rotates: the limits of a grant survive the rotation). */
  readonly tokenId: ObjectId;
  /** Owner of the token or of the grant. */
  readonly userId: ObjectId;
  /** Whether the credential holds the scope of the aggregated trends of the customers, which the user chose when he made it. Read from the stored credential on every request, never from the client. Every credential made before the scope existed says `false`. */
  readonly customerTrends: boolean;
  /** `oauth` when the request came with an OAuth access token (`tokenId` is then the id of the grant); absent for a personal token. */
  readonly via?: 'oauth';
}

/** The parts of a tool call the trends of the customers need. */
export interface McpTrendsCall {
  /** Stops the work when the client leaves, the token is revoked during the call or the time runs out. */
  readonly signal: AbortSignal;
  /** The credential of the call: the personal token or the OAuth grant of the MCP, never a session. */
  readonly credential: StatsCredential;
}

/** One call ready to run: everything that needs the database is already read. */
export interface McpTrendsRun {
  /** The finished answer when it needs no call to the statistics service (nothing to count), `null` otherwise. */
  readonly local: Readonly<Record<string, unknown>> | null;
  /** Runs the call in one piece and returns the `data` of the service, not yet checked. */
  query(): Promise<unknown>;
  /** Runs the call as a stream: the lines go to `relay`. */
  queryStream(relay: StatsStreamRelay): Promise<void>;
  /**
   * Checks and rebuilds the `data` of the service into the answer that goes out: only the members of a closed list, every invariant of the protection checked again, and the places and the dates compared with what the backend expects.
   *
   * @throws {AppError} `PROVIDER_ERROR` when the answer is not of the expected form or breaks an invariant.
   */
  finish(data: unknown): Promise<Readonly<Record<string, unknown>>>;
}

/** A validated request for the trends of the customers. */
export interface McpTrendsRequest {
  /** The section asked for, from a closed list: the only part of the request that goes into the fixed text of the answer. */
  readonly section: string;
  /**
   * Reads what the call needs (the definitions of the group the user may see, the profiling window) and builds the call.
   *
   * @throws {AppError} `VALIDATION_ERROR` for an id that is not a definition of the group, `FORBIDDEN` for a credential that is a session, `PAYLOAD_TOO_LARGE` for a call that would not fit.
   */
  start(principal: AuthPrincipal, access: GroupAccess, call: McpTrendsCall): Promise<McpTrendsRun>;
}

/** The definition of the tool as the service describes it (the server adds the name and the annotations). */
export interface McpTrendsDefinition {
  readonly title: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  readonly outputSchema: Readonly<Record<string, unknown>>;
}

/** The aggregated trends of the customers, as the MCP server sees them: a service injected by the composition, which knows nothing of what is behind it. */
export interface McpCustomerTrends {
  /** Whether the user may use the tool: the permission to read the customers' section of the backoffice. */
  available(principal: AuthPrincipal): boolean;
  /** The definition of the tool for `tools/list`. */
  definition(): McpTrendsDefinition;
  /**
   * Validates the arguments by allowlist.
   *
   * @throws {AppError} `VALIDATION_ERROR` with the fields and the issues.
   */
  parse(args: Readonly<Record<string, unknown>> | undefined): McpTrendsRequest;
}
