import { randomBytes } from 'node:crypto';
import type { ObjectId } from 'mongodb';
import type { TableQrConfig } from '../../config.ts';
import { MAX_TABLE_QR_GENERATIONS } from '../../db/table-qr-schema.ts';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import type { PasswordRecheck } from '../../shared/security/password-recheck.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal, StorePrincipal } from '../../shared/security/scope/principal.ts';
import { auditTableQr } from './table-qr.audit.ts';
import { sealTableQrSecret } from './table-qr.cipher.ts';
import { createKeyOpener } from './table-qr.open.ts';
import type { OpenKey } from './table-qr.open.ts';
import type { TableQrEvents } from './table-qr.events.ts';
import { genOf } from './table-qr.keys.repository.ts';
import type { TableQrKeysRepository } from './table-qr.keys.repository.ts';
import type { TableQrPlaceReader } from './table-qr.places.ts';
import { TABLE_QR_KEY_BYTES, TABLE_QR_KID_BYTES, dynamicKeyOf, encodeCode, staticTag } from './table-qr.rule.ts';
import type { NewTableQrKey, TableQrActor, TableQrKey, TableQrMode, TableQrPlace } from './table-qr.types.ts';

/** Tables of a page of the fixed codes when the request does not say. */
export const TABLE_QR_DEFAULT_PAGE = 50;

/** Most tables of a page of the fixed codes. */
export const TABLE_QR_MAX_PAGE = 200;

/** What a request for a page of the fixed codes asks. */
export interface TableQrTablesQuery {
  /** Only the tables of this room. */
  readonly roomId?: string;
  /** Where the previous page ended: the position of the first table of this one, as the previous page gave it. */
  readonly cursor?: number;
  readonly limit?: number;
}

/** A table with its fixed code, as the backoffice and the till list it. `url` is `null` while the place has no key. */
export interface TableQrRow {
  readonly roomId: string;
  readonly roomName: string;
  readonly tableId: string;
  readonly tableName: string;
  readonly url: string | null;
}

/** The state of the key of a place as the backoffice sees it: never the identifier nor the secret. */
export interface TableQrKeyState {
  readonly keyState: 'ready' | 'missing';
  readonly createdAt: Date | null;
  /** When the key was made by a rotation of the previous one, `null` for a key that never replaced another. */
  readonly rotatedAt: Date | null;
}

/** The answer of the list of the tables of a place. */
export interface TableQrTablesResult extends TableQrKeyState {
  readonly mode: TableQrMode;
  /** Whether Flood Pay and the payment by QR code are both on at the place. */
  readonly enabled: boolean;
  /** `true` in the static mode when the secret of the active key was ever given to a server of a point of sale (it was a dynamic place before): the key is advised to be rotated. */
  readonly rotationAdvised: boolean;
  /** The fixed codes in `static` mode, none in `dynamic`. */
  readonly tables: readonly TableQrRow[];
  readonly page: PageInfo;
}

/** The key of the variable codes of a place in the dynamic mode (`K_dyn`, derived from the secret), as the till gets it. */
export interface DynamicTableQr {
  readonly mode: 'dynamic';
  readonly keyMissing: false;
  readonly kid: string;
  /** The derived key `K_dyn` of the place (`dynamicKeyOf`), 32 bytes in base64url: the only key the till gets, never the secret `K`. */
  readonly secret: string;
  readonly baseUrl: string;
}

/** What the till gets: nothing when the payment by QR code is off, the secret in `dynamic` mode, the fixed URLs in `static` mode. */
export type StoreTableQr =
  | { readonly mode: 'off' }
  | DynamicTableQr
  | { readonly mode: 'dynamic'; readonly keyMissing: true; readonly baseUrl: string }
  | { readonly mode: 'static'; readonly keyMissing: boolean; readonly baseUrl: string; readonly tables: readonly TableQrRow[]; readonly page: PageInfo };

