import {
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
} from '@angular/core';
import {
  form,
  FormField,
  maxLength,
  ReadonlyFieldTree,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { ApiError } from '../../../core/api/api-error';
import { GroupFeatures } from '../../../core/groups/group-features';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ReferenceApi } from '../../../core/reference/reference-api';
import { fieldErrorMessage, focusFirstError } from '../../../shared/forms/form-errors';
import { Button } from '../../../shared/ui/button/button';
import { FormError } from '../../../shared/ui/form-error/form-error';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { ReferencePicker } from '../../users/reference-picker';
import { FavoriteProduct, MAX_FAVORITE_PRODUCTS, ProductFavorites } from './catalog.types';
import { catalogFailureMessage, editorErrors } from './catalog-errors';
import { CatalogsApi, FavoriteFlag } from './catalogs-api';
import { copyName, sameList } from './catalog-fields';
import { lookupLoader, selectionNames } from './reference-loaders';

/** Body of a favorites list write (`products` is always the whole new list, in order). */
export interface FavoritesBody {
  name?: string;
  products?: FavoriteProduct[];
}

/** Ids of the products of a list in the order they are shown (by position, those without last). */
export function orderedProductIds(products: readonly FavoriteProduct[]): string[] {
  return products
    .map((product, index) => ({ product, index }))
    .sort(
      (a, b) =>
        (a.product.position ?? Number.POSITIVE_INFINITY) -
          (b.product.position ?? Number.POSITIVE_INFINITY) || a.index - b.index,
    )
    .map(({ product }) => product.productId);
}

/**
 * Form of a list of favorite products: the name and the products in the order they are shown at
 * the till. The order is changed with the up and down buttons of the selection (never by dragging
 * alone). On saving, each product gets as `position` its place in the list (0, 1, 2…).
 */
@Component({
  selector: 'fc-favorites-editor',
  imports: [Button, FormError, FormField, ReferencePicker, TextField, TPipe],
  templateUrl: './favorites-editor.html',
  styleUrl: './catalog-editor.css',
})
export class FavoritesEditor {
  protected readonly i18n = inject(I18nService);
  private readonly reference = inject(ReferenceApi);
  private readonly api = inject(CatalogsApi);
  private readonly groupFeatures = inject(GroupFeatures);

  /** Group the list belongs to. */
  readonly groupId = input.required<string>();
  /** The list being changed; `null` to create one. */
  readonly item = input<ProductFavorites | null>(null);
  /** The list a new one copies: the form opens pre-filled (only when `item` is `null`). */
  readonly copyOf = input<ProductFavorites | null>(null);
  /** Error of the last save. */
  readonly error = input<ApiError | null>(null);
  /** A save is in progress. */
  readonly busy = input(false);
  /** The body to send. */
  readonly save = output<FavoritesBody>();
  /** The user gave up. */
  readonly cancelled = output<void>();

