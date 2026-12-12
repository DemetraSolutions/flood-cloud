import { createHmac, randomUUID } from 'node:crypto';
import type { Document, Filter, ObjectId } from 'mongodb';
import { actorOf } from '../../shared/activity-log/actor.ts';
import type { ActivityLog } from '../../shared/activity-log/activity-log.ts';
import { recordDataChange } from '../../shared/activity-log/data-change.ts';
import type { ClientContext } from '../../shared/http/client-context.ts';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { ErrorDetail } from '../../shared/http/errors.ts';
import { canonicalJson } from '../../shared/http/etag.ts';
import { listParamsOf, listSearch } from '../../shared/http/list.ts';
import type { Secret } from '../../shared/security/secret.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { FLITE_LIST } from './flite.list.ts';
import { toDetail, toListItem } from './flite.mapper.ts';
import type { FliteDetail, FliteListItem } from './flite.mapper.ts';
import { fliteLegacyPasswordHash } from './flite.password.ts';
import type { FliteRepository } from './flite.repository.ts';
import type { CreateFliteAccountBody, FliteAccountsCountQuery, FliteAccountsQuery, PatchFliteAccountBody } from './flite.schemas.ts';
import { dealerFilter } from './flite.scope.ts';
import type { FliteAccount } from './flite.types.ts';

/** The largest exact count of the accounts: above it the count says so (`capped`). */
export const FLITE_COUNT_CAP = 100_000;

/** A page of accounts in their list form. */
export interface FliteListing {
  readonly items: readonly FliteListItem[];
  readonly page: PageInfo;
}

/** An account with the version of its stored data: the `ETag` of the response and the `If-Match` of the next write. */
export interface FliteResult {
  readonly account: FliteDetail;
  readonly version: string;
}

/** How many accounts match a search and filters. */
export interface FliteCount {
  /** The number of accounts, at most {@link FLITE_COUNT_CAP}. */
  readonly total: number;
  /** `true` when there are more than {@link FLITE_COUNT_CAP}: `total` is then the cap. */
  readonly capped: boolean;
}

/** The accounts of the fLite app: listed, read, created and changed by the PSA (all of them) and by the dealers (the ones assigned to them). */
export interface FliteService {
  /**
   * Lists the accounts of the perimeter of the caller.
   *
   * @param principal The authenticated caller (the route requires `flite:read`).
   * @param query Validated query.
   * @throws {AppError} `FORBIDDEN` when a dealer asks for another dealer or for `none`; `VALIDATION_ERROR` on `cursor`/`format`.
   */
  list(principal: AuthPrincipal, query: FliteAccountsQuery): Promise<FliteListing>;
  /**
   * Counts the accounts that match the same search and filters as the list.
   *
   * @param principal The authenticated caller.
   * @param query Validated query.
   * @throws {AppError} `FORBIDDEN` as {@link list}.
   */
  count(principal: AuthPrincipal, query: FliteAccountsCountQuery): Promise<FliteCount>;
  /**
   * Reads one account.
   *
   * @param principal The authenticated caller.
   * @param id Id of the account.
   * @throws {AppError} `NOT_FOUND` when it does not exist or is not in the perimeter of the caller.
   */
  get(principal: AuthPrincipal, id: ObjectId): Promise<FliteResult>;
  /**
   * Creates an account in the shape the legacy fLite server reads. The e-mail (without regard to case) and the VAT number must not belong to another account.
   *
   * @param principal The authenticated caller (the route requires `flite:write`).
   * @param body Validated body.
   * @param client Request context.
   * @throws {AppError} `FLITE_PASSWORD_UNAVAILABLE` (no pepper configured), `FORBIDDEN` (a dealer that sends `dealerId`), `VALIDATION_ERROR` (unknown dealer or province), `CONFLICT` (e-mail or VAT number taken).
   */
  create(principal: AuthPrincipal, body: CreateFliteAccountBody, client: ClientContext): Promise<FliteResult>;
  /**
   * Changes an account field by field.
   *
   * @param principal The authenticated caller.
   * @param id Id of the account.
   * @param expected The version the caller read (`If-Match`).
   * @param patch Validated changes.
   * @param client Request context.
   * @throws {AppError} `NOT_FOUND`, `PRECONDITION_FAILED`, `FORBIDDEN` (a dealer that sends `demo` or `dealerId`), `FLITE_PASSWORD_UNAVAILABLE`, `VALIDATION_ERROR` (empty change, unknown dealer or province, a company or store the account does not have), `CONFLICT`.
   */
  update(principal: AuthPrincipal, id: ObjectId, expected: string, patch: PatchFliteAccountBody, client: ClientContext): Promise<FliteResult>;
}

