import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import { inGroupTransaction } from '../../db/session-databases.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ApiKeyPrincipal } from '../../shared/security/scope/principal.ts';
import type { ApiKeyCallers } from '../public-catalog/public-catalog.caller.ts';
import type { StoreKeysRepository } from '../store-keys/store-keys.repository.ts';
import type { StoreStateReader } from '../store-keys/store-state.ts';
import { recordStoreEvent } from '../store-events/store-events.record.ts';
import type { StoreChannelPresence, StoreEventsRepository } from '../store-events/store-events.repository.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';
import type { OrderingCatalogRepository } from './public-orders.catalog.ts';
import { channelOf } from './public-orders.channel.ts';
import type { ChannelState } from './public-orders.channel.ts';
import { NEEDS_SERVER_WITHIN_MS, catalogIssues, placeChecks, structureIssues, typeOfBody } from './public-orders.checks.ts';
import { decodeOrdersCursor, encodeOrdersCursor } from './public-orders.cursor.ts';
import { buildPublicOrderDocument, publicKeyOf } from './public-orders.document.ts';
import type { PublicOrderCustomer, PublicOrderDraft } from './public-orders.document.ts';
import { toPublicOrder } from './public-orders.mapper.ts';
import type { PublicOrder } from './public-orders.mapper.ts';
import { hoursViewOf, orderingOf, serviceOf } from './public-orders.ordering.ts';
import type { HoursView, PlaceOrdering } from './public-orders.ordering.ts';
import { isPublicKeyTaken } from './public-orders.indexes.ts';
import { pricedProductOf, priceMismatchOf } from './public-orders.pricing.ts';
import type { PricedProduct } from './public-orders.pricing.ts';
import type { PublicOrderScope, PublicOrdersRepository } from './public-orders.repository.ts';
import { ORDER_MAX_DISTINCT_PRODUCTS, PUBLIC_ORDERS_DEFAULT_PAGE } from './public-orders.schemas.ts';
import type { CancellationBody, PublicOrderBody, PublicOrdersQuery } from './public-orders.schemas.ts';
import { statusOf } from './public-orders.states.ts';
import type { PublicOrderType } from './public-orders.states.ts';

/** What a place accepts, as `GET /places/{placeId}/ordering` shows it. */
export interface PublicOrdering {
  readonly placeId: string;
  readonly timezone: string;
  readonly currency: string;
  /** The place can receive orders now: operational, with an active store key and a server that confirmed a position of the events at least once. */
  readonly accepting: boolean;
  /** The server of the place was seen in the last 150 seconds. */
  readonly online: boolean;
  readonly delivery: { readonly enabled: boolean; readonly priceListId: string | null; readonly minimumCents: number | null; readonly costs: PlaceOrdering['delivery']['costs'] };
  readonly pickup: { readonly enabled: boolean; readonly priceListId: string | null; readonly minimumCents: number | null };
  readonly table: PlaceOrdering['table'];
  /** The hours that limit the orders, `null` when the place never configured any. */
  readonly hours: HoursView | null;
}

/** One page of orders of the public API. */
export interface PublicOrdersPage {
  readonly items: PublicOrder[];
  readonly page: PageInfo;
}

