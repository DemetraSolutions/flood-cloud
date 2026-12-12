import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { MAX_CLOSURE_LINES } from '../../db/billing-closures-schema.ts';
import { monthOf, monthsLeft } from './activations.period.ts';
import { feeFactsOf, monthlyFee } from './activations.pricing.ts';
import type { ActivationsRepository, DealerTarget, GroupFacts } from './activations.repository.ts';
import { cleanName, cleanText } from './activations.names.ts';
import type { ActivationTotals, Line, LineFlag, RenewalTotals, Section } from './activations.types.ts';
import { dateOf } from '../flite/flite.mapper.ts';
import { dealerIdOf } from '../flite/flite.scope.ts';
import type { ActivationWindow } from '../../shared/security/scope/mirror-activations.ts';
import type { PriceList } from '../settings/price-list.ts';

/** The key of the dealer of a group in the buckets: the hexadecimal id of the dealer, or `none` for the groups with no dealer. */
export const dealerKeyOf = (group: Pick<GroupFacts, 'dealerId'>): string => (group.dealerId === null ? 'none' : group.dealerId.toHexString());

/** Limits of a computation (tests lower them). */
export interface EngineLimits {
  /** Most places one computation reads: more is a data problem and an error. */
  readonly maxPlaces: number;
  /** Most lines one dealer keeps: the 16 MB limit of a closure document is far above it. */
  readonly maxLines: number;
  /** Places read from the database at a time. */
  readonly batch: number;
}

/** The limits in force. */
export const DEFAULT_LIMITS: EngineLimits = Object.freeze({ maxPlaces: 200_000, maxLines: MAX_CLOSURE_LINES, batch: 500 });

/** What a computation gathers for one dealer. */
export interface Bucket {
  readonly dealerId: ObjectId | null;
  readonly lines: Line[];
  /** More lines than the limit: the lines are incomplete and must not be used (the totals are complete). */
  overflow: boolean;
  /** The places and the fLite accounts: every line counts here. */
  places: number;
  monthlyCents: number;
  amountCents: number;
  anomalies: number;
  /** The share of the fLite accounts in `places`, `monthlyCents` and `amountCents`. */
  fliteAccounts: number;
  fliteMonthlyCents: number;
  fliteAmountCents: number;
}

/** What a computation reads and decides. */
export interface Computation {
  readonly repository: Pick<ActivationsRepository, 'readPlaces' | 'readFliteAccounts'>;
  /** The groups that count, by hexadecimal id. */
  readonly groups: ReadonlyMap<string, GroupFacts>;
  /** The groups to read (`null`: every group, the others are dropped here; an empty list: no place is read). */
  readonly groupIds: readonly ObjectId[] | null;
  /** Which dealers' fLite accounts to bill too; absent: the fLite accounts are not read at all. The window is the one of the creation date of the accounts. */
  readonly fliteTarget?: DealerTarget;
  /** The window of the activation date. */
  readonly window: ActivationWindow;
  /** The invoice the lines are for. */
  readonly section: Section;
  /** The prices a dealer pays, by dealer key. */
  readonly pricesOf: (dealerKey: string) => PriceList;
  /** The instant that decides `expired`. */
  readonly now: Date;
  /** Whether to keep the lines (a summary needs the totals only). */
  readonly keepLines: boolean;
  readonly limits: EngineLimits;
  /**
   * The detail view's own rule for the months: the year of "now" (Rome) when set. A place activated in an earlier year counts a full year (12, it is a renewal now); one of that year or a later one counts the months
   * left of its year. `null` for the statements, the closures and the summary, which count the months left of the activation year whatever it is.
   */
  readonly referenceYear?: number | null;
  /**
   * Called once for every place that became a line (never for the ones left out as anomalies), with the line, the copy of the place as projected, its group and its dealer key. It lets a caller aggregate
   * on the fly without keeping the lines (the statistics read every place of a perimeter and must not hold them).
   */
  readonly observe?: (line: Line, place: Document, group: GroupFacts, dealerKey: string) => void;
  /** Called once for every fLite account that became a line, with the line and its dealer key (the statistics count them apart from the places). */
  readonly observeFlite?: (line: Line, dealerKey: string) => void;
}

/**
 * The months a line of an activation date is charged. The month of the activation is never paid: an activation of May pays June to December; a line of the renewals pays one instalment; the detail view's own rule (`referenceYear`)
 * charges a full year for an activation of an earlier year. The same rule for a place and for an fLite account.
 */
function monthsOf(computation: Computation, activatedAt: Date): number {
  const activation = monthOf(activatedAt);
  const fullYear = computation.referenceYear != null && activation.year < computation.referenceYear;
  return computation.section === 'activations' ? (fullYear ? 12 : monthsLeft(activation)) : 1;
}

