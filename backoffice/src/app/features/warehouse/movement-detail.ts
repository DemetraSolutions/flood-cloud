import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, formatDay, formatQuantity, textOrDash } from '../documents/documents-format';
import { DOCUMENT_KINDS, documentsRoute, kindOfType } from '../documents/documents.types';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { MovementCancelDialog } from './movement-cancel-dialog';
import { WarehouseApi } from './warehouse-api';
import { documentText, formatDateTime } from './warehouse-format';
import { canCancel, lineName, MovementDetail, MovementLine, MovementRow, operationKindOf, originKey, ruleLabel, typeKey, typeTone, warehouseRoute } from './warehouse.types';
import { groupLookup } from '../../core/reference/group-lookup';

/** A link to another page: the text and where it goes. */
export interface LinkView {
  readonly label: string;
  readonly route: string[];
}

/**
 * The page of one movement (`/groups/:groupId/warehouse/movements/:movementId`): the header, the lines with prices,
 * discounts and values, where it came from (with the link to the sale or the document), the other movements of its
 * operation (a transfer, a production, a correction), the reversal that canceled it (or the movement a reversal
 * cancels) and who wrote it. For who may write, a manual movement not yet canceled can be canceled, after a
 * confirmation, with the version of the movement in `If-Match`.
 */
