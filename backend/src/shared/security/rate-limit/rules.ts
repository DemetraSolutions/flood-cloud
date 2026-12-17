import type { Request, Response } from 'express';
import { clientIpKey } from '../client-ip.ts';
import { normalizeUsername } from '../username.ts';
import type { Config } from '../../../config.ts';
import type { RateLimitRule } from './rate-limit.ts';
import { STATS_UM_FAILURES_DAILY_BUCKET } from './rate-limiter.ts';

/** The rate limit rules of the platform (`doc/Security-Model.md` section 7). */
export interface RateLimitRules {
  /** Login attempts per username (normalized: trimmed, lower case). Reads the body. */
  readonly loginPerUsername: RateLimitRule;
  /** Login attempts per client IP address. */
  readonly loginPerIp: RateLimitRule;
  /** Refresh attempts per client IP address. */
  readonly refreshPerIp: RateLimitRule;
  /** Username availability checks per authenticated user. */
  readonly usernameCheckPerUser: RateLimitRule;
  /** User creations and password resets per authenticated user: each runs a scrypt hash. */
  readonly userCredentialsPerUser: RateLimitRule;
  /** Attempts to change the password per authenticated user (same threshold as the login per username). */
  readonly passwordChangePerUser: RateLimitRule;
  /** Failed authentications per client IP on `/v1`; successful requests never count (offices behind NAT). */
  readonly unauthenticatedPerIp: RateLimitRule;
  /** Browser error reports per authenticated user. */
  readonly clientErrorsPerUser: RateLimitRule;
  /** Image uploads per authenticated user: each decodes and resizes an image and writes five objects to the storage. */
  readonly mediaUploadPerUser: RateLimitRule;
  /** Image uploads per authenticated user per day (a quota: the storage has no deletion in step 6B). */
  readonly mediaUploadPerUserDaily: RateLimitRule;
  /** Image uploads per group per day, whoever uploads them. Runs after the group is verified. */
  readonly mediaUploadPerGroupDaily: RateLimitRule;
  /** CSV exports of the diagnostics per authenticated user: each reads every device of the perimeter. */
  readonly diagnosticsExportPerUser: RateLimitRule;
  /** CSV exports of the electronic documents in error per authenticated user: each reads every document of the perimeter. */
  readonly errorDocumentsExportPerUser: RateLimitRule;
  /** Reads of the rooms log of a group (list and export) per authenticated user per minute. */
  readonly roomsLogPerUser: RateLimitRule;
  /** CSV exports of the rooms log of a group per authenticated user, on top of {@link RateLimitRules.roomsLogPerUser}: each reads up to a whole perimeter of one month. */
  readonly roomsLogExportPerUser: RateLimitRule;
  /** CSV and ZIP exports of the documents of a group per authenticated user: each reads up to a whole perimeter. */
  readonly documentsExportPerUser: RateLimitRule;
  /** Pages of the reports by lot and by serial number of a group per authenticated user: each scans the tracked products (up to a bounded number) or the movements of a lot, so they have a bucket of their own on top of {@link RateLimitRules.apiPerUser}. */
  readonly lotReportsPerUser: RateLimitRule;
  /** Calculation previews of a document per authenticated user: the form asks for one at every change, and each reads the catalog lines it names. */
  readonly documentsPreviewPerUser: RateLimitRule;
  /** Writes of the warehouse per authenticated user: movements, corrections, transfers, productions, counts and confirmation of an inventory, supplier orders of a reorder. */
  readonly warehouseWritePerUser: RateLimitRule;
  /** Imports of the tobacco price list per authenticated user per hour: each parses a workbook of up to 10 MB and replaces the whole collection. */
  readonly tobaccosImportPerUser: RateLimitRule;
  /** Company lookups on Cerved per authenticated user: each is two paid calls to the provider. */
  readonly cervedLookupPerUser: RateLimitRule;
  /** Company lookups on Cerved per authenticated user per day (a cap on the cost, next to the per-minute rule). */
  readonly cervedLookupPerUserDaily: RateLimitRule;
  /** Failed authentications per client IP on `/public/v1`, apart from the ones of `/v1` (the public surface is called by servers, `/v1` by offices behind a NAT). */
  readonly unauthenticatedPublicPerIp: RateLimitRule;
  /** Failed authentications per client IP on `/partner/v1`, apart from the ones of the other surfaces; also counts the refused requests of the token endpoint (see `partnerTokenFailurePerIp` use). */
  readonly unauthenticatedPartnerPerIp: RateLimitRule;
  /** Requests to the token endpoint of the partner API per client IP, whatever their outcome. Runs before the body is read. */
  readonly partnerTokenPerIp: RateLimitRule;
  /** Access tokens an integrator may ask for per minute; the subject is the integrator id, known only from a verified assertion, so the service consumes it with the bucket and limit of this rule (the key is never derived from the request). */
  readonly partnerTokenPerIntegrator: RateLimitRule;
  /** Creations, changes, key operations, suspensions and revocations of integrators, and the grants of the groups, per authenticated user. */
  readonly integratorAdminPerUser: RateLimitRule;
  /** Attempts of the password asked again by the integrator operations, per authenticated user (the same threshold as the login per username). */
  readonly integratorPasswordPerUser: RateLimitRule;
  /** Every `/v1` request per authenticated user (always applied to `user` routes by the route builder). */
  readonly apiPerUser: RateLimitRule;
  /** Every `/v1` request per authenticated user per hour: the sustained use, applied after {@link RateLimitRules.apiPerUser} by `sustainedRateLimit`. */
  readonly apiPerUserHour: RateLimitRule;
  /** Every `/v1` request per authenticated user per day (UTC), like {@link RateLimitRules.apiPerUserHour}. */
  readonly apiPerUserDay: RateLimitRule;
  /** Every `/v1` request per store key (the route builder applies it to every route a store key may call, and to no other: the per-user rule would let a store through with no limit, its key being the user's). */
  readonly apiPerStore: RateLimitRule;
  /** Activation code exchanges per client IP address: the route is anonymous, so this runs before the body is read. */
  readonly storeActivationPerIp: RateLimitRule;
  /** Writes of the catalog (products and categories) per store key per minute, declared by the write routes of `/store-context/catalog`. */
  readonly storeCatalogWritePerStore: RateLimitRule;
  /** Writes of the sales per store key per minute, declared by the write routes of `/store-context/sales`: a budget of its own, apart from the catalog and the contacts, because a till back online sends the sales of days. */
  readonly storeSalesWritePerStore: RateLimitRule;
  /** Writes of the state of the tables per store key per minute, declared by the write routes of `/store-context/table-states`: a budget of its own, checked before the operator and the body. */
  readonly storeTableStatesWritePerStore: RateLimitRule;
  /** Writes of the warehouse per store key per minute, declared by the write routes of `/store-context/warehouse` (step MG8): a budget of its own, checked before the operator and the body. */
  readonly storeWarehouseWritePerStore: RateLimitRule;
  /** Writes of the orders of the integrations per store key per minute, declared by the write routes of `/store-context/integration-orders`: a budget of its own, checked before the operator and the body. */
  readonly storeIntegrationOrdersWritePerStore: RateLimitRule;
  /** Writes of the table reservations (the write and the deletion of one) per store key per minute: the point of sale sends one after every change. Runs before the operator and the body. */
  readonly storeTableReservationsWritePerStore: RateLimitRule;
  /** Writes of the payments of the tables per store key per minute, declared by the write routes of `/store-context/table-payments`: the capability and the outcomes. */
  readonly storeTablePaymentsWritePerStore: RateLimitRule;
  /** Openings of the events stream of the server of a point of sale per store key per minute (`GET /store-context/events/stream`): the server reconnects with a growing wait, so a loop is bounded here. Runs before the stream is opened. */
  readonly storeStreamPerStore: RateLimitRule;
  /** Writes per public API key per minute, declared by the write routes of `/public/v1` (the catalog, the contacts and the advanced loyalty cards share this one budget). */
  readonly publicCatalogWritePerKey: RateLimitRule;
  /** Creations and cancellations of orders per public API key per minute (`POST /public/v1/orders` and its cancellation share this budget). */
  readonly publicOrdersWritePerKey: RateLimitRule;
  /** Creations of orders per point of sale per minute, over every key: it is not a route rule (the place is known after the validation), the service takes from it before it writes. */
  readonly publicOrdersPerPlace: Readonly<{ bucket: string; limit: number }>;
  /** Creations of orders of one public API key in one point of sale, consumed by the service before {@link RateLimitRules.publicOrdersPerPlace}. */
  readonly publicOrdersPerKeyPlace: Readonly<{ bucket: string; limit: number }>;
  /** Creations, changes and cancellations of table reservations per public API key per minute (`POST /public/v1/table-reservations`, its `PATCH` and its cancellation share this budget). */
  readonly publicReservationsWritePerKey: RateLimitRule;
  /** Creations of table reservations per point of sale per minute, over every key: taken by the service before it writes, with the same limit as the one of the orders but its own counter. */
  readonly publicReservationsPerPlace: Readonly<{ bucket: string; limit: number }>;
  /** Creations of table reservations of one public API key in one point of sale, consumed by the service before {@link RateLimitRules.publicReservationsPerPlace}, with the same limit as the one of the orders but its own counter. */
  readonly publicReservationsPerKeyPlace: Readonly<{ bucket: string; limit: number }>;
  /** Holds, confirmations and releases of table payments of one integrator per minute, together (`table-payments-write:integrator`): runs before the body is read. */
  readonly tablePaymentsWritePerIntegrator: RateLimitRule;
  /** Reads of payments and of bills of the tables of one integrator per minute (the lazy expiry of holds writes, so reads are bounded too). */
  readonly tablePaymentsReadPerIntegrator: RateLimitRule;
  /** Holds of table payments of one integrator in one point of sale per minute, consumed by the service before {@link RateLimitRules.tablePaymentsPerPlace}. */
  readonly tablePaymentsPerIntegratorPlace: Readonly<{ bucket: string; limit: number }>;
  /** Holds of table payments in one point of sale per minute, over every integrator. */
  readonly tablePaymentsPerPlace: Readonly<{ bucket: string; limit: number }>;
  /** Creations and cancellations of activation codes and revocations of store keys per authenticated user. */
  readonly storeKeyAdminPerUser: RateLimitRule;
  /** Creations, changes and revocations of public API keys per authenticated user. */
  readonly apiKeyAdminPerUser: RateLimitRule;
  /** Reads, in clear, of the keys of the integrations of a group per authenticated user per minute (the PSA and the dealers). */
  readonly integrationKeyReadPerUser: RateLimitRule;
  /** Creations, changes and deletions of countries and provinces per authenticated user per minute (the PSA only). */
  readonly countriesAdminPerUser: RateLimitRule;
  /** Bulk restores, deletions and emptying of the trash per authenticated user per minute: one call is one request, whatever the number of items. */
  readonly trashAdminPerUser: RateLimitRule;
  /** Definitive deletions of contacts per authenticated user per hour, counted by the service for every contact (alone or in a bulk call): each one searches the collections of the legacy that have no index. */
  readonly contactDeletePerUser: RateLimitRule;
  /** Cleanings of the open bills of a place per authenticated user per hour ({@link TABLE_STATES_CLEAR_PER_HOUR}): each one deletes the bills a point of sale keeps as its backup. Runs before the work. */
  readonly tableStatesClearPerUser: RateLimitRule;
  /** Writes of the price list, of the price overrides of a dealer, of the renewal bases and of the month closures per authenticated user per minute (the PSA only). */
  readonly activationsAdminPerUser: RateLimitRule;
  /** CSV exports of the statements of the activations per authenticated user: each reads the lines of a dealer for a month. */
  readonly activationsExportPerUser: RateLimitRule;
  /** Queries of the statistics per authenticated user per minute: each can run an aggregation of up to a minute on the analytics node. Runs before the body is read. */
  readonly statsPerUser: RateLimitRule;
  /** Exports of the statistics per authenticated user per minute, on top of {@link RateLimitRules.statsPerUser}: each renders a file (up to a PDF with charts) on the statistics service. Runs before the body is read. */
  readonly statsExportPerUser: RateLimitRule;
  /** Requests to the CRM per authenticated user per minute ({@link CRM_REQUESTS_PER_MINUTE}), a counter of its own (`crm:user`): runs before the body is read. */
  readonly crmPerUser: RateLimitRule;
  /** Calls of the aggregated trends of the customers an AI client makes, per authenticated user per minute ({@link MCP_TRENDS_PER_MINUTE}, `mcp-trends:user`): a counter of its own, so that an AI client in a loop never uses the minute of the CRM pages of the same user ({@link RateLimitRules.crmPerUser}, which stays for `/v1`). Counted by the MCP tool, never by a route. */
  readonly mcpTrendsPerUser: RateLimitRule;
  /** Calls of the aggregated trends of the customers an AI client makes, per authenticated user per day ({@link MCP_TRENDS_PER_DAY}, `mcp-trends-day:user`), on top of {@link RateLimitRules.mcpTrendsPerUser}: a quota that bounds how many differently shaped aggregates one user can ask for. Counted by the MCP tool, never by a route. */
  readonly mcpTrendsPerUserDaily: RateLimitRule;
  /** Creations of deferred and summary invoices in bulk per authenticated user per minute ({@link DEFERRED_INVOICE_BATCHES_PER_MINUTE}, `deferred-invoices:user`), on top of the global per-user limit: each one makes up to 20 invoices, one transaction each. Runs before the body is read. */
  readonly deferredInvoicesPerUser: RateLimitRule;
  /** Exports of the personal lists of the CRM per authenticated user per minute ({@link CRM_EXPORTS_PER_MINUTE}, `crm-export:user`), on top of {@link RateLimitRules.crmPerUser}. Runs before the body is read. */
  readonly crmExportPerUser: RateLimitRule;
  /** Searches of the data per authenticated user per minute ({@link SEARCH_REQUESTS_PER_MINUTE}, `search:user`), on top of the global per-user limit: each one queries several collections. Runs before the query is read. */
  readonly searchPerUser: RateLimitRule;
  /**
   * Pages of the large lists (sales, documents, warehouse movements, closures, cash and work shifts) sorted by anything but their indexed date, per authenticated user per minute (`RATE_LIMIT_COMPUTED_SORT_PER_USER`, `computed-sort:user`), on top of the global per-user
   * limit: each such page is an aggregation over the whole filtered set (up to `MAX_SORTED_ROWS` documents). The key is the raw `sort` of the query, read before it is validated: a request without `sort`, or with an indexed one ({@link isIndexedSort}), does not count.
   */
  readonly computedSortPerUser: RateLimitRule;
  /**
   * Reads of the figures of the home page (the counters of the platform, the counters of a group and the overview of the activations, one counter for the three) per authenticated user per minute (`RATE_LIMIT_HOME_PER_USER`, `home:user`), on top of the global per-user
   * limit: nothing is cached, so each read counts live (up to 100000 products and contacts with no index) or runs the billing engine. The home page makes at most three of them, so the default allows twenty openings a minute.
   */
  readonly homePerUser: RateLimitRule;
  /** Bulk writes with no rule of their own (the deletion of many documents, the reset of the invoiced state of many sales) per authenticated user per minute (`RATE_LIMIT_BULK_WRITE_PER_USER`, `bulk-write:user`), on top of the global per-user limit: one call is up to 100 writes, each with the rules of the single one. Runs before the body is read. */
  readonly bulkWritePerUser: RateLimitRule;
  /** Writes of the CRM (tags, segments, manual tagging) per authenticated user per minute ({@link CRM_WRITES_PER_MINUTE}, `crm-write:user`), on top of {@link RateLimitRules.crmPerUser} for the bulk tagging. Runs before the body is read. */
  readonly crmWritePerUser: RateLimitRule;
  /** Writes of the fLite accounts (create and change) per authenticated user per minute ({@link FLITE_WRITES_PER_MINUTE}, `flite-write:user`), on top of the global per-user limit: a creation hashes a password and runs a transaction. Runs before the body is read. */
  readonly fliteWritePerUser: RateLimitRule;
  /** Computations of the free slots of the calendar per authenticated user per minute ({@link CALENDAR_AVAILABILITY_PER_MINUTE}, `calendar-availability:user`), on top of the global per-user limit: each one reads the bookings of a day and runs the algorithm. Runs before the body is read. */
  readonly calendarAvailabilityPerUser: RateLimitRule;
  /** Writes of the calendar (bookings and events: create, change, move, delete) per authenticated user per minute ({@link CALENDAR_WRITES_PER_MINUTE}, `calendar-write:user`), on top of the global per-user limit: a booking is a transaction with locks. Runs before the body is read. */
  readonly calendarWritePerUser: RateLimitRule;
  /** Attempts to turn on the UM modality of the statistics per authenticated user (the same threshold as the login per username and as the change of the PIN, a counter of its own). */
  readonly statsUmPerUser: RateLimitRule;
  /**
   * Wrong PINs of the UM modality per user per day (UTC), counted by the UM service only for the refusals: at {@link STATS_UM_FAILURES_PER_DAY} the elevation is locked for the rest of the day, before the PIN is even compared. The per-minute
   * rule {@link RateLimitRules.statsUmPerUser} alone would let a 3-digit PIN be guessed in hours.
   */
  readonly statsUmFailuresPerUserDaily: RateLimitRule;
  /** Failed authentications per client IP on `/mcp`, apart from the ones of `/v1` (a client of the MCP server is not an office behind a NAT, and what it guesses there must never lock one out of `/v1`, nor the other way round). */
  readonly mcpUnauthenticatedPerIp: RateLimitRule;
  /** Every request to `/mcp` per MCP token per minute ({@link MCP_REQUESTS_PER_MINUTE}): applied by the router of the MCP server right after the authentication and before the body is read. */
  readonly mcpPerToken: RateLimitRule;
  /** Creations of MCP tokens per authenticated user per hour ({@link MCP_TOKEN_CREATIONS_PER_HOUR}): each one runs a scrypt (the password is asked again). Runs before the body is read. */
  readonly mcpTokenCreatePerUser: RateLimitRule;
  /** Attempts to create an MCP token per authenticated user (the same threshold as the login per username): the password is asked again, so a stolen access token cannot be used to guess it. A counter of its own. Runs before the body is read. */
  readonly mcpTokenPasswordPerUser: RateLimitRule;
  /** Dynamic registrations of OAuth clients per client IP per hour ({@link OAUTH_REGISTRATIONS_PER_IP_PER_HOUR}): wide, because the registrations of claude.ai come from the shared egress addresses of Anthropic. Runs before the body is read. */
  readonly oauthRegisterPerIp: RateLimitRule;
  /** Dynamic registrations of OAuth clients of the whole platform per day ({@link OAUTH_REGISTRATIONS_PER_DAY}): the cap on what anonymous registrations can store. Runs before the body is read. */
  readonly oauthRegisterGlobalDaily: RateLimitRule;
  /** Authorization requests of the OAuth server per client IP per minute: each stores a pending request. Runs before anything is read. */
  readonly oauthAuthorizePerIp: RateLimitRule;
  /** Token requests (code and refresh) per `client_id` per minute ({@link OAUTH_TOKEN_REQUESTS_PER_CLIENT}). Reads the body, so it runs after the parser. */
  readonly oauthTokenPerClient: RateLimitRule;
  /** Revocation requests per `client_id` per minute (the same threshold as the token requests). Reads the body, so it runs after the parser. */
  readonly oauthRevokePerClient: RateLimitRule;
  /** Failed requests of the token and revocation endpoints per client IP (the same threshold as the failed authentications of `/mcp`, a counter of its own): successful requests never count. */
  readonly oauthFailurePerIp: RateLimitRule;
  /** Decisions on the consent of an OAuth connection per authenticated user per hour ({@link OAUTH_CONSENTS_PER_HOUR}). Runs before the body is read. */
  readonly oauthConsentPerUser: RateLimitRule;
}

