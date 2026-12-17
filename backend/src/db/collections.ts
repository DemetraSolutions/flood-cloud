import { FEATURES } from '../modules/groups/features.ts';
import { CHECKOUT_KEYS } from '../modules/store-table-states/store-table-states.allowlists.ts';
import { COMPANY_BLOCK_PATHS, COMPANY_WHOLE_KEYS } from '../shared/legacy-write/company-paths.ts';
import { PLACE_BLOCK_PATHS, PLACE_TOP_KEYS } from '../shared/legacy-write/place-paths.ts';
import { PROVIDERS } from '../modules/groups/group.types.ts';
import { POS_CLOSURES_OWNED_FIELDS, POS_SHIFT_OWNED_FIELDS, POS_WORKSHIFT_OWNED_FIELDS } from '../modules/pos-records/pos-records.kinds.ts';
import { LEGACY_MODULES, READ_ONLY_MODULE } from '../shared/security/rbac/permission-matrix.ts';
import { POS_OWNED_FIELDS, POS_PRICE_LISTS_PATH } from '../modules/users/pos.catalog.ts';
import { SHIFT_SPECIAL_PATH, SHIFT_TIME_OWNED_FIELDS } from '../modules/users/shift-time.ts';
import { API_KEYS_INDEXES, API_USAGE_INDEXES } from './api-keys-schema.ts';
import { ACTIVITY_EVENTS_INDEXES } from './activity-events-schema.ts';
import { BILLING_CLOSURES_INDEXES } from './billing-closures-schema.ts';
import { DEALERS_INDEXES } from './dealers-schema.ts';
import { SETTINGS_INDEXES } from './settings-schema.ts';
import { TABLE_PAYMENT_PROVIDERS_INDEXES, TABLE_PAYMENT_REFS_INDEXES } from './table-payments-schema.ts';
import { TABLE_QR_KEYS_INDEXES } from './table-qr-schema.ts';
import { INTEGRATOR_ASSERTION_JTIS_INDEXES, INTEGRATOR_GRANTS_INDEXES, INTEGRATOR_PROOF_JTIS_INDEXES, INTEGRATOR_TOKENS_INDEXES, INTEGRATORS_INDEXES } from './integrators-schema.ts';
import { MCP_OAUTH_CLIENTS_INDEXES, MCP_OAUTH_GRANTS_INDEXES, MCP_OAUTH_REQUESTS_INDEXES } from './mcp-oauth-schema.ts';
import { MCP_TOKENS_INDEXES } from './mcp-tokens-schema.ts';
import { SESSIONS_INDEXES } from './sessions-schema.ts';
import { STORE_ACTIVATION_CODES_INDEXES, STORE_KEYS_INDEXES } from './store-keys-schema.ts';
import { COMPANIES_MIRROR_INDEXES, PLACES_MIRROR_INDEXES, SYNC_ISSUES_INDEXES } from './mirror-schema.ts';

/**
 * Who owns a collection and may therefore shape its documents and indexes.
 *
 * `mirror` marks the collections of the common database that hold exact copies of documents of the group databases
 * (`doc/Tasks.md` D-20): written only by the copy block, with `replaceOne` of the whole document. They admit
 * non-unique indexes only and no TTL, so a copy can never be refused or expire.
 */
export type Ownership = 'new' | 'legacy-read' | 'legacy-write' | 'mirror';

/** Specification of an index, with an explicit name. */
export interface IndexSpec {
  /** Explicit index name (never left to the server). */
  readonly name: string;
  /** Indexed fields with direction. */
  readonly key: Readonly<Record<string, 1 | -1>>;
  /** Unique constraint; forbidden on legacy collections. */
  readonly unique?: boolean;
  /** TTL in seconds; forbidden on legacy collections. */
  readonly expireAfterSeconds?: number;
  /** Partial index: only the documents that match this filter are indexed (a unique one then constrains only those). */
  readonly partialFilterExpression?: Readonly<Record<string, unknown>>;
}

/** Registry entry of one collection. */
export interface CollectionSpec {
  /** `new`: ours. `legacy-read`: shared, read only. `legacy-write`: shared, only `ownedFields` are written. `mirror`: copies of group documents, common database only. */
  readonly ownership: Ownership;
  /** Fields this backend may write on a `legacy-write` collection (`$set`/`$unset` only). */
  readonly ownedFields?: readonly string[];
  /** Indexes to create at startup. */
  readonly indexes?: readonly IndexSpec[];
  /** Names of indexes this backend created in the past and replaced; dropped after the new ones exist (`new` collections only). */
  readonly obsoleteIndexes?: readonly string[];
}

/** The kinds of database that hold the data of this backend (the common database and the group databases). */
export type DatabaseKind = 'common' | 'group';

/**
 * Registry shape: database kind, then collection name. `queue` is the legacy send queue database and `flite` the database of the fLite accounts, shared with the legacy fLite server (both never indexed by this backend):
 * optional, because only the real registry declares them.
 */
export type CollectionRegistry = Readonly<Record<DatabaseKind, Readonly<Record<string, CollectionSpec>>>> & {
  readonly queue?: Readonly<Record<string, CollectionSpec>>;
  readonly flite?: Readonly<Record<string, CollectionSpec>>;
};

/**
 * Fields of the shared legacy `users` documents this backend may write (`$set`/`$unset` only): profile
 * (`description`, `avatar`, `pin`, `servicesId` included), status, scope, `permissions.<module>.r|w` of every module of the
 * legacy matrix (`logs` has only `r`), `permissions.status`, the POS values `permissions.apps.cash.*` one by one, the shifts
 * (`shiftTime.status|weeksGeneric|daySpecial`) and, for the legacy coexistence, `password`, `tokens` and `userName`. The
 * containers (`permissions`, `permissions.apps`, `shiftTime`…) are never replaced as a whole, so the keys the backend does
 * not manage (`sub.productsStatus`, `options.service`, `permissions.hiddenInStats`…) stay.
 */
export const USERS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'name',
  'surname',
  'email',
  'telephone',
  'settings.language',
  'settings.theme',
  'settings.hiddenInStats',
  'status',
  'trash',
  'trashDate',
  'role',
  'groupId',
  'dealerId',
  'companyId',
  'placeId',
  'placesId',
  'description',
  'avatar',
  'pin',
  'pinOnlyLogin',
  'servicesId',
  ...LEGACY_MODULES.flatMap((module) => (module === READ_ONLY_MODULE ? [`permissions.${module}.r`] : [`permissions.${module}.r`, `permissions.${module}.w`])),
  'permissions.status',
  ...POS_OWNED_FIELDS,
  ...SHIFT_TIME_OWNED_FIELDS,
  'password',
  'tokens',
  'userName',
  'insertDate',
  'updateDate',
]);

/**
 * The maps of the `users` documents whose keys are made at run time (price list ids, dates): the backend owns every path
 * below them, so a new document can carry them.
 */
export const USERS_OWNED_TREES: readonly string[] = Object.freeze([POS_PRICE_LISTS_PATH, SHIFT_SPECIAL_PATH]);

/**
 * The catalogs of the `groups` documents the backend owns as a whole: every path below one of them (`priceLists.<id>.name`,
 * `fidelity.cardsTypes`…) may be written, because the keys of the maps are ids made at run time.
 */
export const GROUPS_OWNED_CATALOGS: readonly string[] = Object.freeze([
  'priceLists',
  'taxes',
  'currencies',
  'measureUnits',
  'warehouseRules',
  'fidelityCardRules',
  'fidelity.cardsTypes',
  'fidelity.pointsCollections',
  'fidelity.prizeCatalogues',
  'productsFavorites',
  'promotions',
]);

/**
 * The leaves of the top-level `publicApi` field of a `groups` document (the switch of the public API and the default limits of the keys of the group, step 9A): written only by the PSA, one leaf at
 * a time. It is a top-level key of its own, not part of `settings`, because the legacy update of a group writes `settings` as a whole and would erase it; it writes only named top-level keys, so this one survives.
 */
export const GROUPS_PUBLIC_API_FIELDS: readonly string[] = Object.freeze(['publicApi.enabled', 'publicApi.defaultRateLimitPerMinute', 'publicApi.defaultDailyQuota', 'publicApi.groupRateLimitPerMinute', 'publicApi.groupDailyQuota']);

