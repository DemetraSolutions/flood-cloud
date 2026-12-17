import type { ObjectId } from 'mongodb';
import type { Currency } from './catalogs/currencies.ts';
import type { FidelityCardRule } from './catalogs/fidelity-card-rules.ts';
import type { MeasureUnit } from './catalogs/measure-units.ts';
import type { PriceList } from './catalogs/price-lists.ts';
import type { Tax } from './catalogs/taxes.ts';
import type { WarehouseRule } from './catalogs/warehouse-rules.ts';
import type { FeatureFlags } from './features.ts';

/** The integration providers a group can switch on. A provider found in a document and not in this list is kept in the database and never shown. */
export const PROVIDERS = Object.freeze(['yellgo', 'leggimenu', 'plateform', 'cooperto', 'qodeup', 'statmanager'] as const);

/** An integration provider of a group. */
export type Provider = (typeof PROVIDERS)[number];

/** The state of one integration: whether it is on and whether a key is set. The key itself is set-only: it is never read into the model. */
export interface IntegrationState {
  readonly enabled: boolean;
  readonly apiKeySet: boolean;
}

/** The catalogs of the group form (price lists, taxes, currencies, measure units, warehouse rules and loyalty rules), as the detail shows them. */
export interface GroupCatalogs {
  readonly priceLists: readonly PriceList[];
  readonly taxes: readonly Tax[];
  readonly currencies: readonly Currency[];
  readonly measureUnits: readonly MeasureUnit[];
  readonly warehouseRules: readonly WarehouseRule[];
  readonly fidelityCardRules: readonly FidelityCardRule[];
}

/** The integrations of a group, every provider present. */
export type IntegrationFlags = Readonly<Record<Provider, IntegrationState>>;

/** A time slot of the statistics, whole hours from `00:00` to `24:00`. */
export interface StatsTimeSlot {
  /** Start, `HH:00`, from `00:00` to `23:00`. */
  readonly from: string;
  /** End, `HH:00`, from `01:00` to `24:00`. */
  readonly to: string;
}

/** Fewest months of the profiling window of the CRM (`StatsSettings.crmProfilingMonths`). */
export const CRM_PROFILING_MONTHS_MIN = 1;
/** Most months of the profiling window of the CRM. */
export const CRM_PROFILING_MONTHS_MAX = 36;
/** Months of the profiling window of a group that has not chosen one. */
export const CRM_PROFILING_MONTHS_DEFAULT = 12;

/** The settings of the statistics of a group. */
export interface StatsSettings {
  /** Opening time of the business day, `HH:mm`, or `null` when not set. */
  readonly openingTime: string | null;
  /** Whether the statistics group products into their categories. */
  readonly compressProductsCategories: boolean;
  readonly timeSlots: readonly StatsTimeSlot[];
  /**
   * Months of the profiling window of the CRM (1 to 36, {@link CRM_PROFILING_MONTHS_DEFAULT} when the group has not chosen one): the per-person outputs of the CRM (segments, habits, favourite products, margin per customer, the facts of the directory) use only the sales of the window that ends
   * at the end of the period asked for. Stored in `settings.stats.crmProfilingMonths`, a key the legacy does not know.
   */
  readonly crmProfilingMonths: number;
}

/**
 * The public API of a group (`doc/Security-Model.md` section 6), set by the PSA alone: the switch (off: no key of the group works) and the limits the new keys of the group start with. A group that
 * has none stored is off, with the platform defaults of the configuration.
 */
export interface PublicApiSettings {
  readonly enabled: boolean;
  /** Requests per minute a new key gets. */
  readonly defaultRateLimitPerMinute: number;
  /** Requests per UTC day a new key gets. */
  readonly defaultDailyQuota: number;
  /** Requests per minute all the keys of the group may make together. */
  readonly groupRateLimitPerMinute: number;
  /** Requests per UTC day all the keys of the group may make together. */
  readonly groupDailyQuota: number;
}

/** Whether a group is in service: a suspended group is refused to everybody but the PSA. */
export type GroupStatus = 'active' | 'suspended';

/** A group (a client of the platform) as the domain sees it, translated from the legacy document. */
export interface Group {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  /** Id of the dealer's `D` user, `null` when the group has no dealer. */
  readonly dealerId: string | null;
  readonly status: GroupStatus;
  readonly trashed: boolean;
  /** When the group went to the trash; `null` when it is not there, or the legacy trashed it (informational only). */
  readonly trashedAt: Date | null;
  readonly demo: boolean;
  readonly features: FeatureFlags;
  /** ISO 639-1 codes. */
  readonly languages: readonly string[];
  readonly statsSettings: StatsSettings;
  readonly integrations: IntegrationFlags;
  readonly publicApi: PublicApiSettings;
  readonly catalogs: GroupCatalogs;
  /** The cluster that holds the data of the group (only its id); `null` means the default cluster. */
  readonly dataCluster: string | null;
  readonly createdAt: Date | null;
  readonly updatedAt: Date | null;
}

