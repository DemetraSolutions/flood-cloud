import { createPrivateKey, createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { isIP } from 'node:net';
import { PUBLIC_API_MAX_DAILY_QUOTA, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE, PUBLIC_API_MIN_LIMIT } from './shared/security/public-api-limits.ts';
import { Secret } from './shared/security/secret.ts';

/** Execution environments accepted for `APP_ENV`. */
export const APP_ENVS = ['development', 'production'] as const;

/** Execution environment of the process. */
export type AppEnv = (typeof APP_ENVS)[number];

/** Identifier of a MongoDB cluster (`cluster0`, `cluster1`…): never a host, never a credential. */
export type ClusterId = string;

/** Connection strings of one MongoDB cluster. */
export interface ClusterConfig {
  /** Read/write connection string, a secret. */
  readonly uri: Secret;
  /**
   * Connection string of the analytics node (a more powerful node for heavy reads), a secret.
   * `null` when none is configured: analytics reads then use {@link ClusterConfig.uri} with `secondaryPreferred`.
   */
  readonly analyticsUri: Secret | null;
}

/** Where the uploaded media are stored and how the server authenticates to the storage. */
export type MediaConfig =
  /** No storage: the upload route answers `503 SERVICE_UNAVAILABLE`, the list of the images still works. */
  | { readonly kind: 'disabled' }
  /** Google Cloud Storage in one bucket. */
  | {
      readonly kind: 'gcs';
      /** Name of the bucket (`GCS_MEDIA_BUCKET`). */
      readonly bucket: string;
      /** `metadata`: the token of the metadata server (GKE Workload Identity). `service-account-file`: a JWT signed with the key of a credentials file, read once at start-up. */
      readonly auth: { readonly mode: 'metadata' } | { readonly mode: 'service-account-file'; readonly file: string };
    };

/** Configuration of the OAuth 2.1 authorization server of the MCP surface (step ST13). */
export interface McpOAuthConfig {
  /** Origin of the backoffice (`BACKOFFICE_PUBLIC_URL`, no trailing slash, one of `CORS_ALLOWED_ORIGINS`): the consent page is `<it>/oauth/consent#request=<id>` (the id only in the fragment), and the only page the authorization endpoint ever sends a browser to. */
  readonly backofficeUrl: string;
  /** The exact HTTPS redirect URIs a client may register (`MCP_OAUTH_REDIRECT_URIS`): compared as whole strings, never normalized. */
  readonly redirectUris: readonly string[];
  /** Whether a loopback redirect URI (RFC 8252 section 7.3: `http://127.0.0.1`, `http://[::1]` or `http://localhost` with any port) may be registered (`MCP_OAUTH_LOOPBACK`), for the programs that run on the computer of the user (Claude Desktop, Claude Code). */
  readonly loopback: boolean;
  /** The only paths a loopback redirect URI may have (`MCP_OAUTH_LOOPBACK_PATHS`). */
  readonly loopbackPaths: readonly string[];
}

/** A single configuration problem: only the variable name and a reason, never the value. */
export interface ConfigIssue {
  readonly variable: string;
  readonly reason: string;
}

/** A key-encryption key of the secrets of the table QR keys: its id (written next to every ciphertext) and its 32 bytes, base64url, a secret. */
export interface TableQrKek {
  /** `TABLE_QR_KEK_ID` or `TABLE_QR_KEK_PREVIOUS_ID`: 1 to 32 lower case letters, digits or dashes. */
  readonly id: string;
  /** The 32 bytes of the key as 43 characters of base64url. */
  readonly key: Secret;
}

/** The configuration of the QR codes of the tables (step PG2). */
export interface TableQrConfig {
  /** The key every new secret is encrypted with (`TABLE_QR_KEK`, `TABLE_QR_KEK_ID`). */
  readonly kek: TableQrKek;
  /** The key a rotation of the KEK retires: it only decrypts what it encrypted (`TABLE_QR_KEK_PREVIOUS`, `TABLE_QR_KEK_PREVIOUS_ID`), `null` when there is none. */
  readonly previousKek: TableQrKek | null;
  /** Where the QR codes lead (`TABLE_QR_BASE_URL`): an `https` URL without credentials, query or fragment, no trailing slash; the code is appended as the last path segment. */
  readonly baseUrl: string;
}

/** Validated and deeply frozen application configuration. */
export interface Config {
  /** Execution environment (`APP_ENV`). */
  readonly appEnv: AppEnv;
  /** TCP port to listen on (`PORT`). */
  readonly port: number;
  /** Address to bind (`HOST`): an IP literal or a hostname; `undefined` binds every interface. */
  readonly host: string | undefined;
  /**
   * The configured MongoDB clusters by id. Single-cluster mode (`MONGODB_CLUSTERS` unset) has just `cluster0`,
   * built from `MONGODB_URI` and `MONGODB_ANALYTICS_URI`; otherwise one entry per listed id, built from
   * `MONGODB_URI_<ID>` and `MONGODB_ANALYTICS_URI_<ID>`.
   */
  readonly clusters: ReadonlyMap<ClusterId, ClusterConfig>;
  /** Cluster of the common database: login and common data always live here (`MONGODB_COMMON_CLUSTER`). */
  readonly commonCluster: ClusterId;
  /** Cluster of the groups whose document has no `dataCluster` (`MONGODB_DEFAULT_GROUP_CLUSTER`). */
  readonly defaultGroupCluster: ClusterId;
  /** Prefix of every database name (`DB_NAME_PREFIX`). */
  readonly dbNamePrefix: string;
  /** MongoDB server selection and connect timeout in milliseconds (`MONGODB_SERVER_SELECTION_TIMEOUT_MS`). */
  readonly mongodbServerSelectionTimeoutMs: number;
  /** Maximum size of the MongoDB connection pool (`MONGODB_MAX_POOL_SIZE`). */
  readonly mongodbMaxPoolSize: number;
  /** Exact number of reverse proxies in front of the server (`TRUST_PROXY`); 0 means none. */
  readonly trustProxy: number;
  /** Exact origins allowed by CORS on `/v1` (`CORS_ALLOWED_ORIGINS`). */
  readonly corsAllowedOrigins: readonly string[];
  /**
   * Exact origins whose requests the MCP server (`/mcp`) accepts (`MCP_ALLOWED_ORIGINS`, same format as `CORS_ALLOWED_ORIGINS`): a request that carries an `Origin` header outside this list is refused with `403`
   * (protection against DNS rebinding and against a web page calling the server with the token of a user). Empty by default: every request with an `Origin` is refused, a client that is not a browser sends none. No CORS header is ever sent on `/mcp`.
   */
  readonly mcpAllowedOrigins: readonly string[];
  /**
   * The OAuth 2.1 authorization server of the MCP surface (`BACKOFFICE_PUBLIC_URL` and the `MCP_OAUTH_*` variables), or `null` when `BACKOFFICE_PUBLIC_URL` is not set: then `/oauth` and the discovery documents answer `404` and `/mcp` takes the personal tokens only.
   */
  readonly mcpOAuth: McpOAuthConfig | null;
  /** Lifetime of an access token in seconds (`ACCESS_TOKEN_TTL_SECONDS`). */
  readonly accessTokenTtlSeconds: number;
  /** Idle lifetime of a refresh token in seconds (`REFRESH_IDLE_TTL_SECONDS`). */
  readonly refreshIdleTtlSeconds: number;
  /** Absolute lifetime of a session in seconds (`SESSION_MAX_TTL_SECONDS`). */
  readonly sessionMaxTtlSeconds: number;
  /** Seconds after a refresh during which a retry of the old token is tolerated as a network race (`REFRESH_REUSE_GRACE_SECONDS`). */
  readonly refreshReuseGraceSeconds: number;
  /** Pause between the shutdown signal and the closing of the server (`SHUTDOWN_DRAIN_MS`). */
  readonly shutdownDrainMs: number;
  /** Request timeout in milliseconds (`REQUEST_TIMEOUT_MS`). */
  readonly requestTimeoutMs: number;
  /** Pepper of the legacy password hashes (`LEGACY_PASSWORD_PEPPER`), a secret. */
  readonly legacyPasswordPepper: Secret;
  /**
   * Pepper of the password hashes of the fLite accounts (`FLITE_PASSWORD_PEPPER`), a secret: the one the legacy fLite server verifies the logins of the fLite app with. `null` when not configured: creating an account and changing its
   * password then answer `503 FLITE_PASSWORD_UNAVAILABLE`, and everything else of the fLite accounts works.
   */
  readonly flitePasswordPepper: Secret | null;
  /**
   * Key of the HMAC-SHA256 that signs the version (`ETag`) of the companies and places of a group (`VERSION_HMAC_KEY`), a secret: base64 or base64url of at least 32 bytes
   * (for example `openssl rand -base64 32`). Without it the version would be a plain hash of data (credentials included) that anyone who reads the `ETag` could check offline.
   */
  readonly versionHmacKey: Secret;
  /**
   * Public base URL of the API as the browser sees it (`API_PUBLIC_BASE_URL`), normalized without trailing slash: it must equal the base URL the backoffice calls.
   * Used to check the `htu` claim of DPoP proofs; never rebuilt from `Host` or `X-Forwarded-*`.
   */
  readonly apiPublicBaseUrl: string;
  /** Whether the legacy system still runs, so password changes also write the legacy hash (`LEGACY_PASSWORD_COEXISTENCE`). */
  readonly legacyPasswordCoexistence: boolean;
  /** Requests per minute allowed to a login username (`RATE_LIMIT_LOGIN_PER_USERNAME`). */
  readonly rateLimitLoginPerUsername: number;
  /** Requests per minute allowed to a login IP address (`RATE_LIMIT_LOGIN_PER_IP`). */
  readonly rateLimitLoginPerIp: number;
  /** Requests per minute allowed to a refresh IP address (`RATE_LIMIT_REFRESH_PER_IP`). */
  readonly rateLimitRefreshPerIp: number;
  /** Username availability checks per minute allowed to a user (`RATE_LIMIT_USERNAME_CHECK_PER_USER`). */
  readonly rateLimitUsernameCheckPerUser: number;
  /** Creations and password resets of users per minute allowed to a user (`RATE_LIMIT_USER_CREDENTIALS_PER_USER`): each costs a scrypt run. */
  readonly rateLimitUserCredentialsPerUser: number;
  /** Browser error reports per minute allowed to a user (`RATE_LIMIT_CLIENT_ERRORS_PER_USER`). */
  readonly rateLimitClientErrorsPerUser: number;
  /** Requests per minute allowed to a user on the `/v1` API (`RATE_LIMIT_API_PER_USER`). */
  readonly rateLimitApiPerUser: number;
  /** Requests per hour allowed to an authenticated user on the `/v1` API, next to the per-minute rule (`RATE_LIMIT_API_PER_USER_HOUR`). */
  readonly rateLimitApiPerUserHour: number;
  /** Requests per day (UTC) allowed to an authenticated user on the `/v1` API (`RATE_LIMIT_API_PER_USER_DAY`). */
  readonly rateLimitApiPerUserDay: number;
  /** What happens over the hourly and daily limits of a user: `report` records a security event and lets the request pass, `enforce` answers `429` (PSA and D are never refused) (`RATE_LIMIT_API_SUSTAINED_MODE`). */
  readonly rateLimitApiSustainedMode: 'report' | 'enforce';
  /** `on` (default) reports the `/v1` requests of a user that do not look like a browser's; `off` turns the signal off (`REQUEST_ORIGIN_SIGNAL`). */
  readonly requestOriginSignal: 'on' | 'off';
  /** `on` forces both settings of the security policy to report only, whatever the database says: the emergency exit of the block and of the limits (`SECURITY_POLICY_FORCE_REPORT`, default `off`). */
  readonly securityPolicyForceReport: 'on' | 'off';
  /** Failed authentications per minute allowed to a client IP on `/v1` (`RATE_LIMIT_UNAUTHENTICATED_PER_IP`). */
  readonly rateLimitUnauthenticatedPerIp: number;
  /** Requests per minute allowed to a store key on the `/v1` API (`RATE_LIMIT_API_PER_STORE`). */
  readonly rateLimitApiPerStore: number;
  /** Activation code exchanges per minute allowed to a client IP address (`RATE_LIMIT_STORE_ACTIVATION_PER_IP`). */
  readonly rateLimitStoreActivationPerIp: number;
  /** Activation code creations, cancellations and key revocations per minute allowed to a user (`RATE_LIMIT_STORE_KEY_ADMIN_PER_USER`). */
  readonly rateLimitStoreKeyAdminPerUser: number;
  /** Writes of the catalog allowed to a store key per minute (`RATE_LIMIT_STORE_CATALOG_WRITE_PER_STORE`). */
  readonly rateLimitStoreCatalogWritePerStore: number;
  /** Writes of the sales (creation, amendment, refund, cancellation and deletion) allowed to a store key per minute (`RATE_LIMIT_STORE_SALES_WRITE_PER_STORE`): a till back online may send the sales of days. */
  readonly rateLimitStoreSalesWritePerStore: number;
  /** Writes of the state of the tables (the bill of a table, its deletion) allowed to a store key per minute (`RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE`): a till sends the bill again after every operation on a table. */
  readonly rateLimitStoreTableStatesWritePerStore: number;
  /** Writes of the warehouse (manual load or unload, correction, transfer) allowed to a store key per minute (`RATE_LIMIT_STORE_WAREHOUSE_WRITE_PER_STORE`, step MG8): a budget of its own, apart from the catalog and the sales. */
  readonly rateLimitStoreWarehouseWritePerStore: number;
  /** Writes of the orders of the integrations (the creation or replacement of an order, its receipt, its deletion) allowed to a store key per minute (`RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE`). */
  readonly rateLimitStoreIntegrationOrdersWritePerStore: number;
  /** Writes of the table reservations (the write and the deletion of one) allowed to a store key per minute (`RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE`): the point of sale sends one after every change. */
  readonly rateLimitStoreTableReservationsWritePerStore: number;
  /** Writes of the payments of the tables (the declaration of the capability, the outcome of a payment) allowed to a store key per minute (`RATE_LIMIT_STORE_TABLE_PAYMENTS_WRITE_PER_STORE`): the till reports one outcome per payment. */
  readonly rateLimitStoreTablePaymentsWritePerStore: number;
  /** Openings of the events stream (`GET /v1/store-context/events/stream`) allowed to a store key per minute (`RATE_LIMIT_STORE_STREAM_PER_STORE`). */
  readonly rateLimitStoreStreamPerStore: number;
  /** Events streams one instance of the server keeps open at the same time, the ones being opened included (`STORE_STREAM_MAX_PER_INSTANCE`): beyond it a new stream is refused with `503 BUSY`. */
  readonly storeStreamMaxPerInstance: number;
  /** Interval, in milliseconds, of the log line with the metrics of the events streams of the instance (`STORE_METRICS_INTERVAL_MS`). */
  readonly storeMetricsIntervalMs: number;
  /** Creations of invoices (sales of type `invoice`) allowed to a store key per minute (`RATE_LIMIT_STORE_INVOICES_PER_STORE`): every invoice takes a number and may go to the send queue. */
  readonly rateLimitStoreInvoicesPerStore: number;
  /** Invoices a store key may create in a UTC day before an alert is raised (`STORE_INVOICE_ALERT_PER_DAY`). Nothing is refused. */
  readonly storeInvoiceAlertPerDay: number;
  /** Credit a store key may add to a loyalty card in one operation before an alert is raised, in currency units (`STORE_CREDIT_ALERT_PER_OPERATION`). Nothing is refused. */
  readonly storeCreditAlertPerOperation: number;
  /** Credit a store key may add in a day (UTC) before an alert is raised, in currency units (`STORE_CREDIT_ALERT_PER_DAY`). Nothing is refused. */
  readonly storeCreditAlertPerDay: number;
  /** Writes of the catalog allowed to a public API key per minute (`RATE_LIMIT_PUBLIC_CATALOG_WRITE_PER_KEY`). */
  readonly rateLimitPublicCatalogWritePerKey: number;
  /** Creations and cancellations of orders allowed to a public API key per minute, together (`RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY`): a budget of its own, apart from the one of the catalog. */
  readonly rateLimitPublicOrdersWritePerKey: number;
  /** Creations of orders allowed to a point of sale per minute, whatever the key that makes them (`RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE`): it protects the place from a stolen key. */
  readonly rateLimitPublicOrdersPerPlace: number;
  /** Creations of orders one public API key may make in one point of sale per minute (`RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE`): lower than the budget of the place, so one integrator never blocks the others. */
  readonly rateLimitPublicOrdersPerKeyPlace: number;
  /** Creations, changes and cancellations of table reservations allowed to a public API key per minute, together (`RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY`): a budget of its own. Per place and per key and place the reservations take from the budgets of the orders' creations, with the same limits. */
  readonly rateLimitPublicReservationsWritePerKey: number;
  /** Creations, changes and revocations of public API keys per minute allowed to a user (`RATE_LIMIT_API_KEY_ADMIN_PER_USER`). */
  readonly rateLimitApiKeyAdminPerUser: number;
  /** Reads, in clear, of the keys of the integrations of a group per minute allowed to a user (`RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER`). */
  readonly rateLimitIntegrationKeyReadPerUser: number;
  /** Creations, changes and deletions of countries and provinces per minute allowed to a user (`RATE_LIMIT_COUNTRIES_ADMIN_PER_USER`). */
  readonly rateLimitCountriesAdminPerUser: number;
  /** Bulk restores, deletions and emptying of the trash per minute allowed to a user (`RATE_LIMIT_TRASH_ADMIN_PER_USER`): one call counts as one request. */
  readonly rateLimitTrashAdminPerUser: number;
  /** Bulk writes with no rule of their own (the deletion of many documents, the reset of the invoiced state of many sales) per minute allowed to a user (`RATE_LIMIT_BULK_WRITE_PER_USER`): one call counts as one request. */
  readonly rateLimitBulkWritePerUser: number;
  /** Pages of the large lists (sales, documents, warehouse movements, closures and shifts) sorted by anything but their indexed date per minute allowed to a user (`RATE_LIMIT_COMPUTED_SORT_PER_USER`): each one aggregates the whole filtered set. */
  readonly rateLimitComputedSortPerUser: number;
  /** Reads of the figures of the home page (the two counters and the overview of the activations, together) per minute allowed to a user (`RATE_LIMIT_HOME_PER_USER`): they count live, up to 100000 documents, and run the billing engine. */
  readonly rateLimitHomePerUser: number;
  /** Writes of the price list, of the price overrides of a dealer, of the renewal bases and of the month closures per minute allowed to a user (`RATE_LIMIT_ACTIVATIONS_ADMIN_PER_USER`, the PSA only). */
  readonly rateLimitActivationsAdminPerUser: number;
  /** CSV exports of the statements of the activations per minute allowed to a user (`RATE_LIMIT_ACTIVATIONS_EXPORT_PER_USER`). */
  readonly rateLimitActivationsExportPerUser: number;
  /** Requests per minute a public API key gets when its group sets no default of its own (`PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE`). */
  readonly publicApiDefaultRateLimitPerMinute: number;
  /** Requests per UTC day a public API key gets when its group sets no default of its own (`PUBLIC_API_DEFAULT_DAILY_QUOTA`). */
  readonly publicApiDefaultDailyQuota: number;
  /** Requests per minute allowed to all the public API keys of a group together, when the group sets no cap of its own (`PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE`). */
  readonly publicApiDefaultGroupRateLimitPerMinute: number;
  /** Requests per UTC day allowed to all the public API keys of a group together, when the group sets no cap of its own (`PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA`). */
  readonly publicApiDefaultGroupDailyQuota: number;
  /** Failed authentications per minute allowed to a client IP on `/public/v1` (`RATE_LIMIT_UNAUTHENTICATED_PUBLIC_PER_IP`), counted apart from the ones of `/v1`. */
  readonly rateLimitUnauthenticatedPublicPerIp: number;
  /** Requests per minute an integrator gets when the PSA sets no limit of its own (`PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE`). */
  readonly partnerApiDefaultRateLimitPerMinute: number;
  /** Requests per UTC day an integrator gets when the PSA sets no limit of its own (`PARTNER_API_DEFAULT_DAILY_QUOTA`). */
  readonly partnerApiDefaultDailyQuota: number;
  /** Requests per minute one integrator may make on the data of one group (`RATE_LIMIT_PARTNER_GROUP_PER_MINUTE`), so a single group cannot use the whole budget of the integrator. */
  readonly rateLimitPartnerGroupPerMinute: number;
  /** Failed authentications per minute allowed to a client IP on `/partner/v1` (`RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP`), counted apart from the ones of the other surfaces. */
  readonly rateLimitUnauthenticatedPartnerPerIp: number;
  /** Requests per minute to the token endpoint of the partner API allowed to a client IP, whatever their outcome (`RATE_LIMIT_PARTNER_TOKEN_PER_IP`). */
  readonly rateLimitPartnerTokenPerIp: number;
  /** Access tokens per minute one integrator may ask for, counted only for an assertion that verified (`RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR`). */
  readonly rateLimitPartnerTokenPerIntegrator: number;
  /** Table codes per minute one integrator may send that resolve to nothing (`RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR`); a code that resolves is never counted or refused. */
  readonly rateLimitPartnerCodeMissPerIntegrator: number;
  /** Failed codes per minute for one QR key, counted only when the key exists (`RATE_LIMIT_PARTNER_CODE_MISS_PER_KID`), whoever sends them. */
  readonly rateLimitPartnerCodeMissPerKid: number;
  /** Holds, confirmations and releases of table payments allowed to one integrator per minute, together (`RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR`): runs before the body is read. */
  readonly rateLimitTablePaymentsWritePerIntegrator: number;
  /** Holds one integrator may open in one point of sale per minute (`RATE_LIMIT_TABLE_PAYMENTS_PER_INTEGRATOR_PLACE`), taken by the service before the budget of the place. */
  readonly rateLimitTablePaymentsPerIntegratorPlace: number;
  /** Holds all the integrators together may open in one point of sale per minute (`RATE_LIMIT_TABLE_PAYMENTS_PER_PLACE`). */
  readonly rateLimitTablePaymentsPerPlace: number;
  /** Reads of the payments and of the bills of the tables one integrator may make per minute (`RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR`). */
  readonly rateLimitTablePaymentsReadPerIntegrator: number;
  /** Largest amount of one payment of a table in cents (`TABLE_PAYMENTS_MAX_AMOUNT_CENTS`, default 500000, that is 5000 EUR). */
  readonly tablePaymentsMaxAmountCents: number;
  /** Creations, changes, key operations and grants of the integrators per minute allowed to one user (`RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER`). */
  readonly rateLimitIntegratorAdminPerUser: number;
  /** Seconds between two writes of the usage counters of the public API (`PUBLIC_API_USAGE_FLUSH_SECONDS`). */
  readonly publicApiUsageFlushSeconds: number;
  /** Movements deleted per block by the reset of a storage (`WAREHOUSE_RESET_BATCH_SIZE`). */
  readonly warehouseResetBatchSize: number;
  /** Products whose stock the reset of a storage recomputes per block (`WAREHOUSE_RESET_STOCK_BATCH_SIZE`). */
  readonly warehouseResetStockBatchSize: number;
  /** Milliseconds the reset of a storage waits between two blocks (`WAREHOUSE_RESET_PAUSE_MS`). */
  readonly warehouseResetPauseMs: number;
  /** Consecutive failed attempts of a block (the confirmation of an inventory, the recomputation of the stock of a storage reset) before the job goes to `failed` (`WAREHOUSE_INVENTORY_MAX_ATTEMPTS`). */
  readonly warehouseInventoryMaxAttempts: number;
  /** Seconds between two polls of the background jobs of the groups (`GROUP_JOBS_POLL_SECONDS`). */
  readonly groupJobsPollSeconds: number;
  /** Seconds a background job holds its lease; renewed after every block (`GROUP_JOBS_LEASE_SECONDS`). */
  readonly groupJobsLeaseSeconds: number;
  /** Consecutive `later` outcomes or failures of a background job pointer after which it is put in quarantine (`GROUP_JOBS_QUARANTINE_AFTER`). */
  readonly groupJobsQuarantineAfter: number;
  /** Seconds a pointer in quarantine is left alone (`GROUP_JOBS_QUARANTINE_SECONDS`). */
  readonly groupJobsQuarantineSeconds: number;
  /** Writes of the warehouse per minute allowed to a user (`RATE_LIMIT_WAREHOUSE_WRITE_PER_USER`): movements, cancellations, corrections, transfers, productions, counts of an inventory, its creation and confirmation, the supplier orders of a reorder. */
  readonly rateLimitWarehouseWritePerUser: number;
  /** CSV exports of the diagnostics per minute allowed to a user (`RATE_LIMIT_DIAGNOSTICS_EXPORT_PER_USER`). */
  readonly rateLimitDiagnosticsExportPerUser: number;
  /** CSV exports of the electronic documents in error per minute allowed to a user (`RATE_LIMIT_ERROR_DOCUMENTS_EXPORT_PER_USER`). */
  readonly rateLimitErrorDocumentsExportPerUser: number;
  /** Reads of the rooms log of a group (list and CSV export) per minute allowed to a user (`RATE_LIMIT_ROOMS_LOG_PER_USER`). */
  readonly rateLimitRoomsLogPerUser: number;
  /** CSV exports of the rooms log of a group per minute allowed to a user (`RATE_LIMIT_ROOMS_LOG_EXPORT_PER_USER`), on top of {@link Config.rateLimitRoomsLogPerUser}. */
  readonly rateLimitRoomsLogExportPerUser: number;
  /** CSV and ZIP exports of the documents of a group per minute allowed to a user (`RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER`). */
  readonly rateLimitDocumentsExportPerUser: number;
  /** Pages of the reports by lot and by serial number of a group (stock by lot, lots that expire, serial numbers, traceability) per minute allowed to a user (`RATE_LIMIT_LOT_REPORTS_PER_USER`): each scans the tracked products or a lot's movements. */
  readonly rateLimitLotReportsPerUser: number;
  /** Calculation previews of a document per minute allowed to a user (`RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER`): the form asks for one at every change. */
  readonly rateLimitDocumentsPreviewPerUser: number;
  /** Imports of the tobacco price list per hour allowed to a user (`RATE_LIMIT_TOBACCOS_IMPORT_PER_USER`). */
  readonly rateLimitTobaccosImportPerUser: number;
  /** Company lookups on Cerved per minute allowed to a user (`RATE_LIMIT_CERVED_LOOKUP_PER_USER`): each is two paid calls to the provider. */
  readonly rateLimitCervedLookupPerUser: number;
  /** Company lookups on Cerved per day allowed to a user (`RATE_LIMIT_CERVED_LOOKUP_PER_USER_DAILY`). */
  readonly rateLimitCervedLookupPerUserDaily: number;
  /** Key of the Cerved API (`CERVED_API_KEY`), a secret; `null` when not configured: the VAT lookup then answers `503`. */
  readonly cervedApiKey: Secret | null;
  /**
   * The X25519 public key the e-invoicing provider passwords are encrypted for (`CREDENTIALS_PUBLIC_KEY`, PEM SPKI); `null` when not configured: saving an account then answers `503` (reading and removing one still work).
   * It is not a secret: this server can only encrypt, the private key belongs to the e-invoicing worker alone.
   */
  readonly credentialsPublicKey: KeyObject | null;
  /** Id of that key (`CREDENTIALS_PUBLIC_KEY_ID`, `[a-z0-9-]{1,32}`), written next to every ciphertext; `null` exactly when {@link Config.credentialsPublicKey} is. */
  readonly credentialsPublicKeyId: string | null;
  /** Base URL of the Cerved API (`CERVED_BASE_URL`): an `https` origin (`http` only for `localhost` and `127.0.0.1`), without trailing slash. */
  readonly cervedBaseUrl: string;
  /** Base URL of the Dojo API (`DOJO_BASE_URL`), the real one by default. */
  readonly dojoBaseUrl: string;
  /** Identifier of the reseller sent to Dojo (`DOJO_RESELLER_ID`); `null` when not configured. Dojo is on only with this and {@link Config.dojoSoftwareHouseId}. */
  readonly dojoResellerId: string | null;
  /** Identifier of the software house sent to Dojo (`DOJO_SOFTWARE_HOUSE_ID`); `null` when not configured. */
  readonly dojoSoftwareHouseId: string | null;
  /** Version of the Dojo API sent in the `version` header (`DOJO_API_VERSION`, a date). */
  readonly dojoApiVersion: string;
  /** Base URL of the authentication service of Satispay (`SATISPAY_AUTH_BASE_URL`): one of the two Satispay hosts (production, staging); `null` when not configured. Satispay is on only with this and {@link Config.satispayPublicKey}. */
  readonly satispayAuthBaseUrl: string | null;
  /** The RSA public key of the platform in PEM form (`SATISPAY_PUBLIC_KEY`), checked at start-up (RSA, at least 2048 bits); `null` when not configured. It is public, but it is deployed with the secrets. */
  readonly satispayPublicKey: string | null;
  /** Base URL of the authentication service of TS Hospitality (`TSH_AUTH_BASE_URL`); `null` when not configured. TS Hospitality is on only with this and {@link Config.tshApiBaseUrl}. */
  readonly tshAuthBaseUrl: string | null;
  /** Base URL of the API of TS Hospitality (`TSH_API_BASE_URL`); `null` when not configured. */
  readonly tshApiBaseUrl: string | null;
  /** Base URL of the authentication service of the test environment of TS Hospitality (`TSH_TEST_AUTH_BASE_URL`); `null` when not configured (a place in test mode then gets `503`). */
  readonly tshTestAuthBaseUrl: string | null;
  /** Base URL of the API of the test environment of TS Hospitality (`TSH_TEST_API_BASE_URL`); `null` when not configured. */
  readonly tshTestApiBaseUrl: string | null;
  /** Key of the Google Maps Geocoding API (`GOOGLE_MAPS_API_KEY`), a secret; `null` when not configured: the geocoding is then off. */
  readonly googleMapsApiKey: Secret | null;
  /** Base URL of the Geocoding API (`GEOCODING_BASE_URL`), the real one by default. */
  readonly geocodingBaseUrl: string;
  /** Calls to the Geocoding API per day allowed to the whole platform (`GEOCODING_DAILY_LIMIT`). */
  readonly geocodingDailyLimit: number;
  /** Files host written in the `filesHost` of the groups the onboarding creates (`GROUP_FILES_HOST`, an `https` URL without trailing slash), `''` when unset. */
  readonly groupFilesHost: string;
  /** Minutes an activation code of a store key stays valid (`STORE_ACTIVATION_CODE_TTL_MINUTES`). */
  readonly storeActivationCodeTtlMinutes: number;
  /** Image uploads per minute allowed to a user (`RATE_LIMIT_MEDIA_UPLOAD_PER_USER`): each decodes and resizes an image and writes five objects. */
  readonly rateLimitMediaUploadPerUser: number;
  /** Image uploads per day allowed to a user (`RATE_LIMIT_MEDIA_UPLOAD_PER_USER_DAILY`). */
  readonly rateLimitMediaUploadPerUserDaily: number;
  /** Image uploads per day allowed to a group (`RATE_LIMIT_MEDIA_UPLOAD_PER_GROUP_DAILY`). */
  readonly rateLimitMediaUploadPerGroupDaily: number;
  /** The media storage (`MEDIA_STORAGE`, `GCS_MEDIA_BUCKET`, `GCS_AUTH`, `GCS_SERVICE_ACCOUNT_FILE`). */
  readonly media: MediaConfig;
  /** Days the `data` and `security` activity log entries are kept (`ACTIVITY_LOG_RETENTION_DAYS`). */
  readonly activityLogRetentionDays: number;
  /** Days the `error` activity log entries are kept (`ACTIVITY_LOG_ERROR_RETENTION_DAYS`). */
  readonly activityLogErrorRetentionDays: number;
  /** Base URL of the statistics service (`STATS_SERVICE_URL`, an `http` or `https` URL without credentials, path, query or fragment: the service is internal to the cluster); `null` when not configured: the statistics routes then answer `503 STATS_UNAVAILABLE`. */
  readonly statsServiceUrl: string | null;
  /** The Ed25519 private key that signs the internal token of the statistics service (`STATS_TOKEN_PRIVATE_KEY`), a secret holding the canonical PKCS#8 PEM; `null` when not configured (it is set exactly when {@link Config.statsTokenKeyId} is, and required with {@link Config.statsServiceUrl}). */
  readonly statsTokenPrivateKey: Secret | null;
  /** Id of that key, as the service knows its public half (`STATS_TOKEN_KEY_ID`, `^[a-z0-9-]{1,32}$`); `null` when not configured. */
  readonly statsTokenKeyId: string | null;
  /** Time a call to the statistics service may take, in milliseconds (`STATS_REQUEST_TIMEOUT_MS`): longer than the 900000 ms (15 minutes) the service gives a whole request (it must stay above it, so the service answers its own `TIMEOUT` first) and no longer than the 960 s of the load balancer (`backendpolicy.yaml`) (a streamed query or export, or a chunked one); the stream routes of the backend are not cut by `REQUEST_TIMEOUT_MS`, which bounds only the reading of the request. */
  readonly statsRequestTimeoutMs: number;
  /** Statistics queries per minute allowed to a user (`RATE_LIMIT_STATS_PER_USER`). */
  readonly rateLimitStatsPerUser: number;
  /** Statistics exports per minute allowed to a user (`RATE_LIMIT_STATS_EXPORT_PER_USER`), on top of {@link Config.rateLimitStatsPerUser}. */
  readonly rateLimitStatsExportPerUser: number;
  /** Minutes the UM elevation of a session lasts (`STATS_UM_TTL_MINUTES`). */
  readonly statsUmTtlMinutes: number;
  /**
   * The QR codes of the tables (`TABLE_QR_KEK`, `TABLE_QR_KEK_ID`, `TABLE_QR_BASE_URL`, and optionally the previous KEK with its id); `null` when none of them is set: the keys of the QR codes cannot be created, read or used then, and every route
   * that needs them answers `503`.
   */
  readonly tableQr: TableQrConfig | null;
}

/**
 * Thrown by {@link loadConfig} when the environment is not valid.
 * The message lists every problem, naming variables but never printing values.
 */
export class ConfigError extends Error {
  /** Every problem found, in declaration order. */
  readonly issues: readonly ConfigIssue[];

  /**
   * @param issues The problems found; must not contain configuration values.
   */
  constructor(issues: readonly ConfigIssue[]) {
    super(
      `Invalid configuration:\n${issues.map((issue) => `  - ${issue.variable}: ${issue.reason}`).join('\n')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

type Env = Readonly<Record<string, string | undefined>>;

const DECIMAL = /^[0-9]+$/;
/** MongoDB limits database names to 63 bytes: 27 + "development" (11) + "_" + 24 hex = 63. */
const DB_PREFIX = /^[A-Za-z0-9_-]{0,27}$/;
/** Shape of a cluster id. */
const CLUSTER_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** Upper bound on the number of clusters. */
const MAX_CLUSTERS = 16;
/** Id of the only cluster in single-cluster mode. */
export const SINGLE_CLUSTER_ID: ClusterId = 'cluster0';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

/**
 * Reads an optional variable: unset and the empty string (as in `.env.example`) both mean "use the default".
 *
 * @returns The value, or `undefined` when unset or empty.
 */
function optionalVariable(env: Env, variable: string): string | undefined {
  const raw = env[variable];
  return raw === '' ? undefined : raw;
}

/** A DNS hostname: dot-separated labels of letters, digits and inner hyphens, at most 253 characters overall. */
const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/**
 * Reads the optional `HOST` variable (the address the server binds) and records an issue if it is neither an IP literal nor a hostname.
 *
 * @returns The host, or `undefined` when unset (bind every interface) or after recording an issue.
 */
function readHost(env: Env, issues: ConfigIssue[]): string | undefined {
  const raw = optionalVariable(env, 'HOST');
  if (raw === undefined) {
    return undefined;
  }
  if (isIP(raw) === 0 && !HOSTNAME.test(raw)) {
    issues.push({ variable: 'HOST', reason: 'must be an IP address or a hostname' });
    return undefined;
  }
  return raw;
}

/**
 * Reads an optional decimal integer variable and records an issue if invalid.
 *
 * @returns The parsed value, the default when unset, or `undefined` after recording an issue.
 */
function readInteger(
  env: Env,
  issues: ConfigIssue[],
  variable: string,
  fallback: number,
  min: number,
  max: number,
): number | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  const value = DECIMAL.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `>= ${min}` : `between ${min} and ${max}`;
    issues.push({ variable, reason: `must be a decimal integer ${range}` });
    return undefined;
  }
  return value;
}

/**
 * Reads `RATE_LIMIT_API_SUSTAINED_MODE`: `report` (default) or `enforce`, exactly as written.
 *
 * @returns The mode, `report` when unset, or `undefined` after recording an issue.
 */
function readSustainedMode(env: Env, issues: ConfigIssue[]): 'report' | 'enforce' | undefined {
  const raw = optionalVariable(env, 'RATE_LIMIT_API_SUSTAINED_MODE');
  if (raw === undefined || raw === 'report' || raw === 'enforce') {
    return raw ?? 'report';
  }
  issues.push({ variable: 'RATE_LIMIT_API_SUSTAINED_MODE', reason: 'must be report or enforce' });
  return undefined;
}

/**
 * Reads a switch that is `on` or `off`, exactly as written.
 *
 * @returns The value, the fallback when unset, or `undefined` after recording an issue.
 */
function readOnOff(env: Env, issues: ConfigIssue[], variable: string, fallback: 'on' | 'off'): 'on' | 'off' | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined || raw === 'on' || raw === 'off') {
    return raw ?? fallback;
  }
  issues.push({ variable, reason: 'must be on or off' });
  return undefined;
}

const INSECURE_TLS_OPTIONS = new Set([
  'tlsinsecure',
  'tlsallowinvalidcertificates',
  'tlsallowinvalidhostnames',
  'tlsdisableocspendpointcheck',
  'tlsdisablecertificaterevocationcheck',
]);

/**
 * Checks the TLS requirements of a production MongoDB URI. Option names are case-insensitive.
 * `tls`/`ssl` must be `true` when present; `mongodb://` must enable TLS explicitly while
 * `mongodb+srv://` enables it by default; no option may weaken certificate or hostname checks.
 *
 * @param uri The connection string; never echoed.
 * @returns The reason it is unacceptable, or `undefined`.
 */
function tlsProblem(uri: string): string | undefined {
  const queryStart = uri.indexOf('?');
  const params = new URLSearchParams(queryStart === -1 ? '' : uri.slice(queryStart + 1));
  let enabled = false;
  for (const [rawKey, rawValue] of params) {
    const key = rawKey.toLowerCase();
    const value = rawValue.toLowerCase();
    if (key === 'tls' || key === 'ssl') {
      if (value !== 'true') {
        return 'must use TLS in production (tls and ssl, when present, must be true)';
      }
      enabled = true;
    } else if (INSECURE_TLS_OPTIONS.has(key) && value === 'true') {
      return 'must use TLS in production without options that weaken certificate or hostname checks';
    }
  }
  if (!enabled && !uri.startsWith('mongodb+srv://')) {
    return 'must use TLS in production (mongodb+srv:// or mongodb:// with tls=true)';
  }
  return undefined;
}

/**
 * Validates one CORS origin entry.
 *
 * @returns A reason when the entry is not acceptable, `undefined` when it is.
 */
function checkOrigin(entry: string): string | undefined {
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    return 'every entry must be an origin (scheme, host and optional port, no path)';
  }
  if (url.origin !== entry) {
    return 'every entry must be an origin (scheme, host and optional port, no path)';
  }
  if (url.protocol === 'https:') {
    return undefined;
  }
  // A loopback origin is the developer's own browser, in any environment: the production configuration can be run locally as it is. CORS carries no credentials here
  // (no cookies, no Allow-Credentials: the tokens live in the memory of the page), so such an origin gains nothing a request without CORS would not have.
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) {
    return undefined;
  }
  return 'https is required (http is allowed only for localhost and 127.0.0.1)';
}

/**
 * Reads `GROUP_FILES_HOST`, the host of the files of the groups the onboarding creates: unset is `''`; a value must be an `https` URL without credentials, query or fragment.
 *
 * @returns The URL without the trailing slashes, `''` when unset, or `undefined` after recording an issue.
 */
function readFilesHost(env: Env, issues: ConfigIssue[]): string | undefined {
  const raw = optionalVariable(env, 'GROUP_FILES_HOST');
  if (raw === undefined) {
    return '';
  }
  if (URL.canParse(raw)) {
    const url = new URL(raw);
    if (url.protocol === 'https:' && url.username === '' && url.password === '' && url.search === '' && url.hash === '') {
      return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    }
  }
  issues.push({ variable: 'GROUP_FILES_HOST', reason: 'must be an https URL without credentials, query or fragment' });
  return undefined;
}

/** Base URL of the Cerved API when `CERVED_BASE_URL` is not set. */
export const DEFAULT_CERVED_BASE_URL = 'https://api.cerved.com';

/** A usable Cerved key: at least 16 printable ASCII characters, no space (it travels in an HTTP header). */
const CERVED_KEY = /^[\x21-\x7e]{16,512}$/;

/**
 * Reads `CERVED_API_KEY`: optional, and when present at least 16 printable characters without spaces. The value is never echoed.
 *
 * @returns The secret, `null` when unset, or `undefined` after recording an issue.
 */
function readCervedKey(env: Env, issues: ConfigIssue[]): Secret | null | undefined {
  const raw = optionalVariable(env, 'CERVED_API_KEY');
  if (raw === undefined) {
    return null;
  }
  if (!CERVED_KEY.test(raw)) {
    issues.push({ variable: 'CERVED_API_KEY', reason: 'must be at least 16 printable characters without spaces' });
    return undefined;
  }
  return new Secret(raw);
}

/** An id of the credentials public key. */
const CREDENTIALS_KEY_ID = /^[a-z0-9-]{1,32}$/;

/** What {@link readCredentialsKey} found: both values or none. */
interface CredentialsKeySettings {
  readonly key: KeyObject | null;
  readonly keyId: string | null;
}

/**
 * Reads `CREDENTIALS_PUBLIC_KEY` and `CREDENTIALS_PUBLIC_KEY_ID`: both optional, but together (an id without a key, or a key without an id, is an issue). The key is a PEM SPKI public key of type X25519 (a `\n` typed in a one-line value
 * counts as a line break); any other key type is refused. The value is never echoed.
 *
 * @returns The pair (both `null` when unset), or `undefined` after recording an issue.
 */
function readCredentialsKey(env: Env, issues: ConfigIssue[]): CredentialsKeySettings | undefined {
  const raw = optionalVariable(env, 'CREDENTIALS_PUBLIC_KEY');
  const keyId = optionalVariable(env, 'CREDENTIALS_PUBLIC_KEY_ID');
  const before = issues.length;
  let key: KeyObject | null = null;
  if (raw !== undefined) {
    const text = raw.trim().replaceAll('\\n', '\n');
    try {
      // `createPublicKey` also derives the public key from a private PEM: a private key must never be accepted here.
      key = text.includes('PRIVATE KEY') ? null : createPublicKey(text);
    } catch {
      // Not a key at all: the issue below says so (the message of the parser may echo a part of the value).
      key = null;
    }
    if (key?.asymmetricKeyType !== 'x25519') {
      key = null;
      issues.push({ variable: 'CREDENTIALS_PUBLIC_KEY', reason: 'must be a PEM (SPKI) X25519 public key' });
    }
  }
  if (keyId !== undefined && !CREDENTIALS_KEY_ID.test(keyId)) {
    issues.push({ variable: 'CREDENTIALS_PUBLIC_KEY_ID', reason: 'must be 1 to 32 lower case letters, digits or dashes' });
  } else if (raw !== undefined && keyId === undefined) {
    issues.push({ variable: 'CREDENTIALS_PUBLIC_KEY_ID', reason: 'is required when CREDENTIALS_PUBLIC_KEY is set' });
  } else if (raw === undefined && keyId !== undefined) {
    issues.push({ variable: 'CREDENTIALS_PUBLIC_KEY', reason: 'is required when CREDENTIALS_PUBLIC_KEY_ID is set' });
  }
  if (issues.length > before) {
    return undefined;
  }
  return { key, keyId: keyId ?? null };
}

/** An id of a key-encryption key of the table QR keys. */
const TABLE_QR_KEK_ID = /^[a-z0-9-]{1,32}$/;

/** A key-encryption key: exactly 32 bytes as 43 characters of base64url. */
const TABLE_QR_KEK = /^[A-Za-z0-9_-]{43}$/;

/**
 * Reads one key-encryption key of the table QR keys and its id. The key must be exactly 32 bytes in canonical base64url (a decoded and encoded again value must be the same text), the id 1 to 32 lower case letters, digits or dashes. The values are never echoed.
 *
 * @returns The pair, `null` when both are unset, or `undefined` after recording an issue (an id without a key and a key without an id included).
 */
function readTableQrKek(env: Env, issues: ConfigIssue[], keyVariable: string, idVariable: string): TableQrKek | null | undefined {
  const raw = optionalVariable(env, keyVariable);
  const id = optionalVariable(env, idVariable);
  if (raw === undefined && id === undefined) {
    return null;
  }
  const before = issues.length;
  if (raw === undefined) {
    issues.push({ variable: keyVariable, reason: `is required when ${idVariable} is set` });
  } else if (!TABLE_QR_KEK.test(raw) || Buffer.from(raw, 'base64url').toString('base64url') !== raw) {
    issues.push({ variable: keyVariable, reason: 'must be 32 random bytes as 43 characters of base64url (for example openssl rand -base64 32 | tr +/ -_ | tr -d =)' });
  }
  if (id === undefined) {
    issues.push({ variable: idVariable, reason: `is required when ${keyVariable} is set` });
  } else if (!TABLE_QR_KEK_ID.test(id)) {
    issues.push({ variable: idVariable, reason: 'must be 1 to 32 lower case letters, digits or dashes' });
  }
  return issues.length > before ? undefined : { id: id!, key: new Secret(raw!) };
}

/**
 * Reads the configuration of the QR codes of the tables: the KEK with its id, the base URL of the codes and, to rotate the KEK without reprinting anything, the previous KEK with its id. All or nothing: with none of them set the feature is off (`null`);
 * with any set, the KEK, its id and the base URL are all required, the previous KEK needs the current one and must have another id. The base URL must be `https` (no `http`, not even on the loopback), without credentials, query or fragment, with a host name and not an IP address.
 *
 * @returns The configuration, `null` when nothing is set, or `undefined` after recording an issue.
 */
function readTableQr(env: Env, issues: ConfigIssue[]): TableQrConfig | null | undefined {
  const before = issues.length;
  const kek = readTableQrKek(env, issues, 'TABLE_QR_KEK', 'TABLE_QR_KEK_ID');
  const previous = readTableQrKek(env, issues, 'TABLE_QR_KEK_PREVIOUS', 'TABLE_QR_KEK_PREVIOUS_ID');
  const rawBase = optionalVariable(env, 'TABLE_QR_BASE_URL');
  if (kek === null && previous === null && rawBase === undefined) {
    return null;
  }
  if (kek === null) {
    issues.push({ variable: 'TABLE_QR_KEK', reason: 'is required when another TABLE_QR variable is set' });
  } else if (kek !== undefined && previous !== undefined && previous !== null) {
    if (previous.id === kek.id) {
      issues.push({ variable: 'TABLE_QR_KEK_PREVIOUS_ID', reason: 'must differ from TABLE_QR_KEK_ID' });
    }
    if (previous.key.reveal() === kek.key.reveal()) {
      issues.push({ variable: 'TABLE_QR_KEK_PREVIOUS', reason: 'must differ from TABLE_QR_KEK' });
    }
  }
  const url = rawBase !== undefined && URL.canParse(rawBase) ? new URL(rawBase) : null;
  const secure = url !== null && url.protocol === 'https:' && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && isIP(url.hostname.replace(/^\[|\]$/g, '')) === 0;
  if (rawBase === undefined) {
    issues.push({ variable: 'TABLE_QR_BASE_URL', reason: 'is required when another TABLE_QR variable is set' });
  } else if (!secure) {
    issues.push({ variable: 'TABLE_QR_BASE_URL', reason: 'must be an https URL with a host name, without credentials, query or fragment' });
  }
  // Every `undefined` and `null` below came with an issue just recorded, so the cast is never reached with one of them.
  return issues.length > before ? undefined : { kek: kek!, previousKek: previous ?? null, baseUrl: `${url!.origin}${url!.pathname}`.replace(/\/+$/, '') };
}

/** Why a base URL is refused (the same for every provider; the value is never echoed). */
const BASE_URL_REASON = 'must be an https URL without credentials, query, fragment or IP address (http only for localhost and 127.0.0.1 when APP_ENV=development)';

/**
 * Reads a base URL of a provider: an `https` URL without credentials, query or fragment and whose host is a name, never an IP address (`http` only for `localhost` and `127.0.0.1` when `APP_ENV=development`, for the tests).
 *
 * @param variable Name of the variable.
 * @param fallback The URL when the variable is unset (`null`: the provider is off).
 * @param allow An extra check of the parsed URL (the Satispay allowlist), `undefined` for none.
 * @returns The URL without the trailing slashes, the fallback when unset, or `undefined` after recording an issue.
 */
function readBaseUrl<F extends string | null>(env: Env, issues: ConfigIssue[], appEnv: AppEnv | undefined, variable: string, fallback: F, allow?: (url: URL) => boolean): string | F | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  if (URL.canParse(raw)) {
    const url = new URL(raw);
    const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && appEnv === 'development';
    const secure = (url.protocol === 'https:' && isIP(url.hostname.replace(/^\[|\]$/g, '')) === 0) || loopback;
    if (secure && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && (allow === undefined || loopback || allow(url))) {
      return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    }
  }
  issues.push({ variable, reason: BASE_URL_REASON });
  return undefined;
}

/** Base URL of the Dojo API when `DOJO_BASE_URL` is not set. */
export const DEFAULT_DOJO_BASE_URL = 'https://api.dojo.tech';

/** Version of the Dojo API when `DOJO_API_VERSION` is not set. */
export const DEFAULT_DOJO_API_VERSION = '2024-02-05';

/** Base URL of the Geocoding API when `GEOCODING_BASE_URL` is not set. */
export const DEFAULT_GEOCODING_BASE_URL = 'https://maps.googleapis.com';

/** Calls to the Geocoding API per day, for the whole platform, when `GEOCODING_DAILY_LIMIT` is not set. */
export const DEFAULT_GEOCODING_DAILY_LIMIT = 2000;

/** The only hosts of the authentication service of Satispay: production and staging. */
const SATISPAY_HOSTS: ReadonlySet<string> = new Set(['authservices.satispay.com', 'staging.authservices.satispay.com']);

/** An identifier the provider gave (the reseller and the software house of Dojo, which can be a company name): it travels in a header, so letters, digits, spaces, dots, dashes and underscores, never at the ends. */
const PROVIDER_ID = /^[A-Za-z0-9](?:[A-Za-z0-9 ._-]{0,62}[A-Za-z0-9])?$/;

/** A key of the Geocoding API: it travels in a query string. */
const GOOGLE_KEY = /^[A-Za-z0-9_-]{16,128}$/;

/** A version of the Dojo API: a date. */
const DOJO_VERSION = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Reads an optional text variable that must match a form.
 *
 * @returns The value, `null` when unset, or `undefined` after recording an issue.
 */
function readFormed(env: Env, issues: ConfigIssue[], variable: string, form: RegExp, reason: string): string | null | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return null;
  }
  if (!form.test(raw)) {
    issues.push({ variable, reason });
    return undefined;
  }
  return raw;
}

