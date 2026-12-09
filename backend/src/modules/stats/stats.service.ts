import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { isUmActive } from '../../shared/security/um-elevation.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { UserScope } from '../../shared/security/scope/scope.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { StatsCatalogInput, StatsClient, StatsExportResource, StatsFile, StatsResource, StatsStreamLine } from './stats-client.ts';
import { STATS_ROLES, STATS_TOKEN_MAX_PLACES } from './stats-token.ts';
import type { CrmTokenPart, CustomerData, StatsRole, StatsTokenContext, UserLabels } from './stats-token.ts';
import type { StatsIndexGuard } from './stats.indexes.ts';
import { statsPlacesOf, statsShapeOf } from './stats.schemas.ts';
import type { StatsExportBody, StatsPlacesAsked, StatsQueryBody } from './stats.schemas.ts';

/** Language of the names in the answer when the user's own is not a two-letter code. */
export const STATS_DEFAULT_LANGUAGE = 'it';

/**
 * Statistics queries one user may have in progress at the same time in one process of the backend. A query can hold a slot of the statistics service (8 per replica) for up to a minute, a streamed one for up to 15: without this cap the per-minute limit of a user
 * (30 by default) would let one user take every slot of the service and answer `BUSY` to everyone else.
 */
export const STATS_MAX_IN_FLIGHT_PER_USER = 2;

/**
 * Statistics queries one group may have in progress at the same time in one process of the backend, whoever asks. It keeps the users of one group, each within his own cap, from taking together the slots of the
 * statistics service (8 per replica) and leaving the other groups with `BUSY`.
 */
export const STATS_MAX_IN_FLIGHT_PER_GROUP = 6;

/**
 * Streams (`.../stats/query/stream` and `.../stats/export/stream`) one group may have in progress at the same time in one process of the backend, whoever asks: a stream lasts up to 15 minutes, so they are the slots that run out first.
 * All the limits of this module are per process of the backend, not per cluster: with N replicas the group may have N times as many.
 */
export const STATS_MAX_STREAMS_PER_GROUP = 3;

/** Streams in progress at the same time in one process of the backend, whoever asks (`BUSY` beyond it). */
export const STATS_MAX_STREAMS_PER_PROCESS = 12;

/** Exports in progress at the same time for one user in one process of the backend (`RATE_LIMITED` beyond it). A streamed export holds no file (the chunks go from the service to the client one by one); one that is not streamed assembles up to 15 MB in memory. */
export const STATS_MAX_EXPORTS_PER_USER = 1;

/** Exports in progress at the same time for one group in one process of the backend (`RATE_LIMITED` beyond it). */
export const STATS_MAX_EXPORTS_PER_GROUP = 1;

/** Exports (streamed or not) in progress at the same time in one process of the backend (`BUSY` beyond it): they are the longest calls of the service and each holds one of its slots, and a non-streamed one assembles up to 15 MB in memory. */
export const STATS_MAX_EXPORTS_PER_PROCESS = 2;

/**
 * The credential a statistics request was authenticated with, which a long request asks about again before its answer goes out: a backoffice session (`/v1`), a personal MCP token (`/mcp`) or an OAuth grant (`/mcp`, the grant, not the access token, which rotates).
 * The kind says where to look it up, never how much to trust it: all are read again, with the user behind them.
 */
export type StatsCredential =
  | {
      readonly kind: 'session';
      /** Id of the session. */
      readonly id: ObjectId;
    }
  | {
      readonly kind: 'mcp';
      /** Id of the personal token. */
      readonly id: ObjectId;
    }
  | {
      readonly kind: 'mcpOAuth';
      /** Id of the OAuth grant the access token belongs to. */
      readonly grantId: ObjectId;
    };

/**
 * Asks again, after a long extraction and before its answer goes out, whether the caller may still have it: the credential of the request (the session, or the MCP token) is not revoked or expired, the user is active and still has the role, the module and the group of the token, and the
 * places of the token are still inside his perimeter, and the UM elevation is still on when the token says UM.
 */
export type StatsRevalidate = (check: { readonly credential: StatsCredential; readonly userId: ObjectId; readonly token: StatsTokenContext }) => Promise<boolean>;