/** Collaborators of {@link createFliteService}. */
export interface FliteServiceDeps {
  readonly repository: FliteRepository;
  /** The names of the dealers by hexadecimal id (the registry, or the user name of a dealer that has no registry document); an id that is not a dealer is not in the map. */
  readonly dealers: { readDealers(ids: readonly ObjectId[]): Promise<ReadonlyMap<string, { readonly name: string }>> };
  /** The provinces of the country of the accounts (the codes), or `null` when they are not known (then only the format of the code is checked). */
  readonly provinces: () => Promise<ReadonlySet<string> | null>;
  /** The pepper of the fLite password hashes (`FLITE_PASSWORD_PEPPER`), or `null` when it is not configured. */
  readonly pepper: Secret | null;
  readonly activityLog: ActivityLog;
  /** Secret key of the versions (`VERSION_HMAC_KEY`). */
  readonly versionKey: Buffer;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

const invalid = (details: readonly ErrorDetail[]): AppError => new AppError('VALIDATION_ERROR', { details });
const notAllowed = (field: string): AppError => new AppError('FORBIDDEN', { details: [{ field, issue: 'notAllowed' }] });

/** The end of the year of an instant, UTC: 31 December 23:59:59.999, the end of the subscription of a new account. */
export function endOfYear(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), 11, 31, 23, 59, 59, 999));
}

/**
 * Builds the fLite accounts service.
 *
 * The documents are the legacy's: the fLite app keeps logging in against the legacy server, which reads this collection, so an account is written in the shape the legacy writes (the whole company and store lists at creation, then only the
 * leaves of the first company and of its first store), the password is saved in the legacy format (`flite.password.ts`) and the `sessions` of the app are never read or changed. The uniqueness of the e-mail and of the VAT number is kept here, with a
 * check and the write in one transaction on a lock document: it holds against this backend only, not against a write of the legacy server (which has no such check either).
 *
 * @param deps Repository, dealers, provinces, pepper, activity log, version key and clock.
 */
