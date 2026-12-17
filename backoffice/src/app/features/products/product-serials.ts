import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceItem } from '../../core/reference/reference-api';
import { normalizeText } from '../../core/search/normalize';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { TextField } from '../../shared/ui/text-field/text-field';
import { MAX_SERIALS } from '../../shared/util/serials';
import { PlaceSetupReader } from '../product-categories/category-place-setup';
import { apiErrorOf } from '../profile/sessions';
import { placeIdsOf, storageText } from './product-lot-places';
import { Serial } from './product-lots.types';
import { PRODUCTS_SEGMENT } from './product.types';

/**
 * The serial numbers in stock of a saved product tracked by serial number (read only: the stock
 * moves them): number, store and storage, and when each came in. The list (at most 300 numbers, the most a product holds) is
 * filtered by number on the page; a user who reaches only some stores sees the numbers of those.
 */
@Component({
  selector: 'fc-product-serials',
  imports: [EmptyState, ErrorState, TextField, TPipe],
  templateUrl: './product-serials.html',
  styleUrls: ['./product-section.css', './product-serials.css'],
})
export class ProductSerials {
  private readonly reader = inject(PlaceSetupReader);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly productId = input.required<string>();
  /** The stores, to name the places of the numbers. */
  readonly places = input<readonly ReferenceItem[]>([]);

  protected readonly maxSerials = MAX_SERIALS;
  protected readonly filter = signal('');
  protected readonly read = httpResource<ApiData<Serial[]>>(
    () =>
      `/v1/groups/${encodeURIComponent(this.groupId())}/${PRODUCTS_SEGMENT}/${encodeURIComponent(this.productId())}/serials`,
  );
  private readonly serials = computed(() => (this.read.hasValue() ? this.read.value().data : []));
  private readonly loadError = computed(() => (this.read.error() === undefined ? undefined : apiErrorOf(this.read.error())));
  protected readonly loadFailure = computed(() => {
    const error = this.loadError();
    return error === undefined ? null : this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  /** The id the server gave to the request that failed (to quote to the support), `null` when it has none. */
  protected readonly loadRequestId = computed(() => this.loadError()?.requestId ?? null);
  protected readonly rows = computed(() => {
    const names = new Map(this.places().map((place) => [place.id, place.name]));
    const wanted = normalizeText(this.filter());
    return this.serials()
      .filter((serial) => wanted === '' || normalizeText(serial.number).includes(wanted))
      .map((serial) => ({
        number: serial.number,
        where: storageText(names, this.reader.states(), serial),
        since: serial.since === null ? null : formatDate(serial.since, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' }),
      }));
  });
  protected readonly total = computed(() => this.serials().length);
  /** A product holds at most {@link MAX_SERIALS} numbers in stock: the list is then as long as it can be. */
  protected readonly limitReached = computed(() => this.total() >= MAX_SERIALS);
  /** How many numbers there are, or how many of them the filter leaves: the sentence the status region announces. */
  protected readonly summary = computed(() => {
    const total = this.total();
    if (normalizeText(this.filter()) !== '') {
      return this.i18n.t('PRODUCT_SERIALS.FILTERED', { shown: this.rows().length, total });
    }
    return this.i18n.t(total === 1 ? 'PRODUCT_SERIALS.COUNT_ONE' : 'PRODUCT_SERIALS.COUNT', { count: total });
  });

  constructor() {
    effect(() => {
      const ids = placeIdsOf(this.serials());
      const groupId = this.groupId();
      untracked(() => ids.forEach((placeId) => this.reader.load(groupId, placeId)));
    });
  }
}
