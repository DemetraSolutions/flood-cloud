import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { formatChoices } from '../../shared/ui/export-menu/export-file';
import { ExportMenu } from '../../shared/ui/export-menu/export-menu';
import { DASH, formatAmount, formatDay, formatQuantity, textOrDash } from '../documents/documents-format';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { PagePrinter } from './page-printer';
import { PrintFilterChange, PrintFilters } from './print-filters';
import { StockApi } from './stock-api';
import { PrintPeriod, printPeriod, printRequest, validPrintFilters } from './stock-query';
import { scopeNames } from './stock-scope';
import { WarehouseApi } from './warehouse-api';
import { documentText, formatDateTime } from './warehouse-format';
import { lineName, MovementDetail, MovementLine, originKey, ruleLabel, typeKey, typeTone, warehouseRoute } from './warehouse.types';
import { groupLookup } from '../../core/reference/group-lookup';

/** The movements the printout reads in a page (each carries all its lines). */
export const PRINT_PAGE_SIZE = 50;

/** What the pages read after the first have added to the printout. */
interface MorePages {
  readonly movements: readonly MovementDetail[];
  /** The cursor after the last page read, `undefined` while only the first page was read. */
  readonly next: string | null | undefined;
}

/**
 * The printout of the movements (`/groups/:groupId/warehouse/movements-print`): the movements of a period (both days are
 * chosen by the user, at most 366 days) with their lines, ready for the print dialog of the browser, and the same lines as
 * CSV. The pages of the server pile up on the printout ("Carica altre"); the filters, the buttons and the page controls stay
 * out of the paper.
 */