/** The business rules of the QR codes of the tables, for the backoffice and for the till. */
export interface TableQrService {
  /**
   * Makes the key of a place when it has none (`POST …/table-qr/key`), idempotent: a place that has one gets it back and nothing is recorded. `tableQrKey.created` is written only when this call made the key.
   *
   * @param principal The authenticated user (the route already requires `tableCodes:manage` and a verified group).
   * @param access Verified access to the group.
   * @param placeId The place.
   * @param client The request, for the log.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the QR codes are not configured on this server; `NOT_FOUND` for a place that does not exist, is in the trash or is outside the perimeter of the caller.
   */
  createKey(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, client: ClientContext): Promise<TableQrKeyState & { readonly created: boolean }>;
  /**
   * Replaces the key of a place (`POST …/table-qr/key/rotation`): the password is asked again, the old key is revoked for good and every code made with it stops working, a new key is made, the audit is written and the till is told (`tableQrKey.rotated`).
   *
   * @param principal The authenticated user.
   * @param access Verified access to the group.
   * @param placeId The place.
   * @param password The password of the user, asked again.
   * @param client The request.
   * @returns The state of the new key and whether the event for the till was recorded.
   * @throws {AppError} `SERVICE_UNAVAILABLE`, `NOT_FOUND` as above or when the place has no key; `FORBIDDEN` for a wrong password and for any role but PSA and SA (a dealer may make the key and reprint a table, never replace the key).
   */
  rotateKey(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, password: string, client: ClientContext): Promise<TableQrKeyState & { readonly storeNotified: boolean }>;
  /**
   * A page of the tables of a place with their fixed code (`GET …/table-qr/tables`): the codes only in `static` mode and only once the key exists, never the key itself.
   *
   * @param principal The authenticated user.
   * @param access Verified access to the group.
   * @param placeId The place.
   * @param query The room, the cursor and the size of the page.
   * @throws {AppError} `SERVICE_UNAVAILABLE`, `NOT_FOUND` as above.
   */
  listTables(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, query: TableQrTablesQuery): Promise<TableQrTablesResult>;
  /**
   * Adds one to the generation of a table (`POST …/tables/{tableId}/regeneration`): its fixed code changes and the printed one stops working; the others do not. The audit is written and the till is told (`tableQr.tableRegenerated`).
   *
   * @param principal The authenticated user.
   * @param access Verified access to the group.
   * @param placeId The place.
   * @param tableId A table of the place.
   * @param client The request.
   * @returns The new URL of the table and whether the event for the till was recorded.
   * @throws {AppError} `SERVICE_UNAVAILABLE`, `NOT_FOUND` as above, or when the table is not one of the place or the place has no key; `CONFLICT` when the place is not in `static` mode or the key already holds the most tables.
   */
  regenerateTable(principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId, tableId: string, client: ClientContext): Promise<{ readonly url: string; readonly storeNotified: boolean }>;
  /**
   * What the server of a point of sale reads to draw the codes (`GET /store-context/table-qr`): `off` when Flood Pay or the payment by QR code is off; in `dynamic` mode the derived key `K_dyn` of its place (never `K`), **made now when the place has none** (the explicit need of the till; the only
   * read that makes a key); in `static` mode a page of the fixed URLs (computed by the server, the secret does not leave) and no key made. Every read of the secret is written to the log with the key identifier, never the secret.
   *
   * @param store The store principal (its place and group, never a value of the request).
   * @param access Verified access to the group of the store.
   * @param query The room, the cursor and the size of the page of the static mode.
   * @param client The request.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the QR codes are not configured or the stored secret cannot be opened; `NOT_FOUND` when the place is gone or in the trash.
   */
  storeTableQr(store: StorePrincipal, access: GroupAccess, query: TableQrTablesQuery, client: ClientContext): Promise<StoreTableQr>;
  /**
   * Makes the key of the place of the till (`POST /store-context/table-qr/key`), idempotent, and gives it its secret: the only way a key is made by the till. Only while the place is in the dynamic mode with the payment by QR code on.
   *
   * @param store The store principal.
   * @param access Verified access to the group of the store.
   * @param client The request.
   * @throws {AppError} `CONFLICT` when the place is in another mode or the service is off; `SERVICE_UNAVAILABLE`, `NOT_FOUND` as above.
   */
  storeCreateKey(store: StorePrincipal, access: GroupAccess, client: ClientContext): Promise<DynamicTableQr & { readonly created: boolean }>;
}