/** What `/v1/groups/{groupId}` returns. `dataCluster` is present only for a PSA. */
export interface GroupResponse extends GroupCatalogs {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly dealerId: string | null;
  readonly status: GroupStatus;
  readonly trashed: boolean;
  /** When the group went to the trash (ISO 8601), `null` when unknown. */
  readonly trashedAt: string | null;
  readonly demo: boolean;
  readonly features: FeatureFlags;
  readonly languages: readonly string[];
  readonly statsSettings: StatsSettings;
  readonly integrations: IntegrationFlags;
  /** The public API of the group; present only for a PSA and a dealer. */
  readonly publicApi?: PublicApiSettings;
  readonly dataCluster?: string | null;
  readonly createdAt: string | null;
  readonly updatedAt: string | null;
}

/** What is wrong with a legacy group document, found while reading it (the read itself never fails). */
export type GroupAnomalyKind = 'invalidType' | 'invalidReference' | 'invalidLanguage' | 'invalidTimeSlot' | 'invalidTime' | 'invalidElement' | 'invalidValue' | 'overLimit';

/** One anomaly of a legacy group document. */
export interface GroupAnomaly {
  readonly kind: GroupAnomalyKind;
  /** Legacy field concerned. */
  readonly field: string;
}

/** What `GET /v1/groups/{groupId}/integrations/{provider}/key` returns: the key in clear, or `null` when the integration has none (or a stored value that is not a valid key). */
export interface IntegrationKeyResponse {
  readonly provider: Provider;
  readonly apiKey: string | null;
}

/** A group with the problems of its stored document, to be logged by the caller. */
export interface MappedGroup {
  readonly group: Group;
  readonly anomalies: readonly GroupAnomaly[];
}

/**
 * A document of `<env>_common.groups` as the legacy platform writes it. Every field except `_id` is optional
 * and of unknown type because production data is irregular. Only the fields the domain maps are listed; the
 * others (`apiKey`, `databaseHost`, `filesHost`, `type`, `plan`, `expirationDate`, `places`, the data of the loyalty and
 * product catalogs…) are in the documents and are never read. The catalogs of the group form are read by their own
 * mappers; `apiKeySet` is computed by the database (whether each integration key is set), so no key is ever loaded.
 */
export type LegacyGroupDocument = {
  readonly _id: ObjectId;
  readonly name?: unknown;
  readonly description?: unknown;
  readonly dealerId?: unknown;
  readonly status?: unknown;
  readonly trash?: unknown;
  readonly trashDate?: unknown;
  readonly demo?: unknown;
  readonly settings?: unknown;
  readonly publicApi?: unknown;
  readonly apiKeySet?: unknown;
  readonly priceLists?: unknown;
  readonly taxes?: unknown;
  readonly currencies?: unknown;
  readonly measureUnits?: unknown;
  readonly warehouseRules?: unknown;
  readonly fidelityCardRules?: unknown;
  readonly dataCluster?: unknown;
  readonly insertDate?: unknown;
  readonly updateDate?: unknown;
};

/** The changes of a group the backend can write; an absent field is left alone. */
export interface GroupChanges {
  readonly name?: string;
  readonly description?: string | null;
  readonly features?: Readonly<Partial<Record<keyof FeatureFlags, boolean>>>;
  /** `enabled` to turn the integration on or off; `apiKey` to set its key (`null` removes it). The key is never read back. */
  readonly integrations?: Readonly<Partial<Record<Provider, { readonly enabled?: boolean; readonly apiKey?: string | null }>>>;
  readonly languages?: readonly string[];
  readonly statsSettings?: {
    readonly openingTime?: string | null;
    readonly compressProductsCategories?: boolean;
    readonly timeSlots?: readonly StatsTimeSlot[];
    readonly crmProfilingMonths?: number;
  };
  readonly demo?: boolean;
  /** The public API settings that change; the PSA alone may send them. */
  readonly publicApi?: Readonly<Partial<PublicApiSettings>>;
  readonly status?: GroupStatus;
  readonly trashed?: boolean;
}

/** An update of a legacy group document: `$set` of owned fields only. */
export interface LegacyGroupUpdate {
  readonly $set: Readonly<Record<string, unknown>>;
  /**
   * Owned paths that must still hold no key (absent, `null`, empty or not a text) for the update to apply: the integration keys the server generated are written only if nobody wrote one since
   * the group was read, so two concurrent requests never leave two different keys behind.
   */
  readonly requireAbsent?: readonly string[];
  /**
   * Owned key paths that must still hold a key (a non-empty text) for the update to apply: an integration switched on without generating a key relies on the key it had when the group was read, so a
   * request that removes it meanwhile never leaves an integration on without a key.
   */
  readonly requirePresent?: readonly string[];
  /**
   * Owned status paths that must not be on (`true`) for the update to apply: a key removed from an integration that is off, without generating another, relies on the integration still being off, so a request that
   * switches it on meanwhile never leaves an integration on without a key.
   */
  readonly requireOff?: readonly string[];
  /**
   * Owned feature paths and the values the update was decided on (`true` is exactly `true`, `false` is anything else): the switch of `stockTracking` and `warehouse` is checked against the state it read, so a
   * request that changed one of them meanwhile makes this one fail (`flagsChanged`) and never leaves `stockTracking` on without `warehouse`.
   */
  readonly requireFlags?: Readonly<Record<string, boolean>>;
  /** Owned fields to remove (`trashDate` when the group is restored). */
  readonly $unset?: Readonly<Record<string, ''>>;
}