/** The orders of the public API (`doc/Public-API.md`): what an integration with a public key does with its own orders. Every read and write is limited to the orders the key itself created, in the places of its perimeter. */
export interface PublicOrdersService {
  /**
   * What a place accepts now.
   *
   * @throws {AppError} `NOT_FOUND` when the place does not exist or is outside the perimeter of the key.
   */
  ordering(principal: ApiKeyPrincipal, access: GroupAccess, placeId: ObjectId): Promise<PublicOrdering>;
  /**
   * Creates an order: validates everything it can report together, checks that the place can receive it, takes one from the budget of the place and writes the order and its event in one transaction; the server of the place is told after the commit.
   *
   * @throws {AppError} `VALIDATION_ERROR` with a detail for every problem found; `CONFLICT` on `placeId` (`notAccepting`, `placeOffline`) or `reference` (`taken`); `RATE_LIMITED` over the budget of the place; `SERVICE_UNAVAILABLE` when an index is missing or a read exceeds its time limit.
   */
  create(principal: ApiKeyPrincipal, access: GroupAccess, body: PublicOrderBody): Promise<PublicOrder>;
  /** @throws {AppError} `NOT_FOUND` when the order does not exist, was made by another key or is outside the perimeter of the key. */
  get(principal: ApiKeyPrincipal, access: GroupAccess, orderId: ObjectId): Promise<PublicOrder>;
  /** @throws {AppError} `NOT_FOUND` for a place that is outside the perimeter; `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue. */
  list(principal: ApiKeyPrincipal, access: GroupAccess, query: PublicOrdersQuery): Promise<PublicOrdersPage>;
  /**
   * Cancels an order that is `pending` or `accepted`; one that is canceled already is returned as it is, with no new event.
   *
   * @throws {AppError} `NOT_FOUND` as for {@link PublicOrdersService.get}; `CONFLICT` on `status`/`notCancelable` for any other state.
   */
  cancel(principal: ApiKeyPrincipal, access: GroupAccess, orderId: ObjectId, body: CancellationBody): Promise<PublicOrder>;
}

/** Collaborators of {@link createPublicOrdersService}. */
export interface PublicOrdersServiceDeps {
  readonly databases: Databases;
  readonly callers: ApiKeyCallers;
  readonly catalog: OrderingCatalogRepository;
  readonly orders: PublicOrdersRepository;
  readonly state: Pick<StoreStateReader, 'assess'>;
  readonly keys: Pick<StoreKeysRepository, 'findActiveOfPlace'>;
  readonly events: Pick<StoreEventsRepository, 'presences'>;
  readonly announcer: Pick<StoreEventsService, 'announce'>;
  /** The guards of the unique index of the orders and of the unique index of the events: an order is written only when both are there. */
  readonly orderIndexes: KeyIndexGuard;
  readonly eventIndexes: KeyIndexGuard;
  readonly limiter: Pick<RateLimiter, 'consume'>;
  /** The creations one key may make in one point of sale per minute. */
  readonly keyPlaceBudget: { readonly bucket: string; readonly limit: number };
  /** The budget of the creations of one place over every key: the counter and how many per minute. */
  readonly placeBudget: { readonly bucket: string; readonly limit: number };
  readonly now: () => number;
  /** Generator of the ids of new orders. */
  readonly newId?: () => ObjectId;
}

/** The statuses an integrator may cancel from. */
const CANCELABLE = Object.freeze(['pending', 'accepted'] as const);

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });

/** The currency of a company: its code when it is three capital letters (it is part of a path of the settings), else the euro. */
const currencyOf = (code: string | null): string => (code !== null && /^[A-Z]{3}$/.test(code) ? code : 'EUR');

/**
 * Builds the service of the orders of the public API.
 *
 * @param deps The collaborators.
 */
