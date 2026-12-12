import { ObjectId } from 'mongodb';
import { inGroupTransaction, sessionDatabases } from '../../db/session-databases.ts';
import type { Databases } from '../../db/databases.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { ScopeHolder } from '../../shared/security/scope/principal.ts';
import { createNumberingRepository } from './numbering.repository.ts';
import type { NumberingRepository, NumberingSetup } from './numbering.repository.ts';
import type { NumberingIndexGuard } from './numbering.indexes.ts';
import { NUMBERING_SERIES, fiscalYearOf, localDay, numberingBase, resolvePrefixSuffix } from './numbering.resolve.ts';
import type { NumberingAnomaly, NumberingSeries, PrefixSuffixPosition } from './numbering.resolve.ts';

/** What a caller says to reserve a number: the company and the point of sale (already resolved and checked by the caller), the series and the date of the document. Nothing else comes from a client. */
export interface ReserveNumberInput {
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly series: NumberingSeries;
  /** The date of the document: its fiscal year is the calendar year of this instant in the time zone of the point of sale. */
  readonly date: Date;
  /** The sectional the caller chose for the document (one of the sectionals of the company; a name the company does not have falls back as for a point of sale); when absent the sectional of the point of sale, then of the cash desks, then none applies. */
  readonly prefixSuffix?: string;
}

/** The number a document was given. */
export interface NumberReservation {
  /** The number, a whole number of at least 1, never given to another document of the same company, series, sectional and year. */
  readonly number: number;
  /** The name of the sectional, `''` for none. */
  readonly prefixSuffix: string;
  /** Where the name of the sectional goes in the printed number. */
  readonly prefixSuffixPosition: PrefixSuffixPosition;
  /** The fiscal year the number belongs to. */
  readonly year: number;
  /** What was found wrong in the setup and gone around; never an error, the caller decides what to show. */
  readonly anomalies: NumberingAnomaly[];
}

/** What a caller says to reserve a send progressive: the company and the point of sale and the date of the document. */
export interface ReserveSendProgressiveInput {
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly date: Date;
}

/** The progressive of the sending of an electronic invoice a document was given. */
export interface SendProgressiveReservation {
  /** `progressivo_invio`: a whole number of at least 1, unique for the company and the fiscal year across every type and sectional. */
  readonly progressive: number;
  /** The fiscal year it belongs to. */
  readonly year: number;
  readonly anomalies: NumberingAnomaly[];
}

/** What a caller says to look at the date of a document in the time zone of its point of sale. */
export interface DocumentDateInput {
  readonly companyId: ObjectId;
  readonly placeId: ObjectId;
  readonly date: Date;
}

/** The date of a document as the point of sale reads it. */
export interface DocumentDate {
  /** The calendar day (`YYYY-MM-DD`) in the time zone of the point of sale. */
  readonly day: string;
  /** The fiscal year: the calendar year of the day. */
  readonly year: number;
  /** The time zone actually used (the default one when the point of sale has none valid). */
  readonly timeZone: string;
}

/** What a caller says to claim a number someone chose: the series and the date (as in {@link ReserveNumberInput}), the sectional exactly as it is written in the document (`''` for none: it is not resolved again), the number and the document it is for (which does not count against itself). */
export interface NumberCheckInput extends Omit<ReserveNumberInput, 'prefixSuffix'> {
  readonly prefixSuffix: string;
  readonly number: number;
  readonly excludeId?: ObjectId;
}

/** What a caller says to read the progressive of the series of a document: the series, the date and the sectional exactly as they are written in the document (as in {@link NumberCheckInput}, without the number). */
export type SeriesProgressiveInput = Omit<NumberCheckInput, 'number' | 'excludeId'>;

