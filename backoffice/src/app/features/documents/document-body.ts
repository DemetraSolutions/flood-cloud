import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, formatDay, formatQuantity, textOrDash } from './documents-format';
import { trackingText } from './lot-serials';
import { documentsRoute, DocumentDetail, DocumentLine, DocumentLink, kindOfType, sendStatusKey, sendStatusTone, vatSummary, VatRow } from './documents.types';

/** A link to another document: the text and where it goes. */
export interface LinkView {
  readonly label: string;
  readonly route: string[];
}

/**
 * The read-only body of a document: header data, the customer or the supplier, the lines, the VAT
 * summary and the totals, the payments, the transport and the purchase orders of the electronic
 * invoice, the links with other documents and with the sale, the anomalies of the format, the
 * state of sending with the last error of the queue, and, for a passive invoice, how its file was
 * read and matched. Every text comes from the stored copy of the document and is shown as plain
 * text. It has no action: the page above it decides what the user may do.
 */
@Component({
  selector: 'fc-document-body',
  imports: [DataTable, RouterLink, StatusBadge, TPipe],
  templateUrl: './document-body.html',
  styleUrl: './document-body.css',
})
export class DocumentBody {
  private readonly i18n = inject(I18nService);

  readonly detail = input.required<DocumentDetail>();
  readonly groupId = input.required<string>();
  readonly currency = input.required<string>();
  /** Whether the user may open the sale of an invoice (`sales:read`). */
  readonly canOpenSale = input(false);
  /** Names of the products of a passive invoice, by id (when the user may read them). */
  readonly productNames = input<Readonly<Record<string, string>>>({});

  protected readonly dash = DASH;
  protected readonly vat = computed<VatRow[]>(() => vatSummary(this.detail().lines));
  protected readonly isFiscal = computed(() => this.detail().send !== null);
  protected readonly issues = computed(() => this.detail().xml.issues ?? []);
  protected readonly passiveIssues = computed(() => this.detail().passive?.issues ?? []);
  protected readonly hasAdjustment = computed(() => this.detail().totals.adjustmentType !== null);

  protected readonly lineColumns = computed<TableColumn<DocumentLine>[]>(() => {
    const col = (key: string): string => this.i18n.t(`DOCUMENTS.LINE.${key}`);
    const tracked: TableColumn<DocumentLine>[] = this.detail().lines.some((line) => line.lot !== null || line.serials.length > 0)
      ? [{ key: 'tracking', header: this.i18n.t('DOCUMENTS.LOTS.COLUMN'), cell: (line) => textOrDash(trackingText(this.i18n, line)) }]
      : [];
    return [
      { key: 'index', header: col('NUMBER'), narrow: true, cell: (line) => String(line.index + 1) },
      { key: 'name', header: col('DESCRIPTION'), cell: (line) => textOrDash(line.name ?? line.code) },
      ...tracked,
      { key: 'quantity', header: col('QUANTITY'), align: 'end', cell: (line) => formatQuantity(this.i18n, line.quantity) },
      { key: 'netPrice', header: col('NET_PRICE'), align: 'end', hideNarrow: true, cell: (line) => this.money(line.netPrice) },
      { key: 'discount', header: col('DISCOUNT'), align: 'end', hideNarrow: true, cell: (line) => (line.discount === 0 ? DASH : `${formatQuantity(this.i18n, line.discount)}%`) },
      { key: 'tax', header: col('TAX'), align: 'end', cell: (line) => this.taxText(line.taxRate, line.taxNature) },
      { key: 'netTotal', header: col('NET_TOTAL'), align: 'end', cell: (line) => this.money(line.netTotal) },
      { key: 'grossTotal', header: col('GROSS_TOTAL'), align: 'end', hideNarrow: true, cell: (line) => this.money(line.grossTotal) },
    ];
  });
  protected readonly lineKey = (line: DocumentLine): string => String(line.index);

  protected readonly vatColumns = computed<TableColumn<VatRow>[]>(() => {
    const col = (key: string): string => this.i18n.t(`DOCUMENTS.LINE.${key}`);
    return [
      { key: 'tax', header: col('TAX'), cell: (row) => this.taxText(row.taxRate, row.taxNature) },
      { key: 'taxable', header: col('TAXABLE'), align: 'end', cell: (row) => this.money(row.taxable) },
      { key: 'amount', header: col('TAX_AMOUNT'), align: 'end', cell: (row) => this.money(row.tax) },
    ];
  });
  protected readonly vatKey = (row: VatRow): string => `${String(row.taxRate)}|${row.taxNature ?? ''}`;