/**
 * The line of an fLite account: it is billed like a place (the month of the creation is not paid, then the instalment of the renewals), with the price of the `fliteAccount` service of its dealer. A disabled account and one whose
 * subscription ended are billed all the same and flagged.
 */
function fliteLineOf(computation: Computation, account: Document, prices: PriceList): Line {
  const createdAt: unknown = account['createdAt'];
  const activatedAt = createdAt instanceof Date && !Number.isNaN(createdAt.getTime()) ? createdAt : (account['_id'] as ObjectId).getTimestamp();
  const expiration = dateOf(account['subscriptionExpiration']);
  const companies: unknown = account['companies'];
  const company: unknown = Array.isArray(companies) ? (companies as unknown[])[0] : undefined;
  const stores: unknown = typeof company === 'object' && company !== null ? (company as { stores?: unknown }).stores : undefined;
  const store: unknown = Array.isArray(stores) ? (stores as unknown[])[0] : undefined;
  const unit = prices.services.fliteAccount;
  const months = monthsOf(computation, activatedAt);
  const flagged: ReadonlyArray<readonly [LineFlag, boolean]> = [
    ['fliteDisabled', account['status'] !== true],
    ['fliteExpired', expiration !== null && expiration.getTime() < computation.now.getTime()],
  ];
  const id = account['_id'] as ObjectId;
  const email = cleanText(account['email'], 254);
  return {
    groupId: id,
    groupName: cleanName(email),
    companyId: id,
    companyName: cleanName(typeof company === 'object' && company !== null ? (company as { companyName?: unknown }).companyName : undefined),
    placeId: id,
    placeName: cleanName(typeof store === 'object' && store !== null ? (store as { name?: unknown }).name : undefined),
    activatedAt,
    plan: null,
    items: [{ key: 'fliteAccount', quantity: 1, unitCents: unit, amountCents: unit }],
    monthlyCents: unit,
    months,
    amountCents: unit * months,
    flags: flagged.filter(([, on]) => on).map(([flag]) => flag),
    product: 'flite',
    email,
  };
}

function lineOf(computation: Computation, place: Document, company: Document, group: GroupFacts, prices: PriceList): Line {
  const insertDate: unknown = place['insertDate'];
  const dated = insertDate instanceof Date && !Number.isNaN(insertDate.getTime());
  const activatedAt = dated ? insertDate : (place['_id'] as ObjectId).getTimestamp();
  const facts = feeFactsOf(place, company, group.switches);
  const fee = monthlyFee(facts, prices);
  const expiration: unknown = place['expirationDate'];
  const flagged: ReadonlyArray<readonly [LineFlag, boolean]> = [
    ['unpricedPlan', fee.unpricedPlan],
    ['activationDateFromId', !dated],
    ['expired', expiration instanceof Date && expiration.getTime() < computation.now.getTime()],
    ['groupSuspended', group.suspended],
    ['companyDisabled', company['status'] === false],
  ];
  const months = monthsOf(computation, activatedAt);
  return {
    groupId: group.id,
    groupName: group.name,
    companyId: company['_id'] as ObjectId,
    companyName: cleanName(company['name']),
    placeId: place['_id'] as ObjectId,
    placeName: cleanName(place['name']),
    activatedAt,
    plan: facts.plan,
    items: fee.items,
    monthlyCents: fee.monthlyCents,
    months,
    amountCents: fee.monthlyCents * months,
    flags: flagged.filter(([, on]) => on).map(([flag]) => flag),
    devices: { desks: facts.desks, kiosks: facts.kiosks, handhelds: facts.handhelds },
  };
}

/**
 * Computes the lines of one section: the places activated in the window for the groups that count and, when the computation asks for them, the fLite accounts created in the window. The places are read batch by batch, each joined with its company and
 * its group, priced with the prices of its dealer; a place whose company is missing, in another group or in the trash is left out and counted as an anomaly, and one whose group does not count is dropped without a trace. The fLite accounts (the
 * demo ones are never read) are priced with the `fliteAccount` price of the dealer of the account, by the same rule of the months; they have no company to check, so they are never an anomaly. The lines and the totals are gathered by dealer.
 *
 * @param computation What to read and how.
 * @returns The bucket of every dealer that has a place, an fLite account or an anomaly, by dealer key.
 * @throws {AppError} `SERVICE_UNAVAILABLE` when a read exceeds its time limit.
 * @throws {Error} When the window holds more places (or more fLite accounts) than the limit.
 */
