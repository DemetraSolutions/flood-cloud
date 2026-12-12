import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { orderedParams, readOrdered } from '../../shared/http/ordered-list.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import type { ExportRow, ExportSheet } from '../../shared/export/export-table.ts';
import { salesPerimeter } from '../sales/sales.filters.ts';
import { operatorIdsOf } from '../sales/sales.mapper.ts';
import { CLOSURES_COLUMNS, CLOSURES_CSV_PROJECTION, closuresReferencedIds, closuresRows } from './pos-records.csv.ts';
import type { ClosuresCsvNames } from './pos-records.csv.ts';
import { MOVEMENTS_COLUMNS, MOVEMENTS_SHEET, SHIFTS_COLUMNS, SHIFTS_SHEET, SHIFT_EXPORT_PROJECTION, shiftMovementsRows, shiftsRows } from './pos-records.export.ts';
import { recordsFilter } from './pos-records.filters.ts';
import type { PosRecordFilters } from './pos-records.filters.ts';
import type { PosRecordIndexGuard } from './pos-records.indexes.ts';
import { POS_RECORD_INDEXED_SORTS, POS_RECORD_LISTS } from './pos-records.list.ts';
import { POS_RECORD_SPECS } from './pos-records.kinds.ts';
import type { PosRecordKind } from './pos-records.kinds.ts';
import { CLOSURE_DETAIL_PROJECTION, CLOSURE_ROW_PROJECTION, SHIFT_DETAIL_PROJECTION, SHIFT_ROW_PROJECTION, WORKSHIFT_PROJECTION, closureDetail, closureRow, shiftDetail, shiftRow, workshiftView } from './pos-records.mapper.ts';
import type { ClosureDetail, ClosureRow, ShiftDetail, ShiftRow, WorkshiftView } from './pos-records.mapper.ts';
import type { PosRecordsRepository } from './pos-records.repository.ts';
import { POS_RECORDS_DEFAULT_LIMIT } from './pos-records.schemas.ts';
import type { ClosuresCsvQuery, ClosuresQuery, ShiftsExportQuery, ShiftsQuery, WorkshiftsQuery } from './pos-records.schemas.ts';

/** Most records (closures, or shifts) one export holds; more is `413`. */
export const MAX_EXPORT_CLOSURES = 20_000;

/** Records read and written at a time while an export is streamed. */
export const EXPORT_BATCH_CLOSURES = 200;

/** An export of the closures that passed its checks: how many closures it has and its table, whose batches read the database as they are consumed. */
export interface ClosuresExport {
  readonly total: number;
  readonly sheet: ExportSheet;
}

/** An export of the shifts that passed its checks: how many shifts it has and its two tables, the shifts and their cash movements (each reads the database as it is consumed, so a file with both reads the shifts twice). */
export interface ShiftsExport {
  readonly total: number;
  readonly shifts: ExportSheet;
  readonly movements: ExportSheet;
}

/** A page of rows of one kind of record. */
export interface PosRecordsPage<Row> {
  readonly items: Row[];
  readonly page: PageInfo;
}

