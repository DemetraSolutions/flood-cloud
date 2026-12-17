import type { ObjectId } from 'mongodb';
import type { TableQrConfig } from '../../config.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { IntegratorCaller, IntegratorPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import type { GrantResolver } from '../partner/resolve-grant.ts';
import { createKeyOpener } from './table-qr.open.ts';
import { genOf } from './table-qr.keys.repository.ts';
import type { TableQrKeysRepository } from './table-qr.keys.repository.ts';
import type { TableQrPlaceReader } from './table-qr.places.ts';
import { sanitizeName } from './table-qr.names.ts';
import { billRef, dynamicKeyOf, dynamicTag, lineRef, parseCode, sameTag, staticTag } from './table-qr.rule.ts';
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

/** What a valid code leads to, with everything the next read of the bill needs: who may read (the caller of the grant), where (the verified access to the group and the ids) and how to name a bill without exposing it ({@link TableTarget.refOf}). It never holds the secret of the key. */
export interface TableTarget extends ResolvedTableCode {
  /** The grant of the integrator in the group of the code. */
  readonly caller: IntegratorCaller;
  /** The group of the code as a holder of a scope, for the reads of its database. */
  readonly holder: ScopeHolder;
  /** The verified access to the group. */
  readonly access: GroupAccess;
  readonly placeId: ObjectId;
  /** The id of the table in the configuration of the place. */
  readonly tableId: string;
  /** In `dynamic` mode the bill the code is bound to (the one that was open when the code matched), `null` in `static` mode (the code stands for the table, whatever bill is open). */
  readonly billId: string | null;
  /** The opaque reference of a bill of this table: `HMAC-SHA256` under the key of the place, so it cannot be computed without it and does not reveal the id of the bill. */
  readonly refOf: (billId: string) => string;
  /** The opaque id of a line of a bill of this table (`lineRef`), so the `timestampId` of a line never leaves the server. */
  readonly lineRefOf: (billId: string, timestampId: string) => string;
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
  /**
   * The same resolution, with what the reads of the bill need: it is **the** resolution (the same checks in the same order, the same uniform `404`, the same counters of misses), so what reads a bill cannot be looser than what resolves a code.
   *
   * @param principal The authenticated integrator.
   * @param code The code, any text.
   * @param permission The permission the grant must give for the place of the code: `tableBills:read` (the default) for the read of a bill, `tablePayments:write` for a payment.
   * @returns The target of the code.
   * @throws {AppError} As {@link TableQrResolver.resolve}; `FORBIDDEN` when the permission is not one the integrator may ever have.
   */
  resolveTarget(principal: IntegratorPrincipal, code: string, permission?: IntegratorPermission): Promise<TableTarget>;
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
  const resolveTarget = async (principal: IntegratorPrincipal, code: string, permission: IntegratorPermission = 'tableBills:read'): Promise<TableTarget> => {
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
      caller = await grant(principal, { groupId: key.groupId, placeId: key.placeId, permission });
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
    let found: { readonly tableId: string; readonly billId: string | null } | null = null;
    if (place.mode === 'static') {
      for (const room of place.rooms) {
        for (const table of room.tables) {
          if (sameTag(parsed.tag, staticTag(secret, parsed.kid, table.id, genOf(key.gens, table.id)))) {
            found = { tableId: table.id, billId: null };
          }
        }
      }
    } else {
      const dynamicKey = dynamicKeyOf(secret);
      for (const bill of await places.openBills(holder, access, key.placeId)) {
        if (sameTag(parsed.tag, dynamicTag(dynamicKey, parsed.kid, bill.tableId, bill.billId))) {
          found = { tableId: bill.tableId, billId: bill.billId };
        }
      }
    }
    const room = found === null ? undefined : place.rooms.find((candidate) => candidate.tables.some((table) => table.id === found.tableId));
    const table = room?.tables.find((candidate) => candidate.id === found?.tableId);
    if (room === undefined || table === undefined) {
      return miss(key);
    }
    return {
      place: { id: place.id.toHexString(), name: sanitizeName(place.name) },
      table: { name: sanitizeName(table.name), roomName: sanitizeName(room.name) },
      mode: place.mode,
      caller,
      holder,
      access,
      placeId: place.id,
      tableId: table.id,
      billId: found!.billId,
      refOf: (billId) => billRef(secret, table.id, billId),
      lineRefOf: (billId, timestampId) => lineRef(secret, table.id, billId, timestampId),
    };
  };
  return {
    resolve: async (principal, code) => {
      const { place, table, mode } = await resolveTarget(principal, code);
      return { place, table, mode };
    },
    resolveTarget,
  };
}