/**
 * Reads `SATISPAY_PUBLIC_KEY`: a PEM public key, RSA of at least 2048 bits (a `\n` typed in a one-line value counts as a line break). It is returned in the canonical PEM form.
 *
 * @returns The PEM, `null` when unset, or `undefined` after recording an issue.
 */
function readSatispayPublicKey(env: Env, issues: ConfigIssue[]): string | null | undefined {
  const raw = optionalVariable(env, 'SATISPAY_PUBLIC_KEY');
  if (raw === undefined) {
    return null;
  }
  let key: KeyObject | undefined;
  try {
    key = createPublicKey(raw.trim().replaceAll('\\n', '\n'));
  } catch {
    // Not a key at all: the issue below says so (the message of the parser may echo a part of the value).
    key = undefined;
  }
  if (key?.asymmetricKeyType === 'rsa' && Number(key.asymmetricKeyDetails?.modulusLength) >= 2048) {
    return key.export({ type: 'spki', format: 'pem' }).toString();
  }
  issues.push({ variable: 'SATISPAY_PUBLIC_KEY', reason: 'must be a PEM RSA public key of at least 2048 bits' });
  return undefined;
}

/**
 * Reads `GOOGLE_MAPS_API_KEY`: optional, a text of letters, digits, dashes and underscores. The value is never echoed.
 *
 * @returns The secret, `null` when unset, or `undefined` after recording an issue.
 */
