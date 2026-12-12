import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { form, FormField, submit, TreeValidationResult, validate } from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import {
  fieldErrorMessage,
  focusFirstError,
  serverFieldErrors,
} from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { apiErrorOf } from '../profile/sessions';
import { CalendarApi } from './calendar-api';
import { calendarFailure } from './calendar-format';
import {
  createEventBody,
  EventFields,
  eventFieldsOf,
  eventInstants,
  newEventFields,
  patchEventBody,
} from './calendar-model';
import {
  DateString,
  hasForbiddenCharacters,
  isBeyondHorizon,
  isDateString,
  isTimeString,
} from './calendar-time';
import { VersionedEvent } from './calendar.types';

const HEX = /^#[0-9a-fA-F]{6}$/;

/**
 * The form of a generic event of the calendar (a dialog): a title, a start and an end in the time
 * zone of the point of sale, a description and the colors. A generic event never takes a time away
 * from the appointments. The end must come after the start. A `412` says someone else modified the
 * event; the fields the server refuses (`422`) show their message.
 */
@Component({
  selector: 'fc-event-form',
  imports: [Button, Dialog, FormError, FormField, TextField, Textarea, TPipe],
  templateUrl: './event-form.html',
  styleUrl: './event-form.css',
})
export class EventForm {
  private readonly api = inject(CalendarApi);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly placeId = input.required<string>();
  /** Zone of the point of sale. */
  readonly timeZone = input.required<string>();
  /** Today in the zone of the point of sale: the horizon of 24 months starts from it. */
  readonly today = input.required<DateString>();
  /** The day a new event opens on. */
  readonly initialDate = input.required<DateString>();
  /** The time a new event opens at (`HH:mm`). */
  readonly initialTime = input('09:00');
  /** The event to modify with its version, `null` for a new one. */
  readonly current = input<VersionedEvent | null>(null);
  /** The event was saved. */
  readonly saved = output<VersionedEvent>();
  /** The dialog closed. */
  readonly closed = output<void>();
  /** Someone else modified the event: the page has to read it again. */
  readonly stale = output<void>();

  protected readonly open = signal(true);
  protected readonly editing = computed(() => this.current() !== null);
  private readonly original = computed<EventFields | null>(() => {
    const current = this.current();
    return current === null ? null : eventFieldsOf(current.item, this.timeZone());
  });
  protected readonly fields = linkedSignal<EventFields>(
    () => ({
      ...(this.original() ??
        newEventFields(this.initialDate(), this.initialTime(), this.timeZone())),
    }),
  );
  protected readonly eventForm = form(this.fields, (path) => {
    validate(path.title, ({ value }) => (value().trim() === '' ? { kind: 'required' } : undefined));
    // A legacy text with `<` or `>` is only a problem once the user changes it.
    validate(path.title, ({ value }) =>
      hasForbiddenCharacters(value()) && value() !== this.original()?.title
        ? { kind: 'forbiddenCharacters' }
        : undefined,
    );
    validate(path.description, ({ value }) =>
      hasForbiddenCharacters(value()) && value() !== this.original()?.description
        ? { kind: 'forbiddenCharacters' }
        : undefined,
    );
    validate(path.startDate, ({ value }) =>
      isBeyondHorizon(value(), this.today()) && value() !== this.original()?.startDate
        ? { kind: 'tooFar' }
        : undefined,
    );
    for (const day of [path.startDate, path.endDate]) {
      validate(day, ({ value }) => (isDateString(value()) ? undefined : { kind: value() === '' ? 'required' : 'format' }));
    }
    for (const time of [path.startTime, path.endTime]) {
      validate(time, ({ value }) => (isTimeString(value()) ? undefined : { kind: value() === '' ? 'required' : 'format' }));
    }
    validate(path.endTime, () => {
      const fields = this.fields();
      const ready =
        isDateString(fields.startDate) &&
        isDateString(fields.endDate) &&
        isTimeString(fields.startTime) &&
        isTimeString(fields.endTime);
      if (!ready) {
        return undefined;
      }
      const { start, end } = eventInstants(fields, this.timeZone());
      return end > start ? undefined : { kind: 'incorrect' };
    });
    validate(path.background, ({ value }) => (HEX.test(value()) ? undefined : { kind: 'format' }));
    validate(path.text, ({ value }) => (HEX.test(value()) ? undefined : { kind: 'format' }));
  });

  protected readonly patch = computed(() => {
    const original = this.original();
    return original === null ? null : patchEventBody(original, this.fields(), this.timeZone());
  });
  protected readonly unchanged = computed(() => {
    const patch = this.patch();
    return patch !== null && Object.keys(patch).length === 0;
  });
  protected readonly failure = signal<string | null>(null);
  protected readonly staleVersion = signal(false);
  protected readonly submitting = computed(() => this.eventForm().submitting());

  protected fieldError(
    name: 'title' | 'description' | 'startDate' | 'startTime' | 'endDate' | 'endTime' | 'background' | 'text',
  ): string | null {
    return fieldErrorMessage(this.i18n, this.eventForm[name]());
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.eventForm, {
      action: async () => {
        this.failure.set(null);
        this.staleVersion.set(false);
        const current = this.current();
        try {
          let result: VersionedEvent;
          if (current === null) {
            const body = createEventBody(this.placeId(), this.fields(), this.timeZone());
            result = await this.api.createEvent(this.groupId(), body, this.key.forBody(body));
          } else {
            result = await this.api.patchEvent(
              this.groupId(),
              current.item.id,
              this.patch()!,
              current.etag,
            );
          }
          this.key.reset();
          this.saved.emit(result);
          return undefined;
        } catch (error) {
          return this.reject(error);
        }
      },
      onInvalid: () =>
        afterNextRender(() => focusFirstError(this.eventForm), { injector: this.injector }),
    });
  }

  private reject(error: unknown): TreeValidationResult {
    const api = apiErrorOf(error);
    if (api?.status === 412 || api?.code === 'CONFLICT') {
      this.staleVersion.set(true);
      this.failure.set(this.i18n.t('CALENDAR.EVENT.STALE'));
      return undefined;
    }
    if (api?.code === 'VALIDATION_ERROR' && api.details.length > 0) {
      // The server refuses a start beyond the horizon as `incorrect`: say why.
      const tooFar = isBeyondHorizon(this.fields().startDate, this.today());
      const details = api.details.map((detail) =>
        detail.field === 'start' && detail.issue === 'incorrect' && tooFar
          ? { field: 'startDate', issue: 'tooFar' }
          : detail,
      );
      const mapped = serverFieldErrors(this.i18n, new ApiError({ status: 422, code: api.code, message: api.message, details }), {
        startDate: this.eventForm.startDate,
        title: this.eventForm.title,
        description: this.eventForm.description,
        start: this.eventForm.startTime,
        end: this.eventForm.endTime,
        'colors.background': this.eventForm.background,
        'colors.text': this.eventForm.text,
      });
      if (mapped.unmatched) {
        this.failure.set(this.i18n.t('ERRORS.API.VALIDATION_ERROR'));
      }
      return mapped.errors;
    }
    this.failure.set(calendarFailure(this.i18n, error));
    return undefined;
  }
}
