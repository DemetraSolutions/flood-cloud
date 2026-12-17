import { afterNextRender, Component, computed, inject, Injector, input, signal } from '@angular/core';
import { applyEach, FieldTree, form, FormField, ReadonlyFieldTree, submit, validate } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { Button } from '../../shared/ui/button/button';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { isDay } from '../documents/documents-query';
import {
  dateTimeIssue,
  dateTimeLocal,
  emptyLine,
  instantOf,
  LineModel,
  linesTouched,
  mergeLines,
  optionalIssue,
  pickProduct,
  quantityIssue,
  stockLineBody,
  withoutLine,
  withTracked,
} from './movement-model';
import { LoadImport } from './load-import';
import { LoadPreview, previewDateTime, previewLines } from './load-preview';
import { LineMerge, LinePick, LineTrackedChange, MovementLines } from './movement-lines';
import { SubmitRun } from './movement-submit';
import { StorageSelect } from './storage-select';
import { isDerived, TrackedKind, trackedIssue } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { ruleTypeOf, SetupPlace, SetupRule, warehouseRoute } from './warehouse.types';

/** The data of a load or an unload in the form: every number is the text the user typed. */
export interface StockModel {
  readonly dateTime: string;
  readonly placeId: string;
  readonly storageId: string;
  readonly ruleId: string;
  readonly supplierId: string;
  readonly supplierLabel: string;
  readonly customerId: string;
  readonly customerLabel: string;
  readonly listId: string;
  readonly documentType: string;
  readonly documentNumber: string;
  readonly documentDate: string;
  readonly note: string;
  readonly lines: LineModel[];
}

/** The price lists a supplier has, by supplier, as the search of the suppliers saw them. */
type SupplierLists = Readonly<Record<string, readonly { readonly id: string; readonly name: string }[]>>;

/**
 * The form of a manual load (`L`) or unload (`D`): when, where (point of sale and storage), the rule (only the ones of the
 * kind), the supplier (required, optional or none, as the rule says: with it the lines carry price, tax and discounts), the
 * document it comes with, a note and the lines. The server calculates the discounted prices again and reads the rest; a
 * `422` goes under the field it names, a `409` (a storage being reset, an inventory open) is explained, and the form is
 * kept as it is on any failure. The `Idempotency-Key` stays the same on a retry. On success the page of the movement opens.
 */
@Component({
  selector: 'fc-stock-form',
  imports: [ActionBar, Button, FormError, FormField, LoadImport, MovementLines, SearchCombobox, Select, StorageSelect, TextField, Textarea, TPipe],
  templateUrl: './stock-form.html',
  styleUrl: './stock-form.css',
})
export class StockForm {
  private readonly api = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly run = new SubmitRun(this.i18n);

  readonly groupId = input.required<string>();
  /** `L` for a load, `D` for an unload. */
  readonly type = input.required<'L' | 'D'>();
  /** The points of sale the user may write in, with their storages. */
  readonly places = input.required<readonly SetupPlace[]>();
  /** The rules of the group. */
  readonly rules = input.required<readonly SetupRule[]>();
  readonly currency = input.required<string>();

  private nextKey = 1;
  protected readonly submitting = signal(false);
  protected readonly model = signal<StockModel>({
    dateTime: dateTimeLocal(this.clock.nowSeconds()),
    placeId: '',
    storageId: '',
    ruleId: '',
    supplierId: '',
    supplierLabel: '',
    customerId: '',
    customerLabel: '',
    listId: '',
    documentType: '',
    documentNumber: '',
    documentDate: '',
    note: '',
    lines: [emptyLine(this.nextKey++)],
  });

  /** Whether the form has work in it that leaving would lose (nothing once the movement is written). */
  readonly dirty = computed(() => {
    const model = this.model();
    return !this.saved() && (linesTouched(model.lines) || model.note.trim() !== '' || model.documentNumber.trim() !== '' || model.supplierId !== '');
  });
  private readonly saved = signal(false);

  // ---- The rule and what it asks ----------------------------------------------------------------

  protected readonly ruleOptions = computed<SelectOption[]>(() => {
    const kind = ruleTypeOf(this.type());
    return this.rules()
      .filter((rule) => rule.type === kind)
      .map((rule) => ({ value: rule.id, label: rule.name }));
  });
  protected readonly needsSupplier = computed(() => this.ruleOf(this.model().ruleId)?.counterpart === 'suppliers');
  protected readonly allowsCustomer = computed(() => this.ruleOf(this.model().ruleId)?.counterpart === 'customers');

