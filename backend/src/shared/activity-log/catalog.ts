import { ROLES } from '../security/rbac/permissions.ts';
import type { Role } from '../security/rbac/permissions.ts';

/** Categories of the activity log: business writes, security events and server errors. */
export const ACTIVITY_CATEGORIES = Object.freeze(['data', 'security', 'error'] as const);

/** A category of the activity log. */
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

/** Outcomes of an activity. */
export const ACTIVITY_OUTCOMES = Object.freeze(['success', 'failure', 'denied'] as const);

/** The outcome of an activity: it happened, it failed, it was refused. */
export type ActivityOutcome = (typeof ACTIVITY_OUTCOMES)[number];

/** Kinds of actor: a backoffice user, an anonymous caller, the system itself and the server of a point of sale (identified by the id of its store key) and an integration with a public API key (identified by the id of the key). */
export const ACTOR_KINDS = Object.freeze(['user', 'anonymous', 'system', 'store', 'apiKey', 'integrator'] as const);

/** The kind of the party that performed an activity. */
export type ActorKind = (typeof ACTOR_KINDS)[number];

/** Security actions (`doc/Security-Model.md` section 10). */
export const SECURITY_ACTIONS = Object.freeze([
  'auth.loginSucceeded',
  'auth.loginFailed',
  'auth.refreshFailed',
  'auth.refreshed',
  'auth.refreshReuseDetected',
  'auth.refreshRaceTolerated',
  'auth.dpopRejected',
  'auth.passwordCheckFailed',
  'session.revoked',
  'user.roleChanged',
  'user.scopeChanged',
  'user.statusChanged',
  'user.permissionsChanged',
  'group.crossAccess',
  'group.suspended',
  'group.reactivated',
  'group.trashed',
  'group.restored',
  'group.integrationKeyRead',
  'rateLimit.exceeded',
  'rateLimit.sustainedExceeded',
  'request.nonBrowser',
  'settings.securityPolicyUpdated',
  'store.activationCodeCreated',
  'store.activationCodeCancelled',
  'store.activated',
  'store.activationFailed',
  'store.keyRevoked',
  'store.activationCodeForActivePlace',
  'store.activeKeyReplaced',
  'store.activeKeyRevoked',
  'store.revokedKeyPresented',
  'store.streamContended',
  'store.configurationRead',
  'store.operatorRejected',
  'store.creditAlert',
  'store.invoiceAlert',
  'store.advancedCardRelinked',
  'store.contactsRead',
  'apiKey.created',
  'apiKey.updated',
  'apiKey.revoked',
  'integrator.created',
  'integrator.updated',
  'integrator.suspended',
  'integrator.reactivated',
  'integrator.revoked',
  'integrator.keyAdded',
  'integrator.keyRevoked',
  'integrator.assertionRejected',
  'dpopProof.replayed',
  'integratorGrant.created',
  'integratorGrant.updated',
  'integratorGrant.revoked',
  'integratorGrant.acknowledged',
  'tableQrKey.created',
  'tableQrKey.rotated',
  'tableQr.tableRegenerated',
  'store.tableQrKey.fetched',
  'integrations.satispayActivated',
  'stats.umEnabled',
  'stats.umDenied',
  'stats.umDisabled',
  'stats.umLocked',
  'mcp.tokenCreated',
  'mcp.tokenRevoked',
  'mcp.tokensRevoked',
  'mcp.tokenRejected',
  'mcp.oauthClientRegistered',
  'mcp.oauthGrantCreated',
  'mcp.oauthGrantRevoked',
  'mcp.oauthConsentDenied',
  'mcp.oauthCodeReuse',
  'mcp.oauthRefreshReuse',
  'mcp.oauthGrantRejected',
  'warehouse.storageResetStarted',
  'warehouse.storageResetFinished',
  'warehouse.inventoryConfirmationFailed',
] as const);

/**
 * The closed set of actions the backoffice shows as an alert (the badge of the activity log menu entry, counted by
 * `GET /v1/activity-log/alerts/count`). Defined here, in the server, so the client never decides what is an alert; add an
 * action to the array to raise one more kind of alert. Every action must be a security action.
 */
export const ACTIVITY_ALERT_ACTIONS: readonly (typeof SECURITY_ACTIONS)[number][] = Object.freeze(['rateLimit.sustainedExceeded', 'request.nonBrowser', 'settings.securityPolicyUpdated', 'store.activationCodeForActivePlace', 'store.activeKeyReplaced', 'store.activeKeyRevoked', 'store.creditAlert', 'store.invoiceAlert', 'store.advancedCardRelinked', 'stats.umLocked', 'mcp.oauthCodeReuse', 'mcp.oauthRefreshReuse', 'warehouse.storageResetStarted', 'warehouse.storageResetFinished', 'warehouse.inventoryConfirmationFailed'] as const);

/** Resources whose writes are logged. */
export const DATA_RESOURCES = Object.freeze(['user', 'group', 'dealer', 'company', 'place'] as const);

/** Verbs of a data action. */
export const DATA_VERBS = Object.freeze(['created', 'updated', 'trashed', 'restored', 'deleted'] as const);