@Component({
  selector: 'fc-movement-detail',
  imports: [Button, CellTemplate, DataTable, ErrorState, MovementCancelDialog, PageHeader, RouterLink, StatusBadge, TPipe],
  templateUrl: './movement-detail.html',
  styleUrl: './movement-detail.css',
})
export class MovementDetailPage {
  private readonly api = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);
  protected readonly dash = DASH;

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly movementId = input.required<string>();

  protected readonly listRoute = computed(() => warehouseRoute(this.groupId(), 'movements'));
  protected readonly read = httpResource<ApiData<MovementDetail>>(() => `${this.api.movementsUrl(this.groupId())}/${encodeURIComponent(this.movementId())}`);
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());

  protected readonly detail = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  protected readonly etag = computed(() => (this.read.hasValue() ? (this.read.headers()?.get('ETag') ?? null) : null));
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly canCancel = computed(() => {
    const detail = this.detail();
    return detail !== null && canCancel(detail, this.session.can('warehouse:write'));
  });

  // ---- Names ------------------------------------------------------------------------------------

  private readonly supplierNames = selectionNames(
    () => (this.session.can('products:read') ? this.idsOf(this.detail()?.supplierId) : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'suppliers', ids),
  );
  private readonly customerNames = selectionNames(
    () => (this.session.can('products:read') ? this.idsOf(this.detail()?.customerId) : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'customers', ids),
  );
  /** The points of sale, the companies and the storages of the user: names that need only `warehouse:read`. */
  private readonly setupRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => this.api.setup(params),
  });
  private readonly setupPlace = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places.find((place) => place.id === this.detail()?.placeId) : undefined));

  protected readonly placeName = computed(() => this.setupPlace()?.name ?? null);
  /** The setup gives an empty name when the user's perimeter does not reach the company (a point of sale user): then there is none to show. */
  protected readonly companyName = computed(() => this.setupPlace()?.companyName || null);
  protected readonly supplierName = computed(() => this.nameOf(this.supplierNames(), this.detail()?.supplierId));
  protected readonly customerName = computed(() => this.nameOf(this.customerNames(), this.detail()?.customerId));
  protected readonly storageName = computed(() => this.setupPlace()?.storages.find((storage) => storage.id === this.detail()?.storageId)?.name ?? null);

  // ---- What the page shows ----------------------------------------------------------------------

  protected readonly heading = computed(() => {
    const detail = this.detail();
    return detail === null ? this.i18n.t('WAREHOUSE.DETAIL.TITLE') : this.i18n.t('WAREHOUSE.DETAIL.HEADING', { type: this.i18n.t(typeKey(detail.type)), date: formatDateTime(this.i18n, detail.date) });
  });
  protected readonly typeText = computed(() => this.i18n.t(typeKey(this.detail()?.type ?? null)));
  protected readonly typeTone = computed(() => typeTone(this.detail()?.type ?? null));
  protected readonly originText = computed(() => {
    const detail = this.detail();
    return detail === null ? '' : this.i18n.t(originKey(detail.origin.kind));
  });
  /** Where the sale or the document the movement comes from is: `null` when the user cannot open it. */
  protected readonly originLink = computed<LinkView | null>(() => {
    const origin = this.detail()?.origin;
    if (origin?.kind === 'sale' && origin.saleId !== null && this.session.can('sales:read')) {
      return { label: this.i18n.t('WAREHOUSE.DETAIL.OPEN_SALE'), route: ['/groups', this.groupId(), 'sales', origin.saleId] };
    }
    if (origin?.kind === 'document' && origin.documentId !== null && this.session.can('documents:read')) {
      // The `documentType` of a movement written for a document is the type of the document; one the backoffice does not know
      // goes under the first type, whose page sends the user to the document's own.
      const kind = kindOfType(this.detail()?.documentType ?? '') ?? DOCUMENT_KINDS[0];
      return { label: this.i18n.t('WAREHOUSE.DETAIL.OPEN_DOCUMENT'), route: documentsRoute(this.groupId(), kind, origin.documentId) };
    }
    return null;
  });
  protected readonly documentText = computed(() => {
    const detail = this.detail();
    return detail === null ? DASH : documentText(this.i18n, detail);
  });
  protected readonly dateText = computed(() => formatDateTime(this.i18n, this.detail()?.date ?? null));
  protected readonly insertText = computed(() => formatDateTime(this.i18n, this.detail()?.insertDate ?? null));
  protected readonly authorText = computed(() => {
    const author = this.detail()?.author;
    if (author?.storeKeyId != null) {
      return this.i18n.t('WAREHOUSE.DETAIL.AUTHOR_STORE');
    }
    return author?.userId == null ? DASH : (author.name ?? this.i18n.t('WAREHOUSE.DETAIL.AUTHOR_USER'));
  });
  protected readonly cancellation = computed(() => this.detail()?.cancellation ?? null);
  protected readonly cancelAtText = computed(() => formatDateTime(this.i18n, this.cancellation()?.at ?? null));
  protected readonly reversalRoute = computed<string[] | null>(() => {
    const id = this.cancellation()?.reversalId;
    return id == null ? null : warehouseRoute(this.groupId(), 'movements', id);
  });
  protected readonly cancelsRoute = computed<string[] | null>(() => {
    const id = this.detail()?.reversalOf;
    return id == null ? null : warehouseRoute(this.groupId(), 'movements', id);
  });
  protected readonly siblings = computed<readonly MovementRow[]>(() => this.detail()?.siblings ?? []);
  /** The sentence that says the movement is part of an operation: one text per kind, so each reads right. */
  protected readonly operationText = computed(() => {
    const kind = operationKindOf(this.detail()?.operation);
    return this.i18n.t(`WAREHOUSE.DETAIL.OPERATION_TEXT.${kind === null ? 'OTHER' : kind.toUpperCase()}`);
  });
  protected ruleName(movement: MovementDetail): string {
    return textOrDash(ruleLabel(this.i18n, movement));
  }

  protected readonly totals = computed(() => {
    const detail = this.detail();
    const lines = detail?.lines ?? [];
    return {
      quantity: lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0),
      amount: detail?.totalAmount ?? 0,
      // `null` while no line has a tax rate (the total with the tax would be the same).
      withTax: lines.some((line) => line.tax !== null) ? Math.round(lines.reduce((sum, line) => sum + (line.amount ?? 0) * (1 + (line.tax ?? 0) / 100), 0) * 100) / 100 : null,
    };
  });
  protected readonly totalQuantityText = computed(() => formatQuantity(this.i18n, this.totals().quantity));
  protected readonly totalValueText = computed(() => this.money(this.totals().amount));
  protected readonly totalValueWithTaxText = computed(() => {
    const value = this.totals().withTax;
    return value === null ? null : this.money(value);
  });

  /** Whether any line moved a lot or serial numbers: only then the table has the column for them. */
  protected readonly hasTracking = computed(() => (this.detail()?.lines ?? []).some((line) => line.lot !== undefined || line.serials !== undefined));

  /** The lot and the serial numbers a line moved, as text for the table. */
  protected trackingText(line: MovementLine): string {
    const lot = line.lot === undefined || line.lot.code === null ? null : line.lot.expiry === null ? line.lot.code : this.i18n.t('WAREHOUSE.LOTS.LINE.LOT_EXPIRY', { code: line.lot.code, expiry: formatDay(this.i18n, line.lot.expiry) });
    const serials = line.serials === undefined ? null : this.i18n.t('WAREHOUSE.LOTS.DETAIL.SERIALS', { serials: line.serials.join(', ') });
    return [lot === null ? null : this.i18n.t('WAREHOUSE.LOTS.DETAIL.LOT', { lot }), serials].filter((part) => part !== null).join(' · ') || DASH;
  }

  protected readonly lineColumns = computed<TableColumn<MovementLine>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.LINE.${key}`);
    return [
      { key: 'name', header: col('PRODUCT'), cell: (line) => textOrDash(lineName(line, this.i18n.language())) },
      { key: 'code', header: col('CODE'), hideNarrow: true, cell: (line) => textOrDash(line.product.code ?? line.code) },
      ...(this.hasTracking() ? [{ key: 'tracking', header: this.i18n.t('WAREHOUSE.LOTS.DETAIL.COLUMN'), cell: (line: MovementLine) => this.trackingText(line) }] : []),
      { key: 'quantity', header: col('QUANTITY'), align: 'end', cell: (line) => formatQuantity(this.i18n, line.quantity) },
      { key: 'price', header: col('PRICE'), align: 'end', hideNarrow: true, cell: (line) => this.money(line.price) },
      { key: 'discounts', header: col('DISCOUNTS'), align: 'end', hideNarrow: true, cell: (line) => this.discountsText(line) },
      { key: 'discounted', header: col('DISCOUNTED_PRICE'), align: 'end', hideNarrow: true, cell: (line) => this.money(line.discountedPrice) },
      { key: 'value', header: col('VALUE'), align: 'end', cell: (line) => this.money(line.amount) },
    ];
  });
  protected readonly lineKey = (line: MovementLine): string => `${line.product.id ?? ''}|${line.barcode ?? ''}|${line.name ?? ''}|${line.lot?.id ?? ''}`;
  protected readonly siblingColumns = computed<TableColumn<MovementRow>[]>(() => [
    { key: 'type', header: this.i18n.t('WAREHOUSE.COLUMN.TYPE') },
    { key: 'date', header: this.i18n.t('WAREHOUSE.COLUMN.DATE'), cell: (row) => formatDateTime(this.i18n, row.date) },
    { key: 'lines', header: this.i18n.t('WAREHOUSE.COLUMN.LINES'), align: 'end', cell: (row) => String(row.lineCount) },
    { key: 'status', header: this.i18n.t('WAREHOUSE.COLUMN.STATUS') },
  ]);
  protected readonly siblingKey = (row: MovementRow): string => row.id;

  protected readonly cancelOpen = signal(false);
  protected readonly notice = signal<string | null>(null);

  protected siblingRoute(row: MovementRow): string[] {
    return warehouseRoute(this.groupId(), 'movements', row.id);
  }

  protected siblingType(row: MovementRow): string {
    return this.i18n.t(typeKey(row.type));
  }

  protected reload(): void {
    this.read.reload();
  }

  protected onCanceled(): void {
    this.notice.set(this.i18n.t('WAREHOUSE.CANCEL.DONE'));
    this.reload();
  }

  private money(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  private discountsText(line: MovementLine): string {
    const given = [line.discount1, line.discount2, line.discount3].filter((discount) => discount !== null && discount !== 0);
    return given.length === 0 ? DASH : given.map((discount) => `${formatQuantity(this.i18n, discount)}%`).join(' + ');
  }

  private idsOf(id: string | null | undefined): string[] {
    return id == null ? [] : [id];
  }

  private nameOf(names: Readonly<Record<string, string>>, id: string | null | undefined): string | null {
    return id == null ? null : (names[id] ?? null);
  }
}
