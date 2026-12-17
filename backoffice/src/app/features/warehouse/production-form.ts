import { afterNextRender, Component, computed, inject, Injector, input, resource, signal } from '@angular/core';
import { FieldTree, form, FormField, ReadonlyFieldTree, submit, validate } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { fieldErrorMessage, focusFirstError, SERVER_ERROR_KIND } from '../../shared/forms/form-errors';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { Button } from '../../shared/ui/button/button';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { formatQuantity } from '../documents/documents-format';
import { parseDecimal } from '../documents/editor/editor-model';
import { GroupFeatures } from '../../core/groups/group-features';
import { dateTimeIssue, dateTimeLocal, instantOf, quantityIssue } from './movement-model';
import { LineTracking } from './line-tracking';
import { SubmitRun } from './movement-submit';
import { StorageModel } from './transfer-form';
import { StorageSelect } from './storage-select';
import { derivedQuantity, isDerived, NO_TRACKED, TrackedPart, trackedBody, trackedIssue } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { SetupPlace, warehouseRoute } from './warehouse.types';

/** The data of a production in the form. */
export interface ProductionModel {
  readonly dateTime: string;
  readonly productId: string;
  readonly productLabel: string;
  readonly quantity: string;
  readonly from: StorageModel;
  readonly to: StorageModel;
  readonly note: string;
  /** The lot or serial numbers of the finished product, when it is tracked. */
  readonly tracked: TrackedPart;
}

/** A component of the product with the quantity the production consumes, as the preview shows it. */
export interface Consumption {
  readonly productId: string;
  readonly name: string;
  readonly quantity: number;
}

/**
 * The form of a production (`POST …/warehouse/productions`): a product with a bill of materials, the quantity made, the
 * storage the components come out of and the one the finished product goes into (the same, or another of the same
 * company), a date and a note. The preview shows the components the production consumes (quantity × dose × (1 + waste)),
 * as far as the product lets the page know them: the server calculates them again and has the last word.
 */
@Component({
  selector: 'fc-production-form',
  imports: [ActionBar, Button, FormError, FormField, LineTracking, SearchCombobox, StorageSelect, TextField, Textarea, TPipe],
  templateUrl: './production-form.html',
  styleUrl: './production-form.css',
})
export class ProductionForm {
  private readonly api = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly run = new SubmitRun(this.i18n);

  readonly groupId = input.required<string>();
  /** The points of sale the user may write in. */
  readonly places = input.required<readonly SetupPlace[]>();