/** The catalogs kept in the document of a group, as the part of the action name between `group.` and the verb (`group.priceList.created`). */
export const GROUP_CATALOG_NAMES = Object.freeze([
  'priceList',
  'tax',
  'currency',
  'measureUnit',
  'warehouseRule',
  'fidelityCardRule',
  'cardType',
  'pointsCollection',
  'prizeCatalogue',
  'productFavorite',
  'promotion',
] as const);

/** A catalog kept in the document of a group. */
export type GroupCatalogName = (typeof GROUP_CATALOG_NAMES)[number];

/** Verbs of the actions on the elements of a group catalog (an element is never trashed). */
export const GROUP_CATALOG_VERBS = Object.freeze(['created', 'updated', 'deleted'] as const);

/** An action on an element of a group catalog: `group.<catalog>.<verb>`, for example `group.priceList.created`. */
export type GroupCatalogAction = `group.${GroupCatalogName}.${(typeof GROUP_CATALOG_VERBS)[number]}`;

/** The data actions that are not a verb of every resource: a place is also duplicated (`place.duplicated`, with the id of the source place in its metadata), and the e-mail templates of a group are created, updated and deleted (never trashed; their content is never logged), and the tobacco price list is imported (`tobaccos.imported`, with the counts of documents only, or with the reason `file` or `rows` when the file was refused), and the countries of the platform and their areas (provinces) are created, updated and deleted by the PSA (`country.*` and `countryArea.*`, with the codes in the metadata), and a company is looked up by its VAT number on Cerved (`vatLookup.performed`, with the outcome `found`, `notFound` or `unavailable` and the VAT number as the id of the resource: business data of a company, never a key), and the bulk operations of the trash page (`trash.bulkRestored`, `trash.bulkDeleted` and `trash.emptied`, one entry per call with the kind and the counts, never the ids: the entries of the single items already carry them), and the departments, the brands, the groups of attributes and the categories of the product catalog of a group (`productDepartment.*`, `productBrand.*`, `productAttributeGroup.*` and `productCategory.*`, created, updated and deleted for good, with the fields of the entry and never anything else), and the export of the personal lists of the CRM of a group (`crm.customersExported`, the directory of the customers, and `crm.birthdaysExported`, the birthdays: the format, the number of data rows, whether the file was completed and the names of the filters used, never a search term, a name, an id or any value of the file), and the tags and the saved segments of the CRM of a group (`crmTag.*` and `crmSegment.*`: created, updated and deleted, with the kind, the mode and the names of the changed fields only, never a condition, a value or a customer; `crm.tagLibraryAdded` and `crm.segmentLibraryAdded` with the codes of the suggested entries added; `crm.customerTagged` and `crm.customersTagged`, the manual tagging of one customer or of many, with the ids of the tags and the counts, never a customer), and the realignment of a tax rate that did not complete outside a transaction (`group.tax.realignmentIncomplete`, outcome `failure`, with the id of the rate, the blocks left or `null` and whether it was skipped, never a value), and the products of a group (`product.*`: created, updated, trashed, restored, deleted for good and duplicated, with the id of the source product in the metadata of a duplicate, and the changed fields only, every list cut and counted), and the contacts of a group (`contact.*`: created, updated, trashed, restored and deleted for good, with the names of the changed fields only and never a value, since they are personal data; and `contact.pointsAdjusted`, with the code of the card, the delta, the balance after and the reason in the metadata) and their groups (`contactGroup.*`: created, updated and deleted for good, with the fields of the group), and the advanced loyalty cards of a group (`fidelityCard.*`: created with the number of contacts it was linked to, updated, adjusted with the credit and points before and after and the reason, and deleted; never a contact), and the workbook of the catalog of a group (`catalog.exported`, with how references were written and the counts of the rows of each sheet, and `catalog.imported`, with the counts of the documents written, or the number of problems and the reason `file` or `rows` when the workbook was refused, and `dryRun`; never the content of the file, a name or a price: the entries of the single products are not written), and the workbooks of the contacts and of the loyalty cards of a group (`contacts.exported` and `fidelityCards.exported` with how references were written and the number of rows; `contacts.imported` and `fidelityCards.imported` with the counts of the documents written or the number of problems and the reason, and `dryRun`; never the content of the file, a name or any personal datum: the entries of the single contacts and cards are the ones of the services), and the images of the media library of a group (`media.updated`, `media.trashed`, `media.restored` and `media.deleted` for good, with the names of the changed fields only and never a value, the file or a name of an object), and the purge of a trashed group by the command line tool (`group.purged`, written with the system actor: the counts of what was deleted, never a value), and the fLite accounts (`fliteAccount.created` and `fliteAccount.updated`, by the PSA and the dealers: the account as the resource, and for an update the names of the changed fields and whether the password changed in the metadata; never a name, an e-mail, a VAT number or a password), and the billing of the activations, all of the PSA (`priceList.updated`, `dealer.priceOverridesUpdated` with the dealer as the resource, and the Aruba accounts of the e-invoicing (`dealer.eInvoicingAccountSaved` and `platform.eInvoicingAccountSaved` with the names of the changed fields and whether the password changed, never a value; `dealer.eInvoicingAccountRemoved` and `platform.eInvoicingAccountRemoved`), `activations.renewalBaseFrozen` and `activations.renewalBaseUnfrozen` with the year, `activations.monthClosed` and `activations.monthReopened` with the invoice month, the counts of dealers and lines in the metadata). */
export const DATA_EXTRA_ACTIONS = Object.freeze(['place.duplicated', 'calendarEvent.created', 'calendarEvent.updated', 'calendarEvent.deleted', 'emailTemplate.created', 'emailTemplate.updated', 'emailTemplate.deleted', 'tobaccos.imported', 'vatLookup.performed', 'country.created', 'country.updated', 'country.deleted', 'countryArea.created', 'countryArea.updated', 'countryArea.deleted', 'trash.bulkRestored', 'trash.bulkDeleted', 'trash.emptied', 'priceList.updated', 'dealer.priceOverridesUpdated', 'dealer.eInvoicingAccountSaved', 'dealer.eInvoicingAccountRemoved', 'platform.eInvoicingAccountSaved', 'platform.eInvoicingAccountRemoved', 'activations.renewalBaseFrozen', 'activations.renewalBaseUnfrozen', 'activations.monthClosed', 'activations.monthReopened', 'fliteAccount.created', 'fliteAccount.updated', 'group.purged', 'media.updated', 'media.trashed', 'media.restored', 'media.deleted', 'productDepartment.created', 'productDepartment.updated', 'productDepartment.deleted', 'productBrand.created', 'productBrand.updated', 'productBrand.deleted', 'productAttributeGroup.created', 'productAttributeGroup.updated', 'productAttributeGroup.deleted', 'productCategory.created', 'productCategory.updated', 'productCategory.deleted', 'product.created', 'product.updated', 'product.trashed', 'product.restored', 'product.deleted', 'product.duplicated', 'product.lotCreated', 'product.lotUpdated', 'product.lotDeleted', 'contact.created', 'contact.updated', 'contact.trashed', 'contact.restored', 'contact.deleted', 'contact.pointsAdjusted', 'contactGroup.created', 'contactGroup.updated', 'contactGroup.deleted', 'fidelityCard.created', 'fidelityCard.updated', 'fidelityCard.adjusted', 'fidelityCard.deleted', 'sale.created', 'sale.amended', 'sale.refunded', 'sale.canceled', 'sale.deleted', 'sale.invoicingReset', 'document.created', 'document.updated', 'document.deleted', 'document.invoicingReset', 'document.resent', 'document.manual', 'document.logistaExported', 'document.stockLoaded', 'warehouseMovement.created', 'warehouseMovement.canceled', 'warehouseInventory.created', 'warehouseInventory.canceled', 'warehouseInventory.confirmationStarted', 'warehouseInventory.confirmed', 'group.tax.realignmentIncomplete', 'catalog.exported', 'catalog.imported', 'contacts.exported', 'contacts.imported', 'fidelityCards.exported', 'fidelityCards.imported', 'tobaccos.synced', 'integrations.dojoTerminalsListed', 'integrations.tshCategoriesSynced', 'integrations.geocoded', 'crm.customersExported', 'crm.birthdaysExported', 'crmTag.created', 'crmTag.updated', 'crmTag.deleted', 'crmSegment.created', 'crmSegment.updated', 'crmSegment.deleted', 'crm.tagLibraryAdded', 'crm.segmentLibraryAdded', 'crm.customerTagged', 'crm.customersTagged', 'tableStates.cleared', 'posClosure.created', 'posShift.created', 'posShift.updated', 'posWorkshift.created', 'posWorkshift.updated'] as const);

