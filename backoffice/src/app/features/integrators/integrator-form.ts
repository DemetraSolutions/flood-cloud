import { Component, computed, effect, inject, input, linkedSignal, output } from '@angular/core';
import {
  email,
  form,
  FormField,
  maxLength,
  pattern,
  ReadonlyFieldTree,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { fieldErrorMessage, focusFirstError } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Icon } from '../../shared/ui/icon/icon';
import { Textarea } from '../../shared/ui/textarea/textarea';
import { TextField } from '../../shared/ui/text-field/text-field';
import { uniqueId } from '../../shared/ui/unique-id';
import { integratorEditorErrors } from './integrator-errors';
import {
  buildCreateBody,
  buildPatch,
  IntegratorModel,
  limitIssue,
  needsPassword,
  toIntegratorModel,
  tooManyAddresses,
} from './integrator-model';
import {
  Integrator,
  INTEGRATOR_PERMISSIONS,
  IntegratorPermission,
  integratorPermissionKey,
} from './integrator.types';

const FIELDS = [
  'name',
  'legalName',
  'securityContact',
  'termsVersion',
  'maxPermissions',
  'ipAllowlist',
  'limits',
  'password',
] as const;

/**
 * Form of a platform integrator, in a dialog: the data, the highest permissions a group can
 * grant it, the optional allowlist of addresses and own limits. Creating asks the current
 * password; modifying asks it only when the maximum permissions or the allowlist change. Emits
 * the body of the creation, or the patch with only what changed (the password included when it
 * is needed). The password lives in the form model only; the parent clears the form by closing it.
 */
@Component({
  selector: 'fc-integrator-form',
  imports: [Button, Checkbox, FormError, FormField, Icon, Textarea, TextField, TPipe],
  templateUrl: './integrator-form.html',
  styleUrl: './integrator-form.css',
})
export class IntegratorForm {
  protected readonly i18n = inject(I18nService);

  /** The integrator being changed; `null` to create one. */
  readonly item = input<Integrator | null>(null);
  /** Error of the last save. */
  readonly error = input<ApiError | null>(null);
  /** A save is in progress. */
  readonly busy = input(false);
  /** The body of the creation or the patch of the modification. */
  readonly save = output<Record<string, unknown>>();
  /** The user gave up. */
  readonly cancelled = output<void>();

  protected readonly permissions = INTEGRATOR_PERMISSIONS;
  protected readonly permissionsErrorId = uniqueId('fc-integrator-permissions-error');
  protected readonly label = (permission: IntegratorPermission): string =>
    this.i18n.t(integratorPermissionKey(permission, 'LABEL'));
  protected readonly hint = (permission: IntegratorPermission): string =>
    this.i18n.t(integratorPermissionKey(permission, 'HINT'));

  protected readonly model = linkedSignal<IntegratorModel>(() => toIntegratorModel(this.item()));

  constructor() {
    // After a wrong password the next attempt starts from an empty field.
    effect(() => {
      if (this.error()?.code === 'FORBIDDEN') {
        this.model.update((m) => ({ ...m, password: '' }));
      }
    });
  }
  /** Whether the password is asked: always for a new integrator, else when access changes. */
  protected readonly passwordAsked = computed(() => {
    const item = this.item();
    return item === null || needsPassword(this.model(), item);
  });
  protected readonly integratorForm = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, 100);
    required(path.legalName);
    maxLength(path.legalName, 200);
    required(path.securityContact);
    email(path.securityContact);
    required(path.termsVersion);
    pattern(path.termsVersion, /^[A-Za-z0-9._-]{1,32}$/);
    validate(path.permissions, ({ value }) =>
      INTEGRATOR_PERMISSIONS.some((permission) => value()[permission])
        ? undefined
        : { kind: 'required' },
    );
    validate(path.addresses, ({ value }) =>
      tooManyAddresses(value()) ? { kind: 'tooMany' } : undefined,
    );
    validate(path.perMinute, ({ value, valueOf }) => {
      const kind = limitIssue(value(), valueOf(path.perDay), 'minute');
      return kind === undefined ? undefined : { kind };
    });
    validate(path.perDay, ({ value, valueOf }) => {
      const kind = limitIssue(value(), valueOf(path.perMinute), 'day');
      return kind === undefined ? undefined : { kind };
    });
    validate(path.password, ({ value }) =>
      this.passwordAsked() && value() === '' ? { kind: 'required' } : undefined,
    );
  });

  protected readonly errors = computed(() =>
    integratorEditorErrors(this.i18n, this.error(), FIELDS, {
      'name.taken': 'INTEGRATORS.FORM.NAME_TAKEN',
    }),
  );
  protected readonly body = computed<Record<string, unknown>>(() => {
    const item = this.item();
    return item === null ? buildCreateBody(this.model()) : buildPatch(this.model(), item);
  });
  protected readonly hasChanges = computed(
    () => this.item() === null || Object.keys(this.body()).length > 0,
  );
  /** A maximum that includes the payments is worth a reminder. */
  protected readonly writesPayments = computed(() => this.model().permissions['tablePayments:write']);
  protected readonly permissionsError = computed(
    () =>
      fieldErrorMessage(this.i18n, this.integratorForm.permissions()) ??
      this.errors().fields['maxPermissions'] ??
      null,
  );
  protected readonly limitsError = computed(() => this.errors().fields['limits'] ?? null);

  protected message(field: ReadonlyFieldTree<unknown>, name: (typeof FIELDS)[number]): string | null {
    const server = this.errors().fields[name] ?? null;
    const own = fieldErrorMessage(this.i18n, field());
    // The password is wiped after a wrong one: the refusal must not be hidden by "required".
    return name === 'password' ? (server ?? own) : (own ?? server);
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    // The dialog can sit inside another form: its submission must not reach that form.
    event.stopPropagation();
    await submit(this.integratorForm, {
      action: async () => {
        this.save.emit(this.body());
        return undefined;
      },
      onInvalid: () => focusFirstError(this.integratorForm),
    });
  }
}
