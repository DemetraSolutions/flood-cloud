import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { Select } from '../../shared/ui/select/select';
import { Skeleton } from '../../shared/ui/skeleton/skeleton';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { createDebouncer } from '../../shared/util/debouncer';
import { createListNavigation } from '../../shared/util/list-navigation';
import { MediaImage } from '../companies/company.types';
import { apiErrorOf } from '../profile/sessions';
import { createCompanyChoices } from './media-companies';
import { MediaLibraryApi } from './media-library-api';
import { MediaTrashSummary } from './media-trash-summary';
import { MediaUploadDialog } from './media-upload-dialog';
import {
  DEFAULT_MEDIA_SORT,
  MEDIA_PAGE_SIZE,
  MEDIA_PAGE_SIZES,
  MEDIA_SORTS,
  MediaSort,
  MediaTrashResult,
  mediaRoute,
} from './media.types';

const OBJECT_ID = /^[0-9a-f]{24}$/;

/**
 * The media library of a group (`/groups/:groupId/media`): a grid of thumbnails with search, sort,
 * company filter and cursor pagination, all in the URL; the "Cestino" filter shows the images in
 * the trash. Whoever may change images (`products:update` or `companies:update`) uploads new ones
 * and puts the selected ones in the trash in one call; an image the user cannot manage (the ones
 * shared by the whole group, for company and store administrators) cannot be selected. A name opens
 * the page of the image.
 */
@Component({
  selector: 'fc-media-page',
  imports: [
    Button,
    Checkbox,
    CursorPaginator,
    EmptyState,
    ErrorState,
    MediaTrashSummary,
    MediaUploadDialog,
    PageHeader,
    RouterLink,
    Select,
    Skeleton,
    StatusBadge,
    TextField,
    TPipe,
  ],
  templateUrl: './media-page.html',
  styleUrl: './media-page.css',
})
export class MediaPage {
  private readonly api = inject(MediaLibraryApi);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly debouncer = createDebouncer();
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly q = input<string>();
  readonly sort = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();
  readonly companyId = input<string>();
  readonly trashed = input<string>();

