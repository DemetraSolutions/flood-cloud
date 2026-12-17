import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { formatChoices } from '../../shared/ui/export-menu/export-file';
import { ExportMenu } from '../../shared/ui/export-menu/export-menu';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { createListNavigation } from '../../shared/util/list-navigation';
import { DASH, formatDay, formatQuantity, textOrDash } from '../documents/documents-format';
import { dayOf } from '../documents/documents-query';
import { DOCUMENT_KINDS, documentsRoute } from '../documents/documents.types';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { LotReportChange, LotReportFiltersForm } from './lot-report-filters';
import {
  defaultExpiringBefore,
  ExpiringLotRow,
  LOT_REPORT_PAGE_SIZES,
  LOT_REPORT_PATHS,
  LotReport,
  LotStockRow,
  lotReportRequest,
  ReportLot,
  ReportNamed,
  ReportProduct,
  SerialStockRow,
  TraceRow,
  validLotReportFilters,
} from './lot-reports.types';
import { ScopeChoice, StockScope } from './stock-scope';
import { TrackingApi } from './tracking-api';
import { WarehouseApi } from './warehouse-api';
import { formatDateTime } from './warehouse-format';
import { typeKey, typeTone, warehouseRoute } from './warehouse.types';

/** A row of any of the four reports. */
type Row = LotStockRow | ExpiringLotRow | SerialStockRow | TraceRow;

const DEFAULT_LIMIT = 50;

/**
 * One of the four reports of the lots and serial numbers (`/groups/:groupId/warehouse/lots-stock`, `lots-expiring`,
 * `serials`, `traceability`; `data.report` says which): the stock by lot, the lots about to expire, the serial numbers in
 * stock and the traceability of a lot or a serial number. Read only, the filters in the URL, the rows by cursor (a page can be
 * short with a next page: the user goes on until there is none) and the file in CSV or Excel with the filters of the page.
 * The expiring lots and the traceability need what the server needs (a day; a product with a lot, or a serial number) and
 * say so while it is missing. Each row of the traceability links to the movement and to the sale, document or inventory
 * that wrote it.
 */
@Component({
  selector: 'fc-lot-report-page',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, ExportMenu, LotReportFiltersForm, PageHeader, RouterLink, StatusBadge, StockScope, TPipe],
  templateUrl: './lot-report-page.html',
  styleUrl: './lot-report-page.css',
})
export class LotReportPage {
  private readonly api = inject(TrackingApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);

