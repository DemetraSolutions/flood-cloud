import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import {
  disabled,
  form,
  FormField,
  maxLength,
  ReadonlyFieldTree,
  required,
  submit,
  TreeValidationResult,
  validate,
} from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError, apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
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
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { hasFieldDetails, isStale } from '../companies/company-errors';
import { RecordGroup } from '../groups/record-group';
import { apiErrorOf } from '../profile/sessions';
import { createCompanyChoices } from './media-companies';
import { MediaLibraryApi, VersionedImage } from './media-library-api';
import {
  hasForbiddenText,
  MEDIA_TEXT_LIMIT,
  MediaPatch,
  MediaUse,
  MediaUseKind,
  mediaRoute,
  mediaUsesOf,
  mediaUseRoute,
} from './media.types';

/** The form of an image: texts as typed, `companyId` empty for an image shared by the whole group. */
interface MediaModel {
  name: string;
  title: string;
  alt: string;
  companyId: string;
}

/** Dictionary key of the name of each kind of record that uses an image. */
const USE_KEYS: Readonly<Record<MediaUseKind, string>> = {
  products: 'PRODUCTS',
  categories: 'CATEGORIES',
  brands: 'BRANDS',
  departments: 'DEPARTMENTS',
  companies: 'COMPANIES',
  places: 'PLACES',
  prizeCatalogues: 'PRIZE_CATALOGUES',
};

/** A use of the image with what the page shows of it. */
interface UseRow {
  readonly key: string;
  readonly kind: string;
  readonly label: string;
  readonly route: string[] | null;
}

/**
 * One image of the library (`/groups/:groupId/media/:imageId`): a large preview, the data of the
 * file and the form of its name, title, alternative text and, for platform administrators,
 * dealers and group administrators, the company that owns it. A save presents the version read
 * in `If-Match` (`412` asks to reload) and does not change the records that already use the
 * image. The image can be put in the trash and restored; deleting it for good (`media:delete`,
 * only from the trash) asks for confirmation and, when records still use the image, lists them.
 * An image the user does not manage is read only, with the reason.
 */