/**
 * What makes a call one of the CRM (step ST13b), set only by the CRM module: the part the backend signs into the token (what the caller may include and the profiling window of the group) and the two paths of the service the call goes to (the module names them, the statistics do not know them).
 * Such a call goes through the same checks, slots, caps, indexes and token as a query of the statistics, with three differences: only a `SA`, `CA` or `PA` may make it, the token is of the `crm` family and never carries the UM modality, and the question asked again
 * before the answer goes out is whether the caller still has `crm:read` (and, for what the token includes, `contacts:read` and `stats:read`).
 */
export interface StatsCrmCall extends CrmTokenPart {
  /** The path of the stream of the route and the one of its streamed export on the service. */
  readonly paths: { readonly stream: string; readonly exportStream: string };
}

/**
 * The data of the customers a credential may read, as the backend signs it into the token: `full` for a session of a user of the backoffice, `aggregate` for every other credential (closed in doubt: a credential that is not a session, now or in the future, gets the protected form). It is never a field of
 * the context of a call and never a choice of the caller: it follows from the credential alone.
 *
 * @param credential The credential of the request.
 * @returns `full` for a session, `aggregate` for anything else.
 */
export function customerDataOf(credential: StatsCredential): CustomerData {
  return credential.kind === 'session' ? 'full' : 'aggregate';
}

/** What a statistics query needs besides the body. */
export interface StatsQueryContext {
  /** Aborts the call to the statistics service when the client closes its connection. */
  readonly signal: AbortSignal;
  /** The credential of the request (the session, or the MCP token), which is asked again at the end of a long extraction. */
  readonly credential: StatsCredential;
  /** End of the UM elevation of the session, `null` without one: the modality is on only while it is in the future. */
  readonly umUntil: Date | null;
  /**
   * How the users are named in the answer, signed into the token: `userName` for every call of the MCP, `full` for `/v1` and the CRM. Required, with no default, so that a new caller must choose; the service still forces `userName` for a credential of the MCP, whatever is said here.
   */
  readonly userLabels: UserLabels;
  /**
   * The resource of the statistics service the body is for (`query` when absent): the generic query, the advanced report, the comparison of two perimeters or a named view. Everything else (perimeter, slots, token, revalidation) is the same; only the path called and the places checked
   * differ (for a comparison, or a view of two sides, the places of both sides).
   */
  readonly resource?: StatsResource;
  /** Present for a call of the CRM, absent for every call of the statistics; see {@link StatsCrmCall}. */
  readonly crm?: StatsCrmCall;
  /**
   * Only for a call of the CRM (step ST13c): what is done with the `data` of a query once the caller was asked again whether he may still have it and the answer is about to go out (the writes of the tags that customers earned, which must not happen for an answer that is not given).
   * It receives the `data` of the service and gives back the `data` to send. It must not throw. It is not called for an export (a file has no `data`).
   */
  readonly finalize?: (data: unknown) => Promise<unknown>;
}

/** The context of an export: the same as {@link StatsQueryContext}, but a named view has no export, so `views` is excluded at compile time. */
export type StatsExportContext = Omit<StatsQueryContext, 'resource'> & { readonly resource?: StatsExportResource };

/**
 * What takes the lines of a stream: it is called once, with the open stream, after every check has passed and the statistics service has accepted the call, and the in-flight slots stay taken until it returns
 * (it should return when the stream has ended or the client has left).
 */
export type StatsStreamRelay = (lines: AsyncIterable<StatsStreamLine>) => Promise<void>;

/** Business rules of the statistics: who may ask what, and what the statistics service is told about it. */
export interface StatsService {
  /**
   * Answers a query of the semantic layer. The perimeter (`places`) is computed here from the authentication and signed into the token: the whole group for a platform administrator, a dealer and a group administrator, the places of his
   * companies for a company administrator, his own places for a place administrator. The places the client asks for are checked against it: one outside is `PLACE_NOT_FOUND`, never silently dropped. The body goes to the service as it is.
   *
   * @param principal The authenticated caller (the route already requires `stats:read`).
   * @param access Verified access to the group, which names its cluster.
   * @param body The body, whose minimum form the route has checked.
   * @param context The signal of the client and the UM elevation of its session.
   * @returns The `data` of the answer of the statistics service.
   * @throws {AppError} `STATS_UNAVAILABLE` when the service is not configured; `NOT_FOUND` for a place outside the perimeter, or when the perimeter has none; `VALIDATION_ERROR` when the places in play are more than 1000;
   * `RATE_LIMITED` (with `Retry-After: 1`) when the user has already {@link STATS_MAX_IN_FLIGHT_PER_USER} queries in progress in this process, or his group {@link STATS_MAX_IN_FLIGHT_PER_GROUP}
   * (a refusal never leaves a slot taken, of the user or of the group);
   * and whatever the client of the service throws (`VALIDATION_ERROR`, `STATS_TOO_HEAVY`, `BUSY`, `STATS_TIMEOUT`, `PROVIDER_ERROR`...).
   */
  query(principal: AuthPrincipal, access: GroupAccess, body: StatsQueryBody, context: StatsQueryContext): Promise<unknown>;