/** A data action: `<resource>.<verb>`, for example `user.created`, an action of one resource only (`place.duplicated`), or an action on a catalog of a group. */
export type DataAction = `${(typeof DATA_RESOURCES)[number]}.${(typeof DATA_VERBS)[number]}` | (typeof DATA_EXTRA_ACTIONS)[number] | GroupCatalogAction;

/** Error actions: a server error that became a `500`, and a JavaScript error reported by the backoffice in the browser. */
export const ERROR_ACTIONS = Object.freeze(['request.failed', 'client.error'] as const);

/** Every action the log accepts. */
export type ActivityAction = (typeof SECURITY_ACTIONS)[number] | DataAction | (typeof ERROR_ACTIONS)[number];

const DATA_ACTIONS: readonly DataAction[] = [
  ...DATA_RESOURCES.flatMap((resource) => DATA_VERBS.map((verb) => `${resource}.${verb}` as DataAction)),
  ...DATA_EXTRA_ACTIONS,
  ...GROUP_CATALOG_NAMES.flatMap((name) => GROUP_CATALOG_VERBS.map((verb) => `group.${name}.${verb}` as DataAction)),
];

const SECURITY_METADATA: Readonly<Record<(typeof SECURITY_ACTIONS)[number], readonly string[]>> = {
  'auth.loginSucceeded': [],
  'auth.loginFailed': ['reason'],
  // A refresh refused although the refresh token was good (today only `browserRequired`: the policy blocks the requests that do not look like a browser's). The token is not consumed.
  'auth.refreshFailed': ['reason'],
  'auth.refreshed': [],
  'auth.refreshReuseDetected': [],
  'auth.refreshRaceTolerated': [],
  // A request refused because the DPoP proof of possession (D-33) was missing or invalid, or valid but signed by a key other than the one the session is bound to: why (`malformed`, `signature`, `claims`, `clockSkew`, `keyMismatch`) and where (`source`: `login`, `refresh` or `api`). Never the proof, a token or a key. Resource: the session.
  'auth.dpopRejected': ['reason', 'source'],
  'auth.passwordCheckFailed': [],
  'session.revoked': ['reason'],
  'user.roleChanged': ['from', 'to'],
  'user.scopeChanged': [],
  'user.statusChanged': ['from', 'to'],
  'user.permissionsChanged': [],
  'group.crossAccess': [],
  'group.suspended': [],
  'group.reactivated': [],
  'group.trashed': [],
  'group.restored': [],
  // A PSA or a dealer read, in clear, the key of an integration of a group: which one (`provider`). The key is never in the log, and every read is written before the key is returned. Resource: the group.
  'group.integrationKeyRead': ['provider'],
  'rateLimit.exceeded': ['bucket'],
  // A user went over the hourly or daily limit on `/v1` (once per user and window): the bucket, the window (`hour` or `day`), the limit and the mode that applied to this user (`report`: the request passed; `enforce`: it was refused).
  'rateLimit.sustainedExceeded': ['bucket', 'window', 'limit', 'mode'],
  // A request of a user that does not look like a browser's (a signal, falsifiable, never a block): why (`noOrigin`, `foreignOrigin`, `inconsistentFetchMetadata`), where it was seen (`source`: `login`, `refresh` or `api`), what was done (`outcome`: `reported` or `blocked`) and the `User-Agent`, printable and cut at 120 characters.
  // The security policy of the platform was changed by the PSA: the entry carries the field changes (before and after) and no metadata.
  'settings.securityPolicyUpdated': [],
  'request.nonBrowser': ['reason', 'source', 'outcome', 'userAgent'],
  'store.activationCodeCreated': [],
  'store.activationCodeCancelled': [],
  'store.activated': ['replacedKeyId'],
  'store.activationFailed': ['reason'],
  'store.keyRevoked': ['reason', 'keyHint'],
  // Alerts of the store key. An activation code was made for a place that already has an active key (the administrator confirmed the replacement): the four character hint of that key, never the code. Resource: the place.
  'store.activationCodeForActivePlace': ['keyHint'],
  // An activation replaced the active key of a place: the hint and the id of the key that was replaced, never a key. Actor: the new key, as for `store.activated`. Resource: the place.
  'store.activeKeyReplaced': ['keyHint', 'replacedKeyId'],
  // An administrator revoked the active key of a place by hand (the revocation because the place was trashed or deleted is not an alert): the hint and the id of the key, never a key. Actor: who revoked. Resource: the place.
  'store.activeKeyRevoked': ['keyHint', 'keyId'],
  'store.revokedKeyPresented': [],
  // The events stream of a store key was replaced by a newer connection of the same key more than 20 times in an hour (two machines with the same key, a cloned disk): written once an hour for a key, no metadata. Actor: the key. Resource: the key.
  'store.streamContended': [],
  // The server of a store read the configuration that carries credentials: which one (`group`, `place` or `users`) and the ids of its company and place, never a value.
  'store.configurationRead': ['resource', 'companyId', 'placeId'],
  // The server of a store sent a write of the catalog without a usable operator (`reason`: `missing`, `malformed`, `notFound`, `disabled` or `noPermission`) and the id it declared, when it was well formed; the response never says which.
  'store.operatorRejected': ['reason', 'operatorId'],
  // Alert: a store key added credit to a loyalty card above a threshold (`reason`: `operation`, one credit above the limit of one operation, or `daily`, the credits of the key in the day over the daily limit; `amount` of the credit or of the day, `threshold`, in the currency of the card) with the id of the card and of the operator the store declared. Nothing is refused: it is a signal.
  'store.creditAlert': ['reason', 'amount', 'threshold', 'cardId', 'operatorId'],
  // Alert: the invoices a store key created in the UTC day went over the daily threshold (`threshold`), written once for the day; never a number, a customer or a datum of an invoice.
  'store.invoiceAlert': ['threshold'],
  // Alert: a store linked to a contact the code of an advanced card that other contacts already had (the ids of the contact and of the card, how many other contacts, the operator), never the code.
  'store.advancedCardRelinked': ['contactId', 'cardId', 'otherContacts', 'operatorId'],
  // Trace, not an alert: how many contacts a store key read in the hours before (`count`, up to 24 hours not told yet) at its first read of the hour that starts at `hour`, written at most once an hour for a key; never a contact or a datum of one.
  'store.contactsRead': ['count', 'hour'],
  // A public API key is recorded by its name and the characters of its prefix after `fc_pk_` (`keyHint`: the log redacts any text that starts like a key), never the key; an update lists the names of the fields it changed.
  'apiKey.created': ['name', 'keyHint'],
  'apiKey.updated': ['name', 'keyHint', 'fields'],
  'apiKey.revoked': ['name', 'keyHint'],
  // The platform integrators (third parties of `/partner/v1`), managed by the PSA; no group, so only the PSA reads them. An integrator is recorded by its name and its id, never a key or an assertion (`kid` is the public id of a key, `keyExpiresAt` its end, ISO 8601); an update lists the names of the fields it changed.
  'integrator.created': ['name', 'termsVersion'],
  'integrator.updated': ['name', 'fields'],
  'integrator.suspended': ['name'],
  'integrator.reactivated': ['name'],
  'integrator.revoked': ['name'],
  'integrator.keyAdded': ['name', 'kid', 'keyExpiresAt'],
  'integrator.keyRevoked': ['name', 'kid'],
  // A client assertion in a valid format named an existing integrator and one of its keys but failed the signature or the claims (`reason`: `signature` or `claims`): once per integrator per hour, never the assertion itself. Resource: the integrator.
  'integrator.assertionRejected': ['kid', 'reason'],
  // A write on `/partner/v1` carried a DPoP proof of an authenticated integrator that was already used: once per integrator per hour, the ids only (never the `jti` or the proof). Resource: the integrator.
  'dpopProof.replayed': [],
  // What a group granted to an integrator: written with the group, so its administrators and the PSA read them. `permissions` is the list joined by commas, `placeCount` how many places (0 for all of them), `onBehalf` whether the PSA or a dealer acted for the group, `fields` the names changed by an update.
  'integratorGrant.created': ['integratorId', 'integratorName', 'permissions', 'placeCount', 'onBehalf'],
  'integratorGrant.updated': ['integratorId', 'integratorName', 'permissions', 'placeCount', 'onBehalf', 'fields'],
  'integratorGrant.revoked': ['integratorId', 'integratorName', 'onBehalf'],
  // The group administrator saw a grant made, changed or revoked on his behalf (written only when it was waiting to be seen).
  'integratorGrant.acknowledged': ['integratorId', 'integratorName'],
  // The QR codes of the tables of a place (step PG2). The key is recorded by its public identifier `kid` and the place, never the secret, a code or a tag; `previousKid` is the key a rotation revoked and `storeNotified` whether the event for the till was recorded; a regeneration says which table (`tableId`) and its new generation (`gen`). Resource: the place. A fetch by the store is a security event of the store key (`mode` is `static` or `dynamic`).
  'tableQrKey.created': ['kid', 'placeId'],
  'tableQrKey.rotated': ['kid', 'previousKid', 'placeId', 'storeNotified'],
  'tableQr.tableRegenerated': ['kid', 'placeId', 'tableId', 'gen', 'storeNotified'],
  'store.tableQrKey.fetched': ['kid', 'placeId', 'mode', 'created'],
  // The activation of Satispay for a place (the activation code is single use, so the entry is a security event): the closed outcome (`ok`, `rejected`, `providerError`, `timeout`, `notConfigured`, `disabled`, or `saveFailed` when the provider accepted the code and the key could not be stored: the code is consumed and a new one is needed), the HTTP status of the provider and the duration. Never the code, the key id, a header, a URL or what the provider answered. Resource: the place.
  'integrations.satispayActivated': ['outcome', 'providerStatus', 'durationMs'],
  // The UM modality of the statistics (the sales of type `sType` included) was turned on for a session with the PIN of the user (`expiresAt`, ISO 8601), refused for a wrong or missing PIN (nothing of the PIN, not even its length), or turned off by the user. Resource: the user.
  'stats.umEnabled': ['expiresAt'],
  'stats.umDenied': [],
  'stats.umDisabled': [],
  // An alert: the user made the last wrong PIN of the day allowed to the UM modality, which is now locked for him until `lockedUntil` (ISO 8601, the end of the UTC day). Someone may be guessing the PIN, which is also the PIN of the point of sale. Resource: the user.
  'stats.umLocked': ['lockedUntil'],
  // A personal token of the MCP server of the statistics was created by its owner (`name`, `expiresInDays`, `keyHint`: the 4 characters after `fc_mcp_`, never the token, and `customerTrends`: whether he gave it the scope of the customer trends), revoked by its owner (`name`, `keyHint`), or revoked in bulk by something that ended
  // the sessions of the user as well (`reason`, the same codes as `session.revoked`, and `count`; actor: the user or the system). `mcp.tokenRejected` is written only for a token that EXISTS (an unknown one leaves no trace) and is refused (`reason`: `revoked`, `expired`, `policyDisabled`,
  // `userDenied`, `roleNotAllowed`, `scopeMissing`), at most 10 an hour for a token. Resource: the token (the user for the bulk revocation).
  'mcp.tokenCreated': ['name', 'expiresInDays', 'keyHint', 'customerTrends'],
  'mcp.tokenRevoked': ['name', 'keyHint'],
  'mcp.tokensRevoked': ['reason', 'count'],
  'mcp.tokenRejected': ['reason', 'keyHint'],
  // Alerts: the reset of a storage of the warehouse (step MG6) was asked for (`placeId`, `storageId`, and the id of the job as the resource) and ended (`outcome`: `completed` or `failed`, how many `movements` it deleted, how many `products` it rewrote and, for a failure, the generic `errorCode`); never a name, a quantity or a message. It deletes the history of a storage, so both entries are alerts.
  'warehouse.storageResetStarted': ['placeId', 'storageId'],
  'warehouse.storageResetFinished': ['placeId', 'storageId', 'outcome', 'movements', 'products', 'errorCode'],
  'warehouse.inventoryConfirmationFailed': ['placeId', 'storageId', 'attempts', 'errorCode'],
  // The OAuth server of the MCP surface. `mcp.oauthClientRegistered`: Claude registered a client (anonymous; `clientName` is the name the client declared, cleaned, never verified, and `redirectHost` the host of its first redirect URI; resource: the client id).
  // `mcp.oauthGrantCreated`: a group administrator approved the connection of an app (`clientName`, `redirectHost`, `expiresInDays` and `customerTrends`, whether he gave it the scope of the customer trends; resource: the grant). `mcp.oauthConsentDenied`: he refused it (`clientName`, `redirectHost`; resource: the client).
  // `mcp.oauthGrantRevoked`: the grant ended before its time (`reason`: `revokedByOwner`, `revokedByClient`, or one of the reasons of the revocation of the sessions of the user). `mcp.oauthGrantRejected`: an access token of an existing grant was refused on `/mcp`
  // (`reason`, at most 10 an hour per grant). Alerts: `mcp.oauthCodeReuse` (an authorization code was presented twice: the grant and its tokens were revoked) and `mcp.oauthRefreshReuse` (a refresh token already rotated was replayed outside the grace period: the grant was revoked); resource: the grant.
  'mcp.oauthClientRegistered': ['clientName', 'redirectHost'],
  'mcp.oauthGrantCreated': ['clientName', 'redirectHost', 'expiresInDays', 'customerTrends'],
  'mcp.oauthGrantRevoked': ['reason', 'clientName'],
  'mcp.oauthConsentDenied': ['clientName', 'redirectHost'],
  'mcp.oauthCodeReuse': ['clientName'],
  'mcp.oauthRefreshReuse': ['clientName'],
  'mcp.oauthGrantRejected': ['reason', 'clientName'],
};

