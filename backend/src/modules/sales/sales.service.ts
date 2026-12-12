import type { ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import type { PageInfo } from '../../shared/http/envelope.ts';
import { AppError } from '../../shared/http/errors.ts';
import { hasPermission } from '../../shared/security/rbac/policy.ts';
import type { GroupAccess } from '../../shared/security/scope/group-access.ts';
import type { AuthPrincipal } from '../../shared/security/scope/principal.ts';
import type { UsersRepository } from '../users/users.repository.ts';
import { orderedParams, readOrdered } from '../../shared/http/ordered-list.ts';
import type { SalesCursor } from './sales.cursor.ts';
import type { ExportRow } from '../../shared/export/export-table.ts';
import { salesExportRows, salesReferencedIds } from './sales.csv.ts';
import type { SalesCsvNames } from './sales.csv.ts';
import { salesFilter, salesPerimeter } from './sales.filters.ts';
import { SALES_INDEXED_SORT, SALES_LIST } from './sales.list.ts';
import { ROW_PROJECTION, invoiceFilterOf, localizedOf, operatorIdsOf, saleDetail, saleRow } from './sales.mapper.ts';
import type { SaleDetail, SaleRow } from './sales.mapper.ts';
import type { SalesRepository } from './sales.repository.ts';
import type { SalesIndexGuard } from './sales.indexes.ts';
import { SALES_DEFAULT_LIMIT } from './sales.schemas.ts';
import type { SalesCsvQuery, SalesQuery, SalesSummaryQuery } from './sales.schemas.ts';

/** Most sales one CSV export holds; more is `413`. */
export const MAX_EXPORT_SALES = 20_000;

/** Sales read and written at a time while the CSV is streamed. */
export const EXPORT_BATCH_SALES = 200;

/** An export that passed its checks: how many sales it has and the generator of its batches of lines, which reads the database as it is consumed. */
export interface SalesExport {
  readonly total: number;
  batches(): AsyncGenerator<ExportRow[]>;
}

/** One page of sales. */
export interface SalesPage {
  readonly items: SaleRow[];
  readonly page: PageInfo;
}

/** What a set of sales adds up to, in the currency of the group (the sales do not carry one), rounded to two decimals. */
export interface SalesSummary {
  /** What the sales brought in, net of what the refunds returned. */
  readonly total: number;
  /** How many sales, the canceled ones and the parent bills of split tables left out. */
  readonly count: number;
  /** `total / count`, `0` when there is no sale. */
  readonly average: number;
  /** What the refunds returned, already taken from `total`. */
  readonly refunded: number;
}

/** Business rules of the sales: a read only view of what the legacy point of sale wrote. */
export interface SalesService {
  /**
   * A page of the sales the caller may read, the newest first. The perimeter of the role (a company administrator reads the sales of his companies, a place administrator those of his places) is always applied by the server; a company or a
   * place of the filters outside it gives an empty page. A read for a customer asks the group for the index of the purchases, without waiting for it.
   *
   * @param principal The authenticated caller (the route already requires `sales:read`).
   * @param access Verified access to the group.
   * @param query Validated query.
   * @throws {AppError} `VALIDATION_ERROR` on `cursor`/`format` for a cursor this server did not issue; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  list(principal: AuthPrincipal, access: GroupAccess, query: SalesQuery): Promise<SalesPage>;
  /**
   * What the sales of the same filters add up to, net of the refunds: the canceled sales and the parent bills of split tables are not counted, a partial refund takes away only the part returned.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  summary(principal: AuthPrincipal, access: GroupAccess, query: SalesSummaryQuery): Promise<SalesSummary>;
  /**
   * One sale with its lines, totals, payments, refunds, the check and anomalies of the server, its invoice (with the state of sending read from the document) and what is still returnable. A sale that is not fiscal is readable by its id.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param id Id of the sale.
   * @param nonFiscal `include` (the UM mode of the backoffice) to read a sale that is not fiscal; without it such a sale is `404`. It is a signal, not an access control by role.
   * @throws {AppError} `NOT_FOUND` when the sale does not exist, is outside the perimeter of the caller, is the parent bill of a split table or is not fiscal and `nonFiscal` is not `include`; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  get(principal: AuthPrincipal, access: GroupAccess, id: ObjectId, nonFiscal: 'exclude' | 'include'): Promise<SaleDetail>;
  /**
   * The CSV and XLSX export (step DOC9a), as rows of typed cells: the same sales in the same order as the table, without pagination, a line for each sale, one for each of its products and, for a sale canceled or returned, one for each of its refunds. The perimeter of the role is applied
   * by the server, as for the table.
   *
   * @param principal The authenticated caller.
   * @param access Verified access to the group.
   * @param query Validated filters.
   * @throws {AppError} `PAYLOAD_TOO_LARGE` when the result has more than {@link MAX_EXPORT_SALES} sales; `SERVICE_UNAVAILABLE` on a read that exceeds its time limit.
   */
  export(principal: AuthPrincipal, access: GroupAccess, query: SalesCsvQuery): Promise<SalesExport>;
}

/** Dependencies of {@link createSalesService}. */
export interface SalesDeps {
  readonly repository: SalesRepository;
  /** The user, for his language (the names of the products are shown in it). */
  readonly users: Pick<UsersRepository, 'findById'>;
  /** Creates the indexes of the reads of the sales (the list and the purchases of a customer), asked for at every list, summary and export and never waited for. */
  readonly indexes: SalesIndexGuard;
  /** Limits of the export (tests lower them). */
  readonly limits?: { readonly maxExportSales?: number; readonly batchSales?: number };
}

/** An amount rounded to two decimals, with no negative zero. */
const rounded = (value: number): number => Math.round(value * 100) / 100 + 0;

/**
 * Builds the service of the sales.
 *
 * @param deps Repository, users and the guard of the index.
 */
export function createSalesService(deps: SalesDeps): SalesService {
  const { repository, users, indexes } = deps;
  const maxExportSales = deps.limits?.maxExportSales ?? MAX_EXPORT_SALES;
  const batchSales = deps.limits?.batchSales ?? EXPORT_BATCH_SALES;

  /** The indexes of the reads (the list in its order, the purchases of a customer) are asked for before every list, summary and export; the read does not wait for them (the promise never rejects) and goes on with the plan it has until they are built. */
  const prepare = (principal: AuthPrincipal, access: GroupAccess): void => {
    void indexes.ensure(principal, access);
  };

  return {
    list: async (principal, access, query) => {
      const params = orderedParams(query, SALES_LIST, SALES_DEFAULT_LIMIT);
      prepare(principal, access);
      const { items: kept, page } = await readOrdered(params, SALES_LIST, SALES_INDEXED_SORT, salesFilter(principal.scope, query), ROW_PROJECTION, {
        find: (filter, sort, size) => repository.find(principal, access, filter, size, sort),
        aggregate: (pipeline) => repository.aggregate(principal, access, pipeline),
      });
      const operators = await repository.operators(access, operatorIdsOf(kept));
      return { items: kept.map((document) => saleRow(document, operators)), page };
    },

    summary: async (principal, access, query) => {
      prepare(principal, access);
      const { count, gross, refunded } = await repository.totals(principal, access, salesFilter(principal.scope, query));
      const net = gross - refunded;
      return { total: rounded(net), count, average: count === 0 ? 0 : rounded(net / count), refunded: rounded(refunded) };
    },

    get: async (principal, access, id, nonFiscal) => {
      const document = await repository.findOne(principal, access, { $and: [salesPerimeter(principal.scope), { _id: id, receiptType: { $ne: 'partitioned' } }, ...(nonFiscal === 'include' ? [] : [{ sType: { $in: [false, null] } }])] });
      if (document === null) {
        throw new AppError('NOT_FOUND');
      }
      const invoiceFilter = invoiceFilterOf(document);
      const [operators, user, invoice] = await Promise.all([repository.operators(access, operatorIdsOf([document])), users.findById(principal.userId), invoiceFilter === null ? null : repository.findInvoice(principal, access, invoiceFilter)]);
      return saleDetail(document, operators, user?.user.language ?? null, hasPermission(principal, 'fidelity:read'), invoice);
    },

    export: async (principal, access, query) => {
      prepare(principal, access);
      const total = await repository.count(principal, access, salesFilter(principal.scope, query), maxExportSales);
      if (total > maxExportSales) {
        throw new AppError('PAYLOAD_TOO_LARGE', { message: `The export has more than ${String(maxExportSales)} sales: narrow the filters` });
      }
      const language = (await users.findById(principal.userId))?.user.language ?? null;
      return {
        total,
        batches: async function* () {
          // The count was made before: sales added since then must not make the file larger than the limit.
          let emitted = 0;
          let after: SalesCursor | null = null;
          for (;;) {
            const size = Math.min(batchSales, maxExportSales - emitted);
            const sales: Document[] = await repository.exportBatch(principal, access, salesFilter(principal.scope, query, after), size + 1);
            const kept = sales.slice(0, size);
            if (kept.length === 0) {
              return;
            }
            const { companies, places, categories } = salesReferencedIds(kept);
            const [named, operators] = await Promise.all([repository.names(principal, access, { companies, places, categories }), repository.operators(access, operatorIdsOf(kept))]);
            const names: SalesCsvNames = {
              companies: named.companies,
              places: named.places,
              operators,
              categories: new Map([...named.categories].flatMap(([id, category]) => { const name = localizedOf(category['name'], language); return name === null ? [] : [[id, name] as [string, string]]; })),
            };
            yield salesExportRows(kept, names, language);
            emitted += kept.length;
            const last = kept[kept.length - 1]!;
            if (sales.length <= size || emitted >= maxExportSales) {
              return;
            }
            after = { date: last['date'] as Date, id: last['_id'] as ObjectId };
          }
        },
      };
    },
  };
}
