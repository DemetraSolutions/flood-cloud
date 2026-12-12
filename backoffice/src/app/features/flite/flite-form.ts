import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  linkedSignal,
  resource,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  disabled,
  form,
  FormField,
  hidden,
  ReadonlyFieldTree,
  SchemaPath,
  submit,
  TreeValidationResult,
  validate,
} from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Countries } from '../../core/reference/countries';
import { SessionService } from '../../core/session/session.service';
import {
  failureMessage,
  fieldErrorMessage,
  focusFirstError,
  serverFieldErrors,
} from '../../shared/forms/form-errors';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { ActionOutcome } from '../../shared/ui/action-bar/action-outcome';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { createLeaveConfirmation } from '../../shared/util/leave-confirmation';
import { withCurrent } from '../companies/company-options';
import { isStale } from '../companies/company-errors';
import { DealerRecord } from '../dealers/dealer.types';
import { apiErrorOf } from '../profile/sessions';
import { FliteApi } from './flite-api';
import {
  createBody,
  emptyModel,
  FLITE_COUNTRY,
  FLITE_SECTORS,
  FliteDealerRef,
  FliteModel,
  FliteTextKey,
  isPasswordUnavailable,
  patchBody,
  REQUIRED_KEYS,
  textIssue,
  toFormErrors,
  toModel,
  VersionedAccount,
} from './flite.types';

/** The text fields of the form. */
const TEXT_KEYS = (Object.keys(emptyModel()) as (keyof FliteModel)[]).filter(
  (key): key is FliteTextKey => !['active', 'demo', 'sectors'].includes(key),
);
/** Most dealers read for the selector (the API limit of a page). */
const DEALERS_LIMIT = 100;

/**
 * Creation (`/flite/new`) and detail (`/flite/:accountId`) of an fLite account: status,
 * subscription and dealer (platform administrators), company, store and the account itself with
 * an optional new password. A save sends only what changed with the version read in `If-Match`
 * (`412` asks to read again); a creation presents an `Idempotency-Key` per attempt. The errors
 * of the backend land on the fields (`422`, and `409` on the e-mail and the VAT number); a server
 * with no way to store passwords (`503`) says so without losing the other fields. Without
 * `flite:write` the page is read only.
 */
