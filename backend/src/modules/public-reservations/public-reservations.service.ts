import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction } from '../../db/session-databases.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { createBudgetSpender } from '../../shared/security/rate-limit/budget.ts';
import type { Budget } from '../../shared/security/rate-limit/budget.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import { isPublicKeyTaken } from '../../shared/security/scope/public-key-index.ts';
import type { ApiKeyPrincipal } from '../../shared/security/scope/principal.ts';
import type { ApiKeyCallers } from '../public-catalog/public-catalog.caller.ts';
import { createChannelReader } from '../public-orders/public-orders.channel.ts';
import { decodeOrdersCursor, encodeOrdersCursor } from '../public-orders/public-orders.cursor.ts';
import { publicKeyOf } from '../public-orders/public-orders.document.ts';
import { recordStoreEvent } from '../store-events/store-events.record.ts';
import type { StoreEventsRepository } from '../store-events/store-events.repository.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';
import type { StoreKeysRepository } from '../store-keys/store-keys.repository.ts';
import type { StoreStateReader } from '../store-keys/store-state.ts';
import { MINUTE_MS, buildPublicReservationDocument, reservationTagOf, reservationVersionOf } from './public-reservations.document.ts';
import type { PublicReservationDraft } from './public-reservations.document.ts';
import { toPublicReservation, revisionOf } from './public-reservations.mapper.ts';
import type { PublicReservation } from './public-reservations.mapper.ts';
import { diffOf } from './public-reservations.patch.ts';
import { dateVerdictOf, reservationRulesOf, reservationSettingsOf } from './public-reservations.rules.ts';
import type { ReservationRules, ReservationSettingsView } from './public-reservations.rules.ts';
import type { PublicReservationScope, PublicReservationsRepository, ReservationPlaceReader } from './public-reservations.repository.ts';
import { PUBLIC_RESERVATIONS_DEFAULT_PAGE } from './public-reservations.schemas.ts';
import type { PatchReservationBody, PublicReservationBody, PublicReservationsQuery } from './public-reservations.schemas.ts';
import { CANCELED_STORED_STATUS, CREATED_STATUS, isTerminalStatus } from './public-reservations.states.ts';

/** A reservation with the `ETag` of the revision it is at. */
export interface ReservationResult {
  readonly reservation: PublicReservation;
  /** The strong `ETag` header value: the tag the next change of the reservation must send in `If-Match`. */
  readonly etag: string;
}

/** One page of reservations of the public API. */
export interface PublicReservationsPage {
  readonly items: PublicReservation[];
  readonly page: PageInfo;
}