const DATA_METADATA: readonly string[] = ['changesTotal', 'changesTruncated'];

/** What the entries of the export of a personal list of the CRM carry: the format, the number of data rows (the header excluded), whether the whole file was delivered (`false` when the client left or the stream was cut) and the names of the filters of the request, comma separated, never a value. */
const CRM_EXPORT_METADATA: readonly string[] = ['format', 'rows', 'complete', 'filters'];

/** What the entries of the tags and segments of the CRM carry: the kind and the mode of a tag, the names of the changed fields, the codes of the library entries added, the ids of the tags of a manual tagging and the counts (never a condition, a value or a customer). */
const CRM_DEFINITION_METADATA: readonly string[] = ['kind', 'mode', 'fields'];
const CRM_LIBRARY_METADATA: readonly string[] = ['codes', 'added', 'skipped'];
const CRM_TAGGING_METADATA: readonly string[] = ['tagIds', 'added', 'removed', 'customers', 'applied', 'notFound', 'skipped', 'complete'];

/** The metadata of the events of the documents written by hand (`document.*`): the type, the number as printed and, for an update, the names of the fields that changed; never a value of a field. A created invoice also says what it gathers (`sourceType`: `fromDocumentId`, `deliveryIds` or `saleIds`, `sourceCount` and, when it is one, `sourceId`: step DOC4b). */
const DOCUMENT_METADATA: readonly string[] = ['documentType', 'number'];