/**
 * Fields of the shared legacy `groups` documents this backend may write (`$set`/`$unset` only): name, description,
 * the state flags (`demo`, `status`, `trash`, and `trashDate`, the informational date of the trash), the feature flags, the languages, the statistics settings, the
 * enabled state and the key (set only, never read back) of each integration, the catalogs of {@link GROUPS_OWNED_CATALOGS}, the leaves of {@link GROUPS_PUBLIC_API_FIELDS} and
 * `updateDate`. Everything else (`apiKey`, `databaseHost`, `filesHost`, `type`, `plan`, `expirationDate`, `places`) belongs to the legacy.
 * The management of the group (and its catalogs) writes only these: the registry adds {@link GROUPS_PLACES_FIELD} for the write service of places.
 */
export const GROUPS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'name',
  'description',
  'demo',
  'status',
  'trash',
  'trashDate',
  ...FEATURES.map((feature) => `settings.${feature}`),
  'settings.languages',
  'settings.stats.openingTime',
  'settings.stats.compressProductsCategories',
  'settings.stats.timeSlots',
  'settings.stats.crmProfilingMonths',
  ...PROVIDERS.flatMap((provider) => [`settings.integrations.${provider}.status`, `settings.integrations.${provider}.apiKey`]),
  ...GROUPS_OWNED_CATALOGS,
  ...GROUPS_PUBLIC_API_FIELDS,
  'updateDate',
]);

/**
 * The fields of a `groups` document that are written only when the whole document of a new customer is inserted (area 8, `POST /v1/groups`) and never changed by a `$set`: they are not in
 * {@link GROUPS_OWNED_FIELDS}. `apiKey` is the key of the group that the legacy POS and integrations use: it is generated by the server, written once, and no code ever sets, reads or returns it.
 * The other fields of the new document (the catalogs, the features, `name`…) are owned fields written whole by the same insertion.
 */
export const GROUPS_INSERT_ONLY_FIELDS: readonly string[] = Object.freeze(['apiKey', 'databaseHost', 'filesHost', 'type', 'expirationDate', 'insertDate', 'places']);

/**
 * The list `[{ _id, insertDate }]` of the places of the group in the `groups` document, which the write service of companies and places
 * recalculates in full on every write of a place (`doc/Tasks.md` 5.6.2). It is registered as owned, but it is not in {@link GROUPS_OWNED_FIELDS}:
 * the management of the group and its catalogs can never write it.
 */
export const GROUPS_PLACES_FIELD = 'places';

/**
 * Fields of the legacy `companies` documents of a group database this backend may `$set` (`doc/Tasks.md` 5.6.3, area 6 and the legacy
 * analysis of the company): the registry data and the state of the company, and every key of its blocks as a **leaf dotted path**
 * (`fattura_elettronica.<16 keys>`, `settings.global.<5 keys>`, `settings.api.cerved`, `settings.ecommerce.<27 keys>`, `medias.images.<4 keys>`) or a
 * whole array (`banks`, `ticketsSuppliers`, `invoicesPSValues`) or value (`invoicesPS`). The blocks themselves (`settings`, `fattura_elettronica`,
 * `medias`) are never written whole, so the keys the legacy or a later release adds to them survive every write. `trash` and `trashDate` are written by trash and
 * restore only (`trashDate` is set when the company goes to the trash and removed when it comes back); `updateDate` by every write.
 */
export const COMPANIES_OWNED_FIELDS: readonly string[] = Object.freeze([
  'name',
  'code',
  'code2',
  'address',
  'postcode',
  'city',
  'countryAreaCode',
  'countryCode',
  'currencyCode',
  'email',
  'telephone',
  'status',
  'trash',
  'trashDate',
  'expirationDate',
  ...COMPANY_WHOLE_KEYS,
  ...COMPANY_BLOCK_PATHS,
  'updateDate',
]);

/**
 * Fields of the legacy `places` documents of a group database this backend may `$set` (`doc/Tasks.md` 5.6.3 and area 7, steps 7A, 7B and 7F): the registry data, the license
 * (`plan`, `expirationDate`, `status`) and the state of the place, the timezone, and the leaf paths listed in `PLACE_BLOCK_PATHS`: `general.priceLists`, the hours, the settings of the
 * tabs (7B), `integrations.*` key by key (credentials included, write-only), the dealer settings (`platform.sentry`, `server.ip`, `connectorAddress`) and the five lists of items
 * (`devices`, `printStations`, `productionCenter`, `rooms`, `storages`). A list is written as a whole array but item by item over the stored items inside the transaction (`mergeList`),
 * and only if every stored item has a distinct id, so what the POS writes in an item (`devices[i].info|status`, `rooms[].view.subtables`) and every key of an item the backend does not own survive.
 * The blocks themselves (`general`, `openingTime`, `delivery`, `platform`, `server`, `integrations`) are never written whole, and every unknown key is never written.
 * `trash` and `trashDate` are written by trash and restore only.
 */
export const PLACES_OWNED_FIELDS: readonly string[] = Object.freeze([...PLACE_TOP_KEYS, 'trash', 'trashDate', ...PLACE_BLOCK_PATHS, 'updateDate']);

/**
 * Fields of the legacy `files` documents of a group database (the images of the media manager) this backend writes (`doc/Tasks.md` area 6, step 6B, and the media domain): whole
 * new documents inserted by the image upload (`createdBy` and `companyId` are keys of this backend, additive: the legacy ignores them), `$set` of `name`, `title`, `alt` and `companyId` by the modification, `trash`, `trashDate` and
 * `trashedBy` (the user who moved it, additive too) by the trash and the restore (which removes the last two), `deletingAt` (additive too: the mark of a deletion for good in progress, set before the objects are removed and removed by a new trash), and the deletion of a document that is in the trash. The file name, the directory, the media type and the extension
 * of an existing document are never written. There is no copy of this collection in the common database (D-20 covers companies and places only). The legacy creates no index on it and neither does this backend.
 */
export const FILES_OWNED_FIELDS: readonly string[] = Object.freeze([
  'groupId',
  'basename',
  'name',
  'extension',
  'dirname',
  'type',
  'mimetype',
  'filectime',
  'alt',
  'title',
  'trash',
  'trashDate',
  'trashedBy',
  'deletingAt',
  'insertDate',
  'updateDate',
  'createdBy',
  'companyId',
]);

/**
 * Fields of the legacy `email_templates` documents of a group database (the e-mail templates of the group: the legacy writes `name`, `text`, `html`, `insertDate` and `updateDate`, and
 * nothing else; there is no `trash`) this backend writes: whole new documents inserted by the template routes, and `$set` of `name`, `text`, `html` and `updateDate`. There is no copy in the
 * common database, no `groupId` and no index (the legacy creates none and neither does this backend).
 */
export const EMAIL_TEMPLATES_OWNED_FIELDS: readonly string[] = Object.freeze(['name', 'text', 'html', 'insertDate', 'updateDate']);

/**
 * Fields of the legacy `products_departments` documents of a group database (the departments the POS reads with the tax of each) this backend writes: whole new documents inserted by the onboarding
 * of a customer, one per tax rate (`doc/Tasks.md` area 8), and by `POST /v1/groups/{groupId}/product-departments` (step C1), and `$set`/`$unset` of the fields below from the department routes and from
 * the realignment of the tax copy when a tax rate of the group changes. `medias` is written only below `medias.images.main` (the image chosen from the library). `groupId` and `trash` are keys of the
 * onboarding, additive: the legacy ignores them, and the department routes never write them. The legacy creates no index on the collection and neither does this backend.
 */
export const PRODUCTS_DEPARTMENTS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'groupId',
  'code',
  'tax',
  'name',
  'description',
  'noDiscount',
  'secondaryFiscalPrinter',
  'medias',
  'placesAvailability',
  'status',
  'trash',
  'insertDate',
  'updateDate',
]);

/**
 * Fields of the legacy `products_brands` documents of a group database (step C1) this backend writes: whole new documents inserted by `POST /v1/groups/{groupId}/product-brands`, and `$set`/`$unset`
 * of the fields below from the brand routes. `medias` is written only below `medias.images.main`. No field of a brand is ever written by anything else, and the collection has no index.
 */
export const PRODUCTS_BRANDS_OWNED_FIELDS: readonly string[] = Object.freeze(['name', 'description', 'placesAvailability', 'medias', 'status', 'insertDate', 'updateDate']);

