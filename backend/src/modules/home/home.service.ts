import type { Document, Filter, ObjectId } from 'mongodb';
import { ObjectId as ObjectIdValue } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { MirrorListGroups } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { companiesScopeFilter, groupsScopeFilter, placesScopeFilter, usersScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';
import { categoriesVisibleTo } from '../product-categories/categories.availability.ts';
import { familyFilter } from '../products/products.family.ts';
import { dealerFilter } from '../flite/flite.scope.ts';
import { groupUsersScope } from '../users/users.scope.ts';
import type { HomeRepository } from './home.repository.ts';

/** The largest exact count of the products and of the contacts of a group: above it the counter says so (`capped`). */
export const GROUP_COUNT_CAP = 100_000;

/** What `GET /v1/home/counters` answers: the size of the perimeter of the caller. `dealers` is `null` for a dealer. */
export interface HomeCounters {
  /** The groups in use (not in the trash), the demo ones included. */
  readonly groups: number;
  readonly demoGroups: number;
  readonly companies: number;
  readonly places: number;
  readonly users: number;
  readonly fliteAccounts: number;
  readonly dealers: number | null;
}

/** The names of the counters of a group that can be capped. */
export type CappedCounter = 'products' | 'contacts';

/** What `GET /v1/groups/{groupId}/counters` answers: a counter is `null` when the caller may not read the matching list. */
export interface GroupCounters {
  readonly companies: number | null;
  readonly places: number | null;
  readonly users: number | null;
  readonly products: number | null;
  readonly contacts: number | null;
  /** The counters that reached {@link GROUP_COUNT_CAP}: their value is the cap, not the count. */
  readonly capped: readonly CappedCounter[];
}

/** The counters of the home page. */
export interface HomeService {
  /**
   * The size of the perimeter of the platform administrator (everything) or of a dealer (his groups, as `GET /groups` shows them, and his fLite accounts). Every counter equals the number of rows of its list with no filter, except that the companies,
   * the places and the users are the ones of the groups in use. Everything is read with a time limit.
   *
   * @param principal The authenticated caller (the route requires `groups:read`).
   * @throws {AppError} `FORBIDDEN` for a caller who is neither the platform administrator nor a dealer; `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  counters(principal: AuthPrincipal): Promise<HomeCounters>;
  /**
   * The size of one group as the caller sees it: each counter is the number of rows its list shows him with no filter (the same perimeter of company, place and category), or `null` when he lacks the permission to read that list. The products
   * and the contacts are counted up to {@link GROUP_COUNT_CAP}.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
   */
  groupCounters(principal: AuthPrincipal, access: GroupAccess): Promise<GroupCounters>;
}

const NOT_TRASHED: Filter<Document> = { trash: { $ne: true } };

/**
 * Builds the service of the counters of the home page.
 *
 * @param repository The repository.
 */
export function createHomeService(repository: HomeRepository): HomeService {
  return {
    counters: async (principal) => {
      const { scope } = principal;
      if (scope.kind !== 'platform' && scope.kind !== 'dealer') {
        throw new AppError('FORBIDDEN');
      }
      const platform = scope.kind === 'platform';
      // A dealer is shown the groups in use of his scope, as the list does (it adds the state to the perimeter); the platform administrator every group that is not in the trash.
      const inUse: Filter<Document> = withScope(groupsScopeFilter(scope), { $and: [NOT_TRASHED, ...(platform ? [] : [{ status: true }])] });
      const ids: ObjectId[] = platform ? [] : [...scope.groupIds].map((hex) => ObjectIdValue.createFromHexString(hex));
      // The platform reads every group but the ones in the trash; a dealer exactly his own (none: nothing to read).
      const trashed = platform ? await repository.trashedGroupIds() : [];
      const groups: MirrorListGroups = platform ? { kind: 'all' } : { kind: 'include', ids };
      const none = !platform && ids.length === 0;
      const copies = (name: 'companies' | 'places'): Promise<number> => (none ? Promise.resolve(0) : repository.countCopies(name, groups, trashed, NOT_TRASHED));
      const usersFilter = withScope(usersScopeFilter(principal), { $and: [NOT_TRASHED, { groupId: { $type: 'objectId' } }, ...(trashed.length === 0 ? [] : [{ groupId: { $nin: trashed } }])] });
      const [groupCount, demoGroups, companies, places, users, fliteAccounts, dealers] = await Promise.all([
        repository.countGroups(inUse),
        repository.countGroups({ $and: [inUse, { demo: true }] }),
        copies('companies'),
        copies('places'),
        repository.countUsers(usersFilter),
        repository.countFlite(platform ? {} : dealerFilter({ kind: 'dealer', id: principal.userId })),
        platform ? repository.countDealers() : Promise.resolve(null),
      ]);
      return { groups: groupCount, demoGroups, companies, places, users, fliteAccounts, dealers };
    },

    groupCounters: async (principal, access) => {
      const { scope } = principal;
      const allowed = (permission: Parameters<typeof hasPermission>[1]): boolean => hasPermission(principal, permission);
      const [companies, places, users, products, contacts] = await Promise.all([
        allowed('companies:read') ? repository.countGroupCopies(principal, access, 'companies', withScope(companiesScopeFilter(scope), NOT_TRASHED)) : null,
        allowed('places:read') ? repository.countGroupCopies(principal, access, 'places', withScope(placesScopeFilter(scope), NOT_TRASHED)) : null,
        allowed('users:read') ? repository.countUsers(withScope(groupUsersScope(principal, access.groupId), NOT_TRASHED)) : null,
        allowed('products:read') ? repository.countGroupDocuments(principal, access, 'products', withScope(categoriesVisibleTo(principal), { $and: [familyFilter('products'), NOT_TRASHED] }), GROUP_COUNT_CAP) : null,
        allowed('contacts:read') ? repository.countGroupDocuments(principal, access, 'contacts', NOT_TRASHED, GROUP_COUNT_CAP) : null,
      ]);
      const capped: CappedCounter[] = [];
      const clamp = (name: CappedCounter, value: number | null): number | null => {
        if (value !== null && value > GROUP_COUNT_CAP) {
          capped.push(name);
          return GROUP_COUNT_CAP;
        }
        return value;
      };
      return { companies, places, users, products: clamp('products', products), contacts: clamp('contacts', contacts), capped };
    },
  };
}