  /** Route data, route parameter and query parameters (bound by the router). */
  readonly report = input.required<LotReport>();
  readonly groupId = input.required<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly productId = input<string>();
  readonly categoryId = input<string>();
  readonly expiringBefore = input<string>();
  readonly expired = input<string>();
  readonly includeZero = input<string>();
  readonly before = input<string>();
  readonly number = input<string>();
  readonly lotId = input<string>();
  readonly lotCode = input<string>();
  readonly serial = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  private readonly today = computed(() => dayOf(this.clock.nowSeconds()));
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (LOT_REPORT_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly filters = computed(() =>
    validLotReportFilters(this.report(), {
      placeId: this.placeId(),
      storageId: this.storageId(),
      productId: this.productId(),
      categoryId: this.categoryId(),
      expiringBefore: this.expiringBefore(),
      expired: this.expired(),
      includeZero: this.includeZero(),
      before: this.before(),
      number: this.number(),
      lotId: this.lotId(),
      lotCode: this.lotCode(),
      serial: this.serial(),
    }),
  );
  /** The query of the report, `null` while it lacks what the server needs. */
  protected readonly request = computed(() => lotReportRequest(this.report(), this.filters(), this.today()));
  protected readonly defaultBefore = computed(() => defaultExpiringBefore(this.today()));
  protected readonly hasScope = computed(() => this.report() !== 'traceability');
  protected readonly url = computed(() => this.api.url(this.groupId(), LOT_REPORT_PATHS[this.report()]));
  protected readonly titleKey = computed(() => `WAREHOUSE.LOTS.REPORT.${this.report().toUpperCase().replace('-', '_')}.TITLE`);
  protected readonly hintKey = computed(() => `WAREHOUSE.LOTS.REPORT.${this.report().toUpperCase().replace('-', '_')}.HINT`);
  protected readonly missingKey = computed(() => `WAREHOUSE.LOTS.REPORT.${this.report().toUpperCase().replace('-', '_')}.MISSING`);
  protected readonly helpId = computed(() => (this.report() === 'traceability' ? 'warehouse-traceability' : null));

  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly listNav = createListNavigation(
    () => this.cursor(),
    () => JSON.stringify([this.groupId(), this.report(), this.request()]),
  );

  protected readonly entries = httpResource<ApiPage<Row>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.url(), params };
  });
  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  /** The page has no row but the server says there is a next page (the reports read a limited part of the data for each page). */
  protected readonly shortPage = computed(() => this.entries.hasValue() && this.rows().length === 0 && this.nextCursor() !== null);

  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? (text) => this.warehouse.products(this.groupId(), text, false) : null,
  );
  private readonly productNames = selectionNames(
    () => (this.session.can('products:read') && this.filters()['productId'] !== undefined ? [this.filters()['productId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'products', ids),
  );
  protected readonly productName = computed(() => this.productNames()[this.filters()['productId'] ?? ''] ?? null);
  protected readonly categorySearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? async (text) => (await this.reference.lookup(this.groupId(), 'product-categories', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  private readonly categoryNames = selectionNames(
    () => (this.session.can('products:read') && this.filters()['categoryId'] !== undefined ? [this.filters()['categoryId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'product-categories', ids),
  );
  protected readonly categoryName = computed(() => this.categoryNames()[this.filters()['categoryId'] ?? ''] ?? null);
  protected readonly columns = computed<TableColumn<Row>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.LOTS.REPORT.COLUMN.${key}`);
    const place = (row: Row): string => textOrDash((row as { place: ReportNamed }).place.name);
    const storage = (row: Row): string => textOrDash((row as { storage: ReportNamed }).storage.name);
    switch (this.report()) {
      case 'lots-stock':
        return [
          { key: 'product', header: col('PRODUCT') },
          { key: 'place', header: col('PLACE'), hideNarrow: true, cell: place },
          { key: 'storage', header: col('STORAGE'), hideNarrow: true, cell: storage },
          { key: 'lot', header: col('LOT'), cell: (row) => this.lotText((row as LotStockRow).lot) },
          { key: 'expiry', header: col('EXPIRY'), cell: (row) => this.expiryText((row as LotStockRow).lot) },
          { key: 'quantity', header: col('QUANTITY'), align: 'end', cell: (row) => formatQuantity(this.i18n, (row as LotStockRow).quantity) },
          { key: 'status', header: col('STATUS') },
        ];
      case 'lots-expiring':
        return [
          { key: 'product', header: col('PRODUCT') },
          { key: 'lot', header: col('LOT'), cell: (row) => this.lotText((row as ExpiringLotRow).lot) },
          { key: 'expiry', header: col('EXPIRY'), cell: (row) => this.expiryText((row as ExpiringLotRow).lot) },
          { key: 'total', header: col('TOTAL'), align: 'end', cell: (row) => formatQuantity(this.i18n, (row as ExpiringLotRow).total) },
          { key: 'storages', header: col('STORAGES'), hideNarrow: true },
          { key: 'status', header: col('STATUS') },
        ];
      case 'serials':
        return [
          { key: 'product', header: col('PRODUCT') },
          { key: 'number', header: col('SERIAL'), cell: (row) => (row as SerialStockRow).number },
          { key: 'place', header: col('PLACE'), hideNarrow: true, cell: place },
          { key: 'storage', header: col('STORAGE'), cell: storage },
          { key: 'since', header: col('SINCE'), hideNarrow: true, cell: (row) => formatDateTime(this.i18n, (row as SerialStockRow).insertDate) },
        ];
      case 'traceability':
        return [
          { key: 'when', header: col('DATE') },
          { key: 'type', header: col('TYPE') },
          { key: 'origin', header: col('ORIGIN') },
          { key: 'product', header: col('PRODUCT') },
          { key: 'lot', header: col('LOT'), cell: (row) => this.lotText((row as TraceRow).lot) },
          { key: 'serial', header: col('SERIAL'), hideNarrow: true, cell: (row) => textOrDash((row as TraceRow).serials?.join(', ')) },
          { key: 'storage', header: col('STORAGE'), hideNarrow: true, cell: (row) => `${place(row)} · ${storage(row)}` },
          { key: 'quantity', header: col('QUANTITY'), align: 'end', cell: (row) => this.signed((row as TraceRow).quantity) },
        ];
    }
  });
  protected readonly rowKey = (row: Row): string =>
    'movementId' in row
      ? `${row.movementId}|${row.lot?.id ?? ''}|${row.serials?.join(',') ?? ''}`
      : `${row.product.id}|${'lot' in row ? (row.lot?.id ?? '') : ''}|${'number' in row ? row.number : ''}|${'place' in row ? row.place.id : ''}|${'storage' in row ? row.storage.id : ''}`;

  /** The file follows the filters of the page, never the page or the cursor. */
  protected readonly exportChoices = computed(() =>
    formatChoices((format) => this.api.file(this.groupId(), LOT_REPORT_PATHS[this.report()], this.request() as Readonly<Record<string, string>>, format), `warehouse_${this.report().replace('-', '_')}`),
  );

  protected readonly dash = DASH;

  // ---- What the cells show ------------------------------------------------------------------------

  protected productText(product: ReportProduct): string {
    return textOrDash(product.name ?? product.code);
  }

  protected productCode(product: ReportProduct): string | null {
    return product.name === null || product.code === null || product.code === '' ? null : product.code;
  }

  protected lotText(lot: ReportLot | null): string {
    return lot === null ? this.i18n.t('WAREHOUSE.LOTS.REPORT.NO_LOT') : lot.code;
  }

  protected expiryText(lot: ReportLot | null): string {
    return lot === null ? DASH : formatDay(this.i18n, lot.expiry);
  }

  protected isExpired(row: Row): boolean {
    return 'expired' in row && row.expired;
  }

  protected storagesText(row: ExpiringLotRow): string {
    return row.storages.map((item) => this.i18n.t('WAREHOUSE.LOTS.REPORT.STORAGE_ITEM', { place: textOrDash(item.place.name), storage: textOrDash(item.storage.name), quantity: formatQuantity(this.i18n, item.quantity) })).join(' · ');
  }

  protected signed(value: number): string {
    return `${value > 0 ? '+' : ''}${formatQuantity(this.i18n, value)}`;
  }

  protected whenText(row: TraceRow): string {
    return formatDateTime(this.i18n, row.date);
  }

  protected typeText(row: TraceRow): string {
    return this.i18n.t(typeKey(row.type));
  }

  protected typeTone(row: TraceRow) {
    return typeTone(row.type);
  }

  protected movementRoute(row: TraceRow): string[] {
    return warehouseRoute(this.groupId(), 'movements', row.movementId);
  }

  /** Where the sale, the document or the inventory that wrote a movement is, `null` when there is no page the user may open. */
  protected originLink(row: TraceRow): string[] | null {
    const { kind, id } = row.origin;
    if (id === null) {
      return null;
    }
    if (kind === 'sale' && this.session.can('sales:read')) {
      return ['/groups', this.groupId(), 'sales', id];
    }
    if (kind === 'document' && this.session.can('documents:read')) {
      return documentsRoute(this.groupId(), DOCUMENT_KINDS[0], id);
    }
    return kind === 'inventory' ? warehouseRoute(this.groupId(), 'inventories', id) : null;
  }

  protected originText(row: TraceRow): string {
    const label = this.i18n.t(`WAREHOUSE.LOTS.REPORT.ORIGIN.${row.origin.kind.toUpperCase()}`);
    return row.origin.number === null ? label : `${label} ${row.origin.number}`;
  }

  // ---- What the user does ------------------------------------------------------------------------

  protected refresh(): void {
    this.entries.reload();
  }

  protected onScope(choice: ScopeChoice): void {
    void this.listNav.change({ placeId: choice.placeId === '' ? null : choice.placeId, storageId: choice.storageId === '' ? null : choice.storageId });
  }

  protected onFilter(change: LotReportChange): void {
    void this.listNav.change({ ...change });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: String(limit) });
  }
}