/** Dynamic client registrations per IP address per hour (`oauthRegisterPerIp`): a fixed protection, not a setting. */
export const OAUTH_REGISTRATIONS_PER_IP_PER_HOUR = 300;

/** Dynamic client registrations of the whole platform per day (`oauthRegisterGlobalDaily`): a fixed protection, not a setting. */
export const OAUTH_REGISTRATIONS_PER_DAY = 5000;

/** Token requests per OAuth client per minute (`oauthTokenPerClient`): a fixed protection, not a setting. */
export const OAUTH_TOKEN_REQUESTS_PER_CLIENT = 120;

/** Authorization requests per IP address per minute (`oauthAuthorizePerIp`): a fixed protection, not a setting. */
export const OAUTH_AUTHORIZATIONS_PER_IP = 60;

/** Decisions on the consent of an OAuth connection a user may make per hour (`oauthConsentPerUser`): a fixed protection, not a setting. */
export const OAUTH_CONSENTS_PER_HOUR = 20;

/** Length of an hourly window. */
const HOUR_SECONDS = 3600;

/** Most contacts a user may delete for good per hour (`contactDeletePerUser`): a fixed protection of the database, not a setting. */
export const CONTACT_DELETE_PER_HOUR = 60;

/** Wrong PINs of the UM modality a user may make in a day (`statsUmFailuresPerUserDaily`): a fixed protection of the PIN, which is also the PIN of the point of sale, not a setting. */
export const STATS_UM_FAILURES_PER_DAY = 10;

