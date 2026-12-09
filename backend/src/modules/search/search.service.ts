import { MongoServerError } from 'mongodb';
import type { Document } from 'mongodb';
import { AppError } from '../../shared/http/errors.ts';
import { SEARCH_MAX_TIME_MS, SEARCH_SHOWN } from '../../shared/http/search-rank.ts';
import type { SearchRead } from '../../shared/http/search-rank.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { Permission } from '../../shared/security/rbac/permissions.ts';
import { MAX_TIME_EXPIRED } from '../../shared/security/scope/bounded.ts';
import { assertCrossGroupAccess } from '../../shared/security/scope/cross-group.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { usersScopeFilter } from '../../shared/security/scope/scope-filters.ts';
import type { CompaniesSearchRepository } from '../companies/companies.repository.ts';
import { clearText, displayNameOf } from '../contacts/contacts.document.ts';
import type { ContactsSearchRepository } from '../contacts/contacts.search.ts';
import type { ContactsRepository } from '../contacts/contacts.repository.ts';
import type { CardsSearchRepository } from '../fidelity-cards/fidelity-cards.search.ts';
import type { DealersSearchRepository } from '../dealers/dealers.search.ts';
import { FAMILY_FEATURES } from '../products/products.family.ts';
import type { ProductFamily } from '../products/products.mapper.ts';
import type { PlacesSearchRepository } from '../places/places.repository.ts';
import type { ProductsSearchRepository } from '../products/products.search.ts';
import type { GroupsSearchRepository } from '../reference/reference.search.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import type { UsersSearchRepository } from '../users/users.search.ts';
import { groupUsersScope } from '../users/users.scope.ts';
import { cardItem, companyItem, contactItem, dealerItem, groupItem, idOf, placeItem, productItem, userItem } from './search.mapper.ts';
import type { SearchItem, SearchMatch, SearchResult, SearchSection, SearchType } from './search.types.ts';

/** The global search of the data section of the search box of the backoffice. */
export interface SearchService {
  /**
   * Searches the data of one group, by the permissions of the caller: each type is queried only when the caller may read it (a type he may not read is not queried and is not in the answer), with the same perimeter, trash and feature rules as the
   * list of that type. The group was already verified by the route.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param text The searched text, validated.
   * @returns The sections (the types that have a record) and the types that went over the time limit.
   * @throws {Error} Any failure that is not a time limit of one type (the central handler answers it).
   */
  searchGroup(principal: AuthPrincipal, access: GroupAccess, text: string): Promise<SearchResult>;
  /**
   * Searches what is held across groups (groups, dealers, companies, places and users of every group of the caller), by the permissions of the caller. Only the platform and a dealer may.
   *
   * @param principal The authenticated caller.
   * @param text The searched text, validated.
   * @throws {AppError} `FORBIDDEN` for any other role.
   */
  searchAll(principal: AuthPrincipal, text: string): Promise<SearchResult>;
}

/** Collaborators of {@link createSearchService}: the narrow search reads of each type, and the two reads of the contacts and of the users the search itself needs. */
export interface SearchServiceDeps {
  readonly products: ProductsSearchRepository;
  readonly contacts: ContactsSearchRepository;
  readonly cards: CardsSearchRepository;
  /** The contacts that tell which cards a name finds and who holds a card. */
  readonly holders: Pick<ContactsRepository, 'cardCodesOfContactsNamed' | 'cardHolders'>;
  readonly companies: CompaniesSearchRepository;
  readonly places: PlacesSearchRepository;
  readonly users: UsersSearchRepository;
  /** The language of the user, for the names of the products. */
  readonly userReader: Pick<UsersRepository, 'findById'>;
  readonly groups: GroupsSearchRepository;
  readonly dealers: DealersSearchRepository;
}

/** The permission that reads each type of the search of a group. */
const GROUP_PERMISSIONS: Readonly<Partial<Record<SearchType, Permission>>> = Object.freeze({
  products: 'products:read',
  contacts: 'contacts:read',
  fidelityCards: 'fidelity:read',
  companies: 'companies:read',
  places: 'places:read',
  users: 'users:read',
});