function readGoogleKey(env: Env, issues: ConfigIssue[]): Secret | null | undefined {
  const raw = readFormed(env, issues, 'GOOGLE_MAPS_API_KEY', GOOGLE_KEY, 'must be 16 to 128 letters, digits, dashes or underscores');
  return raw === null || raw === undefined ? raw : new Secret(raw);
}

/**
 * Reads the required `API_PUBLIC_BASE_URL`: an `https` URL without credentials, query or fragment. Plain `http` is accepted
 * only for `localhost` and `127.0.0.1`, in every environment (like `CORS_ALLOWED_ORIGINS`, to run any configuration locally;
 * browsers treat the loopback as a secure context, so WebCrypto works there).
 *
 * @returns The URL without the trailing slashes, or `undefined` after recording an issue.
 */
function readApiPublicBaseUrl(env: Env, issues: ConfigIssue[]): string | undefined {
  const raw = optionalVariable(env, 'API_PUBLIC_BASE_URL');
  if (raw === undefined) {
    issues.push({ variable: 'API_PUBLIC_BASE_URL', reason: 'is required' });
    return undefined;
  }
  if (URL.canParse(raw)) {
    const url = new URL(raw);
    const secure = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
    if (secure && url.username === '' && url.password === '' && url.search === '' && url.hash === '') {
      return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
    }
  }
  issues.push({ variable: 'API_PUBLIC_BASE_URL', reason: 'must be an https URL without credentials, query or fragment (http only for localhost and 127.0.0.1)' });
  return undefined;
}

