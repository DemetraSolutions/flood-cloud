import type { ObjectId } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { StockService } from '../stock/stock.service.ts';
import { setupPlaceOf, setupRulesOf } from './warehouse-setup.mapper.ts';
import type { WarehouseSetup } from './warehouse-setup.mapper.ts';
import type { WarehouseSetupRepository } from './warehouse-setup.repository.ts';

/** The most points of sale the setup shows; a group that has more is answered with `422` (`places` `tooMany`) instead of a partial list. */
export const SETUP_MAX_PLACES = 500;

/** What the form of a movement of the warehouse needs, and the name of the author of a movement. */
export interface WarehouseSetupService {
  /**
   * The rules of the group and the points of sale inside the perimeter of the caller with their company and storages.
   *
   * @param principal The authenticated caller (a company administrator sees his company, a place administrator his points of sale).
   * @param access The verified group access.
   * @throws {AppError} `VALIDATION_ERROR` (`places` `tooMany`) when the perimeter has more than {@link SETUP_MAX_PLACES} points of sale; `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  setup(principal: AuthPrincipal, access: GroupAccess): Promise<WarehouseSetup>;
}

/** Collaborators of {@link createWarehouseSetupService}. */
export interface WarehouseSetupDeps {
  readonly repository: Pick<WarehouseSetupRepository, 'findPlaces' | 'companyNames'>;
  /** The rules of the group. */
  readonly stock: Pick<StockService, 'setup'>;
}

/**
 * Builds the service of the setup of the warehouse.
 *
 * @param deps The collaborators.
 */
export function createWarehouseSetupService(deps: WarehouseSetupDeps): WarehouseSetupService {
  return {
    setup: async (principal, access) => {
      const [{ rules }, stored] = await Promise.all([deps.stock.setup(principal, access), deps.repository.findPlaces(principal, access, SETUP_MAX_PLACES + 1)]);
      if (stored.length > SETUP_MAX_PLACES) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'places', issue: 'tooMany' }] });
      }
      const companyIds = [...new Map(stored.flatMap((place) => (place['companyId'] === undefined ? [] : [[String(place['companyId']), place['companyId'] as ObjectId] as const]))).values()];
      const names = await deps.repository.companyNames(principal, access, companyIds);
      return { rules: setupRulesOf(rules), places: stored.flatMap((place) => setupPlaceOf(place, names)) };
    },
  };
}
