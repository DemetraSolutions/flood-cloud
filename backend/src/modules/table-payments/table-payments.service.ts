import { ObjectId } from 'mongodb';
import type { ClientSession, Document } from 'mongodb';
import type { Databases } from '../../db/databases.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { Logger } from '../../shared/logging/logger.ts';
import { createBudgetSpender } from '../../shared/security/rate-limit/budget.ts';
import type { Budget } from '../../shared/security/rate-limit/budget.ts';
import type { RateLimiter } from '../../shared/security/rate-limit/rate-limiter.ts';
import type { IntegratorPermission } from '../../shared/security/rbac/integrator-permissions.ts';
import { groupAccessFor } from '../../shared/security/scope/group-access.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { GroupsRepository } from '../../shared/security/scope/groups.repository.ts';
import type { IntegratorPrincipal, ScopeHolder } from '../../shared/security/scope/principal.ts';
import type { KeyIndexGuard } from '../../shared/security/scope/key-index-guard.ts';
import type { IntegratorsRepository } from '../integrators/integrators.repository.ts';
import type { GrantResolver } from '../partner/resolve-grant.ts';
import { decodeOrdersCursor, encodeOrdersCursor } from '../public-orders/public-orders.cursor.ts';
import type { StoreEventType } from '../store-events/store-events.document.ts';
import type { StoreEventsService } from '../store-events/store-events.service.ts';
import { projectBill } from '../table-bills/table-bills.projection.ts';
import type { LedgerFacts } from '../table-bills/table-bills.projection.ts';
import type { TableBillReader } from '../table-bills/table-bills.repository.ts';
import type { StoreReadiness } from '../table-bills/table-bills.service.ts';
import { readStoredBill } from '../table-bills/table-bills.stored.ts';
import { sanitizeName } from '../table-qr/table-qr.names.ts';
import type { TableQrResolver, TableTarget } from '../table-qr/table-qr.resolver.ts';
import { aliveHolds, isStale, ledgerFactsOf } from './table-payments.ledger.ts';
import { toTablePaymentView } from './table-payments.mapper.ts';
import type { TablePaymentView } from './table-payments.mapper.ts';
import { checkAmounts, planConfirmation, planHold, planRehold } from './table-payments.plan.ts';
import type { Refusal } from './table-payments.plan.ts';
import { duplicateOf } from './table-payments.repository.ts';
import type { TablePaymentRefsRepository, TablePaymentsRepository } from './table-payments.repository.ts';
import type { BillPrecondition, ConfirmationBody, HoldBody, PaymentsQuery } from './table-payments.schemas.ts';
import { TABLE_PAYMENTS_DEFAULT_PAGE } from './table-payments.schemas.ts';
import { createHeldReleaser } from './table-payments.release.ts';
import { createPaymentTransactions } from './table-payments.tx.ts';
import type { Done, PaymentTransactions } from './table-payments.tx.ts';
import { HOLD_MS, MAX_LEDGERS_EXPIRED_PER_READ, MAX_PAYMENTS_PER_BILL, ledgerIdOf } from './table-payments.types.ts';
import type { StoredPayment } from './table-payments.types.ts';

/** What a hold needs from the request besides the body: the key that makes it idempotent and the tag of the bill the payer read. */
export interface HoldCommand {
  readonly body: HoldBody;
  /** The `Idempotency-Key` of the request. */
  readonly idempotencyKey: string;
  /** The `If-Match` of the request, parsed. */
  readonly precondition: BillPrecondition;
}

/** One page of payments. */
export interface TablePaymentsPage {
  readonly items: TablePaymentView[];
  readonly page: PageInfo;
}

