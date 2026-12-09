import { Component, computed, inject, input, linkedSignal, output, resource } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { apiErrorOf } from '../profile/sessions';
import { StorageSelect } from './storage-select';
import { WarehouseApi } from './warehouse-api';
import { WarehouseSetup } from './warehouse.types';

/** The point of sale and the storage a report is about. */
export interface ScopeChoice {
  readonly placeId: string;
  readonly storageId: string;
}

/** The names of a point of sale and of one of its storages. */
export interface ScopeNames {
  readonly place: string | null;
  readonly storage: string | null;
}

/**
 * The names of the point of sale and of the storage chosen.
 *
 * @param setup What `GET …/warehouse/setup` said, `null` while unknown.
 * @param placeId The point of sale.
 * @param storageId The storage.
 */
export function scopeNames(setup: WarehouseSetup | null, placeId: string | undefined, storageId: string | undefined): ScopeNames {
  const place = setup?.places.find((candidate) => candidate.id === placeId);
  return { place: place?.name ?? null, storage: place?.storages.find((storage) => storage.id === storageId)?.name ?? null };
}

/**
 * The choice of the point of sale and of the storage of a report, from the setup of the warehouse (only `warehouse:read` is
 * needed). It says when the setup is loading, failed, empty or too large (the server refuses more than 500 points of sale
 * instead of showing a partial list), and says every choice in one go (a new point of sale comes with no storage), so the
 * page can keep both in the URL with a single navigation.
 */
@Component({
  selector: 'fc-stock-scope',
  imports: [ErrorState, StorageSelect, TPipe],
  templateUrl: './stock-scope.html',
  styleUrl: './stock-scope.css',
})
export class StockScope {
  private readonly api = inject(WarehouseApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** The point of sale and the storage in force (the URL). */
  readonly placeId = input('');
  readonly storageId = input('');
  /** The choice, with both fields. */
  readonly choose = output<ScopeChoice>();

  private readonly setupRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => this.api.setup(params),
  });
  protected readonly places = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly loading = computed(() => this.setupRead.isLoading());
  private readonly error = computed(() => apiErrorOf(this.setupRead.error()));
  protected readonly failed = computed(() => this.setupRead.error() !== undefined);
  protected readonly tooMany = computed(() => this.error()?.details.some((detail) => detail.field === 'places' && detail.issue === 'tooMany') ?? false);
  protected readonly errorMessage = computed(() => {
    const error = this.error();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly requestId = computed(() => this.error()?.requestId ?? null);

  protected readonly place = linkedSignal(() => this.placeId());
  protected readonly storage = linkedSignal(() => this.storageId());

  protected onPlace(placeId: string): void {
    this.place.set(placeId);
    this.storage.set('');
    this.choose.emit({ placeId, storageId: '' });
  }

  protected onStorage(storageId: string): void {
    this.storage.set(storageId);
    this.choose.emit({ placeId: this.place(), storageId });
  }

  protected reload(): void {
    this.setupRead.reload();
  }
}