/**
 * Fields of the legacy `products_attributes` documents of a group database, the groups of attributes (step C1), this backend writes: whole new documents inserted by
 * `POST /v1/groups/{groupId}/product-attribute-groups`, and `$set` of the fields below from the attribute group routes. The attributes are the elements of `attributes`, replaced as a whole.
 * The collection has no index.
 */
export const PRODUCTS_ATTRIBUTES_OWNED_FIELDS: readonly string[] = Object.freeze(['name', 'attributes', 'insertDate', 'updateDate']);

/**
 * The maps of the legacy `products_categories` documents whose keys are made at run time (`printStations.__<placeId>`, `printStationsNoRooms.__<placeId>`, a list of print station ids for each
 * place): the backend owns every path below them, so a write may set or unset the entry of one place and nothing else of the map.
 */
export const PRODUCTS_CATEGORIES_OWNED_TREES: readonly string[] = Object.freeze(['printStations', 'printStationsNoRooms']);

/**
 * Fields of the legacy `products_categories` documents of a group database, the product categories (step C2), this backend writes: whole new documents inserted by
 * `POST /v1/groups/{groupId}/product-categories` in the shape the legacy writes, and `$set`/`$unset` of the fields below from the category routes. The containers `availability`,
 * `integrations`, `roomsSettings` and `tgm` are owned leaf by leaf (the inert placeholder key of the legacy POS is written, as `false`, only in a new document, see `inert-integration.ts`: it, the variants of it some documents have and any other
 * key the legacy or a later release adds stay untouched), `medias` is written only at `medias.images.main|icon|internalFileName|externalUrl` (or, when it is missing or has no `images`, as the smallest container that holds the
 * path: `medias.images` or `medias`, which is why those two are listed), and only the {@link PRODUCTS_CATEGORIES_OWNED_TREES} are owned with everything below them: every other field is owned by exact equality. `trash`, which 22 real documents have and nothing reads, is never read nor written. No index.
 */
export const PRODUCTS_CATEGORIES_OWNED_FIELDS: readonly string[] = Object.freeze([
  'parentId',
  'name',
  'description',
  'position',
  'productionValue',
  'availability.pos',
  'availability.ecommerce',
  'noDiscount',
  'requiresGreaterAge',
  'secondaryFiscalPrinter',
  'featured',
  'backgroundColor',
  'textColor',
  'integrations.floodOrders',
  'integrations.yellgo',
  'integrations.leggimenu',
  'roomsSettings.endMeal',
  'roomsSettings.handheldHidden',
  'roomsSettings.percentageFee',
  'roomsSettings.printGroup',
  'roomsSettings.alwaysFirstExit',
  'roomsSettings.notAffiliatedMenu',
  'roomsSettings.type',
  'tgm.type',
  'medias',
  'medias.images',
  'medias.images.main',
  'medias.images.icon',
  'medias.images.internalFileName',
  'medias.images.externalUrl',
  'placesAvailability',
  'variants',
  'variantsCategories',
  ...PRODUCTS_CATEGORIES_OWNED_TREES,
  'status',
  'insertDate',
  'updateDate',
]);

/**
 * The maps of the legacy `products` documents whose keys are made at run time (`printStations.__<placeId>`, `printStationsNoRooms.__<placeId>`, a list of print station ids for each place): the
 * backend owns every path below them, so a write may set or unset the entry of one place and nothing else of the map.
 */
export const PRODUCTS_OWNED_TREES: readonly string[] = Object.freeze(['printStations', 'printStationsNoRooms']);

/**
 * The only leaves of the stock of a product (`quantity.__<placeId>.__<storageId>.<leaf>`) the catalog writes: the minimum, the maximum and the location. The quantity itself (`value`) belongs to the
 * warehouse: the repository of the stock service (`modules/stock/stock.repository.ts`, step VS1) is the only code that writes it, always with `$inc` and never with `$set`, and it is never written from the catalog.
 */
export const PRODUCTS_STOCK_LEAVES: readonly string[] = Object.freeze(['min', 'max', 'location']);

/**
 * Keys of a legacy `products` document that a new document has and a modification never writes (`quantity` is the empty stock of a new document, of which a modification writes only the {@link PRODUCTS_STOCK_LEAVES} leaves; `lastAveragePrice` is the zeroed cost the legacy writes in an insert and the warehouse then maintains;
 * `tags`, `related` and `parentId` are always empty and nothing reads them; `serials` is the list of serial numbers in stock (D-42), moved only by the stock service). Apart from `quantity`, `lastAveragePrice` and `serials`, which are shown but never written as a whole, they are never read, and none of them is part of the
 * version of a product.
 */
export const PRODUCTS_INSERT_ONLY_FIELDS: readonly string[] = Object.freeze(['quantity', 'lastAveragePrice', 'serials', 'tags', 'related', 'parentId']);

/**
 * Fields of the legacy `products` documents of a group database (step C3) this backend writes: whole new documents inserted by `POST /v1/groups/{groupId}/products` in the shape the legacy writes, and
 * `$set`/`$unset` of the fields below from the product routes and, for the prices, from the realignment of the tax copy when a tax rate of the group changes (a pipeline update of `prices` and
 * `updateDate`). The containers (`availability`, `variant`, `modularBundle`, `colors.pos`, `shippingInfo`, `roomsSettings`, `integrations`) are owned leaf by leaf, `medias` below
 * `medias.images` (the two containers are listed for a document that has neither), the {@link PRODUCTS_OWNED_TREES} are owned with everything below them, and `quantity` only at the
 * {@link PRODUCTS_STOCK_LEAVES} of a storage of a place: the warehouse owns the quantities (`quantity.*.*.value`, moved only by the stock service with `$inc`) and the cost, and no write of the catalog reaches them. The keys of {@link PRODUCTS_INSERT_ONLY_FIELDS} are written in
 * a new document only. The tracking of lots and serial numbers (D-42, step LT, an exception to the rule of the new fields: the groups that use it have no legacy client) adds `tracking` (`lot`, `lotExpiry` or `serial`, absent for none) and `lots` (the
 * master data of the lots of the product, `{ _id, code, expiry, supplierId, insertDate, updateDate }`), written whole by the catalog and the lot routes, and the barcode of a lot is a row of `barcode` with `lotId` in addition, which every writer of `barcode` keeps. `serials` (the serial numbers in
 * stock) and `quantity.*.*.lots` (the stock of each lot) are the stock service's (step LT2), never written here. Every key a document has that is not listed (the unknown ones of the POS and of the integrations) stays untouched. No index.
 */
export const PRODUCTS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'type',
  'time',
  'max',
  'code',
  'barcode',
  'brandId',
  'name',
  'shortName',
  'description',
  'shortDescription',
  'favorite',
  'favoriteHandheld',
  'generic',
  'toCheck',
  'noDiscount',
  ...PRODUCTS_OWNED_TREES,
  'availability.pos',
  'availability.warehouse',
  'availability.scales',
  'availability.ecommerce',
  'plu',
  'scaleType',
  'variant.status',
  'variant.type',
  'variant.pricePercentagePlus',
  'variant.pricePercentageMinus',
  'variant.description',
  'variantsRequired',
  'variants',
  'variantsExcluded',
  'variantsCategories',
  'bundleProducts',
  'selectableBundleProducts',
  'selectableVariantsBundleProducts',
  'modularBundle.priceRule',
  'measureLoad',
  'measureDownload',
  'measureConversionRatio',
  'simpleCost',
  'colors.pos.text',
  'colors.pos.background',
  'startDate',
  'endDate',
  'categories',
  'placesAvailability',
  'medias',
  'medias.images',
  'medias.images.main',
  'medias.images.gallery',
  'medias.images.internalFileName',
  'medias.images.externalUrl',
  'shippingInfo.width',
  'shippingInfo.height',
  'shippingInfo.depth',
  'shippingInfo.weight',
  'attributes',
  'suppliers',
  'prices',
  'position',
  'productionValue',
  'roomsSettings.halfPortion',
  'roomsSettings.percentageFee',
  'roomsSettings.handheldHidden',
  'roomsSettings.affiliatedMenu',
  'roomsSettings.reversePrint',
  'integrations.floodOrders',
  'integrations.yellgo',
  'integrations.leggimenu',
  'featured',
  'tracking',
  'lots',
  'status',
  'trash',
  'trashDate',
  'insertDate',
  'updateDate',
  ...PRODUCTS_INSERT_ONLY_FIELDS,
]);