export function createPublicOrdersService(deps: PublicOrdersServiceDeps): PublicOrdersService {
  const { databases, callers, catalog, orders, state, keys, events, announcer, limiter, placeBudget } = deps;
  /** Takes one creation from a budget, or refuses with `429` and when to try again. */
  const spend = async (budget: { readonly bucket: string; readonly limit: number }, key: string): Promise<void> => {
    const decision = await limiter.consume(budget.bucket, key, budget.limit);
    if (!decision.allowed) {
      throw new AppError('RATE_LIMITED', { headers: { 'Retry-After': String(decision.resetSeconds) } });
    }
  };
  const newId = deps.newId ?? (() => new ObjectId());
  const nowDate = () => new Date(deps.now());

  /** The perimeter of a read of orders: the places of the key when it is limited to some, always only the orders it made. */
  const scopeOf = (principal: ApiKeyPrincipal, caller: Awaited<ReturnType<ApiKeyCallers['callerOf']>>): PublicOrderScope => ({ apiKeyId: principal.keyId, ...(caller.scope.kind === 'places' ? { placeIds: caller.scope.placeIds } : {}) });

  /** The rules of a place, from its stored document. */
  const orderingFor = async (caller: Awaited<ReturnType<ApiKeyCallers['callerOf']>>, access: GroupAccess, place: Document): Promise<PlaceOrdering> => {
    const companyId: unknown = place['companyId'];
    const currency = companyId instanceof ObjectId ? currencyOf(await catalog.currency(caller, access, companyId)) : 'EUR';
    return orderingOf(place, { delivery: access.features.delivery, rooms: access.features.rooms }, currency);
  };

  /** What is known of the server of a place, and the state of its channel. */
  const channelFor = async (access: GroupAccess, placeId: ObjectId): Promise<{ readonly channel: ChannelState; readonly presence: StoreChannelPresence | undefined }> => {
    const [assessment, key, presences] = await Promise.all([state.assess(access.groupId, placeId, nowDate()), keys.findActiveOfPlace(access.groupId, placeId), events.presences([placeId])]);
    const presence = presences[0];
    return { channel: channelOf({ operational: assessment.kind === 'ok', hasKey: key !== null, ackedSeq: presence?.ackedSeq ?? null, seenAt: presence?.seenAt ?? null }, deps.now()), presence };
  };

  /** The ids of the products and the modifiers an order names, without repetitions. */
  const idsOf = (body: PublicOrderBody): ObjectId[] => [...new Map(body.products.flatMap((line) => [line.productId, ...(line.modifiers ?? []).map((modifier) => modifier.productId)]).map((id) => [id.toHexString(), id])).values()];

  /** The products, the categories and what the prices need, read in one query each. */
  const readCatalog = async (caller: Awaited<ReturnType<ApiKeyCallers['callerOf']>>, access: GroupAccess, body: PublicOrderBody): Promise<{ products: Map<string, Document>; categories: Map<string, Document> }> => {
    const found = await catalog.products(caller, access, idsOf(body));
    const products = new Map(found.map((document) => [(document['_id'] as ObjectId).toHexString(), document]));
    const categoryIds = [...new Map(found.flatMap((document) => (Array.isArray(document['categories']) ? (document['categories'] as unknown[]) : [])).flatMap((id) => (id instanceof ObjectId ? [id] : typeof id === 'string' && /^[0-9a-f]{24}$/.test(id) ? [ObjectId.createFromHexString(id)] : [])).map((id) => [id.toHexString(), id])).values()];
    const documents = categoryIds.length === 0 ? [] : await catalog.categories(caller, access, categoryIds);
    return { products, categories: new Map(documents.map((document) => [(document['_id'] as ObjectId).toHexString(), document])) };
  };

  /** The customer of an order, as the validated body gave it. */
  const customerOf = (body: PublicOrderBody): PublicOrderCustomer | null => {
    const customer = body.customer;
    if (customer === undefined || customer === null) {
      return null;
    }
    const address = customer.address;
    return {
      name: customer.name ?? null,
      telephone: customer.telephone ?? null,
      email: customer.email ?? null,
      address: address === undefined || address === null ? null : { street: address.street ?? null, postcode: address.postcode ?? null, city: address.city ?? null, province: address.province ?? null, country: address.country ?? null, notes: address.notes ?? null, latitude: address.latitude ?? null, longitude: address.longitude ?? null },
    };
  };

  /** Reads an order of the key, in the scope of the key: one that does not exist, was made by another key or is outside the perimeter is the same `404`. */
  const readOne = async (principal: ApiKeyPrincipal, access: GroupAccess, orderId: ObjectId): Promise<{ caller: Awaited<ReturnType<ApiKeyCallers['callerOf']>>; scope: PublicOrderScope; document: Document }> => {
    const caller = await callers.callerOf(principal);
    const scope = scopeOf(principal, caller);
    const document = await orders.findOne(caller, access, scope, orderId);
    if (document === null) {
      throw new AppError('NOT_FOUND');
    }
    return { caller, scope, document };
  };

  return {
    ordering: async (principal, access, placeId) => {
      const caller = await callers.callerOf(principal);
      const place = await catalog.place(caller, access, placeId);
      if (place === null) {
        throw new AppError('NOT_FOUND');
      }
      const ordering = await orderingFor(caller, access, place);
      const { channel } = await channelFor(access, placeId);
      return {
        placeId: placeId.toHexString(),
        timezone: ordering.timezone,
        currency: ordering.currency,
        accepting: channel.accepting,
        online: channel.online,
        delivery: ordering.delivery,
        pickup: { enabled: ordering.pickup.enabled, priceListId: ordering.pickup.priceListId, minimumCents: ordering.pickup.minimumCents },
        table: ordering.table,
        hours: hoursViewOf(ordering),
      };
    },

    create: async (principal, access, body) => {
      const caller = await callers.callerOf(principal);
      const nowMs = deps.now();
      const issues: ErrorDetail[] = [...structureIssues(body)];
      const type = typeOfBody(body);
      const place = await catalog.place(caller, access, body.placeId);
      if (place === null) {
        issues.push({ field: 'placeId', issue: 'notFound' });
      }
      let ordering: PlaceOrdering | null = null;
      let priceListId: string | null = null;
      let usefulMs = nowMs;
      if (place !== null && type !== null) {
        ordering = await orderingFor(caller, access, place);
        const checks = placeChecks(body, type, ordering, nowMs);
        issues.push(...checks.issues);
        priceListId = checks.priceListId;
        usefulMs = checks.usefulMs;
      }
      if (issues.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: issues });
      }
      const rules = ordering!;
      const orderType: PublicOrderType = type!;
      const { channel, presence } = await channelFor(access, body.placeId);
      if (!serviceOf(rules, orderType).enabled || !channel.accepting) {
        throw conflict('placeId', 'notAccepting');
      }
      if ((orderType === 'table' || usefulMs <= nowMs + NEEDS_SERVER_WITHIN_MS) && !channel.reachable) {
        throw conflict('placeId', 'placeOffline');
      }
      if (idsOf(body).length > ORDER_MAX_DISTINCT_PRODUCTS) {
        throw new AppError('VALIDATION_ERROR', { details: [{ field: 'products', issue: 'maxItems' }] });
      }
      const { products, categories } = await readCatalog(caller, access, body);
      const catalogProblems = catalogIssues(body, body.placeId, products, categories, nowMs);
      if (catalogProblems.length > 0) {
        throw new AppError('VALIDATION_ERROR', { details: catalogProblems });
      }
      const lines = body.products.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        grossCents: line.grossCents,
        note: line.note ?? null,
        modifiers: (line.modifiers ?? []).map((modifier) => ({ productId: modifier.productId, type: modifier.type, quantity: modifier.quantity, grossCents: modifier.grossCents })),
      }));
      const priced = new Map<string, PricedProduct>([...products].map(([id, document]) => [id, pricedProductOf(document)]));
      const draft: PublicOrderDraft = {
        placeId: body.placeId,
        apiKeyId: principal.keyId,
        reference: body.reference,
        type: orderType,
        tableId: body.tableId ?? null,
        seats: body.seats ?? null,
        priceListId: body.priceListId ?? priceListId,
        deliveryDate: body.deliveryDate ?? null,
        customer: customerOf(body),
        note: body.note ?? null,
        lines,
        shippingCents: body.shippingCents ?? 0,
        discountCents: body.discountCents ?? 0,
        totalCents: body.totalCents,
        currency: rules.currency,
        payments: (body.payments ?? []).map((payment) => ({ id: payment.id, method: payment.method, amountCents: payment.amountCents, paidAt: payment.paidAt ?? null })),
        priceMismatch: priceMismatchOf(lines, priceListId, priced, rules.timezone, nowMs),
      };
      if (!(await deps.orderIndexes.ensure(caller, access)) || !(await deps.eventIndexes.ensure(caller, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      // An order that exists already is refused before it costs the place one of its creations.
      if (await orders.taken(caller, access, publicKeyOf(principal.keyId, body.placeId, body.reference))) {
        throw conflict('reference', 'taken');
      }
      // The key's own share of the place comes first, so one integrator never takes the whole budget of the place from the others.
      await spend(deps.keyPlaceBudget, `${principal.keyId.toHexString()}:${body.placeId.toHexString()}`);
      await spend(placeBudget, body.placeId.toHexString());
      const id = newId();
      const now = nowDate();
      let seq: number;
      try {
        seq = await inGroupTransaction(caller, access, databases, async (session) => {
          const recorded = await recordStoreEvent(databases, session, caller, access, body.placeId, { type: 'order.created', resourceId: id }, now);
          await orders.insert(caller, access, buildPublicOrderDocument(draft, id, recorded, now), session);
          return recorded;
        });
      } catch (error) {
        throw isPublicKeyTaken(error) ? conflict('reference', 'taken') : error;
      }
      await announcer.announce(access.groupId, body.placeId, seq);
      return toPublicOrder(buildPublicOrderDocument(draft, id, seq, now), presence!.ackedSeq, deps.now());
    },

    get: async (principal, access, orderId) => {
      const { document } = await readOne(principal, access, orderId);
      const [presence] = await events.presences([document['placeId'] as ObjectId]);
      return toPublicOrder(document, presence?.ackedSeq ?? null, deps.now());
    },

    list: async (principal, access, query) => {
      const caller = await callers.callerOf(principal);
      const scope = scopeOf(principal, caller);
      if (query.placeId !== undefined && (await catalog.place(caller, access, query.placeId)) === null) {
        throw new AppError('NOT_FOUND');
      }
      const limit = query.limit ?? PUBLIC_ORDERS_DEFAULT_PAGE;
      const after = query.cursor === undefined ? null : decodeOrdersCursor(query.cursor);
      // One more than asked is read, to know whether another page follows.
      const found = await orders.list(
        caller,
        access,
        scope,
        {
          ...(query.placeId === undefined ? {} : { placeId: query.placeId }),
          ...(query.type === undefined ? {} : { type: query.type }),
          ...(query.status === undefined ? {} : { status: query.status }),
          ...(query.reference === undefined ? {} : { reference: query.reference }),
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
      const nowMs = deps.now();
      return { items: kept.map((document) => toPublicOrder(document, acked.get((document['placeId'] as ObjectId).toHexString()) ?? null, nowMs)), page: { limit, next } };
    },

    cancel: async (principal, access, orderId, body) => {
      const { caller, scope, document } = await readOne(principal, access, orderId);
      const placeId = document['placeId'] as ObjectId;
      if (!(await deps.eventIndexes.ensure(caller, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const now = nowDate();
      const outcome = await inGroupTransaction(caller, access, databases, async (session) => {
        const changed = await orders.change(caller, access, scope, orderId, { from: CANCELABLE, to: 'canceled', by: 'integrator', now, ...(body.reason === undefined || body.reason === null ? {} : { reason: body.reason }) }, session);
        if (changed === null) {
          // Not cancelable: the order the write found is the one that tells why (another write may have moved it between the two).
          const current = await orders.findOne(caller, access, scope, orderId, session);
          if (current !== null && statusOf((current['floodCloud'] as Document | undefined)?.['status']) === 'canceled') {
            return { document: current, seq: null };
          }
          throw conflict('status', 'notCancelable');
        }
        const seq = await recordStoreEvent(databases, session, caller, access, placeId, { type: 'order.canceled', resourceId: orderId }, now);
        await orders.setEventSeq(caller, access, scope, orderId, seq, session);
        return { document: { ...changed, floodCloud: { ...(changed['floodCloud'] as Document), eventSeq: seq } }, seq };
      });
      if (outcome.seq !== null) {
        await announcer.announce(access.groupId, placeId, outcome.seq);
      }
      const [presence] = await events.presences([placeId]);
      return toPublicOrder(outcome.document, presence?.ackedSeq ?? null, deps.now());
    },
  };
}