/** The table reservations of the public API (`doc/Public-API.md`): what an integration with a public key does with its own reservations. Every read and write is limited to the reservations the key itself created, in the places of its perimeter. */
export interface PublicReservationsService {
  /**
   * What a place accepts now: the settings of its reservations and whether it can receive one.
   *
   * @throws {AppError} `NOT_FOUND` when the place does not exist or is outside the perimeter of the key.
   */
  settings(principal: ApiKeyPrincipal, access: GroupAccess, placeId: ObjectId): Promise<ReservationSettingsView>;
  /**
   * Creates a reservation, always `unconfirmed`: validates everything it can report together, checks that the place can receive it, takes one from the budgets and writes the reservation and its event in one transaction; the server of the place is told after the commit.
   *
   * @throws {AppError} `VALIDATION_ERROR` with a detail for every problem found (`placeId`/`notFound`, `dateFrom`/`minimum`, `maximum`, `closed`); `CONFLICT` on `placeId` (`notAccepting`, `suspended`) or `reference` (`taken`); `RATE_LIMITED` over a budget; `SERVICE_UNAVAILABLE` when an index is missing or a read exceeds its time limit.
   */
  create(principal: ApiKeyPrincipal, access: GroupAccess, body: PublicReservationBody): Promise<ReservationResult>;
  /** @throws {AppError} `NOT_FOUND` when the reservation does not exist, was made by another key or is outside the perimeter of the key. */
  get(principal: ApiKeyPrincipal, access: GroupAccess, reservationId: ObjectId): Promise<ReservationResult>;
  /** @throws {AppError} `NOT_FOUND` for a place that is outside the perimeter; `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue. */
  list(principal: ApiKeyPrincipal, access: GroupAccess, query: PublicReservationsQuery): Promise<PublicReservationsPage>;
  /**
   * Changes a reservation, in one transaction that reads it again whenever it is repeated: the revision must be the one of `ifMatch`; what the body sends with the value stored is no change at all (no write, no event); a change of the date, the duration or the seats goes back to
   * `unconfirmed`, needs a reservation that is still in the future and a place that accepts, and a new date is judged by the slots of the place.
   *
   * @param ifMatch The version of the `ETag` the caller read (the 43 characters, without quotes).
   * @throws {AppError} `NOT_FOUND`; `PRECONDITION_FAILED` for another revision; `CONFLICT` on `status`/`notEditable`, `dateFrom`/`past`, `placeId` (`notAccepting`, `suspended`); `VALIDATION_ERROR` on `dateFrom` (`minimum`, `maximum`, `closed`).
   */
  update(principal: ApiKeyPrincipal, access: GroupAccess, reservationId: ObjectId, ifMatch: string, body: PatchReservationBody): Promise<ReservationResult>;
  /**
   * Cancels a reservation (it becomes `deleted`, shown as `canceled`); one that is canceled already is returned as it is, with no new event. A canceled reservation is not subject to the acceptance of the place or to the suspension of the day.
   *
   * @throws {AppError} `NOT_FOUND` as for {@link PublicReservationsService.get}; `CONFLICT` on `status`/`notCancelable` for a reservation that ended in another way.
   */
  cancel(principal: ApiKeyPrincipal, access: GroupAccess, reservationId: ObjectId): Promise<ReservationResult>;
}

/** Collaborators of {@link createPublicReservationsService}. */
export interface PublicReservationsServiceDeps {
  readonly databases: Databases;
  readonly callers: ApiKeyCallers;
  readonly places: ReservationPlaceReader;
  readonly reservations: PublicReservationsRepository;
  readonly state: Pick<StoreStateReader, 'assess'>;
  readonly keys: Pick<StoreKeysRepository, 'findActiveOfPlace'>;
  readonly events: Pick<StoreEventsRepository, 'presences'>;
  readonly announcer: Pick<StoreEventsService, 'announce'>;
  /** The guards of the unique index of the reservations and of the unique index of the events: a reservation is written only when both are there. */
  readonly reservationIndexes: KeyIndexGuard;
  readonly eventIndexes: KeyIndexGuard;
  readonly limiter: Pick<RateLimiter, 'consume'>;
  /** The creations one key may make in one point of sale per minute. */
  readonly keyPlaceBudget: Budget;
  /** The creations of one place over every key per minute. */
  readonly placeBudget: Budget;
  readonly now: () => number;
  /** Generator of the ids of new reservations. */
  readonly newId?: () => ObjectId;
}

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });

/** The revision of a stored reservation: every one of this backend has it, so a document without it is not one a change may be judged against (`412`). */
function revisionOrFail(document: Document): number {
  const revision = revisionOf(document);
  if (revision === null) {
    throw new AppError('PRECONDITION_FAILED');
  }
  return revision;
}

/**
 * Builds the service of the table reservations of the public API.
 *
 * @param deps The collaborators.
 */