/** The payments of the tables of the integrators of the partner API (`doc/Tasks.md` 9-quattuorvicies.3-septies): a payment is held on the ledger of the bill, collected by the integrator, confirmed, and applied by the till. Every operation on a payment is bound to the integrator that made it. */
export interface TablePaymentsService {
  /**
   * Holds an amount of the bill of the table a code stands for, for five minutes. The code is resolved by the same resolver as the read of the bill (same checks, same uniform `404`); the bill, the payments of the ledger and the limits are read inside one transaction that also writes the hold and its event, so concurrent holds can never take
   * more than what is left.
   *
   * @param principal The authenticated integrator.
   * @param input The body, the idempotency key and the precondition.
   * @throws {AppError} `NOT_FOUND` (as the resolution, and a grant without the permission to write), `VALIDATION_ERROR` (the amounts and the lines), `CONFLICT` (`bill`: `noOpenBill`, `notSynced`, `billSplit`, `placeOffline`, `notAccepting`, `paid`, `billChanged`; `lines`/`linesUnavailable`; `amountCents`/`exceedsRemaining`; `reference`/`duplicateReference`; `payment`: `tableHoldLimit`, `integratorHoldLimit`, `billLimit`),
   *   `PRECONDITION_FAILED` (the bill is the one read but changed since), `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.
   */
  hold(principal: IntegratorPrincipal, input: HoldCommand): Promise<TablePaymentView>;
  /**
   * Reports that the integrator collected a hold. Idempotent for the same collection; within ten minutes after the hold ran out it is held again in the same transaction, if the bill takes it.
   *
   * @param principal The authenticated integrator.
   * @param id The payment.
   * @param body How it was collected and the reference at the provider.
   * @throws {AppError} `NOT_FOUND`, `CONFLICT` (`payment`: `holdExpired`, `released`; `providerReference`/`alreadyConfirmed`), `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.
   */
  confirm(principal: IntegratorPrincipal, id: ObjectId, body: ConfirmationBody): Promise<TablePaymentView>;
  /**
   * Gives a hold up. Repeating it, or releasing a hold that ran out, changes nothing and answers the state the payment is in.
   *
   * @param principal The authenticated integrator.
   * @param id The payment.
   * @throws {AppError} `NOT_FOUND`, `CONFLICT` (`providerReference`/`alreadyConfirmed`: the payment was confirmed), `RATE_LIMITED`, `SERVICE_UNAVAILABLE`.
   */
  release(principal: IntegratorPrincipal, id: ObjectId): Promise<TablePaymentView>;
  /**
   * Reads a payment. A hold that ran out is turned into `expired` (with its event) before the answer.
   *
   * @param principal The authenticated integrator.
   * @param id The payment.
   * @throws {AppError} `NOT_FOUND` for a payment that does not exist, is of another integrator, or is in a place the grant no longer covers.
   */
  get(principal: IntegratorPrincipal, id: ObjectId): Promise<TablePaymentView>;
  /**
   * A page of the payments of the integrator in a place, in the order of the last change: all of them, one reference, or the changes since an instant.
   *
   * @param principal The authenticated integrator.
   * @param query The place (required) and the filters.
   * @throws {AppError} `NOT_FOUND` for a place the integrator cannot reach, `VALIDATION_ERROR` on `cursor`/`format`.
   */
  list(principal: IntegratorPrincipal, query: PaymentsQuery): Promise<TablePaymentsPage>;
  /**
   * What the payments of the cloud say about a bill (for the read of the bill): the holds that ran out are turned into `expired` first.
   *
   * @param target What the code resolved to.
   * @param billId The bill.
   */
  ledgerFacts(target: TableTarget, billId: string): Promise<LedgerFacts>;
  /**
   * Releases every hold still `held` of an integrator (all of them when `integratorId` is `null`) in a group: what happens when its access ends. Idempotent.
   *
   * @param groupId The group.
   * @param integratorId The integrator, or `null`.
   * @throws {AppError} `SERVICE_UNAVAILABLE` when the indexes of the events are not there.
   */
  releaseHeld(groupId: ObjectId, integratorId: ObjectId | null): Promise<void>;
}

