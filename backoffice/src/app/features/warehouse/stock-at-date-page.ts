import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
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
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { dayOf } from '../documents/documents-query';
import { DownloadRun } from '../documents/documents-download';
import { DASH, formatAmount, formatDay, formatQuantity } from '../documents/documents-format';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { PagePrinter } from './page-printer';
import { StockApi } from './stock-api';
import { StockFilterChange, StockFiltersForm } from './stock-filters';
import { StockFilters, stockRequest, validAtDateFilters } from './stock-query';
import { ScopeChoice, scopeNames, StockScope } from './stock-scope';
import { productLabel, StockAtDateAnswer, StockAtDateRow } from './stock.types';
import { WarehouseApi } from './warehouse-api';
import { formatDateTime } from './warehouse-format';
import { warehouseRoute } from './warehouse.types';

/** Page sizes offered by the table (the server takes at most 100). */
export const AT_DATE_PAGE_SIZES = [25, 50, 100] as const;
const DEFAULT_LIMIT = 50;

/**
 * The stock of a storage at a date (`/groups/:groupId/warehouse/stock-at-date`), read only: the quantity the movements up
 * to the end of the day add up to, valued at the weighted average cost of the loads with a supplier. The day is today until
 * the user chooses another. When the storage was reset after the date the movements before the reset are gone: the page
 * says so in a notice that cannot be missed, because the figures are not the stock of that day.
 */
@Component({
  selector: 'fc-stock-at-date-page',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, RouterLink, StockFiltersForm, StockScope, TPipe],
  templateUrl: './stock-at-date-page.html',
  styleUrl: './stock-at-date-page.css',
})
export class StockAtDatePage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(StockApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly printer = inject(PagePrinter);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly date = input<string>();
  readonly categoryId = input<string>();
  readonly q = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (AT_DATE_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** The valid filters of the URL, the date being today when the URL has none. */
  protected readonly filters = computed<StockFilters>(() => {
    const valid = validAtDateFilters({ placeId: this.placeId(), storageId: this.storageId(), date: this.date(), categoryId: this.categoryId(), q: this.q() });
    return { ...valid, date: valid['date'] ?? this.today };
  });
  protected readonly request = computed(() => stockRequest(this.filters(), true));
  protected readonly stockRoute = computed(() => warehouseRoute(this.groupId(), 'stock'));
  protected readonly stockQuery = computed(() => {
    const filters = this.filters();
    return Object.fromEntries(['placeId', 'storageId', 'categoryId', 'q'].flatMap((name) => (filters[name] === undefined ? [] : [[name, filters[name]]])));
  });

  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: () => JSON.stringify([this.groupId(), this.request()]),
    computation: () => [],
  });

  protected readonly entries = httpResource<StockAtDateAnswer>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.url(this.groupId(), 'stock-at-date'), params };
  });
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(() => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`);
  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });

  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  /** What the notice of a stock that cannot be rebuilt shows: when the storage was reset; `null` while the stock is complete. */
  protected readonly incomplete = computed(() => {
    const answer = this.entries.hasValue() ? this.entries.value() : null;
    return answer === null || answer.complete ? null : { resetAt: formatDateTime(this.i18n, answer.resetAt) };
  });
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly names = computed(() => scopeNames(this.setupRead.hasValue() ? this.setupRead.value() : null, this.filters()['placeId'], this.filters()['storageId']));
  protected readonly dayText = computed(() => formatDay(this.i18n, this.filters()['date']));
  protected readonly dash = DASH;

  protected readonly categorySearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? async (text) => (await this.reference.lookup(this.groupId(), 'product-categories', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  private readonly categoryNames = selectionNames(
    () => (this.session.can('products:read') && this.filters()['categoryId'] !== undefined ? [this.filters()['categoryId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'product-categories', ids),
  );
  protected readonly categoryName = computed(() => this.categoryNames()[this.filters()['categoryId'] ?? ''] ?? null);

  protected readonly columns = computed<TableColumn<StockAtDateRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.STOCK.COLUMN.${key}`);
    return [
      { key: 'name', header: col('PRODUCT') },
      { key: 'load', header: col('LOAD'), align: 'end', cell: (row) => this.quantityText(row.quantityLoad, row.loadUnit) },
      { key: 'sale', header: col('SALE'), align: 'end', hideNarrow: true, cell: (row) => this.quantityText(row.quantitySale, row.saleUnit) },
      { key: 'cost', header: col('COST'), align: 'end', hideNarrow: true, cell: (row) => formatAmount(this.i18n, row.unitCost, this.currency()) },
      { key: 'value', header: col('VALUE'), align: 'end', cell: (row) => formatAmount(this.i18n, row.value, this.currency()) },
    ];
  });
  protected readonly rowKey = (row: StockAtDateRow): string => row.id;

  protected nameOf(row: StockAtDateRow): string {
    return productLabel(row) ?? DASH;
  }

  protected codes(row: StockAtDateRow): string {
    return [row.name === null ? null : row.code, row.barcode].filter((part) => part !== null && part !== '').join(' · ');
  }

  protected refresh(): void {
    this.entries.reload();
  }

  protected async downloadCsv(): Promise<void> {
    const query = this.request();
    if (query !== null) {
      await this.downloads.run(() => this.api.csv(this.groupId(), 'stock-at-date', query), 'warehouse_stock_at_date.csv');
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

  private quantityText(value: number, unit: string | null): string {
    return [formatQuantity(this.i18n, value), unit].filter((part) => part !== null && part !== '').join(' ');
  }

  private navigate(change: Record<string, string | null>): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
