import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../../core/api/api.types';
import { apiErrorMessageKey } from '../../../core/api/api-error';
import { GroupFeatures } from '../../../core/groups/group-features';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ReferenceApi } from '../../../core/reference/reference-api';
import { ReferenceStore } from '../../../core/reference/reference-store';
import { ServerClock } from '../../../core/session/server-clock';
import { SessionService } from '../../../core/session/session.service';
import { BulkActionConfig } from '../../../shared/bulk/bulk.types';
import { BulkAction } from '../../../shared/ui/bulk-action/bulk-action';
import { Button } from '../../../shared/ui/button/button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../../shared/ui/error-state/error-state';
import { ExportMenu } from '../../../shared/ui/export-menu/export-menu';
import { formatChoices } from '../../../shared/ui/export-menu/export-file';
import { PageHeader } from '../../../shared/ui/page-header/page-header';
import { SelectOption } from '../../../shared/ui/select/select';
import { StatusBadge } from '../../../shared/ui/status-badge/status-badge';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { abbreviateId } from '../../activity-log/activity-log.types';
import { dayOf, periodOf } from '../../documents/documents-query';
import { DASH, formatAmount, textOrDash } from '../../documents/documents-format';
import { documentsRoute, kindOfType } from '../../documents/documents.types';
import { loadAll } from '../../places/lookup-loader';
import { isSortTooMany } from '../../../shared/util/sort-too-many';
import { apiErrorOf } from '../../profile/sessions';
import { loadOperators } from '../../stats/operators/operators-users';
import { SaleApi } from '../sale-api';
import { loadSaleNames, SaleNames } from '../sale-names';
import { badgeText, receiptLabel, SaleBadge, saleBadges, SaleRow, saleRoute } from '../sale.types';
import { ReceiptInvoiceDialog } from './receipt-invoice-dialog';
import { ReceiptResetDialog } from './receipt-reset-dialog';
import { ReceiptFilterChange, ReceiptsFilters } from './receipts-filters';
import { amountProblem, ReceiptKind, receiptRequest, RECEIPT_KINDS, validReceiptFilters } from './receipts-query';
import { groupLookup } from '../../../core/reference/group-lookup';
import { createListNavigation, sortParam, tableSortOf, validSort } from '../../../shared/util/list-navigation';

/** Page sizes offered by the table. */
export const RECEIPTS_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;
/** The orders the backend offers for the sales (the CSV always follows the date). */
const SALE_SORT_KEYS = ['date', 'number', 'total'] as const;


/**
 * The list of the receipts or of the charges to a hotel room of a group
 * (`/groups/:groupId/documents/receipts` and `…/charges`): the sales of that kind with the
 * period (the last 30 days by default), the filters of the closed set of the backend in the URL,
 * the cursor pagination, the indicators of each row (unpaid, invoiced, canceled, returned) and a
 * link to the page of the sale. For who may write the documents each invoiced row has the reset of
 * "invoiced" (with a confirmation) and the rows that a summary invoice can gather can be selected
 * (up to 100) to open the editor of that invoice. The CSV follows the filters of the list.
 */
