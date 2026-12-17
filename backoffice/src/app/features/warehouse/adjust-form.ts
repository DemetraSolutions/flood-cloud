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
import { dateTimeIssue, dateTimeLocal, emptyLine, instantOf, LineModel, linesTouched, pickProduct, quantityIssue, withoutLine, withTracked } from './movement-model';
import { LinePick, LineTrackedChange, MovementLines } from './movement-lines';
import { SubmitRun } from './movement-submit';
import { StorageSelect } from './storage-select';
import { isDerived, trackedBody, trackedIssue } from './tracking.types';
import { WarehouseApi } from './warehouse-api';
import { SetupPlace, warehouseRoute } from './warehouse.types';

/** The data of a correction in the form. */
export interface AdjustModel {
  readonly dateTime: string;
  readonly placeId: string;
  readonly storageId: string;
  readonly note: string;
  readonly lines: LineModel[];
}

/**
 * The form of an inventory correction (`POST …/warehouse/adjustments`): when, where, a note and, for each product, the
 * quantity counted. The user does not write the difference: the server reads the stock inside the transaction and writes
 * it (a load for what is more, an unload for what is less). It answers "no difference" when nothing changed, and the page
 * says so; otherwise the movements created are opened (the first one, with the others linked from it).
 */
@Component({
  selector: 'fc-adjust-form',
  imports: [ActionBar, Button, FormError, FormField, MovementLines, StorageSelect, TextField, Textarea, TPipe],
  templateUrl: './adjust-form.html',
  styleUrl: './adjust-form.css',
})
export class AdjustForm {
  private readonly api = inject(WarehouseApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(ServerClock);
  protected readonly i18n = inject(I18nService);
  protected readonly run = new SubmitRun(this.i18n);

  readonly groupId = input.required<string>();
  /** The points of sale the user may write in. */
  readonly places = input.required<readonly SetupPlace[]>();
  readonly currency = input.required<string>();

  private nextKey = 1;
  protected readonly submitting = signal(false);
  /** The correction found no difference: nothing was written. */
  protected readonly unchanged = signal(false);
  protected readonly model = signal<AdjustModel>({
    dateTime: dateTimeLocal(this.clock.nowSeconds()),
    placeId: '',
    storageId: '',
    note: '',
    lines: [emptyLine(this.nextKey++)],
  });
  private readonly saved = signal(false);
  /** Whether the form has work in it that leaving would lose (nothing once the correction is written). */
  readonly dirty = computed(() => !this.saved() && (linesTouched(this.model().lines) || this.model().note.trim() !== ''));
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read') ? (text) => this.api.products(this.groupId(), text, false) : null,
  );

  protected readonly adjustForm: FieldTree<AdjustModel> = form(this.model, (path) => {
    const required = (value: string) => (value === '' ? { kind: 'required' } : undefined);
    const number = (issue: string | undefined) => (issue === undefined ? undefined : { kind: issue });
    validate(path.dateTime, ({ value }) => number(dateTimeIssue(value())));
    validate(path.placeId, ({ value }) => required(value()));
    validate(path.storageId, ({ value }) => required(value()));
    applyEach(path.lines, (line) => {
      validate(line.productId, ({ value, valueOf }) => (value() === '' ? { kind: 'required' } : valueOf(path.lines).filter((other) => other.productId === value()).length > 1 ? { kind: 'duplicate' } : undefined));
      validate(line.quantity, ({ value, valueOf }) => (isDerived(valueOf(line.tracked)) ? undefined : number(quantityIssue(value(), true))));
      validate(line.tracked, ({ value }) => number(trackedIssue(value(), 'adjust') === undefined ? undefined : 'incorrect'));
    });
  });

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected onPlace(placeId: string): void {
    this.model.update((model) => ({ ...model, placeId, storageId: '' }));
  }

  protected onStorage(storageId: string): void {
    this.model.update((model) => ({ ...model, storageId }));
  }

  protected addLine(): void {
    this.model.update((model) => ({ ...model, lines: [...model.lines, emptyLine(this.nextKey++)] }));
  }

  protected removeLine(index: number): void {
    this.model.update((model) => ({ ...model, lines: withoutLine(model.lines, index) }));
  }

  protected onTracked(change: LineTrackedChange): void {
    this.model.update((model) => ({ ...model, lines: withTracked(model.lines, change.index, change.value) }));
  }

  protected onPick(pick: LinePick): void {
    this.model.update((model) => ({ ...model, lines: pickProduct(model.lines, pick.index, pick.option) }));
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.adjustForm, {
      action: async () => {
        this.run.begin();
        this.unchanged.set(false);
        this.submitting.set(true);
        const model = this.model();
        const body = {
          date: instantOf(model.dateTime),
          placeId: model.placeId,
          storageId: model.storageId,
          ...(model.note.trim() === '' ? {} : { note: model.note.trim() }),
          lines: model.lines.map((line) => ({
            productId: line.productId,
            // A product counted by lot or serial number is counted by those: the server adds the counts up.
            ...(isDerived(line.tracked) ? {} : { countedQuantity: Number(parseDecimal(line.quantity)) }),
            ...trackedBody(line.tracked, 'adjust'),
          })),
        };
        try {
          const result = await this.api.createOperation(this.groupId(), 'adjustments', body, this.run.keyFor(body));
          this.run.done();
          if (result.unchanged || result.movements.length === 0) {
            this.unchanged.set(true);
            return undefined;
          }
          this.saved.set(true);
          this.toast.success(this.i18n.t('WAREHOUSE.NEW.ADJUST_DONE', { count: result.movements.length }));
          await this.router.navigate(warehouseRoute(this.groupId(), 'movements', result.movements[0].id));
          return undefined;
        } catch (error) {
          return this.run.reject(error, this.adjustForm);
        } finally {
          this.submitting.set(false);
        }
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.adjustForm), { injector: this.injector }),
    });
  }
}
