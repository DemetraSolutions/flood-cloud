import { Component, computed, effect, inject, input, linkedSignal, output } from '@angular/core';
import {
  form,
  FormField,
  ReadonlyFieldTree,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { ApiError } from '../../../core/api/api-error';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ReferenceApi } from '../../../core/reference/reference-api';
import { fieldErrorMessage, focusFirstError } from '../../../shared/forms/form-errors';
import { Button } from '../../../shared/ui/button/button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { FormError } from '../../../shared/ui/form-error/form-error';
import { Icon } from '../../../shared/ui/icon/icon';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { uniqueId } from '../../../shared/ui/unique-id';
import { integratorEditorErrors } from '../../integrators/integrator-errors';
import { integratorPermissionKey } from '../../integrators/integrator.types';
import { ReferenceLoader, ReferencePicker } from '../../users/reference-picker';
import { selectionNames } from '../catalogs/reference-loaders';
import {
  allowedPermissions,
  buildCreateBody,
  buildGrantPatch,
  chosenGrantPermissions,
  GrantModel,
  MAX_GRANT_PLACES,
  toGrantModel,
} from './integrator-grant-model';
import { AvailableIntegrator, IntegratorGrant } from './integrator-grant.types';

const FIELDS = ['integratorId', 'permissions', 'placeIds', 'password'] as const;

/**
 * Form of a grant, in a dialog: the integrator (chosen when creating, fixed when modifying), what
 * it may do (a subset of its maximum permissions) and the places of the group it reaches (all, or
 * a selection). When PSA or a dealer acts on behalf of the customer it asks the current password
 * and says the administrator of the group will be told. Emits the body of the creation, or the
 * patch with only what changed.
 */
@Component({
  selector: 'fc-integrator-grant-form',
  imports: [Button, Checkbox, FormError, FormField, Icon, ReferencePicker, Select, TextField, TPipe],
  templateUrl: './integrator-grant-form.html',
  styleUrl: '../../integrators/integrator-form.css',
})
export class IntegratorGrantForm {
  private readonly reference = inject(ReferenceApi);
  protected readonly i18n = inject(I18nService);

  /** Group the grant belongs to. */
  readonly groupId = input.required<string>();
  /** The grant being changed; `null` to create one. */
  readonly item = input<IntegratorGrant | null>(null);
  /** The integrators the group can choose. */
  readonly available = input.required<readonly AvailableIntegrator[]>();
  /** Whether the user acts on behalf of the customer (PSA or dealer). */
  readonly onBehalf = input(false);
  /** Error of the last save. */
  readonly error = input<ApiError | null>(null);
  /** A save is in progress. */
  readonly busy = input(false);
  /** The body of the creation or the patch of the modification. */
  readonly save = output<Record<string, unknown>>();
  /** The user gave up. */
  readonly cancelled = output<void>();

  protected readonly permissionsErrorId = uniqueId('fc-grant-permissions-error');
  protected readonly label = (permission: Parameters<typeof integratorPermissionKey>[0]): string =>
    this.i18n.t(integratorPermissionKey(permission, 'LABEL'));
  protected readonly hint = (permission: Parameters<typeof integratorPermissionKey>[0]): string =>
    this.i18n.t(integratorPermissionKey(permission, 'HINT'));

  protected readonly model = linkedSignal<GrantModel>(() => toGrantModel(this.item()));

  constructor() {
    // After a wrong password the next attempt starts from an empty field.
    effect(() => {
      if (this.error()?.code === 'FORBIDDEN') {
        this.model.update((m) => ({ ...m, password: '' }));
      }
    });
  }
  protected readonly integrator = computed(() =>
    this.available().find((candidate) => candidate.id === this.model().integratorId),
  );
  protected readonly allowed = computed(() =>
    allowedPermissions(this.model().integratorId, this.available(), this.item()),
  );
  protected readonly integratorOptions = computed<SelectOption[]>(() =>
    this.available().map((integrator) => ({
      value: integrator.id,
      label: `${integrator.name} (${integrator.legalName})`,
    })),
  );
  protected readonly grantForm = form(this.model, (path) => {
    required(path.integratorId);
    validate(path.permissions, ({ value }) =>
      this.allowed().some((permission) => value()[permission]) ? undefined : { kind: 'required' },
    );
    validate(path.placeIds, ({ value, valueOf }) => {
      if (valueOf(path.allPlaces)) {
        return undefined;
      }
      if (value().length === 0) {
        return { kind: 'required' };
      }
      return value().length > MAX_GRANT_PLACES ? { kind: 'tooMany' } : undefined;
    });
    validate(path.password, ({ value }) =>
      this.onBehalf() && value() === '' ? { kind: 'required' } : undefined,
    );
  });

  protected readonly placeLoader = computed<ReferenceLoader>(
    () => (query) => this.reference.places(this.groupId(), query),
  );
  protected readonly placeNames = selectionNames(
    () => this.item()?.placeIds ?? [],
    (ids) => this.reference.placeNames(this.groupId(), ids),
  );

  protected readonly errors = computed(() =>
    integratorEditorErrors(this.i18n, this.error(), FIELDS, {
      'integratorId.taken': 'INTEGRATOR_GRANTS.ERROR.TAKEN',
      'integratorId.incorrect': 'INTEGRATOR_GRANTS.ERROR.NOT_AVAILABLE',
      'permissions.notAllowed': 'INTEGRATOR_GRANTS.ERROR.NOT_ALLOWED',
      'placeIds.incorrect': 'INTEGRATOR_GRANTS.ERROR.PLACE_INCORRECT',
    }),
  );
  protected readonly body = computed<Record<string, unknown>>(() => {
    const item = this.item();
    return item === null
      ? buildCreateBody(this.model(), this.allowed(), this.onBehalf())
      : buildGrantPatch(this.model(), this.allowed(), item, this.onBehalf());
  });
  protected readonly hasChanges = computed(
    () => this.item() === null || Object.keys(this.body()).length > 0,
  );
  /** A grant that lets the integrator pay is worth a reminder of what it moves. */
  protected readonly chosenWrite = computed(() =>
    chosenGrantPermissions(this.model(), this.allowed()).includes('tablePayments:write'),
  );
  protected readonly permissionsError = computed(
    () =>
      fieldErrorMessage(this.i18n, this.grantForm.permissions()) ??
      this.errors().fields['permissions'] ??
      null,
  );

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
    await submit(this.grantForm, {
      action: async () => {
        this.save.emit(this.body());
        return undefined;
      },
      onInvalid: () => focusFirstError(this.grantForm),
    });
  }
}