export async function compute(computation: Computation): Promise<Map<string, Bucket>> {
  const { limits } = computation;
  const buckets = new Map<string, Bucket>();
  const bucketOf = (key: string, dealerId: ObjectId | null): Bucket => {
    let bucket = buckets.get(key);
    if (bucket === undefined) {
      bucket = { dealerId, lines: [], overflow: false, places: 0, monthlyCents: 0, amountCents: 0, anomalies: 0, fliteAccounts: 0, fliteMonthlyCents: 0, fliteAmountCents: 0 };
      buckets.set(key, bucket);
    }
    return bucket;
  };
  const keep = (bucket: Bucket, line: Line): void => {
    if (computation.keepLines) {
      if (bucket.lines.length < limits.maxLines) {
        bucket.lines.push(line);
      } else {
        bucket.overflow = true;
      }
    }
  };

  let scanned = 0;
  let after: ObjectId | null = null;
  // With no group there is no place to read (and the read refuses an empty list of groups).
  while (computation.groupIds === null || computation.groupIds.length > 0) {
    const batch = await computation.repository.readPlaces(computation.window, computation.groupIds, after, limits.batch);
    scanned += batch.length;
    if (scanned > limits.maxPlaces) {
      throw new Error(`The billing reads more than ${String(limits.maxPlaces)} places`);
    }
    for (const record of batch) {
      const groupId: unknown = record.place['groupId'];
      const group = groupId instanceof ObjectId ? computation.groups.get(groupId.toHexString()) : undefined;
      if (group === undefined) {
        continue;
      }
      const key = dealerKeyOf(group);
      const bucket = bucketOf(key, group.dealerId);
      if (record.company === null || record.company['trash'] === true) {
        bucket.anomalies += 1;
        continue;
      }
      const line = lineOf(computation, record.place, record.company, group, computation.pricesOf(key));
      bucket.places += 1;
      bucket.monthlyCents += line.monthlyCents;
      bucket.amountCents += line.amountCents;
      computation.observe?.(line, record.place, group, key);
      keep(bucket, line);
    }
    if (batch.length < limits.batch) {
      break;
    }
    after = batch[batch.length - 1]!.place['_id'] as ObjectId;
  }

  if (computation.fliteTarget !== undefined) {
    let scannedAccounts = 0;
    let afterAccount: ObjectId | null = null;
    for (;;) {
      const batch = await computation.repository.readFliteAccounts(computation.window, computation.fliteTarget, afterAccount, limits.batch);
      scannedAccounts += batch.length;
      if (scannedAccounts > limits.maxPlaces) {
        throw new Error(`The billing reads more than ${String(limits.maxPlaces)} fLite accounts`);
      }
      for (const account of batch) {
        const dealerId = dealerIdOf(account['dealerId']);
        const key = dealerId === null ? 'none' : dealerId.toHexString();
        const bucket = bucketOf(key, dealerId);
        const line = fliteLineOf(computation, account, computation.pricesOf(key));
        bucket.places += 1;
        bucket.monthlyCents += line.monthlyCents;
        bucket.amountCents += line.amountCents;
        bucket.fliteAccounts += 1;
        bucket.fliteMonthlyCents += line.monthlyCents;
        bucket.fliteAmountCents += line.amountCents;
        computation.observeFlite?.(line, key);
        keep(bucket, line);
      }
      if (batch.length < limits.batch) {
        break;
      }
      afterAccount = batch[batch.length - 1]!['_id'] as ObjectId;
    }
  }
  return buckets;
}

/**
 * The totals of the activations of a bucket: the places and the fLite accounts together, with the share of the fLite accounts apart.
 *
 * @param bucket The bucket, or `undefined` for a dealer with nothing.
 */
export function activationTotalsOf(bucket: Bucket | undefined): ActivationTotals {
  return {
    places: bucket?.places ?? 0,
    monthlyCents: bucket?.monthlyCents ?? 0,
    amountCents: bucket?.amountCents ?? 0,
    projection12Cents: (bucket?.monthlyCents ?? 0) * 12,
    anomalies: bucket?.anomalies ?? 0,
    flite: { accounts: bucket?.fliteAccounts ?? 0, monthlyCents: bucket?.fliteMonthlyCents ?? 0, amountCents: bucket?.fliteAmountCents ?? 0 },
  };
}

/**
 * The totals of the renewals of a bucket: the annual fee of the park and its instalment, one twelfth of it, which is exactly the sum of the monthly fees; the fLite accounts are in the park, with their share apart.
 *
 * @param bucket The bucket, or `undefined` for a dealer with nothing.
 */
export function renewalTotalsOf(bucket: Bucket | undefined): RenewalTotals {
  return {
    places: bucket?.places ?? 0,
    annualCents: (bucket?.monthlyCents ?? 0) * 12,
    instalmentCents: bucket?.monthlyCents ?? 0,
    anomalies: bucket?.anomalies ?? 0,
    flite: { accounts: bucket?.fliteAccounts ?? 0, annualCents: (bucket?.fliteMonthlyCents ?? 0) * 12, instalmentCents: bucket?.fliteMonthlyCents ?? 0 },
  };
}