export function createFliteService(deps: FliteServiceDeps): FliteService {
  const { repository, activityLog } = deps;
  const date = (): Date => new Date(deps.now());

  /** The version of an account: HMAC-SHA256 of its data (the ones the response shows, the dealer by id) with the secret key of the server, bound to the account. */
  const versionOf = (account: FliteAccount): string =>
    createHmac('sha256', deps.versionKey)
      .update(canonicalJson({ kind: 'fliteAccount', account: { ...toDetail(account, new Map(), new Date(0)), expired: undefined, dealer: account.dealerId?.toHexString() ?? null } }))
      .digest('base64url');

  /** The names of the dealers of some accounts. */
  const namesOf = async (accounts: readonly FliteAccount[]): Promise<ReadonlyMap<string, string>> => {
    const ids = new Map<string, ObjectId>();
    for (const account of accounts) {
      if (account.dealerId !== null) {
        ids.set(account.dealerId.toHexString(), account.dealerId);
      }
    }
    const found = ids.size === 0 ? new Map<string, { readonly name: string }>() : await deps.dealers.readDealers([...ids.values()]);
    return new Map([...found].map(([id, dealer]) => [id, dealer.name]));
  };

  const resultOf = async (account: FliteAccount): Promise<FliteResult> => ({ account: toDetail(account, await namesOf([account]), date()), version: versionOf(account) });

  /** The perimeter of a caller, from his authentication: the PSA sees everything, a dealer the accounts assigned to him. */
  const scopeOf = (principal: AuthPrincipal): Filter<Document> => {
    if (principal.scope.kind === 'platform') {
      return {};
    }
    // Only the PSA and the dealers hold the permission (the route says so): any other perimeter is refused here too.
    if (principal.scope.kind !== 'dealer') {
      throw new AppError('FORBIDDEN');
    }
    return dealerFilter({ kind: 'dealer', id: principal.userId });
  };

  /** The conditions of a list or a count: the perimeter, the dealer, the state and the expiry. */
  const conditionsOf = (principal: AuthPrincipal, query: Pick<FliteAccountsQuery, 'dealerId' | 'status' | 'demo' | 'expired'>): Filter<Document> => {
    const conditions: Filter<Document>[] = [scopeOf(principal)];
    if (query.dealerId !== undefined) {
      if (principal.scope.kind === 'dealer') {
        // A dealer may only name himself.
        if (query.dealerId === 'none' || !query.dealerId.equals(principal.userId)) {
          throw new AppError('FORBIDDEN');
        }
      } else {
        conditions.push(dealerFilter(query.dealerId === 'none' ? { kind: 'none' } : { kind: 'dealer', id: query.dealerId }));
      }
    }
    if (query.status !== undefined) {
      conditions.push(query.status === 'active' ? { status: true } : { status: { $ne: true } });
    }
    if (query.demo !== undefined) {
      conditions.push(query.demo === 'true' ? { demo: true } : { demo: { $ne: true } });
    }
    if (query.expired !== undefined) {
      const now = date();
      conditions.push(query.expired === 'true' ? { subscriptionExpiration: { $lt: now } } : { $or: [{ subscriptionExpiration: { $gte: now } }, { subscriptionExpiration: { $not: { $type: 'date' } } }] });
    }
    return { $and: conditions };
  };

  /** The codes of provinces that are not provinces of the country: a problem on the field. */
  const provinceProblems = async (fields: ReadonlyArray<readonly [string, string | undefined]>): Promise<ErrorDetail[]> => {
    const asked = fields.filter(([, code]) => code !== undefined);
    if (asked.length === 0) {
      return [];
    }
    const known = await deps.provinces();
    return known === null ? [] : asked.filter(([, code]) => !known.has(code!)).map(([field]) => ({ field, issue: 'incorrect' }));
  };

  /** The dealer of a request of the PSA must exist. */
  const dealerProblem = async (dealerId: ObjectId | null | undefined): Promise<ErrorDetail[]> =>
    dealerId === null || dealerId === undefined || (await deps.dealers.readDealers([dealerId])).has(dealerId.toHexString()) ? [] : [{ field: 'dealerId', issue: 'incorrect' }];

  const pepperOrFail = (): Secret => {
    if (deps.pepper === null) {
      throw new AppError('FLITE_PASSWORD_UNAVAILABLE');
    }
    return deps.pepper;
  };

  const takenError = (taken: { readonly email: boolean; readonly vatNumber: boolean }): AppError | null => {
    const details: ErrorDetail[] = [...(taken.email ? [{ field: 'email', issue: 'taken' }] : []), ...(taken.vatNumber ? [{ field: 'company.vatNumber', issue: 'taken' }] : [])];
    return details.length === 0 ? null : new AppError('CONFLICT', { details });
  };

  const log = (principal: AuthPrincipal, client: ClientContext, id: ObjectId, action: 'fliteAccount.created' | 'fliteAccount.updated', metadata?: Readonly<Record<string, string | boolean>>) =>
    recordDataChange(activityLog, {
      actor: actorOf(principal),
      resource: { type: 'fliteAccount', id: id.toHexString() },
      action,
      before: undefined,
      after: undefined,
      ...(metadata === undefined ? {} : { metadata }),
      requestId: client.requestId,
      ...(client.ip === null ? {} : { ip: client.ip }),
    });

  return {
    list: async (principal, query) => {
      const { accounts, page } = await repository.list(conditionsOf(principal, query), listParamsOf(query, FLITE_LIST));
      const names = await namesOf(accounts);
      const now = date();
      return { items: accounts.map((account) => toListItem(account, names, now)), page };
    },

    count: async (principal, query) => {
      const filter: Filter<Document> = { $and: [conditionsOf(principal, query), listSearch(listParamsOf(query, FLITE_LIST), FLITE_LIST)] };
      const found = await repository.count(filter, FLITE_COUNT_CAP);
      return { total: Math.min(found, FLITE_COUNT_CAP), capped: found > FLITE_COUNT_CAP };
    },

    get: async (principal, id) => {
      const account = await repository.findById(id, scopeOf(principal));
      if (account === null) {
        throw new AppError('NOT_FOUND');
      }
      return resultOf(account);
    },

    create: async (principal, body, client) => {
      const pepper = pepperOrFail();
      if (principal.scope.kind === 'dealer' && body.dealerId !== undefined) {
        throw notAllowed('dealerId');
      }
      const dealerId = principal.scope.kind === 'dealer' ? principal.userId : (body.dealerId ?? null);
      const problems = [...(await dealerProblem(dealerId)), ...(await provinceProblems([['company.province', body.company.province], ['store.province', body.store.province]]))];
      if (problems.length > 0) {
        throw invalid(problems);
      }
      const now = date();
      const companyId = randomUUID();
      const document: Document = {
        dealerId,
        subscriptionExpiration: endOfYear(now),
        id: randomUUID(),
        name: body.name,
        surname: body.surname,
        email: body.email,
        password: fliteLegacyPasswordHash(body.password, pepper),
        companies: [
          {
            id: companyId,
            companyName: body.company.companyName,
            vatNumber: body.company.vatNumber,
            fiscalCode: body.company.fiscalCode,
            address: body.company.address,
            zipCode: body.company.zipCode,
            city: body.company.city,
            provinceId: body.company.province,
            stores: [
              {
                id: randomUUID(),
                companyId,
                name: body.store.name,
                address: body.store.address,
                zipCode: body.store.zipCode,
                city: body.store.city,
                provinceId: body.store.province,
                email: body.store.email ?? '',
                phone: body.store.phone ?? '',
                sectors: body.store.sectors,
              },
            ],
          },
        ],
        sessions: [],
        status: true,
        demo: false,
        createdAt: now,
        updatedAt: now,
      };
      await repository.ensureLock(now);
      const id = await repository.transaction(async (session) => {
        await repository.lock(session, now);
        const taken = takenError(await repository.findTaken({ email: body.email, vatNumber: body.company.vatNumber }, null, session));
        if (taken !== null) {
          throw taken;
        }
        return repository.insert(document, session);
      });
      await log(principal, client, id, 'fliteAccount.created');
      return resultOf((await repository.findById(id, {}))!);
    },

    update: async (principal, id, expected, patch, client) => {
      const scope = scopeOf(principal);
      if (principal.scope.kind === 'dealer') {
        for (const field of ['demo', 'dealerId'] as const) {
          if (patch[field] !== undefined) {
            throw notAllowed(field);
          }
        }
      }
      const now = date();
      const set = setOf(patch, now);
      const changed = changedFields(patch);
      if (changed.length === 0) {
        throw invalid([{ field: '(body)', issue: 'required' }]);
      }
      // The first company and store must exist for the leaves below them to be written: without the check MongoDB would make a document of the missing array.
      const needs: Filter<Document>[] = [...(patch.company === undefined && patch.store === undefined ? [] : [{ 'companies.0': { $exists: true } }]), ...(patch.store === undefined ? [] : [{ 'companies.0.stores.0': { $exists: true } }])];
      const requires: Filter<Document> = needs.length === 0 ? {} : { $and: needs };
      const hash = patch.password === undefined ? undefined : fliteLegacyPasswordHash(patch.password, pepperOrFail());
      if (hash !== undefined) {
        set['password'] = hash;
      }
      const problems = [...(await dealerProblem(patch.dealerId)), ...(await provinceProblems([['company.province', patch.company?.province], ['store.province', patch.store?.province]]))];
      if (problems.length > 0) {
        throw invalid(problems);
      }
      await repository.ensureLock(now);
      const updated = await repository.transaction(async (session) => {
        await repository.lock(session, now);
        const before = await repository.findById(id, scope, session);
        if (before === null) {
          throw new AppError('NOT_FOUND');
        }
        if (versionOf(before) !== expected) {
          throw new AppError('PRECONDITION_FAILED');
        }
        const missing = [...(patch.company !== undefined && before.company === null ? ['company'] : []), ...(patch.store !== undefined && before.store === null ? ['store'] : [])];
        if (missing.length > 0) {
          throw invalid(missing.map((field) => ({ field, issue: 'incorrect' })));
        }
        const taken = takenError(await repository.findTaken({ ...(patch.email === undefined ? {} : { email: patch.email }), ...(patch.company?.vatNumber === undefined ? {} : { vatNumber: patch.company.vatNumber }) }, id, session));
        if (taken !== null) {
          throw taken;
        }
        if (!(await repository.update(id, scope, requires, set, session))) {
          throw new AppError('PRECONDITION_FAILED');
        }
        return (await repository.findById(id, scope, session))!;
      });
      await log(principal, client, id, 'fliteAccount.updated', { fields: changed.join(','), passwordChanged: patch.password !== undefined });
      return resultOf(updated);
    },
  };
}

