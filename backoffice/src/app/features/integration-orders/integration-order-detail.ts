import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { BadgeTone, StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { apiErrorOf } from '../profile/sessions';
import {
  addressText,
  DASH,
  formatAmount,
  formatCount,
  formatDateTime,
  readErrorMessage,
  textOrDash,
} from './integration-order-format';
import {
  IntegrationOrderDetail,
  IntegrationOrderLine,
  IntegrationOrderPayment,
  IntegrationOrderVariant,
  outcomeKey,
  PUBLIC_STATUS_TONES,
  canceledByKey,
  publicStatusKey,
  publicTypeKey,
  statusKey,
  STATUS_TONES,
  typeKey,
} from './integration-order.types';
import { IntegrationOrdersApi } from './integration-orders-api';
import { groupLookup } from '../../core/reference/group-lookup';

/** A line of the order as the table shows it (lines have no identity: the key is their place). */
interface LineRow {
  readonly key: string;
  readonly line: IntegrationOrderLine;
  readonly name: string;
  readonly variants: readonly string[];
}

/** A payment of the order as the table shows it. */
interface PaymentRow {
  readonly key: string;
  readonly payment: IntegrationOrderPayment;
}

/** Everything the page shows of an order, already formatted. */
interface OrderView {
  readonly order: IntegrationOrderDetail;
  readonly title: string;
  readonly status: string;
  readonly tone: BadgeTone;
  readonly type: string;
  readonly inserted: string;
  readonly delivery: string;
  readonly prepaid: string;
  readonly discount: string;
  readonly gross: string;
  readonly total: string;
  readonly paid: string;
  readonly received: string;
  readonly outcome: string;
  readonly updated: string;
  readonly lines: readonly LineRow[];
  readonly payments: readonly PaymentRow[];
  /** Whether the order comes from the public API: only then the section of that API is shown. */
  readonly isPublic: boolean;
  readonly delivered: string;
  readonly overdue: string;
  readonly canceledBy: string;
  readonly eta: string;
  readonly seats: string;
  readonly shipping: string;
  readonly address: string;
  readonly addressNotes: string;
  readonly coordinates: string;
  readonly priceMismatch: string;
  /** How many lines the order has beyond the ones the API returned. */
  readonly hiddenLines: number;
}

/**
 * One order of an integration (`/groups/:groupId/integration-orders/:orderId`), read only: head,
 * customer, delivery, lines with their variants, discount, gross and the total declared by the
 * order, payments and how the point of sale took the order over. The declared total is only what
 * the order says: the till may compute a different amount, and the page says so. An order the
 * point of sale already received is removed after about three days, so a `404` is a normal end
 * of a visit: the page says the order is no longer available and leads back to the list.
 * Everything the integration sent (names, note, address) is hostile text and is only ever
 * interpolated. Dates are shown in the time zone of the browser.
 */
@Component({
  selector: 'fc-integration-order-detail',
  imports: [
    Button,
    CellTemplate,
    DataTable,
    ErrorState,
    LinkButton,
    PageHeader,
    RouterLink,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './integration-order-detail.html',
  styleUrl: './integration-order-detail.css',
})
export class IntegrationOrderDetailPage {
  private readonly api = inject(IntegrationOrdersApi);
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly orderId = input.required<string>();

  protected readonly read = httpResource<ApiData<IntegrationOrderDetail>>(() =>
    this.api.detailUrl(this.groupId(), this.orderId()),
  );
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());

  protected readonly detail = computed(() =>
    this.read.hasValue() ? this.read.value().data : null,
  );
  protected readonly listRoute = computed(() => ['/groups', this.groupId(), 'integration-orders']);
  protected readonly currency = computed(() =>
    this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR',
  );
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  /** The order is gone: removed after the point of sale received it, or never visible here. */
  protected readonly unavailable = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => readErrorMessage(this.i18n, this.loadError()));
  protected readonly dash = DASH;
  protected readonly rowKey = (row: { readonly key: string }): string => row.key;

  protected readonly lineColumns = computed<TableColumn<LineRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`INTEGRATION_ORDERS.LINE.${key}`);
    return [
      { key: 'name', header: col('NAME') },
      {
        key: 'quantity',
        header: col('QUANTITY'),
        align: 'end',
        cell: (row) => formatCount(this.i18n, row.line.quantity),
      },
      {
        key: 'price',
        header: col('PRICE'),
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.line.price, this.currency()),
      },
      { key: 'variants', header: col('VARIANTS') },
    ];
  });
  protected readonly paymentColumns = computed<TableColumn<PaymentRow>[]>(() => {
    const col = (key: string) => this.i18n.t(`INTEGRATION_ORDERS.PAYMENT.${key}`);
    return [
      {
        key: 'date',
        header: col('DATE'),
        cell: (row) => formatDateTime(this.i18n, row.payment.date),
      },
      { key: 'type', header: col('TYPE'), cell: (row) => textOrDash(row.payment.type) },
      { key: 'channel', header: col('CHANNEL'), cell: (row) => textOrDash(row.payment.channel) },
      {
        key: 'amount',
        header: col('AMOUNT'),
        align: 'end',
        cell: (row) => formatAmount(this.i18n, row.payment.amount, this.currency()),
      },
    ];
  });

  /** Everything the page shows of the order, `null` until it is read. */
  protected readonly view = computed<OrderView | null>(() => {
    const order = this.detail();
    if (order === null) {
      return null;
    }
    const currency = this.currency();
    const outcome = outcomeKey(order.outcome);
    return {
      order,
      title: order.reference ?? formatDateTime(this.i18n, order.insertedAt),
      status: this.i18n.t(
        order.publicStatus === null ? statusKey(order.status) : publicStatusKey(order.publicStatus),
      ),
      tone:
        order.publicStatus === null
          ? STATUS_TONES[order.status]
          : PUBLIC_STATUS_TONES[order.publicStatus],
      type: this.i18n.t(
        order.publicType === null ? typeKey(order.type) : publicTypeKey(order.publicType),
      ),
      inserted: formatDateTime(this.i18n, order.insertedAt),
      delivery: formatDateTime(this.i18n, order.deliveryDate),
      prepaid: this.i18n.t(order.prepaid ? 'COMMON.YES' : 'COMMON.NO'),
      discount: formatAmount(this.i18n, order.discountValue, currency),
      gross: formatAmount(this.i18n, order.gross, currency),
      total: formatAmount(this.i18n, order.total, currency),
      paid: formatAmount(this.i18n, order.paid, currency),
      received: formatDateTime(this.i18n, order.receivedAt),
      outcome: outcome === null ? textOrDash(order.outcome) : this.i18n.t(outcome),
      updated: formatDateTime(this.i18n, order.updatedAt),
      isPublic: order.origin !== null,
      delivered:
        order.delivered === null
          ? DASH
          : this.i18n.t(
              order.delivered
                ? 'INTEGRATION_ORDERS.DELIVERED.YES'
                : 'INTEGRATION_ORDERS.DELIVERED.NO',
            ),
      overdue: this.i18n.t(order.overdue ? 'COMMON.YES' : 'COMMON.NO'),
      canceledBy: order.canceledBy === null ? DASH : this.i18n.t(canceledByKey(order.canceledBy)),
      eta: formatDateTime(this.i18n, order.eta),
      seats: formatCount(this.i18n, order.seats),
      shipping: formatAmount(this.i18n, order.shipping, currency),
      address: addressText(order.publicAddress) ?? DASH,
      addressNotes: textOrDash(order.publicAddress?.notes ?? null),
      coordinates: this.coordinatesText(order),
      priceMismatch: this.i18n.t(order.priceMismatch ? 'COMMON.YES' : 'COMMON.NO'),
      lines: order.products.map((line, index) => ({
        key: String(index),
        line,
        name: line.name ?? this.i18n.t('INTEGRATION_ORDERS.LINE.NOT_FOUND'),
        variants: line.variants.map((variant) => this.variantText(variant, currency)),
      })),
      payments: order.payments.map((payment, index) => ({ key: String(index), payment })),
      hiddenLines: Math.max(0, order.itemsCount - order.products.length),
    };
  });

  /** Reads the order again (the page never does it by itself). */
  protected reload(): void {
    this.read.reload();
  }

  /** "lat, lon" of the delivery address when both are known. */
  private coordinatesText(order: IntegrationOrderDetail): string {
    const address = order.publicAddress;
    return address === null || address.latitude === null || address.longitude === null
      ? DASH
      : `${address.latitude}, ${address.longitude}`;
  }

  /** A variant as text: "Aggiunta: Bacon ×2 (€ 1,00)". */
  private variantText(variant: IntegrationOrderVariant, currency: string): string {
    const kind =
      variant.type === null ? '' : `${this.i18n.t(`INTEGRATION_ORDERS.VARIANT.${variant.type}`)}: `;
    const name = variant.name ?? this.i18n.t('INTEGRATION_ORDERS.LINE.NOT_FOUND');
    const quantity =
      variant.quantity === null || variant.quantity === 1
        ? ''
        : ` ×${formatCount(this.i18n, variant.quantity)}`;
    const price =
      variant.price === null || variant.price === 0
        ? ''
        : ` (${formatAmount(this.i18n, variant.price, currency)})`;
    return `${kind}${name}${quantity}${price}`;
  }
}
