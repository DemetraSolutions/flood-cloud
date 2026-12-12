import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { BulkActionConfig } from '../../shared/bulk/bulk.types';
import { BulkAction } from '../../shared/ui/bulk-action/bulk-action';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn, TableSort } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { formatChoices } from '../../shared/ui/export-menu/export-file';
import { ExportMenu } from '../../shared/ui/export-menu/export-menu';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SelectOption } from '../../shared/ui/select/select';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { loadAll } from '../places/lookup-loader';
import { isSortTooMany } from '../../shared/util/sort-too-many';
import { apiErrorOf } from '../profile/sessions';
import { DocumentsApi } from './documents-api';
import { DownloadRun } from './documents-download';
import { DocumentsFilters, FilterChange } from './documents-filters';
import { DASH, formatAmount, formatDay, textOrDash } from './documents-format';
import { indicatorsOf, kindTitleKey } from './documents-labels';
import { dayOf, periodOf, requestFilters, validFilters } from './documents-query';
import { DocumentKind, documentsRoute, DocumentRow, kindOfSlug, kindOfType, sendStatusKey, sendStatusTone } from './documents.types';
import { PassiveUploadDialog } from './passive-upload-dialog';
import { groupLookup } from '../../core/reference/group-lookup';
import { createListNavigation, sortParam, tableSortOf, validSort } from '../../shared/util/list-navigation';

/** Page sizes offered by the table. */
export const DOCUMENTS_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;
/** The orders the backend offers for the documents (the CSV always follows the date). */
const DOCUMENT_SORT_KEYS = ['date', 'number', 'total'] as const;
/** Most delivery notes one invoice gathers. */
const MAX_GATHERED = 100;


/**
 * The list of the documents of one type of a group (`/groups/:groupId/documents/<type>`), read only,
 * with the closed filters of the type in the URL (the period, the customer, the number, the state
 * of sending…), the cursor pagination and the indicators of each row. For the fiscal types a
 * second tab shows only the documents whose sending failed. Rows can be selected to download the
 * XML of up to 100 invoices in a zip; the CSV of the whole result (up to the limit of the server)
 * follows the filters. On the passive invoices the user who may write uploads a file to register.
 */
