import { afterNextRender, Component, computed, inject, Injector, input, resource, signal } from '@angular/core';
import { form, FormField, ReadonlyFieldTree, submit, validate } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { openFailure, setupFailureMessage } from './inventory-errors';
import { inventoryRoute, MAX_INVENTORY_CATEGORIES } from './inventory.types';
import { StorageSelect } from './storage-select';
import { SubmitRun } from './movement-submit';
import { WarehouseApi } from './warehouse-api';

/** Longest name and note of a session, as the server accepts them. */
export const NAME_MAX = 120;
export const NOTE_MAX = 200;

/** The data of a new session in the form. */
export interface InventoryModel {
  readonly placeId: string;
  readonly storageId: string;
  readonly name: string;
  readonly note: string;
  readonly blind: boolean;
}

/** A category the count is limited to. */
interface PickedCategory {
  readonly id: string;
  readonly name: string;
}

const hidden = /[\u0000-\u001f\u007f]/;

/**
 * The page that opens an inventory session (`/groups/:groupId/warehouse/inventories/new`, for who holds
 * `warehouse:write`): the storage to count, a name, the categories that limit the count (none: every product kept in
 * stock), whether the count is blind and a note. The `Idempotency-Key` stays the same on a retry of the same body. A `409`
 * (a session already open on the storage, a storage being reset) is explained; the form is kept on any failure. On success
 * the page of the count opens. Leaving with what was typed asks the user to confirm.
 */
@Component({
  selector: 'fc-inventory-new',
  imports: [ActionBar, Button, Checkbox, ConfirmDialog, ErrorState, FormError, FormField, PageHeader, RouterLink, SearchCombobox, StorageSelect, TextField, Textarea, TPipe],
  templateUrl: './inventory-new.html',
  styleUrl: './inventory-new.css',
})
export class InventoryNew {
  private readonly api = inject(InventoryApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  protected readonly i18n = inject(I18nService);
  protected readonly run = new SubmitRun(this.i18n);

  readonly groupId = input.required<string>();

  protected readonly submitting = signal(false);
  protected readonly model = signal<InventoryModel>({ placeId: '', storageId: '', name: '', note: '', blind: false });
  protected readonly categories = signal<readonly PickedCategory[]>([]);
  private saved = false;

  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });
  protected readonly places = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly loading = computed(() => this.setupRead.isLoading());
  protected readonly failed = computed(() => this.setupRead.error() !== undefined);
  protected readonly loadError = computed(() => apiErrorOf(this.setupRead.error()));
  protected readonly loadMessage = computed(() => setupFailureMessage(this.i18n, this.loadError(), 'WAREHOUSE.INVENTORY.TOO_MANY_PLACES'));

  protected readonly canReadCategories = computed(() => this.session.can('products:read'));
  protected readonly categorySearch = async (text: string): Promise<readonly SearchOption[]> => {
    const picked = new Set(this.categories().map((category) => category.id));
    const page = await this.reference.lookup(this.groupId(), 'product-categories', { q: text, limit: 25 });
    return page.data.filter((item) => !picked.has(item.id)).map((item) => ({ value: item.id, label: item.name }));
  };
  protected readonly categoriesFull = computed(() => this.categories().length >= MAX_INVENTORY_CATEGORIES);
  protected readonly listRoute = computed(() => inventoryRoute(this.groupId()));

  protected readonly inventoryForm = form(this.model, (path) => {
    validate(path.placeId, ({ value }) => (value() === '' ? { kind: 'required' } : undefined));
    validate(path.storageId, ({ value }) => (value() === '' ? { kind: 'required' } : undefined));
    validate(path.name, ({ value }) => {
      const text = value().trim();
      return text === '' ? { kind: 'required' } : text.length > NAME_MAX ? { kind: 'maxLength' } : hidden.test(text) ? { kind: 'pattern' } : undefined;
    });
    validate(path.note, ({ value }) => (value().trim().length > NOTE_MAX ? { kind: 'maxLength' } : hidden.test(value()) ? { kind: 'pattern' } : undefined));
  });

  // ---- Leaving with what was typed ---------------------------------------------------------------

  protected readonly leaveOpen = signal(false);
  private pendingLeave: ((leave: boolean) => void) | null = null;
  private readonly unsaved = computed(() => {
    const model = this.model();
    return model.name.trim() !== '' || model.note.trim() !== '' || model.blind || this.categories().length > 0;
  });

  /**
   * Asked by the route guard when the user leaves the page: immediate when nothing was typed (or the session was opened),
   * otherwise the user confirms in a dialog.
   *
   * @returns `true` to leave, `false` to stay.
   */
  confirmLeave(): boolean | Promise<boolean> {
    if (this.saved || !this.unsaved()) {
      return true;
    }
    this.leaveOpen.set(true);
    return new Promise<boolean>((resolve) => {
      this.pendingLeave = resolve;
    });
  }

  protected onLeave(): void {
    this.settle(true);
    this.leaveOpen.set(false);
  }

  protected onLeaveClosed(): void {
    this.leaveOpen.set(false);
    this.settle(false);
  }

  private settle(leave: boolean): void {
    this.pendingLeave?.(leave);
    this.pendingLeave = null;
  }

  // ---- What the user changes -----------------------------------------------------------------------

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected onPlace(placeId: string): void {
    this.model.update((model) => ({ ...model, placeId, storageId: '' }));
  }

  protected onStorage(storageId: string): void {
    this.model.update((model) => ({ ...model, storageId }));
  }

  protected addCategory(option: SearchOption | null): void {
    if (option !== null) {
      this.categories.update((all) => [...all, { id: option.value, name: option.label }]);
    }
  }

  protected removeCategory(id: string): void {
    this.categories.update((all) => all.filter((category) => category.id !== id));
  }

  protected reload(): void {
    this.setupRead.reload();
  }

  // ---- Saving ---------------------------------------------------------------------------------------

  private body(): object {
    const model = this.model();
    const note = model.note.trim();
    const categories = this.categories();
    return {
      placeId: model.placeId,
      storageId: model.storageId,
      name: model.name.trim(),
      ...(categories.length > 0 ? { categoryIds: categories.map((category) => category.id) } : {}),
      ...(model.blind ? { blind: true } : {}),
      ...(note === '' ? {} : { note }),
    };
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.inventoryForm, {
      action: async () => {
        this.run.begin();
        this.submitting.set(true);
        const body = this.body();
        try {
          const created = await this.api.create(this.groupId(), body, this.run.keyFor(body));
          this.run.done();
          this.saved = true;
          this.toast.success(this.i18n.t('WAREHOUSE.INVENTORY.NEW.DONE'));
          await this.router.navigate(inventoryRoute(this.groupId(), created.id));
          return undefined;
        } catch (error) {
          if (error instanceof ApiError && error.code === 'VALIDATION_ERROR' && error.details.length > 0) {
            return this.run.reject(error, this.inventoryForm);
          }
          this.run.failure.set(openFailure(this.i18n, error));
          return undefined;
        } finally {
          this.submitting.set(false);
        }
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.inventoryForm), { injector: this.injector }),
    });
  }
}
