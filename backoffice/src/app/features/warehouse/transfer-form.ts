import { afterNextRender, Component, computed, inject, Injector, input, signal } from '@angular/core';
import { applyEach, FieldTree, form, FormField, ReadonlyFieldTree, submit, validate } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ServerClock } from '../../core/session/server-clock';
import { SessionService } from '../../core/session/session.service';
import { fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { Button } from '../../shared/ui/button/button';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { parseDecimal } from '../documents/editor/editor-model';
import { dateTimeIssue, dateTimeLocal, emptyLine, instantOf, LineModel, linesTouched, mergeLines, pickProduct, quantityIssue, withoutLine, withTracked } from './movement-model';
import { LineMerge, LinePick, LineTrackedChange, MovementLines } from './movement-lines';
import { SubmitRun } from './movement-submit';
import { StorageSelect } from './storage-select';
import { derivedQuantity, isDerived, trackedBody, trackedIssue } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { SetupPlace, warehouseRoute } from './warehouse.types';

/** A storage in a form: its point of sale and the storage. */
export interface StorageModel {
  readonly placeId: string;
  readonly storageId: string;
}

/** The data of a transfer in the form. */
export interface TransferModel {
  readonly dateTime: string;
  readonly from: StorageModel;
  readonly to: StorageModel;
  readonly note: string;
  readonly lines: LineModel[];
}

/**
 * The form of a transfer between two storages (`POST …/warehouse/transfers`): when, the storage of origin, the storage of
 * destination, a note and the quantities. The two storages are of the same company (the destination offers only the points
 * of sale of the company of the origin) and are not the same one. One operation writes the unload and the load together.
 */
@Component({
  selector: 'fc-transfer-form',
  imports: [ActionBar, Button, FormError, FormField, MovementLines, StorageSelect, TextField, Textarea, TPipe],
  templateUrl: './transfer-form.html',
  styleUrl: './transfer-form.css',
})
export class TransferForm {
  private readonly api = inject(WarehouseApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly run = new SubmitRun(this.i18n);

  readonly groupId = input.required<string>();
  /** The points of sale the user may write in, with their company and storages. */
  readonly places = input.required<readonly SetupPlace[]>();
  readonly currency = input.required<string>();

  private nextKey = 1;
  protected readonly submitting = signal(false);
  protected readonly model = signal<TransferModel>({
    dateTime: dateTimeLocal(this.clock.nowSeconds()),
    from: { placeId: '', storageId: '' },
    to: { placeId: '', storageId: '' },
    note: '',
    lines: [emptyLine(this.nextKey++)],
  });
  private readonly saved = signal(false);
  /** Whether the form has work in it that leaving would lose (nothing once the transfer is written). */
  readonly dirty = computed(() => !this.saved() && (linesTouched(this.model().lines) || this.model().note.trim() !== ''));
  /** The destination is in the company of the origin. */
  protected readonly toPlaces = computed<SetupPlace[]>(() => {
    const origin = this.places().find((place) => place.id === this.model().from.placeId);
    return this.places().filter((place) => origin === undefined || place.companyId === origin.companyId);
  });
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? (text) => this.api.products(this.groupId(), text, false) : null,
  );

  protected readonly transferForm: FieldTree<TransferModel> = form(this.model, (path) => {
    const required = (value: string) => (value === '' ? { kind: 'required' } : undefined);
    const number = (issue: string | undefined) => (issue === undefined ? undefined : { kind: issue });
    validate(path.dateTime, ({ value }) => number(dateTimeIssue(value())));
    validate(path.from.placeId, ({ value }) => required(value()));
    validate(path.from.storageId, ({ value }) => required(value()));
    validate(path.to.placeId, ({ value }) => required(value()));
    validate(path.to.storageId, ({ value, valueOf }) =>
      value() === '' ? { kind: 'required' } : value() === valueOf(path.from.storageId) && valueOf(path.to.placeId) === valueOf(path.from.placeId) ? { kind: 'incorrect' } : undefined,
    );
    applyEach(path.lines, (line) => {
      validate(line.productId, ({ value, valueOf }) => (value() === '' ? { kind: 'required' } : valueOf(path.lines).filter((other) => other.productId === value()).length > 1 ? { kind: 'duplicate' } : undefined));
      validate(line.quantity, ({ value, valueOf }) => (isDerived(valueOf(line.tracked)) ? undefined : number(quantityIssue(value(), false))));
      validate(line.tracked, ({ value }) => number(trackedIssue(value(), 'transfer') === undefined ? undefined : 'incorrect'));
    });
  });

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  /** A change of the origin clears the destination when it is no longer of the same company. */
  protected onFromPlace(placeId: string): void {
    const company = this.places().find((place) => place.id === placeId)?.companyId;
    const keep = this.places().find((place) => place.id === this.model().to.placeId)?.companyId === company;
    this.model.update((model) => ({ ...model, from: { placeId, storageId: '' }, to: keep ? model.to : { placeId: '', storageId: '' } }));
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

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.transferForm, {
      action: async () => {
        this.run.begin();
        this.submitting.set(true);
        const model = this.model();
        const body = {
          date: instantOf(model.dateTime),
          from: { placeId: model.from.placeId, storageId: model.from.storageId },
          to: { placeId: model.to.placeId, storageId: model.to.storageId },
          ...(model.note.trim() === '' ? {} : { note: model.note.trim() }),
          lines: model.lines.map((line) => ({ productId: line.productId, quantity: isDerived(line.tracked) ? derivedQuantity(line.tracked) : Number(parseDecimal(line.quantity)), ...trackedBody(line.tracked, 'transfer') })),
        };
        try {
          const result = await this.api.createOperation(this.groupId(), 'transfers', body, this.run.keyFor(body));
          this.run.done();
          this.saved.set(true);
          this.toast.success(this.i18n.t('WAREHOUSE.NEW.TRANSFER_DONE'));
          await this.router.navigate(warehouseRoute(this.groupId(), 'movements', result.movements[0].id));
          return undefined;
        } catch (error) {
          return this.run.reject(error, this.transferForm);
        } finally {
          this.submitting.set(false);
        }
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.transferForm), { injector: this.injector }),
    });
  }
}
