import { Location } from '@angular/common';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { groupLookup } from '../../core/reference/group-lookup';
import { encodeBarcode } from '../../shared/barcode/barcode-encoder';
import { Button } from '../../shared/ui/button/button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { apiErrorOf } from '../profile/sessions';
import { ProductApi } from '../products/product-api';
import { BarcodeLabel } from './barcode-label';
import { LotLabelApi } from './lot-label-api';
import { LotLabelIssue, LotLabelPlan, planLotLabel } from './lot-label';
import {
  labelFormatOf,
  labelName,
  LabelPrice,
  labelPrices,
  MAX_COPIES,
  MIN_COPIES,
  parseCopies,
  PrintKind,
} from './barcode-print.model';

/** Dictionary key of the title of each print. */
const TITLES: Readonly<Record<PrintKind, string>> = {
  'product-code': 'BARCODE_PRINT.TITLE.PRODUCT_CODE',
  'product-label': 'BARCODE_PRINT.TITLE.PRODUCT_LABEL',
  'user-code': 'BARCODE_PRINT.TITLE.USER_CODE',
  'lot-code': 'BARCODE_PRINT.TITLE.LOT_CODE',
  'lot-gs1': 'BARCODE_PRINT.TITLE.LOT_GS1',
};

/** Dictionary key of the message of each reason a lot label cannot be printed. */
const LOT_ISSUES: Readonly<Record<LotLabelIssue, string>> = {
  lotMissing: 'BARCODE_PRINT.LOT_ISSUE.LOT_MISSING',
  noLotBarcode: 'BARCODE_PRINT.LOT_ISSUE.NO_LOT_BARCODE',
  noGtin: 'BARCODE_PRINT.LOT_ISSUE.NO_GTIN',
  lotLength: 'BARCODE_PRINT.LOT_ISSUE.LOT_LENGTH',
  lotCharset: 'BARCODE_PRINT.LOT_ISSUE.LOT_CHARSET',
  expiry: 'BARCODE_PRINT.LOT_ISSUE.EXPIRY',
  tooWide: 'BARCODE_PRINT.LOT_ISSUE.TOO_WIDE',
};

/**
 * The page that prints a barcode (`doc/Tasks.md`, barcode prints): the code of a product (62 x 30
 * mm), the price tag of a product (124 x 30 mm: barcode, name and price with tax) and the code of
 * a user (90 x 36 mm), plus the two labels of a lot (`doc/Tasks.md` LT5): the internal one (the
 * barcode of the lot in Code 128, 62 x 30 mm) and the GS1-128 one (`(01)` GTIN, `(17)` expiry,
 * `(10)` lot code, 62 or 100 mm wide as the symbol needs). The user chooses how many copies (1 to 100, one page each) and sees the
 * label; "Stampa" opens the print dialog of the browser, whose paper is the size of the label.
 *
 * What is printed never travels as markup: the code of a product comes in a query parameter and
 * the id of a user in the path, and the name and the prices of the price tag are read from the
 * server by the id of the product; all of it is drawn through Angular bindings.
 */
@Component({
  selector: 'fc-barcode-print',
  imports: [BarcodeLabel, Button, ErrorState, PageHeader, RouterLink, Select, TextField, TPipe],
  templateUrl: './barcode-print.html',
  styleUrl: './barcode-print.css',
})
export class BarcodePrint {
  private readonly api = inject(ProductApi);
  private readonly i18n = inject(I18nService);
  private readonly location = inject(Location);
  private readonly lotApi = inject(LotLabelApi);

  /** Route data: which print the page makes. */
  readonly kind = input.required<PrintKind>();
  /** Route parameters and query parameters (bound by the router). */
  readonly groupId = input<string>();
  readonly productId = input<string>();
  readonly lotId = input<string>();
  readonly userId = input<string>();
  /** Query parameter: the barcode of the product to print. */
  readonly code = input<string>();

  protected readonly format = computed(() =>
    labelFormatOf(this.kind(), this.okPlan()?.width ?? null),
  );
  protected readonly title = computed(() => TITLES[this.kind()]);
  protected readonly helpId = computed(() =>
    this.kind() === 'user-code' ? 'users-print-code' : 'products-print-barcode',
  );
  protected readonly limits = { min: MIN_COPIES, max: MAX_COPIES };

  private readonly isLot = computed(() => this.kind() === 'lot-code' || this.kind() === 'lot-gs1');

  /** What the barcode says: the id of the user, the code the product page sent, or what the lot label plans. */
  protected readonly value = computed(
    () => this.okPlan()?.code ?? (this.kind() === 'user-code' ? this.userId() : this.code()) ?? '',
  );
  /** The GS1 elements of the symbol (the GS1-128 label of a lot), `null` otherwise. */
  protected readonly elements = computed(() => this.okPlan()?.elements ?? null);
  private readonly encodable = computed(() => this.elements() !== null || encodeBarcode(this.value()).ok);