/** The single entry point of the numbering of the documents (fiscal and not). */
export interface NumberingService {
  /**
   * Makes sure the group has the indexes of the numbering. It runs outside a transaction: a caller that holds one open (`nested`) calls it before opening it, and the reservations in that transaction refuse to run when it did not.
   *
   * @throws {Error} When the unique index of the counters could not be created: no number is given without it.
   */
  ensureIndexes(principal: ScopeHolder, access: GroupAccess): Promise<void>;
  /**
   * Reserves the next number of a series for a company, a sectional and a year, in a transaction on the cluster of the group (the one of the caller when `nested`): if that transaction does not commit, the number is not consumed. The sectional is the one of the
   * point of sale, then the one of the cash desks, then none; the year is the one of the date in the time zone of the point of sale. The counter is aligned with the highest number already in the documents of the same company, type, sectional and year (the legacy
   * writes them, with no counter) and, for the invoices without a sectional of a year with no document, and only the first year the company numbers, with the last invoice number issued outside Flood (`lastInvoiceNumber` of the company, which applies to the `invoice` series only). Concurrent reservations of the same counter are serialized by the
   * write conflict on the counter, so they get different, consecutive numbers.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale, the series and the date.
   * @returns The number with its sectional and year and the anomalies.
   * @throws {RangeError} When an id is not an `ObjectId`, the series is unknown or the date is not a valid date between the years 1970 and 9998 (a bug of the caller).
   * @throws {Error} When the company or the point of sale is not of the group (or the point of sale is not of the company), or the indexes are missing (a bug of the caller, who has resolved them already).
   */
  reserveNumber(principal: ScopeHolder, access: GroupAccess, input: ReserveNumberInput): Promise<NumberReservation>;
  /**
   * Reserves the next `progressivo_invio` of a company and a fiscal year, the same way as {@link NumberingService.reserveNumber}: one counter for all the types and sectionals, aligned with the highest `progressivo_invio` of the invoices and credit notes of the company in the year (the other types keep a progressive of their
   * own series, see {@link NumberingService.nextSeriesProgressive}, which is not a sending one), with no base. It is separate from the number because only the documents sent as electronic invoices consume one.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale and the date.
   * @returns The progressive with its year and the anomalies.
   * @throws {RangeError} As {@link NumberingService.reserveNumber}.
   * @throws {Error} As {@link NumberingService.reserveNumber}.
   */
  reserveSendProgressive(principal: ScopeHolder, access: GroupAccess, input: ReserveSendProgressiveInput): Promise<SendProgressiveReservation>;
  /**
   * The `progressivo_invio` the next document of a series gets in the legacy: the one of the last document of the same company, type, sectional and fiscal year (the one with the highest number) plus one, `1` when there is none and `0` standing for a last
   * document that has none (`null` or missing). The legacy keeps it for every type, fiscal or not, and reads it without a guard when it creates the next document of the series. It is NOT the progressive of the electronic invoice sending ({@link NumberingService.reserveSendProgressive}).
   * Call it after {@link NumberingService.reserveNumber} in the same (nested) transaction: the counter the reservation wrote is the lock, so a concurrent creation in the series conflicts, runs again and reads the document the other committed.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale, the series, the date and the sectional as written in the document.
   * @returns The progressive, a whole number of at least 1.
   * @throws {RangeError} As {@link NumberingService.reserveNumber}.
   * @throws {Error} When the company or the point of sale is not of the group.
   */
  nextSeriesProgressive(principal: ScopeHolder, access: GroupAccess, input: SeriesProgressiveInput): Promise<number>;
  /**
   * The number {@link NumberingService.reserveNumber} would give now, WITHOUT consuming it: nothing is written, no transaction is opened and no index is required. It is only indicative, because another document may take the number before the caller saves.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale, the series, the date and optionally the sectional.
   * @returns The number the next reservation would get, with its sectional and year.
   * @throws {RangeError} As {@link NumberingService.reserveNumber}.
   * @throws {Error} When the company or the point of sale is not of the group.
   */
  previewNumber(principal: ScopeHolder, access: GroupAccess, input: ReserveNumberInput): Promise<NumberReservation>;
  /**
   * The day and the fiscal year a date has in the time zone of a point of sale. Nothing is written.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale and the date.
   * @throws {RangeError} As {@link NumberingService.reserveNumber}.
   * @throws {Error} When the company or the point of sale is not of the group.
   */
  dateOf(principal: ScopeHolder, access: GroupAccess, input: DocumentDateInput): Promise<DocumentDate>;
  /**
   * Claims a number a user chose: when no document other than `excludeId` has it (same company, series, sectional and fiscal year) the counter of the series is written **without being moved** (`touch`), in a transaction on the cluster of the group (the one of the
   * caller when `nested`, which must write the document in it). A reservation or another claim of the same series in a concurrent transaction writes the same counter, so one of the two is a write conflict and runs again on the committed state, where the number
   * is taken: two documents of one series never end with the same number through this backend (the documents of the legacy have no unique index on the number, so the counter is the lock). The number the counter gives next is never changed.
   *
   * @param principal The authenticated caller.
   * @param access The verified group access.
   * @param input The company, the point of sale, the series, the date, the sectional as written in the document, the number and the document that is being changed.
   * @returns `true` when the number was free and is now claimed, `false` when it is taken (nothing is written).
   * @throws {RangeError} As {@link NumberingService.reserveNumber}; also when `number` is not a whole number of at least 1.
   * @throws {Error} When the company or the point of sale is not of the group, or the unique index of the counters is not available.
   */
  claimNumber(principal: ScopeHolder, access: GroupAccess, input: NumberCheckInput): Promise<boolean>;
}

