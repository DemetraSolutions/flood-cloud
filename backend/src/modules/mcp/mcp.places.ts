import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import { groupMirror } from '../../shared/security/scope/group-mirror.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { cleanText } from './mcp.clean.ts';
import { placesScopeFilter, withScope } from '../../shared/security/scope/scope-filters.ts';

/** Most places one page of `list_places` holds. */
export const MCP_MAX_PLACES_PER_PAGE = 200;

/** Places in a page of `list_places` when the client does not say. */
export const MCP_DEFAULT_PLACES_PER_PAGE = 50;

/** A place as `list_places` shows it: the compact reference the statistics take as `places`. */
export interface McpPlace {
  /** Id of the place, the value of `places` in a query. */
  readonly id: string;
  readonly name: string;
  /** The company the place belongs to, `null` when it has none (or the copy of the company is missing). */
  readonly company: { readonly id: string; readonly name: string } | null;
  /** The IANA time zone of the place, `null` when it has none. */
  readonly timeZone: string | null;
}

/** A page of places. */
export interface McpPlacesPage {
  readonly places: readonly McpPlace[];
  /** The id to pass as `after` for the next page, `null` on the last one. */
  readonly next: string | null;
}

/** The places of the perimeter of a caller. */
export interface McpPlacesReader {
  /**
   * Lists a page of the places (not in the trash) the caller may see in his group, by id: `limit` places after the one with the id `after`. The perimeter is the one of the principal, never a parameter.
   *
   * @param principal The authenticated user.
   * @param access Verified access to his group.
   * @param limit Places in the page, 1 to {@link MCP_MAX_PLACES_PER_PAGE}.
   * @param after Id of the last place of the previous page, `null` for the first one.
   */
  list(principal: AuthPrincipal, access: GroupAccess, limit: number, after: ObjectId | null): Promise<McpPlacesPage>;
  /**
   * Which of these ids are places of the perimeter of the caller in his group (the ones of one company when `companyId` is given), trash included: the answer of the statistics may name a place that was moved to the trash since. Ids that are not places of the
   * perimeter are not in the result, whatever the reason.
   *
   * @param principal The authenticated user.
   * @param access Verified access to his group.
   * @param ids Hexadecimal ids of places (at most 1000).
   * @param companyId Hexadecimal id of a company, or `null`.
   */
  known(principal: AuthPrincipal, access: GroupAccess, ids: readonly string[], companyId: string | null): Promise<readonly string[]>;
}

const text = (value: unknown): string | null => {
  const cleaned = typeof value === 'string' ? cleanText(value) : '';
  return cleaned === '' ? null : cleaned;
};

/**
 * Builds the reader of the places over the copies in the common database (`groupMirror`: the group condition and the allowlist of the fields are not optional), with a projection of the name, the company and the time zone and nothing else.
 *
 * @param databases Database accessor.
 */
export function createMcpPlacesReader(databases: Databases): McpPlacesReader {
  return {
    known: async (principal, access, ids, companyId) => {
      const found = await groupMirror(principal, access, databases, 'places').find(
        withScope(placesScopeFilter(principal.scope), { _id: { $in: ids.map((id) => ObjectId.createFromHexString(id)) }, ...(companyId === null ? {} : { companyId: ObjectId.createFromHexString(companyId) }) }),
        { projection: { _id: 1 }, limit: ids.length },
      );
      return found.map((place) => (place['_id'] as ObjectId).toHexString());
    },
    list: async (principal, access, limit, after) => {
      const places = groupMirror(principal, access, databases, 'places');
      const found = await places.find(withScope(placesScopeFilter(principal.scope), { trash: { $ne: true }, ...(after === null ? {} : { _id: { $gt: after } }) }), {
        projection: { name: 1, companyId: 1, timezone: 1 },
        sort: { _id: 1 },
        limit: limit + 1,
      });
      const page = found.slice(0, limit);
      const companyIds = [...new Set(page.flatMap((place) => (place['companyId'] instanceof ObjectId ? [place['companyId'].toHexString()] : [])))];
      const companies: Document[] =
        companyIds.length === 0
          ? []
          : await groupMirror(principal, access, databases, 'companies').find({ _id: { $in: companyIds.map((id) => ObjectId.createFromHexString(id)) } }, { projection: { name: 1 }, limit: companyIds.length });
      const names = new Map(companies.map((company) => [(company['_id'] as ObjectId).toHexString(), text(company['name']) ?? ''] as const));
      return {
        places: page.map((place) => {
          const companyId = place['companyId'] instanceof ObjectId ? place['companyId'].toHexString() : null;
          return {
            id: (place['_id'] as ObjectId).toHexString(),
            name: text(place['name']) ?? '',
            company: companyId === null || !names.has(companyId) ? null : { id: companyId, name: names.get(companyId)! },
            timeZone: text(place['timezone']),
          };
        }),
        next: found.length > limit ? (page[page.length - 1]!['_id'] as ObjectId).toHexString() : null,
      };
    },
  };
}