/**
 * Fields of the `reserve_with_google` documents of the common database (the feed of Reserve with Google, read by the legacy
 * integration service) this backend may `$set`: the whole record, written only when a place is restored with the integration
 * active and complete. The record is removed (`deleteOne` on `{ groupId, placeId }`) when the place is trashed or deleted.
 */
export const RESERVE_WITH_GOOGLE_OWNED_FIELDS: readonly string[] = Object.freeze([
  'groupId',
  'companyId',
  'placeId',
  'category',
  'name',
  'telephone',
  'url',
  'geo.latitude',
  'geo.longitude',
  'geo.address.streetAddress',
  'geo.address.locality',
  'geo.address.postalCode',
  'geo.address.country',
]);

/**
 * Fields of the legacy `contacts` documents of a group database (customers and suppliers, step K1) this backend writes: the general data, the personal data, the company data, the e-invoicing leaves, the loyalty cards, the services,
 * the leaves of the customer account and the dates. A new document has all of them; a modification `$set`s the ones it changes. The two containers that hold keys the backend must never touch are owned leaf by leaf:
 * `fattura_elettronica` (only the ten leaves of the form) and `account` (only `email` and `telephone`: `password` and `tokens` are dead keys of the legacy that are never read nor written). `fidelities` is owned as an array but is
 * written **element by element** (`$push` of a new card with zero points, `$pull` of a removed one) and never replaced, so the points a sale adds with `$inc` are never overwritten; the only other write to it is the `$inc` of a points
 * adjustment on `fidelities.$[].points`. `cGroup` and `associatedCompany` (denormalized copies the point of sale saves into the contact) and every key the backend does not know are never read nor written. The collection has
 * unique partial indexes of the legacy on the account, which the backend never creates and answers with `409 taken` when they refuse a write.
 */
export const CONTACTS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'customer',
  'supplier',
  'contactCode',
  'cGroupId',
  'listId',
  'note',
  'profilingOptOut',
  'name',
  'surname',
  'code',
  'birthDate',
  'address',
  'postcode',
  'city',
  'countryCode',
  'countryAreaCode',
  'telephone',
  'email',
  'discount',
  'associatedCompanyId',
  'companyName',
  'companyCode',
  'companyCode2',
  'companyAddress',
  'companyPostcode',
  'companyCity',
  'companyCountryCode',
  'companyCountryAreaCode',
  'companyTelephone',
  'companyEmail',
  'companyFax',
  'companyDiscount',
  'companyLists',
  'fattura_elettronica.formato_trasmissione',
  'fattura_elettronica.identificativo',
  'fattura_elettronica.codice_destinatario',
  'fattura_elettronica.pec',
  'fattura_elettronica.condizioni_pagamento',
  'fattura_elettronica.modalita_pagamento',
  'fattura_elettronica.regime_fiscale',
  'fattura_elettronica.riferimento_amministrazione',
  'fattura_elettronica.split_payment',
  'fattura_elettronica.richiedi_dati_ordine_acquisto',
  'fidelities',
  'services',
  'account.email',
  'account.telephone',
  'trash',
  'trashDate',
  'insertDate',
  'updateDate',
]);

/**
 * Fields of the legacy `fidelity_cards` documents of a group database (the advanced loyalty cards, step F1) this backend writes: a new document has all of them (`code` only at creation, it never changes),
 * a modification `$set`s `cardTypeId`, `status` and `updateDate`, and the sales and the adjustments move `balance` and `pointsCollections.<collectionId>` only with `$inc`, never with a `$set`. Every other key is the legacy's
 * and is never touched. The legacy has a unique index on `code`, which the backend never creates and answers with `409 taken` when it refuses a write.
 */
export const FIDELITY_CARDS_OWNED_FIELDS: readonly string[] = Object.freeze(['code', 'cardTypeId', 'status', 'balance', 'pointsCollections', 'insertDate', 'updateDate']);

/** Fields of the legacy `fidelity_cards_movements` documents (the history of a card) this backend writes: whole new documents of type `manually`, `import` or, for the effects of a sale (step VS2), `sale` and `canceled_sale` with the `saleId` they come from (`apiKeyId` is the public API key that made it, with `userId` `null`, and `storeKeyId` the store key of a point of sale, with `userId` the operator it declared: the legacy never reads or rewrites them), inserted and never changed (a card is deleted only when it has none). */
export const FIDELITY_CARDS_MOVEMENTS_OWNED_FIELDS: readonly string[] = Object.freeze(['userId', 'apiKeyId', 'storeKeyId', 'saleId', 'cardId', 'cardCode', 'date', 'type', 'balance', 'pointsCollectionId', 'points']);

/**
 * Fields of the legacy `warehouse` documents (the movements of the stock, step VS1) this backend writes: whole new documents in the shape the legacy reads and can reverse (`type` `L` or `D`, the `rule` copied from the group, the
 * storage of the cash desks, `saleId` or `documentId`, the `records` with the snapshot of each product, the signed `value` of each in load units), plus `origin` (`{ kind, id, seq }`: what asked for the movement and its sequence number, unique), `userId`
 * (the operator) and `storeKeyId` (the store key of the point of sale), which the legacy neither reads nor rewrites; step MG1 adds `floodCloud`, the one container of the fields of this backend with no place in the legacy shape (the customer of a manual unload, the
 * link between a manual movement and the reversal that cancels it). A document is inserted and never deleted; only `floodCloud` is ever written on an existing one (the cancellation of a manual movement). The products' stock is moved with `$inc` in the same transaction.
 */
export const WAREHOUSE_OWNED_FIELDS: readonly string[] = Object.freeze(['type', 'rule', 'date', 'companyId', 'placeId', 'storageId', 'saleId', 'documentId', 'supplierId', 'documentType', 'documentDate', 'documentNumber', 'note', 'records', 'insertDate', 'updateDate', 'origin', 'userId', 'storeKeyId', 'floodCloud']);

/**
 * Fields of the legacy `rooms` documents (the state of the tables, step TV) this backend writes: a whole document per table, the open bill reduced to the allowlist of its keys (`CHECKOUT_KEYS`: the state of the bill without the `device` and the catalog data of its lines; the
 * allowlist belongs to the route that writes it), the two ids of the place and the company, written as `ObjectId` (the legacy has some of them as text), and `floodCloud`, the container of the fields of this backend (`v`, `key`, `savedAt`, `storeKeyId`), which the legacy neither reads
 * nor rewrites. A document is replaced as a whole by its `floodCloud.key`, never changed field by field, and the documents of the legacy of the same table are deleted in the same transaction; step TV2 deletes the documents of a place.
 */
export const ROOMS_OWNED_FIELDS: readonly string[] = Object.freeze([...CHECKOUT_KEYS, 'companyId', 'placeId', 'floodCloud']);

/**
 * Fields of the legacy `integration_orders` documents (the orders of the integrations, step OI) this backend writes: what the store's server sends when it creates or replaces an order (the identity and the references, the table or the delivery, the customer, the
 * note, the prepayment, the discount, the lines with their variants and the payments), the two dates the legacy keeps (`insertDate` at the creation, `updateDate` at every write), the flags `received` and `canceled` (written as `true` or left out, like the legacy does),
 * and `floodCloud`, the container of the fields of this backend (`key`, `storeOrderId`, `receivedAt`, `outcome`, `reason`) the legacy neither reads nor rewrites. `requestRaw`, the request as the provider sent it, is never read or written.
 */
export const INTEGRATION_ORDERS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'placeId',
  'provider',
  'reference',
  'deliveryProviderReference',
  'tableId',
  'priceListId',
  'deliveryDate',
  'deliveryType',
  'deliveryProvider',
  'providedProvider',
  'customer',
  'note',
  'prepaid',
  'discountValue',
  'products',
  'payments',
  'insertDate',
  'updateDate',
  'received',
  'canceled',
  'floodCloud',
]);

/**
 * Fields of the legacy `calendar` documents this backend writes (the calendar module): the appointments (`__custom__: 'custom-appointment'`, with their `services`) and the generic events of a place. A document is written whole on creation, in the shape the legacy
 * backoffice and the point of sale read (`services` always an array, `description` always a text), and changed field by field afterwards. Any other field a legacy document has (`step`, `customer`, `staffAggregation` inside the services...) is kept as it is: a
 * change replaces `services` as a whole only when the services themselves change. `channel` is written only on creation. No index is declared here: the supporting ones are created at run time (`modules/calendar/calendar.indexes.ts`).
 */
