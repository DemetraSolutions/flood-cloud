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
import { DASH, formatAmount, formatQuantity, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { cashDeskText, groupCurrency, nameOf, operatorText, recordNames } from './pos-records-support';
import { ClosureDetail, TaxDetail } from './pos-records.types';

/** One of the three tables of tax details. */
interface TaxTable {
  readonly key: 'sales' | 'refunded' | 'canceled';
  readonly titleKey: string;
  readonly rows: readonly TaxDetail[];
}

/**
 * One closure (`/groups/:groupId/documents/closures/:recordId`), read only: the fiscal day of a
 * cash desk with the receipts it counted, what was refunded and canceled, the amount the printer
 * reported and the tax details of sales, refunds and cancellations, with the totals of the sales.
 * The texts come from the point of sale and are only ever interpolated.
 */
@Component({
  selector: 'fc-closure-detail',
  imports: [Button, DataTable, ErrorState, PageHeader, RouterLink, TPipe],
  templateUrl: './closure-detail.html',
  styleUrl: './record-detail.css',
})
export class ClosureDetailPage {
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly recordId = input.required<string>();

  protected readonly read = httpResource<ApiData<ClosureDetail>>(
    () => `/v1/groups/${encodeURIComponent(this.groupId())}/closures/${encodeURIComponent(this.recordId())}`,
  );
  protected readonly currency = groupCurrency(this.groupId);
  protected readonly detail = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  private readonly names = recordNames(this.groupId, () => (this.detail() === null ? [] : [this.detail() as ClosureDetail]));
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'documents', 'closures']);
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly columns = computed<TableColumn<TaxDetail>[]>(() => {
    const col = (key: string): string => this.i18n.t(`POS.TAX.${key}`);
    return [
      { key: 'rate', header: col('RATE'), cell: (row) => (row.rate === null ? DASH : `${formatQuantity(this.i18n, row.rate)}%`) },
      { key: 'nature', header: col('NATURE'), cell: (row) => textOrDash(row.nature) },
      { key: 'taxable', header: col('TAXABLE'), align: 'end', cell: (row) => formatAmount(this.i18n, row.taxable, this.currency()) },
      { key: 'tax', header: col('TAX'), align: 'end', cell: (row) => formatAmount(this.i18n, row.tax, this.currency()) },
    ];
  });
  protected readonly rowKey = (row: TaxDetail): string => `${String(row.rate)}|${row.nature ?? ''}|${String(row.taxable)}|${String(row.tax)}`;

  /** Everything the page shows of the closure, `null` until it is read. */
  protected readonly view = computed(() => {
    const closure = this.detail();
    if (closure === null) {
      return null;
    }
    const money = (value: number): string => formatAmount(this.i18n, value, this.currency());
    const tables: TaxTable[] = [
      { key: 'sales', titleKey: 'POS.CLOSURES.TAX_SALES', rows: closure.taxDetails },
      { key: 'refunded', titleKey: 'POS.CLOSURES.TAX_REFUNDED', rows: closure.refundedTaxDetails },
      { key: 'canceled', titleKey: 'POS.CLOSURES.TAX_CANCELED', rows: closure.canceledTaxDetails },
    ];
    return {
      closure,
      date: closure.date === null ? DASH : formatDate(closure.date, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium', timeStyle: 'short' }),
      place: nameOf(this.names(), 'places', closure.placeId),
      company: nameOf(this.names(), 'companies', closure.companyId),
      desk: cashDeskText(closure.cashDesk),
      serial: textOrDash(closure.cashDesk?.serialNumber),
      driver: textOrDash(closure.cashDesk?.driver),
      operator: operatorText(closure.operator),
      receiptsTotal: money(closure.receiptsTotal),
      refunded: money(closure.refundedReceiptsTotal),
      canceled: this.i18n.t('POS.CLOSURES.CANCELED_OF', { count: closure.canceledReceiptsNumber, total: money(closure.canceledReceiptsTotal) }),
      amount: money(closure.amount),
      taxable: money(closure.totals.taxable),
      tax: money(closure.totals.tax),
      tables,
    };
  });

  protected readonly heading = computed(() => {
    const view = this.view();
    return view === null ? this.i18n.t('POS.CLOSURES.DETAIL_PAGE_TITLE') : this.i18n.t('POS.CLOSURES.DETAIL_TITLE', { date: view.date });
  });

  protected reload(): void {
    this.read.reload();
  }
}
