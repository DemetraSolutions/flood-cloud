import { Component, computed, inject, Injector, input, linkedSignal, output, signal, afterNextRender } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { form, FormField, submit, TreeValidationResult, validate } from '@angular/forms/signals';
import { switchMap, timer } from 'rxjs';
import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import {
  fieldErrorMessage,
  focusFirstError,
  serverFieldErrors,
} from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { ContactApi } from '../contacts/contact-api';
import { apiErrorOf } from '../profile/sessions';
import { CalendarApi } from './calendar-api';
import { calendarFailure, customerName } from './calendar-format';
import {
  AppointmentDraft,
  appointmentDraftOf,
  backgroundForStackable,
  createAppointmentBody,
  newAppointmentDraft,
  patchAppointmentBody,
  schedulingMoved,
  selectionsOf,
  ServiceRow,
  totalMinutes,
} from './calendar-model';
import { CalendarSlotPicker } from './calendar-slot-picker';
import { DateString, hasForbiddenCharacters, isBeyondHorizon, isDateString } from './calendar-time';
import {
  Availability,
  AvailabilityRequest,
  CalendarOptions,
  VersionedEvent,
} from './calendar.types';

/** Pause between the last change of the form and the query of the free times, in milliseconds. */
export const AVAILABILITY_DEBOUNCE_MS = 300;

/** Fields of the `422` that are shown under the services, the time and the customer. */
const EXTRA_FIELDS = ['services', 'time', 'customerId'] as const;

/**
 * The form that books a new appointment or modifies one (a dialog). The customer is optional (a
 * search among the contacts), the services are chosen in order with an operator for each when the
 * point of sale lets the user choose, and every change of the day, the customer, the services,
 * the operators or "stackable" asks the server for the free start times (after a short pause, and
 * a newer query cancels the older one). The time is chosen among them and confirmed with the
 * button: nothing is booked by choosing it. A `409 taken` says the time is gone and reads the times
 * again; a `412` says someone else modified the appointment. The data typed by users and customers
 * is only ever shown as text.
 */
@Component({
  selector: 'fc-appointment-form',
  imports: [
    Button,
    CalendarSlotPicker,
    Checkbox,
    Dialog,
    FormError,
    FormField,
    SearchCombobox,
    Select,
    TextField,
    Textarea,
    TPipe,
  ],
  templateUrl: './appointment-form.html',
  styleUrl: './appointment-form.css',
})
export class AppointmentForm {
  private readonly api = inject(CalendarApi);
  private readonly contacts = inject(ContactApi);
  private readonly session = inject(SessionService);
  private readonly i18n = inject(I18nService);
  private readonly injector = inject(Injector);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly placeId = input.required<string>();
  readonly options = input.required<CalendarOptions>();
  /** Today in the zone of the point of sale: the first day that can be booked. */
  readonly today = input.required<DateString>();
  /** The day a new appointment opens on. */
  readonly initialDate = input<DateString | null>(null);
  /** The appointment to modify with its version, `null` for a new one. */
  readonly current = input<VersionedEvent | null>(null);
  /** The appointment was saved. */
  readonly saved = output<VersionedEvent>();
  /** The dialog closed. */
  readonly closed = output<void>();
  /** Someone else modified the appointment: the page has to read it again. */
  readonly stale = output<void>();

  protected readonly open = signal(true);
  protected readonly editing = computed(() => this.current() !== null);
  private readonly original = computed<AppointmentDraft | null>(() => {
    const current = this.current();
    return current === null ? null : appointmentDraftOf(current.item, this.options().timeZone);
  });
  private readonly initial = computed<AppointmentDraft>(
    () => this.original() ?? newAppointmentDraft(this.initialDate() ?? this.today()),
  );

  // What the user edits.
  protected readonly fields = linkedSignal(() => ({ ...this.initial().fields }));
  protected readonly rows = linkedSignal<readonly ServiceRow[]>(() => this.initial().rows);
  protected readonly customerId = linkedSignal<string | null>(() => this.initial().customerId);
  protected readonly customerLabel = linkedSignal<string | null>(() =>
    customerName(this.current()?.item.customer ?? null) || null,
  );
  private readonly pickedTime = linkedSignal(() => this.initial().time);
  private autoTitle = '';