/** Redirect URIs of Claude that may be registered when `MCP_OAUTH_REDIRECT_URIS` is not set. */
const DEFAULT_MCP_OAUTH_REDIRECT_URIS = Object.freeze(['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback']);

/** Loopback paths accepted when `MCP_OAUTH_LOOPBACK_PATHS` is not set. */
const DEFAULT_MCP_OAUTH_LOOPBACK_PATHS = Object.freeze(['/callback']);

/** Spaces and control characters: none may be part of a redirect URI. */
const HIDDEN_URI_CHARACTERS = /[\u0000-\u0020\u007F-\u009F]/;

/** Longest redirect URI or loopback path the configuration may carry. */
const MAX_MCP_OAUTH_URI_LENGTH = 2048;

/**
 * Reads the configuration of the OAuth server of the MCP surface. Nothing is read without `BACKOFFICE_PUBLIC_URL`; with it, the URL must be an origin (https, or http on the loopback like `CORS_ALLOWED_ORIGINS`) listed in `CORS_ALLOWED_ORIGINS`
 * (the consent page calls `/v1`), `MCP_OAUTH_REDIRECT_URIS` a comma-separated list of exact https URIs without credentials, fragment or control characters (already in the form a URL parser gives back),
 * `MCP_OAUTH_LOOPBACK` `on` (the default) or `off`, and `MCP_OAUTH_LOOPBACK_PATHS` a comma-separated list of absolute paths without query, fragment, dot segments or control characters.
 *
 * @returns The configuration, `null` when OAuth is not configured, or `undefined` after recording an issue.
 */