/** What the entries of the manual movements of the warehouse (`warehouseMovement.*`, step MG1) carry: the type (`L` or `D`), the id of the point of sale, how many lines and, for a cancellation, the id of the movement that reverses it; for an operation (a correction, a transfer or a production: step MG3), its kind (`operationKind`), its id and how many movements it wrote; never a quantity or a price. */
const WAREHOUSE_MOVEMENT_METADATA: readonly string[] = ['movementType', 'placeId', 'lines', 'reversalId', 'operationKind', 'operationId', 'movements'];

/** What an entry of a bulk operation of the trash carries: the kind (`companies`, `places`, `users`, `groups`), how many items were asked for and how many ended each way. */
const TRASH_METADATA: readonly string[] = ['kind', 'requested', 'restored', 'deleted', 'skipped'];

/** What the entries of the billing of the activations carry: the period (`2026` or `2026-06`) and how many dealer documents and place lines the operation touched. */
const BILLING_METADATA: readonly string[] = ['period', 'dealers', 'lines'];

/** What the entry of a purged group carries: how many documents of each kind the tool deleted in that run (counts only), and `resumed` when the group database was already gone (a repeated run: the counts are those of the last run alone). */
const PURGE_METADATA: readonly string[] = ['collections', 'documents', 'users', 'companies', 'places', 'apiKeys', 'apiUsage', 'storeKeys', 'activationCodes', 'reserveWithGoogle', 'idempotencyKeys', 'resumed'];