export const CALENDAR_OWNED_FIELDS: readonly string[] = Object.freeze([
  'companyId',
  'placeId',
  'customerId',
  'title',
  'description',
  'start',
  'end',
  'backgroundColor',
  'textColor',
  'stackable',
  'paid',
  'channel',
  '__custom__',
  'services',
  'insertDate',
  'updateDate',
]);

/**
 * Fields of the legacy `table_reservation` documents (step PT2) this backend writes with the store key: the identity (`placeId` from the key, `timestampId`), what the point of sale sends (`dateFrom`, `duration`, `seats`, `status`, `tables`, `customerId`, `notes`, `preferences`), five
 * leaves of the free form `contact` (`name`, `surname`, `aggregatedName`, `telephone`, `email`: the rest of `contact`, written by the point of sale or by anybody else, survives), `received` (always `true`), the two dates and `floodCloud`, the container of the fields of this backend (`v`, `key`,
 * `storeKeyId`). `provider` is written only when a document is created (`manually` by the store, `flood` by the public API) and never changed; `reference`, the one of the integrator, is written only when a reservation of the public API is created (step OP4) and never changed (the store's write never touches it); every other field is never touched. A reservation is changed field by field (never replaced), so what is not owned survives.
 */
export const TABLE_RESERVATION_OWNED_FIELDS: readonly string[] = Object.freeze([
  'placeId',
  'timestampId',
  'dateFrom',
  'duration',
  'seats',
  'status',
  'provider',
  'tables',
  'reference',
  'contact.name',
  'contact.surname',
  'contact.aggregatedName',
  'contact.telephone',
  'contact.email',
  'customerId',
  'notes',
  'preferences',
  'received',
  'insertDate',
  'updateDate',
  'floodCloud',
]);

/**
 * Fields of the legacy `sales` documents (step VS4) this backend writes: the whole sale as the legacy `insertOne` builds it (the names of the legacy: `userId`, `timestampId`, `customer`, `products`, the amounts, the totals, `fiscalReceiptInfo`, `fiscalState`, `sType`, the dates...),
 * what its amendment, return and cancellation change (`customer`, `fidelityCard`, the payments, `fiscalReceiptInfo`, `lotteryId`, `fiscalState`, `refund`, `returnedGoods`, `returnedGoodsValue`, `updateDate`) and `floodCloud`: the one container of the fields of this backend (key, check of the totals, anomalies, state
 * of the loyalty, operations, baseline of the legacy), which the legacy neither reads nor rewrites. `status` (a sale gathered in a deferred invoice) is the legacy's and the invoices', never written here. The lines of a sale are never changed after the insert.
 */
export const SALES_OWNED_FIELDS: readonly string[] = Object.freeze([
  'userId',
  'timestampId',
  'companyId',
  'placeId',
  'customer',
  'lotteryId',
  'fidelityCard',
  'products',
  'refund',
  'returnedGoods',
  'returnedGoodsValue',
  'receiptType',
  'paymentTypeId',
  'specificPayments',
  'customerType',
  'cashAmount',
  'electronicAmount',
  'ticketsAmount',
  'tickets',
  'chequeAmount',
  'paymentDiscountAmount',
  'unpaid',
  'posTerminalId',
  'adjustmentType',
  'discountType',
  'discountPercentage',
  'discountValue',
  'date',
  'checkoutSessionStartedAt',
  'finalTotalTaxableWithoutDiscount',
  'finalTotalTaxWithoutDiscount',
  'finalTotalTaxable',
  'finalTotalTax',
  'finalTotalCheckout',
  'finalTotalCheckoutWithoutDiscount',
  'device',
  'table',
  'appointment',
  'savedCheckoutsNote',
  'fiscalReceiptInfo',
  'fullMeal',
  'delivery',
  'reservation',
  'hotel',
  'fiscalState',
  'sType',
  'status',
  'insertDate',
  'updateDate',
  'floodCloud',
]);

/**
 * Fields of the legacy `documents` documents of a group database (step VS5) this backend writes: the invoice a sale of type `invoice` creates, whole and in the shape the legacy `doc3` has (`type`, `number`, `prefixSuffix`, the copies of the company
 * and of the counterpart, the totals, the `records`, `fattura_elettronica`, `XML`...), plus `insertDate` and, when the company sends through a hub, `groupId`. Only `sendStatus` changes after the insert (`queued` or `notQueued`, then the worker of the
 * e-invoicing writes it). The legacy neither reads nor rewrites anything this backend adds.
 *
 * Step DOC3b adds the documents written by hand (delivery notes, estimates, pro forma invoices, customer orders, supplier orders): the same fields, plus `status` (the number 1 to 12 of a customer order; `null` for the other types, `'invoiced'` once a delivery note is
 * invoiced and `null` again after the reset), `useLoadMeasureUnit` (a supplier order in the unit of load) and `floodCloud` (the container of this backend: version, creator, revision, operations, anomalies and the warehouse rule). Fields of the legacy this backend
 * does not own are never written (step DOC8a is the exception for the two flags of a supplier order, `downloaded` and `movementCreated`: set to `true` by the export for Logista and by the load into the warehouse, never cleared). Step DOC4b adds `toDocumentId`: the invoice an estimate or a pro forma invoice was invoiced with (set with `status: 'invoiced'`, as the legacy did; the reset of the "invoiced" state clears it). Step DOC5 adds `fromDocumentId`: the invoice a credit note corrects (the legacy field the e-invoicing worker reads to cite it), and writes `toDocumentId` on that invoice (the latest credit note, as the legacy did). Step DOC6 adds the passive invoices (`type: 'passive-invoice'`): the same fields, with the data of the supplier's file and `floodCloud.passive` (the key of the duplicates, the matches, the file).
 */
export const DOCUMENTS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'userId',
  'date',
  'number',
  'prefixSuffix',
  'type',
  'companyId',
  'placeId',
  'storageId',
  'company',
  'counterpart',
  'customerType',
  'note',
  'adjustmentType',
  'discountPercentage',
  'discountValue',
  'totalTaxableWithoutDiscount',
  'totalTaxable',
  'totalTax',
  'totalWithoutDiscount',
  'total',
  'totalLastPrices',
  'records',
  'saleId',
  'saleTimestampId',
  'fattura_elettronica',
  'XML',
  'metadata',
  'sendStatus',
  'groupId',
  'status',
  'toDocumentId',
  'fromDocumentId',
  'useLoadMeasureUnit',
  'downloaded',
  'movementCreated',
  'insertDate',
  'updateDate',
  'floodCloud',
]);

/**
 * Fields of the records of the legacy send queue (`<prefix><env>_queue.documents`, step VS5) this backend writes: the document of the group as it was inserted plus `dealerId` and `sale` (the fields of the sale the consumer reads). A record is only inserted, once and
 * with the `_id` of its document; the consumer (the e-invoicing worker) adds its own fields (`sent`, `hubId`, `error`, `worker`) and this backend never touches them.
 */
export const QUEUE_DOCUMENTS_OWNED_FIELDS: readonly string[] = Object.freeze([...DOCUMENTS_OWNED_FIELDS, 'dealerId', 'sale']);

/**
 * Fields of the legacy fLite `accounts` documents (`<prefix><env>_flite_common.accounts`) this backend writes: the account (`name`, `surname`, `email`, the legacy `password` hash, `status`, `demo`, `dealerId`, `subscriptionExpiration`, the `id` and
 * the dates), the whole `companies` list when an account is created, and afterwards only the leaves of the first company (`companies.0.*`) and of its first store (`companies.0.stores.0.*`), which are the only ones the fLite app reads and the ones
 * the legacy backoffice edits: the arrays are never replaced as a whole by an update. `sessions` is written once, as the empty list of a new account, and never changed: the app owns it, and it is never read back.
 */
export const FLITE_ACCOUNTS_OWNED_FIELDS: readonly string[] = Object.freeze([
  'dealerId',
  'subscriptionExpiration',
  'id',
  'name',
  'surname',
  'email',
  'password',
  'status',
  'demo',
  'createdAt',
  'updatedAt',
  'updateDate',
  'sessions',
  'companies',
  ...['id', 'companyName', 'vatNumber', 'fiscalCode', 'address', 'zipCode', 'city', 'provinceId'].map((field) => `companies.0.${field}`),
  ...['id', 'companyId', 'name', 'address', 'zipCode', 'city', 'provinceId', 'email', 'phone', 'sectors'].map((field) => `companies.0.stores.0.${field}`),
]);