function readMcpOAuth(env: Env, issues: ConfigIssue[], corsAllowedOrigins: readonly string[]): McpOAuthConfig | null | undefined {
  const raw = optionalVariable(env, 'BACKOFFICE_PUBLIC_URL');
  if (raw === undefined) {
    return null;
  }
  const before = issues.length;
  if (checkOrigin(raw) !== undefined) {
    issues.push({ variable: 'BACKOFFICE_PUBLIC_URL', reason: 'must be an origin (https, or http for localhost and 127.0.0.1) without path' });
  } else if (!corsAllowedOrigins.includes(raw)) {
    issues.push({ variable: 'BACKOFFICE_PUBLIC_URL', reason: 'must also be listed in CORS_ALLOWED_ORIGINS (the consent page calls /v1)' });
  }
  const list = (variable: string, fallback: readonly string[]): string[] => {
    const text = optionalVariable(env, variable);
    return text === undefined ? [...fallback] : text.split(',').map((entry) => entry.trim());
  };
  const redirectUris = list('MCP_OAUTH_REDIRECT_URIS', DEFAULT_MCP_OAUTH_REDIRECT_URIS);
  for (const entry of redirectUris) {
    const url = entry.length > MAX_MCP_OAUTH_URI_LENGTH || HIDDEN_URI_CHARACTERS.test(entry) || !URL.canParse(entry) ? null : new URL(entry);
    if (url === null || url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.hash !== '' || entry.includes('#') || url.href !== entry) {
      issues.push({ variable: 'MCP_OAUTH_REDIRECT_URIS', reason: 'every entry must be an exact https URI without credentials or fragment, written as a URL parser gives it back' });
      break;
    }
  }
  const loopbackRaw = optionalVariable(env, 'MCP_OAUTH_LOOPBACK') ?? 'on';
  if (loopbackRaw !== 'on' && loopbackRaw !== 'off') {
    issues.push({ variable: 'MCP_OAUTH_LOOPBACK', reason: 'must be on or off' });
  }
  const loopbackPaths = list('MCP_OAUTH_LOOPBACK_PATHS', DEFAULT_MCP_OAUTH_LOOPBACK_PATHS);
  for (const entry of loopbackPaths) {
    if (!/^\/[A-Za-z0-9._~\-/]*$/.test(entry) || entry.length > MAX_MCP_OAUTH_URI_LENGTH || entry.split('/').some((segment) => segment === '.' || segment === '..')) {
      issues.push({ variable: 'MCP_OAUTH_LOOPBACK_PATHS', reason: 'every entry must be an absolute path of letters, digits, dots, dashes, underscores, tildes and slashes, without dot segments' });
      break;
    }
  }
  return issues.length > before ? undefined : Object.freeze({ backofficeUrl: raw, redirectUris: Object.freeze(redirectUris), loopback: loopbackRaw === 'on', loopbackPaths: Object.freeze(loopbackPaths) });
}

/** Shape of a Google Cloud Storage bucket name (3 to 63 characters, lower case letters, digits, dashes, underscores and dots, starting and ending with a letter or a digit). */
const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;

/**
 * Reads the media storage settings. `MEDIA_STORAGE` is `disabled` (the default) or `gcs`; `gcs` needs `GCS_MEDIA_BUCKET` and `GCS_AUTH`
 * (`metadata` or `service-account-file`), and the latter needs `GCS_SERVICE_ACCOUNT_FILE`. The variables of a mode that is not chosen are ignored.
 *
 * @returns The settings, or `undefined` after recording issues.
 */
function readMedia(env: Env, issues: ConfigIssue[]): MediaConfig | undefined {
  const storage = optionalVariable(env, 'MEDIA_STORAGE') ?? 'disabled';
  if (storage === 'disabled') {
    return Object.freeze({ kind: 'disabled' as const });
  }
  if (storage !== 'gcs') {
    issues.push({ variable: 'MEDIA_STORAGE', reason: 'must be gcs or disabled' });
    return undefined;
  }
  const bucket = optionalVariable(env, 'GCS_MEDIA_BUCKET');
  const authMode = optionalVariable(env, 'GCS_AUTH');
  const file = optionalVariable(env, 'GCS_SERVICE_ACCOUNT_FILE');
  const before = issues.length;
  if (bucket === undefined) {
    issues.push({ variable: 'GCS_MEDIA_BUCKET', reason: 'is required when MEDIA_STORAGE is gcs' });
  } else if (!BUCKET_NAME.test(bucket)) {
    issues.push({ variable: 'GCS_MEDIA_BUCKET', reason: 'must be a bucket name (3 to 63 characters: lower case letters, digits, dots, dashes and underscores)' });
  }
  if (authMode !== 'metadata' && authMode !== 'service-account-file') {
    issues.push({ variable: 'GCS_AUTH', reason: authMode === undefined ? 'is required when MEDIA_STORAGE is gcs (metadata or service-account-file)' : 'must be metadata or service-account-file' });
  } else if (authMode === 'service-account-file' && (file === undefined || file.includes('\0'))) {
    issues.push({ variable: 'GCS_SERVICE_ACCOUNT_FILE', reason: 'is required, as a path without NUL characters, when GCS_AUTH is service-account-file' });
  }
  if (issues.length > before || bucket === undefined || authMode === undefined) {
    return undefined;
  }
  return Object.freeze({ kind: 'gcs' as const, bucket, auth: Object.freeze(authMode === 'metadata' ? { mode: 'metadata' as const } : { mode: 'service-account-file' as const, file: file as string }) });
}

/** The shape of the id of the token key of the statistics service. */
const STATS_KEY_ID = /^[a-z0-9-]{1,32}$/;

/** What {@link readStatsService} found: the three values together, or none of them. */
interface StatsServiceSettings {
  readonly url: string | null;
  readonly privateKey: Secret | null;
  readonly keyId: string | null;
}

/**
 * Reads the settings of the statistics service: `STATS_SERVICE_URL` (an `http` or `https` URL that is only an origin: the service is internal, so plain `http` is accepted), `STATS_TOKEN_PRIVATE_KEY` (a PEM PKCS#8 Ed25519 private key; a `\n` typed
 * in a one-line value counts as a line break) and `STATS_TOKEN_KEY_ID`. The key and its id go together (one without the other is an issue), and the URL needs both. All three unset is the statistics being off. The key is never echoed, and a
 * public or another kind of key is refused.
 *
 * @returns The settings (all `null` when unset), or `undefined` after recording an issue.
 */
function readStatsService(env: Env, issues: ConfigIssue[]): StatsServiceSettings | undefined {
  const before = issues.length;
  const rawUrl = optionalVariable(env, 'STATS_SERVICE_URL');
  const rawKey = optionalVariable(env, 'STATS_TOKEN_PRIVATE_KEY');
  const keyId = optionalVariable(env, 'STATS_TOKEN_KEY_ID');
  let url: string | null = null;
  if (rawUrl !== undefined) {
    const parsed = URL.canParse(rawUrl) ? new URL(rawUrl) : null;
    if (parsed !== null && (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.username === '' && parsed.password === '' && parsed.search === '' && parsed.hash === '' && parsed.pathname === '/') {
      url = parsed.origin;
    } else {
      issues.push({ variable: 'STATS_SERVICE_URL', reason: 'must be an http or https URL with only a host (and port): no credentials, path, query or fragment' });
    }
  }
  let privateKey: Secret | null = null;
  if (rawKey !== undefined) {
    let key: KeyObject | null;
    try {
      // `createPrivateKey` refuses a public key; the message of the parser may echo a part of the value, so it is never reported.
      key = createPrivateKey(rawKey.trim().replaceAll('\\n', '\n'));
    } catch {
      key = null;
    }
    if (key?.asymmetricKeyType === 'ed25519') {
      privateKey = new Secret(key.export({ type: 'pkcs8', format: 'pem' }).toString());
    } else {
      issues.push({ variable: 'STATS_TOKEN_PRIVATE_KEY', reason: 'must be a PEM (PKCS#8) Ed25519 private key' });
    }
  }
  if (keyId !== undefined && !STATS_KEY_ID.test(keyId)) {
    issues.push({ variable: 'STATS_TOKEN_KEY_ID', reason: 'must be 1 to 32 lower case letters, digits or dashes' });
  } else if (rawKey !== undefined && keyId === undefined) {
    issues.push({ variable: 'STATS_TOKEN_KEY_ID', reason: 'is required when STATS_TOKEN_PRIVATE_KEY is set' });
  } else if (rawKey === undefined && keyId !== undefined) {
    issues.push({ variable: 'STATS_TOKEN_PRIVATE_KEY', reason: 'is required when STATS_TOKEN_KEY_ID is set' });
  }
  if (rawUrl !== undefined && rawKey === undefined) {
    issues.push({ variable: 'STATS_TOKEN_PRIVATE_KEY', reason: 'is required when STATS_SERVICE_URL is set' });
  }
  return issues.length > before ? undefined : { url, privateKey, keyId: keyId ?? null };
}

/** The settings needed to open the databases; tools that only read data load just these. */
export type DatabaseConfig = Pick<
  Config,
  | 'appEnv'
  | 'clusters'
  | 'commonCluster'
  | 'defaultGroupCluster'
  | 'dbNamePrefix'
  | 'mongodbServerSelectionTimeoutMs'
  | 'mongodbMaxPoolSize'
>;

/**
 * Validates one MongoDB connection string variable.
 *
 * @param required When true a missing variable is an issue; otherwise it yields `null`.
 * @returns The secret, `null` for an optional variable that is unset, or `undefined` after recording an issue.
 */
function readMongoUri(
  env: Env,
  issues: ConfigIssue[],
  variable: string,
  appEnv: AppEnv | undefined,
  required: boolean,
): Secret | null | undefined {
  const raw = required ? env[variable] : optionalVariable(env, variable);
  if (raw === undefined) {
    if (required) {
      issues.push({ variable, reason: 'is required' });
      return undefined;
    }
    return null;
  }
  if (!raw.startsWith('mongodb://') && !raw.startsWith('mongodb+srv://')) {
    issues.push({ variable, reason: 'must start with mongodb:// or mongodb+srv://' });
    return undefined;
  }
  const problem = appEnv === 'production' ? tlsProblem(raw) : undefined;
  if (problem !== undefined) {
    issues.push({ variable, reason: problem });
    return undefined;
  }
  return new Secret(raw);
}

/**
 * Reads the cluster list and every connection string. Without `MONGODB_CLUSTERS` there is one cluster,
 * `cluster0`, from `MONGODB_URI`; with it, each id `x-y` reads `MONGODB_URI_X_Y` and the optional
 * `MONGODB_ANALYTICS_URI_X_Y`, and `MONGODB_URI` must be unset.
 *
 * @returns The clusters, or `undefined` after recording issues.
 */
function readClusters(env: Env, issues: ConfigIssue[], appEnv: AppEnv | undefined): ReadonlyMap<ClusterId, ClusterConfig> | undefined {
  const listRaw = optionalVariable(env, 'MONGODB_CLUSTERS');
  const clusters = new Map<ClusterId, ClusterConfig>();
  let valid = true;
  const readOne = (id: ClusterId, uriVariable: string, analyticsVariable: string): void => {
    const uri = readMongoUri(env, issues, uriVariable, appEnv, true);
    const analyticsUri = readMongoUri(env, issues, analyticsVariable, appEnv, false);
    if (uri === undefined || uri === null || analyticsUri === undefined) {
      valid = false;
    } else {
      clusters.set(id, { uri, analyticsUri });
    }
  };
  if (listRaw === undefined) {
    readOne(SINGLE_CLUSTER_ID, 'MONGODB_URI', 'MONGODB_ANALYTICS_URI');
    return valid ? clusters : undefined;
  }
  const ids = listRaw.split(',').map((entry) => entry.trim());
  if (ids.some((id) => !CLUSTER_ID.test(id))) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: 'every id must match ^[a-z][a-z0-9-]{0,31}$' });
    return undefined;
  }
  if (ids.length > MAX_CLUSTERS) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: `at most ${MAX_CLUSTERS} clusters are allowed` });
    return undefined;
  }
  if (new Set(ids).size !== ids.length) {
    issues.push({ variable: 'MONGODB_CLUSTERS', reason: 'ids must be unique' });
    return undefined;
  }
  if (optionalVariable(env, 'MONGODB_URI') !== undefined) {
    issues.push({ variable: 'MONGODB_URI', reason: 'must not be set together with MONGODB_CLUSTERS (use MONGODB_URI_<ID>)' });
    valid = false;
  }
  if (optionalVariable(env, 'MONGODB_ANALYTICS_URI') !== undefined) {
    issues.push({ variable: 'MONGODB_ANALYTICS_URI', reason: 'must not be set together with MONGODB_CLUSTERS (use MONGODB_ANALYTICS_URI_<ID>)' });
    valid = false;
  }
  for (const id of ids) {
    const suffix = id.toUpperCase().replaceAll('-', '_');
    readOne(id, `MONGODB_URI_${suffix}`, `MONGODB_ANALYTICS_URI_${suffix}`);
  }
  return valid ? clusters : undefined;
}