/** Collaborators of {@link createTableQrService}. */
export interface TableQrServiceDeps {
  /** The configuration of the QR codes, `null` when they are off. */
  readonly config: TableQrConfig | null;
  readonly keys: TableQrKeysRepository;
  readonly places: TableQrPlaceReader;
  readonly events: TableQrEvents;
  readonly passwordRecheck: PasswordRecheck;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** The source of the random bytes of a new key (`node:crypto` by default; tests make an identifier collide). */
  readonly random?: (size: number) => Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/**
 * Builds the service of the QR codes. The group and the place of a user come from the verified access and the path, those of the till from its store key; the place is read again in the group database (existence, trash, perimeter, mode, rooms) by every call.
 *
 * @param deps Configuration, repositories, readers, the password check, the log and the clock.
 */
export function createTableQrService(deps: TableQrServiceDeps): TableQrService {
  const { keys, places, events, passwordRecheck, activityLog, logger } = deps;
  const random = deps.random ?? randomBytes;
  const date = (): Date => new Date(deps.now());
  const opener = deps.config === null ? null : createKeyOpener({ config: deps.config, keys, logger });
  const configured = (): { readonly config: TableQrConfig; readonly open: (key: TableQrKey) => Promise<OpenKey> } => {
    if (deps.config === null || opener === null) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    return { config: deps.config, open: opener };
  };
  const statusOf = (key: TableQrKey | null): TableQrKeyState => ({ keyState: key === null ? 'missing' : 'ready', createdAt: key?.createdAt ?? null, rotatedAt: key?.rotatedAt ?? null });

  /** The place of a user: it must exist, not be in the trash and be inside his perimeter, else the same `404`. */
  const placeOf = async (principal: AuthPrincipal, access: GroupAccess, placeId: ObjectId): Promise<TableQrPlace> => {
    const place = await places.read(principal, access, placeId);
    if (place === null) {
      throw new AppError('NOT_FOUND');
    }
    return place;
  };

  /** A new key, whole: the secret and the identifier from the random source, the secret encrypted under the KEK. */
  const newKey = (config: TableQrConfig, groupId: ObjectId, placeId: ObjectId, by: TableQrActor, rotatedAt: Date | null): NewTableQrKey => {
    const kid = random(TABLE_QR_KID_BYTES).toString('base64url');
    return {
      kid,
      groupId,
      placeId,
      secret: sealTableQrSecret(config, random(TABLE_QR_KEY_BYTES), kid, groupId, placeId),
      gens: {},
      status: 'active',
      createdAt: date(),
      createdBy: by,
      rotatedAt,
      secretDelivered: null,
      revokedAt: null,
      revokedBy: null,
    };
  };

  /** A page of the fixed codes of the tables of a place. */
  const rowsOf = (config: TableQrConfig, place: TableQrPlace, opened: OpenKey | null, query: TableQrTablesQuery): { readonly tables: TableQrRow[]; readonly page: PageInfo } => {
    const limit = Math.min(query.limit ?? TABLE_QR_DEFAULT_PAGE, TABLE_QR_MAX_PAGE);
    const all = place.rooms.filter((room) => query.roomId === undefined || room.id === query.roomId).flatMap((room) => room.tables.map((table) => ({ room, table })));
    const start = query.cursor ?? 0;
    const tables = all.slice(start, start + limit).map(({ room, table }): TableQrRow => {
      const url = opened === null ? null : `${config.baseUrl}/${encodeCode(opened.kid, staticTag(opened.secret, opened.kid, table.id, genOf(opened.key.gens, table.id)))}`;
      return { roomId: room.id, roomName: room.name, tableId: table.id, tableName: table.name, url };
    });
    return { tables, page: { limit, next: start + limit < all.length ? String(start + limit) : null } };
  };

  const auditFetch = (store: StorePrincipal, client: ClientContext, kid: string, mode: TableQrMode, created: boolean) =>
    auditTableQr(activityLog, { action: 'store.tableQrKey.fetched', actor: { kind: 'store', id: store.keyId }, groupId: store.groupId, placeId: store.placeId, client, metadata: { kid, mode, created } });

  /** Gives the till the secret of a key (and notes that it was given), recording the read. */
  const deliver = async (store: StorePrincipal, client: ClientContext, key: TableQrKey, created: boolean): Promise<DynamicTableQr> => {
    const { config, open } = configured();
    const opened = await open(key);
    await keys.markSecretDelivered(key.kid, date());
    await auditFetch(store, client, key.kid, 'dynamic', created);
    return { mode: 'dynamic', keyMissing: false, kid: key.kid, secret: dynamicKeyOf(opened.secret).toString('base64url'), baseUrl: config.baseUrl };
  };

  return {
    createKey: async (principal, access, placeId, client) => {
      const { config } = configured();
      await placeOf(principal, access, placeId);
      const { key, created } = await keys.createIfAbsent(newKey(config, access.groupId, placeId, { kind: 'user', id: principal.userId }, null));
      if (created) {
        await auditTableQr(activityLog, { action: 'tableQrKey.created', actor: actorOf(principal), groupId: access.groupId, placeId, client, metadata: { kid: key.kid } });
      }
      return { ...statusOf(key), created };
    },

    rotateKey: async (principal, access, placeId, password, client) => {
      const { config } = configured();
      // The replacement of the key makes every printed code useless: the PSA and the group administrator only, never a dealer.
      if (principal.role !== 'PSA' && principal.role !== 'SA') {
        throw new AppError('FORBIDDEN');
      }
      await placeOf(principal, access, placeId);
      await passwordRecheck(principal, password, client);
      const at = date();
      const rotated = await keys.rotate(access.groupId, placeId, newKey(config, access.groupId, placeId, { kind: 'user', id: principal.userId }, at), { kind: 'user', id: principal.userId }, at);
      if (rotated === null) {
        throw new AppError('NOT_FOUND');
      }
      const storeNotified = await events.notify(principal, access, placeId, 'tableQrKey.rotated');
      await auditTableQr(activityLog, { action: 'tableQrKey.rotated', actor: actorOf(principal), groupId: access.groupId, placeId, client, metadata: { kid: rotated.key.kid, previousKid: rotated.previous.kid, storeNotified } });
      return { ...statusOf(rotated.key), storeNotified };
    },

    listTables: async (principal, access, placeId, query) => {
      const { config, open } = configured();
      const place = await placeOf(principal, access, placeId);
      const key = await keys.findActiveByPlace(access.groupId, placeId);
      const enabled = place.floodPayEnabled && place.qrPaymentEnabled;
      // The fixed codes exist only in the static mode; in the dynamic one the backoffice has nothing to print, and the secret is opened only when there is something to compute.
      if (place.mode === 'dynamic') {
        return { ...statusOf(key), mode: place.mode, enabled, rotationAdvised: false, tables: [], page: { limit: Math.min(query.limit ?? TABLE_QR_DEFAULT_PAGE, TABLE_QR_MAX_PAGE), next: null } };
      }
      return { ...statusOf(key), mode: place.mode, enabled, rotationAdvised: key?.secretDelivered != null, ...rowsOf(config, place, key === null ? null : await open(key), query) };
    },

    regenerateTable: async (principal, access, placeId, tableId, client) => {
      const { config, open } = configured();
      const place = await placeOf(principal, access, placeId);
      if (!place.rooms.some((room) => room.tables.some((table) => table.id === tableId))) {
        throw new AppError('NOT_FOUND');
      }
      if (place.mode !== 'static') {
        throw new AppError('CONFLICT', { details: [{ field: 'mode', issue: 'incorrect' }] });
      }
      const key = await keys.findActiveByPlace(access.groupId, placeId);
      if (key === null) {
        throw new AppError('NOT_FOUND');
      }
      const bump = await keys.bumpGeneration(key.kid, tableId);
      if (bump.kind === 'gone') {
        throw new AppError('NOT_FOUND');
      }
      if (bump.kind === 'full') {
        throw new AppError('CONFLICT', { details: [{ field: 'tableId', issue: 'tooMany' }], message: `A key holds the generation of at most ${String(MAX_TABLE_QR_GENERATIONS)} tables` });
      }
      const opened = await open(key);
      const url = `${config.baseUrl}/${encodeCode(opened.kid, staticTag(opened.secret, opened.kid, tableId, bump.gen))}`;
      const storeNotified = await events.notify(principal, access, placeId, 'tableQr.tableRegenerated');
      await auditTableQr(activityLog, { action: 'tableQr.tableRegenerated', actor: actorOf(principal), groupId: access.groupId, placeId, client, metadata: { kid: key.kid, tableId, gen: bump.gen, storeNotified } });
      return { url, storeNotified };
    },

    storeTableQr: async (store, access, query, client) => {
      const { config, open } = configured();
      const place = await places.read(store, access, store.placeId);
      if (place === null) {
        throw new AppError('NOT_FOUND');
      }
      if (!place.floodPayEnabled || !place.qrPaymentEnabled) {
        return { mode: 'off' };
      }
      const found = await keys.findActiveByPlace(store.groupId, store.placeId);
      if (place.mode === 'static') {
        // The secret does not leave in the static mode, but the URLs are derived from it: the read is recorded all the same.
        const opened = found === null ? null : await open(found);
        if (found !== null) {
          await auditFetch(store, client, found.kid, 'static', false);
        }
        return { mode: 'static', keyMissing: found === null, baseUrl: config.baseUrl, ...rowsOf(config, place, opened, query) };
      }
      // A read never makes a key (the till asks for one with `storeCreateKey`): without a key there is nothing to give.
      if (found === null) {
        return { mode: 'dynamic', keyMissing: true, baseUrl: config.baseUrl };
      }
      return deliver(store, client, found, false);
    },

    storeCreateKey: async (store, access, client) => {
      const { config } = configured();
      const place = await places.read(store, access, store.placeId);
      if (place === null) {
        throw new AppError('NOT_FOUND');
      }
      if (!place.floodPayEnabled || !place.qrPaymentEnabled || place.mode !== 'dynamic') {
        throw new AppError('CONFLICT', { details: [{ field: 'mode', issue: 'incorrect' }] });
      }
      const made = await keys.createIfAbsent(newKey(config, store.groupId, store.placeId, { kind: 'store', id: store.keyId }, null));
      if (made.created) {
        await auditTableQr(activityLog, { action: 'tableQrKey.created', actor: { kind: 'store', id: store.keyId }, groupId: store.groupId, placeId: store.placeId, client, metadata: { kid: made.key.kid } });
      }
      return { ...(await deliver(store, client, made.key, made.created)), created: made.created };
    },
  };
}