/** Collaborators of {@link createTablePaymentsService}. */
export interface TablePaymentsServiceDeps {
  readonly databases: Databases;
  readonly resolver: Pick<TableQrResolver, 'resolveTarget'>;
  readonly reader: TableBillReader;
  readonly grant: GrantResolver;
  readonly groups: Pick<GroupsRepository, 'findAccess' | 'resolveCluster'>;
  readonly integrators: Pick<IntegratorsRepository, 'findById'>;
  readonly payments: TablePaymentsRepository;
  readonly refs: TablePaymentRefsRepository;
  /** What is known of the server of a point of sale (`createStoreReadiness`). */
  readonly store: (access: GroupAccess, placeId: ObjectId) => Promise<StoreReadiness>;
  readonly announcer: Pick<StoreEventsService, 'announce'>;
  /** The guards of the unique indexes of the payments and of the events: a hold is made only when both are there. */
  readonly paymentIndexes: KeyIndexGuard;
  readonly eventIndexes: KeyIndexGuard;
  readonly limiter: Pick<RateLimiter, 'consume'>;
  /** The holds one integrator may make in one point of sale per minute. */
  readonly integratorPlaceBudget: Budget;
  /** The holds of all the integrators in one point of sale per minute. */
  readonly placeBudget: Budget;
  /** The largest amount of one payment in cents (`TABLE_PAYMENTS_MAX_AMOUNT_CENTS`). */
  readonly maxAmountCents: number;
  readonly logger: Logger;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
  /** Generator of the ids of new payments. */
  readonly newId?: () => ObjectId;
  /** The transactions of the group with the recorder of the events and the bell; defaults to the real ones over `databases` (tests give their own). */
  readonly transactions?: PaymentTransactions;
}

const READ: readonly IntegratorPermission[] = Object.freeze(['tablePayments:read', 'tablePayments:write']);
const WRITE: readonly IntegratorPermission[] = Object.freeze(['tablePayments:write']);

/** The error of a refusal of a plan. */
const refused = (refusal: Refusal): AppError => new AppError(refusal.status === 409 ? 'CONFLICT' : 'VALIDATION_ERROR', { details: [{ field: refusal.field, issue: refusal.issue }] });

const conflict = (field: string, issue: string): AppError => new AppError('CONFLICT', { details: [{ field, issue }] });

/** The holder of a verified group (what the reads of its database are bound to). */
const holderOf = (groupId: ObjectId): ScopeHolder => ({ scope: { kind: 'group', groupId } });

/** What a transaction decided: a payment, or the refusal that is thrown once what the transaction did (the holds it turned into `expired`) is committed. */
type Decision = { readonly payment: StoredPayment } | { readonly refusal: Refusal };

/**
 * Builds the service of the payments of the tables.
 *
 * @param deps The collaborators.
 */
