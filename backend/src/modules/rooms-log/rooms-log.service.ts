import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { listParamsOf, pageOf } from '../../shared/http/list.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { idOf } from '../sales/sales.mapper.ts';
import { placeIdsOf, placesIndex } from '../table-states/table-states.mapper.ts';
import type { PlaceNames } from '../table-states/table-states.mapper.ts';
import { ROOMS_LOG_LIST, roomsLogFilter } from './rooms-log.filters.ts';
import { companyIdsOf, operatorIdsOf, roomsLogRow } from './rooms-log.mapper.ts';
import type { RoomsLogRow } from './rooms-log.mapper.ts';
import type { RoomsLogRepository } from './rooms-log.repository.ts';
import type { RoomsLogExportQuery, RoomsLogQuery } from './rooms-log.schemas.ts';

/** Most rows one CSV export holds; more is `413`. */
export const ROOMS_LOG_MAX_EXPORT_ROWS = 50_000;

/** Rows read and written at a time while the CSV is streamed. */
export const ROOMS_LOG_EXPORT_BATCH_ROWS = 500;

/** One page of logs. */
export interface RoomsLogPage {
  readonly items: RoomsLogRow[];
  readonly page: PageInfo;
}

/** A row of the export: the row of the list and the name of its company (from the copies of the group). */
export interface RoomsLogExportRow {
  readonly row: RoomsLogRow;
  /** The name of the company; `null` when the copies have none. */
  readonly companyName: string | null;
}

/** An export that passed its checks: how many rows it has (at most the limit) and the generator of its batches, which reads the database as it is consumed. */
export interface RoomsLogExport {
  readonly total: number;
  batches(): AsyncGenerator<RoomsLogExportRow[]>;
  /** Closes the database source (and so its cursor). Idempotent; the caller calls it whenever it stops using the export, even when `batches` was never started. */
  close(): Promise<void>;
}

/** Business rules of the rooms log: a read only view of the events the point of sale wrote in the legacy log. */
export interface RoomsLogService {
  /**
   * A page of the events the caller may read, newest first. The perimeter of the role is always applied by the server; a company or a place of the filters outside it gives an empty page.
   *
   * @param principal The authenticated caller (the route already requires `roomsLog:read` and the `rooms` feature).
   * @param access Verified access to the group.
   * @param query Validated query (the period is mandatory).
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: RoomsLogQuery): Promise<RoomsLogPage>;
  /**
   * The CSV export: the same events of the same filters, oldest first, without pagination. The first batch is read before this returns, so a refusal or a failure of the database is an answer, not a broken file.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when the result has more than {@link ROOMS_LOG_MAX_EXPORT_ROWS} rows; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  export(principal: AuthPrincipal, access: GroupAccess, query: RoomsLogExportQuery): Promise<RoomsLogExport>;
}

/** Dependencies of {@link createRoomsLogService}. */
export interface RoomsLogDeps {
  readonly repository: RoomsLogRepository;
  /** Limits of the export (tests lower them). */
  readonly limits?: { readonly maxExportRows?: number; readonly batchRows?: number };
}

/**
 * Builds the service of the rooms log.
 *
 * @param deps Repository and limits.
 */
export function createRoomsLogService(deps: RoomsLogDeps): RoomsLogService {
  const { repository } = deps;
  const maxExportRows = deps.limits?.maxExportRows ?? ROOMS_LOG_MAX_EXPORT_ROWS;
  const batchRows = deps.limits?.batchRows ?? ROOMS_LOG_EXPORT_BATCH_ROWS;

  /**
   * The names the rows of a request need, kept for the whole request: what a batch has already asked is not asked again by the next one (a place, an operator or a company that was not found stays not found).
   *
   * @param withCompanies Whether the names of the companies are needed (the export).
   */
  const namesOf = (principal: AuthPrincipal, access: GroupAccess, withCompanies: boolean) => {
    const places = new Map<string, PlaceNames>();
    const operators = new Map<string, string>();
    const companies = new Map<string, string>();
    const asked = new Set<string>();
    /** Keeps only the ids nobody asked for before, and marks them as asked. */
    const unasked = <T extends { toHexString(): string }>(kind: string, ids: readonly T[]): T[] =>
      ids.filter((id) => {
        const key = `${kind}:${id.toHexString()}`;
        const fresh = !asked.has(key);
        asked.add(key);
        return fresh;
      });
    return {
      places,
      operators,
      companies,
      /** Reads the names the documents refer to that are not known yet. */
      async load(documents: readonly Document[]): Promise<void> {
        const [foundPlaces, foundOperators, foundCompanies] = await Promise.all([
          repository.places(principal, access, unasked('place', placeIdsOf(documents))),
          repository.operators(principal, access, unasked('operator', operatorIdsOf(documents))),
          withCompanies ? repository.companies(principal, access, unasked('company', companyIdsOf(documents))) : Promise.resolve(new Map<string, string>()),
        ]);
        for (const [id, place] of placesIndex(foundPlaces)) {
          places.set(id, place);
        }
        for (const [id, name] of foundOperators) {
          operators.set(id, name);
        }
        for (const [id, name] of foundCompanies) {
          companies.set(id, name);
        }
      },
    };
  };

  return {
    list: async (principal, access, query) => {
      const params = listParamsOf(query, ROOMS_LOG_LIST);
      const documents = await repository.find(principal, access, roomsLogFilter(principal.scope, query), params);
      const { items, page } = pageOf(documents, params);
      const names = namesOf(principal, access, false);
      await names.load(items);
      return { items: items.map((document) => roomsLogRow(document, names.places, names.operators)), page };
    },

    export: async (principal, access, query) => {
      const filter = roomsLogFilter(principal.scope, query);
      const total = await repository.count(principal, access, filter, maxExportRows);
      if (total > maxExportRows) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExportRows)} rows: narrow the filters` });
      }
      const names = namesOf(principal, access, true);
      const source = repository.stream(principal, access, filter, maxExportRows, batchRows);
      const rowsOf = async (documents: Document[]): Promise<RoomsLogExportRow[]> => {
        await names.load(documents);
        return documents.map((document) => {
          const companyId = idOf(document['companyId']);
          return { row: roomsLogRow(document, names.places, names.operators), companyName: companyId === null ? null : (names.companies.get(companyId) ?? null) };
        });
      };
      // The first batch is read now: a failure of the database is an answer, not a file that breaks after its first byte.
      const first = await source.next();
      let closed = false;
      const close = async (): Promise<void> => {
        if (!closed) {
          closed = true;
          await source.return(undefined);
        }
      };
      return {
        total,
        close,
        batches: async function* () {
          try {
            for (let step = first; step.done !== true; step = await source.next()) {
              yield await rowsOf(step.value);
            }
          } finally {
            await close();
          }
        },
      };
    },
  };
}