  protected readonly sortValue = computed<MediaSort>(
    () => MEDIA_SORTS.find((sort) => sort === this.sort()) ?? DEFAULT_MEDIA_SORT,
  );
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (MEDIA_PAGE_SIZES as readonly number[]).includes(value) ? value : MEDIA_PAGE_SIZE;
  });
  protected readonly companyFilter = computed(() => {
    const value = this.companyId() ?? '';
    return OBJECT_ID.test(value) ? value : '';
  });
  protected readonly inTrash = computed(() => this.trashed() === 'true');
  protected readonly searchText = linkedSignal(() => this.q() ?? '');
  protected readonly listNav = createListNavigation(() => this.cursor());
  protected readonly companies = createCompanyChoices(() => this.groupId());
  protected readonly pageSizes = MEDIA_PAGE_SIZES;

  protected readonly canWrite = computed(
    () => this.session.can('products:update') || this.session.can('companies:update'),
  );

  protected readonly images = httpResource<ApiPage<MediaImage>>(() => {
    const params: Record<string, string | number> = {
      limit: this.pageSize(),
      sort: this.sortValue(),
    };
    const filters = {
      q: this.q()?.trim(),
      cursor: this.cursor(),
      companyId: this.companyFilter() === '' ? undefined : this.companyFilter(),
      trashed: this.inTrash() ? 'true' : undefined,
    };
    for (const [name, value] of Object.entries(filters)) {
      if (value) {
        params[name] = value;
      }
    }
    return { url: `/v1/groups/${encodeURIComponent(this.groupId())}/media/images`, params };
  });

  protected readonly rows = computed(() => (this.images.hasValue() ? this.images.value().data : []));
  protected readonly nextCursor = computed(() =>
    this.images.hasValue() ? this.images.value().page.next : null,
  );
  protected readonly loadError = computed(() => apiErrorOf(this.images.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly filtered = computed(
    () => (this.q()?.trim() ?? '') !== '' || this.companyFilter() !== '' || this.inTrash(),
  );

  protected readonly sortOptions = computed(() =>
    MEDIA_SORTS.map((sort) => ({ value: sort, label: this.i18n.t(`MEDIA.SORT.${sortKey(sort)}`) })),
  );
  protected readonly viewOptions = computed(() => [
    { value: 'active', label: this.i18n.t('MEDIA.VIEW.ACTIVE') },
    { value: 'trash', label: this.i18n.t('MEDIA.VIEW.TRASH') },
  ]);
  /** The company filter is offered to who sees more than one company. */
  protected readonly showCompanyFilter = computed(() => this.companies.options().length > 1);

  // Selection: only the images the user manages, and not the ones already in the trash.
  protected readonly selection = linkedSignal<readonly MediaImage[], ReadonlySet<string>>({
    source: this.rows,
    computation: () => new Set<string>(),
  });
  protected readonly selectable = computed(() => this.rows().filter((image) => this.canSelect(image)));
  protected readonly selectedRows = computed(() =>
    this.selectable().filter((image) => this.selection().has(image.id)),
  );
  protected readonly allSelected = computed(
    () => this.selectable().length > 0 && this.selectedRows().length === this.selectable().length,
  );

  protected readonly busy = signal(false);
  protected readonly uploadOpen = signal(false);
  protected readonly summaryOpen = signal(false);
  protected readonly results = signal<readonly MediaTrashResult[]>([]);
  protected readonly names = signal<ReadonlyMap<string, string>>(new Map());

  protected imageRoute(image: MediaImage): string[] {
    return mediaRoute(this.groupId(), image.id);
  }

  protected canSelect(image: MediaImage): boolean {
    return this.canWrite() && image.editable && !image.trashed;
  }

  protected companyName(image: MediaImage): string {
    return image.companyId === null
      ? this.i18n.t('MEDIA.SHARED')
      : (this.companies.nameOf(image.companyId) ?? '');
  }

  protected trashedOn(image: MediaImage): string {
    return image.trashedAt === null
      ? this.i18n.t('MEDIA.TRASHED_UNKNOWN')
      : this.i18n.t('MEDIA.TRASHED_ON', {
          date: formatDate(image.trashedAt, this.i18n.locale(), { dateStyle: 'medium' }),
        });
  }

  protected selectLabel(image: MediaImage): string {
    return this.i18n.t('MEDIA.SELECT_ROW', { name: image.name });
  }

  protected isSelected(image: MediaImage): boolean {
    return this.selection().has(image.id);
  }

  protected toggle(image: MediaImage, checked: boolean): void {
    this.selection.update((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(image.id);
      } else {
        next.delete(image.id);
      }
      return next;
    });
  }

  protected toggleAll(checked: boolean): void {
    this.selection.set(new Set(checked ? this.selectable().map((image) => image.id) : []));
  }

  /** Puts the selected images in the trash in one call and reports what was skipped. */
  protected async trashSelected(): Promise<void> {
    const chosen = this.selectedRows();
    this.busy.set(true);
    try {
      const done = await this.api.trashMany(
        this.groupId(),
        chosen.map((image) => image.id),
      );
      this.names.set(new Map(chosen.map((image) => [image.id, image.name])));
      this.results.set(done.results);
      this.summaryOpen.set(true);
      this.images.reload();
    } catch (error) {
      this.toast.error(failureMessage(this.i18n, error));
    } finally {
      this.busy.set(false);
    }
  }

  /** An image was uploaded: the list starts again from the first page, most recent first. */
  protected onUploaded(): void {
    this.toast.success(this.i18n.t('COMPANIES.MEDIA.UPLOADED'));
    if (this.cursor() === undefined && this.sortValue() === DEFAULT_MEDIA_SORT && !this.inTrash()) {
      this.images.reload();
    } else {
      void this.listNav.change({ sort: null, trashed: null });
    }
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(
      () => void this.listNav.change({ q: text.trim() === '' ? null : text.trim() }),
    );
  }

  protected onSort(sort: string): void {
    void this.listNav.change({ sort: sort === DEFAULT_MEDIA_SORT ? null : sort });
  }

  protected onCompany(companyId: string): void {
    void this.listNav.change({ companyId: companyId === '' ? null : companyId });
  }

  protected onView(view: string): void {
    void this.listNav.change({ trashed: view === 'trash' ? 'true' : null });
  }

  protected onLimit(limit: number): void {
    void this.listNav.change({ limit: limit === MEDIA_PAGE_SIZE ? null : String(limit) });
  }

  protected createdOn(image: MediaImage): string {
    return image.createdAt === null
      ? ''
      : formatDate(image.createdAt, this.i18n.locale(), { dateStyle: 'medium' });
  }
}

/** Dictionary key of a sort (`-createdAt` is `CREATED_DESC`). */
function sortKey(sort: MediaSort): string {
  switch (sort) {
    case '-createdAt':
      return 'CREATED_DESC';
    case 'createdAt':
      return 'CREATED_ASC';
    case 'name':
      return 'NAME_ASC';
    case '-name':
      return 'NAME_DESC';
  }
}
