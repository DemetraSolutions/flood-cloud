import type { Document, Filter, ObjectId } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { LIST_MAX_TIME_MS, listPipeline, listSearch, pageOf } from '../../shared/http/list.ts';
import type { ListPage, ListParams } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { containsText, equalsText, runSearchPlan, SEARCH_MAX_TIME_MS, searchPlan, textField } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { readCrossGroupDocuments, readCrossGroupPage } from '../../shared/security/scope/cross-group.ts';
import type { CrossGroupFilters, CrossGroupPage } from '../../shared/security/scope/cross-group.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { companiesScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';
import type { CatalogsRepository } from '../groups/catalogs/catalogs.repository.ts';
import { currencies } from '../groups/catalogs/currencies.ts';
import { newElementId } from '../groups/catalogs/kit.ts';
import { priceLists } from '../groups/catalogs/price-lists.ts';
import { productFavorites } from '../groups/catalogs/product-favorites.ts';
import { taxes } from '../groups/catalogs/taxes.ts';
import { COMPANIES_LIST } from './companies.list.ts';
import { COMPANY_SUMMARY_PROJECTION } from './company.mapper.ts';

/** A country of the common database: its code and, when it lists areas, their codes. */
export interface Country {
  readonly code: string;
  /** The codes of the areas (provinces) of the country, `null` when the country lists none. */
  readonly areas: ReadonlySet<string> | null;
}

/** What a group offers to its companies and places: the codes of its currencies, the ids of its enabled price lists and of its tax rates, and its lists of favorite products (id and name). */
export interface GroupLists {
  readonly currencies: ReadonlySet<string>;
  readonly priceLists: ReadonlySet<string>;
  readonly taxes: ReadonlySet<string>;
  readonly favorites: ReadonlyMap<string, string>;
}

/** The reads of the company routes that are not the company itself: the compact list (from the copies), the countries, the dealers and the lists of the group. */
export interface CompaniesRepository {
  /**
   * A page of the `companies` of a verified group (read from the copies in `common.companies`), inside the caller's perimeter.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param filter Resource filter of the request.
   * @param params Validated list parameters.
   */
  list(principal: AuthPrincipal, access: GroupAccess, filter: Filter<Document>, params: ListParams): Promise<ListPage>;
  /**
   * A page of the companies of every group of the caller's perimeter (read from the copies in `common.companies`), with the names of the groups of the page: the platform reads every group,
   * a dealer his groups.
   *
   * @param principal The authenticated caller (the platform or a dealer).
   * @param groups The group filters of the request.
   * @param filter Resource filter of the request.
   * @param params Validated list parameters.
   * @throws {AppError} `FORBIDDEN` for any other caller, `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  listAll(principal: AuthPrincipal, groups: CrossGroupFilters, filter: Filter<Document>, params: ListParams): Promise<CrossGroupPage>;
  /**
   * The ids of the companies of a verified group that are in the trash, inside the caller's perimeter, in `_id` order (a stable order, so a bulk operation that repeats finds the
   * next ones), at most `limit`.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param limit Most ids returned (a positive integer).
   * @param after Only the ids greater than this one (the cursor of a repeated call), `null` for the first call.
   */
  trashedIds(principal: AuthPrincipal, access: GroupAccess, limit: number, after: ObjectId | null): Promise<ObjectId[]>;
  /**
   * How many companies of a verified group are in the trash, inside the caller's perimeter.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   */
  countTrashed(principal: AuthPrincipal, access: GroupAccess): Promise<number>;
  /**
   * A country of `common.countries` by its code.
   *
   * @param code ISO 3166-1 alpha-2 code.
   * @returns The country, or `null` when the collection has none with that code.
   */
  findCountry(code: string): Promise<Country | null>;
  /**
   * Whether a user is a dealer (role `D`) that is active and not in the trash.
   *
   * @param userId Id of the user.
   */
  isDealer(userId: ObjectId): Promise<boolean>;
  /**
   * The active dealers (role `D`, enabled, not in the trash) with the label to show: the business name of his registry record, else his name. At most {@link MAX_DEALERS}, sorted by label.
   *
   * @param only Limits the result to one dealer (a dealer lists himself); `null` for all.
   */
  listDealers(only: ObjectId | null): Promise<ReadonlyArray<{ readonly id: string; readonly label: string }>>;
  /**
   * The currencies, the enabled price lists, the tax rates and the favorites lists of a group, read through the catalogs of the group document.
   *
   * @param groupId Id of the group (from a verified access).
   * @returns The lists, or `null` when the group does not exist.
   */
  groupLists(groupId: ObjectId): Promise<GroupLists | null>;
}

/** Most dealers listed for the hub choice. */
export const MAX_DEALERS = 500;

/** The read of the global search over the companies: the only thing the search module asks of them, kept apart from the routes' reads. */
export interface CompaniesSearchRepository {
  /**
   * The compact read of the global search over the companies of a verified group: the ones not in the trash inside the caller's perimeter whose VAT number is exactly the text, and the ones whose name contains it
   * (at most six of each, `name` and `code` only), within the time limit of the search.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param text The searched text, trimmed.
   * @throws {Error} A read that exceeds its time limit fails with MongoDB's `MaxTimeMSExpired`.
   */
  search(principal: AuthPrincipal, access: GroupAccess, text: string): Promise<SearchRead>;
  /**
   * The same read over the companies of every group of the caller's perimeter (each document carries `groupId`): the platform reads every group, a dealer his groups.
   *
   * @param principal The authenticated caller (the platform or a dealer).
   * @param text The searched text, trimmed.
   * @throws {AppError} `FORBIDDEN` for any other caller, `SERVICE_UNAVAILABLE` when the read exceeds its time limit.
   */
  searchAll(principal: AuthPrincipal, text: string): Promise<SearchRead>;
}