@Component({
  selector: 'fc-movements-print',
  imports: [Button, ExportMenu, ErrorState, PageHeader, PrintFilters, RouterLink, StatusBadge, TPipe],
  templateUrl: './movements-print.html',
  styleUrl: './movements-print.css',
})
export class MovementsPrint {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(StockApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly printer = inject(PagePrinter);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly type = input<string>();
  readonly ruleId = input<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly supplierId = input<string>();
  readonly productId = input<string>();
  readonly origin = input<string>();

  protected readonly filters = computed(() =>
    validPrintFilters({
      from: this.from(),
      to: this.to(),
      type: this.type(),
      ruleId: this.ruleId(),
      placeId: this.placeId(),
      storageId: this.storageId(),
      supplierId: this.supplierId(),
      productId: this.productId(),
      origin: this.origin(),
    }),
  );
  protected readonly period = computed(() => printPeriod(this.filters()));
  protected readonly periodError = computed(() => {
    const problem = this.period()?.problem;
    return problem === undefined || problem === null ? null : this.i18n.t(problem);
  });
  /** The query of the report, `null` while the period is missing or wrong. */
  protected readonly request = computed(() => printRequest(this.filters(), this.period()));
  protected readonly stockRoute = computed(() => warehouseRoute(this.groupId(), 'stock'));
  protected readonly listRoute = computed(() => warehouseRoute(this.groupId(), 'movements'));

  private readonly firstRead = resource({
    params: () => {
      const query = this.request();
      return query === null ? undefined : { group: this.groupId(), query };
    },
    loader: ({ params }): Promise<ApiPage<MovementDetail>> => this.api.lines(params.group, { ...params.query, limit: String(PRINT_PAGE_SIZE) }),
  });
  /** Another filter, or a new read, starts the printout again from the first page. */
  private readonly more = linkedSignal<unknown, MorePages>({
    source: () => (this.firstRead.hasValue() ? this.firstRead.value() : undefined),
    computation: () => ({ movements: [], next: undefined }),
  });
  protected readonly loadingMore = signal(false);
  protected readonly moreFailure = signal<string | null>(null);

  protected readonly movements = computed<readonly MovementDetail[]>(() => [...(this.firstRead.hasValue() ? this.firstRead.value().data : []), ...this.more().movements]);
  protected readonly next = computed(() => {
    const more = this.more().next;
    return more !== undefined ? more : this.firstRead.hasValue() ? this.firstRead.value().page.next : null;
  });
  protected readonly loading = computed(() => this.firstRead.isLoading());
  protected readonly failed = computed(() => this.firstRead.error() !== undefined);
  protected readonly loadError = computed(() => apiErrorOf(this.firstRead.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // ---- Names ------------------------------------------------------------------------------------

  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });
  protected readonly setup = computed(() => (this.setupRead.hasValue() ? this.setupRead.value() : null));
  protected readonly canReadProducts = computed(() => this.session.can('products:read'));
  private readonly supplierNames = selectionNames(
    () => (this.canReadProducts() && this.filters()['supplierId'] !== undefined ? [this.filters()['supplierId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'suppliers', ids),
  );
  private readonly productNames = selectionNames(
    () => (this.canReadProducts() && this.filters()['productId'] !== undefined ? [this.filters()['productId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'products', ids),
  );
  protected readonly supplierName = computed(() => this.supplierNames()[this.filters()['supplierId'] ?? ''] ?? null);
  protected readonly productName = computed(() => this.productNames()[this.filters()['productId'] ?? ''] ?? null);
  protected readonly supplierSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.canReadProducts() ? async (text) => (await this.reference.lookup(this.groupId(), 'suppliers', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.canReadProducts() ? async (text) => (await this.reference.lookup(this.groupId(), 'products', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly dash = DASH;

  // ---- What the printout shows ------------------------------------------------------------------

  protected headerText(period: PrintPeriod): string {
    return this.i18n.t('WAREHOUSE.PRINT.PRINT_HEADER', { from: this.dayText(period.from), to: this.dayText(period.to) });
  }

  protected title(movement: MovementDetail): string {
    return `${this.dateText(movement)} · ${textOrDash(ruleLabel(this.i18n, movement))}`;
  }

  protected dateText(movement: MovementDetail): string {
    return formatDateTime(this.i18n, movement.date);
  }

  protected typeText(movement: MovementDetail): string {
    return this.i18n.t(typeKey(movement.type));
  }

  protected tone(movement: MovementDetail) {
    return typeTone(movement.type);
  }

  protected originText(movement: MovementDetail): string {
    return this.i18n.t(originKey(movement.origin.kind));
  }

  /** Where the movement was written and the document it comes with, when it has one. */
  protected whereText(movement: MovementDetail): string {
    const names = scopeNames(this.setup(), movement.placeId ?? undefined, movement.storageId ?? undefined);
    const document = documentText(this.i18n, movement);
    return [`${textOrDash(names.place)} · ${textOrDash(names.storage)}`, ...(document === DASH ? [] : [document])].join(' · ');
  }

  protected nameOf(line: MovementLine): string {
    return textOrDash(lineName(line, this.i18n.language()));
  }

  protected quantityText(line: MovementLine): string {
    return [formatQuantity(this.i18n, line.quantity), line.product.measureLoad].filter((part) => part !== null && part !== '').join(' ');
  }

  protected discountsText(line: MovementLine): string {
    const discounts = [line.discount1, line.discount2, line.discount3].filter((value) => value !== null && value !== 0);
    return discounts.length === 0 ? DASH : discounts.map((value) => `${formatQuantity(this.i18n, value)}%`).join(' + ');
  }

  protected amount(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected linesLabel(movement: MovementDetail): string {
    return this.i18n.t('WAREHOUSE.PRINT.LINES_OF', { title: this.title(movement) });
  }

  private dayText(day: string): string {
    return formatDay(this.i18n, day);
  }

  // ---- Actions ----------------------------------------------------------------------------------

  protected refresh(): void {
    this.firstRead.reload();
  }

  /** Reads the next page and adds it to the printout; a failure is said and the printout kept. */
  protected async loadMore(): Promise<void> {
    const query = this.request();
    const cursor = this.next();
    if (query === null || cursor === null || this.loadingMore()) {
      return;
    }
    this.loadingMore.set(true);
    this.moreFailure.set(null);
    try {
      const page = await this.api.lines(this.groupId(), { ...query, limit: String(PRINT_PAGE_SIZE), cursor });
      this.more.update((more) => ({ movements: [...more.movements, ...page.data], next: page.page.next }));
    } catch (error) {
      const failure = apiErrorOf(error);
      this.moreFailure.set(this.i18n.t(failure === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(failure)));
    } finally {
      this.loadingMore.set(false);
    }
  }

  /** The file follows the filters of the page, never the page or the cursor. */
  protected readonly exportChoices = computed(() =>
    formatChoices((format) => this.api.file(this.groupId(), 'movements/lines', this.request() as Readonly<Record<string, string>>, format), 'warehouse_movements'),
  );

  protected print(): void {
    this.printer.print();
  }

  protected onFilter(change: PrintFilterChange): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