export function createPublicReservationsService(deps: PublicReservationsServiceDeps): PublicReservationsService {
  const { databases, callers, places, reservations, state, keys, events, announcer, limiter } = deps;
  const spend = createBudgetSpender(limiter);
  const newId = deps.newId ?? (() => new ObjectId());
  const nowDate = () => new Date(deps.now());
  const channelFor = createChannelReader({ state, keys, events, now: deps.now });

  type Caller = Awaited<ReturnType<ApiKeyCallers['callerOf']>>;

  /** The perimeter of a read of reservations: the places of the key when it is limited to some, always only the reservations it made. */
  const scopeOf = (principal: ApiKeyPrincipal, caller: Caller): PublicReservationScope => ({ apiKeyId: principal.keyId, ...(caller.scope.kind === 'places' ? { placeIds: caller.scope.placeIds } : {}) });

  /** The rules of a place read now, `null` when the place does not exist or is outside the perimeter. */
  const rulesOf = async (caller: Caller, access: GroupAccess, placeId: ObjectId): Promise<ReservationRules | null> => {
    const place = await places.place(caller, access, placeId);
    return place === null ? null : reservationRulesOf(place, access.features.rooms);
  };

  /** A reservation with its `ETag`, shown with the position its server confirmed. */
  const resultOf = (document: Document, ackedSeq: number | null): ReservationResult => ({ reservation: toPublicReservation(document, ackedSeq), etag: reservationTagOf(document['_id'] as ObjectId, revisionOf(document) ?? 0) });

  /** The position the server of a place confirmed. */
  const ackedOf = async (placeId: ObjectId): Promise<number | null> => (await events.presences([placeId]))[0]?.ackedSeq ?? null;

  /** Reads a reservation of the key, in the scope of the key: one that does not exist, was made by another key or is outside the perimeter is the same `404`. */
  const readOne = async (principal: ApiKeyPrincipal, access: GroupAccess, reservationId: ObjectId): Promise<{ caller: Caller; scope: PublicReservationScope; document: Document }> => {
    const caller = await callers.callerOf(principal);
    const scope = scopeOf(principal, caller);
    const document = await reservations.findOne(caller, access, scope, reservationId);
    if (document === null) {
      throw new AppError('NOT_FOUND');
    }
    return { caller, scope, document };
  };

  /** The `409`s and the `422` of a date a place is asked to take: the place must accept, and the date must be a slot that is not suspended. */
  const judgeDate = (rules: ReservationRules | null, accepting: boolean, dateMs: number | null, nowMs: number): void => {
    if (rules === null || !rules.enabled || !accepting) {
      throw conflict('placeId', 'notAccepting');
    }
    const verdict = dateMs === null ? 'ok' : dateVerdictOf(rules, dateMs, nowMs);
    if (verdict === 'minimum' || verdict === 'maximum' || verdict === 'closed') {
      throw new AppError('VALIDATION_ERROR', { details: [{ field: 'dateFrom', issue: verdict }] });
    }
    if (verdict === 'suspended') {
      throw conflict('placeId', 'suspended');
    }
  };

  /** After the commit: the server of the place is told of the event (when there was one), and the reservation is shown with the position it confirmed. */
  const finish = async (outcome: { readonly document: Document; readonly seq: number | null }, access: GroupAccess): Promise<ReservationResult> => {
    const placeId = outcome.document['placeId'] as ObjectId;
    if (outcome.seq !== null) {
      await announcer.announce(access.groupId, placeId, outcome.seq);
    }
    return resultOf(outcome.document, await ackedOf(placeId));
  };

  return {
    settings: async (principal, access, placeId) => {
      const caller = await callers.callerOf(principal);
      const rules = await rulesOf(caller, access, placeId);
      if (rules === null) {
        throw new AppError('NOT_FOUND');
      }
      const { channel } = await channelFor(access, placeId);
      return reservationSettingsOf(placeId.toHexString(), rules, channel, deps.now());
    },

    create: async (principal, access, body) => {
      const caller = await callers.callerOf(principal);
      const nowMs = deps.now();
      const issues: ErrorDetail[] = [];
      const rules = await rulesOf(caller, access, body.placeId);
      if (rules === null) {
        issues.push({ field: 'placeId', issue: 'notFound' });
      }
      // A place that does not take reservations is refused for that reason below: its time blocks say nothing.
      const verdict = rules === null || !rules.enabled ? 'ok' : dateVerdictOf(rules, body.dateFrom.getTime(), nowMs);
      if (verdict === 'minimum' || verdict === 'maximum' || verdict === 'closed') {
        issues.push({ field: 'dateFrom', issue: verdict });
      }
      if (issues.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: issues });
      }
      const { channel, presence } = await channelFor(access, body.placeId);
      if (!rules!.enabled || !channel.accepting) {
        throw conflict('placeId', 'notAccepting');
      }
      if (verdict === 'suspended') {
        throw conflict('placeId', 'suspended');
      }
      const draft: PublicReservationDraft = {
        placeId: body.placeId,
        apiKeyId: principal.keyId,
        reference: body.reference,
        dateFrom: body.dateFrom,
        durationMs: (body.durationMinutes ?? rules!.defaultDurationMinutes) * MINUTE_MS,
        seats: body.seats,
        contact: { name: body.contact.name, surname: body.contact.surname ?? null, telephone: body.contact.telephone, email: body.contact.email ?? null },
        notes: body.notes ?? null,
        preferences: body.preferences ?? [],
      };
      if (!(await deps.reservationIndexes.ensure(caller, access)) || !(await deps.eventIndexes.ensure(caller, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const publicKey = publicKeyOf(principal.keyId, body.placeId, body.reference);
      // A reservation that exists already is refused before it costs the place one of its creations.
      if (await reservations.taken(caller, access, publicKey)) {
        throw conflict('reference', 'taken');
      }
      // The key's own share of the place comes first, so one integrator never takes the whole budget of the place from the others.
      await spend(deps.keyPlaceBudget, `${principal.keyId.toHexString()}:${body.placeId.toHexString()}`);
      await spend(deps.placeBudget, body.placeId.toHexString());
      const id = newId();
      const now = nowDate();
      let seq: number;
      try {
        seq = await inGroupTransaction(caller, access, databases, async (session) => {
          const recorded = await recordStoreEvent(databases, session, caller, access, body.placeId, { type: 'tableReservation.created', resourceId: id }, now);
          await reservations.insert(caller, access, buildPublicReservationDocument(draft, id, publicKey, recorded, now), session);
          return recorded;
        });
      } catch (error) {
        throw isPublicKeyTaken(error) ? conflict('reference', 'taken') : error;
      }
      await announcer.announce(access.groupId, body.placeId, seq);
      return resultOf(buildPublicReservationDocument(draft, id, publicKey, seq, now), presence!.ackedSeq);
    },

    get: async (principal, access, reservationId) => {
      const { document } = await readOne(principal, access, reservationId);
      return resultOf(document, await ackedOf(document['placeId'] as ObjectId));
    },

    list: async (principal, access, query) => {
      const caller = await callers.callerOf(principal);
      const scope = scopeOf(principal, caller);
      if (query.placeId !== undefined && (await places.place(caller, access, query.placeId)) === null) {
        throw new AppError('NOT_FOUND');
      }
      const limit = query.limit ?? PUBLIC_RESERVATIONS_DEFAULT_PAGE;
      const after = query.cursor === undefined ? null : decodeOrdersCursor(query.cursor);
      // One more than asked is read, to know whether another page follows.
      const found = await reservations.list(
        caller,
        access,
        scope,
        {
          ...(query.placeId === undefined ? {} : { placeId: query.placeId }),
          ...(query.status === undefined ? {} : { status: query.status }),
          ...(query.from === undefined ? {} : { from: new Date(query.from) }),
          ...(query.to === undefined ? {} : { to: new Date(query.to) }),
          ...(query.reference === undefined ? {} : { reference: query.reference }),
          ...(query.reference === undefined || query.placeId === undefined ? {} : { publicKey: publicKeyOf(principal.keyId, query.placeId, query.reference) }),
          ...(query.updatedSince === undefined ? {} : { updatedSince: new Date(query.updatedSince) }),
        },
        after,
        limit + 1,
      );
      const kept = found.slice(0, limit);
      const last = kept[kept.length - 1];
      const next = found.length > limit ? encodeOrdersCursor({ updateDate: last!['updateDate'] as Date, id: last!['_id'] as ObjectId }) : null;
      // The positions confirmed by the servers of the places of the page: one query for the whole page.
      const placeIds = [...new Map(kept.map((document) => [(document['placeId'] as ObjectId).toHexString(), document['placeId'] as ObjectId])).values()];
      const acked = new Map((placeIds.length === 0 ? [] : await events.presences(placeIds)).map((presence) => [presence.placeId.toHexString(), presence.ackedSeq]));
      return { items: kept.map((document) => toPublicReservation(document, acked.get((document['placeId'] as ObjectId).toHexString()) ?? null)), page: { limit, next } };
    },

    update: async (principal, access, reservationId, ifMatch, body) => {
      const caller = await callers.callerOf(principal);
      const scope = scopeOf(principal, caller);
      if (!(await deps.eventIndexes.ensure(caller, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const nowMs = deps.now();
      const now = new Date(nowMs);
      // The driver repeats the work of a transaction that a concurrent write made fail: everything is read again, inside it.
      const outcome = await inGroupTransaction(caller, access, databases, async (session) => {
        const current = await reservations.findOne(caller, access, scope, reservationId, session);
        if (current === null) {
          throw new AppError('NOT_FOUND');
        }
        const revision = revisionOrFail(current);
        if (reservationVersionOf(reservationId, revision) !== ifMatch) {
          throw new AppError('PRECONDITION_FAILED');
        }
        if (isTerminalStatus(current['status'])) {
          throw conflict('status', 'notEditable');
        }
        const diff = diffOf(current, body);
        if (diff.empty) {
          return { document: current, seq: null };
        }
        const placeId = current['placeId'] as ObjectId;
        if (diff.schedule) {
          const storedDate = current['dateFrom'];
          if (!(storedDate instanceof Date) || storedDate.getTime() <= nowMs) {
            throw conflict('dateFrom', 'past');
          }
          const [rules, { channel }] = await Promise.all([rulesOf(caller, access, placeId), channelFor(access, placeId)]);
          judgeDate(rules, channel.accepting, diff.dateChanged ? body.dateFrom!.getTime() : null, nowMs);
        }
        const seq = await recordStoreEvent(databases, session, caller, access, placeId, { type: 'tableReservation.updated', resourceId: reservationId }, now);
        const changed = await reservations.change(
          caller,
          access,
          scope,
          reservationId,
          revision,
          {
            set: { ...diff.set, ...(diff.schedule ? { status: CREATED_STATUS } : {}), 'floodCloud.eventSeq': seq },
            unset: diff.unset,
            inc: { 'floodCloud.version': 1, 'floodCloud.revision': 1 },
            max: { updateDate: now },
          },
          session,
        );
        if (changed === null) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return { document: changed, seq };
      });
      return finish(outcome, access);
    },

    cancel: async (principal, access, reservationId) => {
      const caller = await callers.callerOf(principal);
      const scope = scopeOf(principal, caller);
      if (!(await deps.eventIndexes.ensure(caller, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const now = nowDate();
      const outcome = await inGroupTransaction(caller, access, databases, async (session) => {
        const current = await reservations.findOne(caller, access, scope, reservationId, session);
        if (current === null) {
          throw new AppError('NOT_FOUND');
        }
        if (current['status'] === CANCELED_STORED_STATUS) {
          return { document: current, seq: null };
        }
        if (isTerminalStatus(current['status'])) {
          throw conflict('status', 'notCancelable');
        }
        const revision = revisionOrFail(current);
        const seq = await recordStoreEvent(databases, session, caller, access, current['placeId'] as ObjectId, { type: 'tableReservation.canceled', resourceId: reservationId }, now);
        const changed = await reservations.change(
          caller,
          access,
          scope,
          reservationId,
          revision,
          { set: { status: CANCELED_STORED_STATUS, 'floodCloud.canceledBy': 'integrator', 'floodCloud.eventSeq': seq }, unset: [], inc: { 'floodCloud.version': 1, 'floodCloud.revision': 1 }, max: { updateDate: now } },
          session,
        );
        if (changed === null) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return { document: changed, seq };
      });
      return finish(outcome, access);
    },
  };
}