/** The data actions the server of a point of sale may perform on the product catalog (products, categories and brands) , on the contacts and loyalty cards, the sales, the credit notes (step DOC5), and the closures and cash shifts (step DOC10a, not the work shifts, which have no operator): their entries also say which operator stood at the till (`operatorId`, declared by the store and verified, never the actor). */
const STORE_WRITE_ACTIONS: ReadonlySet<string> = new Set(['product.created', 'product.updated', 'product.trashed', 'product.restored', 'product.duplicated', 'productCategory.created', 'productCategory.updated', 'productCategory.deleted', 'productBrand.created', 'productBrand.updated', 'productBrand.deleted', 'contact.created', 'contact.updated', 'contact.trashed', 'contact.pointsAdjusted', 'fidelityCard.created', 'fidelityCard.updated', 'fidelityCard.adjusted', 'sale.created', 'sale.amended', 'sale.refunded', 'sale.canceled', 'sale.deleted', 'document.created', 'warehouseMovement.created', 'posClosure.created', 'posShift.created', 'posShift.updated']);

/** The data actions a public API key may perform on the product catalog (`catalog:write`), on the contacts (`contacts:write`) and on the advanced loyalty cards (`fidelityCards:write`): their entries also carry the indicator of the key (`keyHint`, the six characters after `fc_pk_`, never the secret: the log redacts any text that starts like a key). The actor is the key itself. */
const API_KEY_WRITE_ACTIONS: ReadonlySet<string> = new Set(['product.created', 'product.updated', 'product.trashed', 'product.restored', 'productCategory.created', 'productCategory.updated', 'productCategory.deleted', 'contact.created', 'contact.updated', 'contact.trashed', 'contact.restored', 'fidelityCard.created', 'fidelityCard.updated', 'fidelityCard.adjusted']);