  /**
   * Produces the file of an export (CSV, XLSX or PDF) of the statistics service. Everything {@link StatsService.query} does is done here the same way, on `body.query.places`: the perimeter, the places check, the role, the caps of queries in progress
   * (an export and a query of the same user, or of the same group, count together), the indexes, the language and the token. The body goes to the service as it is.
   *
   * @param principal The authenticated caller (the route already requires `stats:read`).
   * @param access Verified access to the group, which names its cluster.
   * @param body The body, whose minimum form the route has checked.
   * @param context The signal of the client and the UM elevation of its session.
   * @returns The file, with its content type.
   * @throws {AppError} The same errors as {@link StatsService.query}.
   */
  export(principal: AuthPrincipal, access: GroupAccess, body: StatsExportBody, context: StatsExportContext): Promise<StatsFile>;

  /**
   * The streamed twin of {@link StatsService.query}: the same checks, perimeter, token, and in-flight slots (shared code), but the answer is a stream of lines handed to `relay`. Whatever is refused before the stream opens throws as in the query
   * (so the route answers plain JSON); the slots of the user and of the group are held until `relay` returns, and given back whatever happens.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param body The body, as for {@link StatsService.query}.
   * @param context The signal of the client and the UM elevation.
   * @param relay What carries the lines to the client.
   * @throws {AppError} The errors of {@link StatsService.query} before the stream opens.
   */
  queryStream(principal: AuthPrincipal, access: GroupAccess, body: StatsQueryBody, context: StatsQueryContext, relay: StatsStreamRelay): Promise<void>;

  /**
   * The streamed twin of {@link StatsService.export}; see {@link StatsService.queryStream}.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param body The body, as for {@link StatsService.export}.
   * @param context The signal of the client and the UM elevation.
   * @param relay What carries the lines to the client.
   * @throws {AppError} The errors of {@link StatsService.export} before the stream opens.
   */
  exportStream(principal: AuthPrincipal, access: GroupAccess, body: StatsExportBody, context: StatsExportContext, relay: StatsStreamRelay): Promise<void>;

  /**
   * A plain JSON call (no stream) of the CRM to a route of the service that has none: the checks, slots, token and revalidation of {@link StatsService.query}, with `path` as the route the token is signed for.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param body The body sent as it is.
   * @param context A context with its `crm` part.
   * @param path The route of the service, signed into the token.
   * @returns The `data` of the answer of the service.
   * @throws {AppError} The errors of {@link StatsService.query}.
   */
  plain(principal: AuthPrincipal, access: GroupAccess, body: StatsQueryBody, context: StatsQueryContext, path: string): Promise<unknown>;

  /**
   * The description of the semantic layer (`POST /internal/v1/catalog` of the statistics service), in the language of the user, kept in memory per language for {@link STATS_CATALOG_TTL_MS}: it describes the layer, not a group, so one answer serves everybody
   * (a failure is never kept). The same checks as a query (role, perimeter, slots of the user and of the group, token), with the whole perimeter of the caller; the answer is not asked again whether the caller may have it (it holds no data of any group).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group, which names its cluster.
   * @param context The signal of the client and the credential of the request (no `resource`).
   * @returns The `data` of the answer of the service.
   * @throws {AppError} The errors of {@link StatsService.query} that apply before the call, and `PROVIDER_ERROR` or `STATS_TIMEOUT` when the service fails.
   */
  catalog(principal: AuthPrincipal, access: GroupAccess, context: StatsQueryContext): Promise<unknown>;

  /**
   * The description of the semantic layer as it is in memory, without asking anybody anything and without taking a slot: the copy for an MCP client (`customerData: 'aggregate'`, never the one read for the backoffice) of the language if it was read, else the other one, `undefined` when none was read (or it is older than {@link STATS_CATALOG_TTL_MS}).
   *
   * @param language The language of the caller (`it`, anything else is `en`).
   */
  cachedCatalog(language: string): unknown;