/** Fields of the legacy `contacts_groups` documents of a group database (the groups of contacts, step K1, which have no trash) this backend writes: the name, the price list and the discount of the group, and the dates. */
export const CONTACTS_GROUPS_OWNED_FIELDS: readonly string[] = Object.freeze(['name', 'priceListId', 'discountPercentage', 'insertDate', 'updateDate']);

/**
 * Fields of the legacy `tobaccos` documents of the common database (the national tobacco price list: the legacy replaces the whole collection with the official file, and its catalog synchronization
 * reads it) this backend writes (`doc/Tasks.md` 9-bis, step T3): only whole new documents, inserted by the import of the list inside the transaction that deletes the previous ones; no field of an
 * existing document is ever changed. The names are the legacy's, and the documents carry nothing else. The legacy creates no index on the collection; this backend adds non-unique ones for the search and the sort.
 */
export const TOBACCOS_OWNED_FIELDS: readonly string[] = Object.freeze(['category', 'code', 'name', 'shortName', 'priceKg', 'price', 'unitWeight', 'numPieces', 'description', 'barcodes']);

/**
 * Fields of the legacy `countries` documents of the common database (the countries and, in `areas`, their provinces: the legacy POS downloads the whole list and looks a country up by `code`) this backend
 * writes (`doc/Tasks.md` 9-ter): whole new documents inserted by `POST /v1/countries` in the legacy shape (`areas: []`, `insertDate`, `updateDate: null`), and `$set`/`$push`/`$pull` of `name`, `areas` and `updateDate`.
 * The `code` of a country or of an area is never changed once written. Every other key of a country or of an area is the legacy's and is never touched. There is no unique index on `code` yet (the count in production has not been done):
 * the writes enforce the uniqueness.
 */
export const COUNTRIES_OWNED_FIELDS: readonly string[] = Object.freeze(['code', 'name', 'areas', 'insertDate', 'updateDate']);

/**
 * Ownership registry of every collection the backend touches (`doc/Tasks.md` 0.1 and 0.2).
 * A new collection must be registered here before any code can use it.
 */