/**
 * Builds the repository of the company routes.
 *
 * @param databases Database accessor.
 * @param catalogs Reads the containers of the group document.
 */
export function createCompaniesRepository(databases: Databases, catalogs: Pick<CatalogsRepository, 'read'>): CompaniesRepository & CompaniesSearchRepository {
  /** How the companies are searched: the VAT number exactly, the name by containing, the same perimeter and trash as the list. */
  const searchPlanOf = (principal: AuthPrincipal, text: string, projection: Readonly<Record<string, 1>>) =>
    searchPlan(text, {
      visible: withScope(companiesScopeFilter(principal.scope), { trash: { $ne: true } }),
      exact: equalsText('code', text),
      name: containsText('name', text),
      title: textField('name'),
      prefixes: [textField('name')],
      projection,
    });
  return {
    list: async (principal, access, filter, params) =>
      pageOf(
        await groupMirror(principal, access, databases, 'companies').aggregate(
          listPipeline(withScope(companiesScopeFilter(principal.scope), { $and: [filter, listSearch(params, COMPANIES_LIST)] }), params, COMPANIES_LIST, COMPANY_SUMMARY_PROJECTION),
        ),
        params,
      ),

    listAll: (principal, groups, filter, params) => readCrossGroupPage(databases, principal, { name: 'companies', config: COMPANIES_LIST, projection: COMPANY_SUMMARY_PROJECTION }, groups, filter, params),

    search: (principal, access, text) => {
      const mirror = groupMirror(principal, access, databases, 'companies');
      return runSearchPlan(searchPlanOf(principal, text, { name: 1, code: 1 }), (pipeline) => mirror.aggregate(pipeline, SEARCH_MAX_TIME_MS));
    },

    searchAll: (principal, text) =>
      runSearchPlan(searchPlanOf(principal, text, { name: 1, code: 1, groupId: 1 }), (pipeline) => readCrossGroupDocuments(databases, principal, 'companies', pipeline, SEARCH_MAX_TIME_MS)),

    trashedIds: async (principal, access, limit, after) =>
      (await groupMirror(principal, access, databases, 'companies').find(withScope(companiesScopeFilter(principal.scope), { trash: true, ...(after === null ? {} : { _id: { $gt: after } }) }), { projection: { _id: 1 }, sort: { _id: 1 }, limit })).map((document) => document['_id'] as ObjectId),

    countTrashed: (principal, access) => groupMirror(principal, access, databases, 'companies').countDocuments(withScope(companiesScopeFilter(principal.scope), { trash: true })),

    findCountry: async (code) => {
      const country = await databases.common().collection('countries').findOne({ code }, { projection: { code: 1, areas: 1 }, maxTimeMS: LIST_MAX_TIME_MS });
      if (country === null) {
        return null;
      }
      const areas: unknown = country['areas'];
      const codes = (Array.isArray(areas) ? areas : []).flatMap((area: unknown) => {
        const areaCode = (area as { code?: unknown } | null)?.code;
        return typeof areaCode === 'string' ? [areaCode] : [];
      });
      return { code, areas: codes.length === 0 ? null : new Set(codes) };
    },

    isDealer: async (userId) =>
      (await databases.common().collection('users').findOne({ _id: userId, role: 'D', status: true, trash: { $ne: true } }, { projection: { _id: 1 }, maxTimeMS: LIST_MAX_TIME_MS })) !== null,

    listDealers: async (only) => {
      const users = await databases
        .common()
        .collection('users')
        .find({ role: 'D', status: true, trash: { $ne: true }, ...(only === null ? {} : { _id: only }) }, { projection: { name: 1, surname: 1 }, limit: MAX_DEALERS, maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      const registry = await databases
        .common()
        .collection('dealers')
        .find({ _id: { $in: users.map((user) => user._id) } }, { projection: { businessName: 1 }, maxTimeMS: LIST_MAX_TIME_MS })
        .toArray();
      const businessNames = new Map(registry.map((dealer) => [dealer._id.toHexString(), dealer['businessName']]));
      return users
        .map((user) => {
          const id = user._id.toHexString();
          const business: unknown = businessNames.get(id);
          const person = [user['name'], user['surname']].filter((part): part is string => typeof part === 'string' && part !== '').join(' ');
          return { id, label: typeof business === 'string' ? business : person !== '' ? person : id };
        })
        .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    },

    groupLists: async (groupId) => {
      const stored = await catalogs.read(groupId, ['currencies', 'priceLists', 'taxes', 'productsFavorites']);
      if (stored === null) {
        return null;
      }
      const state = { raw: (path: string) => stored.values[path], newId: newElementId };
      return {
        currencies: new Set(currencies.list(state, []).map((currency) => currency.code)),
        priceLists: new Set(priceLists.list(state, []).filter((list) => list.enabled).map((list) => list.id)),
        taxes: new Set(taxes.list(state, []).map((tax) => tax.id)),
        favorites: new Map(productFavorites.list(state, []).map((favorite) => [favorite.id, favorite.name])),
      };
    },
  };
}
