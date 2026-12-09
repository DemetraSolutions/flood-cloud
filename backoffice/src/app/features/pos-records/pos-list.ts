import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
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
import { DownloadRun } from '../documents/documents-download';
import { DASH, formatAmount, textOrDash } from '../documents/documents-format';
import { dayOf, periodOf } from '../documents/documents-query';
import { apiErrorOf } from '../profile/sessions';
import { PosFilterChange, PosFilters } from './pos-filters';
import { PosRecordsApi } from './pos-records-api';
import { posFiltersOf, posRequest, validPosFilters } from './pos-records-query';
import { cashDeskText, durationText, filterOptions, groupCurrency, nameOf, operatorText, recordNames } from './pos-records-support';
import { ClosureRow, POS_KINDS, PosKind, PosRow, posRoute, ShiftRow, WorkshiftRow } from './pos-records.types';

/** Page sizes offered by the table. */
export const POS_PAGE_SIZES = [10, 25, 50, 100] as const;
const DEFAULT_LIMIT = 25;

/** Query parameters of the page as kept in the URL (`null` removes one). */
type QueryChange = Record<string, string | null>;

/**
 * The list of the closures, of the cash shifts or of the work shifts of a group
 * (`/groups/:groupId/documents/closures`, `…/shifts`, `…/workshifts`), read only: the points of
 * sale write them. The period (the last 30 days by default, at most one year), the filters of the
 * closed set of the backend in the URL, the cursor pagination, the four states of the view. The
 * closures can be downloaded as a CSV that follows the filters; a closure and a shift open their
 * detail; the work shifts link to the statistics of the operators for who may read them.
 */
@Component({
  selector: 'fc-pos-list',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, PosFilters, RouterLink, StatusBadge, TPipe],
  templateUrl: './pos-list.html',
  styleUrl: './pos-list.css',
})
export class PosList {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(PosRecordsApi);
  private readonly session = inject(SessionService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameter and data (bound by the router). */
  readonly groupId = input.required<string>();
  readonly kind = input.required<string>();
  /** Query parameters (bound by the router). */
  readonly companyId = input<string>();
  readonly placeId = input<string>();
  readonly from = input<string>();
  readonly to = input<string>();
  readonly userId = input<string>();
  readonly closed = input<string>();
  readonly open = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  protected readonly posKind = computed(() => this.kind() as PosKind);
  protected readonly rules = computed(() => POS_KINDS[this.posKind()]);
  protected readonly names = computed(() => posFiltersOf(this.posKind()));
  private readonly today = dayOf(this.clock.nowSeconds());
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (POS_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });

  /** The valid filters of the URL for the list. */
  protected readonly filters = computed(() =>
    validPosFilters(this.names(), {
      companyId: this.companyId(),
      placeId: this.placeId(),
      from: this.from(),
      to: this.to(),
      userId: this.userId(),
      closed: this.closed(),
      open: this.open(),
    }),
  );
  protected readonly period = computed(() => periodOf(this.filters(), this.today));
  protected readonly periodError = computed(() => {
    const problem = this.period().problem;
    return problem === null ? null : this.i18n.t(problem);
  });
  protected readonly request = computed(() => posRequest(this.filters(), this.period()));
  /** Cursors of the pages already visited; another filter or kind starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({
    source: () => JSON.stringify([this.kind(), this.groupId(), this.request()]),
    computation: () => [],
  });

  protected readonly entries = httpResource<ApiPage<PosRow>>(() => {
    const query = this.request();
    if (query === null) {
      return undefined;
    }
    const params: Record<string, string | number> = { ...query, limit: this.pageSize() };
    const cursor = this.cursor();
    if (cursor) {
      params['cursor'] = cursor;
    }
    return { url: `/v1/groups/${encodeURIComponent(this.groupId())}/${this.rules().slug}`, params };
  });
  private readonly currency = groupCurrency(this.groupId);
  private readonly options = filterOptions(this.groupId, this.filters);
  protected readonly companyOptions = this.options.companyOptions;
  protected readonly placeOptions = this.options.placeOptions;
  protected readonly operatorOptions = this.options.operatorOptions;
  private readonly placed = recordNames(this.groupId, () => this.rows());

  protected readonly rows = computed(() => (this.entries.hasValue() ? this.entries.value().data : []));
  protected readonly nextCursor = computed(() => (this.entries.hasValue() ? this.entries.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.entries.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  /** Where the statistics of the operators open for the same period (work shifts, for who reads the statistics). */
  protected readonly statsQuery = computed(() => ({
    period: 'custom',
    from: this.period().from,
    to: this.period().to,
    ...(this.filters()['placeId'] === undefined ? {} : { places: this.filters()['placeId'] }),
  }));
  protected readonly statsLink = computed(() => ['/groups', this.groupId(), 'stats', 'operators']);
  protected readonly showStats = computed(() => this.posKind() === 'workshifts' && this.session.can('stats:read'));
  protected readonly canCsv = computed(() => this.posKind() === 'closures');