/** The legacy path of each field of the company in the first company of the document. */
const COMPANY_PATHS: Readonly<Record<string, string>> = Object.freeze({
  companyName: 'companyName',
  vatNumber: 'vatNumber',
  fiscalCode: 'fiscalCode',
  address: 'address',
  zipCode: 'zipCode',
  city: 'city',
  province: 'provinceId',
});

/** The legacy path of each field of the store in the first store of the first company. */
const STORE_PATHS: Readonly<Record<string, string>> = Object.freeze({ name: 'name', address: 'address', zipCode: 'zipCode', city: 'city', province: 'provinceId', email: 'email', phone: 'phone', sectors: 'sectors' });

/** The `$set` of a change: the leaves of the first company (`companies.0.<leaf>`) and of its first store (`companies.0.stores.0.<leaf>`), never an array as a whole, and the date of the change. The password is added by the caller. */
function setOf(patch: PatchFliteAccountBody, now: Date): Record<string, unknown> {
  const set: Record<string, unknown> = {};
  for (const field of ['status', 'name', 'surname', 'email', 'subscriptionExpiration', 'demo', 'dealerId'] as const) {
    if (patch[field] !== undefined) {
      set[field] = patch[field];
    }
  }
  for (const [field, path] of Object.entries(COMPANY_PATHS)) {
    const value = (patch.company as Record<string, unknown> | undefined)?.[field];
    if (value !== undefined) {
      set[`companies.0.${path}`] = value;
    }
  }
  for (const [field, path] of Object.entries(STORE_PATHS)) {
    const value = (patch.store as Record<string, unknown> | undefined)?.[field];
    if (value !== undefined) {
      // A contact that is removed (`null`) is saved as the empty text the legacy writes for it.
      set[`companies.0.stores.0.${path}`] = value === null ? '' : value;
    }
  }
  set['updateDate'] = now;
  return set;
}

/** The names of the fields a change carries (never their values), for the activity log. */
function changedFields(patch: PatchFliteAccountBody): string[] {
  const top = (['status', 'name', 'surname', 'email', 'password', 'subscriptionExpiration', 'demo', 'dealerId'] as const).filter((field) => patch[field] !== undefined);
  return [...top, ...Object.keys(patch.company ?? {}).map((field) => `company.${field}`), ...Object.keys(patch.store ?? {}).map((field) => `store.${field}`)];
}