  protected readonly appointmentForm = form(this.fields, (path) => {
    validate(path.date, ({ value }) => {
      const date = value();
      if (!isDateString(date)) {
        return { kind: date === '' ? 'required' : 'format' };
      }
      const unchanged = date === this.original()?.fields.date;
      if (unchanged) {
        return undefined;
      }
      if (date < this.today()) {
        return { kind: 'incorrect' };
      }
      return isBeyondHorizon(date, this.today()) ? { kind: 'tooFar' } : undefined;
    });
    // A legacy text with `<` or `>` is only a problem once the user changes it.
    validate(path.title, ({ value }) =>
      hasForbiddenCharacters(value()) && value() !== this.original()?.fields.title
        ? { kind: 'forbiddenCharacters' }
        : undefined,
    );
    validate(path.description, ({ value }) =>
      hasForbiddenCharacters(value()) && value() !== this.original()?.fields.description
        ? { kind: 'forbiddenCharacters' }
        : undefined,
    );
    validate(path.background, ({ value }) => (/^#[0-9a-fA-F]{6}$/.test(value()) ? undefined : { kind: 'format' }));
    validate(path.text, ({ value }) => (/^#[0-9a-fA-F]{6}$/.test(value()) ? undefined : { kind: 'format' }));
  });

  protected readonly settings = computed(() => this.options().appointment);
  protected readonly staffChoice = computed(() => this.settings().staffChoice);
  protected readonly staffRequired = computed(
    () => this.settings().staffChoice && this.settings().staffChoiceRequired,
  );
  protected readonly canSearchContacts = computed(() => this.session.can('contacts:read'));
  protected readonly search = (text: string): Promise<readonly SearchOption[]> =>
    this.contacts.searchContacts(this.groupId(), text);
  protected readonly total = computed(() => totalMinutes(this.rows(), this.options()));

  // Separate computeds: the query must not change (and ask again) when another field is edited.
  private readonly day = computed(() => this.fields().date);
  private readonly stackable = computed(() => this.fields().stackable);

  /** The query of the free times; `null` while the form cannot ask yet. */
  protected readonly query = computed<AvailabilityRequest | null>(() => {
    const date = this.day();
    const rows = this.rows();
    const validDate =
      isDateString(date) &&
      (date >= this.today() || date === this.original()?.fields.date) &&
      !isBeyondHorizon(date, this.today());
    if (rows.length === 0 || !validDate) {
      return null;
    }
    const customerId = this.customerId();
    const excluded = this.current()?.item.id;
    return {
      placeId: this.placeId(),
      date,
      services: selectionsOf(rows, this.staffChoice()),
      ...(customerId === null ? {} : { customerId }),
      stackable: this.stackable(),
      ...(excluded === undefined ? {} : { excludeEventId: excluded }),
    };
  });
  protected readonly slotsRead = rxResource<Availability, AvailabilityRequest | undefined>({
    params: () => this.query() ?? undefined,
    stream: ({ params }) =>
      timer(AVAILABILITY_DEBOUNCE_MS).pipe(switchMap(() => this.api.availability(this.groupId(), params))),
  });
  protected readonly availability = computed(() =>
    this.slotsRead.hasValue() ? this.slotsRead.value() : null,
  );
  protected readonly slotsFailure = computed(() =>
    this.slotsRead.error() === undefined ? null : calendarFailure(this.i18n, this.slotsRead.error()),
  );

  /** The time chosen among the free ones, `''` when none (or the one chosen is gone). */
  private readonly chosenTime = computed(() => {
    const slots = this.availability()?.slots ?? [];
    return slots.includes(this.pickedTime()) ? this.pickedTime() : '';
  });
  /** Whether the day, the services or "stackable" differ from the appointment as it is. */
  private readonly moved = computed(() => {
    const original = this.original();
    return original === null || schedulingMoved(original, this.fields(), this.rows());
  });
  /** The start time of the form: the one chosen, or the current one while nothing moved. */
  protected readonly time = computed(() => {
    if (this.chosenTime() !== '') {
      return this.chosenTime();
    }
    // Not moved means there is an appointment (a new one always counts as moved).
    return this.moved() ? '' : this.original()!.time;
  });
  private readonly draft = computed<AppointmentDraft>(() => ({
    fields: this.fields(),
    time: this.time(),
    rows: this.rows(),
    customerId: this.customerId(),
  }));
  private readonly patch = computed(() => {
    const original = this.original();
    return original === null ? null : patchAppointmentBody(original, this.draft(), this.staffChoice());
  });
  protected readonly canSave = computed(() => {
    const patch = this.patch();
    return (
      this.rows().length > 0 &&
      this.time() !== '' &&
      (patch === null || Object.keys(patch).length > 0)
    );
  });

  protected readonly serviceItems = computed(() =>
    this.options().services.map((service) => {
      const index = this.rows().findIndex((row) => row.productId === service.productId);
      return {
        service,
        index,
        row: index === -1 ? null : this.rows()[index]!,
        staffOptions: service.staff.map<SelectOption>((person) => ({ value: person.id, label: person.name })),
      };
    }),
  );

  protected readonly failure = signal<string | null>(null);
  protected readonly staleVersion = signal(false);
  protected readonly extraErrors = signal<Readonly<Record<string, string>>>({});
  protected readonly submitting = computed(() => this.appointmentForm().submitting());

  protected fieldError(name: 'title' | 'description' | 'date' | 'background' | 'text'): string | null {
    return fieldErrorMessage(this.i18n, this.appointmentForm[name]());
  }

  protected setStackable(stackable: boolean): void {
    this.fields.update((fields) => ({
      ...fields,
      stackable,
      background: backgroundForStackable(fields.background, stackable),
    }));
  }

  protected setPaid(paid: boolean): void {
    this.fields.update((fields) => ({ ...fields, paid }));
  }

  protected onCustomer(option: SearchOption | null): void {
    this.customerId.set(option?.value ?? null);
    this.customerLabel.set(option?.label ?? null);
    const title = this.fields().title;
    if (option !== null && title === '') {
      this.autoTitle = this.i18n.t('CALENDAR.APPOINTMENT.AUTO_TITLE', { name: option.label });
      this.fields.update((fields) => ({ ...fields, title: this.autoTitle }));
    } else if (option === null && title === this.autoTitle) {
      this.fields.update((fields) => ({ ...fields, title: '' }));
    }
  }

  /** Adds a service to the end of the list or removes it; a required operator starts as the first one. */
  protected toggleService(productId: string, checked: boolean): void {
    if (!checked) {
      this.rows.update((rows) => rows.filter((row) => row.productId !== productId));
      return;
    }
    const first = this.options().services.find((service) => service.productId === productId)?.staff[0];
    this.rows.update((rows) => [
      ...rows,
      { productId, staffId: this.staffRequired() ? (first?.id ?? '') : '' },
    ]);
  }

  protected setStaff(productId: string, staffId: string): void {
    this.rows.update((rows) => rows.map((row) => (row.productId === productId ? { ...row, staffId } : row)));
  }

  protected pickTime(time: string): void {
    this.pickedTime.set(time);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.appointmentForm, {
      action: async () => {
        this.failure.set(null);
        this.staleVersion.set(false);
        this.extraErrors.set({});
        if (!this.canSave()) {
          this.extraErrors.set({ time: this.i18n.t('CALENDAR.APPOINTMENT.CHOOSE_TIME') });
          return undefined;
        }
        const current = this.current();
        try {
          let result: VersionedEvent;
          if (current === null) {
            const body = createAppointmentBody(this.placeId(), this.draft(), this.staffChoice());
            result = await this.api.createAppointment(this.groupId(), body, this.key.forBody(body));
          } else {
            result = await this.api.patchAppointment(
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
        afterNextRender(() => focusFirstError(this.appointmentForm), { injector: this.injector }),
    });
  }

  private reject(error: unknown): TreeValidationResult {
    const api = apiErrorOf(error);
    if (api === null) {
      this.failure.set(calendarFailure(this.i18n, error));
      return undefined;
    }
    if (api.status === 412) {
      this.staleVersion.set(true);
      this.failure.set(this.i18n.t('CALENDAR.APPOINTMENT.STALE'));
      return undefined;
    }
    if (api.code === 'CONFLICT') {
      return this.rejectConflict(api);
    }
    if (api.code === 'VALIDATION_ERROR' && api.details.length > 0) {
      return this.rejectFields(api);
    }
    this.failure.set(calendarFailure(this.i18n, api));
    return undefined;
  }

  private rejectConflict(error: ApiError): TreeValidationResult {
    if (error.details.some((detail) => detail.field === 'time' && detail.issue === 'taken')) {
      this.failure.set(this.i18n.t('CALENDAR.APPOINTMENT.TAKEN'));
      this.pickedTime.set('');
      this.slotsRead.reload();
    } else {
      this.staleVersion.set(true);
      this.failure.set(this.i18n.t('CALENDAR.APPOINTMENT.STALE'));
    }
    return undefined;
  }

  private rejectFields(error: ApiError): TreeValidationResult {
    const extra: Record<string, string> = {};
    const rest = error.details.filter((detail) => {
      const name = detail.field.split('.')[0] as string;
      const isExtra = (EXTRA_FIELDS as readonly string[]).includes(name);
      if (isExtra) {
        extra[name] ??= this.i18n.t(issueMessageKey(detail.issue));
      }
      return !isExtra;
    });
    this.extraErrors.set(extra);
    // The server refuses a day beyond the horizon as `incorrect`: say why.
    const tooFar = isBeyondHorizon(this.fields().date, this.today());
    const details = rest.map((detail) =>
      detail.field === 'date' && detail.issue === 'incorrect' && tooFar
        ? { field: 'date', issue: 'tooFar' }
        : detail,
    );
    const mapped = serverFieldErrors(
      this.i18n,
      new ApiError({ status: 422, code: 'VALIDATION_ERROR', message: error.message, details }),
      {
        title: this.appointmentForm.title,
        description: this.appointmentForm.description,
        date: this.appointmentForm.date,
        'colors.background': this.appointmentForm.background,
        'colors.text': this.appointmentForm.text,
        stackable: this.appointmentForm.stackable,
        paid: this.appointmentForm.paid,
      },
    );
    if (details.length > 0 && mapped.unmatched) {
      this.failure.set(this.i18n.t('ERRORS.API.VALIDATION_ERROR'));
    }
    return mapped.errors;
  }
}
