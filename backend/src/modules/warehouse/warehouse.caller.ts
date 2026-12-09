import type { StockActor } from '../stock/stock.service.ts';
import type { StoreCaller } from '../product-catalog/caller.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';

/**
 * Whoever writes or reads the movements of the warehouse: a backoffice user, or the server of a point of sale with its store key (step MG8, `doc/Store-API.md`). Both carry the perimeter the server computed (`scope`); the activity log and the author of a movement are told apart
 * by {@link stockActorOf} and `actorOfCaller`.
 */
export type WarehouseCaller = AuthPrincipal | StoreCaller;

/**
 * The author a movement is written with: the user for a backoffice caller; for a store the operator that was verified on the request (`null` when a read has none) and the id of the store key, so a movement of a till is always traceable to the key that wrote it.
 *
 * @param caller The caller of the write.
 * @returns The actor of the stock service.
 */
export function stockActorOf(caller: WarehouseCaller): StockActor {
  return 'userId' in caller ? { userId: caller.userId } : { userId: caller.operator?.id ?? null, storeKeyId: caller.keyId };
}