/** Requests per minute one MCP token may make (`mcpPerToken`): a fixed protection of the statistics, not a setting. */
export const MCP_REQUESTS_PER_MINUTE = 60;

/** Requests per minute a user may make to the CRM (`crmPerUser`): a fixed protection of the statistics service, which computes everything on demand, not a setting. */
export const CRM_REQUESTS_PER_MINUTE = 20;

/** Calls of the aggregated trends of the customers an AI client may make per minute, per user (`mcpTrendsPerUser`): a fixed protection, not a setting. */
export const MCP_TRENDS_PER_MINUTE = 10;

/** Calls of the aggregated trends of the customers an AI client may make per day, per user (`mcpTrendsPerUserDaily`): a fixed protection of the anonymity of the aggregates (the more differently shaped questions, the more differences to compare), not a setting. */
export const MCP_TRENDS_PER_DAY = 200;

/** Requests per minute that create deferred and summary invoices in bulk (`deferredInvoicesPerUser`): a fixed protection of the numbering and of the send queue, not a setting. */
export const DEFERRED_INVOICE_BATCHES_PER_MINUTE = 6;

/** Exports of the personal lists of the CRM per minute a user may ask for (`crmExportPerUser`), on top of {@link CRM_REQUESTS_PER_MINUTE}: a fixed protection of the personal data, not a setting. */
export const CRM_EXPORTS_PER_MINUTE = 6;

