import type { ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { ProductTrackingIndexGuard } from '../products/products.indexes.ts';
import type { ProductsRepository } from '../products/products.repository.ts';
import { MAX_KEY_SUMMARY_PLACES } from '../store-keys/store-keys.repository.ts';
import type { StoreKeysRepository } from '../store-keys/store-keys.repository.ts';

/** Most place ids a refusal of the activation of the stock tracking names (`details` of the `409`). */
export const MAX_REPORTED_PLACES = 50;

/** What the check of the places of a group for the activation of the stock tracking found. */
export interface PlacesWithoutKey {
  /** The places, not in the trash, without an active store key: at most {@link MAX_REPORTED_PLACES}. */
  readonly placeIds: readonly ObjectId[];
  /** Whether the group has more places than one bounded read can check (the activation is refused as if some had no key). */
  readonly tooMany: boolean;
}

/** The two reads the feature `stockTracking` of a group is switched with (D-42, decision 1). */
export interface StockTrackingGuard {
  /**
   * The places of the group that are not in the trash and have no active store key. A group with more places than {@link MAX_KEY_SUMMARY_PLACES} is not checked at all (`tooMany`): the read is never unbounded.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   */
  placesWithoutKey(principal: AuthPrincipal, access: GroupAccess): Promise<PlacesWithoutKey>;
  /**
   * Whether any product of the group, the ones in the trash included, has a tracking of lots or serial numbers (`tracking` stored).
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   */
  hasTrackedProducts(principal: AuthPrincipal, access: GroupAccess): Promise<boolean>;
  /**
   * Starts the creation of the indexes of the tracked products of the group (`lots.expiry`, `serials.number`, `tracking`; idempotent, non-unique, partial) when the feature is switched on. It never waits for the creation and never rejects: the request that switches the feature goes on.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   */
  ensureIndexes(principal: AuthPrincipal, access: GroupAccess): void;
}

/** Collaborators of {@link createStockTrackingGuard}. */
export interface StockTrackingGuardDeps {
  readonly databases: Databases;
  readonly storeKeys: Pick<StoreKeysRepository, 'summariesOfPlaces'>;
  readonly products: Pick<ProductsRepository, 'hasTracked'>;
  /** The guard of the indexes of the tracked products of a group. */
  readonly indexes: ProductTrackingIndexGuard;
}

/**
 * Builds the reads behind the activation and the deactivation of the stock tracking of a group. Both are bounded (a limit and `maxTimeMS`) and open the data of the group from the verified access only.
 *
 * @param deps The database accessor, the store keys repository and the products repository.
 */
export function createStockTrackingGuard(deps: StockTrackingGuardDeps): StockTrackingGuard {
  return {
    placesWithoutKey: async (principal, access) => {
      const places = await groupMirror(principal, access, deps.databases, 'places').find({ trash: { $ne: true } }, { projection: { _id: 1 }, sort: { _id: 1 }, limit: MAX_KEY_SUMMARY_PLACES + 1 });
      if (places.length > MAX_KEY_SUMMARY_PLACES) {
        return { placeIds: [], tooMany: true };
      }
      const ids = places.map((place) => place['_id'] as ObjectId);
      const keyed = new Set((ids.length === 0 ? [] : await deps.storeKeys.summariesOfPlaces([access.groupId], ids)).map((summary) => summary.placeId.toHexString()));
      return { placeIds: ids.filter((id) => !keyed.has(id.toHexString())).slice(0, MAX_REPORTED_PLACES), tooMany: false };
    },

    hasTrackedProducts: (principal, access) => deps.products.hasTracked(principal, access),

    ensureIndexes: (principal, access) => {
      void deps.indexes.ensure(principal, access);
    },
  };
}