  protected readonly columns = computed<TableColumn<PosRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.COLUMN.${key}`);
    const money = (pick: (row: never) => number) => (row: PosRow): string => formatAmount(this.i18n, pick(row as never), this.currency());
    const place = { key: 'place', header: col('PLACE'), cell: (row: PosRow) => nameOf(this.placed(), 'places', row.placeId) };
    const company = { key: 'company', header: col('COMPANY'), hideNarrow: true, cell: (row: PosRow) => nameOf(this.placed(), 'companies', row.companyId) };
    const desk = { key: 'cashDesk', header: col('CASH_DESK'), hideNarrow: true, cell: (row: PosRow) => cashDeskText((row as ClosureRow).cashDesk) };
    const operator = { key: 'operator', header: col('OPERATOR'), hideNarrow: true, cell: (row: PosRow) => operatorText((row as ClosureRow).operator) };
    const end = { key: 'end', header: col('END'), hideNarrow: true, cell: (row: PosRow) => this.dateText((row as ShiftRow).end) };
    const status = { key: 'status', header: col('STATUS') };
    if (this.posKind() === 'closures') {
      return [
        { key: 'main', header: col('DATE') },
        place,
        company,
        desk,
        operator,
        { key: 'receipts', header: col('RECEIPTS'), align: 'end', hideNarrow: true, cell: (row) => String((row as ClosureRow).receiptsNumber) },
        { key: 'receiptsTotal', header: col('RECEIPTS_TOTAL'), align: 'end', cell: money((row: ClosureRow) => row.receiptsTotal) },
        { key: 'refunded', header: col('REFUNDED'), align: 'end', hideNarrow: true, cell: money((row: ClosureRow) => row.refundedReceiptsTotal) },
        { key: 'canceled', header: col('CANCELED'), align: 'end', hideNarrow: true, cell: money((row: ClosureRow) => row.canceledReceiptsTotal) },
        { key: 'amount', header: col('AMOUNT'), align: 'end', cell: money((row: ClosureRow) => row.amount) },
      ];
    }
    if (this.posKind() === 'shifts') {
      return [
        { key: 'main', header: col('START') },
        end,
        status,
        place,
        desk,
        operator,
        { key: 'startCash', header: col('START_CASH'), align: 'end', hideNarrow: true, cell: money((row: ShiftRow) => row.startCashFound) },
        { key: 'entries', header: col('ENTRIES'), align: 'end', hideNarrow: true, cell: money((row: ShiftRow) => row.entries) },
        { key: 'exits', header: col('EXITS'), align: 'end', hideNarrow: true, cell: money((row: ShiftRow) => row.exits) },
        { key: 'endCash', header: col('END_CASH'), align: 'end', cell: money((row: ShiftRow) => row.endCashFound) },
      ];
    }
    return [
      { key: 'main', header: col('START') },
      end,
      status,
      { key: 'name', header: col('SHIFT_NAME'), cell: (row) => textOrDash((row as WorkshiftRow).name) },
      place,
      company,
      { key: 'duration', header: col('DURATION'), align: 'end', cell: (row) => durationText(this.i18n, (row as WorkshiftRow).durationMinutes) },
    ];
  });
  protected readonly rowKey = (row: PosRow): string => row.id;

  /** The day and time a row is about (a closure its date, a shift its start). */
  protected mainText(row: PosRow): string {
    return this.dateText('date' in row ? row.date : row.start);
  }

  protected detailLink(row: PosRow): string[] {
    return posRoute(this.groupId(), this.posKind() as 'closures' | 'shifts', row.id);
  }

  protected openLabel(row: PosRow): string {
    return this.i18n.t(`POS.${this.posKind() === 'closures' ? 'CLOSURES' : 'SHIFTS'}.OPEN_LABEL`, { date: this.mainText(row), place: nameOf(this.placed(), 'places', row.placeId) });
  }

  /** Whether a shift is over: closed for a cash shift, not open for a work shift. */
  protected isOver(row: PosRow): boolean {
    return 'closed' in row ? row.closed : !(row as WorkshiftRow).open;
  }

  protected refresh(): void {
    this.entries.reload();
  }

  /** The CSV follows the filters of the list, never the page or the cursor. */
  protected async downloadCsv(): Promise<void> {
    const query = this.request();
    if (query !== null) {
      await this.downloads.run(() => this.api.closuresCsv(this.groupId(), query), 'closures.csv');
    }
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

  private dateText(value: string | null): string {
    return value === null ? DASH : formatDate(value, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' });
  }

  private navigate(change: QueryChange): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