/** Writes of the CRM per minute a user may make (`crmWritePerUser`): tags, segments, libraries and manual tagging (step ST13c), a fixed protection, not a setting. */
export const CRM_WRITES_PER_MINUTE = 30;

/** Searches of the data a user may make per minute (`searchPerUser`): the global search box asks as the user types, and every search queries several collections, so it is a fixed protection of the database, not a setting. */
export const SEARCH_REQUESTS_PER_MINUTE = 60;

/**
 * Whether the raw `sort` of a query is absent or names the indexed date of a large list (`date` or `start`, ascending or descending): such a page is a read in index order that stops at the page, never counted by {@link RateLimitRules.computedSortPerUser}.
 * Anything else (another name, a repeated parameter) counts, even when the validation refuses it afterwards.
 *
 * @param sort `req.query.sort` as received.
 */
export function isIndexedSort(sort: unknown): boolean {
  return sort === undefined || (typeof sort === 'string' && /^-?(?:date|start)$/.test(sort));
}

/** Writes of the fLite accounts a user may make per minute (`fliteWritePerUser`): a fixed protection of the accounts of the fLite app, not a setting. */
export const FLITE_WRITES_PER_MINUTE = 30;

/** Computations of the free slots of the calendar a user may ask for per minute (`calendarAvailabilityPerUser`): the booking screen asks again at every change of day or service, and each answer reads the bookings of the day in every place of the operators, so it is a fixed protection of the database, not a setting. */
export const CALENDAR_AVAILABILITY_PER_MINUTE = 120;

