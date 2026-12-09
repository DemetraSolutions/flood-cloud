import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DownloadRun } from '../documents/documents-download';
import { DASH, formatAmount, formatQuantity } from '../documents/documents-format';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { PagePrinter } from './page-printer';
import { StockApi } from './stock-api';
import { StockFilterChange, StockFiltersForm } from './stock-filters';
import { stockRequest, validStockFilters } from './stock-query';
import { ScopeChoice, scopeNames, StockScope } from './stock-scope';
import { alertTone, productLabel, StockAlert, stockAlert, StockRow, StockSummary } from './stock.types';
import { WarehouseApi } from './warehouse-api';
import { warehouseRoute } from './warehouse.types';

/** Page sizes offered by the table (the server takes at most 100). */
export const STOCK_PAGE_SIZES = [25, 50, 100] as const;
const DEFAULT_LIMIT = 50;

/**
 * The current stock of a storage (`/groups/:groupId/warehouse/stock`), read only: the point of sale and the storage
 * chosen, the filters in the URL (category, quantity, valuation, search), the rows by cursor with the quantities in the
 * unit of load and of sale, the minimum, the maximum, the cost and the value, the products below the minimum, the
 * negative ones and the stocks that are not a number marked, and the totals of the same filters. The CSV and the
 * printout follow the filters, never the page.
 */
@Component({
  selector: 'fc-stock-page',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, RouterLink, StatusBadge, StockFiltersForm, StockScope, TPipe],
  templateUrl: './stock-page.html',
  styleUrl: './stock-page.css',
})
export class StockPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(StockApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly printer = inject(PagePrinter);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly categoryId = input<string>();
  readonly quantity = input<string>();
  readonly valuation = input<string>();
  readonly q = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (STOCK_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly filters = computed(() =>
    validStockFilters({ placeId: this.placeId(), storageId: this.storageId(), categoryId: this.categoryId(), quantity: this.quantity(), valuation: this.valuation(), q: this.q() }),
  );
  /** The query of the report, `null` while the storage is not chosen. */
  protected readonly request = computed(() => stockRequest(this.filters(), false));
  protected readonly atDateRoute = computed(() => warehouseRoute(this.groupId(), 'stock-at-date'));
  protected readonly printRoute = computed(() => warehouseRoute(this.groupId(), 'movements-print'));
  protected readonly atDateQuery = computed(() => {
    const filters = this.filters();
    return Object.fromEntries(['placeId', 'storageId', 'categoryId', 'q'].flatMap((name) => (filters[name] === undefined ? [] : [[name, filters[name]]])));
  });

  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: () => JSON.stringify([this.groupId(), this.request()]),
    computation: () => [],
  });

  protected readonly entries = httpResource<ApiPage<StockRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.url(this.groupId(), 'stock'), params };
  });
  protected readonly summary = httpResource<ApiData<StockSummary>>(() => {
    const query = this.request();
    return query === null ? undefined : { url: this.api.url(this.groupId(), 'stock/summary'), params: query };
  });
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(() => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`);
  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });

  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly totals = computed(() => (this.summary.hasValue() ? this.summary.value().data : null));
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly names = computed(() => scopeNames(this.setupRead.hasValue() ? this.setupRead.value() : null, this.filters()['placeId'], this.filters()['storageId']));

  protected readonly categorySearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? async (text) => (await this.reference.lookup(this.groupId(), 'product-categories', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  private readonly categoryNames = selectionNames(
    () => (this.session.can('products:read') && this.filters()['categoryId'] !== undefined ? [this.filters()['categoryId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'product-categories', ids),
  );
  protected readonly categoryName = computed(() => this.categoryNames()[this.filters()['categoryId'] ?? ''] ?? null);

  protected readonly columns = computed<TableColumn<StockRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.STOCK.COLUMN.${key}`);
    return [
      { key: 'name', header: col('PRODUCT') },
      { key: 'load', header: col('LOAD'), align: 'end' },
      { key: 'sale', header: col('SALE'), align: 'end', hideNarrow: true },
      { key: 'min', header: col('MIN'), align: 'end', hideNarrow: true, cell: (row) => formatQuantity(this.i18n, row.min) },
      { key: 'max', header: col('MAX'), align: 'end', hideNarrow: true, cell: (row) => formatQuantity(this.i18n, row.max) },
      { key: 'cost', header: col('COST'), align: 'end', hideNarrow: true, cell: (row) => formatAmount(this.i18n, row.unitCost, this.currency()) },
      { key: 'value', header: col('VALUE'), align: 'end', cell: (row) => formatAmount(this.i18n, row.value, this.currency()) },
      { key: 'status', header: col('STATUS') },
    ];
  });
  protected readonly rowKey = (row: StockRow): string => row.id;
  protected readonly dash = DASH;

  protected nameOf(row: StockRow): string {
    return productLabel(row) ?? DASH;
  }

  protected codes(row: StockRow): string {
    return [row.name === null ? null : row.code, row.barcode].filter((part) => part !== null && part !== '').join(' · ');
  }

  protected loadText(row: StockRow): string {
    return this.quantityText(row.quantityLoad, row.loadUnit);
  }

  protected saleText(row: StockRow): string {
    return this.quantityText(row.quantitySale, row.saleUnit);
  }

  protected alertOf(row: StockRow): StockAlert | null {
    return stockAlert(row);
  }

  protected alertText(alert: StockAlert): string {
    return this.i18n.t(`WAREHOUSE.STOCK.ALERT.${alert.toUpperCase()}`);
  }

  protected tone(alert: StockAlert) {
    return alertTone(alert);
  }

  protected amount(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected count(value: number): string {
    return formatQuantity(this.i18n, value);
  }

  protected refresh(): void {
    this.entries.reload();
    this.summary.reload();
  }

  protected async downloadCsv(): Promise<void> {
    const query = this.request();
    if (query !== null) {
      await this.downloads.run(() => this.api.csv(this.groupId(), 'stock', query), 'warehouse_stock.csv');
    }
  }

  protected print(): void {
    this.printer.print();
  }

  protected onScope(choice: ScopeChoice): void {
    void this.navigate({ placeId: choice.placeId === '' ? null : choice.placeId, storageId: choice.storageId === '' ? null : choice.storageId, cursor: null });
  }

  protected onFilter(change: StockFilterChange): void {
    void this.navigate({ ...change, cursor: null });
  }

  protected onLimit(limit: number): void {
    void this.navigate({ limit: String(limit), cursor: null });
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor() ?? null]);
    void this.navigate({ cursor });
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursorStack.set(stack.slice(0, -1));
    void this.navigate({ cursor: stack[stack.length - 1] });
  }

  private quantityText(value: number | null, unit: string | null): string {
    return value === null ? DASH : [formatQuantity(this.i18n, value), unit].filter((part) => part !== null && part !== '').join(' ');
  }

  private navigate(change: Record<string, string | null>): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