  /**
   * The description of the semantic layer for a user, from memory or, when it is not there, from the statistics service, **without** the in-flight slots of the user and of the group, the limits of the statistics and the perimeter checks of a query: the route
   * reads no database and the answer holds no data of any group. The token is signed as usual for the group, the cluster, the actor and the language of the user. The call has a time limit of {@link STATS_CATALOG_TIMEOUT_MS} and at most one is in flight
   * per process and language (the other callers wait for it); a failure is never kept.
   *
   * @param principal The authenticated caller (a role of the statistics).
   * @param access Verified access to his group.
   * @param credential The credential of the request: the way the users are named and the data of the customers the description may mention (`customerData`: `aggregate` has no dimension `customer` and no filter `customers`) follow from it, and the copy in memory is kept per language and data of the customers.
   * @returns The `data` of the description.
   * @throws {AppError} `STATS_UNAVAILABLE` (not configured), `FORBIDDEN` (a role the statistics do not accept), `NOT_FOUND` (nothing in his perimeter), `PROVIDER_ERROR` or `STATS_TIMEOUT` (the service failed or was too slow).
   */
  catalogFor(principal: AuthPrincipal, access: GroupAccess, credential: StatsCredential): Promise<unknown>;

  /**
   * The guides of the statistics (`POST /internal/v1/guides` of the statistics service: the glossary and the guide of each table and chart, `{ lang, guides }`), as they are in memory for an MCP client (`customerData: 'aggregate'`, never the copy read for the backoffice), without asking anybody anything and without taking a slot: only the ones of the language
   * (the texts of a guide are not of any use in the other one), `undefined` when they were not read or are older than {@link STATS_CATALOG_TTL_MS}.
   *
   * @param language The language of the caller (`it`, anything else is `en`).
   */
  cachedGuides(language: string): unknown;

  /**
   * The guides for a user, from memory or, when they are not there, from the statistics service, under the same rules as {@link StatsService.catalogFor}: no slots, no limits of the statistics, no perimeter check beyond "something in it", the language of the user, a time limit of
   * {@link STATS_CATALOG_TIMEOUT_MS}, at most one read in flight per process and language, a failure never kept, {@link STATS_CATALOG_TTL_MS} in memory. The guides are static texts of the service and hold no data of any group.
   *
   * @param principal The authenticated caller (a role of the statistics).
   * @param access Verified access to his group.
   * @param credential As {@link StatsService.catalogFor}.
   * @returns The `data` of the answer: `{ lang, guides }`.
   * @throws {AppError} As {@link StatsService.catalogFor}.
   */
  guidesFor(principal: AuthPrincipal, access: GroupAccess, credential: StatsCredential): Promise<unknown>;

  /**
   * Reads the description of the layer and the guides in both languages and keeps them, for the start of the process (nobody is asking yet): signed with a context of the system (no group, no user: the all-zero ids), same limits as {@link StatsService.catalogFor}.
   *
   * @throws {AppError} As {@link StatsService.catalogFor}; the caller logs it and goes on.
   */
  warmCatalog(): Promise<void>;
}

/** Longest the read of the description of the layer may take outside a query, in milliseconds. */
export const STATS_CATALOG_TIMEOUT_MS = 5000;

/** The id of the system in the token of the read of the description made at start: it names no group and no user. */
const SYSTEM_ID = '0'.repeat(24);

/** How long the description of the semantic layer is kept in memory, in milliseconds: it changes only with a release of the statistics service. */
export const STATS_CATALOG_TTL_MS = 600_000;

/** Dependencies of {@link createStatsService}. */
export interface StatsDeps {
  /** The client of the statistics service; `null` when it is not configured. */
  readonly client: StatsClient | null;
  /** The user, for his language. */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Creates the indexes of the statistics, once per group and process. */
  readonly indexes: StatsIndexGuard;
  /** Asks again whether the caller may still have the answer, before it is given. */
  readonly revalidate: StatsRevalidate;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Time limit of the read of the description of the layer, in milliseconds ({@link STATS_CATALOG_TIMEOUT_MS}; a test shortens it). */
  readonly catalogTimeoutMs?: number;
}

/** The places of the perimeter of a caller: `'all'`, or the ids (hexadecimal) of the places of his companies or of his own. */
export function perimeterOf(scope: UserScope): 'all' | readonly string[] {
  switch (scope.kind) {
    case 'platform':
    case 'dealer':
    case 'group':
      return 'all';
    case 'companies':
    case 'places':
      return scope.placeIds.map((id) => id.toHexString());
    case 'none':
      throw new AppError('FORBIDDEN');
  }
}

