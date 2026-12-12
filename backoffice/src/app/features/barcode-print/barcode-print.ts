import { Location } from '@angular/common';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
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
import {
  LABEL_FORMATS,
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
};

/**
 * The page that prints a barcode (`doc/Tasks.md`, barcode prints): the code of a product (62 x 30
 * mm), the price tag of a product (124 x 30 mm: barcode, name and price with tax) and the code of
 * a user (90 x 36 mm). The user chooses how many copies (1 to 100, one page each) and sees the
 * label; "Stampa" opens the print dialog of the browser, whose paper is the size of the label.
 *
 * What is printed never travels as markup: the code of a product comes in a query parameter and
 * the id of a user in the path, and the name and the prices of the price tag are read from the
 * server by the id of the product; all of it is drawn through Angular bindings.
 */
@Component({
  selector: 'fc-barcode-print',
  imports: [BarcodeLabel, Button, ErrorState, PageHeader, Select, TextField, TPipe],
  templateUrl: './barcode-print.html',
  styleUrl: './barcode-print.css',
})
export class BarcodePrint {
  private readonly api = inject(ProductApi);
  private readonly i18n = inject(I18nService);
  private readonly location = inject(Location);

  /** Route data: which print the page makes. */
  readonly kind = input.required<PrintKind>();
  /** Route parameters and query parameters (bound by the router). */
  readonly groupId = input<string>();
  readonly productId = input<string>();
  readonly userId = input<string>();
  /** Query parameter: the barcode of the product to print. */
  readonly code = input<string>();

  protected readonly format = computed(() => LABEL_FORMATS[this.kind()]);
  protected readonly title = computed(() => TITLES[this.kind()]);
  protected readonly helpId = computed(() =>
    this.kind() === 'user-code' ? 'users-print-code' : 'products-print-barcode',
  );
  protected readonly limits = { min: MIN_COPIES, max: MAX_COPIES };

  /** What the barcode says: the id of the user, or the code the product page sent. */
  protected readonly value = computed(() =>
    (this.kind() === 'user-code' ? this.userId() : this.code()) ?? '',
  );
  private readonly encodable = computed(() => encodeBarcode(this.value()).ok);

  // The price tag reads the product and the names of the price lists.
  private readonly loaded = resource({
    params: () => {
      const groupId = this.groupId();
      const productId = this.productId();
      return this.kind() === 'product-label' && groupId !== undefined && productId !== undefined
        ? { groupId, productId }
        : undefined;
    },
    loader: ({ params }) => this.api.read(params.groupId, params.productId),
  });
  private readonly lists = groupLookup<{ id: string; name: string }>('price-lists', () =>
    this.kind() === 'product-label' ? this.groupId() : undefined,
  );
  protected readonly loading = computed(() => this.loaded.isLoading() || this.lists.isLoading());
  protected readonly failed = computed(() => this.loaded.error() !== undefined);
  protected readonly failure = computed(() => apiErrorOf(this.loaded.error()));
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

  /** The data the label needs is there: a price tag needs the product and one of its prices. */
  protected readonly ready = computed(() => this.kind() !== 'product-label' || this.chosen() !== null);
  protected readonly canPrint = computed(
    () => this.ready() && this.encodable() && this.copies() !== null,
  );

  protected reload(): void {
    this.loaded.reload();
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