/** Collaborators of {@link createNumberingService}. */
export interface NumberingServiceDeps {
  /** The database accessor: the real one, or (with `nested`) the one bound to the transaction of the caller. */
  readonly databases: Databases;
  /** Whether `databases` is already the accessor of an open transaction (`sessionDatabases`): the work then joins it instead of opening another one (a sale numbers its invoice inside its own transaction). */
  readonly nested?: boolean;
  /** Makes sure the group has the indexes of the numbering. */
  readonly indexes: NumberingIndexGuard;
  /** Builds the repository over a database accessor (the default builds the real one; a test wraps it). */
  readonly repositoryOver?: (databases: Databases) => NumberingRepository;
  /** Clock in epoch milliseconds. */
  readonly now: () => number;
}

/** What a number is planned from: the setup, the fiscal year and the sectional. */
interface NumberPlan {
  readonly setup: NumberingSetup;
  readonly fiscal: ReturnType<typeof fiscalYearOf>;
  readonly sectional: ReturnType<typeof resolvePrefixSuffix>;
}

/** Checks what a caller must have guaranteed. */
function assertInput(input: { readonly companyId: ObjectId; readonly placeId: ObjectId }): void {
  if (!(input.companyId instanceof ObjectId) || !(input.placeId instanceof ObjectId)) {
    throw new RangeError('A numbering needs the ids of the company and of the place');
  }
}

/**
 * Builds the numbering service: the one place that gives numbers and progressives to the fiscal documents, so that they are never repeated whoever asks (the points of sale, the backoffice, any other client of this backend).
 *
 * @param deps The collaborators.
 */