  protected readonly submitting = signal(false);
  protected readonly model = signal<ProductionModel>({
    dateTime: dateTimeLocal(this.clock.nowSeconds()),
    productId: '',
    productLabel: '',
    quantity: '',
    from: { placeId: '', storageId: '' },
    to: { placeId: '', storageId: '' },
    note: '',
    tracked: NO_TRACKED,
  });
  private readonly saved = signal(false);
  /** Whether the form has work in it that leaving would lose (nothing once the production is written). */
  readonly dirty = computed(() => !this.saved() && (this.model().productId !== '' || this.model().quantity.trim() !== '' || this.model().note.trim() !== ''));
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? (text) => this.api.products(this.groupId(), text, true) : null,
  );

  /** Lots and serial numbers are asked only in a group with stock tracking, to who reads the products. */
  protected readonly trackingOn = computed(() => this.features.enabled('stockTracking') && this.session.can('products:read'));
  /** The quantity made comes from the lots or serial numbers of the finished product. */
  protected readonly derived = computed(() => isDerived(this.model().tracked));
  protected readonly madeText = computed(() => formatQuantity(this.i18n, derivedQuantity(this.model().tracked)));
  protected readonly madeQuantity = computed(() => (this.derived() ? derivedQuantity(this.model().tracked) : parseDecimal(this.model().quantity)));

  // ---- The preview of what is consumed ------------------------------------------------------------

  private readonly bill = resource({
    params: () => (this.model().productId === '' || !this.session.can('products:read') ? undefined : { group: this.groupId(), product: this.model().productId }),
    loader: async ({ params }) => {
      const components = await this.api.components(params.group, params.product);
      const names = await this.reference.lookupNames(params.group, 'products', components.map((component) => component.productId));
      return components.map((component) => ({ component, name: names[component.productId] ?? component.productId }));
    },
  });
  protected readonly billFailed = computed(() => this.bill.error() !== undefined);
  protected readonly consumptions = computed<Consumption[] | null>(() => {
    const made = this.madeQuantity();
    if (!this.bill.hasValue()) {
      return null;
    }
    return this.bill.value().map(({ component, name }) => ({
      productId: component.productId,
      name,
      quantity: made === null ? 0 : Math.round(made * component.quantity * (1 + component.waste / 100) * 1e6) / 1e6,
    }));
  });
  protected readonly consumptionRows = computed(() => (this.consumptions() ?? []).map((item) => ({ ...item, text: formatQuantity(this.i18n, item.quantity) })));

  protected readonly productionForm: FieldTree<ProductionModel> = form(this.model, (path) => {
    const required = (value: string) => (value === '' ? { kind: 'required' } : undefined);
    validate(path.dateTime, ({ value }) => {
      const issue = dateTimeIssue(value());
      return issue === undefined ? undefined : { kind: issue };
    });
    validate(path.productId, ({ value }) => required(value()));
    validate(path.quantity, ({ value, valueOf }) => {
      const issue = isDerived(valueOf(path.tracked)) ? undefined : quantityIssue(value(), false);
      return issue === undefined ? undefined : { kind: issue };
    });
    validate(path.tracked, ({ value }) => (trackedIssue(value(), 'production') === undefined ? undefined : { kind: 'incorrect' }));
    validate(path.from.placeId, ({ value }) => required(value()));
    validate(path.from.storageId, ({ value }) => required(value()));
    validate(path.to.placeId, ({ value }) => required(value()));
    validate(path.to.storageId, ({ value }) => required(value()));
  });

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  /** The server's refusal for the lots or serial numbers of the finished product. */
  protected serverIssue(): string | null {
    return this.productionForm.tracked().errors().find((error) => error.kind === SERVER_ERROR_KIND)?.message ?? null;
  }

  protected onProduct(option: SearchOption | null): void {
    this.model.update((model) => ({ ...model, productId: option?.value ?? '', productLabel: option?.label ?? '', tracked: NO_TRACKED }));
  }

  protected onTracked(tracked: TrackedPart): void {
    this.model.update((model) => ({ ...model, tracked }));
  }

  protected onFromPlace(placeId: string): void {
    this.model.update((model) => ({ ...model, from: { placeId, storageId: '' } }));
  }

  protected onFromStorage(storageId: string): void {
    this.model.update((model) => ({ ...model, from: { ...model.from, storageId } }));
  }

  protected onToPlace(placeId: string): void {
    this.model.update((model) => ({ ...model, to: { placeId, storageId: '' } }));
  }

  protected onToStorage(storageId: string): void {
    this.model.update((model) => ({ ...model, to: { ...model.to, storageId } }));
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.productionForm, {
      action: async () => {
        this.run.begin();
        this.submitting.set(true);
        const model = this.model();
        const body = {
          date: instantOf(model.dateTime),
          productId: model.productId,
          quantity: this.derived() ? derivedQuantity(model.tracked) : Number(parseDecimal(model.quantity)),
          ...trackedBody(model.tracked, 'production'),
          from: { placeId: model.from.placeId, storageId: model.from.storageId },
          to: { placeId: model.to.placeId, storageId: model.to.storageId },
          ...(model.note.trim() === '' ? {} : { note: model.note.trim() }),
        };
        try {
          const result = await this.api.createOperation(this.groupId(), 'productions', body, this.run.keyFor(body));
          this.run.done();
          this.saved.set(true);
          this.toast.success(this.i18n.t('WAREHOUSE.NEW.PRODUCTION_DONE'));
          await this.router.navigate(warehouseRoute(this.groupId(), 'movements', result.movements[0].id));
          return undefined;
        } catch (error) {
          return this.run.reject(error, this.productionForm);
        } finally {
          this.submitting.set(false);
        }
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.productionForm), { injector: this.injector }),
    });
  }
}