@Component({
  selector: 'fc-receipts-list',
  imports: [
    BulkAction,
    Button,
    CellTemplate,
    Checkbox,
    CursorPaginator,
    DataTable,
    ErrorState,
    ExportMenu,
    PageHeader,
    ReceiptInvoiceDialog,
    ReceiptResetDialog,
    ReceiptsFilters,
    RouterLink,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './receipts-list.html',
  styleUrl: './receipts-list.css',
})
export class ReceiptsList {
  private readonly http = inject(HttpClient);
  private readonly sales = inject(SaleApi);
  private readonly reference = inject(ReferenceApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly clock = inject(ServerClock);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and data (bound by the router). */
  readonly groupId = input.required<string>();
  readonly kind = input.required<string>();
  /** Query parameters (bound by the router); the names of the filters are the ones of `RECEIPT_FILTER_NAMES`. */
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly userId = input<string>();
  readonly payment = input<string>();
  readonly reportNumber = input<string>();
  readonly receiptNumber = input<string>();
  readonly totalMin = input<string>();
  readonly totalMax = input<string>();
  readonly table = input<string>();
  readonly room = input<string>();
  readonly invoiced = input<string>();
  readonly invoiceable = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly rules = computed(() => RECEIPT_KINDS[this.kind() as ReceiptKind]);
  protected readonly receiptKind = computed(() => this.kind() as ReceiptKind);
  protected readonly canWrite = computed(() => this.session.can('documents:write'));
  /** The room is a column of the charges only. */
  protected readonly isCharge = computed(() => this.kind() === 'charge');
  protected readonly hasRooms = computed(() => this.features.enabledFor(this.groupId(), 'rooms'));

  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (RECEIPTS_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly listNav = createListNavigation(
    () => this.cursor(),
    () => JSON.stringify([this.kind(), this.groupId(), this.request()]),
  );

  /** The valid filters of the URL for the list. */
  protected readonly filters = computed(() =>
    validReceiptFilters(this.receiptKind(), {
      companyId: this.companyId(),
      placeId: this.placeId(),
      from: this.from(),
      to: this.to(),
      userId: this.userId(),
      payment: this.payment(),
      reportNumber: this.reportNumber(),
      receiptNumber: this.receiptNumber(),
      totalMin: this.totalMin(),
      totalMax: this.totalMax(),
      table: this.table(),
      room: this.room(),
      invoiced: this.invoiced(),
      invoiceable: this.invoiceable(),
    }),
  );
  protected readonly period = computed(() => periodOf(this.filters(), this.today));
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });
  protected readonly amountError = computed(() => {
    const problem = amountProblem(this.filters());
    return problem === null ? null : this.i18n.t(problem);
  });
  protected readonly request = computed(() => receiptRequest(this.receiptKind(), this.filters(), this.period()));

  /** The order of the list: the date (newest first) unless the URL asks for another one the backend has. */
  protected readonly sortValue = computed(() => validSort(this.sort(), SALE_SORT_KEYS, '-date'));
  protected readonly tableSort = computed<TableSort>(() => tableSortOf(this.sortValue()));

  protected readonly entries = httpResource<ApiPage<SaleRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize(), sort: this.sortValue() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: `/v1/groups/${encodeURIComponent(this.groupId())}/sales`, params };
  });
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());
  private readonly placesRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  private readonly companiesRead = resource({
    params: () => (this.session.can('companies:read') ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'companies'),
  });
  private readonly operatorsRead = resource({
    params: () => (this.session.can('users:read') ? this.groupId() : undefined),
    loader: ({ params }) => loadOperators(this.http, params),
  });
  private readonly namesRead = resource({
    params: () => (this.rows().length === 0 ? undefined : { groupId: this.groupId(), rows: this.rows() }),
    loader: ({ params }) => loadSaleNames(this.reference, params.groupId, params.rows),
  });
  private readonly names = computed(() => (this.namesRead.hasValue() ? this.namesRead.value() : null));

  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly companyOptions = computed<SelectOption[] | null>(() =>
    this.session.can('companies:read') ? (this.companiesRead.hasValue() ? this.companiesRead.value() : []).map((company) => ({ value: company.id, label: company.name })) : null,
  );
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.filters()['companyId'];
    return (this.placesRead.hasValue() ? this.placesRead.value() : [])
      .filter((place) => company === undefined || place.companyId === company)
      .map((place) => ({ value: place.id, label: place.name }));
  });
  protected readonly operatorOptions = computed<SelectOption[] | null>(() =>
    this.session.can('users:read') ? (this.operatorsRead.hasValue() ? this.operatorsRead.value() : []).map((operator) => ({ value: operator.id, label: operator.label })) : null,
  );

  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (isSortTooMany(error)) {
      return this.i18n.t('ERRORS.SORT_TOO_MANY');
    }
    if (error?.code === 'SERVICE_UNAVAILABLE') {
      return this.i18n.t('SALES.TOO_SLOW');
    }
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // ---- Selection: to make summary invoices and to reset "invoiced" ------------------------------

  /** The rows a summary invoice can gather, as far as the sale itself says. */
  protected readonly gatherable = computed(() => this.rows().filter((row) => row.invoiceable));
  /** The rows that can be selected: the ones to invoice and the invoiced ones, whose mark can be reset. */
  protected readonly selectable = computed(() => this.rows().filter((row) => row.invoiceable || row.invoiced));
  /** The ids selected (only rows of the page that can be gathered or reset). */
  protected readonly selected = linkedSignal<readonly SaleRow[], ReadonlySet<string>>({
    source: this.rows,
    computation: () => new Set<string>(),
  });
  protected readonly allSelected = computed(() => this.selectable().length > 0 && this.selected().size === this.selectable().length);
  /** The selected sales a summary invoice can gather. */
  protected readonly selectedInvoiceable = computed(() => this.gatherable().filter((row) => this.selected().has(row.id)));
  /** The selected sales that are invoiced: their mark can be reset. */
  protected readonly selectedInvoiced = computed(() => this.rows().filter((row) => row.invoiced && this.selected().has(row.id)));
  /** The query of the page of the new invoice: the ids of the selected sales (a page has at most 100 rows, the most one invoice gathers). */
  protected readonly invoiceQuery = computed(() => ({ saleIds: this.selectedInvoiceable().map((row) => row.id).join(',') }));
  /** Where the editor opens the summary invoice (`TD24`) of the selected sales. */
  protected readonly invoiceLink = computed(() => {
    const invoices = kindOfType('invoice');
    return invoices === null ? [] : [...documentsRoute(this.groupId(), invoices), 'new'];
  });
  /** The summary invoices of the selection are made at once, from a dialog. */
  protected readonly invoiceOpen = signal(false);
  protected readonly placeNames = computed<Readonly<Record<string, string>>>(() =>
    Object.fromEntries((this.placesRead.hasValue() ? this.placesRead.value() : []).map((place) => [place.id, place.name])),
  );
  protected readonly bulkReset = computed<BulkActionConfig>(() => ({
    url: `/v1/groups/${encodeURIComponent(this.groupId())}/sales/invoicing-reset`,
    limit: 100,
    text: 'SALES.BULK.RESET',
    okOutcome: 'reset',
    note: true,
  }));

  // ---- Reset of "invoiced" ---------------------------------------------------------------------

  private readonly resetId = signal<string | null>(null);
  /** The row to reset, as the last read of the list has it (the dialog goes away if the row does). */
  protected readonly resetRow = computed(() => this.rows().find((row) => row.id === this.resetId()) ?? null);

  protected readonly columns = computed<TableColumn<SaleRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`SALES.COLUMN.${key}`);
    const columns: TableColumn<SaleRow>[] = [];
    if (this.canWrite()) {
      columns.push({ key: 'select', header: this.i18n.t('DOCUMENTS.COLUMN.SELECT'), narrow: true });
    }
    columns.push(
      { key: 'number', header: col('NUMBER'), sortable: true },
      { key: 'date', header: col('DATE'), sortable: true, cell: (row) => this.dateText(row) },
      { key: 'customer', header: this.i18n.t('DOCUMENTS.COLUMN.CUSTOMER'), hideNarrow: true, cell: (row) => textOrDash(row.customer?.displayName) },
      { key: 'total', header: col('TOTAL'), sortable: true, align: 'end', cell: (row) => formatAmount(this.i18n, row.total, this.currency()) },
      { key: 'place', header: col('PLACE'), hideNarrow: true, cell: (row) => this.nameOf('places', row.placeId) },
      { key: 'operator', header: col('OPERATOR'), hideNarrow: true, cell: (row) => textOrDash(row.operator?.name) },
    );
    if (this.hasRooms()) {
      columns.push({ key: 'table', header: col('TABLE'), hideNarrow: true, cell: (row) => textOrDash(row.table) });
    }
    if (this.isCharge()) {
      columns.push({ key: 'room', header: this.i18n.t('SALES.RECEIPTS.COLUMN.ROOM'), hideNarrow: true, cell: (row) => textOrDash(row.room) });
    }
    if (this.canWrite()) {
      columns.push({ key: 'actions', header: this.i18n.t('SALES.RECEIPTS.COLUMN.ACTIONS'), narrow: true });
    }
    return columns;
  });
  protected readonly rowKey = (row: SaleRow): string => row.id;

  protected saleLink(row: SaleRow): string[] {
    return saleRoute(this.groupId(), row.id);
  }

  protected numberText(row: SaleRow): string {
    return receiptLabel(row.number) || this.i18n.t('SALES.NO_NUMBER');
  }

  protected openLabel(row: SaleRow): string {
    return this.i18n.t('SALES.RECEIPTS.OPEN_LABEL', { number: this.numberText(row), customer: textOrDash(row.customer?.displayName) });
  }

  /** The badges of a row: the kind of sale is the one of the list, so it is not repeated. */
  protected badges(row: SaleRow): SaleBadge[] {
    return saleBadges(row).filter((badge) => badge.key !== 'INVOICE' && badge.key !== 'CHARGE');
  }

  protected badgeLabel(badge: SaleBadge): string {
    return badgeText((key, params) => this.i18n.t(key, params), badge);
  }

  protected isSelected(row: SaleRow): boolean {
    return this.selected().has(row.id);
  }

  protected selectLabel(row: SaleRow): string {
    return this.i18n.t('SALES.RECEIPTS.SELECT_ROW', { number: this.numberText(row) });
  }

  protected resetLabel(row: SaleRow): string {
    return this.i18n.t('SALES.RECEIPTS.RESET.OPEN_LABEL', { number: this.numberText(row) });
  }

  protected toggleRow(row: SaleRow, on: boolean): void {
    const next = new Set(this.selected());
    if (on) {
      next.add(row.id);
    } else {
      next.delete(row.id);
    }
    this.selected.set(next);
  }

  protected toggleAll(on: boolean): void {
    this.selected.set(on ? new Set(this.selectable().map((row) => row.id)) : new Set());
  }

  protected refresh(): void {
    this.entries.reload();
  }

  /** The file follows the filters of the list, never the page or the cursor. */
  protected readonly exportChoices = computed(() =>
    formatChoices((format) => this.sales.file(this.groupId(), this.request() as Readonly<Record<string, string>>, format), 'sales'),
  );

  /** Asks to reset the "invoiced" mark of the selected invoiced sales. */
  protected resetSelected(bulk: BulkAction): void {
    bulk.start(this.selectedInvoiced().map((row) => ({ id: row.id, label: this.numberText(row) })));
  }

  protected askReset(row: SaleRow): void {
    this.resetId.set(row.id);
  }

  /** The dialog was closed (it only ever asks to close). */
  protected closeReset(): void {
    this.resetId.set(null);
  }

  /** The reset was done: the list is read again, so the row shows it. */
  protected onResetDone(): void {
    this.toast.success(this.i18n.t('SALES.RECEIPTS.RESET.DONE'));
    this.refresh();
  }

  protected onFilter(change: ReceiptFilterChange): void {
    void this.listNav.navigate({ ...change, cursor: null });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sortParam(sort) });
  }

  protected onLimit(limit: number): void {
    void this.listNav.navigate({ limit: String(limit), cursor: null });
  }

  private dateText(row: SaleRow): string {
    return row.date === null ? DASH : formatDate(row.date, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** The name of a store, the short id while the names are not known to the user, `—` while they are read. */
  private nameOf(kind: keyof SaleNames, id: string | null): string {
    const names = this.names();
    if (id === null || names === null) {
      return DASH;
    }
    return names[kind][id] ?? abbreviateId(id);
  }
}