export const COLLECTIONS = {
  common: {
    users: {
      ownership: 'legacy-write',
      ownedFields: USERS_OWNED_FIELDS,
      // Non-unique only (approved in doc/Tasks.md 3.1.6); the unique `userName_1` is the legacy's.
      indexes: [
        { name: 'groupId_1_role_1', key: { groupId: 1, role: 1 } },
        { name: 'dealerId_1', key: { dealerId: 1 } },
      ],
    },
    groups: { ownership: 'legacy-write', ownedFields: [...GROUPS_OWNED_FIELDS, GROUPS_PLACES_FIELD] },
    // The countries and their provinces (step 9-ter): read by everybody, written by the PSA; no unique index until the count of duplicates in production is done.
    countries: { ownership: 'legacy-write', ownedFields: COUNTRIES_OWNED_FIELDS },
    // The Reserve with Google feed of the places: only the write service of places touches it (restore: upsert; trash and delete: deleteOne).
    reserve_with_google: { ownership: 'legacy-write', ownedFields: RESERVE_WITH_GOOGLE_OWNED_FIELDS },
    // The keys of the idempotent creations (`Idempotency-Key`): unique per user, route and key; a finished response is kept 24 hours.
    idempotencyKeys: {
      ownership: 'new',
      indexes: [
        { name: 'principal_1_route_1_key_1', key: { principal: 1, route: 1, key: 1 }, unique: true },
        { name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 },
      ],
    },
    rateLimits: { ownership: 'new', indexes: [{ name: 'expiresAt_1', key: { expiresAt: 1 }, expireAfterSeconds: 0 }] },
    activityEvents: { ownership: 'new', indexes: ACTIVITY_EVENTS_INDEXES },
    dealers: { ownership: 'new', indexes: DEALERS_INDEXES },
    // The settings of the platform, one document per key (now only the price list of the activations), and the closures of the billing of the dealers (frozen renewal bases and invoice months). Ours alone.
    settings: { ownership: 'new', indexes: SETTINGS_INDEXES },
    billingClosures: { ownership: 'new', indexes: BILLING_CLOSURES_INDEXES },
    // Exact copies of the documents of the group databases (D-20).
    companies: { ownership: 'mirror', indexes: COMPANIES_MIRROR_INDEXES },
    places: { ownership: 'mirror', indexes: PLACES_MIRROR_INDEXES },
    // Discrepancies found by the reconciliation; ids only (no personal data), TTL of 180 days.
    syncIssues: { ownership: 'new', indexes: SYNC_ISSUES_INDEXES },
    userCredentials: { ownership: 'new' },
    sessions: { ownership: 'new', indexes: SESSIONS_INDEXES },
    // The server of a point of sale (D-24): the pending activation code of a place and its store keys, hashes only. Ours alone: the legacy knows nothing of them.
    storeActivationCodes: { ownership: 'new', indexes: STORE_ACTIVATION_CODES_INDEXES },
    storeKeys: { ownership: 'new', indexes: STORE_KEYS_INDEXES },
    // The personal tokens of the MCP server of the statistics (`fc_mcp_`), hashes only, at most 10 live ones per user (a unique partial index on the slot). Ours alone: the legacy knows nothing of them.
    mcpTokens: { ownership: 'new', indexes: MCP_TOKENS_INDEXES },
    // OAuth 2.1 for the MCP server (step ST13): the clients Claude registers, the authorization requests waiting for the consent and the grants (codes and tokens as hashes, at most 10 live per user). Ours alone.
    mcpOAuthClients: { ownership: 'new', indexes: MCP_OAUTH_CLIENTS_INDEXES },
    mcpOAuthRequests: { ownership: 'new', indexes: MCP_OAUTH_REQUESTS_INDEXES },
    mcpOAuthGrants: { ownership: 'new', indexes: MCP_OAUTH_GRANTS_INDEXES },
    // The channel of each point of sale with the server of the store (step OP1): `{ _id: placeId, groupId, lastSeq, ackedSeq, ackedAt, seenAt }`, the signal of the last event, the position the store confirmed and when it was last seen. Ours alone; no index beyond `_id`.
    storeChannels: { ownership: 'new' },
    // The public API keys of the groups (step 9A), hashes only, and the daily usage counters of each key and route. Ours alone: the legacy knows nothing of them.
    apiKeys: { ownership: 'new', indexes: API_KEYS_INDEXES },
    apiUsage: { ownership: 'new', indexes: API_USAGE_INDEXES },
    // The platform integrators (`/partner/v1`): the registry with their public keys, what the groups granted them, their access tokens (hashes, five minutes) and the used assertion ids (single use). Ours alone.
    integrators: { ownership: 'new', indexes: INTEGRATORS_INDEXES },
    integratorGrants: { ownership: 'new', indexes: INTEGRATOR_GRANTS_INDEXES },
    integratorTokens: { ownership: 'new', indexes: INTEGRATOR_TOKENS_INDEXES },
    integratorAssertionJtis: { ownership: 'new', indexes: INTEGRATOR_ASSERTION_JTIS_INDEXES },
    integratorProofJtis: { ownership: 'new', indexes: INTEGRATOR_PROOF_JTIS_INDEXES },
    // The keys of the QR codes of the tables (step PG2): one active key per place, its secret encrypted with the KEK of the server, and the generation of each table. The code finds its group through the key, so it is in the common database. Ours alone.
    tableQrKeys: { ownership: 'new', indexes: TABLE_QR_KEYS_INDEXES },
    // Where a payment of a table lives (step PG4): `{ _id: paymentId, groupId, placeId, integratorId, createdAt }`, so an operation that names only the id of a payment finds its group. Written when a hold is made, read by every operation on a payment, deleted with the group. Ours alone.
    tablePaymentRefs: { ownership: 'new', indexes: TABLE_PAYMENT_REFS_INDEXES },
    tablePaymentProviders: { ownership: 'new', indexes: TABLE_PAYMENT_PROVIDERS_INDEXES },
    // The national tobacco price list (step T3): replaced as a whole by the import, read by the list; the legacy writes it too (same documents), so no unique index.
    tobaccos: {
      ownership: 'legacy-write',
      ownedFields: TOBACCOS_OWNED_FIELDS,
      indexes: [
        { name: 'name_1', key: { name: 1 } },
        { name: 'code_1', key: { code: 1 } },
      ],
    },
  },
  group: {
    // Written only by the write service of companies and places (`shared/legacy-write`, `$set` of the owned fields, plus insert and delete of
    // whole documents, decided in `doc/Tasks.md` 5.6) in a transaction with the copy in the common database; read by the tools (sync:copies,
    // profile:legacy). The application reads companies and places from the copies in the common database.
    companies: { ownership: 'legacy-write', ownedFields: COMPANIES_OWNED_FIELDS },
    places: { ownership: 'legacy-write', ownedFields: PLACES_OWNED_FIELDS },
    // The images of the media manager: the upload inserts whole documents (`FILES_OWNED_FIELDS`), the lists read them; the objects live in the storage bucket.
    files: { ownership: 'legacy-write', ownedFields: FILES_OWNED_FIELDS },
    // The departments of the group: those of a new customer (one per tax rate, inserted by the onboarding inside the transaction that creates the group) and the ones of the department routes (step C1).
    products_departments: { ownership: 'legacy-write', ownedFields: PRODUCTS_DEPARTMENTS_OWNED_FIELDS },
    // The e-mail templates of the group (step T2): created, changed and deleted by the template routes; also read to check the ids the reservations and the appointments of a place refer to.
    email_templates: { ownership: 'legacy-write', ownedFields: EMAIL_TEMPLATES_OWNED_FIELDS },
    // The products of the group (step C3): created, changed, trashed and deleted by the product routes; the prices also by the realignment of the tax copy; read to check what the catalogs refer to.
    products: { ownership: 'legacy-write', ownedFields: PRODUCTS_OWNED_FIELDS },
    // The product categories of the group (step C2): created, changed and deleted by the category routes; also read by the lookups, the catalogs and the catalog profile of the legacy tool.
    products_categories: { ownership: 'legacy-write', ownedFields: PRODUCTS_CATEGORIES_OWNED_FIELDS },
    // The brands and the groups of attributes of the catalog (step C1): created, changed and deleted by their routes; also read by the catalog profile of the legacy tool.
    products_brands: { ownership: 'legacy-write', ownedFields: PRODUCTS_BRANDS_OWNED_FIELDS },
    products_attributes: { ownership: 'legacy-write', ownedFields: PRODUCTS_ATTRIBUTES_OWNED_FIELDS },
    // The contacts of the group and their groups (step K1): created, changed, trashed and deleted by the contact routes; also read by the lookups, the products (the suppliers) and the catalogs (the promotions).
    contacts: { ownership: 'legacy-write', ownedFields: CONTACTS_OWNED_FIELDS },
    contacts_groups: { ownership: 'legacy-write', ownedFields: CONTACTS_GROUPS_OWNED_FIELDS },
    // The advanced loyalty cards and their history (step F1): created, changed and deleted (only without history) by the card routes; the movements are only inserted. Also read for the cards a contact shows and for the card types and points collections in use.
    fidelity_cards: { ownership: 'legacy-write', ownedFields: FIDELITY_CARDS_OWNED_FIELDS },
    fidelity_cards_movements: { ownership: 'legacy-write', ownedFields: FIDELITY_CARDS_MOVEMENTS_OWNED_FIELDS },
    // The sales (step V1 reads them, step VS4 writes them): the sales module inserts whole sales in the legacy shape and changes only the owned fields (`SALES_OWNED_FIELDS`, `floodCloud` included), and deletes a sale that is not fiscal; the legacy reads and writes the same documents. The unique partial index on `floodCloud.key` and the indexes of the reads (the purchases of a customer and the list) are created at run time (`modules/sales`), never declared here.
    sales: { ownership: 'legacy-write', ownedFields: SALES_OWNED_FIELDS },
    // The invoices of the sales (step VS5): the sales module inserts whole documents in the legacy shape (`DOCUMENTS_OWNED_FIELDS`) and sets `sendStatus` afterwards; the numbering service reads them for the highest number. No index is declared here (the numbering creates its two supporting ones at run time).
    documents: { ownership: 'legacy-write', ownedFields: DOCUMENTS_OWNED_FIELDS },
    // The closures, cash shifts and work shifts of the points of sale (step DOC10a): the legacy cloud inserts them whole when a closure or a shift ends; this backend reads them (backoffice pages) and writes them with the store key (`modules/store-pos-records`), in the same shape, with `floodCloud` for what it adds (the key of the request). The unique partial index on `floodCloud.key` and the supporting date index are created at run time (`modules/pos-records/pos-records.indexes.ts`), never declared here.
    pos_clousures: { ownership: 'legacy-write', ownedFields: POS_CLOSURES_OWNED_FIELDS },
    pos_shift: { ownership: 'legacy-write', ownedFields: POS_SHIFT_OWNED_FIELDS },
    pos_workshift: { ownership: 'legacy-write', ownedFields: POS_WORKSHIFT_OWNED_FIELDS },
    // The winnings of the games of the tobacconist (tobacco games and monopoly): owned and written by the legacy, only read by the statistics service. This backend never reads or writes it: it only creates, at run time, the non-unique index `{ placeId, date }` the statistics read it with (`modules/stats/stats.indexes.ts`, same exception as the sales and documents indexes).
    pos_gameswin: { ownership: 'legacy-read' },
    // The logs of the rooms (deleted products and tables, price and quantity changes): owned and written by the legacy, read by the statistics service (advanced report) and, read only, by the rooms log module (`modules/rooms-log`). This backend never writes it: it only creates, at run time, the non-unique index `{ placeId, date }` the report reads it with (`modules/stats/stats.indexes.ts`, same exception as `pos_gameswin`).
    logs_rooms: { ownership: 'legacy-read' },
    // The calendar and the appointments of the places (the calendar module): the legacy `ms-calendar-service` writes it and the legacy backoffice and point of sale read it; this backend reads and writes the same documents in the same shape (`CALENDAR_OWNED_FIELDS`). The supporting indexes are created at run time, never declared here.
    calendar: { ownership: 'legacy-write', ownedFields: CALENDAR_OWNED_FIELDS },
    // The locks of the bookings (the calendar module): one document per place and day, written only inside the transaction that checks and saves a booking, so two concurrent bookings of the same day conflict and the second runs again on the committed state. `{ _id: '<placeId>:<YYYY-MM-DD>', claims, updateDate }`, no index beyond `_id`.
    calendar_locks: { ownership: 'new' },
    // The state of the tables (step TV): one document per table with an open bill, the complete bill as the point of sale keeps it (`table.originalTable.roomId` and `.id` point at `places.rooms[].id` and `.tables[].id`), with `companyId` and `placeId`. It is the operative state of the open bills (and the backup the point of sale restores them from), distinct from `places.rooms[]`, which is the configuration of the rooms and of their tables. The legacy `sync-status` rewrites it; this backend reads it and deletes the documents of one place (step TV2), and writes it with the store key (step TV3, `modules/store-table-states`). No index is declared here: the unique partial one on `floodCloud.key` and the supporting one are created at run time and at the onboarding (decision 7 of step TV).
    rooms: { ownership: 'legacy-write', ownedFields: ROOMS_OWNED_FIELDS },
    // The orders of the integrations (step OI): the orders of delivery, take-away and self-ordering that the providers hand to the point of sale; the legacy `ms-integration-service` writes and removes them. The backoffice reads them; the store's server (store key) reads, creates or replaces, takes in charge and deletes the ones of its place. `requestRaw` is never read. No index is declared here: the unique partial one on `floodCloud.key` and the supporting one are created at run time and at the onboarding.
    integration_orders: { ownership: 'legacy-write', ownedFields: INTEGRATION_ORDERS_OWNED_FIELDS },
    // The table reservations (step PT): read by the backoffice and, with the store key, read and written by the point of sale (step PT2, `modules/store-table-reservations`) on the owned fields only; the booking providers are out of scope. The unique partial index on `floodCloud.key` and the two supporting ones are created at run time and at the onboarding, never declared here.
    table_reservation: { ownership: 'legacy-write', ownedFields: TABLE_RESERVATION_OWNED_FIELDS },
    // The warehouse movements (step VS1): written only by the repository of the stock service, which inserts whole documents in the legacy shape (never changes or deletes one: a reversal is a new movement), read by the contacts repository to refuse the deletion of a contact. The unique index of the origins is created at run time (`modules/stock/stock.indexes.ts`), never declared here.
    warehouse: { ownership: 'legacy-write', ownedFields: WAREHOUSE_OWNED_FIELDS },
    // The counters of the numbering of the fiscal documents (step VS3): a collection of this backend (the legacy does not know it), one document per company, series (`invoice`, `credit-note`, `delivery`, `estimate`, `proforma`, `customer-order`, `order`, `_sendProgressive`), sectional (`prefixSuffix`, `''` for none) and year, with `last`, `insertDate` and `updateDate`, written only by the repository of the numbering service. Its unique index on `{ companyId, series, prefixSuffix, year }` is created at run time (`modules/document-numbering/numbering.indexes.ts`) because group databases declare no indexes here. The same module creates two non-unique indexes on `documents` (the legacy owns it, and the only exception to "no index on it" decided by the user at step VS3): `{ companyId, type, prefixSuffix, number: -1 }` for the highest number of a series and `{ companyId, date: -1 }` for the highest `progressivo_invio` of a year; it only reads the documents.
    // The events of the stores (step OP1): the counter of each point of sale `{ _id: placeId, lastSeq }`, incremented in the transaction that records an event, and the registry `{ placeId, seq, type, resourceKind, resourceId, occurredAt }`, with no personal data. The unique index on `{ placeId, seq }` and the TTL one on `occurredAt` (14 days) are created at run time and at the onboarding (`modules/store-events/store-events.indexes.ts`), never declared here.
    store_event_counters: { ownership: 'new' },
    store_events: { ownership: 'new' },
    document_counters: { ownership: 'new' },
    // The payments of the tables from the platform integrators (step PG4): `table_payments` holds one document per payment (the hold, what the integrator collected, the outcome of the till), `table_bill_ledgers` one document `{ _id: '<placeId>|<tableId>|<billId>', v }` per bill that ever had one, incremented by every transaction that touches the payments of the bill (it serializes them). No personal data. Ours alone. Their indexes (the unique ones of the reference and of the provider reference, the ones of the open bill and of the reads by the last change) are created at run time (`modules/table-payments/table-payments.indexes.ts`), never declared here.
    table_payments: { ownership: 'new' },
    table_bill_ledgers: { ownership: 'new' },
    // The inventory sessions of the warehouse (step MG5), their counts (one document per counted product) and the resets of a storage (step MG6, the persistent job). Their indexes are created at run time by `modules/warehouse/warehouse-inventory.indexes.ts` and `warehouse-reset.indexes.ts`.
    warehouse_inventories: { ownership: 'new' },
    warehouse_inventory_counts: { ownership: 'new' },
    warehouse_storage_resets: { ownership: 'new' },
    // The tombstones of the sales deleted by the sales module (step VS4a): `{ key, saleId, deletedAt }`, one per `floodCloud.key` (`<placeId>|<timestampId>`), so a deleted quote is never made again by the till's offline queue. A collection of this backend; its unique index on `key` is created at run time with the one of the sales (`modules/sales/sales.key-index.ts`).
    sales_tombstones: { ownership: 'new' },
    // The CRM (step ST13c): the tags of the group, their assignments to customers (manual by hand, earned by the first read that finds an `earned` rule true) and the saved segments. Ours alone: written only by the CRM module; the statistics service only reads the assignments. Their unique indexes are created at run time (`modules/crm/crm.indexes.ts`), never declared here.
    crm_tags: { ownership: 'new' },
    crm_customer_tags: { ownership: 'new' },
    crm_segments: { ownership: 'new' },
    // The lock documents of the CRM (`{ _id, n }`): one per kind of definition (`tags`, `segments`, to check the caps without a race) and one per customer tagged by hand (to hold the cap of 50 manual tags without a race). A transaction touches the one it needs, so two of them on the same one conflict and the second runs again. Written only by the CRM repository; no index beyond `_id`.
    crm_locks: { ownership: 'new' },
    // The original files of the passive invoices (step DOC6): `{ _id, documentId, companyId, placeId, kind, sha256, size, content, uploadedBy, uploadedAt }`, one per passive invoice (raw bytes of the uploaded `.xml` or `.xml.p7m`, up to 5 MB). Ours alone: written and deleted only by the passive invoices module together with the document; its unique index on `documentId` is created at run time (`modules/documents/documents.indexes.ts`).
    passive_invoice_files: { ownership: 'new' },
  },
  // The legacy send queue (`<prefix><env>_queue`, step 9-ter/3): read by the error documents repository through `Databases.queue()` (reads only) and, from step VS5, written through `Databases.queueInbox()`, which inserts the record of an invoice (once, with
  // the `_id` of its document) and, from step DOC4c, takes one out when the consumer does not hold it (`withdraw`). The consumer is the e-invoicing worker (and, until it replaces it, the legacy `CronEngine`). No index: this backend never creates anything in that database.
  queue: {
    documents: { ownership: 'legacy-write', ownedFields: QUEUE_DOCUMENTS_OWNED_FIELDS },
  },
  // The fLite accounts (`<prefix><env>_flite_common`, fLite module): shared with the legacy fLite server, which the fLite app keeps using to log in, so the documents keep the legacy shape and only the fields of `FLITE_ACCOUNTS_OWNED_FIELDS` are
  // written. Reached only through `Databases.flite()`. No index: this backend never creates anything in that database (the uniqueness of the e-mail and of the VAT number is kept by the service, inside a transaction).
  flite: {
    accounts: { ownership: 'legacy-write', ownedFields: FLITE_ACCOUNTS_OWNED_FIELDS },
  },
} as const satisfies CollectionRegistry;