@Component({
  selector: 'fc-media-detail',
  imports: [
    ActionBar,
    Button,
    ConfirmDialog,
    ErrorState,
    FormError,
    FormField,
    LinkButton,
    PageHeader,
    RecordGroup,
    RouterLink,
    Select,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './media-detail.html',
  styleUrl: './media-detail.css',
})
export class MediaDetail {
  private readonly api = inject(MediaLibraryApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly outcome = inject(ActionOutcome);
  protected readonly i18n = inject(I18nService);

  /** Route parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly imageId = input.required<string>();

  protected readonly listRoute = computed(() => mediaRoute(this.groupId()));
  protected readonly companies = createCompanyChoices(() => this.groupId());

  private readonly loaded = resource({
    params: () => ({ groupId: this.groupId(), imageId: this.imageId() }),
    loader: ({ params }) => this.api.read(params.groupId, params.imageId),
  });
  /** The image as the server has it, and its version; replaced by every write. */
  private readonly saved = linkedSignal<VersionedImage | undefined, VersionedImage | null>({
    // `value()` throws while the resource is in error: read it only when there is one.
    source: () => (this.loaded.hasValue() ? this.loaded.value() : undefined),
    computation: (value) => value ?? null,
  });
  protected readonly image = computed(() => this.saved()?.image ?? null);
  protected readonly loading = computed(() => this.loaded.isLoading());
  protected readonly failed = computed(() => this.loaded.error() !== undefined);
  protected readonly loadError = computed(() => apiErrorOf(this.loaded.error()));
  protected readonly loadErrorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // What the user may do with this image.
  private readonly canWriteLibrary = computed(
    () => this.session.can('products:update') || this.session.can('companies:update'),
  );
  /** Putting in the trash and restoring: the user manages the image. */
  protected readonly canManage = computed(
    () => this.canWriteLibrary() && this.image()?.editable === true,
  );
  /** Changing the data: managed and not in the trash. */
  protected readonly canEdit = computed(() => this.canManage() && this.image()?.trashed === false);
  protected readonly canDelete = computed(
    () => this.session.can('media:delete') && this.image()?.trashed === true,
  );
  /** The owner company is chosen by platform administrators, dealers and group administrators. */
  protected readonly canAssign = computed(() => {
    const role = this.session.me()?.role;
    return role === 'PSA' || role === 'D' || role === 'SA';
  });
  /** Why the form is read only, when it is: `null` when it is not. */
  protected readonly readOnlyReason = computed(() => {
    const image = this.image();
    if (image === null || this.canEdit()) {
      return null;
    }
    if (image.trashed) {
      return 'MEDIA.DETAIL.READ_ONLY_TRASHED';
    }
    return this.canWriteLibrary() ? 'MEDIA.DETAIL.READ_ONLY_SHARED' : 'MEDIA.DETAIL.READ_ONLY_PERMISSION';
  });

  protected readonly model = linkedSignal<MediaModel>(() => {
    const image = this.image();
    return {
      name: image?.name ?? '',
      title: image?.title ?? '',
      alt: image?.alt ?? '',
      companyId: image?.companyId ?? '',
    };
  });
  protected readonly imageForm = form(this.model, (path) => {
    required(path.name);
    maxLength(path.name, MEDIA_TEXT_LIMIT);
    maxLength(path.title, MEDIA_TEXT_LIMIT);
    maxLength(path.alt, MEDIA_TEXT_LIMIT);
    validate(path.name, ({ value }) => {
      if (value().trim() === '') {
        return { kind: 'required' };
      }
      return hasForbiddenText(value()) ? { kind: 'pattern' } : undefined;
    });
    validate(path.title, ({ value }) => (hasForbiddenText(value()) ? { kind: 'pattern' } : undefined));
    validate(path.alt, ({ value }) => (hasForbiddenText(value()) ? { kind: 'pattern' } : undefined));
    disabled(path, () => !this.canEdit());
  });

  /** What differs from the saved image, as the `PATCH` takes it. */
  protected readonly body = computed<MediaPatch>(() => {
    // Read only by the form, which is shown once the image is loaded.
    const image = (this.saved() as VersionedImage).image;
    const model = this.model();
    const body: MediaPatch = {};
    if (model.name.trim() !== image.name) {
      body.name = model.name.trim();
    }
    if (model.title.trim() !== (image.title ?? '')) {
      body.title = model.title.trim();
    }
    if (model.alt.trim() !== (image.alt ?? '')) {
      body.alt = model.alt.trim();
    }
    if (this.canAssign() && model.companyId !== (image.companyId ?? '')) {
      body.companyId = model.companyId === '' ? null : model.companyId;
    }
    return body;
  });
  protected readonly hasChanges = computed(() => Object.keys(this.body()).length > 0);
  protected readonly submitting = computed(() => this.imageForm().submitting());
  protected readonly failure = signal<string | null>(null);
  /** The version read is no longer the current one (`412`): the page offers to read again. */
  protected readonly stale = signal(false);
  protected readonly busy = signal(false);
  /** The permanent deletion is under way or stopped halfway (`409` `trash`/`deleting`): no restore, only deleting again. */
  protected readonly deleting = signal(false);

  protected readonly companyOptions = computed(() => this.companies.options());
  protected readonly owner = computed(() => {
    const image = this.image();
    return image === null || image.companyId === null
      ? this.i18n.t('MEDIA.SHARED')
      : (this.companies.nameOf(image.companyId) ?? this.i18n.t('MEDIA.DETAIL.OTHER_COMPANY'));
  });
  protected readonly previewUrl = computed(() => {
    const urls = this.image()?.urls;
    return urls === null || urls === undefined ? null : urls.l;
  });
  protected readonly createdOn = computed(() => this.date(this.image()?.createdAt ?? null));
  protected readonly trashedOn = computed(() => {
    const at = this.image()?.trashedAt ?? null;
    return at === null
      ? this.i18n.t('MEDIA.TRASHED_UNKNOWN')
      : this.i18n.t('MEDIA.TRASHED_ON', { date: this.date(at) });
  });

  // Deletion for good.
  protected readonly deleteOpen = signal(false);
  protected readonly uses = signal<readonly UseRow[]>([]);

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected date(value: string | null): string {
    return value === null
      ? ''
      : formatDate(value, this.i18n.locale(), { dateStyle: 'medium', timeStyle: 'short' });
  }

  protected reload(): void {
    this.stale.set(false);
    this.deleting.set(false);
    this.failure.set(null);
    this.uses.set([]);
    this.loaded.reload();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.imageForm, {
      action: async () => {
        this.failure.set(null);
        this.stale.set(false);
        this.outcome.clear();
        let result: VersionedImage;
        try {
          result = await this.api.update(
            this.groupId(),
            this.imageId(),
            this.body(),
            (this.saved() as VersionedImage).etag,
          );
        } catch (error) {
          return this.reject(error);
        }
        this.saved.set(result);
        this.outcome.success(this.i18n.t('MEDIA.DETAIL.SAVED'));
        return undefined;
      },
      onInvalid: () => focusFirstError(this.imageForm),
    });
  }

  /** Puts the image in the trash. */
  protected async trash(): Promise<void> {
    await this.change((etag) => this.api.trash(this.groupId(), this.imageId(), etag), 'MEDIA.DETAIL.TRASHED');
  }

  /** Takes the image out of the trash. */
  protected async restore(): Promise<void> {
    await this.change(
      (etag) => this.api.restore(this.groupId(), this.imageId(), etag),
      'MEDIA.DETAIL.RESTORED',
    );
  }

  /** Deletes the image for good, after the confirmation; lists what still uses it when the server refuses. */
  protected async remove(): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    this.stale.set(false);
    this.uses.set([]);
    try {
      await this.api.remove(this.groupId(), this.imageId(), (this.saved() as VersionedImage).etag);
    } catch (error) {
      this.rejectRemoval(error);
      return;
    } finally {
      this.busy.set(false);
      this.deleteOpen.set(false);
    }
    this.toast.success(this.i18n.t('MEDIA.DETAIL.DELETED'));
    await this.router.navigate(this.listRoute(), { queryParams: { trashed: 'true' } });
  }

  private async change(
    call: (etag: string | null) => Promise<VersionedImage>,
    done: string,
  ): Promise<void> {
    this.busy.set(true);
    this.failure.set(null);
    this.stale.set(false);
    this.outcome.clear();
    try {
      this.saved.set(await call((this.saved() as VersionedImage).etag));
      this.outcome.success(this.i18n.t(done));
    } catch (error) {
      this.failWith(error);
    } finally {
      this.busy.set(false);
    }
  }

  /** The message of a failed write: a stale version asks to read again. */
  private failWith(error: unknown): void {
    if (error instanceof ApiError && error.details.some((d) => d.field === 'trash' && d.issue === 'deleting')) {
      this.deleting.set(true);
      this.failure.set(this.i18n.t('MEDIA.DETAIL.DELETING'));
    } else if (isStale(error)) {
      this.stale.set(true);
      this.failure.set(this.i18n.t('MEDIA.DETAIL.STALE'));
    } else {
      this.failure.set(failureMessage(this.i18n, error));
    }
  }

  private rejectRemoval(error: unknown): void {
    if (error instanceof ApiError && error.code === 'CONFLICT') {
      const uses = mediaUsesOf(error);
      if (uses.length > 0) {
        this.uses.set(uses.map((use) => this.useRow(use)));
        this.failure.set(this.i18n.t('MEDIA.DETAIL.IN_USE'));
        return;
      }
    }
    if (error instanceof ApiError && error.status === 503) {
      this.failure.set(this.i18n.t('MEDIA.DETAIL.UNAVAILABLE'));
      return;
    }
    this.failWith(error);
  }

  private useRow(use: MediaUse): UseRow {
    const name = use.name ?? use.id;
    return {
      key: `${use.kind}.${use.id}`,
      kind: this.i18n.t(`MEDIA.USE.${USE_KEYS[use.kind]}`),
      label: use.code === null ? name : `${name} (${use.code})`,
      route: mediaUseRoute(this.groupId(), use),
    };
  }

  private reject(error: unknown): TreeValidationResult {
    if (isStale(error) || (error instanceof ApiError && error.status === 409)) {
      this.failWith(error);
      return undefined;
    }
    if (hasFieldDetails(error) && error.code === 'VALIDATION_ERROR') {
      const f = this.imageForm;
      const mapped = serverFieldErrors(this.i18n, error, {
        name: f.name,
        title: f.title,
        alt: f.alt,
        companyId: f.companyId,
      });
      if (mapped.unmatched) {
        this.failure.set(this.i18n.t('ERRORS.API.VALIDATION_ERROR'));
      }
      return mapped.errors;
    }
    this.failure.set(failureMessage(this.i18n, error));
    return undefined;
  }
}