  private readonly supplierLists = signal<SupplierLists>({});
  protected readonly listOptions = computed<SelectOption[]>(() => (this.supplierLists()[this.model().supplierId] ?? []).map((list) => ({ value: list.id, label: list.name })));
  protected readonly canReadProducts = computed(() => this.session.can('products:read'));
  protected readonly supplierSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.canReadProducts()
      ? async (text) => {
          const page = await this.reference.lookup(this.groupId(), 'suppliers', { q: text, limit: 25 });
          this.supplierLists.update((known) => ({ ...known, ...Object.fromEntries(page.data.map((item) => [item.id, item.priceLists ?? []])) }));
          return page.data.map((item) => ({ value: item.id, label: item.name }));
        }
      : null,
  );
  protected readonly customerSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.canReadProducts() ? async (text) => (await this.reference.lookup(this.groupId(), 'customers', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name })) : null,
  );
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.canReadProducts() ? (text) => this.api.products(this.groupId(), text, false) : null,
  );
  protected readonly trackedKind = computed<TrackedKind>(() => (this.type() === 'L' ? 'load' : 'unload'));
  protected readonly formId = computed(() => `movement-form-${this.type()}`);
  protected readonly titleKey = computed(() => (this.type() === 'L' ? 'WAREHOUSE.NEW.LOAD_SUBMIT' : 'WAREHOUSE.NEW.UNLOAD_SUBMIT'));

  // ---- The form ---------------------------------------------------------------------------------

  protected readonly stockForm: FieldTree<StockModel> = form(this.model, (path) => {
    const required = (value: string) => (value === '' ? { kind: 'required' } : undefined);
    const text = (value: string, max: number) => (value.length > max ? { kind: 'maxLength' } : undefined);
    const number = (issue: string | undefined) => (issue === undefined ? undefined : { kind: issue });
    validate(path.dateTime, ({ value }) => number(dateTimeIssue(value())));
    validate(path.placeId, ({ value }) => required(value()));
    validate(path.storageId, ({ value }) => required(value()));
    validate(path.ruleId, ({ value }) => required(value()));
    validate(path.supplierId, ({ value }) => (this.needsSupplier() ? required(value()) : undefined));
    validate(path.documentType, ({ value }) => text(value(), 40));
    validate(path.documentNumber, ({ value }) => text(value(), 40));
    validate(path.documentDate, ({ value }) => (value() === '' || isDay(value()) ? undefined : { kind: 'format' }));
    applyEach(path.lines, (line) => {
      validate(line.productId, ({ value, valueOf }) => (value() === '' ? { kind: 'required' } : valueOf(path.lines).filter((other) => other.productId === value()).length > 1 ? { kind: 'duplicate' } : undefined));
      validate(line.quantity, ({ value, valueOf }) => (isDerived(valueOf(line.tracked)) ? undefined : number(quantityIssue(value(), false))));
      validate(line.tracked, ({ value }) => number(trackedIssue(value(), this.trackedKind()) === undefined ? undefined : 'incorrect'));
      validate(line.price, ({ value }) => number(optionalIssue(value(), 1_000_000_000)));
      validate(line.tax, ({ value }) => number(optionalIssue(value(), 100)));
      validate(line.discount1, ({ value }) => number(optionalIssue(value(), 100)));
      validate(line.discount2, ({ value }) => number(optionalIssue(value(), 100)));
      validate(line.discount3, ({ value }) => number(optionalIssue(value(), 100)));
      validate(line.supplierCode, ({ value }) => text(value(), 64));
      validate(line.supplierName, ({ value }) => text(value(), 200));
    });
  });

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  // ---- What the user changes ----------------------------------------------------------------------

  protected onPlace(placeId: string): void {
    this.model.update((model) => ({ ...model, placeId, storageId: '' }));
  }

  protected onStorage(storageId: string): void {
    this.model.update((model) => ({ ...model, storageId }));
  }

  /** A rule that does not ask for a supplier (or a customer) drops the one chosen. */
  protected onRule(ruleId: string): void {
    const counterpart = this.ruleOf(ruleId)?.counterpart;
    this.model.update((model) => ({
      ...model,
      ruleId,
      supplierId: counterpart === 'suppliers' ? model.supplierId : '',
      supplierLabel: counterpart === 'suppliers' ? model.supplierLabel : '',
      listId: counterpart === 'suppliers' ? model.listId : '',
      customerId: counterpart === 'customers' ? model.customerId : '',
      customerLabel: counterpart === 'customers' ? model.customerLabel : '',
    }));
  }

  protected onSupplier(option: SearchOption | null): void {
    this.model.update((model) => ({ ...model, supplierId: option?.value ?? '', supplierLabel: option?.label ?? '', listId: '' }));
  }

  protected onCustomer(option: SearchOption | null): void {
    this.model.update((model) => ({ ...model, customerId: option?.value ?? '', customerLabel: option?.label ?? '' }));
  }

  /**
   * Fills the form with the load read from an electronic invoice: the day, the rule proposed (the one the form has when the
   * group has none), the supplier when it is among the contacts (else it is left to the user), the document and the lines
   * (the unmatched ones without a product). The user reviews it all and saves it as any other load.
   */
  protected onImported(preview: LoadPreview): void {
    const rule = this.rules().find((item) => item.id === preview.suggestedRuleId);
    const supplier = preview.supplier.match.kind === 'existing' ? preview.supplier.match : null;
    const lines = previewLines(preview.lines, this.nextKey);
    this.nextKey += lines.length;
    this.model.update((model) => ({
      ...model,
      dateTime: previewDateTime(preview),
      ruleId: rule?.id ?? model.ruleId,
      supplierId: supplier?.contactId ?? '',
      supplierLabel: supplier?.displayName ?? '',
      listId: '',
      documentType: preview.document.type.slice(0, 40),
      documentNumber: preview.document.number.slice(0, 40),
      documentDate: preview.document.date.slice(0, 10),
      lines: lines.length > 0 ? lines : model.lines,
    }));
  }

  protected addLine(): void {
    this.model.update((model) => ({ ...model, lines: [...model.lines, emptyLine(this.nextKey++)] }));
  }

  protected removeLine(index: number): void {
    this.model.update((model) => ({ ...model, lines: withoutLine(model.lines, index) }));
  }

  protected onPick(pick: LinePick): void {
    this.model.update((model) => ({ ...model, lines: pickProduct(model.lines, pick.index, pick.option) }));
  }

  protected onTracked(change: LineTrackedChange): void {
    this.model.update((model) => ({ ...model, lines: withTracked(model.lines, change.index, change.value) }));
  }

  protected onMerge(merge: LineMerge): void {
    this.model.update((model) => ({ ...model, lines: mergeLines(model.lines, merge.from, merge.into) }));
  }

  private ruleOf(id: string): SetupRule | undefined {
    return this.rules().find((rule) => rule.id === id);
  }

  // ---- Saving -----------------------------------------------------------------------------------

  /** The body of the request. */
  private body(): object {
    const model = this.model();
    const supplier = this.needsSupplier();
    const optional = (name: string, value: string): Record<string, string> => (value.trim() === '' ? {} : { [name]: value.trim() });
    return {
      type: this.type(),
      date: instantOf(model.dateTime),
      placeId: model.placeId,
      storageId: model.storageId,
      ruleId: model.ruleId,
      ...(supplier ? optional('supplierId', model.supplierId) : {}),
      ...optional('customerId', model.customerId),
      ...optional('documentType', model.documentType),
      ...optional('documentNumber', model.documentNumber),
      ...optional('documentDate', model.documentDate),
      ...optional('note', model.note),
      lines: model.lines.map((line) => stockLineBody(line, supplier, model.listId, this.trackedKind())),
    };
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.stockForm, {
      action: async () => {
        this.run.begin();
        this.submitting.set(true);
        const body = this.body();
        try {
          const created = await this.api.createMovement(this.groupId(), body, this.run.keyFor(body));
          this.run.done();
          this.saved.set(true);
          this.toast.success(this.i18n.t(this.type() === 'L' ? 'WAREHOUSE.NEW.LOAD_DONE' : 'WAREHOUSE.NEW.UNLOAD_DONE'));
          await this.router.navigate(warehouseRoute(this.groupId(), 'movements', created.id));
          return undefined;
        } catch (error) {
          return this.run.reject(error, this.stockForm);
        } finally {
          this.submitting.set(false);
        }
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.stockForm), { injector: this.injector }),
    });
  }
}
