import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ServerClock } from '../../core/session/server-clock';
import { Button } from '../../shared/ui/button/button';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select } from '../../shared/ui/select/select';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { TextField } from '../../shared/ui/text-field/text-field';
import { DownloadRun } from '../documents/documents-download';
import { apiErrorOf } from '../profile/sessions';
import { filterOptions, groupCurrency } from '../pos-records/pos-records-support';
import { AnomaliesPanel } from './anomalies-panel';
import { PlaceReportTable } from './place-report';
import { ReceiptsInvoicesApi } from './receipts-invoices-api';
import { monthOf, receiptsRequest, validReceiptsFilters } from './receipts-invoices-query';
import { money } from './receipts-invoices-support';
import { Block, ReceiptsInvoicesReport } from './receipts-invoices.types';

/**
 * The monthly report of the receipts of the printers and of the invoices of a group
 * (`/groups/:groupId/documents/receipts-invoices`), read only. The month (the current one by
 * default), the company and the store are in the URL. Nothing is added up here: the server
 * calculates every figure (net receipts, invoices by type, combined total, anomalies); the page
 * shows the totals, a table per store with a row per day, the numbers each sectional used and
 * the anomalies, and downloads the same report as a workbook (a worksheet per store).
 */
@Component({
  selector: 'fc-receipts-invoices-page',
  imports: [AnomaliesPanel, Button, EmptyState, ErrorState, PageHeader, PlaceReportTable, Select, Skeleton, TextField, TPipe],
  templateUrl: './receipts-invoices-page.html',
  styleUrl: './receipts-invoices-page.css',
})
export class ReceiptsInvoicesPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReceiptsInvoicesApi);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameter (bound by the router). */
  readonly groupId = input.required<string>();
  /** Query parameters (bound by the router). */
  readonly month = input<string>();
  readonly companyId = input<string>();
  readonly placeId = input<string>();

  private readonly currentMonth = monthOf(this.clock.nowSeconds());
  /** The valid filters of the URL. */
  protected readonly filters = computed(() => validReceiptsFilters({ month: this.month(), companyId: this.companyId(), placeId: this.placeId() }));
  /** The month shown (the current one when the URL has none). */
  protected readonly shownMonth = computed(() => this.filters()['month'] ?? this.currentMonth);
  protected readonly request = computed(() => receiptsRequest(this.filters(), this.currentMonth));

  protected readonly report = httpResource<ApiData<ReceiptsInvoicesReport>>(() => ({
    url: `/v1/groups/${encodeURIComponent(this.groupId())}/receipts-invoices`,
    params: { ...this.request() },
  }));
  protected readonly currency = groupCurrency(this.groupId);
  private readonly options = filterOptions(this.groupId, this.filters);
  protected readonly companyOptions = this.options.companyOptions;
  protected readonly placeOptions = this.options.placeOptions;

  protected readonly data = computed(() => (this.report.hasValue() ? this.report.value().data : null));
  protected readonly loadError = computed(() => apiErrorOf(this.report.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (error === null) {
      return this.i18n.t('ERRORS.GENERIC.MESSAGE');
    }
    return this.i18n.t(error.status === 413 ? 'RECEIPTS_INVOICES.TOO_LARGE' : apiErrorMessageKey(error));
  });
  /**
   * The totals of the whole report, ready to show.
   *
   * @param totals The totals the server calculated.
   */
  protected summaryOf(totals: Block): { net: string; invoices: string; creditNotes: string; invoicedReceipts: string; combined: string } {
    const show = (cents: number): string => money(this.i18n, cents, this.currency());
    return {
      net: show(totals.rt.netCents),
      invoices: show(totals.invoices.totalCents),
      creditNotes: show(totals.invoices.creditNotes.totalCents),
      invoicedReceipts: show(totals.rt.invoicedReceiptsCents),
      combined: show(totals.combinedCents),
    };
  }

  protected refresh(): void {
    this.report.reload();
  }

  /** The workbook follows the filters of the page. */
  protected async downloadXlsx(): Promise<void> {
    await this.downloads.run(() => this.api.workbook(this.groupId(), this.request()), 'receipts-invoices.xlsx');
  }

  /** A choice or the month: applied at once, an empty value removes the filter. */
  protected choose(name: string, value: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { [name]: value === '' ? null : value }, queryParamsHandling: 'merge' });
  }
}