/** What the entries of a call to a provider from the settings of a place carry: the closed outcome (`ok`, `rejected`, `providerError`, `timeout`, `notConfigured`, `disabled`), the HTTP status of the provider (`null` when there was none), the duration in milliseconds and how many items came back. Never a credential, a code, a token, a URL, an address, a coordinate or a message of the provider. Resource: the place. */
const PROVIDER_CALL_METADATA: readonly string[] = ['outcome', 'providerStatus', 'durationMs', 'count'];

/** Extra metadata keys of some data actions: a permanent deletion keeps no field changes, only the role of the user it removed (the group is the entry's `groupId`), and a duplicated place the id of the place it was copied from. */
/** What the entries of the inventory sessions (`warehouseInventory.*`, step MG5) carry: the point of sale and the storage, and whether the count is blind; for the confirmation, the choice about the products not counted and how many movements, differences and skipped products it ended with; never a quantity or a name. */
const WAREHOUSE_INVENTORY_METADATA: readonly string[] = ['placeId', 'storageId', 'blind'];

const DATA_EXTRA_METADATA: Readonly<Partial<Record<DataAction, readonly string[]>>> = { 'fliteAccount.updated': ['fields', 'passwordChanged'], 'dealer.eInvoicingAccountSaved': ['fields', 'passwordChanged'], 'platform.eInvoicingAccountSaved': ['fields', 'passwordChanged'], 'user.deleted': ['role'], 'place.duplicated': ['sourceId'], 'product.duplicated': ['sourceId'], 'product.lotCreated': ['lotId'], 'product.lotUpdated': ['lotId'], 'product.lotDeleted': ['lotId'], 'contact.pointsAdjusted': ['cardCode', 'delta', 'balance', 'reason'], 'fidelityCard.created': ['contactsCount'], 'fidelityCard.adjusted': ['reason'], 'sale.created': ['timestampId', 'receiptType', 'total', 'anomalies', 'duplicate', 'nonFiscal'], 'sale.amended': ['timestampId', 'fields', 'anomalies', 'nonFiscal'], 'sale.refunded': ['timestampId', 'refundTimestampId', 'total', 'anomalies', 'nonFiscal'], 'sale.canceled': ['timestampId', 'total', 'anomalies', 'nonFiscal'], 'sale.deleted': ['timestampId', 'total', 'nonFiscal'], 'sale.invoicingReset': ['receiptType', 'total'], 'document.created': [...DOCUMENT_METADATA, 'sourceType', 'sourceCount', 'sourceId'], 'document.updated': [...DOCUMENT_METADATA, 'fields', 'resent', 'previousStatus'], 'document.deleted': DOCUMENT_METADATA, 'document.invoicingReset': DOCUMENT_METADATA, 'document.resent': [...DOCUMENT_METADATA, 'fields', 'previousStatus'], 'document.manual': [...DOCUMENT_METADATA, 'previousStatus'], 'document.logistaExported': [...DOCUMENT_METADATA, 'lines', 'skipped'], 'document.stockLoaded': [...DOCUMENT_METADATA, 'movements', 'lines'], 'warehouseMovement.created': WAREHOUSE_MOVEMENT_METADATA, 'warehouseMovement.canceled': WAREHOUSE_MOVEMENT_METADATA, 'warehouseInventory.created': WAREHOUSE_INVENTORY_METADATA, 'warehouseInventory.canceled': WAREHOUSE_INVENTORY_METADATA, 'warehouseInventory.confirmationStarted': [...WAREHOUSE_INVENTORY_METADATA, 'uncounted', 'resumed'], 'warehouseInventory.confirmed': [...WAREHOUSE_INVENTORY_METADATA, 'uncounted', 'movements', 'differences', 'skipped'], 'group.tax.realignmentIncomplete': ['taxId', 'remainingBlocks', 'skipped'], 'tobaccos.imported': ['inserted', 'previous', 'reason'], 'catalog.exported': ['references', 'products', 'variants', 'categories'], 'catalog.imported': ['dryRun', 'reason', 'inserted', 'updated', 'removed', 'unchanged', 'errors'], 'contacts.exported': ['references', 'contacts'], 'contacts.imported': ['dryRun', 'reason', 'inserted', 'updated', 'removed', 'unchanged', 'errors'], 'fidelityCards.exported': ['references', 'cards'], 'fidelityCards.imported': ['dryRun', 'reason', 'inserted', 'updated', 'removed', 'unchanged', 'errors'], 'tobaccos.synced': ['dryRun', 'reason', 'warehouse', 'noDiscount', 'confirmMassDisable', 'massDisableExceeded', 'active', 'places', 'inserted', 'updated', 'disabled', 'reactivated', 'unchanged', 'skipped', 'categoriesInserted', 'measureUnitsInserted', 'duplicateCodes', 'barcodesSkipped', 'duplicateCategoryNames', 'entries', 'entriesOmitted'], 'vatLookup.performed': ['outcome'], 'country.created': ['countryCode'], 'country.updated': ['countryCode'], 'country.deleted': ['countryCode'], 'countryArea.created': ['countryCode', 'areaCode'], 'countryArea.updated': ['countryCode', 'areaCode'], 'countryArea.deleted': ['countryCode', 'areaCode'], 'trash.bulkRestored': TRASH_METADATA, 'trash.bulkDeleted': TRASH_METADATA, 'trash.emptied': TRASH_METADATA, 'activations.renewalBaseFrozen': BILLING_METADATA, 'activations.renewalBaseUnfrozen': BILLING_METADATA, 'activations.monthClosed': BILLING_METADATA, 'activations.monthReopened': BILLING_METADATA, 'group.purged': PURGE_METADATA, 'integrations.dojoTerminalsListed': PROVIDER_CALL_METADATA, 'integrations.tshCategoriesSynced': [...PROVIDER_CALL_METADATA, 'testMode'], 'integrations.geocoded': PROVIDER_CALL_METADATA, 'crm.customersExported': CRM_EXPORT_METADATA, 'crm.birthdaysExported': CRM_EXPORT_METADATA, 'crmTag.created': CRM_DEFINITION_METADATA, 'crmTag.updated': CRM_DEFINITION_METADATA, 'crmTag.deleted': CRM_DEFINITION_METADATA, 'crmSegment.created': CRM_DEFINITION_METADATA, 'crmSegment.updated': CRM_DEFINITION_METADATA, 'crmSegment.deleted': CRM_DEFINITION_METADATA, 'crm.tagLibraryAdded': CRM_LIBRARY_METADATA, 'crm.segmentLibraryAdded': CRM_LIBRARY_METADATA, 'crm.customerTagged': CRM_TAGGING_METADATA, 'crm.customersTagged': CRM_TAGGING_METADATA, 'tableStates.cleared': ['placeId', 'companyId', 'deleted'] };

