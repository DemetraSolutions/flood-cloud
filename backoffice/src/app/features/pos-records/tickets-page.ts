import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData, ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, formatQuantity } from '../documents/documents-format';
import { dayOf, periodOf } from '../documents/documents-query';
import { apiErrorOf } from '../profile/sessions';
import { saleRoute } from '../sales/sale.types';
import { PosFilterChange, PosFilters } from './pos-filters';
import { posRequest, TICKET_FILTERS, validPosFilters } from './pos-records-query';
import { filterOptions, groupCurrency, nameOf, operatorText, recordNames } from './pos-records-support';
import { TicketSaleRow, TicketsSummary } from './pos-records.types';

/** Page sizes offered by the table. */
export const TICKETS_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;

/** A line of the summary table: a denomination of a supplier, or the total of the supplier. */
interface SummaryLine {
  readonly key: string;
  readonly supplier: string;
  readonly denomination: string;
  readonly quantity: string;
  readonly faceValue: string;
  readonly sales: string;
  readonly subtotal: boolean;
}

/**
 * The meal vouchers of a group (`/groups/:groupId/documents/tickets`), read only: the summary of
 * the period by supplier and denomination (how many vouchers, what they are worth, in how many
 * sales), the total and the sales that were paid with vouchers but do not list them, and under it
 * the sales paid with vouchers, each opening the sale. The period (the last 30 days by default, at
 * most one year), the company, the store and the supplier are in the URL. Refunded sales are
 * counted all the same; canceled ones are not.
 */