  /** The documents this one links to: the one it comes from, the credit notes, the invoice it became. */
  protected readonly links = computed<LinkView[]>(() => {
    const { links } = this.detail();
    const own: DocumentLink[] = [...(links.fromDocument === null ? [] : [links.fromDocument]), ...links.creditNotes];
    const views = own.flatMap((link) => this.linkView(link));
    const kind = kindOfType('invoice');
    if (links.invoiceId !== null && kind !== null) {
      views.push({ label: this.i18n.t('DOCUMENTS.LINKS.INVOICE'), route: documentsRoute(this.groupId(), kind, links.invoiceId) });
    }
    return views;
  });
  /** What an invoice gathered or converted: the estimate or pro forma it came from and its delivery notes. */
  protected readonly gathered = computed<LinkView[]>(() => {
    const { gathered } = this.detail().links;
    const views: LinkView[] = [];
    const delivery = kindOfType('delivery');
    // The type of the document an invoice was converted from is not in the detail: the page of the document finds its right address.
    const estimate = kindOfType('estimate');
    if (gathered.fromDocumentId !== null && estimate !== null) {
      views.push({ label: this.i18n.t('DOCUMENTS.LINKS.FROM_DOCUMENT'), route: documentsRoute(this.groupId(), estimate, gathered.fromDocumentId) });
    }
    if (delivery !== null) {
      gathered.deliveryIds.forEach((id, index) => views.push({ label: this.i18n.t('DOCUMENTS.LINKS.DELIVERY', { position: index + 1 }), route: documentsRoute(this.groupId(), delivery, id) }));
    }
    return views;
  });
  protected readonly saleCount = computed(() => this.detail().links.gathered.saleIds.length);
  protected readonly saleRoute = computed(() => (this.detail().links.saleId === null ? null : ['/groups', this.groupId(), 'sales', this.detail().links.saleId as string]));

  protected readonly typeLabel = computed(() => {
    const kind = kindOfType(this.detail().type);
    return kind === null ? this.detail().type : this.i18n.t(`DOCUMENTS.KIND.${kind.key}.TITLE`);
  });
  protected readonly sendText = computed(() => this.i18n.t(sendStatusKey(this.detail().send?.status ?? null)));
  protected readonly sendTone = computed(() => sendStatusTone(this.detail().send?.status ?? null));
  protected readonly matchRows = computed(() =>
    (this.detail().passive?.matches ?? []).map((match) => ({
      line: match.line + 1,
      product: match.productId === null ? this.i18n.t('DOCUMENTS.PASSIVE.FREE_LINE') : (this.productNames()[match.productId] ?? this.i18n.t('DOCUMENTS.PASSIVE.MATCHED_PRODUCT')),
      by: match.by,
    })),
  );

  protected money(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected day(value: string | null): string {
    return formatDay(this.i18n, value);
  }

  /** Whether a part of an address is there (for `filter`). */
  protected isPresent(value: string | null): value is string {
    return value !== null && value !== '';
  }

  protected text(value: string | number | null | undefined): string {
    return value === null || value === undefined || value === '' ? DASH : String(value);
  }

  /** The VAT rate with its nature when the line is exempt (`N2.2`). */
  protected taxText(rate: number, nature: string | null): string {
    return nature === null ? `${formatQuantity(this.i18n, rate)}%` : `${formatQuantity(this.i18n, rate)}% ${nature}`;
  }

  private linkView(link: DocumentLink): LinkView[] {
    const kind = kindOfType(link.type);
    if (kind === null) {
      return [];
    }
    const label = this.i18n.t('DOCUMENTS.LINKS.DOCUMENT', { type: this.i18n.t(`DOCUMENTS.KIND.${kind.key}.TITLE`), number: link.displayNumber ?? link.number?.toString() ?? DASH, date: this.day(link.date) });
    return [{ label, route: documentsRoute(this.groupId(), kind, link.id) }];
  }
}