@Component({
  selector: 'fc-flite-form',
  imports: [
    ActionBar,
    Button,
    Checkbox,
    ConfirmDialog,
    ErrorState,
    FormError,
    FormField,
    LinkButton,
    NgTemplateOutlet,
    PageHeader,
    RouterLink,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './flite-form.html',
  styleUrl: './flite-form.css',
})
export class FliteForm {
  private readonly api = inject(FliteApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly countries = inject(Countries);
  private readonly key = new IdempotencyKey();
  protected readonly outcome = inject(ActionOutcome);
  protected readonly i18n = inject(I18nService);

  /** Route parameter; absent when creating. */
  readonly accountId = input<string>();

  protected readonly isNew = computed(() => this.accountId() === undefined);
  protected readonly canWrite = computed(() => this.session.can('flite:write'));
  /** `demo` and the dealer are for platform administrators (the server refuses them to a dealer). */
  protected readonly isPsa = computed(() => this.session.me()?.role === 'PSA');
  protected readonly sectors = FLITE_SECTORS;

  private readonly loaded = resource({
    params: () => this.accountId(),
    loader: ({ params }) => this.api.read(params),
  });
  /** The account as the server has it, and its version; replaced by every save. */
  private readonly saved = linkedSignal<VersionedAccount | undefined, VersionedAccount | null>({
    // `value()` throws while the resource is in error: read it only when there is one.
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (value) => value ?? null,
  });
  protected readonly account = computed(() => this.saved()?.item ?? null);
  protected readonly loading = computed(() => !this.isNew() && this.loaded.isLoading());
  protected readonly failed = computed(() => this.loaded.error() !== undefined);
  protected readonly loadError = computed(() => apiErrorOf(this.loaded.error()));
  protected readonly loadErrorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // Provinces and dealers to choose from; a stored value the lists lack stays among the options.
  private readonly dealersResource = httpResource<ApiPage<DealerRecord>>(() =>
    this.isPsa() && this.session.can('dealers:read')
      ? { url: '/v1/dealers', params: { limit: DEALERS_LIMIT, sort: 'businessName' } }
      : undefined,
  );
  protected readonly dealerOptions = computed(() =>
    withCurrent(
      (this.dealersResource.hasValue() ? this.dealersResource.value().data : []).map((dealer) => ({
        value: dealer.id,
        label: dealer.businessName,
      })),
      this.base().dealerId,
      () => (this.account()?.dealer as FliteDealerRef).name,
    ),
  );
  private readonly provinces = computed<SelectOption[]>(() =>
    this.countries.areas(FLITE_COUNTRY).map((area) => ({
      value: area.code,
      label: `${area.name} (${area.code})`,
    })),
  );
  protected readonly companyProvinces = computed(() =>
    withCurrent(this.provinces(), this.model().companyProvince, (code) => code),
  );
  protected readonly storeProvinces = computed(() =>
    withCurrent(this.provinces(), this.model().storeProvince, (code) => code),
  );

  protected readonly model = linkedSignal<FliteModel>(() => toModel(this.account()));
  private readonly base = computed(() => toModel(this.account()));
  protected readonly flite = form(this.model, (path) => {
    for (const key of TEXT_KEYS) {
      validate(path[key] as SchemaPath<string>, ({ value }) => {
        if (value().trim() === '' && this.mustFill(key)) {
          return { kind: 'required' };
        }
        const issue = textIssue(key, value());
        return issue === undefined ? undefined : { kind: issue };
      });
    }
    validate(path.emailRepeat, ({ value, valueOf }) =>
      value().trim().toLowerCase() === valueOf(path.email).trim().toLowerCase()
        ? undefined
        : { kind: 'mismatch' },
    );
    validate(path.sectors, ({ value }) =>
      value().length === 0 && (this.isNew() || this.base().sectors.length > 0)
        ? { kind: 'required' }
        : undefined,
    );
    hidden(path.emailRepeat, () => !this.isNew());
    hidden(path.active, () => this.isNew());
    hidden(path.expiration, () => this.isNew());
    hidden(path.demo, () => this.isNew() || !this.isPsa());
    hidden(path.dealerId, () => !this.isPsa());
    disabled(path, () => !this.canWrite());
  });

  /** What the server would receive: the whole account to create, or what differs from the saved one. */
  protected readonly body = computed(() =>
    this.isNew()
      ? createBody(this.model(), this.isPsa())
      : patchBody(this.model(), this.base(), this.isPsa()),
  );
  /** Whether the form differs from the saved account, or, for a new one, from the empty form. */
  protected readonly unsaved = computed(() =>
    this.isNew()
      ? JSON.stringify(this.model()) !== JSON.stringify(emptyModel())
      : Object.keys(this.body()).length > 0,
  );
  protected readonly failure = signal<string | null>(null);
  /** The version read is no longer the current one: the page offers to read again. */
  protected readonly stale = signal(false);
  protected readonly submitting = computed(() => this.flite().submitting());
  protected readonly leave = createLeaveConfirmation();

  constructor() {
    this.countries.need();
  }

  /**
   * Asked by the route guard when the user leaves the page: immediate when nothing is unsaved,
   * otherwise the user confirms in a dialog.
   *
   * @returns `true` to leave, `false` to stay.
   */
  confirmLeave(): boolean | Promise<boolean> {
    return !this.canWrite() || !this.unsaved() ? true : this.leave.ask();
  }

  /** Whether a text field has to be filled: on creation, and on a change while the account has it. */
  private mustFill(key: FliteTextKey): boolean {
    if (key === 'password') {
      return this.isNew();
    }
    if (key === 'expiration') {
      return !this.isNew();
    }
    return (
      REQUIRED_KEYS.includes(key) && (this.isNew() || this.base()[key].trim() !== '')
    );
  }

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  /** The error of the repeated e-mail has its own text (the generic one speaks of passwords). */
  protected repeatError(): string | null {
    const state = this.flite.emailRepeat();
    return state.touched() && state.errors().length > 0
      ? this.i18n.t('FLITE.FORM.EMAIL_MISMATCH')
      : null;
  }

  protected date(value: string | null): string {
    return value === null
      ? ''
      : formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected sectorChecked(sector: string): boolean {
    return this.model().sectors.includes(sector);
  }

  protected toggleSector(sector: string, checked: boolean): void {
    const current = this.model().sectors.filter((item) => item !== sector);
    this.flite.sectors().value.set(checked ? [...current, sector] : current);
    this.flite.sectors().markAsTouched();
  }

  /** Copies what the store shares with the company (name, address, postcode, city and province). */
  protected copyFromCompany(): void {
    const model = this.model();
    this.flite.storeName().value.set(model.companyName);
    this.flite.storeAddress().value.set(model.companyAddress);
    this.flite.storeZip().value.set(model.companyZip);
    this.flite.storeCity().value.set(model.companyCity);
    this.flite.storeProvince().value.set(model.companyProvince);
  }

  protected reload(): void {
    this.stale.set(false);
    this.failure.set(null);
    this.loaded.reload();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.flite, {
      action: async () => {
        this.failure.set(null);
        this.stale.set(false);
        this.outcome.clear();
        const wasNew = this.isNew();
        const body = this.body();
        let result: VersionedAccount;
        try {
          result = wasNew
            ? await this.api.create(body, this.key.forBody(body))
            : await this.api.update(
                this.accountId() as string,
                body,
                (this.saved() as VersionedAccount).etag,
              );
        } catch (error) {
          return this.reject(error);
        }
        this.key.reset();
        this.outcome.success(this.i18n.t(wasNew ? 'FLITE.FORM.CREATED' : 'FLITE.FORM.SAVED'), wasNew);
        if (wasNew) {
          this.flite().reset(emptyModel());
          await this.router.navigate(['/flite', result.item.id]);
        } else {
          this.saved.set(result);
          this.flite().reset();
        }
        return undefined;
      },
      onInvalid: () =>
        afterNextRender(() => focusFirstError(this.flite), { injector: this.injector }),
    });
  }

  private reject(error: unknown): TreeValidationResult {
    if (isStale(error)) {
      this.stale.set(true);
      this.failure.set(this.i18n.t('FLITE.FORM.STALE'));
      return undefined;
    }
    if (isPasswordUnavailable(error)) {
      // The other fields stay as typed; an edit goes on without the password.
      this.failure.set(
        this.i18n.t(this.isNew() ? 'FLITE.FORM.PASSWORD_UNAVAILABLE_NEW' : 'FLITE.FORM.PASSWORD_UNAVAILABLE'),
      );
      this.flite.password().value.set('');
      return undefined;
    }
    if (
      error instanceof ApiError &&
      (error.code === 'VALIDATION_ERROR' || error.code === 'CONFLICT' || error.code === 'FORBIDDEN') &&
      error.details.length > 0
    ) {
      const fields: Record<string, ReadonlyFieldTree<unknown>> = {};
      for (const key of Object.keys(this.model())) {
        fields[key] = this.flite[key as keyof FliteModel];
      }
      const mapped = serverFieldErrors(this.i18n, toFormErrors(error), fields);
      if (mapped.unmatched) {
        this.failure.set(this.i18n.t('ERRORS.API.VALIDATION_ERROR'));
      }
      return mapped.errors;
    }
    this.failure.set(failureMessage(this.i18n, error));
    return undefined;
  }
}