export function createNumberingService(deps: NumberingServiceDeps): NumberingService {
  const repositoryOver = deps.repositoryOver ?? ((databases: Databases) => createNumberingRepository(databases));

  /** Makes sure the unique index is there: asks the guard outside a transaction, and only checks what it confirmed inside one. */
  const requireIndexes = async (principal: ScopeHolder, access: GroupAccess): Promise<void> => {
    const there = deps.nested === true ? deps.indexes.confirmed(access) : await deps.indexes.ensure(principal, access);
    if (!there) {
      throw new Error('The unique index of the counters of the numbering is not available: no number is given without it');
    }
  };

  /** The company and the point of sale of the group the caller resolved already. */
  const setupOf = async (repository: NumberingRepository, principal: ScopeHolder, access: GroupAccess, input: { readonly companyId: ObjectId; readonly placeId: ObjectId }): Promise<NumberingSetup> => {
    const setup = await repository.readSetup(principal, access, input.companyId, input.placeId);
    if (setup === null) {
      throw new Error('The company or the point of sale of a numbering is not of the group');
    }
    return setup;
  };

  /** Runs `work` in a transaction on the cluster of the group, over a repository that makes every read and write part of it (the driver may repeat `work`, so it keeps nothing between attempts but its result). */
  const inTransaction = <T>(principal: ScopeHolder, access: GroupAccess, work: (repository: NumberingRepository) => Promise<T>): Promise<T> =>
    deps.nested === true ? work(repositoryOver(deps.databases)) : inGroupTransaction(principal, access, deps.databases, (session) => work(repositoryOver(sessionDatabases(deps.databases, session, access.groupId))));

  /** Checks the ids and the series of a reservation. */
  const assertSeries = (input: ReserveNumberInput): void => {
    assertInput(input);
    if (!NUMBERING_SERIES.includes(input.series)) {
      throw new RangeError(`The series of a numbering is one of ${NUMBERING_SERIES.join(', ')}`);
    }
  };

  /** The setup, the fiscal year and the sectional a number is given in (the sectional the caller chose wins over the resolved one). */
  const planOf = async (principal: ScopeHolder, access: GroupAccess, input: ReserveNumberInput): Promise<NumberPlan> => {
    const setup = await setupOf(repositoryOver(deps.databases), principal, access, input);
    const fiscal = fiscalYearOf(input.date, setup.place.timezone);
    const sectional = resolvePrefixSuffix(setup.company, input.prefixSuffix === undefined ? setup.place : { invoicePS: input.prefixSuffix });
    return { setup, fiscal, sectional };
  };

  /** The highest number already used (the documents, the base of the last invoice issued outside Flood): the counter never gives one at or below it. */
  const floorOf = async (repository: NumberingRepository, principal: ScopeHolder, access: GroupAccess, input: ReserveNumberInput, plan: NumberPlan): Promise<number> => {
    const { setup, fiscal, sectional } = plan;
    const highest = await repository.maxNumber(principal, access, { companyId: input.companyId, type: input.series, prefixSuffix: sectional.name, start: fiscal.start, end: fiscal.end });
    // The last number issued outside Flood is the base only where it can be: invoices with no sectional, in a year in which no document has been issued yet and only the first year the company numbers (the years after restart from 1).
    const candidate = input.series === 'invoice' && sectional.name === '' && highest === null ? numberingBase(setup.company.lastInvoiceNumber) : 0;
    const base = candidate > 0 && !(await repository.hasEarlierNumbering(principal, access, { companyId: input.companyId, series: input.series, year: fiscal.year, start: fiscal.start })) ? candidate : 0;
    return Math.max(highest ?? 0, base);
  };

  const reservationOf = (number: number, plan: NumberPlan): NumberReservation => ({ number, prefixSuffix: plan.sectional.name, prefixSuffixPosition: plan.sectional.position, year: plan.fiscal.year, anomalies: [...plan.sectional.anomalies, ...plan.fiscal.anomalies] });

  return {
    ensureIndexes: (principal, access) => requireIndexes(principal, access),

    reserveNumber: async (principal, access, input) => {
      assertSeries(input);
      await requireIndexes(principal, access);
      const plan = await planOf(principal, access, input);
      return inTransaction(principal, access, async (repository) => {
        const floor = await floorOf(repository, principal, access, input, plan);
        const number = await repository.advance(principal, access, { companyId: input.companyId, series: input.series, prefixSuffix: plan.sectional.name, year: plan.fiscal.year }, floor, new Date(deps.now()));
        return reservationOf(number, plan);
      });
    },

    previewNumber: async (principal, access, input) => {
      assertSeries(input);
      const plan = await planOf(principal, access, input);
      const repository = repositoryOver(deps.databases);
      const floor = await floorOf(repository, principal, access, input, plan);
      const last = await repository.peek(principal, access, { companyId: input.companyId, series: input.series, prefixSuffix: plan.sectional.name, year: plan.fiscal.year });
      return reservationOf(Math.max(last, floor) + 1, plan);
    },

    dateOf: async (principal, access, input) => {
      assertInput(input);
      const setup = await setupOf(repositoryOver(deps.databases), principal, access, input);
      const fiscal = fiscalYearOf(input.date, setup.place.timezone);
      return { day: localDay(input.date, fiscal.timeZone), year: fiscal.year, timeZone: fiscal.timeZone };
    },

    claimNumber: async (principal, access, input) => {
      assertSeries(input);
      if (!Number.isSafeInteger(input.number) || input.number < 1) {
        throw new RangeError('A number to claim is a whole number of at least 1');
      }
      await requireIndexes(principal, access);
      const fiscal = fiscalYearOf(input.date, (await setupOf(repositoryOver(deps.databases), principal, access, input)).place.timezone);
      return inTransaction(principal, access, async (repository) => {
        if (await repository.numberTaken(principal, access, { companyId: input.companyId, type: input.series, prefixSuffix: input.prefixSuffix, start: fiscal.start, end: fiscal.end, number: input.number, ...(input.excludeId === undefined ? {} : { excludeId: input.excludeId }) })) {
          return false;
        }
        await repository.touch(principal, access, { companyId: input.companyId, series: input.series, prefixSuffix: input.prefixSuffix, year: fiscal.year }, new Date(deps.now()));
        return true;
      });
    },

    nextSeriesProgressive: async (principal, access, input) => {
      assertSeries(input);
      const fiscal = fiscalYearOf(input.date, (await setupOf(repositoryOver(deps.databases), principal, access, input)).place.timezone);
      return inTransaction(principal, access, async (repository) => (await repository.lastSeriesProgressive(principal, access, { companyId: input.companyId, type: input.series, prefixSuffix: input.prefixSuffix, start: fiscal.start, end: fiscal.end })) + 1);
    },

    reserveSendProgressive: async (principal, access, input) => {
      assertInput(input);
      await requireIndexes(principal, access);
      const setup = await setupOf(repositoryOver(deps.databases), principal, access, input);
      const fiscal = fiscalYearOf(input.date, setup.place.timezone);
      return inTransaction(principal, access, async (repository) => {
        const highest = await repository.maxSendProgressive(principal, access, { companyId: input.companyId, start: fiscal.start, end: fiscal.end });
        const progressive = await repository.advance(principal, access, { companyId: input.companyId, series: '_sendProgressive', prefixSuffix: '', year: fiscal.year }, highest ?? 0, new Date(deps.now()));
        return { progressive, year: fiscal.year, anomalies: fiscal.anomalies };
      });
    },
  };
}
