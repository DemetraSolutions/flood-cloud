import type { TableQrConfig } from '../../config.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { IntegratorCaller, IntegratorPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { GrantResolver } from '../partner/resolve-grant.ts';
import { createKeyOpener } from './table-qr.open.ts';
import { genOf } from './table-qr.keys.repository.ts';
import type { TableQrKeysRepository } from './table-qr.keys.repository.ts';
import type { TableQrPlaceReader } from './table-qr.places.ts';
import { dynamicTag, parseCode, sameTag, staticTag } from './table-qr.rule.ts';
import type { TableQrKey, TableQrMode } from './table-qr.types.ts';

/** Bucket of the codes an integrator sent that resolved to nothing, per minute. */
export const TABLE_QR_MISS_BUCKET = 'partner:code-miss';

/** Bucket of the codes that failed for one existing QR key, per minute, whoever sent them. */
export const TABLE_QR_KID_MISS_BUCKET = 'partner:code-miss-kid';

/** What a code resolves to: the place and the table it was made for, and the mode of the place. The code itself is what the next step (the payment) uses as the handle of the table. */
export interface ResolvedTableCode {
  readonly place: { readonly id: string; readonly name: string };
  readonly table: { readonly name: string; readonly roomName: string };
  readonly mode: TableQrMode;
}

/** Resolves the code of a table for an integrator of the partner API. */
export interface TableQrResolver {
  /**
   * Tells which table a code was made for, if it is valid **now**. The order is the contract: a code that is not a code or whose key is unknown is the uniform `404` before anything else is read; then the grant of the integrator in the group and the place of the key (a place the grant does not
   * cover is the same `404`), the place (Flood Pay on, payment by QR code on, not in the trash), and finally the check of the tag: in `static` mode against the fixed codes of the configured tables with their generation, in `dynamic` mode against the bills open right now (a closed bill's code
   * stops working). A tag of the other mode never matches, because the two are computed on different domains. A code that resolves is never counted and never refused. Every failure answers the same `404` and is counted for the integrator (`RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR`) and, once the key of the code exists, for the key (`RATE_LIMIT_PARTNER_CODE_MISS_PER_KID`); the failure that takes either counter over its limit is a `429` (so no one can lock an honest till out by guessing, only slow the guesses down).
   *
   * @param principal The authenticated integrator.
   * @param code The code, any text.
   * @returns The place, the table and the mode.
   * @throws {AppError} `NOT_FOUND` for every miss, `RATE_LIMITED` over the limit of misses, `SERVICE_UNAVAILABLE` when the QR codes are not configured on this server or a key cannot be opened.
   */
  resolve(principal: IntegratorPrincipal, code: string): Promise<ResolvedTableCode>;
}

/** Collaborators of {@link createTableQrResolver}. */
export interface TableQrResolverDeps {
  readonly config: TableQrConfig | null;
  readonly keys: Pick<TableQrKeysRepository, 'findActiveByKid' | 'resealSecret'>;
  readonly places: TableQrPlaceReader;
  readonly grant: GrantResolver;
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  readonly rateLimiter: Pick<RateLimiter, 'consume'>;
  readonly logger: Logger;
  /** Failed codes per integrator and minute (`RATE_LIMIT_PARTNER_CODE_MISS_PER_INTEGRATOR`). */
  readonly missesPerIntegrator: number;
  /** Failed codes per existing key and minute (`RATE_LIMIT_PARTNER_CODE_MISS_PER_KID`). */
  readonly missesPerKid: number;
}

/**
 * Builds the resolver of the codes of the tables.
 *
 * @param deps Configuration, key repository, place reader, grant resolver, group lookup, counters and logger.
 */
export function createTableQrResolver(deps: TableQrResolverDeps): TableQrResolver {
  const { config, keys, places, grant, groups, rateLimiter, logger } = deps;
  const opener = config === null ? null : createKeyOpener({ config, keys, logger });
  return {
    resolve: async (principal, code) => {
      if (config === null || opener === null) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const subject = principal.integratorId.toHexString();
      /** The one answer of every failure: counted for the integrator and, when the key exists, for the key, then `404` (or `429` for the failure that goes over a limit). */
      const miss = async (key?: TableQrKey): Promise<never> => {
        const mine = await rateLimiter.consume(TABLE_QR_MISS_BUCKET, subject, deps.missesPerIntegrator);
        const theirs = key === undefined ? null : await rateLimiter.consume(TABLE_QR_KID_MISS_BUCKET, key.kid, deps.missesPerKid);
        const over = [mine, theirs].filter((decision) => decision !== null && !decision.allowed);
        if (over.length > 0) {
          throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(Math.max(...over.map((decision) => decision!.resetSeconds))) } });
        }
        throw new AppError('NOT_FOUND');
      };
      const parsed = parseCode(code);
      if (parsed === null) {
        return miss();
      }
      const key = await keys.findActiveByKid(parsed.kid.toString('base64url'));
      if (key === null) {
        return miss();
      }
      let caller: IntegratorCaller;
      try {
        caller = await grant(principal, { groupId: key.groupId, placeId: key.placeId, permission: 'tableBills:read' });
      } catch (error) {
        if (error instanceof AppError && error.code === 'NOT_FOUND') {
          return miss(key);
        }
        throw error;
      }
      const holder: ScopeHolder = { scope: { kind: 'group', groupId: caller.groupId } };
      const access = await groupAccessFor(groups, holder, caller.groupId.toHexString());
      const place = access === null ? null : await places.read(holder, access, key.placeId);
      if (access === null || place === null || !place.floodPayEnabled || !place.qrPaymentEnabled) {
        return miss(key);
      }
      const { secret } = await opener(key);
      let found: { readonly tableId: string } | null = null;
      if (place.mode === 'static') {
        for (const room of place.rooms) {
          for (const table of room.tables) {
            if (sameTag(parsed.tag, staticTag(secret, parsed.kid, table.id, genOf(key.gens, table.id)))) {
              found = { tableId: table.id };
            }
          }
        }
      } else {
        for (const bill of await places.openBills(holder, access, key.placeId)) {
          if (sameTag(parsed.tag, dynamicTag(secret, parsed.kid, bill.tableId, bill.billId))) {
            found = { tableId: bill.tableId };
          }
        }
      }
      const room = found === null ? undefined : place.rooms.find((candidate) => candidate.tables.some((table) => table.id === found.tableId));
      const table = room?.tables.find((candidate) => candidate.id === found?.tableId);
      if (room === undefined || table === undefined) {
        return miss(key);
      }
      return { place: { id: place.id.toHexString(), name: place.name }, table: { name: table.name, roomName: room.name }, mode: place.mode };
    },
  };
}