/** The reads of one kind of record: a page of rows and the detail of one. */
export interface PosRecordReads<Query, Row, Detail> {
  /**
   * A page of the records the caller may read, the newest first. The perimeter of the role (a company administrator reads the records of his companies, a place administrator those of his places) is always applied by the server; a company or a place of the filters outside it gives an empty page.
   *
   * @param principal The authenticated caller (the route already requires `documents:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: Query): Promise<PosRecordsPage<Row>>;
  /**
   * One record.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id The id of the record.
   * @throws {AppError} `NOT_FOUND` when the record does not exist, is of another group or is outside the perimeter of the caller (the same answer for all three); `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId): Promise<Detail>;
}

/** The closures, shifts and work shifts of a group (step DOC10a), read only. */
export interface PosRecordsService {
  readonly closures: PosRecordReads<ClosuresQuery, ClosureRow, ClosureDetail>;
  /**
   * The CSV export of the closures (the legacy had it): the same closures in the same order as the list, without pagination, a line for each. The perimeter of the role is applied by the server, as for the list.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when the result has more than {@link MAX_EXPORT_CLOSURES} closures; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  exportClosures(principal: AuthPrincipal, access: GroupAccess, query: ClosuresCsvQuery): Promise<ClosuresExport>;
  /**
   * The export of the cash shifts: the same shifts in the same order as the list, without pagination, as two tables (the shifts with the pieces counted for each denomination, and the cash movements of those shifts). The perimeter of the role is applied by the server, as for the list.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when the result has more than {@link MAX_EXPORT_CLOSURES} shifts; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  exportShifts(principal: AuthPrincipal, access: GroupAccess, query: ShiftsExportQuery): Promise<ShiftsExport>;
  readonly shifts: PosRecordReads<ShiftsQuery, ShiftRow, ShiftDetail>;
  readonly workshifts: PosRecordReads<WorkshiftsQuery, WorkshiftView, WorkshiftView>;
}

/** Dependencies of {@link createPosRecordsService}. */
export interface PosRecordsDeps {
  readonly repository: PosRecordsRepository;
  /** Creates the indexes the lists read by (asked for on a read, which does not wait for it). */
  readonly indexes: PosRecordIndexGuard;
  /** Limits of the export (tests lower them). */
  readonly limits?: { readonly maxExportClosures?: number; readonly batchClosures?: number };
}

/** How a kind of record is read and shown. */
interface KindReads<Row, Detail> {
  readonly kind: PosRecordKind;
  readonly rowProjection: Readonly<Record<string, 1>>;
  readonly detailProjection: Readonly<Record<string, 1>>;
  readonly row: (document: Document, operators: ReadonlyMap<string, string>) => Row;
  readonly detail: (document: Document, operators: ReadonlyMap<string, string>) => Detail;
  /** Whether the records name a user whose name the views show. */
  readonly operators: boolean;
}

/**
 * Builds the service of the closures, shifts and work shifts.
 *
 * @param deps Repository and the guard of the indexes.
 */
export function createPosRecordsService(deps: PosRecordsDeps): PosRecordsService {
  const { repository, indexes } = deps;
  const maxExport = deps.limits?.maxExportClosures ?? MAX_EXPORT_CLOSURES;
  const batchSize = deps.limits?.batchClosures ?? EXPORT_BATCH_CLOSURES;

  const reads = <Query extends PosRecordFilters & { readonly limit?: number | undefined; readonly cursor?: string | undefined; readonly sort?: string | undefined }, Row, Detail>(kind: KindReads<Row, Detail>): PosRecordReads<Query, Row, Detail> => {
    const spec = POS_RECORD_SPECS[kind.kind];
    const names = (access: GroupAccess, documents: readonly Document[]): Promise<Map<string, string>> => (kind.operators ? repository.operators(access, operatorIdsOf(documents)) : Promise.resolve(new Map()));
    return {
      list: async (principal, access, query) => {
        const config = POS_RECORD_LISTS[kind.kind];
        const params = orderedParams(query, config, POS_RECORDS_DEFAULT_LIMIT);
        void indexes.ensure(principal, access);
        const { items: kept, page } = await readOrdered(params, config, POS_RECORD_INDEXED_SORTS[kind.kind], recordsFilter(principal.scope, spec, query, null), kind.rowProjection, {
          find: (filter, sort, size) => repository.find(principal, access, spec, filter, kind.rowProjection, size, sort),
          aggregate: (pipeline) => repository.aggregate(principal, access, spec, pipeline),
        });
        const operators = await names(access, kept);
        return { items: kept.map((document) => kind.row(document, operators)), page };
      },
      get: async (principal, access, id) => {
        const document = await repository.findOne(principal, access, spec, { $and: [salesPerimeter(principal.scope), { _id: id }] }, kind.detailProjection);
        if (document === null) {
          throw new AppError('NOT_FOUND');
        }
        return kind.detail(document, await names(access, [document]));
      },
    };
  };

  /** Counts what an export holds before its first byte (more than the limit is `413`), then gives the batches of stored records, read newest first and never beyond the limit. */
  const exporting = async (principal: AuthPrincipal, access: GroupAccess, kind: PosRecordKind, query: PosRecordFilters, projection: Readonly<Record<string, 1>>, noun: string): Promise<{ total: number; read: () => AsyncGenerator<Document[]> }> => {
    const spec = POS_RECORD_SPECS[kind];
    void indexes.ensure(principal, access);
    const total = await repository.countRecords(principal, access, spec, recordsFilter(principal.scope, spec, query, null), maxExport);
    if (total > maxExport) {
      throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExport)} ${noun}: narrow the filters` });
    }
    return {
      total,
      read: async function* () {
        // The count was made before: records added since then must not make the file larger than the limit.
        let emitted = 0;
        let after: SalesCursor | null = null;
        for (;;) {
          const size = Math.min(batchSize, maxExport - emitted);
          const found: Document[] = await repository.find(principal, access, spec, recordsFilter(principal.scope, spec, query, after), projection, size + 1);
          const kept = found.slice(0, size);
          if (kept.length === 0) {
            return;
          }
          yield kept;
          emitted += kept.length;
          if (found.length <= size || emitted >= maxExport) {
            return;
          }
          after = { date: kept[kept.length - 1]![spec.dateField] as Date, id: kept[kept.length - 1]!['_id'] as ObjectId };
        }
      },
    };
  };

  /** The names a batch of records needs. */
  const namesOf = async (principal: AuthPrincipal, access: GroupAccess, kept: readonly Document[]): Promise<ClosuresCsvNames> => {
    const [named, operators] = await Promise.all([repository.names(principal, access, closuresReferencedIds(kept)), repository.operators(access, operatorIdsOf(kept))]);
    return { companies: named.companies, places: named.places, operators };
  };

  /** A table of an export: the rows of each batch of records, with the names of the batch. */
  const tableOf = (name: string, columns: ExportSheet['columns'], read: () => AsyncGenerator<Document[]>, principal: AuthPrincipal, access: GroupAccess, rows: (kept: readonly Document[], names: ClosuresCsvNames) => ExportRow[]): ExportSheet => ({
    name,
    columns,
    batches: async function* () {
      for await (const kept of read()) {
        yield rows(kept, await namesOf(principal, access, kept));
      }
    },
  });

  return {
    exportClosures: async (principal, access, query) => {
      const { total, read } = await exporting(principal, access, 'closure', query, CLOSURES_CSV_PROJECTION, 'closures');
      return { total, sheet: tableOf('Chiusure', CLOSURES_COLUMNS, read, principal, access, closuresRows) };
    },
    exportShifts: async (principal, access, query) => {
      const { total, read } = await exporting(principal, access, 'shift', query, SHIFT_EXPORT_PROJECTION, 'shifts');
      return { total, shifts: tableOf(SHIFTS_SHEET, SHIFTS_COLUMNS, read, principal, access, shiftsRows), movements: tableOf(MOVEMENTS_SHEET, MOVEMENTS_COLUMNS, read, principal, access, shiftMovementsRows) };
    },
    closures: reads<ClosuresQuery, ClosureRow, ClosureDetail>({ kind: 'closure', rowProjection: CLOSURE_ROW_PROJECTION, detailProjection: CLOSURE_DETAIL_PROJECTION, row: closureRow, detail: closureDetail, operators: true }),
    shifts: reads<ShiftsQuery, ShiftRow, ShiftDetail>({ kind: 'shift', rowProjection: SHIFT_ROW_PROJECTION, detailProjection: SHIFT_DETAIL_PROJECTION, row: shiftRow, detail: shiftDetail, operators: true }),
    workshifts: reads<WorkshiftsQuery, WorkshiftView, WorkshiftView>({ kind: 'workshift', rowProjection: WORKSHIFT_PROJECTION, detailProjection: WORKSHIFT_PROJECTION, row: workshiftView, detail: workshiftView, operators: false }),
  };
}