/**
 * Reads a cluster-id variable that must name a configured cluster.
 *
 * @returns The id, the fallback when unset, or `undefined` after recording an issue.
 */
function readClusterChoice(
  env: Env,
  issues: ConfigIssue[],
  variable: string,
  clusters: ReadonlyMap<ClusterId, ClusterConfig>,
  fallback: ClusterId,
): ClusterId | undefined {
  const raw = optionalVariable(env, variable);
  if (raw === undefined) {
    return fallback;
  }
  if (!clusters.has(raw)) {
    issues.push({ variable, reason: 'must be one of the ids in the cluster list' });
    return undefined;
  }
  return raw;
}

/**
 * Validates the database variables, recording every problem in `issues`.
 *
 * @returns The settings, or `undefined` when any of them is invalid.
 */
function readDatabaseConfig(env: Env, issues: ConfigIssue[]): DatabaseConfig | undefined {
  const appEnvRaw = env['APP_ENV'];
  let appEnv: AppEnv | undefined;
  if (appEnvRaw === undefined) {
    issues.push({ variable: 'APP_ENV', reason: 'is required' });
  } else if ((APP_ENVS as readonly string[]).includes(appEnvRaw)) {
    appEnv = appEnvRaw as AppEnv;
  } else {
    issues.push({ variable: 'APP_ENV', reason: `must be one of: ${APP_ENVS.join(', ')}` });
  }

  const clusters = readClusters(env, issues, appEnv);
  let commonCluster: ClusterId | undefined;
  let defaultGroupCluster: ClusterId | undefined;
  if (clusters !== undefined) {
    commonCluster = readClusterChoice(env, issues, 'MONGODB_COMMON_CLUSTER', clusters, [...clusters.keys()][0] as ClusterId);
    defaultGroupCluster = readClusterChoice(env, issues, 'MONGODB_DEFAULT_GROUP_CLUSTER', clusters, commonCluster ?? '');
  }

  const mongodbServerSelectionTimeoutMs = readInteger(
    env,
    issues,
    'MONGODB_SERVER_SELECTION_TIMEOUT_MS',
    5000,
    1000,
    60000,
  );
  const mongodbMaxPoolSize = readInteger(env, issues, 'MONGODB_MAX_POOL_SIZE', 20, 1, 500);

  const dbNamePrefix = optionalVariable(env, 'DB_NAME_PREFIX') ?? '';
  if (!DB_PREFIX.test(dbNamePrefix)) {
    issues.push({ variable: 'DB_NAME_PREFIX', reason: 'must match ^[A-Za-z0-9_-]{0,27}$ (database names are limited to 63 bytes)' });
  }

  if (
    appEnv === undefined ||
    clusters === undefined ||
    commonCluster === undefined ||
    defaultGroupCluster === undefined ||
    mongodbServerSelectionTimeoutMs === undefined ||
    mongodbMaxPoolSize === undefined ||
    !DB_PREFIX.test(dbNamePrefix)
  ) {
    return undefined;
  }
  return { appEnv, clusters, commonCluster, defaultGroupCluster, dbNamePrefix, mongodbServerSelectionTimeoutMs, mongodbMaxPoolSize };
}

/**
 * Reads and validates only the database settings (`APP_ENV`, the cluster variables, `DB_NAME_PREFIX`,
 * `MONGODB_SERVER_SELECTION_TIMEOUT_MS`, `MONGODB_MAX_POOL_SIZE`) with the same rules as
 * {@link loadConfig}, so that tools receive no secret they do not use (least privilege).
 *
 * @param env Environment variables.
 * @returns The validated database configuration.
 * @throws {ConfigError} When any of those variables is missing or invalid; names only, never values.
 */
export function loadDatabaseConfig(env: Env): DatabaseConfig {
  const issues: ConfigIssue[] = [];
  const database = readDatabaseConfig(env, issues);
  if (database === undefined) {
    throw new ConfigError(issues);
  }
  return database;
}

/**
 * Reads and validates the whole configuration from an environment map.
 * Pure: it never touches `process.env`, so it is trivially testable.
 * All problems are collected and reported together.
 *
 * @param env Environment variables (for example `process.env`).
 * @returns The validated configuration, deeply frozen.
 * @throws {ConfigError} When any variable is missing or invalid; the message names variables only.
 * @example
 * const config = loadConfig({ APP_ENV: 'development', MONGODB_URI: 'mongodb://localhost', LEGACY_PASSWORD_PEPPER: 'x', VERSION_HMAC_KEY: '<base64 of 32 bytes>' });
 */