/** The permission that reads each type of the search across groups. */
const ACROSS_PERMISSIONS: Readonly<Partial<Record<SearchType, Permission>>> = Object.freeze({
  groups: 'groups:read',
  dealers: 'dealers:read',
  companies: 'companies:read',
  places: 'places:read',
  users: 'users:read',
});

/** What the query of one type found: the records to show and whether there are more. */
interface Found {
  readonly items: readonly SearchItem[];
  readonly more: boolean;
}

/** A document found, with how. */
interface Hit {
  readonly document: Document;
  readonly match: SearchMatch;
}

/**
 * Whether an error is a read that went over its time limit: MongoDB's `MaxTimeMSExpired`, or the `503` the readers of the copies turn it into. It is the only error a type of the search may swallow (to report it as partial).
 *
 * @param error The failure.
 */
function isTimeLimit(error: unknown): boolean {
  return (error instanceof MongoServerError && error.code === MAX_TIME_EXPIRED) || (error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE');
}

/**
 * Puts the two lists of a type together: the records found by a code first, then the ones found by the name that are not among them, at most {@link SEARCH_SHOWN} of them; `more` tells that there is at least one more (each list holds
 * one document past what is shown, so a sixth record is never missed).
 *
 * @param read What the two queries of the type found.
 */
function pick(read: SearchRead): { readonly hits: Hit[]; readonly more: boolean } {
  const known = new Set(read.exact.map(idOf));
  const all: Hit[] = [...read.exact.map((document): Hit => ({ document, match: 'code' })), ...read.named.filter((document) => !known.has(idOf(document))).map((document): Hit => ({ document, match: 'name' }))];
  return { hits: all.slice(0, SEARCH_SHOWN), more: all.length > SEARCH_SHOWN };
}

/**
 * Builds the service of the global search. It decides what is searched (the permissions of the caller, the features of the group), runs the types in parallel and puts their answers in one; the perimeter, the trash and the
 * conditions of each type are the ones its repository takes from the list of that type. A type that goes over the time limit is reported as `partial`; any other failure is not swallowed.
 *
 * @param deps The search reads of each type.
 */
export function createSearchService(deps: SearchServiceDeps): SearchService {
  const products = async (principal: AuthPrincipal, access: GroupAccess, text: string): Promise<Found> => {
    const user = await deps.userReader.findById(principal.userId);
    if (user === null) {
      throw new AppError('NOT_FOUND');
    }
    const families: ProductFamily[] = ['products', ...(Object.entries(FAMILY_FEATURES) as Array<[Exclude<ProductFamily, 'products'>, keyof GroupAccess['features']]>).filter(([, feature]) => access.features[feature]).map(([family]) => family)];
    const { hits, more } = pick(await deps.products.search(principal, access, text, user.user.language, families));
    return { items: hits.map((hit) => productItem(hit.document, hit.match)), more };
  };
  const contacts = async (principal: AuthPrincipal, access: GroupAccess, text: string): Promise<Found> => {
    const { hits, more } = pick(await deps.contacts.search(principal, access, text));
    return { items: hits.map((hit) => contactItem(hit.document, hit.match, text)), more };
  };
  const cards = async (principal: AuthPrincipal, access: GroupAccess, text: string): Promise<Found> => {
    const { hits, more } = pick(await deps.cards.search(principal, access, text, await deps.holders.cardCodesOfContactsNamed(principal, access, text, SEARCH_MAX_TIME_MS)));
    const codes = hits.flatMap((hit) => (typeof hit.document['code'] === 'string' ? [hit.document['code']] : []));
    const holders: Awaited<ReturnType<ContactsRepository['cardHolders']>> = codes.length === 0 ? new Map() : await deps.holders.cardHolders(principal, access, codes, false, SEARCH_MAX_TIME_MS);
    const holderOf = (document: Document): string | null => {
      const holder = (typeof document['code'] === 'string' ? holders.get(document['code']) : undefined)?.items[0];
      return holder === undefined ? null : displayNameOf(clearText(holder['companyName']), clearText(holder['name']), clearText(holder['surname']));
    };
    return { items: hits.map((hit) => cardItem(hit.document, hit.match, holderOf(hit.document))), more };
  };
  const companies = async (read: Promise<SearchRead>, across: boolean): Promise<Found> => {
    const { hits, more } = pick(await read);
    return { items: hits.map((hit) => companyItem(hit.document, hit.match, across)), more };
  };
  const places = async (read: Promise<SearchRead>, across: boolean): Promise<Found> => {
    const { hits, more } = pick(await read);
    return { items: hits.map((hit) => placeItem(hit.document, hit.match, across)), more };
  };
  const users = async (read: Promise<SearchRead>, across: boolean): Promise<Found> => {
    const { hits, more } = pick(await read);
    return { items: hits.map((hit) => userItem(hit.document, hit.match, across)), more };
  };
  const groups = async (principal: AuthPrincipal, text: string): Promise<Found> => {
    const { hits, more } = pick(await deps.groups.search(principal, text));
    return { items: hits.map((hit) => groupItem(hit.document, hit.match)), more };
  };
  const dealers = async (text: string): Promise<Found> => {
    const { hits, more } = pick(await deps.dealers.search(text));
    return { items: hits.map((hit) => dealerItem(hit.document, hit.match)), more };
  };

  /** Runs the queries of the types in parallel and builds the answer in the order they were given; a type over its time limit is `partial`, any other failure goes up. */
  const run = async (queries: ReadonlyArray<readonly [SearchType, () => Promise<Found>]>): Promise<SearchResult> => {
    const outcomes = await Promise.all(
      queries.map(async ([, query]): Promise<Found | null> => {
        try {
          return await query();
        } catch (error) {
          if (isTimeLimit(error)) {
            return null;
          }
          throw error;
        }
      }),
    );
    const sections: SearchSection[] = [];
    const partial: SearchType[] = [];
    outcomes.forEach((found, index) => {
      const type = queries[index]![0];
      if (found === null) {
        partial.push(type);
      } else if (found.items.length > 0) {
        sections.push({ type, more: found.more, items: found.items });
      }
    });
    return { sections, partial };
  };

  /** The types the caller may read, in the order of the list given. */
  const allowed = <T extends SearchType>(principal: AuthPrincipal, permissions: Readonly<Partial<Record<SearchType, Permission>>>, order: readonly T[]): T[] =>
    order.filter((type) => hasPermission(principal, permissions[type]!));

  return {
    searchGroup: async (principal, access, text) => {
      const queries: Record<'products' | 'contacts' | 'fidelityCards' | 'companies' | 'places' | 'users', () => Promise<Found>> = {
        products: () => products(principal, access, text),
        contacts: () => contacts(principal, access, text),
        fidelityCards: () => cards(principal, access, text),
        companies: () => companies(deps.companies.search(principal, access, text), false),
        places: () => places(deps.places.search(principal, access, text), false),
        users: () => users(deps.users.search(groupUsersScope(principal, access.groupId), text), false),
      };
      return await run(allowed(principal, GROUP_PERMISSIONS, ['products', 'contacts', 'fidelityCards', 'companies', 'places', 'users'] as const).map((type) => [type, queries[type]] as const));
    },

    searchAll: async (principal, text) => {
      assertCrossGroupAccess(principal, {});
      const queries: Record<'groups' | 'dealers' | 'companies' | 'places' | 'users', () => Promise<Found>> = {
        groups: () => groups(principal, text),
        dealers: () => dealers(text),
        companies: () => companies(deps.companies.searchAll(principal, text), true),
        places: () => places(deps.places.searchAll(principal, text), true),
        users: () => users(deps.users.search(usersScopeFilter(principal), text), true),
      };
      return await run(allowed(principal, ACROSS_PERMISSIONS, ['groups', 'dealers', 'companies', 'places', 'users'] as const).map((type) => [type, queries[type]] as const));
    },
  };
}
