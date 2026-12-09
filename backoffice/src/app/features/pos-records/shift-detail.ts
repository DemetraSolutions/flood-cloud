import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { cashDeskText, groupCurrency, nameOf, operatorText, recordNames } from './pos-records-support';
import { CashCount, ShiftDetail, ShiftMovement } from './pos-records.types';

/**
 * One cash shift (`/groups/:groupId/documents/shifts/:recordId`), read only: when it started and
 * ended, the cash found at the start, during and at the end, what went in and out of the drawer
 * (entries, exits and other movements, listed one by one) and the cash counted at the end by
 * denomination. The descriptions of the movements come from the point of sale and are only ever
 * interpolated.
 */
@Component({
  selector: 'fc-shift-detail',
  imports: [Button, DataTable, ErrorState, PageHeader, RouterLink, StatusBadge, TPipe],
  templateUrl: './shift-detail.html',
  styleUrl: './record-detail.css',
})
export class ShiftDetailPage {
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly recordId = input.required<string>();

  protected readonly read = httpResource<ApiData<ShiftDetail>>(
    () => `/v1/groups/${encodeURIComponent(this.groupId())}/shifts/${encodeURIComponent(this.recordId())}`,
  );
  protected readonly currency = groupCurrency(this.groupId);
  protected readonly detail = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  private readonly names = recordNames(this.groupId, () => (this.detail() === null ? [] : [this.detail() as ShiftDetail]));
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'documents', 'shifts']);
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly movementColumns = computed<TableColumn<ShiftMovement>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.MOVEMENT.${key}`);
    return [
      { key: 'date', header: col('DATE'), cell: (row) => this.dateText(row.date) },
      { key: 'type', header: col('TYPE'), cell: (row) => (row.type === null ? DASH : col(`TYPE_${row.type.toUpperCase()}`)) },
      { key: 'description', header: col('DESCRIPTION'), cell: (row) => textOrDash(row.description) },
      { key: 'value', header: col('VALUE'), align: 'end', cell: (row) => formatAmount(this.i18n, row.value, this.currency()) },
      { key: 'printed', header: col('PRINTED'), hideNarrow: true, cell: (row) => this.i18n.t(row.printed ? 'COMMON.YES' : 'COMMON.NO') },
    ];
  });
  protected readonly movementKey = (row: ShiftMovement): string => `${row.date ?? ''}|${row.type ?? ''}|${String(row.value)}|${row.description ?? ''}`;
  protected readonly countColumns = computed<TableColumn<CashCount>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.COUNT.${key}`);
    return [
      { key: 'denomination', header: col('DENOMINATION'), align: 'end', cell: (row) => formatAmount(this.i18n, row.denomination, this.currency()) },
      { key: 'count', header: col('COUNT'), align: 'end', cell: (row) => String(row.count) },
      { key: 'amount', header: col('AMOUNT'), align: 'end', cell: (row) => formatAmount(this.i18n, row.amount, this.currency()) },
    ];
  });
  protected readonly countKey = (row: CashCount): string => String(row.denomination);

  /** Everything the page shows of the shift, `null` until it is read. */
  protected readonly view = computed(() => {
    const shift = this.detail();
    if (shift === null) {
      return null;
    }
    const money = (value: number): string => formatAmount(this.i18n, value, this.currency());
    return {
      shift,
      start: this.dateText(shift.start),
      end: this.dateText(shift.end),
      place: nameOf(this.names(), 'places', shift.placeId),
      company: nameOf(this.names(), 'companies', shift.companyId),
      desk: cashDeskText(shift.cashDesk),
      operator: operatorText(shift.operator),
      startCash: money(shift.startCashFound),
      cash: money(shift.cashFound),
      endCash: money(shift.endCashFound),
      entries: money(shift.entries),
      exits: money(shift.exits),
      others: money(shift.others),
      counted: money(shift.cashCounted),
      hiddenMovements: Math.max(0, shift.movementsCount - shift.movements.length),
    };
  });
  protected readonly heading = computed(() => {
    const view = this.view();
    return view === null ? this.i18n.t('POS.SHIFTS.DETAIL_PAGE_TITLE') : this.i18n.t('POS.SHIFTS.DETAIL_TITLE', { date: view.start });
  });

  protected reload(): void {
    this.read.reload();
  }

  private dateText(value: string | null): string {
    return value === null ? DASH : formatDate(value, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' });
  }
}