export function createTablePaymentsService(deps: TablePaymentsServiceDeps): TablePaymentsService {
  const { databases, payments, refs, announcer } = deps;
  const spend = createBudgetSpender(deps.limiter);
  const newId = deps.newId ?? (() => new ObjectId());

  const transactions = deps.transactions ?? createPaymentTransactions(databases, announcer);
  const transact = transactions.run;
  const { tell } = transactions;

  /** Turns the holds that ran out into `expired`, each with the event `tablePayment.released`, inside a transaction that has the ledger locked. Returns the payments as they are after. */
  const settle = async (holder: ScopeHolder, access: GroupAccess, session: ClientSession, record: (type: StoreEventType, id: ObjectId) => Promise<void>, current: readonly StoredPayment[], nowMs: number): Promise<StoredPayment[]> => {
    const now = new Date(nowMs);
    const settled: StoredPayment[] = [];
    for (const payment of current) {
      if (isStale(payment, nowMs)) {
        await payments.update(holder, access, payment.id, { status: 'expired' }, now, session);
        await record('tablePayment.released', payment.id);
        settled.push({ ...payment, status: 'expired', updatedAt: now });
      } else {
        settled.push(payment);
      }
    }
    return settled;
  };

  /** The grant of the integrator in a group and a place, checked once for any of the accepted permissions: a permission the integrator may never have is `403`, anything the grant does not give is the uniform `404`. */
  const grantFor = async (principal: IntegratorPrincipal, groupId: ObjectId, placeId: ObjectId, permissions: readonly IntegratorPermission[]): Promise<void> => {
    await deps.grant(principal, { groupId, placeId, permission: permissions });
  };

  /** The payments of a ledger inside a transaction or outside it. A ledger that holds more than {@link MAX_PAYMENTS_PER_BILL} counting payments cannot happen (the limit is checked under the lock of the ledger): when it does, the state is not trusted and nothing is decided on a partial view of it: `503`. */
  const ledgerOf = async (holder: ScopeHolder, access: GroupAccess, ledgerId: string, session?: ClientSession): Promise<StoredPayment[]> => {
    const found = await payments.ofLedger(holder, access, ledgerId, session);
    if (found.length > MAX_PAYMENTS_PER_BILL) {
      deps.logger.error('the ledger of a bill of a table holds more payments than the limit', { ledgerId });
      throw new AppError('SERVICE_UNAVAILABLE');
    }
    return found;
  };

  /** The group, the place and the verified access of a payment named by its id: the payment must be the integrator's, the grant must still hold, the group must be reachable; anything else is the same `404`. */
  const reach = async (principal: IntegratorPrincipal, id: ObjectId, permissions: readonly IntegratorPermission[]): Promise<{ readonly holder: ScopeHolder; readonly access: GroupAccess; readonly placeId: ObjectId }> => {
    if (!permissions.some((permission) => principal.maxPermissions.has(permission))) {
      throw new AppError('FORBIDDEN');
    }
    const ref = await refs.find(id);
    if (ref === null || !ref.integratorId.equals(principal.integratorId)) {
      throw new AppError('NOT_FOUND');
    }
    await grantFor(principal, ref.groupId, ref.placeId, permissions);
    const holder = holderOf(ref.groupId);
    const access = await groupAccessFor(deps.groups, holder, ref.groupId.toHexString());
    if (access === null) {
      throw new AppError('NOT_FOUND');
    }
    return { holder, access, placeId: ref.placeId };
  };

  /** Makes sure the indexes of the events are there before a transaction records one. */
  const ensureEvents = async (holder: ScopeHolder, access: GroupAccess): Promise<void> => {
    if (!(await deps.eventIndexes.ensure(holder, access))) {
      throw new AppError('SERVICE_UNAVAILABLE');
    }
  };

  /** Turns the holds of a ledger that ran out into `expired` (in a transaction of their own), when the indexes of the events allow it; when they do not, nothing is written and the reads show the holds as run out all the same. */
  const expireLedger = async (holder: ScopeHolder, access: GroupAccess, placeId: ObjectId, ledgerId: string): Promise<void> => {
    if (!(await deps.eventIndexes.ensure(holder, access))) {
      return;
    }
    const nowMs = deps.now();
    const done = await transact(holder, access, placeId, nowMs, async (session, record) => {
      await payments.bumpLedger(holder, access, ledgerId, new Date(nowMs), session);
      await settle(holder, access, session, record, await ledgerOf(holder, access, ledgerId, session), nowMs);
    });
    await tell(access, placeId, done.seq);
  };

  /** Reads a payment of the integrator; a hold that ran out is turned into `expired` first. */
  const readOne = async (holder: ScopeHolder, access: GroupAccess, id: ObjectId, integratorId: ObjectId): Promise<StoredPayment> => {
    let payment = await payments.findOne(holder, access, id, integratorId);
    if (payment !== null && isStale(payment, deps.now())) {
      await expireLedger(holder, access, payment.placeId, payment.ledgerId);
      payment = await payments.findOne(holder, access, id, integratorId);
    }
    if (payment === null) {
      throw new AppError('NOT_FOUND');
    }
    return payment;
  };

  const viewOf = (payment: StoredPayment): TablePaymentView => toTablePaymentView(payment, deps.now());

  return {
    hold: async (principal, input) => {
      const { body } = input;
      const early = checkAmounts(body, deps.maxAmountCents);
      if (early !== null) {
        throw refused(early);
      }
      // The grant must give the permission to write payments for the place of the code, or the code leads to nothing: the same `404`.
      const target = await deps.resolver.resolveTarget(principal, body.code, 'tablePayments:write');
      const { holder, access, placeId, tableId } = target;
      if (!(await deps.paymentIndexes.ensure(holder, access)) || !(await deps.eventIndexes.ensure(holder, access))) {
        throw new AppError('SERVICE_UNAVAILABLE');
      }
      const first = readStoredBill(await deps.reader.read(holder, access, placeId, tableId), placeId, tableId);
      if (first.kind === 'none') {
        throw conflict('bill', 'noOpenBill');
      }
      if (first.kind === 'unsynced') {
        throw conflict('bill', 'notSynced');
      }
      if (target.billId !== null && target.billId !== first.billId) {
        throw conflict('bill', 'billChanged');
      }
      const key = { placeId, tableId, billId: first.billId };
      const ledgerId = ledgerIdOf(key);
      const [readiness, integrator] = await Promise.all([deps.store(access, placeId), deps.integrators.findById(principal.integratorId)]);
      if (integrator === null) {
        throw new AppError('NOT_FOUND');
      }
      const subject = principal.integratorId.toHexString();
      const where = placeId.toHexString();
      await spend(deps.integratorPlaceBudget, `${subject}:${where}`);
      await spend(deps.placeBudget, where);
      const nowMs = deps.now();
      const now = new Date(nowMs);
      await payments.ensureLedger(holder, access, key, now);
      await payments.ensureCap(holder, access, principal.integratorId, placeId, now);
      const id = newId();
      let recorded = false as boolean;
      try {
        const done = await transact(holder, access, placeId, nowMs, async (session, record): Promise<Decision> => {
          await payments.bumpLedger(holder, access, ledgerId, now, session);
          // The count of the holds of the integrator in the place is read under the lock of its own counter: holds on different tables cannot both pass the cap.
          await payments.bumpCap(holder, access, principal.integratorId, placeId, now, session);
          const stored = readStoredBill(await deps.reader.read(holder, access, placeId, tableId, session), placeId, tableId);
          if (stored.kind !== 'synced' || stored.billId !== key.billId) {
            throw conflict('bill', 'billChanged');
          }
          const ref = target.refOf(stored.billId);
          if (ref !== input.precondition.ref) {
            throw conflict('bill', 'billChanged');
          }
          if (stored.rev !== input.precondition.rev) {
            throw new AppError('PRECONDITION_FAILED');
          }
          const settled = await settle(holder, access, session, record, await ledgerOf(holder, access, ledgerId, session), nowMs);
          const timestampIds = new Map<string, string>();
          for (const product of Array.isArray(stored.stored['products']) ? (stored.stored['products'] as Document[]) : []) {
            const timestampId: unknown = product['timestampId'];
            if (typeof timestampId === 'string') {
              timestampIds.set(target.lineRefOf(stored.billId, timestampId), timestampId);
            }
          }
          const bill = projectBill(stored.stored, {
            currency: 'EUR',
            ref,
            lineIdOf: (timestampId) => target.lineRefOf(stored.billId, timestampId),
            placeOnline: readiness.online,
            storeAccepts: readiness.acceptsTablePayments,
            ledger: ledgerFactsOf(settled, nowMs),
          });
          const plan = planHold({
            bill,
            request: { amountCents: body.amountCents, tipCents: body.tipCents, ...(body.lines === undefined ? {} : { lines: body.lines }) },
            limits: { billPayments: settled.length, tableHolds: aliveHolds(settled, nowMs), integratorPlaceHolds: await payments.aliveHolds(holder, access, principal.integratorId, placeId, now, session) },
            checkChannel: true,
          });
          if (!plan.ok) {
            return { refusal: plan.refusal };
          }
          const payment: StoredPayment = {
            id,
            ledgerId,
            placeId,
            tableId,
            billId: stored.billId,
            billRef: ref,
            integratorId: principal.integratorId,
            integratorName: sanitizeName(integrator.name),
            reference: body.reference,
            idempotencyKey: input.idempotencyKey,
            status: 'held',
            amountCents: plan.amountCents,
            tipCents: body.tipCents,
            lines: plan.lines.map((line) => ({ ...line, timestampId: timestampIds.get(line.lineId)! })),
            holdExpiresAt: new Date(nowMs + HOLD_MS),
            method: null,
            providerReference: null,
            confirmedAt: null,
            outcome: null,
            createdAt: now,
            updatedAt: now,
          };
          // The map is written before the payment (the payment cannot be reached by its id without it) and is idempotent: a transaction the driver repeats writes it again.
          await refs.record({ id, groupId: access.groupId, placeId, integratorId: principal.integratorId }, now);
          recorded = true;
          try {
            await payments.insert(holder, access, payment, session);
          } catch (error) {
            if (duplicateOf(error) === null) {
              throw error;
            }
            throw conflict('reference', 'duplicateReference');
          }
          await record('tablePayment.held', id);
          return { payment };
        });
        await tell(access, placeId, done.seq);
        if ('refusal' in done.decision) {
          throw refused(done.decision.refusal);
        }
        return viewOf(done.decision.payment);
      } catch (error) {
        // A refusal the transaction threw (an `AppError`) means it was aborted: nothing was written, and the entry of the map is for a payment that does not exist. Any other failure leaves the entry: the commit may have happened.
        if (recorded && error instanceof AppError) {
          await refs.forget(id);
        }
        throw error;
      }
    },

    confirm: async (principal, id, body) => {
      const { holder, access, placeId } = await reach(principal, id, WRITE);
      await ensureEvents(holder, access);
      const nowMs = deps.now();
      const now = new Date(nowMs);
      let claimed = false as boolean;
      let done: Done<Decision>;
      try {
        done = await transact(holder, access, placeId, nowMs, async (session, record): Promise<Decision> => {
          const found = await payments.findOne(holder, access, id, principal.integratorId, session);
          if (found === null) {
            throw new AppError('NOT_FOUND');
          }
          await payments.bumpLedger(holder, access, found.ledgerId, now, session);
          const settled = await settle(holder, access, session, record, await ledgerOf(holder, access, found.ledgerId, session), nowMs);
          const self = settled.find((payment) => payment.id.equals(id)) ?? found;
          const plan = planConfirmation(self, body, nowMs);
          if (plan.kind === 'refused') {
            return { refusal: plan.refusal };
          }
          if (plan.kind === 'repeat') {
            return { payment: self };
          }
          if (plan.kind === 'rehold') {
            // The hold ran out and the money is collected: the payment goes through only if the bill, as it is now, takes it again (the same bill, an amount that is left, lines that are free), whoever is online.
            const stored = readStoredBill(await deps.reader.read(holder, access, placeId, self.tableId, session), placeId, self.tableId);
            const refusal = (): Decision => ({ refusal: { status: 409, field: 'payment', issue: 'holdExpired' } });
            if (stored.kind !== 'synced' || stored.billId !== self.billId) {
              return refusal();
            }
            const others = settled.filter((payment) => !payment.id.equals(id));
            const bill = projectBill(stored.stored, { currency: 'EUR', ref: self.billRef, lineIdOf: (timestampId) => timestampId, placeOnline: true, storeAccepts: true, ledger: ledgerFactsOf(others, nowMs) });
            if (planRehold(bill, { amountCents: self.amountCents, lines: self.lines.map((line) => ({ lineId: line.timestampId, quantity: line.quantity })), billPayments: others.length }) !== null) {
              return refusal();
            }
          }
          const claim = await refs.claimProvider({ integratorId: principal.integratorId, providerReference: body.providerReference, paymentId: id, groupId: access.groupId }, now);
          if (claim === 'taken') {
            throw conflict('providerReference', 'alreadyConfirmed');
          }
          claimed = claimed || claim === 'new';
          try {
            await payments.update(holder, access, id, { status: 'confirmed', method: body.method, providerReference: body.providerReference, confirmedAt: now }, now, session);
          } catch (error) {
            if (duplicateOf(error) === null) {
              throw error;
            }
            throw conflict('providerReference', 'alreadyConfirmed');
          }
          await record('tablePayment.confirmed', id);
          return { payment: { ...self, status: 'confirmed', method: body.method, providerReference: body.providerReference, confirmedAt: now, updatedAt: now } };
        });
      } catch (error) {
        // The transaction was aborted with a refusal: nothing of it was written, so the collection it claimed is free again. Any other failure leaves the claim: the commit may have happened.
        if (claimed && error instanceof AppError) {
          await refs.releaseProvider(principal.integratorId, body.providerReference, id);
        }
        throw error;
      }
      await tell(access, placeId, done.seq);
      if ('refusal' in done.decision) {
        throw refused(done.decision.refusal);
      }
      return viewOf(done.decision.payment);
    },

    release: async (principal, id) => {
      const { holder, access, placeId } = await reach(principal, id, WRITE);
      await ensureEvents(holder, access);
      const nowMs = deps.now();
      const now = new Date(nowMs);
      const done = await transact(holder, access, placeId, nowMs, async (session, record): Promise<Decision> => {
        const found = await payments.findOne(holder, access, id, principal.integratorId, session);
        if (found === null) {
          throw new AppError('NOT_FOUND');
        }
        await payments.bumpLedger(holder, access, found.ledgerId, now, session);
        const settled = await settle(holder, access, session, record, await ledgerOf(holder, access, found.ledgerId, session), nowMs);
        const self = settled.find((payment) => payment.id.equals(id)) ?? found;
        if (self.status === 'held') {
          await payments.update(holder, access, id, { status: 'released' }, now, session);
          await record('tablePayment.released', id);
          return { payment: { ...self, status: 'released', updatedAt: now } };
        }
        if (self.status === 'expired' || self.status === 'released') {
          return { payment: self };
        }
        return { refusal: { status: 409, field: 'providerReference', issue: 'alreadyConfirmed' } };
      });
      await tell(access, placeId, done.seq);
      if ('refusal' in done.decision) {
        throw refused(done.decision.refusal);
      }
      return viewOf(done.decision.payment);
    },

    get: async (principal, id) => {
      const { holder, access } = await reach(principal, id, READ);
      return viewOf(await readOne(holder, access, id, principal.integratorId));
    },

    list: async (principal, query) => {
      if (!READ.some((permission) => principal.maxPermissions.has(permission))) {
        throw new AppError('FORBIDDEN');
      }
      const groupId = await refs.groupOfPlace(query.placeId);
      if (groupId === null) {
        throw new AppError('NOT_FOUND');
      }
      await grantFor(principal, groupId, query.placeId, READ);
      const holder = holderOf(groupId);
      const access = await groupAccessFor(deps.groups, holder, groupId.toHexString());
      if (access === null) {
        throw new AppError('NOT_FOUND');
      }
      const limit = query.limit ?? TABLE_PAYMENTS_DEFAULT_PAGE;
      const after = query.cursor === undefined ? null : decodeOrdersCursor(query.cursor);
      const filter = { integratorId: principal.integratorId, placeId: query.placeId, ...(query.reference === undefined ? {} : { reference: query.reference }), ...(query.updatedSince === undefined ? {} : { updatedSince: query.updatedSince }) };
      const page = async (): Promise<StoredPayment[]> => payments.list(holder, access, filter, after === null ? null : { updatedAt: after.updateDate, id: after.id }, limit + 1);
      let found = await page();
      // At most {@link MAX_LEDGERS_EXPIRED_PER_READ} ledgers are written by one read: the view shows the others as expired already, and the next read turns them.
      const stale = [...new Set(found.slice(0, limit).filter((payment) => isStale(payment, deps.now())).map((payment) => payment.ledgerId))].slice(0, MAX_LEDGERS_EXPIRED_PER_READ);
      if (stale.length > 0) {
        for (const ledgerId of stale) {
          await expireLedger(holder, access, query.placeId, ledgerId);
        }
        found = await page();
      }
      const kept = found.slice(0, limit);
      const last = kept[kept.length - 1];
      const next = found.length > limit ? encodeOrdersCursor({ updateDate: last!.updatedAt, id: last!.id }) : null;
      return { items: kept.map(viewOf), page: { limit, next } };
    },

    ledgerFacts: async (target, billId) => {
      const ledgerId = ledgerIdOf({ placeId: target.placeId, tableId: target.tableId, billId });
      let current = await ledgerOf(target.holder, target.access, ledgerId);
      if (current.some((payment) => isStale(payment, deps.now()))) {
        await expireLedger(target.holder, target.access, target.placeId, ledgerId);
        current = await ledgerOf(target.holder, target.access, ledgerId);
      }
      return ledgerFactsOf(current, deps.now());
    },

    releaseHeld: createHeldReleaser({ databases, groups: deps.groups, payments, announcer, eventIndexes: deps.eventIndexes, now: deps.now, transactions }),
  };
}
