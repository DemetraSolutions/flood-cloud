import { Component, computed, effect, input, model, untracked } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { SetupPlace } from './warehouse.types';

/**
 * The choice of a storage from the points of sale of the setup (`GET …/warehouse/setup`): the point of sale, then one of its
 * storages. With a single point of sale, or a single storage, it is chosen at once. It only shows and says what was chosen:
 * the page that holds it decides the rest (a change of the point of sale clears the storage).
 */
@Component({
  selector: 'fc-storage-select',
  imports: [Select, TPipe],
  templateUrl: './storage-select.html',
  styleUrl: './storage-select.css',
})
export class StorageSelect {
  /** The points of sale the user may choose, with their storages. */
  readonly places = input.required<readonly SetupPlace[]>();
  /** Text of the point of sale field, already translated. */
  readonly placeLabel = input.required<string>();
  /** Text of the storage field, already translated. */
  readonly storageLabel = input.required<string>();
  readonly placeError = input<string | null>(null);
  readonly storageError = input<string | null>(null);
  /** The point of sale and the storage chosen (two-way). */
  readonly placeId = model('');
  readonly storageId = model('');

  protected readonly placeOptions = computed<SelectOption[]>(() => this.places().map((place) => ({ value: place.id, label: place.name })));
  protected readonly storageOptions = computed<SelectOption[]>(() =>
    (this.places().find((place) => place.id === this.placeId())?.storages ?? []).map((storage) => ({ value: storage.id, label: storage.name })),
  );

  constructor() {
    // With one point of sale, or one storage, there is nothing to choose.
    effect(() => {
      const places = this.places();
      if (places.length === 1 && untracked(() => this.placeId()) !== places[0].id) {
        this.placeId.set(places[0].id);
      }
    });
    effect(() => {
      const storages = this.storageOptions();
      if (storages.length === 1 && untracked(() => this.storageId()) !== storages[0].value) {
        this.storageId.set(storages[0].value);
      }
    });
  }
}