/** Writes of the calendar a user may make per minute (`calendarWritePerUser`): bookings and events created, changed, moved and deleted. A booking is a transaction that locks the day, so it is a fixed protection, not a setting. */
export const CALENDAR_WRITES_PER_MINUTE = 60;

/** Cleanings of the open bills of a place a user may make per hour (`tableStatesClearPerUser`): a fixed protection of the backup of the point of sale, not a setting. */
export const TABLE_STATES_CLEAR_PER_HOUR = 10;

/** MCP tokens a user may create per hour (`mcpTokenCreatePerUser`): a fixed protection, not a setting. */
export const MCP_TOKEN_CREATIONS_PER_HOUR = 10;

/** Length of a daily quota window. */
const DAY_SECONDS = 86_400;

/** A request without a resolvable address shares one bucket, so it is limited rather than skipped. */
const ip = (req: Request): string => clientIpKey(req.ip ?? 'unknown');

/** The `client_id` of a form body that carries one as a single string (an absent, repeated or oversized one is not a subject: the endpoint refuses it itself). */
const bodyClientId = (req: Request): string | null => {
  const value = (req.body as Record<string, unknown> | undefined)?.['client_id'];
  return typeof value === 'string' && value !== '' && value.length <= 200 ? value : null;
};

/**
 * Builds the rules from the configuration. The client IP is `req.ip`, which honors the configured
 * `trust proxy` (`X-Forwarded-For` is never read directly), normalized by `clientIpKey`
 * (IPv4-mapped addresses unwrapped, IPv6 reduced to its /64). Usernames use `normalizeUsername`.
 *
 * @param config Thresholds (`RATE_LIMIT_*`).
 * @returns The frozen rules.
 */