/** Whether a role is one the statistics accept. */
export const isStatsRole = (role: string): role is StatsRole => (STATS_ROLES as readonly string[]).includes(role);

/** Whether a role is one the CRM accepts: the group administrator and, with the permission, the company and place administrators; never the PSA or a dealer. */
export const isCrmRole = (role: string): boolean => role === 'SA' || role === 'CA' || role === 'PA';

/**
 * Builds the service of the statistics.
 *
 * @param deps Client of the service (or `null`), users, the guard of the indexes and the clock.
 */
export function createStatsService(deps: StatsDeps): StatsService {
  const { client, users, indexes } = deps;
  /** Queries in progress by user id; an entry leaves the map when its last query ends. */
  const inFlight = new Map<string, number>();
  /** Queries in progress by group id; an entry leaves the map when its last query ends. */
  const inFlightGroups = new Map<string, number>();
  /** Gives a slot back: the entry leaves the map when it was the last one. */
  const release = (slots: Map<string, number>, key: string): void => {
    const left = (slots.get(key) as number) - 1;
    if (left === 0) {
      slots.delete(key);
    } else {
      slots.set(key, left);
    }
  };
  /** Streams in progress, by group id, and in the process. */
  const streamsOfGroups = new Map<string, number>();
  let streams = 0;
  /** Exports in progress by user id and by group id, and in the process. */
  const exportsOfUsers = new Map<string, number>();
  const exportsOfGroups = new Map<string, number>();
  let exportsRunning = 0;
  /**
   * The part common to the query and the export, streamed or not: checks the role and the places asked for against the perimeter, takes a slot per user and per group (and the ones of the streams and of the exports, which the process has fewer of), and runs `work` with the client,
   * the context of the token, the signal that stops the call (the client leaving, or the caller losing his rights) and `recheck`, which `work` calls before it gives the answer away. The slots are always given back.
   */
  const guarded = async <T>(
    principal: AuthPrincipal,
    access: GroupAccess,
    wanted: StatsPlacesAsked,
    context: StatsQueryContext,
    shape: { readonly streamed: boolean; readonly export: boolean },
    work: (call: { client: StatsClient; token: StatsTokenContext; signal: AbortSignal; recheck: () => Promise<boolean> }) => Promise<T>,
  ): Promise<T> => {
    if (client === null) {
      throw new AppError('STATS_UNAVAILABLE');
    }
    if (!isStatsRole(principal.role) || (context.crm !== undefined && !isCrmRole(principal.role))) {
      throw new AppError('FORBIDDEN');
    }
    const perimeter = perimeterOf(principal.scope);
    let places: 'all' | readonly string[] = perimeter;
    if (perimeter !== 'all') {
      const inside = new Set(perimeter);
      if (!wanted.named.every((id) => inside.has(id))) {
        throw new AppError('NOT_FOUND');
      }
      // The token carries only what was asked for: the least the query needs (the whole perimeter when some part of it names no place).
      places = wanted.open ? perimeter : wanted.named;
      if (places.length === 0) {
        throw new AppError('NOT_FOUND');
      }
      if (places.length > STATS_TOKEN_MAX_PLACES) {
        throw new AppError('VALIDATION_ERROR', { message: 'The places in play are more than 1000: select the places to read', details: wanted.fields.map((field) => ({ field, issue: 'tooMany' })) });
      }
    }
    const userId = principal.userId.toHexString();
    const running = inFlight.get(userId) ?? 0;
    if (running >= STATS_MAX_IN_FLIGHT_PER_USER) {
      throw new AppError('RATE_LIMITED', { message: 'Too many statistics queries in progress: wait for the previous ones', headers: { 'Retry-After': '1' } });
    }
    const groupId = access.groupId.toHexString();
    const groupRunning = inFlightGroups.get(groupId) ?? 0;
    if (groupRunning >= STATS_MAX_IN_FLIGHT_PER_GROUP) {
      throw new AppError('RATE_LIMITED', { message: 'Too many statistics queries in progress for the group: wait for the previous ones', headers: { 'Retry-After': '1' } });
    }
    const groupStreams = streamsOfGroups.get(groupId) ?? 0;
    if (shape.streamed && groupStreams >= STATS_MAX_STREAMS_PER_GROUP) {
      throw new AppError('RATE_LIMITED', { message: 'Too many statistics streams in progress for the group: wait for the previous ones', headers: { 'Retry-After': '5' } });
    }
    const userExports = exportsOfUsers.get(userId) ?? 0;
    const groupExports = exportsOfGroups.get(groupId) ?? 0;
    if (shape.export && (userExports >= STATS_MAX_EXPORTS_PER_USER || groupExports >= STATS_MAX_EXPORTS_PER_GROUP)) {
      throw new AppError('RATE_LIMITED', { message: 'An export is already in progress: wait for it', headers: { 'Retry-After': '5' } });
    }
    if ((shape.streamed && streams >= STATS_MAX_STREAMS_PER_PROCESS) || (shape.export && exportsRunning >= STATS_MAX_EXPORTS_PER_PROCESS)) {
      throw new AppError('BUSY', { headers: { 'Retry-After': '5' } });
    }
    // Every check passed before any slot is taken: a refusal leaves nothing occupied.
    inFlight.set(userId, running + 1);
    inFlightGroups.set(groupId, groupRunning + 1);
    if (shape.streamed) {
      streamsOfGroups.set(groupId, groupStreams + 1);
      streams += 1;
    }
    if (shape.export) {
      exportsRunning += 1;
      exportsOfUsers.set(userId, userExports + 1);
      exportsOfGroups.set(groupId, groupExports + 1);
    }
    try {
      // The indexes are asked for, not waited for: the first query of a group may be slow, the next ones are not.
      void indexes.ensure(principal, access);
      const language = (await users.findById(principal.userId))?.user.language.toLowerCase().split(/[-_]/, 1)[0] ?? '';
      const token: StatsTokenContext = {
        groupId,
        cluster: access.clusterId,
        actor: { kind: 'user', id: userId, role: principal.role },
        places,
        // A CRM call never carries the UM modality, whatever the session has.
        um: context.crm === undefined && isUmActive(context.umUntil, deps.now()),
        lang: /^[a-z]{2}$/.test(language) ? language : STATS_DEFAULT_LANGUAGE,
        // Defence in depth: whatever the context says, a call that is not a session never gets the full names of the users, nor the data of the customers.
        userLabels: context.credential.kind === 'session' ? context.userLabels : 'userName',
        customerData: customerDataOf(context.credential),
        family: context.crm === undefined ? 'stats' : 'crm',
        ...(context.crm === undefined ? {} : { crm: { contactData: context.crm.contactData, margin: context.crm.margin, profilingMonths: context.crm.profilingMonths } }),
      };
      const revoked = new AbortController();
      const recheck = async (): Promise<boolean> => {
        const allowed = await deps.revalidate({ credential: context.credential, userId: principal.userId, token });
        if (!allowed) {
          // Whatever the service is still doing for him stops now.
          revoked.abort();
        }
        return allowed;
      };
      return await work({ client, token, signal: AbortSignal.any([context.signal, revoked.signal]), recheck });
    } finally {
      release(inFlight, userId);
      release(inFlightGroups, groupId);
      if (shape.streamed) {
        release(streamsOfGroups, groupId);
        streams -= 1;
      }
      if (shape.export) {
        exportsRunning -= 1;
        release(exportsOfUsers, userId);
        release(exportsOfGroups, groupId);
      }
    }
  };
  /**
   * The lines of a stream, except that the final one of a query (`result`) and the ones that bound a file (`fileStart`, before the first byte of the file goes out, and `fileEnd`) go out only if the caller may still have them: otherwise it is an `UNAUTHENTICATED` error line,
   * the service is told to stop, and nothing else follows (a file whose end never comes is not a file for the client).
   */
  async function* checked(lines: AsyncIterable<StatsStreamLine>, recheck: () => Promise<boolean>, finalize?: (data: unknown) => Promise<unknown>): AsyncGenerator<StatsStreamLine> {
    for await (const line of lines) {
      if ((line.type === 'result' || line.type === 'fileStart' || line.type === 'fileEnd') && !(await recheck())) {
        yield { type: 'error', error: new AppError('UNAUTHENTICATED') };
        return;
      }
      if (line.type === 'result' && finalize !== undefined) {
        const data = await finalize(line.data);
        yield { type: 'result', data, raw: Buffer.from(JSON.stringify({ type: 'result', data })) };
        continue;
      }
      yield line;
    }
  }
  /** What a non-streamed answer needs: the same question, asked once the service has answered. */
  const confirmed = async <T>(answer: Promise<T>, recheck: () => Promise<boolean>): Promise<T> => {
    const value = await answer;
    if (!(await recheck())) {
      throw new AppError('UNAUTHENTICATED');
    }
    return value;
  };
  /** The language a copy is for: `it` or `en`. */
  const languageKey = (language: string): 'it' | 'en' => (language === 'it' ? 'it' : 'en');
  /** The key a copy is kept under: the language and the data of the customers it may mention, so a copy read for the backoffice is never served to an MCP client and the other way round. */
  const copyKey = (language: string, customerData: CustomerData): string => `${languageKey(language)}:${customerData}`;
  /**
   * A read of the statistics service that gives the same answer to everybody (the description of the layer, the guides), kept in memory per language for {@link STATS_CATALOG_TTL_MS}: nothing in it depends on a group, so one answer serves all. `read` asks the
   * service; a failure is never kept; at most one read is in flight per language in the process, the other callers wait for it.
   */
  const sharedRead = (read: (stats: StatsClient, input: StatsCatalogInput) => Promise<unknown>) => {
    const kept = new Map<string, { readonly at: number; readonly data: unknown }>();
    const reading = new Map<string, Promise<unknown>>();
    const fresh = (key: string): unknown => {
      const entry = kept.get(key);
      return entry !== undefined && deps.now() - entry.at < STATS_CATALOG_TTL_MS ? entry.data : undefined;
    };
    return {
      /** What is in memory for a key and is not old, `undefined` otherwise. */
      fresh,
      /** Keeps an answer under a key. */
      keep: (key: string, data: unknown): void => void kept.set(key, { at: deps.now(), data }),
      /** Reads with the token of a context (no slot, no limit), from memory when it is there. */
      fetch: (token: StatsTokenContext): Promise<unknown> => {
        if (client === null) {
          return Promise.reject(new AppError('STATS_UNAVAILABLE'));
        }
        const key = copyKey(token.lang, token.customerData);
        const known = fresh(key);
        if (known !== undefined) {
          return Promise.resolve(known);
        }
        let pending = reading.get(key);
        if (pending === undefined) {
          pending = read(client, { context: token, signal: AbortSignal.timeout(deps.catalogTimeoutMs ?? STATS_CATALOG_TIMEOUT_MS) })
            .then((data) => {
              kept.set(key, { at: deps.now(), data });
              return data;
            })
            .finally(() => void reading.delete(key));
          reading.set(key, pending);
        }
        return pending;
      },
    };
  };
  /** The descriptions of the semantic layer by language, and the guides. */
  const catalogs = sharedRead((stats, input) => stats.catalog(input));
  const guides = sharedRead((stats, input) => stats.guides(input));
  const NO_PLACES: StatsPlacesAsked = { named: [], open: true, fields: [] };
  /** The token of a read that is not a query (the description of the layer, the guides): signed for the group, the cluster, the actor and the language of the user, with his whole perimeter and never UM. */
  const tokenOfUser = async (principal: AuthPrincipal, access: GroupAccess, credential: StatsCredential): Promise<StatsTokenContext> => {
    if (!isStatsRole(principal.role)) {
      throw new AppError('FORBIDDEN');
    }
    const perimeter = perimeterOf(principal.scope);
    const places = perimeter === 'all' ? perimeter : perimeter.slice(0, STATS_TOKEN_MAX_PLACES);
    if (places !== 'all' && places.length === 0) {
      throw new AppError('NOT_FOUND');
    }
    const language = (await users.findById(principal.userId))?.user.language.toLowerCase().split(/[-_]/, 1)[0] ?? '';
    return {
      groupId: access.groupId.toHexString(),
      cluster: access.clusterId,
      actor: { kind: 'user', id: principal.userId.toHexString(), role: principal.role },
      places,
      um: false,
      lang: /^[a-z]{2}$/.test(language) ? language : STATS_DEFAULT_LANGUAGE,
      userLabels: credential.kind === 'session' ? 'full' : 'userName',
      customerData: customerDataOf(credential),
      family: 'stats',
    };
  };
  /** The `resource` member of a call of the client: nothing for the generic query. */
  const resourceOf = (context: StatsQueryContext): { resource?: StatsResource; path?: string } => ({
    ...(context.resource === undefined ? {} : { resource: context.resource }),
    ...(context.crm === undefined ? {} : { path: context.crm.paths.stream }),
  });
  /** The `resource` member of an export: a named view has none (asking for it is a defect of the caller, never a request: the routes do not exist). */
  const exportResourceOf = (context: StatsExportContext): { resource?: StatsExportResource; path?: string } => {
    // The type already excludes `views`; the check stays for a caller that got round it, and runs before a slot is taken or a token signed.
    const resource = context.resource as StatsResource | undefined;
    if (resource === 'views') {
      throw new Error('A named view cannot be exported');
    }
    return { ...(resource === undefined ? {} : { resource }), ...(context.crm === undefined ? {} : { path: context.crm.paths.exportStream }) };
  };
  const QUERY = { streamed: false, export: false } as const;
  const EXPORT = { streamed: false, export: true } as const;
  const QUERY_STREAM = { streamed: true, export: false } as const;
  const EXPORT_STREAM = { streamed: true, export: true } as const;
  /** The places a body asks for, whichever the resource: for a comparison, or a view of two sides, those of both sides. */
  const wanted = (context: StatsQueryContext, query: StatsQueryBody): StatsPlacesAsked => statsPlacesOf(statsShapeOf(context.resource), query);
  return {
    query: (principal, access, body, context) =>
      guarded(principal, access, wanted(context, body), context, QUERY, async ({ client: stats, token, signal, recheck }) => {
        const data = await confirmed(stats.query({ context: token, body, signal, ...resourceOf(context) }), recheck);
        return context.finalize === undefined ? data : context.finalize(data);
      }),
    plain: (principal, access, body, context, path) =>
      guarded(principal, access, wanted(context, body), context, QUERY, ({ client: stats, token, signal, recheck }) => confirmed(stats.queryPlain({ context: token, body, signal, path }), recheck)),
    export: async (principal, access, body, context) => {
      const target = exportResourceOf(context);
      return guarded(principal, access, wanted(context, body.query), context, EXPORT, ({ client: stats, token, signal, recheck }) =>
        confirmed(stats.exportFile({ context: token, body, signal, format: body.format, ...target }), recheck),
      );
    },
    queryStream: (principal, access, body, context, relay) =>
      guarded(principal, access, wanted(context, body), context, QUERY_STREAM, async ({ client: stats, token, signal, recheck }) =>
        relay(checked(await stats.queryStream({ context: token, body, signal, ...resourceOf(context) }), recheck, context.finalize)),
      ),
    exportStream: async (principal, access, body, context, relay) => {
      const target = exportResourceOf(context);
      return guarded(principal, access, wanted(context, body.query), context, EXPORT_STREAM, async ({ client: stats, token, signal, recheck }) =>
        relay(checked(await stats.exportStream({ context: token, body, signal, format: body.format, ...target }), recheck)),
      );
    },
    catalogFor: async (principal, access, credential) => catalogs.fetch(await tokenOfUser(principal, access, credential)),
    guidesFor: async (principal, access, credential) => guides.fetch(await tokenOfUser(principal, access, credential)),
    warmCatalog: async () => {
      // The warm-up is for the MCP (its tools list reads this copy): so the users are named by user name only and the data of the customers is the aggregate form. The copy for the backoffice is read when it is asked for.
      const system = { groupId: SYSTEM_ID, cluster: null, actor: { kind: 'user' as const, id: SYSTEM_ID, role: 'SA' as const }, places: 'all' as const, um: false, userLabels: 'userName' as const, customerData: 'aggregate' as const, family: 'stats' as const };
      await Promise.all([catalogs, guides].flatMap((shared) => [shared.fetch({ ...system, lang: 'it' }), shared.fetch({ ...system, lang: 'en' })]));
    },
    // Only the MCP reads these two, so only the aggregate copy is ever given: a copy read for the backoffice is under another key.
    cachedCatalog: (language) => catalogs.fresh(copyKey(language, 'aggregate')) ?? catalogs.fresh(copyKey(languageKey(language) === 'it' ? 'en' : 'it', 'aggregate')),
    cachedGuides: (language) => guides.fresh(copyKey(language, 'aggregate')),
    catalog: (principal, access, context) =>
      guarded(principal, access, NO_PLACES, context, QUERY, async ({ client: stats, token, signal }) => {
        const key = copyKey(token.lang, token.customerData);
        const known = catalogs.fresh(key);
        if (known !== undefined) {
          return known;
        }
        const data = await stats.catalog({ context: token, signal });
        catalogs.keep(key, data);
        return data;
      }),
  };
}