/** Definition of one action: its categories and the metadata keys it may carry (anything else is rejected). */
export interface ActionDefinition {
  readonly categories: readonly ActivityCategory[];
  readonly metadataKeys: readonly string[];
  /** `true` when the entry carries the dedicated `error` field (name, message, stack of a browser error). */
  readonly hasErrorDetails?: true;
}

/**
 * The catalog: action to definition. `group.trashed` and `group.restored` are both a security
 * event and a data write, so they accept both categories.
 */
export const ACTION_CATALOG: ReadonlyMap<string, ActionDefinition> = (() => {
  const catalog = new Map<string, ActionDefinition>();
  for (const action of SECURITY_ACTIONS) {
    catalog.set(action, { categories: ['security'], metadataKeys: SECURITY_METADATA[action] });
  }
  for (const action of DATA_ACTIONS) {
    const security = catalog.get(action);
    catalog.set(action, {
      categories: security === undefined ? ['data'] : ['security', 'data'],
      metadataKeys: [...(security?.metadataKeys ?? []), ...DATA_METADATA, ...(DATA_EXTRA_METADATA[action] ?? []), ...(STORE_WRITE_ACTIONS.has(action) ? ['operatorId'] : []), ...(API_KEY_WRITE_ACTIONS.has(action) ? ['keyHint'] : [])],
    });
  }
  catalog.set('request.failed', { categories: ['error'], metadataKeys: ['method', 'route', 'errorName', 'errorCode'] });
  catalog.set('client.error', { categories: ['error'], metadataKeys: ['route', 'appVersion', 'userAgent'], hasErrorDetails: true });
  return catalog;
})();

/** Roles an actor may have. */
export const ACTOR_ROLES: readonly Role[] = ROLES;
