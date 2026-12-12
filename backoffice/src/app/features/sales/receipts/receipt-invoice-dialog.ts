import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../../core/api/api-error';
import { formatDate } from '../../../core/i18n/format';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { failureMessage } from '../../../shared/forms/form-errors';
import { BulkReasons } from '../../../shared/ui/bulk-summary/bulk-reasons';
import { Button } from '../../../shared/ui/button/button';
import { Dialog } from '../../../shared/ui/dialog/dialog';
import { FormError } from '../../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { StatusBadge } from '../../../shared/ui/status-badge/status-badge';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { IdempotencyKey } from '../../../shared/util/idempotency';
import { DeferredInvoicesApi } from '../../deferred-invoices/deferred-invoices-api';
import { failureText } from '../../deferred-invoices/deferred-invoices-support';
import { FromSalesBody, FromSalesGroup, FromSalesResult } from '../../deferred-invoices/deferred-invoices.types';
import { DASH } from '../../documents/documents-format';
import { DocumentKind, documentsRoute, kindOfType } from '../../documents/documents.types';
import { receiptLabel, SaleRow } from '../sale.types';

/** A group of the answer as the dialog shows it. */
interface InvoiceRow {
  readonly group: FromSalesGroup;
  readonly sales: string;
  readonly number: string | null;
  readonly invoiceLink: string[] | null;
  readonly failure: string | null;
}

/**
 * The creation of the summary invoices (`TD24`) of the receipts and charges selected in their list. A first step
 * says what will be made (the server groups the sales by company, customer and kind, one invoice for each group, with
 * the payments of the sales) and takes the optional day and sectional of all the invoices and, when the sales belong to
 * several points of sale, the point of sale to put on them; then, after the request, a summary: the invoices made (with the
 * link to each), the ones that failed with the reason and the sales that were left out with theirs. The
 * `Idempotency-Key` stays the same on a retry of the same body, so a retry after an uncertain answer never invoices
 * twice. The page reads its list again on `finished`.
 */
@Component({
  selector: 'fc-receipt-invoice-dialog',
  imports: [BulkReasons, Button, Dialog, FormError, RouterLink, Select, StatusBadge, TextField, TPipe],
  templateUrl: './receipt-invoice-dialog.html',
  styleUrl: './receipt-invoice-dialog.css',
})
export class ReceiptInvoiceDialog {
  private readonly api = inject(DeferredInvoicesApi);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  /** The sales selected: only the ones the list says can be invoiced. */
  readonly sales = input.required<readonly SaleRow[]>();
  /** The names of the points of sale by id. */
  readonly placeNames = input.required<Readonly<Record<string, string>>>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** An invoice was made: the page reads the list again. */
  readonly finished = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly date = signal('');
  protected readonly prefixSuffix = signal('');
  protected readonly placeId = signal('');
  protected readonly result = signal<FromSalesResult | null>(null);
  /** The sales of the request that was answered (the page may select others meanwhile). */
  private readonly sent = signal<readonly SaleRow[]>([]);

  /** The points of sale of the sales; with more than one the user must choose the one of the invoices. */
  protected readonly placeOptions = computed<SelectOption[]>(() =>
    [...new Set(this.sales().flatMap((sale) => (sale.placeId === null ? [] : [sale.placeId])))].map((id) => ({
      value: id,
      label: this.placeNames()[id] ?? id,
    })),
  );
  protected readonly severalPlaces = computed(() => this.placeOptions().length > 1);
  protected readonly blocked = computed(() => this.severalPlaces() && this.placeId() === '');
  /** The labels of the sales of the answer, by id (for the reasons and the invoices). */
  protected readonly names = computed<ReadonlyMap<string, string>>(
    () => new Map(this.sent().map((sale) => [sale.id, this.saleLabel(sale)])),
  );
  protected readonly invoices = computed<InvoiceRow[]>(() => {
    const invoiceKind = kindOfType('invoice') as DocumentKind;
    return (this.result()?.groups ?? []).map((group) => ({
      group,
      sales: group.saleIds.map((id) => this.names().get(id) ?? id).join(', '),
      number: group.invoice === null ? null : (group.invoice.displayNumber ?? group.invoice.number?.toString() ?? this.i18n.t('DOCUMENTS.NO_NUMBER')),
      invoiceLink: group.invoice === null ? null : documentsRoute(this.groupId(), invoiceKind, group.invoice.id),
      failure: group.error === null ? null : this.failureText(group),
    }));
  });
  protected readonly invoiceLine = (row: InvoiceRow): string => {
    const date = row.group.invoice?.date == null ? DASH : formatDate(row.group.invoice.date, this.i18n.locale(), { dateStyle: 'medium' });
    return `· ${row.group.invoice?.documentType ?? 'TD24'} · ${date}`;
  };

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => this.begin());
      }
    });
  }

  protected async confirm(): Promise<void> {
    if (this.busy() || this.blocked() || this.result() !== null) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    const sales = this.sales();
    const body: FromSalesBody = {
      ids: sales.map((sale) => sale.id),
      ...(this.severalPlaces() ? { placeId: this.placeId() } : {}),
      ...(this.prefixSuffix().trim() === '' ? {} : { prefixSuffix: this.prefixSuffix().trim() }),
      ...(this.date() === '' ? {} : { date: this.date() }),
    };
    try {
      const result = await this.api.fromSales(this.groupId(), body, this.key.forBody(body));
      this.key.reset();
      this.sent.set(sales);
      this.result.set(result);
      if (result.summary.invoices > 0) {
        this.finished.emit();
      }
    } catch (error) {
      this.failure.set(this.requestFailure(error));
    } finally {
      this.busy.set(false);
    }
  }

  private saleLabel(sale: SaleRow): string {
    return receiptLabel(sale.number) || this.i18n.t('SALES.NO_NUMBER');
  }

  /** The text of a request that was refused as a whole, or whose answer was not received. */
  private requestFailure(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.status === 0 || error.status >= 500) {
        return this.i18n.t('DEFERRED_INVOICES.DIALOG.UNCERTAIN');
      }
      if (error.details.some((detail) => detail.field === 'ids' && detail.issue === 'maximum')) {
        return this.i18n.t('SALES.RECEIPTS.INVOICE.TOO_MANY');
      }
    }
    return failureMessage(this.i18n, error);
  }

  private failureText(group: FromSalesGroup): string {
    const text = failureText(group.error as NonNullable<FromSalesGroup['error']>);
    return this.i18n.t(text.key, text.params);
  }

  private begin(): void {
    this.busy.set(false);
    this.failure.set(null);
    this.result.set(null);
    this.sent.set([]);
    this.date.set('');
    this.prefixSuffix.set('');
    this.placeId.set('');
  }
}