/**
 * Checks a registry against the coexistence rules.
 *
 * - `legacy-write` needs a non-empty `ownedFields`; the other kinds must not declare it.
 * - Legacy collections cannot have unique or TTL indexes.
 * - Every index has a non-empty explicit name.
 * - The `queue` database (legacy send queue) and the `flite` database (the fLite accounts) hold `legacy-read` collections, or `legacy-write` ones with their `ownedFields`, with no index.
 * - `mirror` collections live in the common database only, take no `ownedFields` and only non-unique,
 *   non-TTL indexes: a copy must always be writable and never expire.
 *
 * @param registry Registry to validate (the real one by default).
 * @throws {Error} Listing every violation, as `<database>.<collection>: <reason>`.
 */
export function validateRegistry(registry: CollectionRegistry = COLLECTIONS): void {
  const problems: string[] = [];
  for (const database of ['queue', 'flite'] as const) {
    for (const [name, spec] of Object.entries(registry[database] ?? {})) {
      const written = spec.ownership === 'legacy-write' && spec.ownedFields !== undefined && spec.ownedFields.length > 0;
      if ((spec.ownership !== 'legacy-read' && !written) || (spec.ownership === 'legacy-read' && spec.ownedFields !== undefined) || spec.indexes !== undefined) {
        problems.push(`${database}.${name}: a database shared with a legacy service is legacy-read, or legacy-write with the fields it owns, and has no index`);
      }
    }
  }
  for (const kind of ['common', 'group'] as const) {
    for (const [name, spec] of Object.entries(registry[kind])) {
      const where = `${kind}.${name}`;
      const owned = spec.ownedFields;
      if (spec.ownership === 'legacy-write') {
        if (owned === undefined || owned.length === 0) {
          problems.push(`${where}: legacy-write requires a non-empty ownedFields`);
        }
      } else if (owned !== undefined) {
        problems.push(`${where}: ownedFields is allowed only on legacy-write`);
      }
      if (spec.ownership === 'mirror' && kind !== 'common') {
        problems.push(`${where}: a mirror collection must live in the common database`);
      }
      for (const index of spec.indexes ?? []) {
        if (index.name.trim() === '') {
          problems.push(`${where}: every index needs an explicit name`);
        }
        if (spec.ownership !== 'new' && (index.unique === true || index.expireAfterSeconds !== undefined)) {
          problems.push(
            spec.ownership === 'mirror'
              ? `${where}: unique and TTL indexes are forbidden on mirror collections (${index.name})`
              : `${where}: unique and TTL indexes are forbidden on legacy collections (${index.name})`,
          );
        }
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`Invalid collection registry:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
  }
}

/**
 * All registered collection names, for every database kind.
 *
 * @param registry Registry to read (the real one by default).
 * @returns Names without duplicates.
 */
export function registeredCollectionNames(registry: CollectionRegistry = COLLECTIONS): ReadonlySet<string> {
  return new Set([...Object.keys(registry.common), ...Object.keys(registry.group), ...Object.keys(registry.queue ?? {}), ...Object.keys(registry.flite ?? {})]);
}
