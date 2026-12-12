import { Component, computed, inject, input, resource } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { formatAmount, formatQuantity } from '../documents/documents-format';
import { WarehouseApi } from './warehouse-api';

/**
 * What the user needs to know about the product of a line while writing it: the stock in the storage of the movement, the
 * sale price and the last, average and weighted average costs. Everything is read only and comes from the detail of the
 * product (and the price the search listed); when the product cannot be read the box says so and the line is still usable.
 * Without a store and a storage the stock is not known and is shown as a dash.
 */
@Component({
  selector: 'fc-product-info',
  imports: [TPipe],
  templateUrl: './product-info.html',
  styleUrl: './product-info.css',
})
export class ProductInfo {
  private readonly api = inject(WarehouseApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly productId = input.required<string>();
  /** The store of the movement, empty while it is not chosen. */
  readonly placeId = input('');
  /** The storage of the movement, empty while it is not chosen. */
  readonly storageId = input('');
  readonly currency = input.required<string>();

  private readonly read = resource({
    params: () => ({ groupId: this.groupId(), productId: this.productId() }),
    loader: ({ params }) => this.api.productInfo(params.groupId, params.productId),
  });

  protected readonly failed = computed(() => this.read.status() === 'error');
  protected readonly loading = computed(() => this.read.isLoading());
  /** The facts to show, `null` while the product is not read. */
  protected readonly facts = computed(() => {
    if (!this.read.hasValue()) {
      return null;
    }
    const info = this.read.value();
    const quantity = info.stock[this.placeId()]?.[this.storageId()]?.quantity ?? null;
    const money = (value: number | null | undefined): string => (value === null || value === undefined ? '—' : formatAmount(this.i18n, value, this.currency()));
    return [
      { key: 'STOCK', value: quantity === null ? '—' : formatQuantity(this.i18n, quantity) },
      { key: 'PRICE', value: money(info.price) },
      { key: 'COST_LAST', value: money(info.costs?.last) },
      { key: 'COST_AVERAGE', value: money(info.costs?.average) },
      { key: 'COST_WEIGHTED', value: money(info.costs?.weightedAverage) },
    ];
  });
}