@Component({
  selector: 'fc-documents-list',
  imports: [
    BulkAction,
    Button,
    Can,
    CellTemplate,
    Checkbox,
    CursorPaginator,
    DataTable,
    DocumentsFilters,
    ErrorState,
    ExportMenu,
    PageHeader,
    PassiveUploadDialog,
    RouterLink,
    StatusBadge,
    TabList,
    TPipe,
  ],
  templateUrl: './documents-list.html',
  styleUrl: './documents-list.css',
})
export class DocumentsList {
  private readonly router = inject(Router);
  private readonly api = inject(DocumentsApi);
  private readonly reference = inject(ReferenceApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameter and data (bound by the router). */
  readonly groupId = input.required<string>();
  readonly kind = input.required<string>();
  /** Query parameters (bound by the router); the names of the filters are the ones of `FILTER_NAMES`. */
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly contactId = input<string>();
  readonly q = input<string>();
  readonly prefixSuffix = input<string>();
  readonly number = input<string>();
  readonly totalMin = input<string>();
  readonly totalMax = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly documentType = input<string>();
  readonly sendStatus = input<string>();
  readonly hasCreditNote = input<string>();
  readonly invoiced = input<string>();
  readonly orderStatus = input<string>();
  readonly tab = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly rules = computed<DocumentKind>(() => kindOfSlug(this.kind()) as DocumentKind);
  protected readonly titleKey = computed(() => kindTitleKey(this.rules()));
  /** Where the editor opens a new document of the type (the passive invoices are registered from a file instead). */
  protected readonly newLink = computed(() => (this.rules().type === 'passive-invoice' ? null : [...documentsRoute(this.groupId(), this.rules()), 'new']));
  /** The rows can be selected: to download the XML (fiscal types), to invoice delivery notes together or to delete (the other types but the passive invoices). */
  protected readonly selectable = computed(() => this.rules().type !== 'passive-invoice');
  /** The documents written by hand (no invoices, credit notes or passive invoices) can be deleted, in bulk, by who may write. */
  protected readonly canDelete = computed(() => this.selectable() && !this.rules().fiscal && this.session.can('documents:write'));
  protected readonly bulkDelete = computed<BulkActionConfig>(() => ({
    url: `${this.api.baseUrl(this.groupId())}/delete`,
    limit: 50,
    text: 'DOCUMENTS.BULK.DELETE',
    okOutcome: 'deleted',
    note: true,
  }));
  /** The selected delivery notes (at most the 100 an invoice gathers) as the query of the page of the new invoice. */
  protected readonly invoiceQuery = computed(() => (this.selected().size > 0 && this.selected().size <= MAX_GATHERED ? { deliveryIds: [...this.selected()].join(',') } : null));
  /** Where the editor opens the deferred invoice (`TD24`) of the selected delivery notes. */
  protected readonly invoiceLink = computed(() => {
    const invoices = kindOfType('invoice');
    return invoices === null ? [] : [...documentsRoute(this.groupId(), invoices), 'new'];
  });
  /** The quick help of the types that have a function worth explaining. */
  protected readonly helpId = computed(() => (this.rules().type === 'passive-invoice' ? 'documents-passive-invoices' : this.rules().type === 'invoice' ? 'documents-invoices' : undefined));

  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (DOCUMENTS_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  /** Cursors of the pages already visited; another filter starts again from the first page. */
  protected readonly listNav = createListNavigation(
    () => this.cursor(),
    () => JSON.stringify([this.kind(), this.groupId(), this.request()]),
  );

  /** The valid filters of the URL for the type. */
  protected readonly filters = computed(() => {
    return validFilters(this.rules(), {
      companyId: this.companyId(),
      placeId: this.placeId(),
      contactId: this.contactId(),
      q: this.q(),
      prefixSuffix: this.prefixSuffix(),
      number: this.number(),
      totalMin: this.totalMin(),
      totalMax: this.totalMax(),
      from: this.from(),
      to: this.to(),
      documentType: this.documentType(),
      sendStatus: this.sendStatus(),
      hasCreditNote: this.hasCreditNote(),
      invoiced: this.invoiced(),
      orderStatus: this.orderStatus(),
    });
  });
  protected readonly period = computed(() => periodOf(this.filters(), this.today));
  /** The tab of the errors of sending (fiscal types only). */
  protected readonly errorsTab = computed(() => this.rules().fiscal && this.tab() === 'errors');
  private readonly request = computed(() => requestFilters(this.rules(), this.filters(), this.period(), this.errorsTab()));

  /** The order of the list: the date (newest first) unless the URL asks for another one the backend has. */
  protected readonly sortValue = computed(() => validSort(this.sort(), DOCUMENT_SORT_KEYS, '-date'));
  protected readonly tableSort = computed<TableSort>(() => tableSortOf(this.sortValue()));

  protected readonly entries = httpResource<ApiPage<DocumentRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize(), sort: this.sortValue() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: this.api.baseUrl(this.groupId()), params };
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
  private readonly contactNames = selectionNames(
    () => (this.filters()['contactId'] === undefined ? [] : [this.filters()['contactId']]),
    (ids) => this.reference.lookupNames(this.groupId(), this.rules().counterpart === 'supplier' ? 'suppliers' : 'customers', ids),
  );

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
  /** The customers or suppliers are a lookup that needs the permission to read the products. */
  protected readonly contactSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() => {
    if (!this.session.can('products:read')) {
      return null;
    }
    const kind = this.rules().counterpart === 'supplier' ? 'suppliers' : 'customers';
    return async (text) => (await this.reference.lookup(this.groupId(), kind, { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }));
  });
  protected readonly contactName = computed(() => {
    const id = this.filters()['contactId'];
    return id === undefined ? null : (this.contactNames()[id] ?? null);
  });
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });

  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (isSortTooMany(error)) {
      return this.i18n.t('ERRORS.SORT_TOO_MANY');
    }
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly tabs = computed<TabItem[]>(() => [
    { id: 'all', label: this.i18n.t('DOCUMENTS.TAB.ALL') },
    { id: 'errors', label: this.i18n.t('DOCUMENTS.TAB.ERRORS') },
  ]);
  protected readonly activeTab = computed(() => (this.errorsTab() ? 'errors' : 'all'));
  /** The cross-group list of the failed documents, for who may read it. */
  protected readonly canSeeAllErrors = computed(() => this.errorsTab() && this.session.can('errorDocuments:read'));

  /** The ids selected for the zip (only the rows of the page). */
  protected readonly selected = linkedSignal<readonly DocumentRow[], ReadonlySet<string>>({
    source: this.rows,
    computation: () => new Set<string>(),
  });
  protected readonly allSelected = computed(() => this.rows().length > 0 && this.selected().size === this.rows().length);
  protected readonly uploadOpen = signal(false);

  protected readonly columns = computed<TableColumn<DocumentRow>[]>(() => {
    const kind = this.rules();
    const col = (key: string): string => this.i18n.t(`DOCUMENTS.COLUMN.${key}`);
    const columns: TableColumn<DocumentRow>[] = [];
    if (this.selectable()) {
      columns.push({ key: 'select', header: col('SELECT'), narrow: true });
    }
    columns.push(
      { key: 'number', header: col('NUMBER'), sortable: true },
      { key: 'date', header: col('DATE'), sortable: true, cell: (row) => formatDay(this.i18n, row.date) },
    );
    if (kind.type === 'invoice' || kind.type === 'passive-invoice') {
      columns.push({ key: 'documentType', header: col('DOCUMENT_TYPE'), hideNarrow: true, cell: (row) => textOrDash(row.documentType) });
    }
    columns.push(
      { key: 'customer', header: col(kind.counterpart === 'supplier' ? 'SUPPLIER' : 'CUSTOMER'), cell: (row) => textOrDash(row.customer?.displayName) },
      { key: 'company', header: col('COMPANY'), hideNarrow: true, cell: (row) => textOrDash(row.company.name) },
      { key: 'total', header: col('TOTAL'), sortable: true, align: 'end', cell: (row) => formatAmount(this.i18n, row.total, this.currency()) },
      { key: 'status', header: col('STATUS') },
    );
    if (kind.fiscal) {
      columns.push({ key: 'xml', header: col('XML'), narrow: true });
    }
    return columns;
  });
  protected readonly rowKey = (row: DocumentRow): string => row.id;

  protected detailRoute(row: DocumentRow): string[] {
    return documentsRoute(this.groupId(), this.rules(), row.id);
  }

  protected numberText(row: DocumentRow): string {
    return row.displayNumber ?? row.number?.toString() ?? DASH;
  }

  protected openLabel(row: DocumentRow): string {
    return this.i18n.t('DOCUMENTS.OPEN_LABEL', { number: this.numberText(row), customer: textOrDash(row.customer?.displayName) });
  }

  protected indicators(row: DocumentRow): { text: string; tone: ReturnType<typeof sendStatusTone> }[] {
    return indicatorsOf(row.flags).map((indicator) => ({ text: this.i18n.t(indicator.key, indicator.params), tone: indicator.tone }));
  }

  protected statusText(row: DocumentRow): string {
    return this.i18n.t(sendStatusKey(row.sendStatus));
  }

  protected statusTone(row: DocumentRow) {
    return sendStatusTone(row.sendStatus);
  }

  protected isSelected(row: DocumentRow): boolean {
    return this.selected().has(row.id);
  }

  protected selectLabel(row: DocumentRow): string {
    return this.i18n.t('DOCUMENTS.SELECT_ROW', { number: this.numberText(row) });
  }

  protected toggleRow(row: DocumentRow, on: boolean): void {
    const next = new Set(this.selected());
    if (on) {
      next.add(row.id);
    } else {
      next.delete(row.id);
    }
    this.selected.set(next);
  }

  protected toggleAll(on: boolean): void {
    this.selected.set(on ? new Set(this.rows().map((row) => row.id)) : new Set());
  }

  protected refresh(): void {
    this.entries.reload();
  }

  /** Asks to delete the selected documents (the server skips what is not deletable and says why). */
  protected deleteSelected(bulk: BulkAction): void {
    const items = this.rows()
      .filter((row) => this.selected().has(row.id))
      .map((row) => ({ id: row.id, label: `${this.numberText(row)} · ${textOrDash(row.customer?.displayName)}` }));
    bulk.start(items);
  }

  protected async downloadXml(row: DocumentRow): Promise<void> {
    await this.downloads.run(() => this.api.xml(this.groupId(), row.id), `${this.numberText(row)}.xml`);
  }

  protected async downloadZip(): Promise<void> {
    await this.downloads.run(() => this.api.zip(this.groupId(), [...this.selected()]), 'documenti.zip');
  }

  /** The file follows the filters of the list, never the page or the cursor. */
  protected readonly exportChoices = computed(() =>
    formatChoices((format) => this.api.listFile(this.groupId(), this.request() as Readonly<Record<string, string>>, format), 'documenti'),
  );

  protected onFilter(change: FilterChange): void {
    void this.listNav.navigate({ ...change, cursor: null });
  }

  protected onTab(tab: string): void {
    void this.listNav.navigate({ tab: tab === 'errors' ? 'errors' : null, cursor: null });
  }

  protected onSort(sort: TableSort): void {
    void this.listNav.change({ sort: sortParam(sort) });
  }

  protected onLimit(limit: number): void {
    void this.listNav.navigate({ limit: String(limit), cursor: null });
  }

  /** A registered invoice: the page goes to it. */
  protected onRegistered(id: string): void {
    void this.router.navigate(documentsRoute(this.groupId(), this.rules(), id));
  }
}