export function loadConfig(env: Env): Config {
  const issues: ConfigIssue[] = [];

  const database = readDatabaseConfig(env, issues);
  const appEnv = database?.appEnv;
  // 0 asks the operating system for a free port: the tests use it so no other process can take the port between choosing and binding it.
  const port = readInteger(env, issues, 'PORT', 3000, 0, 65535);

  const host = readHost(env, issues);

  const trustProxy = readInteger(env, issues, 'TRUST_PROXY', 0, 0, 5);

  const corsRaw = env['CORS_ALLOWED_ORIGINS'] ?? '';
  const corsAllowedOrigins = corsRaw.trim() === '' ? [] : corsRaw.split(',').map((entry) => entry.trim());
  for (const entry of corsAllowedOrigins) {
    const reason = checkOrigin(entry);
    if (reason !== undefined) {
      issues.push({ variable: 'CORS_ALLOWED_ORIGINS', reason });
      break;
    }
  }

  const mcpOriginsRaw = env['MCP_ALLOWED_ORIGINS'] ?? '';
  const mcpAllowedOrigins = mcpOriginsRaw.trim() === '' ? [] : mcpOriginsRaw.split(',').map((entry) => entry.trim());
  for (const entry of mcpAllowedOrigins) {
    const reason = checkOrigin(entry);
    if (reason !== undefined) {
      issues.push({ variable: 'MCP_ALLOWED_ORIGINS', reason });
      break;
    }
  }

  const mcpOAuth = readMcpOAuth(env, issues, corsAllowedOrigins);

  const accessTokenTtlSeconds = readInteger(env, issues, 'ACCESS_TOKEN_TTL_SECONDS', 900, 1, Number.MAX_SAFE_INTEGER);
  const refreshIdleTtlSeconds = readInteger(env, issues, 'REFRESH_IDLE_TTL_SECONDS', 604800, 1, Number.MAX_SAFE_INTEGER);
  const sessionMaxTtlSeconds = readInteger(env, issues, 'SESSION_MAX_TTL_SECONDS', 2592000, 1, Number.MAX_SAFE_INTEGER);
  const refreshReuseGraceSeconds = readInteger(env, issues, 'REFRESH_REUSE_GRACE_SECONDS', 30, 0, 300);
  if (
    refreshIdleTtlSeconds !== undefined &&
    sessionMaxTtlSeconds !== undefined &&
    sessionMaxTtlSeconds < refreshIdleTtlSeconds
  ) {
    issues.push({
      variable: 'SESSION_MAX_TTL_SECONDS',
      reason: 'must be greater than or equal to REFRESH_IDLE_TTL_SECONDS',
    });
  }

  const requestTimeoutMs = readInteger(env, issues, 'REQUEST_TIMEOUT_MS', 30000, 1000, 300000);

  const shutdownDrainMs = readInteger(env, issues, 'SHUTDOWN_DRAIN_MS', 5000, 0, 20000);

  const rateLimitLoginPerUsername = readInteger(env, issues, 'RATE_LIMIT_LOGIN_PER_USERNAME', 5, 1, 100000);
  const rateLimitLoginPerIp = readInteger(env, issues, 'RATE_LIMIT_LOGIN_PER_IP', 15, 1, 100000);
  const rateLimitRefreshPerIp = readInteger(env, issues, 'RATE_LIMIT_REFRESH_PER_IP', 30, 1, 100000);
  const rateLimitUsernameCheckPerUser = readInteger(env, issues, 'RATE_LIMIT_USERNAME_CHECK_PER_USER', 15, 1, 100000);
  const rateLimitUserCredentialsPerUser = readInteger(env, issues, 'RATE_LIMIT_USER_CREDENTIALS_PER_USER', 20, 1, 100000);
  const rateLimitClientErrorsPerUser = readInteger(env, issues, 'RATE_LIMIT_CLIENT_ERRORS_PER_USER', 30, 1, 100000);
  const rateLimitApiPerUser = readInteger(env, issues, 'RATE_LIMIT_API_PER_USER', 300, 1, 100000);
  const rateLimitApiPerUserHour = readInteger(env, issues, 'RATE_LIMIT_API_PER_USER_HOUR', 2000, 1, 10_000_000);
  const rateLimitApiPerUserDay = readInteger(env, issues, 'RATE_LIMIT_API_PER_USER_DAY', 10_000, 1, 100_000_000);
  const rateLimitApiSustainedMode = readSustainedMode(env, issues);
  const requestOriginSignal = readOnOff(env, issues, 'REQUEST_ORIGIN_SIGNAL', 'on');
  const securityPolicyForceReport = readOnOff(env, issues, 'SECURITY_POLICY_FORCE_REPORT', 'off');
  if (rateLimitApiPerUser !== undefined && rateLimitApiPerUserHour !== undefined && rateLimitApiPerUserDay !== undefined && !(rateLimitApiPerUser <= rateLimitApiPerUserHour && rateLimitApiPerUserHour <= rateLimitApiPerUserDay)) {
    issues.push({ variable: 'RATE_LIMIT_API_PER_USER_HOUR', reason: 'the limits must grow with the window: RATE_LIMIT_API_PER_USER <= RATE_LIMIT_API_PER_USER_HOUR <= RATE_LIMIT_API_PER_USER_DAY' });
  }
  const rateLimitUnauthenticatedPerIp = readInteger(env, issues, 'RATE_LIMIT_UNAUTHENTICATED_PER_IP', 300, 1, 100000);
  const rateLimitMediaUploadPerUser = readInteger(env, issues, 'RATE_LIMIT_MEDIA_UPLOAD_PER_USER', 30, 1, 100000);
  const rateLimitMediaUploadPerUserDaily = readInteger(env, issues, 'RATE_LIMIT_MEDIA_UPLOAD_PER_USER_DAILY', 300, 1, 1_000_000);
  const rateLimitMediaUploadPerGroupDaily = readInteger(env, issues, 'RATE_LIMIT_MEDIA_UPLOAD_PER_GROUP_DAILY', 2000, 1, 1_000_000);
  const rateLimitApiPerStore = readInteger(env, issues, 'RATE_LIMIT_API_PER_STORE', 600, 1, 1_000_000);
  const rateLimitStoreActivationPerIp = readInteger(env, issues, 'RATE_LIMIT_STORE_ACTIVATION_PER_IP', 10, 1, 100000);
  const rateLimitStoreKeyAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_STORE_KEY_ADMIN_PER_USER', 20, 1, 100000);
  const rateLimitStoreCatalogWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_CATALOG_WRITE_PER_STORE', 120, 1, 1_000_000);
  const rateLimitStoreSalesWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_SALES_WRITE_PER_STORE', 600, 1, 1_000_000);
  const rateLimitStoreTableStatesWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE', 300, 1, 1_000_000);
  const rateLimitStoreWarehouseWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_WAREHOUSE_WRITE_PER_STORE', 120, 1, 1_000_000);
  const rateLimitStoreIntegrationOrdersWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE', 300, 1, 1_000_000);
  const rateLimitStoreTableReservationsWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE', 120, 1, 1_000_000);
  const rateLimitStoreTablePaymentsWritePerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_TABLE_PAYMENTS_WRITE_PER_STORE', 120, 1, 1_000_000);
  const rateLimitStoreStreamPerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_STREAM_PER_STORE', 10, 1, 1_000_000);
  const storeStreamMaxPerInstance = readInteger(env, issues, 'STORE_STREAM_MAX_PER_INSTANCE', 2000, 1, 100_000);
  const storeMetricsIntervalMs = readInteger(env, issues, 'STORE_METRICS_INTERVAL_MS', 60_000, 1000, 3_600_000);
  const rateLimitStoreInvoicesPerStore = readInteger(env, issues, 'RATE_LIMIT_STORE_INVOICES_PER_STORE', 60, 1, 1_000_000);
  const storeInvoiceAlertPerDay = readInteger(env, issues, 'STORE_INVOICE_ALERT_PER_DAY', 500, 1, 1_000_000);
  const storeCreditAlertPerOperation = readInteger(env, issues, 'STORE_CREDIT_ALERT_PER_OPERATION', 500, 1, 1_000_000_000);
  const storeCreditAlertPerDay = readInteger(env, issues, 'STORE_CREDIT_ALERT_PER_DAY', 5000, 1, 1_000_000_000);
  const rateLimitPublicCatalogWritePerKey = readInteger(env, issues, 'RATE_LIMIT_PUBLIC_CATALOG_WRITE_PER_KEY', 60, 1, 1_000_000);
  const rateLimitPublicOrdersWritePerKey = readInteger(env, issues, 'RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY', 120, 1, 1_000_000);
  const rateLimitPublicOrdersPerPlace = readInteger(env, issues, 'RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE', 60, 1, 1_000_000);
  const rateLimitPublicOrdersPerKeyPlace = readInteger(env, issues, 'RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE', 30, 1, 1_000_000);
  const rateLimitPublicReservationsWritePerKey = readInteger(env, issues, 'RATE_LIMIT_PUBLIC_RESERVATIONS_WRITE_PER_KEY', 60, 1, 1_000_000);
  const rateLimitApiKeyAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_API_KEY_ADMIN_PER_USER', 20, 1, 100000);
  const rateLimitIntegrationKeyReadPerUser = readInteger(env, issues, 'RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER', 30, 1, 100000);
  const rateLimitCountriesAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_COUNTRIES_ADMIN_PER_USER', 30, 1, 100000);
  const rateLimitTrashAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_TRASH_ADMIN_PER_USER', 30, 1, 100000);
  const rateLimitBulkWritePerUser = readInteger(env, issues, 'RATE_LIMIT_BULK_WRITE_PER_USER', 20, 1, 100000);
  const rateLimitComputedSortPerUser = readInteger(env, issues, 'RATE_LIMIT_COMPUTED_SORT_PER_USER', 30, 1, 100000);
  const rateLimitHomePerUser = readInteger(env, issues, 'RATE_LIMIT_HOME_PER_USER', 60, 1, 100000);
  const rateLimitActivationsAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_ACTIVATIONS_ADMIN_PER_USER', 30, 1, 100000);
  const rateLimitActivationsExportPerUser = readInteger(env, issues, 'RATE_LIMIT_ACTIVATIONS_EXPORT_PER_USER', 5, 1, 100000);
  const publicApiDefaultRateLimitPerMinute = readInteger(env, issues, 'PUBLIC_API_DEFAULT_RATE_LIMIT_PER_MINUTE', 60, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE);
  const publicApiDefaultDailyQuota = readInteger(env, issues, 'PUBLIC_API_DEFAULT_DAILY_QUOTA', 10_000, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_DAILY_QUOTA);
  const publicApiDefaultGroupRateLimitPerMinute = readInteger(env, issues, 'PUBLIC_API_DEFAULT_GROUP_RATE_LIMIT_PER_MINUTE', 120, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE);
  const publicApiDefaultGroupDailyQuota = readInteger(env, issues, 'PUBLIC_API_DEFAULT_GROUP_DAILY_QUOTA', 20_000, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_DAILY_QUOTA);
  const rateLimitUnauthenticatedPublicPerIp = readInteger(env, issues, 'RATE_LIMIT_UNAUTHENTICATED_PUBLIC_PER_IP', 300, 1, 100000);
  const partnerApiDefaultRateLimitPerMinute = readInteger(env, issues, 'PARTNER_API_DEFAULT_RATE_LIMIT_PER_MINUTE', 60, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_RATE_LIMIT_PER_MINUTE);
  const partnerApiDefaultDailyQuota = readInteger(env, issues, 'PARTNER_API_DEFAULT_DAILY_QUOTA', 10_000, PUBLIC_API_MIN_LIMIT, PUBLIC_API_MAX_DAILY_QUOTA);
  const rateLimitPartnerGroupPerMinute = readInteger(env, issues, 'RATE_LIMIT_PARTNER_GROUP_PER_MINUTE', 60, 1, 1_000_000);
  const rateLimitUnauthenticatedPartnerPerIp = readInteger(env, issues, 'RATE_LIMIT_UNAUTHENTICATED_PARTNER_PER_IP', 300, 1, 100000);
  const rateLimitPartnerTokenPerIp = readInteger(env, issues, 'RATE_LIMIT_PARTNER_TOKEN_PER_IP', 60, 1, 100000);
  const rateLimitPartnerTokenPerIntegrator = readInteger(env, issues, 'RATE_LIMIT_PARTNER_TOKEN_PER_INTEGRATOR', 30, 1, 100000);
  const rateLimitPartnerCodeMissPerIntegrator = readInteger(env, issues, 'RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR', 600, 1, 1000000);
  const rateLimitPartnerCodeMissPerKid = readInteger(env, issues, 'RATE_LIMIT_PARTNER_CODE_MISS_PER_KID', 120, 1, 1000000);
  const rateLimitTablePaymentsWritePerIntegrator = readInteger(env, issues, 'RATE_LIMIT_TABLE_PAYMENTS_WRITE_PER_INTEGRATOR', 120, 1, 1_000_000);
  const rateLimitTablePaymentsPerIntegratorPlace = readInteger(env, issues, 'RATE_LIMIT_TABLE_PAYMENTS_PER_INTEGRATOR_PLACE', 60, 1, 1_000_000);
  const rateLimitTablePaymentsPerPlace = readInteger(env, issues, 'RATE_LIMIT_TABLE_PAYMENTS_PER_PLACE', 240, 1, 1_000_000);
  const rateLimitTablePaymentsReadPerIntegrator = readInteger(env, issues, 'RATE_LIMIT_TABLE_PAYMENTS_READ_PER_INTEGRATOR', 600, 1, 1_000_000);
  const tablePaymentsMaxAmountCents = readInteger(env, issues, 'TABLE_PAYMENTS_MAX_AMOUNT_CENTS', 500_000, 100, 100_000_000);
  const rateLimitIntegratorAdminPerUser = readInteger(env, issues, 'RATE_LIMIT_INTEGRATOR_ADMIN_PER_USER', 20, 1, 100000);
  const publicApiUsageFlushSeconds = readInteger(env, issues, 'PUBLIC_API_USAGE_FLUSH_SECONDS', 30, 1, 3600);
  const warehouseResetBatchSize = readInteger(env, issues, 'WAREHOUSE_RESET_BATCH_SIZE', 200, 10, 1000);
  const warehouseResetStockBatchSize = readInteger(env, issues, 'WAREHOUSE_RESET_STOCK_BATCH_SIZE', 50, 1, 1000);
  const warehouseResetPauseMs = readInteger(env, issues, 'WAREHOUSE_RESET_PAUSE_MS', 250, 0, 60_000);
  const warehouseInventoryMaxAttempts = readInteger(env, issues, 'WAREHOUSE_INVENTORY_MAX_ATTEMPTS', 5, 1, 100);
  const groupJobsPollSeconds = readInteger(env, issues, 'GROUP_JOBS_POLL_SECONDS', 5, 1, 3600);
  const groupJobsLeaseSeconds = readInteger(env, issues, 'GROUP_JOBS_LEASE_SECONDS', 120, 10, 3600);
  const groupJobsQuarantineAfter = readInteger(env, issues, 'GROUP_JOBS_QUARANTINE_AFTER', 20, 2, 10_000);
  const groupJobsQuarantineSeconds = readInteger(env, issues, 'GROUP_JOBS_QUARANTINE_SECONDS', 300, 10, 86_400);
  const rateLimitWarehouseWritePerUser = readInteger(env, issues, 'RATE_LIMIT_WAREHOUSE_WRITE_PER_USER', 60, 1, 100000);
  const rateLimitDiagnosticsExportPerUser = readInteger(env, issues, 'RATE_LIMIT_DIAGNOSTICS_EXPORT_PER_USER', 5, 1, 100000);
  const rateLimitErrorDocumentsExportPerUser = readInteger(env, issues, 'RATE_LIMIT_ERROR_DOCUMENTS_EXPORT_PER_USER', 5, 1, 100000);
  const rateLimitRoomsLogPerUser = readInteger(env, issues, 'RATE_LIMIT_ROOMS_LOG_PER_USER', 60, 1, 100000);
  const rateLimitRoomsLogExportPerUser = readInteger(env, issues, 'RATE_LIMIT_ROOMS_LOG_EXPORT_PER_USER', 5, 1, 100000);
  const rateLimitDocumentsExportPerUser = readInteger(env, issues, 'RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER', 5, 1, 100000);
  const rateLimitLotReportsPerUser = readInteger(env, issues, 'RATE_LIMIT_LOT_REPORTS_PER_USER', 60, 1, 100000);
  const rateLimitDocumentsPreviewPerUser = readInteger(env, issues, 'RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER', 60, 1, 100000);
  const rateLimitTobaccosImportPerUser = readInteger(env, issues, 'RATE_LIMIT_TOBACCOS_IMPORT_PER_USER', 5, 1, 100000);
  const rateLimitCervedLookupPerUser = readInteger(env, issues, 'RATE_LIMIT_CERVED_LOOKUP_PER_USER', 10, 1, 100000);
  const rateLimitCervedLookupPerUserDaily = readInteger(env, issues, 'RATE_LIMIT_CERVED_LOOKUP_PER_USER_DAILY', 200, 1, 1_000_000);
  const cervedApiKey = readCervedKey(env, issues);
  const credentialsKey = readCredentialsKey(env, issues);
  const tableQr = readTableQr(env, issues);
  const cervedBaseUrl = readBaseUrl(env, issues, appEnv, 'CERVED_BASE_URL', DEFAULT_CERVED_BASE_URL);
  const dojoBaseUrl = readBaseUrl(env, issues, appEnv, 'DOJO_BASE_URL', DEFAULT_DOJO_BASE_URL);
  const dojoResellerId = readFormed(env, issues, 'DOJO_RESELLER_ID', PROVIDER_ID, 'must be 1 to 64 letters, digits, spaces, dots, dashes or underscores, not starting or ending with a space');
  const dojoSoftwareHouseId = readFormed(env, issues, 'DOJO_SOFTWARE_HOUSE_ID', PROVIDER_ID, 'must be 1 to 64 letters, digits, spaces, dots, dashes or underscores, not starting or ending with a space');
  const dojoVersionRaw = readFormed(env, issues, 'DOJO_API_VERSION', DOJO_VERSION, 'must be a date (YYYY-MM-DD)');
  const dojoApiVersion = dojoVersionRaw === null ? DEFAULT_DOJO_API_VERSION : dojoVersionRaw;
  const satispayAuthBaseUrl = readBaseUrl(env, issues, appEnv, 'SATISPAY_AUTH_BASE_URL', null, (url) => SATISPAY_HOSTS.has(url.hostname) && url.pathname === '/');
  const satispayPublicKey = readSatispayPublicKey(env, issues);
  const tshAuthBaseUrl = readBaseUrl(env, issues, appEnv, 'TSH_AUTH_BASE_URL', null);
  const tshApiBaseUrl = readBaseUrl(env, issues, appEnv, 'TSH_API_BASE_URL', null);
  const tshTestAuthBaseUrl = readBaseUrl(env, issues, appEnv, 'TSH_TEST_AUTH_BASE_URL', null);
  const tshTestApiBaseUrl = readBaseUrl(env, issues, appEnv, 'TSH_TEST_API_BASE_URL', null);
  const googleMapsApiKey = readGoogleKey(env, issues);
  const geocodingBaseUrl = readBaseUrl(env, issues, appEnv, 'GEOCODING_BASE_URL', DEFAULT_GEOCODING_BASE_URL);
  const geocodingDailyLimit = readInteger(env, issues, 'GEOCODING_DAILY_LIMIT', DEFAULT_GEOCODING_DAILY_LIMIT, 1, 1_000_000);
  const storeActivationCodeTtlMinutes = readInteger(env, issues, 'STORE_ACTIVATION_CODE_TTL_MINUTES', 1440, 5, 10080);
  const groupFilesHost = readFilesHost(env, issues);
  const media = readMedia(env, issues);
  const activityLogRetentionDays = readInteger(env, issues, 'ACTIVITY_LOG_RETENTION_DAYS', 365, 1, 3650);
  const activityLogErrorRetentionDays = readInteger(env, issues, 'ACTIVITY_LOG_ERROR_RETENTION_DAYS', 90, 1, 3650);
  const statsService = readStatsService(env, issues);
  const statsRequestTimeoutMs = readInteger(env, issues, 'STATS_REQUEST_TIMEOUT_MS', 960_000, 1000, 960_000);
  const rateLimitStatsPerUser = readInteger(env, issues, 'RATE_LIMIT_STATS_PER_USER', 30, 1, 100000);
  const rateLimitStatsExportPerUser = readInteger(env, issues, 'RATE_LIMIT_STATS_EXPORT_PER_USER', 6, 1, 100000);
  const statsUmTtlMinutes = readInteger(env, issues, 'STATS_UM_TTL_MINUTES', 240, 5, 1440);

  const pepperRaw = env['LEGACY_PASSWORD_PEPPER'];
  let legacyPasswordPepper: Secret | undefined;
  if (pepperRaw === undefined) {
    issues.push({ variable: 'LEGACY_PASSWORD_PEPPER', reason: 'is required' });
  } else if (pepperRaw === '' || pepperRaw !== pepperRaw.trim()) {
    issues.push({
      variable: 'LEGACY_PASSWORD_PEPPER',
      reason: 'must not be empty nor have leading or trailing whitespace',
    });
  } else {
    legacyPasswordPepper = new Secret(pepperRaw);
  }

  const flitePepperRaw = optionalVariable(env, 'FLITE_PASSWORD_PEPPER');
  let flitePasswordPepper: Secret | null | undefined = null;
  if (flitePepperRaw !== undefined) {
    if (flitePepperRaw !== flitePepperRaw.trim() || flitePepperRaw.length > 512) {
      issues.push({ variable: 'FLITE_PASSWORD_PEPPER', reason: 'must be at most 512 characters, with no leading or trailing whitespace' });
      flitePasswordPepper = undefined;
    } else {
      flitePasswordPepper = new Secret(flitePepperRaw);
    }
  }

  const versionKeyRaw = env['VERSION_HMAC_KEY'];
  let versionHmacKey: Secret | undefined;
  if (versionKeyRaw === undefined || versionKeyRaw === '') {
    issues.push({ variable: 'VERSION_HMAC_KEY', reason: 'is required' });
  } else if (!/^(?:[A-Za-z0-9+/]+={0,2}|[A-Za-z0-9_-]+)$/.test(versionKeyRaw) || Buffer.from(versionKeyRaw, 'base64').length < 32) {
    issues.push({ variable: 'VERSION_HMAC_KEY', reason: 'must be base64 or base64url text of at least 32 bytes' });
  } else {
    versionHmacKey = new Secret(versionKeyRaw);
  }

  const apiPublicBaseUrl = readApiPublicBaseUrl(env, issues);

  const coexistenceRaw = optionalVariable(env, 'LEGACY_PASSWORD_COEXISTENCE');
  let legacyPasswordCoexistence: boolean | undefined = true;
  if (coexistenceRaw === 'true' || coexistenceRaw === 'false') {
    legacyPasswordCoexistence = coexistenceRaw === 'true';
  } else if (coexistenceRaw !== undefined) {
    legacyPasswordCoexistence = undefined;
    issues.push({ variable: 'LEGACY_PASSWORD_COEXISTENCE', reason: 'must be true or false' });
  }

  if (
    issues.length > 0 ||
    mcpOAuth === undefined ||
    database === undefined ||
    port === undefined ||
    trustProxy === undefined ||
    accessTokenTtlSeconds === undefined ||
    refreshIdleTtlSeconds === undefined ||
    sessionMaxTtlSeconds === undefined ||
    refreshReuseGraceSeconds === undefined ||
    requestTimeoutMs === undefined ||
    shutdownDrainMs === undefined ||
    legacyPasswordPepper === undefined ||
    flitePasswordPepper === undefined ||
    versionHmacKey === undefined ||
    apiPublicBaseUrl === undefined ||
    legacyPasswordCoexistence === undefined ||
    rateLimitLoginPerUsername === undefined ||
    rateLimitLoginPerIp === undefined ||
    rateLimitRefreshPerIp === undefined ||
    rateLimitUsernameCheckPerUser === undefined ||
    rateLimitUserCredentialsPerUser === undefined ||
    rateLimitClientErrorsPerUser === undefined ||
    rateLimitApiPerUser === undefined ||
    rateLimitApiPerUserHour === undefined ||
    rateLimitApiPerUserDay === undefined ||
    rateLimitApiSustainedMode === undefined ||
    requestOriginSignal === undefined ||
    securityPolicyForceReport === undefined ||
    rateLimitUnauthenticatedPerIp === undefined ||
    rateLimitMediaUploadPerUser === undefined ||
    rateLimitMediaUploadPerUserDaily === undefined ||
    rateLimitMediaUploadPerGroupDaily === undefined ||
    rateLimitApiPerStore === undefined ||
    rateLimitStoreActivationPerIp === undefined ||
    rateLimitStoreKeyAdminPerUser === undefined ||
    rateLimitStoreCatalogWritePerStore === undefined ||
    rateLimitStoreSalesWritePerStore === undefined ||
    rateLimitStoreTableStatesWritePerStore === undefined ||
    rateLimitStoreWarehouseWritePerStore === undefined ||
    rateLimitStoreIntegrationOrdersWritePerStore === undefined ||
    rateLimitStoreTableReservationsWritePerStore === undefined ||
    rateLimitStoreTablePaymentsWritePerStore === undefined ||
    rateLimitStoreStreamPerStore === undefined ||
    storeStreamMaxPerInstance === undefined ||
    storeMetricsIntervalMs === undefined ||
    rateLimitStoreInvoicesPerStore === undefined ||
    storeInvoiceAlertPerDay === undefined ||
    storeCreditAlertPerOperation === undefined ||
    storeCreditAlertPerDay === undefined ||
    rateLimitPublicCatalogWritePerKey === undefined ||
    rateLimitPublicOrdersWritePerKey === undefined ||
    rateLimitPublicOrdersPerPlace === undefined ||
    rateLimitPublicOrdersPerKeyPlace === undefined ||
    rateLimitPublicReservationsWritePerKey === undefined ||
    rateLimitApiKeyAdminPerUser === undefined ||
    rateLimitIntegrationKeyReadPerUser === undefined ||
    rateLimitCountriesAdminPerUser === undefined ||
    rateLimitTrashAdminPerUser === undefined ||
    rateLimitBulkWritePerUser === undefined ||
    rateLimitComputedSortPerUser === undefined ||
    rateLimitHomePerUser === undefined ||
    rateLimitActivationsAdminPerUser === undefined ||
    rateLimitActivationsExportPerUser === undefined ||
    publicApiDefaultRateLimitPerMinute === undefined ||
    publicApiDefaultDailyQuota === undefined ||
    publicApiDefaultGroupRateLimitPerMinute === undefined ||
    publicApiDefaultGroupDailyQuota === undefined ||
    rateLimitUnauthenticatedPublicPerIp === undefined ||
    partnerApiDefaultRateLimitPerMinute === undefined ||
    partnerApiDefaultDailyQuota === undefined ||
    rateLimitPartnerGroupPerMinute === undefined ||
    rateLimitUnauthenticatedPartnerPerIp === undefined ||
    rateLimitPartnerTokenPerIp === undefined ||
    rateLimitPartnerTokenPerIntegrator === undefined ||
    rateLimitPartnerCodeMissPerIntegrator === undefined ||
    rateLimitPartnerCodeMissPerKid === undefined ||
    rateLimitTablePaymentsWritePerIntegrator === undefined ||
    rateLimitTablePaymentsPerIntegratorPlace === undefined ||
    rateLimitTablePaymentsPerPlace === undefined ||
    rateLimitTablePaymentsReadPerIntegrator === undefined ||
    tablePaymentsMaxAmountCents === undefined ||
    rateLimitIntegratorAdminPerUser === undefined ||
    publicApiUsageFlushSeconds === undefined ||
    warehouseResetBatchSize === undefined ||
    warehouseResetStockBatchSize === undefined ||
    warehouseResetPauseMs === undefined ||
    warehouseInventoryMaxAttempts === undefined ||
    groupJobsPollSeconds === undefined ||
    groupJobsLeaseSeconds === undefined ||
    groupJobsQuarantineAfter === undefined ||
    groupJobsQuarantineSeconds === undefined ||
    rateLimitWarehouseWritePerUser === undefined ||
    rateLimitDiagnosticsExportPerUser === undefined ||
    rateLimitErrorDocumentsExportPerUser === undefined ||
    rateLimitRoomsLogPerUser === undefined ||
    rateLimitRoomsLogExportPerUser === undefined ||
    rateLimitDocumentsExportPerUser === undefined ||
    rateLimitLotReportsPerUser === undefined ||
    rateLimitDocumentsPreviewPerUser === undefined ||
    rateLimitTobaccosImportPerUser === undefined ||
    rateLimitCervedLookupPerUser === undefined ||
    rateLimitCervedLookupPerUserDaily === undefined ||
    cervedApiKey === undefined ||
    credentialsKey === undefined ||
    cervedBaseUrl === undefined ||
    dojoBaseUrl === undefined ||
    dojoResellerId === undefined ||
    dojoSoftwareHouseId === undefined ||
    dojoApiVersion === undefined ||
    satispayAuthBaseUrl === undefined ||
    satispayPublicKey === undefined ||
    tshAuthBaseUrl === undefined ||
    tshApiBaseUrl === undefined ||
    tshTestAuthBaseUrl === undefined ||
    tshTestApiBaseUrl === undefined ||
    googleMapsApiKey === undefined ||
    geocodingBaseUrl === undefined ||
    geocodingDailyLimit === undefined ||
    storeActivationCodeTtlMinutes === undefined ||
    groupFilesHost === undefined ||
    media === undefined ||
    activityLogRetentionDays === undefined ||
    activityLogErrorRetentionDays === undefined ||
    statsService === undefined ||
    statsRequestTimeoutMs === undefined ||
    rateLimitStatsPerUser === undefined ||
    rateLimitStatsExportPerUser === undefined ||
    statsUmTtlMinutes === undefined ||
    tableQr === undefined
  ) {
    throw new ConfigError(issues);
  }

  return Object.freeze({
    ...database,
    port,
    host,
    trustProxy,
    corsAllowedOrigins: Object.freeze(corsAllowedOrigins),
    mcpAllowedOrigins: Object.freeze(mcpAllowedOrigins),
    mcpOAuth,
    accessTokenTtlSeconds,
    refreshIdleTtlSeconds,
    sessionMaxTtlSeconds,
    refreshReuseGraceSeconds,
    shutdownDrainMs,
    requestTimeoutMs,
    legacyPasswordPepper,
    flitePasswordPepper,
    versionHmacKey,
    apiPublicBaseUrl,
    legacyPasswordCoexistence,
    rateLimitLoginPerUsername,
    rateLimitLoginPerIp,
    rateLimitRefreshPerIp,
    rateLimitUsernameCheckPerUser,
    rateLimitUserCredentialsPerUser,
    rateLimitClientErrorsPerUser,
    rateLimitApiPerUser,
    rateLimitApiPerUserHour,
    rateLimitApiPerUserDay,
    rateLimitApiSustainedMode,
    requestOriginSignal,
    securityPolicyForceReport,
    rateLimitUnauthenticatedPerIp,
    rateLimitMediaUploadPerUser,
    rateLimitMediaUploadPerUserDaily,
    rateLimitMediaUploadPerGroupDaily,
    rateLimitApiPerStore,
    rateLimitStoreActivationPerIp,
    rateLimitStoreKeyAdminPerUser,
    rateLimitStoreCatalogWritePerStore,
    rateLimitStoreSalesWritePerStore,
    rateLimitStoreTableStatesWritePerStore,
    rateLimitStoreWarehouseWritePerStore,
    rateLimitStoreIntegrationOrdersWritePerStore,
    rateLimitStoreTableReservationsWritePerStore,
    rateLimitStoreTablePaymentsWritePerStore,
    rateLimitStoreStreamPerStore,
    storeStreamMaxPerInstance,
    storeMetricsIntervalMs,
    rateLimitStoreInvoicesPerStore,
    storeInvoiceAlertPerDay,
    storeCreditAlertPerOperation,
    storeCreditAlertPerDay,
    rateLimitPublicCatalogWritePerKey,
    rateLimitPublicOrdersWritePerKey,
    rateLimitPublicOrdersPerPlace,
    rateLimitPublicOrdersPerKeyPlace,
    rateLimitPublicReservationsWritePerKey,
    rateLimitApiKeyAdminPerUser,
    rateLimitIntegrationKeyReadPerUser,
    rateLimitCountriesAdminPerUser,
    rateLimitTrashAdminPerUser,
    rateLimitBulkWritePerUser,
    rateLimitComputedSortPerUser,
    rateLimitHomePerUser,
    rateLimitActivationsAdminPerUser,
    rateLimitActivationsExportPerUser,
    publicApiDefaultRateLimitPerMinute,
    publicApiDefaultDailyQuota,
    publicApiDefaultGroupRateLimitPerMinute,
    publicApiDefaultGroupDailyQuota,
    rateLimitUnauthenticatedPublicPerIp,
    partnerApiDefaultRateLimitPerMinute,
    partnerApiDefaultDailyQuota,
    rateLimitPartnerGroupPerMinute,
    rateLimitUnauthenticatedPartnerPerIp,
    rateLimitPartnerTokenPerIp,
    rateLimitPartnerTokenPerIntegrator,
    rateLimitPartnerCodeMissPerIntegrator,
    rateLimitPartnerCodeMissPerKid,
    rateLimitTablePaymentsWritePerIntegrator,
    rateLimitTablePaymentsPerIntegratorPlace,
    rateLimitTablePaymentsPerPlace,
    rateLimitTablePaymentsReadPerIntegrator,
    tablePaymentsMaxAmountCents,
    rateLimitIntegratorAdminPerUser,
    publicApiUsageFlushSeconds,
    warehouseResetBatchSize,
    warehouseResetStockBatchSize,
    warehouseResetPauseMs,
    warehouseInventoryMaxAttempts,
    groupJobsPollSeconds,
    groupJobsLeaseSeconds,
    groupJobsQuarantineAfter,
    groupJobsQuarantineSeconds,
    rateLimitWarehouseWritePerUser,
    rateLimitDiagnosticsExportPerUser,
    rateLimitErrorDocumentsExportPerUser,
    rateLimitRoomsLogPerUser,
    rateLimitRoomsLogExportPerUser,
    rateLimitDocumentsExportPerUser,
    rateLimitLotReportsPerUser,
    rateLimitDocumentsPreviewPerUser,
    rateLimitTobaccosImportPerUser,
    rateLimitCervedLookupPerUser,
    rateLimitCervedLookupPerUserDaily,
    cervedApiKey,
    credentialsPublicKey: credentialsKey.key,
    credentialsPublicKeyId: credentialsKey.keyId,
    cervedBaseUrl,
    dojoBaseUrl,
    dojoResellerId,
    dojoSoftwareHouseId,
    dojoApiVersion,
    satispayAuthBaseUrl,
    satispayPublicKey,
    tshAuthBaseUrl,
    tshApiBaseUrl,
    tshTestAuthBaseUrl,
    tshTestApiBaseUrl,
    googleMapsApiKey,
    geocodingBaseUrl,
    geocodingDailyLimit,
    storeActivationCodeTtlMinutes,
    groupFilesHost,
    media,
    activityLogRetentionDays,
    activityLogErrorRetentionDays,
    statsServiceUrl: statsService.url,
    statsTokenPrivateKey: statsService.privateKey,
    statsTokenKeyId: statsService.keyId,
    statsRequestTimeoutMs,
    rateLimitStatsPerUser,
    rateLimitStatsExportPerUser,
    statsUmTtlMinutes,
    tableQr,
  });
}
