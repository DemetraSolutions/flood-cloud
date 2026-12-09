import { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import { decodeSalesCursor, encodeSalesCursor } from '../sales/sales.cursor.ts';
import type { SalesCursor } from '../sales/sales.cursor.ts';
import { salesPerimeter } from '../sales/sales.filters.ts';
import { operatorIdsOf } from '../sales/sales.mapper.ts';
import { closuresCsvLines, closuresReferencedIds } from './pos-records.csv.ts';
import type { ClosuresCsvNames } from './pos-records.csv.ts';
import { recordsFilter } from './pos-records.filters.ts';
import type { PosRecordFilters } from './pos-records.filters.ts';
import type { PosRecordIndexGuard } from './pos-records.indexes.ts';
import { POS_RECORD_SPECS } from './pos-records.kinds.ts';
import type { PosRecordKind } from './pos-records.kinds.ts';
import { CLOSURE_DETAIL_PROJECTION, CLOSURE_ROW_PROJECTION, SHIFT_DETAIL_PROJECTION, SHIFT_ROW_PROJECTION, WORKSHIFT_PROJECTION, closureDetail, closureRow, shiftDetail, shiftRow, workshiftView } from './pos-records.mapper.ts';
import type { ClosureDetail, ClosureRow, ShiftDetail, ShiftRow, WorkshiftView } from './pos-records.mapper.ts';
import type { PosRecordsRepository } from './pos-records.repository.ts';
import { POS_RECORDS_DEFAULT_LIMIT } from './pos-records.schemas.ts';
import type { ClosuresCsvQuery, ClosuresQuery, ShiftsQuery, WorkshiftsQuery } from './pos-records.schemas.ts';

/** Most closures one CSV export holds; more is `413`. */
export const MAX_EXPORT_CLOSURES = 20_000;

/** Closures read and written at a time while the CSV is streamed. */
export const EXPORT_BATCH_CLOSURES = 200;

/** An export that passed its checks: how many closures it has and the generator of its batches of lines, which reads the database as it is consumed. */
export interface ClosuresExport {
  readonly total: number;
  batches(): AsyncGenerator<string>;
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

  const reads = <Query extends PosRecordFilters & { readonly limit?: number | undefined; readonly cursor?: string | undefined }, Row, Detail>(kind: KindReads<Row, Detail>): PosRecordReads<Query, Row, Detail> => {
    const spec = POS_RECORD_SPECS[kind.kind];
    const names = (access: GroupAccess, documents: readonly Document[]): Promise<Map<string, string>> => (kind.operators ? repository.operators(access, operatorIdsOf(documents)) : Promise.resolve(new Map()));
    return {
      list: async (principal, access, query) => {
        const limit = query.limit ?? POS_RECORDS_DEFAULT_LIMIT;
        const after = query.cursor === undefined ? null : decodeSalesCursor(query.cursor);
        void indexes.ensure(principal, access);
        // One more than asked is read, to know whether another page follows.
        const documents = await repository.find(principal, access, spec, recordsFilter(principal.scope, spec, query, after), kind.rowProjection, limit + 1);
        const kept = documents.slice(0, limit);
        const operators = await names(access, kept);
        const final = kept[kept.length - 1];
        const next = documents.length > limit ? encodeSalesCursor({ date: final![spec.dateField] as Date, id: final!['_id'] as ObjectId }) : null;
        return { items: kept.map((document) => kind.row(document, operators)), page: { limit, next } };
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

  const closuresSpec = POS_RECORD_SPECS.closure;
  return {
    exportClosures: async (principal, access, query) => {
      void indexes.ensure(principal, access);
      const total = await repository.countClosures(principal, access, recordsFilter(principal.scope, closuresSpec, query, null), maxExport);
      if (total > maxExport) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExport)} closures: narrow the filters` });
      }
      return {
        total,
        batches: async function* () {
          // The count was made before: closures added since then must not make the file larger than the limit.
          let emitted = 0;
          let after: SalesCursor | null = null;
          for (;;) {
            const size = Math.min(batchSize, maxExport - emitted);
            const found: Document[] = await repository.exportClosures(principal, access, recordsFilter(principal.scope, closuresSpec, query, after), size + 1);
            const kept = found.slice(0, size);
            if (kept.length === 0) {
              return;
            }
            const [named, operators] = await Promise.all([repository.names(principal, access, closuresReferencedIds(kept)), repository.operators(access, operatorIdsOf(kept))]);
            const names: ClosuresCsvNames = { companies: named.companies, places: named.places, operators };
            yield closuresCsvLines(kept, names);
            emitted += kept.length;
            if (found.length <= size || emitted >= maxExport) {
              return;
            }
            after = { date: kept[kept.length - 1]!['date'] as Date, id: kept[kept.length - 1]!['_id'] as ObjectId };
          }
        },
      };
    },
    closures: reads<ClosuresQuery, ClosureRow, ClosureDetail>({ kind: 'closure', rowProjection: CLOSURE_ROW_PROJECTION, detailProjection: CLOSURE_DETAIL_PROJECTION, row: closureRow, detail: closureDetail, operators: true }),
    shifts: reads<ShiftsQuery, ShiftRow, ShiftDetail>({ kind: 'shift', rowProjection: SHIFT_ROW_PROJECTION, detailProjection: SHIFT_DETAIL_PROJECTION, row: shiftRow, detail: shiftDetail, operators: true }),
    workshifts: reads<WorkshiftsQuery, WorkshiftView, WorkshiftView>({ kind: 'workshift', rowProjection: WORKSHIFT_PROJECTION, detailProjection: WORKSHIFT_PROJECTION, row: workshiftView, detail: workshiftView, operators: false }),
  };
}
