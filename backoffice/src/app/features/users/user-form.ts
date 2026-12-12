import { PageHeader } from '../../shared/ui/page-header/page-header';
import { RecordGroup } from '../groups/record-group';
import {
  afterNextRender,
  Component,
  computed,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { FieldTree, ReadonlyFieldTree, submit, TreeValidationResult } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { Can } from '../../core/auth/can';
import { GroupContext } from '../../core/groups/group-context';
import { GroupFeatures } from '../../core/groups/group-features';
import { TPipe } from '../../core/i18n/t-pipe';
import { serverFieldErrors } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import { ActionBar } from '../../shared/ui/action-bar/action-bar';
import { ActionOutcome } from '../../shared/ui/action-bar/action-outcome';
import { UserAccessSection } from './user-access-section';
import { UserAction, UserActions } from './user-actions';
import { UserFormState } from './user-form-state';
import { UserPermissionsSection } from './user-permissions-section';
import { UserPermissionsTransfer } from './user-permissions-transfer';
import { UserPosSection } from './user-pos-section';
import { UserProfileSection } from './user-profile-section';
import { UserScopeSection } from './user-scope-section';
import { UserShiftsSection } from './user-shifts-section';
import { buildCreateBody } from './user-payload';
import { USER_SECTIONS, userCopyLink, userRoute, UserSection } from './user.types';
import { UsersApi } from './users-api';
import { fieldAt, normalizeField, userFailureMessage } from './users-errors';
import { focusFirstError } from '../../shared/forms/form-errors';

export { USERNAME_PATTERN } from './user-form-state';

export type { UserSection };

/**
 * Create and edit page of a user (`.../users/new`, `.../users/:userId`), for the users of a
 * group and for the platform users. The complete user is one Signal Form split in sections
 * (tabs) that share a state ({@link UserFormState}); saving sends only what changed, and a
 * creation sends the permissions and POS data only when the creator defined them. Server
 * `422`, `403` and `409` errors land on the fields and mark the sections that have them.
 */
@Component({
  selector: 'fc-user-form',
  imports: [
    ActionBar,
    LinkButton,
    PageHeader,
    RecordGroup,
    Button,
    Can,
    ErrorState,
    FormError,
    RouterLink,
    StatusBadge,
    TabList,
    TPipe,
    UserAccessSection,
    UserActions,
    UserPermissionsSection,
    UserPermissionsTransfer,
    UserPosSection,
    UserProfileSection,
    UserScopeSection,
    UserShiftsSection,
  ],
  providers: [UserFormState],
  templateUrl: './user-form.html',
  styleUrl: './user-form.css',
})
export class UserForm {
  protected readonly state = inject(UserFormState);
  private readonly api = inject(UsersApi);
  private readonly features = inject(GroupFeatures);
  private readonly groups = inject(GroupContext);
  private readonly router = inject(Router);
  protected readonly outcome = inject(ActionOutcome);
  private readonly injector = inject(Injector);

  /** Route parameters; the group is absent in the platform area, the user when creating. */
  readonly groupId = input<string>();
  readonly userId = input<string>();
  /** Query parameter: the section to open on (a link of the global search); any other value opens the first. */
  readonly tab = input<string>();
  /** Query parameter of a creation: the id of the user to duplicate (the form opens pre-filled). */
  readonly from = input<string>();

  protected readonly userForm = this.state.userForm;
  protected readonly listRoute = computed(() =>
    this.state.area().kind === 'platform'
      ? ['/users']
      : this.groups.listRoute(this.groupId() as string, 'users'),
  );
  /** The print of the barcode of a user (their id), in the area the page is in. */
  protected printRoute(userId: string): string[] {
    return this.state.area().kind === 'platform'
      ? ['/platform', 'print', 'user-code', userId]
      : ['/groups', this.groupId() as string, 'print', 'user-code', userId];
  }
  /** Whether the form is on the page (loaded, or a new user): the header offers its actions. */
  protected readonly showForm = computed(
    () =>
      !this.state.failed() &&
      !this.state.loading() &&
      (this.state.isNew() || this.state.user() !== null),
  );
  protected readonly failure = signal<string | null>(null);
  /** What the last import of a permission file left out or changed (translated lines). */
  protected readonly transferNotes = signal<readonly string[]>([]);
  /** Everything the page tells about permissions: what a duplicate left out, then what an import changed. */
  protected readonly notes = computed(() => [...this.state.copyNotes(), ...this.transferNotes()]);
  /** Where "duplicate" leads from the open user, or `null` when it is not offered. */
  protected readonly copyLink = computed(() => {
    const user = this.state.user();
    return user !== null &&
      !user.trashed &&
      (user.groupId !== null || this.state.actorRole() === 'PSA')
      ? userCopyLink(user)
      : null;
  });
  protected readonly submitting = computed(() => this.userForm().submitting());

  private readonly requested = linkedSignal<UserSection>(
    () => USER_SECTIONS.find((id) => id === this.tab()) ?? 'profile',
  );
  /** The section shown: the requested one while it applies, otherwise the first. */
  protected readonly section = computed(() => {
    const sections = this.state.sections() as UserSection[];
    return sections.includes(this.requested()) ? this.requested() : sections[0];
  });

  private readonly sectionFields: Record<UserSection, () => FieldTree<unknown>[]> = {
    profile: () => {
      const form = this.userForm;
      return [
        form.avatar,
        form.firstName,
        form.lastName,
        form.email,
        form.phone,
        form.language,
        form.description,
        form.hiddenInStats,
      ];
    },
    access: () => {
      const form = this.userForm;
      return [form.username, form.password, form.pin, form.pinOnlyLogin, form.role, form.status];
    },
    scope: () => [this.userForm.companyIds, this.userForm.placeIds, this.userForm.serviceIds],
    permissions: () => [this.userForm.permissions],
    pos: () => [this.userForm.pos],
    shifts: () => [this.userForm.shiftTime],
  };

  /** Errors shown in each section (server errors, and client errors once touched). */
  protected readonly errorCounts = computed(() =>
    Object.fromEntries(
      (this.state.sections() as UserSection[]).map((id) => [
        id,
        this.sectionFields[id]().reduce(
          (count, field) =>
            count +
            field()
              .errorSummary()
              .filter((error) => error.kind === 'server' || error.fieldTree().touched()).length,
          0,
        ),
      ]),
    ),
  );

  /** The tabs of the strip: the sections that apply, with their error counts. */
  protected readonly tabs = computed<TabItem[]>(() =>
    (this.state.sections() as UserSection[]).map((id) => ({
      id,
      label: this.state.i18n.t(`USERS.SECTION.${id.toUpperCase()}`),
      errors: this.errorCounts()[id],
    })),
  );

  constructor() {
    this.state.attach(this.groupId, this.userId, this.from);
    // Platform administrators and dealers: the modules of the group of the record decide which
    // sections exist (the working group is not involved).
    effect(() => {
      const groupId = this.groupId();
      if (groupId !== undefined) {
        untracked(() => void this.features.ensure(groupId));
      }
    });
  }

  protected select(id: string): void {
    this.requested.set(id as UserSection);
  }

  protected onAction(action: UserAction): void {
    if (action === 'delete') {
      void this.router.navigate(this.listRoute());
    } else {
      this.state.reload();
    }
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.userForm, {
      action: async () => {
        this.failure.set(null);
        this.transferNotes.set([]);
        this.outcome.clear();
        const wasNew = this.state.isNew();
        let saved;
        try {
          saved = wasNew
            ? await this.api.create(
                this.state.area(),
                buildCreateBody(this.state.model(), this.state.writeScope(), this.state.isCopy()),
              )
            : await this.api.update(
                this.state.area(),
                this.state.userId() as string,
                this.state.patch(),
              );
        } catch (error) {
          return this.reject(error);
        }
        this.userForm().reset();
        this.outcome.success(
          this.state.i18n.t(wasNew ? 'USERS.FORM.CREATED' : 'USERS.FORM.SAVED'),
          wasNew,
        );
        if (wasNew) {
          // The record opens with the values the server applied (defaults of the role).
          await this.router.navigate(userRoute(saved));
        } else {
          this.state.apply(saved);
        }
        return undefined;
      },
      onInvalid: () => this.reveal(),
    });
  }

  /** Shows the first section that has an error and moves the focus to its first invalid field. */
  private reveal(): void {
    const first = (this.state.sections() as UserSection[]).find((id) =>
      this.sectionFields[id]().some((field) => field().errorSummary().length > 0),
    );
    // With no section found the current one stays (the computed falls back to the first).
    this.select(first as string);
    afterNextRender(() => focusFirstError(this.userForm), { injector: this.injector });
  }

  private reject(error: unknown): TreeValidationResult {
    const withFields =
      error instanceof ApiError &&
      (error.code === 'VALIDATION_ERROR' ||
        error.code === 'CONFLICT' ||
        error.code === 'FORBIDDEN') &&
      error.details.length > 0;
    if (!withFields) {
      this.failure.set(userFailureMessage(this.state.i18n, error));
      return undefined;
    }
    const normalized = new ApiError({
      status: error.status,
      code: error.code as ApiError['code'],
      message: error.message,
      requestId: error.requestId,
      details: error.details.map((detail) => ({
        field: normalizeField(detail.field),
        issue: detail.issue,
      })),
    });
    const fields: Record<string, ReadonlyFieldTree<unknown>> = {};
    for (const { field } of normalized.details) {
      const tree = fieldAt(this.userForm, field);
      if (tree !== undefined) {
        fields[field] = tree;
      }
    }
    const mapped = serverFieldErrors(this.state.i18n, normalized, fields);
    if (mapped.unmatched) {
      this.failure.set(
        this.state.i18n.t(
          error.code === 'FORBIDDEN' ? 'USERS.FORBIDDEN_TARGET' : 'ERRORS.API.VALIDATION_ERROR',
        ),
      );
    }
    return mapped.errors;
  }
}