  // The price tag and the labels of a lot read the product; the labels of a lot read its lots too.
  private readonly loaded = resource({
    params: () => {
      const groupId = this.groupId();
      const productId = this.productId();
      return (this.kind() === 'product-label' || this.isLot()) &&
        groupId !== undefined &&
        productId !== undefined
        ? { groupId, productId }
        : undefined;
    },
    loader: ({ params }) => this.api.read(params.groupId, params.productId),
  });
  private readonly lots = resource({
    params: () => {
      const groupId = this.groupId();
      const productId = this.productId();
      return this.isLot() && groupId !== undefined && productId !== undefined
        ? { groupId, productId }
        : undefined;
    },
    loader: ({ params }) => this.lotApi.read(params.groupId, params.productId),
  });
  private readonly lists = groupLookup<{ id: string; name: string }>('price-lists', () =>
    this.kind() === 'product-label' ? this.groupId() : undefined,
  );
  protected readonly loading = computed(
    () => this.loaded.isLoading() || this.lots.isLoading() || this.lists.isLoading(),
  );
  protected readonly failed = computed(
    () => this.loaded.error() !== undefined || this.lots.error() !== undefined,
  );
  protected readonly failure = computed(() => apiErrorOf(this.loaded.error() ?? this.lots.error()));
  protected readonly failureMessage = computed(() => {
    const error = this.failure();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  private readonly product = computed(() => (this.loaded.hasValue() ? this.loaded.value().item : null));
  private readonly prices = computed(() => {
    const product = this.product();
    const names = new Map(
      (this.lists.hasValue() ? this.lists.value().data : []).map((list) => [list.id, list.name]),
    );
    return product === null ? [] : labelPrices(product, names, this.i18n.locale());
  });
  protected readonly priceOptions = computed<SelectOption[]>(() =>
    this.prices().map((price) => ({
      value: price.value,
      label:
        price.list === null
          ? price.amount
          : this.i18n.t('BARCODE_PRINT.PRICE_OPTION', { list: price.list, amount: price.amount }),
    })),
  );
  /** The value of the price the user picked (`''` until they pick one: the first is used). */
  protected readonly picked = signal('');
  protected readonly chosen = computed<LabelPrice | null>(
    () => this.prices().find((price) => price.value === this.picked()) ?? this.prices()[0] ?? null,
  );

  /** What the label of a lot prints, `null` for the other prints and until the product and its lots are read. */
  private readonly plan = computed<LotLabelPlan | null>(() => {
    const kind = this.kind();
    const product = this.product();
    if ((kind !== 'lot-code' && kind !== 'lot-gs1') || product === null || !this.lots.hasValue()) {
      return null;
    }
    const barcodes = product.barcodes.filter((row) => !row.lotId).map((row) => row.value);
    return planLotLabel(
      kind,
      barcodes,
      this.lots.value().data.find((lot) => lot.id === this.lotId()),
    );
  });
  private readonly okPlan = computed(() => {
    const plan = this.plan();
    return plan !== null && plan.ok ? plan : null;
  });
  /** The message that says why the label of a lot cannot be printed, `null` when it can. */
  protected readonly lotProblem = computed(() => {
    const plan = this.plan();
    return plan !== null && !plan.ok ? this.i18n.t(LOT_ISSUES[plan.issue]) : null;
  });
  /** The internal label of the same lot: what to print when the GS1-128 one cannot be made. */
  protected readonly internalLabelUrl = computed(() => {
    // The link is shown only when the plan exists, which needs the three ids.
    const [groupId, productId, lotId] = [this.groupId(), this.productId(), this.lotId()] as string[];
    return `/groups/${encodeURIComponent(groupId)}/print/lot-code/${encodeURIComponent(productId)}/${encodeURIComponent(lotId)}`;
  });
  /** The lot and its expiry as the label prints them. */
  protected readonly detail = computed(() => {
    const lot = this.okPlan()?.lot;
    if (lot === undefined) {
      return null;
    }
    return lot.expiry === null
      ? this.i18n.t('BARCODE_PRINT.LOT_DETAIL', { lot: lot.code })
      : this.i18n.t('BARCODE_PRINT.LOT_DETAIL_EXPIRY', {
          lot: lot.code,
          expiry: formatDate(lot.expiry, this.i18n.locale(), { dateStyle: 'medium', timeZone: 'UTC' }),
        });
  });
  protected readonly name = computed(() => {
    const product = this.product();
    return product === null ? null : labelName(product, this.i18n.locale());
  });

  protected readonly copiesText = signal('1');
  protected readonly copies = computed(() => parseCopies(this.copiesText()));
  protected readonly copiesError = computed(() =>
    this.copies() === null
      ? this.i18n.t('BARCODE_PRINT.COPIES_ERROR', { min: MIN_COPIES, max: MAX_COPIES })
      : null,
  );
  /** One entry for each copy: the sheets of the paper. */
  protected readonly sheets = computed(() => Array.from({ length: this.copies() ?? 0 }, (_, index) => index));

  /** The data the label needs is there: a price tag needs one of the prices, a lot label its plan. */
  protected readonly ready = computed(() =>
    this.isLot() ? this.okPlan() !== null : this.kind() !== 'product-label' || this.chosen() !== null,
  );
  protected readonly canPrint = computed(
    () => this.ready() && this.encodable() && this.copies() !== null,
  );

  protected reload(): void {
    this.loaded.reload();
    this.lots.reload();
    this.lists.reload();
  }

  protected back(): void {
    this.location.back();
  }

  /** Opens the print dialog of the browser. */
  protected print(): void {
    window.print();
  }
}