export function createRateLimitRules(config: Config): RateLimitRules {
  const perUser = (_req: Request, res: Response): string | null => res.locals.auth?.userId.toHexString() ?? null;
  return Object.freeze({
    loginPerUsername: Object.freeze({
      bucket: 'login:username',
      limit: config.rateLimitLoginPerUsername,
      needsBody: true,
      key: (req: Request) => {
        const username = (req.body as { username?: unknown } | undefined)?.username;
        const normalized = typeof username === 'string' ? normalizeUsername(username) : '';
        return normalized === '' ? null : normalized;
      },
    }),
    loginPerIp: Object.freeze({ bucket: 'login:ip', limit: config.rateLimitLoginPerIp, key: ip }),
    unauthenticatedPerIp: Object.freeze({ bucket: 'auth-fail:ip', limit: config.rateLimitUnauthenticatedPerIp, key: ip }),
    unauthenticatedPartnerPerIp: Object.freeze({ bucket: 'auth-fail:partner:ip', limit: config.rateLimitUnauthenticatedPartnerPerIp, key: ip }),
    partnerTokenPerIp: Object.freeze({ bucket: 'partner-token:ip', limit: config.rateLimitPartnerTokenPerIp, key: ip }),
    partnerTokenPerIntegrator: Object.freeze({ bucket: 'partner-token:integrator', limit: config.rateLimitPartnerTokenPerIntegrator, key: () => null }),
    integratorPasswordPerUser: Object.freeze({ bucket: 'integrator-password:user', limit: config.rateLimitLoginPerUsername, key: perUser }),
    integratorAdminPerUser: Object.freeze({ bucket: 'integratorAdmin:user', limit: config.rateLimitIntegratorAdminPerUser, key: perUser }),
    unauthenticatedPublicPerIp: Object.freeze({ bucket: 'auth-fail:public:ip', limit: config.rateLimitUnauthenticatedPublicPerIp, key: ip }),
    refreshPerIp: Object.freeze({ bucket: 'refresh:ip', limit: config.rateLimitRefreshPerIp, key: ip }),
    usernameCheckPerUser: Object.freeze({ bucket: 'usernameCheck:user', limit: config.rateLimitUsernameCheckPerUser, key: perUser }),
    userCredentialsPerUser: Object.freeze({ bucket: 'user-credentials:user', limit: config.rateLimitUserCredentialsPerUser, key: perUser }),
    passwordChangePerUser: Object.freeze({ bucket: 'password-change:user', limit: config.rateLimitLoginPerUsername, key: perUser }),
    clientErrorsPerUser: Object.freeze({ bucket: 'client-errors:user', limit: config.rateLimitClientErrorsPerUser, key: perUser }),
    mediaUploadPerUser: Object.freeze({ bucket: 'media-upload:user', limit: config.rateLimitMediaUploadPerUser, key: perUser }),
    mediaUploadPerUserDaily: Object.freeze({ bucket: 'media-upload-day:user', limit: config.rateLimitMediaUploadPerUserDaily, windowSeconds: DAY_SECONDS, key: perUser }),
    mediaUploadPerGroupDaily: Object.freeze({
      bucket: 'media-upload-day:group',
      limit: config.rateLimitMediaUploadPerGroupDaily,
      windowSeconds: DAY_SECONDS,
      needsGroup: true,
      key: (_req: Request, res: Response) => res.locals.groupAccess?.groupId.toHexString() ?? null,
    }),
    diagnosticsExportPerUser: Object.freeze({ bucket: 'diagnostics-export:user', limit: config.rateLimitDiagnosticsExportPerUser, key: perUser }),
    errorDocumentsExportPerUser: Object.freeze({ bucket: 'error-documents-export:user', limit: config.rateLimitErrorDocumentsExportPerUser, key: perUser }),
    roomsLogPerUser: Object.freeze({ bucket: 'rooms-log:user', limit: config.rateLimitRoomsLogPerUser, key: perUser }),
    roomsLogExportPerUser: Object.freeze({ bucket: 'rooms-log-export:user', limit: config.rateLimitRoomsLogExportPerUser, key: perUser }),
    documentsExportPerUser: Object.freeze({ bucket: 'documents-export:user', limit: config.rateLimitDocumentsExportPerUser, key: perUser }),
    lotReportsPerUser: Object.freeze({ bucket: 'lot-reports:user', limit: config.rateLimitLotReportsPerUser, key: perUser }),
    documentsPreviewPerUser: Object.freeze({ bucket: 'documents-preview:user', limit: config.rateLimitDocumentsPreviewPerUser, key: perUser }),
    warehouseWritePerUser: Object.freeze({ bucket: 'warehouse-write:user', limit: config.rateLimitWarehouseWritePerUser, key: perUser }),
    tobaccosImportPerUser: Object.freeze({ bucket: 'tobaccos-import:user', limit: config.rateLimitTobaccosImportPerUser, windowSeconds: HOUR_SECONDS, key: perUser }),
    cervedLookupPerUser: Object.freeze({ bucket: 'cerved-lookup:user', limit: config.rateLimitCervedLookupPerUser, key: perUser }),
    cervedLookupPerUserDaily: Object.freeze({ bucket: 'cerved-lookup-day:user', limit: config.rateLimitCervedLookupPerUserDaily, windowSeconds: DAY_SECONDS, key: perUser }),
    apiPerUser: Object.freeze({ bucket: 'api:user', limit: config.rateLimitApiPerUser, key: perUser }),
    apiPerUserHour: Object.freeze({ bucket: 'api-hour:user', limit: config.rateLimitApiPerUserHour, windowSeconds: HOUR_SECONDS, key: perUser }),
    apiPerUserDay: Object.freeze({ bucket: 'api-day:user', limit: config.rateLimitApiPerUserDay, windowSeconds: DAY_SECONDS, key: perUser }),
    apiPerStore: Object.freeze({ bucket: 'api:store', limit: config.rateLimitApiPerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeCatalogWritePerStore: Object.freeze({ bucket: 'store-catalog-write:store', limit: config.rateLimitStoreCatalogWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeSalesWritePerStore: Object.freeze({ bucket: 'store-sales-write:store', limit: config.rateLimitStoreSalesWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeTableReservationsWritePerStore: Object.freeze({ bucket: 'store-table-reservations-write:store', limit: config.rateLimitStoreTableReservationsWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeTablePaymentsWritePerStore: Object.freeze({ bucket: 'store-table-payments-write:store', limit: config.rateLimitStoreTablePaymentsWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeTableStatesWritePerStore: Object.freeze({ bucket: 'store-table-states-write:store', limit: config.rateLimitStoreTableStatesWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeWarehouseWritePerStore: Object.freeze({ bucket: 'store-warehouse-write:store', limit: config.rateLimitStoreWarehouseWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeStreamPerStore: Object.freeze({ bucket: 'store-stream:store', limit: config.rateLimitStoreStreamPerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    storeIntegrationOrdersWritePerStore: Object.freeze({ bucket: 'store-integration-orders-write:store', limit: config.rateLimitStoreIntegrationOrdersWritePerStore, key: (_req: Request, res: Response) => res.locals.store?.keyId.toHexString() ?? null }),
    publicCatalogWritePerKey: Object.freeze({ bucket: 'public-catalog-write:key', limit: config.rateLimitPublicCatalogWritePerKey, key: (_req: Request, res: Response) => res.locals.apiKey?.keyId.toHexString() ?? null }),
    publicOrdersWritePerKey: Object.freeze({ bucket: 'public-orders-write:key', limit: config.rateLimitPublicOrdersWritePerKey, key: (_req: Request, res: Response) => res.locals.apiKey?.keyId.toHexString() ?? null }),
    publicOrdersPerPlace: Object.freeze({ bucket: 'public-orders:place', limit: config.rateLimitPublicOrdersPerPlace }),
    publicOrdersPerKeyPlace: Object.freeze({ bucket: 'public-orders:key-place', limit: config.rateLimitPublicOrdersPerKeyPlace }),
    publicReservationsWritePerKey: Object.freeze({ bucket: 'public-reservations-write:key', limit: config.rateLimitPublicReservationsWritePerKey, key: (_req: Request, res: Response) => res.locals.apiKey?.keyId.toHexString() ?? null }),
    publicReservationsPerPlace: Object.freeze({ bucket: 'public-reservations:place', limit: config.rateLimitPublicOrdersPerPlace }),
    publicReservationsPerKeyPlace: Object.freeze({ bucket: 'public-reservations:key-place', limit: config.rateLimitPublicOrdersPerKeyPlace }),
    tablePaymentsWritePerIntegrator: Object.freeze({ bucket: 'table-payments-write:integrator', limit: config.rateLimitTablePaymentsWritePerIntegrator, key: (_req: Request, res: Response) => res.locals.integrator?.integratorId.toHexString() ?? null }),
    tablePaymentsPerIntegratorPlace: Object.freeze({ bucket: 'table-payments:integrator-place', limit: config.rateLimitTablePaymentsPerIntegratorPlace }),
    tablePaymentsPerPlace: Object.freeze({ bucket: 'table-payments:place', limit: config.rateLimitTablePaymentsPerPlace }),
    tablePaymentsReadPerIntegrator: Object.freeze({ bucket: 'table-payments-read:integrator', limit: config.rateLimitTablePaymentsReadPerIntegrator, key: (_req: Request, res: Response) => res.locals.integrator?.integratorId.toHexString() ?? null }),
    storeActivationPerIp: Object.freeze({ bucket: 'storeActivation:ip', limit: config.rateLimitStoreActivationPerIp, key: ip }),
    storeKeyAdminPerUser: Object.freeze({ bucket: 'storeKeyAdmin:user', limit: config.rateLimitStoreKeyAdminPerUser, key: perUser }),
    apiKeyAdminPerUser: Object.freeze({ bucket: 'apiKeyAdmin:user', limit: config.rateLimitApiKeyAdminPerUser, key: perUser }),
    integrationKeyReadPerUser: Object.freeze({ bucket: 'integrationKeyRead:user', limit: config.rateLimitIntegrationKeyReadPerUser, key: perUser }),
    countriesAdminPerUser: Object.freeze({ bucket: 'countriesAdmin:user', limit: config.rateLimitCountriesAdminPerUser, key: perUser }),
    trashAdminPerUser: Object.freeze({ bucket: 'trashAdmin:user', limit: config.rateLimitTrashAdminPerUser, key: perUser }),
    contactDeletePerUser: Object.freeze({ bucket: 'contact-delete:user', limit: CONTACT_DELETE_PER_HOUR, windowSeconds: HOUR_SECONDS, key: perUser }),
    tableStatesClearPerUser: Object.freeze({ bucket: 'table-states-clear:user', limit: TABLE_STATES_CLEAR_PER_HOUR, windowSeconds: HOUR_SECONDS, key: perUser }),
    activationsAdminPerUser: Object.freeze({ bucket: 'activationsAdmin:user', limit: config.rateLimitActivationsAdminPerUser, key: perUser }),
    activationsExportPerUser: Object.freeze({ bucket: 'activations-export:user', limit: config.rateLimitActivationsExportPerUser, key: perUser }),
    statsPerUser: Object.freeze({ bucket: 'stats:user', limit: config.rateLimitStatsPerUser, key: perUser }),
    statsExportPerUser: Object.freeze({ bucket: 'stats-export:user', limit: config.rateLimitStatsExportPerUser, key: perUser }),
    crmPerUser: Object.freeze({ bucket: 'crm:user', limit: CRM_REQUESTS_PER_MINUTE, key: perUser }),
    mcpTrendsPerUser: Object.freeze({ bucket: 'mcp-trends:user', limit: MCP_TRENDS_PER_MINUTE, key: perUser }),
    mcpTrendsPerUserDaily: Object.freeze({ bucket: 'mcp-trends-day:user', limit: MCP_TRENDS_PER_DAY, windowSeconds: DAY_SECONDS, key: perUser }),
    deferredInvoicesPerUser: Object.freeze({ bucket: 'deferred-invoices:user', limit: DEFERRED_INVOICE_BATCHES_PER_MINUTE, key: perUser }),
    crmExportPerUser: Object.freeze({ bucket: 'crm-export:user', limit: CRM_EXPORTS_PER_MINUTE, key: perUser }),
    crmWritePerUser: Object.freeze({ bucket: 'crm-write:user', limit: CRM_WRITES_PER_MINUTE, key: perUser }),
    searchPerUser: Object.freeze({ bucket: 'search:user', limit: SEARCH_REQUESTS_PER_MINUTE, key: perUser }),
    bulkWritePerUser: Object.freeze({ bucket: 'bulk-write:user', limit: config.rateLimitBulkWritePerUser, key: perUser }),
    computedSortPerUser: Object.freeze({ bucket: 'computed-sort:user', limit: config.rateLimitComputedSortPerUser, key: (req: Request, res: Response) => (isIndexedSort((req.query as Record<string, unknown>)['sort']) ? null : perUser(req, res)) }),
    homePerUser: Object.freeze({ bucket: 'home:user', limit: config.rateLimitHomePerUser, key: perUser }),
    fliteWritePerUser: Object.freeze({ bucket: 'flite-write:user', limit: FLITE_WRITES_PER_MINUTE, key: perUser }),
    calendarAvailabilityPerUser: Object.freeze({ bucket: 'calendar-availability:user', limit: CALENDAR_AVAILABILITY_PER_MINUTE, key: perUser }),
    calendarWritePerUser: Object.freeze({ bucket: 'calendar-write:user', limit: CALENDAR_WRITES_PER_MINUTE, key: perUser }),
    statsUmPerUser: Object.freeze({ bucket: 'stats-um:user', limit: config.rateLimitLoginPerUsername, key: perUser }),
    statsUmFailuresPerUserDaily: Object.freeze({ bucket: STATS_UM_FAILURES_DAILY_BUCKET, limit: STATS_UM_FAILURES_PER_DAY, windowSeconds: DAY_SECONDS, key: perUser }),
    mcpUnauthenticatedPerIp: Object.freeze({ bucket: 'auth-fail:mcp:ip', limit: config.rateLimitUnauthenticatedPerIp, key: ip }),
    mcpPerToken: Object.freeze({ bucket: 'mcp:token', limit: MCP_REQUESTS_PER_MINUTE, key: (_req: Request, res: Response) => res.locals.mcp?.tokenId.toHexString() ?? null }),
    mcpTokenCreatePerUser: Object.freeze({ bucket: 'mcp-token-create:user', limit: MCP_TOKEN_CREATIONS_PER_HOUR, windowSeconds: HOUR_SECONDS, key: perUser }),
    mcpTokenPasswordPerUser: Object.freeze({ bucket: 'mcp-token-password:user', limit: config.rateLimitLoginPerUsername, key: perUser }),
    oauthRegisterPerIp: Object.freeze({ bucket: 'oauth-register:ip', limit: OAUTH_REGISTRATIONS_PER_IP_PER_HOUR, windowSeconds: HOUR_SECONDS, key: ip }),
    oauthRegisterGlobalDaily: Object.freeze({ bucket: 'oauth-register-day:all', limit: OAUTH_REGISTRATIONS_PER_DAY, windowSeconds: DAY_SECONDS, key: () => 'all' }),
    oauthAuthorizePerIp: Object.freeze({ bucket: 'oauth-authorize:ip', limit: OAUTH_AUTHORIZATIONS_PER_IP, key: ip }),
    oauthTokenPerClient: Object.freeze({ bucket: 'oauth-token:client', limit: OAUTH_TOKEN_REQUESTS_PER_CLIENT, needsBody: true, key: bodyClientId }),
    oauthRevokePerClient: Object.freeze({ bucket: 'oauth-revoke:client', limit: OAUTH_TOKEN_REQUESTS_PER_CLIENT, needsBody: true, key: bodyClientId }),
    oauthFailurePerIp: Object.freeze({ bucket: 'auth-fail:oauth:ip', limit: config.rateLimitUnauthenticatedPerIp, key: ip }),
    oauthConsentPerUser: Object.freeze({ bucket: 'oauth-consent:user', limit: OAUTH_CONSENTS_PER_HOUR, windowSeconds: HOUR_SECONDS, key: perUser }),
  });
}