@Component({
  selector: 'fc-tickets-page',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, PosFilters, RouterLink, StatusBadge, TPipe],
  templateUrl: './tickets-page.html',
  styleUrl: './tickets-page.css',
})
export class TicketsPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);

  /** Route parameter (bound by the router). */
  readonly groupId = input.required<string>();
  /** Query parameters (bound by the router). */
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly supplierId = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly names = TICKET_FILTERS;
  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (TICKETS_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly filters = computed(() =>
    validPosFilters(TICKET_FILTERS, { companyId: this.companyId(), placeId: this.placeId(), from: this.from(), to: this.to(), supplierId: this.supplierId() }),
  );
  protected readonly period = computed(() => periodOf(this.filters(), this.today));
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });
  protected readonly request = computed(() => posRequest(this.filters(), this.period()));
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: () => JSON.stringify([this.groupId(), this.request()]),
    computation: () => [],
  });

  protected readonly summaryRead = httpResource<ApiData<TicketsSummary>>(() => {
    const query = this.request();
    return query === null ? undefined : { url: `/v1/groups/${encodeURIComponent(this.groupId())}/tickets/summary`, params: { ...query } };
  });
  protected readonly entries = httpResource<ApiPage<TicketSaleRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: `/v1/groups/${encodeURIComponent(this.groupId())}/tickets`, params };
  });
  private readonly currency = groupCurrency(this.groupId);
  private readonly options = filterOptions(this.groupId, this.filters);
  protected readonly companyOptions = this.options.companyOptions;
  protected readonly placeOptions = this.options.placeOptions;
  protected readonly operatorOptions = this.options.operatorOptions;
  private readonly placed = recordNames(this.groupId, () => this.rows());

  protected readonly summary = computed(() => (this.summaryRead.hasValue() ? this.summaryRead.value().data : null));
  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly summaryError = computed(() => apiErrorOf(this.summaryRead.error()));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly summaryMessage = computed(() => this.messageOf(this.summaryError()));
  protected readonly errorMessage = computed(() => this.messageOf(this.loadError()));
  protected readonly canOpenSale = computed(() => this.session.can('sales:read'));

  protected readonly summaryColumns = computed<TableColumn<SummaryLine>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.TICKETS.${key}`);
    return [
      { key: 'supplier', header: col('SUPPLIER'), cell: (row) => row.supplier },
      { key: 'denomination', header: col('DENOMINATION'), align: 'end', cell: (row) => row.denomination },
      { key: 'quantity', header: col('QUANTITY'), align: 'end', cell: (row) => row.quantity },
      { key: 'faceValue', header: col('FACE_VALUE'), align: 'end', cell: (row) => row.faceValue },
      { key: 'sales', header: col('SALES_COUNT'), align: 'end', hideNarrow: true, cell: (row) => row.sales },
    ];
  });
  protected readonly summaryKey = (row: SummaryLine): string => row.key;
  /** The summary as table lines: each supplier with its denominations and its own total. */
  protected readonly lines = computed<SummaryLine[]>(() => {
    const summary = this.summary();
    const money = (value: number): string => formatAmount(this.i18n, value, this.currency());
    return (summary?.suppliers ?? []).flatMap((supplier, index) => {
      const name = supplier.name ?? DASH;
      return [
        ...supplier.cuts.map((cut) => ({
          key: `${String(index)}|${String(cut.denomination)}`,
          supplier: name,
          denomination: money(cut.denomination),
          quantity: formatQuantity(this.i18n, cut.quantity),
          faceValue: money(cut.faceValue),
          sales: formatQuantity(this.i18n, cut.salesCount),
          subtotal: false,
        })),
        {
          key: `${String(index)}|total`,
          supplier: name,
          denomination: this.i18n.t('POS.TICKETS.SUPPLIER_TOTAL'),
          quantity: formatQuantity(this.i18n, supplier.quantity),
          faceValue: money(supplier.faceValue),
          sales: DASH,
          subtotal: true,
        },
      ];
    });
  });
  protected readonly totals = computed(() => {
    const summary = this.summary();
    if (summary === null) {
      return null;
    }
    const money = (value: number): string => formatAmount(this.i18n, value, this.currency());
    return {
      sales: formatQuantity(this.i18n, summary.total.salesCount),
      paid: money(summary.total.paid),
      quantity: formatQuantity(this.i18n, summary.total.quantity),
      faceValue: money(summary.total.faceValue),
      undetailedSales: summary.undetailed.salesCount,
      undetailedPaid: money(summary.undetailed.paid),
    };
  });

  protected readonly columns = computed<TableColumn<TicketSaleRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.TICKETS.${key}`);
    const money = (value: number): string => formatAmount(this.i18n, value, this.currency());
    return [
      { key: 'date', header: col('DATE') },
      { key: 'place', header: col('PLACE'), hideNarrow: true, cell: (row) => nameOf(this.placed(), 'places', row.placeId) },
      { key: 'operator', header: col('OPERATOR'), hideNarrow: true, cell: (row) => operatorText(row.operator) },
      { key: 'total', header: col('TOTAL_COLUMN'), align: 'end', cell: (row) => money(row.total) },
      { key: 'paid', header: col('PAID'), align: 'end', cell: (row) => money(row.paid) },
      { key: 'quantity', header: col('QUANTITY'), align: 'end', hideNarrow: true, cell: (row) => formatQuantity(this.i18n, row.quantity) },
      { key: 'faceValue', header: col('FACE_VALUE'), align: 'end', hideNarrow: true, cell: (row) => money(row.faceValue) },
      { key: 'badges', header: col('NOTES') },
    ];
  });
  protected readonly rowKey = (row: TicketSaleRow): string => row.id;

  protected dateText(row: TicketSaleRow): string {
    return row.date === null ? DASH : formatDate(row.date, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected saleLink(row: TicketSaleRow): string[] {
    return saleRoute(this.groupId(), row.id);
  }

  protected openLabel(row: TicketSaleRow): string {
    return this.i18n.t('POS.TICKETS.OPEN_LABEL', { date: this.dateText(row), place: nameOf(this.placed(), 'places', row.placeId) });
  }

  protected refresh(): void {
    this.summaryRead.reload();
    this.entries.reload();
  }

  protected onFilter(change: PosFilterChange): void {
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

  private messageOf(error: ReturnType<typeof apiErrorOf>): string {
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  }

  private navigate(change: Record<string, string | null>): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