  protected readonly model = linkedSignal(() => {
    const item = this.item();
    const copy = item === null ? this.copyOf() : null;
    return {
      name:
        copy === null
          ? (item?.name ?? '')
          : copyName(copy.name, this.i18n.t('CATALOG.COPY_SUFFIX')),
      productIds: (item ?? copy) === null ? [] : orderedProductIds((item ?? copy)!.products),
    };
  });
  protected readonly favoritesForm = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, 200);
    validate(path.productIds, ({ value }) =>
      value().length > MAX_FAVORITE_PRODUCTS ? { kind: 'tooMany' } : undefined,
    );
  });

  protected readonly productLoader = computed(() =>
    lookupLoader(this.reference, this.groupId(), 'products'),
  );
  private readonly storedNames = selectionNames(
    () => (this.item() ?? this.copyOf())?.products.map((product) => product.productId) ?? [],
    (ids) => this.reference.lookupNames(this.groupId(), 'products', ids),
  );
  /** Names of the products brought in by an import (the lookup does not know them yet). */
  private readonly importedNames = signal<Readonly<Record<string, string>>>({});
  protected readonly productLabels = computed(() => ({
    ...this.importedNames(),
    ...this.storedNames(),
  }));

  /** Whether the group has the rooms feature: only then the handheld favorites exist. */
  protected readonly handheld = computed(() =>
    this.groupFeatures.enabledFor(this.groupId(), 'rooms'),
  );
  /** The import in progress, if any. */
  protected readonly importing = signal<FavoriteFlag | null>(null);
  /** Outcome of the last import (a summary, or the reason it failed). */
  protected readonly importSummary = signal<{ text: string; failed: boolean } | null>(null);
  protected readonly full = computed(() => this.model().productIds.length >= MAX_FAVORITE_PRODUCTS);
  protected readonly maxProducts = MAX_FAVORITE_PRODUCTS;

  constructor() {
    effect(() => {
      const groupId = this.groupId();
      untracked(() => void this.groupFeatures.ensure(groupId));
    });
  }

  /**
   * Adds to the list the products that carry the favorite flag (till or handheld), page after
   * page, up to the limit of the list: the ones already in the list keep their place, none is
   * added twice, and nothing is saved. The summary tells how many were added, how many were
   * already there and how many did not fit.
   *
   * @param flag Which flag to read.
   */
  protected async importFlagged(flag: FavoriteFlag): Promise<void> {
    this.importing.set(flag);
    this.importSummary.set(null);
    const seen = new Set(this.model().productIds);
    const room = MAX_FAVORITE_PRODUCTS - seen.size;
    const added: string[] = [];
    const names: Record<string, string> = {};
    let present = 0;
    let over = 0;
    let more = false;
    try {
      let cursor: string | null = null;
      do {
        const page = await this.api.flaggedProducts(this.groupId(), flag, cursor);
        for (const product of page.data) {
          if (seen.has(product.id)) {
            present += 1;
          } else if (added.length >= room) {
            over += 1;
          } else {
            seen.add(product.id);
            added.push(product.id);
            names[product.id] = product.name ?? product.code ?? '';
          }
        }
        cursor = page.page.next;
        // With the list full the rest is not read: it only would be counted.
        more = cursor !== null && added.length >= room;
      } while (cursor !== null && !more);
    } catch (error) {
      this.importSummary.set({ text: catalogFailureMessage(this.i18n, error), failed: true });
      this.importing.set(null);
      return;
    }
    this.importedNames.update((current) => ({ ...current, ...names }));
    this.model.update((model) => ({ ...model, productIds: [...model.productIds, ...added] }));
    this.importSummary.set({
      text: this.i18n.t(more ? 'CATALOG.PRODUCT_FAVORITES.IMPORT.DONE_MORE' : 'CATALOG.PRODUCT_FAVORITES.IMPORT.DONE', {
        added: added.length,
        present,
        over,
        max: MAX_FAVORITE_PRODUCTS,
      }),
      failed: false,
    });
    this.importing.set(null);
  }

  protected readonly errors = computed(() =>
    editorErrors(this.i18n, this.error(), ['name', 'products']),
  );

  protected readonly body = computed<FavoritesBody>(() => {
    const model = this.model();
    const item = this.item();
    const products = model.productIds.map((productId, position) => ({ productId, position }));
    if (item === null) {
      return { name: model.name.trim(), products };
    }
    const body: FavoritesBody = {};
    if (model.name.trim() !== item.name) {
      body.name = model.name.trim();
    }
    if (!sameList(model.productIds, orderedProductIds(item.products))) {
      body.products = products;
    }
    return body;
  });
  protected readonly hasChanges = computed(
    () => this.item() === null || Object.keys(this.body()).length > 0,
  );

  protected message(field: ReadonlyFieldTree<unknown>, name: string): string | null {
    return fieldErrorMessage(this.i18n, field()) ?? this.errors().fields[name] ?? null;
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.favoritesForm, {
      action: async () => {
        this.save.emit(this.body());
        return undefined;
      },
      onInvalid: () => focusFirstError(this.favoritesForm),
    });
  }
}
