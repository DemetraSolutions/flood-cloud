import { httpResource } from '@angular/common/http';
import { Component, computed, DestroyRef, effect, inject, input, linkedSignal, resource, signal, untracked } from '@angular/core';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatQuantity } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { ResetApi } from './reset-api';
import { ResetConfirmDialog } from './reset-confirm-dialog';
import { ResetProgress } from './reset-progress';
import { isActive, RESET_HISTORY_LIMIT, RESET_POLL_MS, ResetJob, stateKey, stateTone } from './reset.types';
import { StorageSelect } from './storage-select';
import { WarehouseApi } from './warehouse-api';
import { formatDateTime } from './warehouse-format';

/**
 * The page "Azzera deposito" (`/groups/:groupId/warehouse/tools/reset`, only for who holds `warehouse:reset`): the choice of
 * a point of sale and a storage, what the reset does and does not, the strong confirmation (the name of the storage typed),
 * then the progress of the job and the history of the resets.
 *
 * The job is read again every {@link RESET_POLL_MS} milliseconds while it is waiting or running; the reading stops when the
 * job ends or the page is closed, and starts again when the page is opened with a job still going (it is found in the first
 * page of the history). A failed reading is shown and the page keeps trying.
 */
@Component({
  selector: 'fc-reset-page',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, PageHeader, ResetConfirmDialog, ResetProgress, StatusBadge, StorageSelect, TPipe],
  templateUrl: './reset-page.html',
  styleUrl: './reset-page.css',
})
export class ResetPage {
  private readonly warehouse = inject(WarehouseApi);
  private readonly api = inject(ResetApi);
  private readonly session = inject(SessionService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly i18n = inject(I18nService);

  /** Route parameter (bound by the router). */
  readonly groupId = input.required<string>();

  // ---- What can be reset ----------------------------------------------------------------------

  private readonly setupRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => this.warehouse.setup(params),
  });
  protected readonly places = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly setupError = computed(() => apiErrorOf(this.setupRead.error()));
  protected readonly setupMessage = computed(() => {
    const error = this.setupError();
    if (error === null) {
      return this.i18n.t('ERRORS.GENERIC.MESSAGE');
    }
    return error.details.some((detail) => detail.field === 'places' && detail.issue === 'tooMany') ? this.i18n.t('WAREHOUSE.RESET.TOO_MANY_PLACES') : this.i18n.t(apiErrorMessageKey(error));
  });
  protected readonly failed = computed(() => this.setupRead.error() !== undefined);

  protected readonly placeId = linkedSignal<string, string>({ source: this.groupId, computation: () => '' });
  protected readonly storageId = linkedSignal<string, string>({ source: this.groupId, computation: () => '' });
  protected readonly storageName = computed(() => this.places().find((place) => place.id === this.placeId())?.storages.find((storage) => storage.id === this.storageId())?.name ?? null);
  protected readonly confirming = signal(false);

  protected onPlace(placeId: string): void {
    this.placeId.set(placeId);
    this.storageId.set('');
  }

  // ---- The job in progress --------------------------------------------------------------------

  protected readonly job = signal<ResetJob | null>(null);
  /** The message of the last reading of the job that failed; `null` while the readings work. */
  protected readonly pollFailure = signal<string | null>(null);
  protected readonly running = computed(() => {
    const job = this.job();
    return job !== null && isActive(job);
  });
  private timer: ReturnType<typeof setTimeout> | null = null;
  private alive = true;
  private resumed = false;

  // ---- The history ----------------------------------------------------------------------------

  private readonly cursor = linkedSignal<string, string | null>({ source: this.groupId, computation: () => null });
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({ source: this.groupId, computation: () => [] });
  protected readonly history = httpResource<ApiPage<ResetJob>>(() => {
    const params: Record<string, string | number> = { limit: RESET_HISTORY_LIMIT };
    const cursor = this.cursor();
    if (cursor !== null) {
      params['cursor'] = cursor;
    }
    return { url: this.api.url(this.groupId()), params };
  });
  protected readonly rows = computed(() => (this.history.hasValue() ? this.history.value().data : []));
  protected readonly nextCursor = computed(() => (this.history.hasValue() ? this.history.value().page.next : null));
  protected readonly historyError = computed(() => apiErrorOf(this.history.error()));
  protected readonly historyMessage = computed(() => failureMessage(this.i18n, this.history.error()));

  protected readonly columns = computed<TableColumn<ResetJob>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.RESET.COLUMN.${key}`);
    return [
      { key: 'createdAt', header: col('REQUESTED'), cell: (row) => formatDateTime(this.i18n, row.createdAt) },
      { key: 'storage', header: col('STORAGE'), cell: (row) => row.storageName },
      { key: 'place', header: col('PLACE'), hideNarrow: true, cell: (row) => this.places().find((place) => place.id === row.placeId)?.name ?? DASH },
      { key: 'state', header: col('STATE') },
      { key: 'requestedBy', header: col('BY'), hideNarrow: true, cell: (row) => this.requesterText(row) },
      { key: 'finishedAt', header: col('FINISHED'), hideNarrow: true, cell: (row) => formatDateTime(this.i18n, row.finishedAt) },
      { key: 'movements', header: col('MOVEMENTS'), align: 'end', cell: (row) => formatQuantity(this.i18n, row.progress.movementsDeleted) },
      { key: 'products', header: col('PRODUCTS'), align: 'end', cell: (row) => formatQuantity(this.i18n, row.progress.productsProcessed) },
    ];
  });
  protected readonly rowKey = (row: ResetJob): string => row.id;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.alive = false;
      this.stop();
    });
    // A job still going found in the first page of the history (the page was opened again) is followed.
    effect(() => {
      if (!this.history.hasValue()) {
        return;
      }
      const active = this.history.value().data.find(isActive);
      untracked(() => {
        if (!this.resumed) {
          this.resumed = true;
          if (active !== undefined && this.job() === null) {
            this.track(active);
          }
        }
      });
    });
  }

  protected stateText(row: ResetJob): string {
    return this.i18n.t(stateKey(row.state));
  }

  protected stateTone(row: ResetJob) {
    return stateTone(row.state);
  }

  /** The job that was just asked for: it is followed to the end. */
  protected onStarted(job: ResetJob): void {
    this.history.reload();
    this.track(job);
  }

  protected refresh(): void {
    this.history.reload();
    this.setupRead.reload();
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor()]);
    this.cursor.set(cursor);
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursorStack.set(stack.slice(0, -1));
    this.cursor.set(stack[stack.length - 1]);
  }

  /** Shows a job and, while it goes on, reads it again at intervals. */
  private track(job: ResetJob): void {
    this.stop();
    this.job.set(job);
    if (isActive(job)) {
      this.timer = setTimeout(() => void this.poll(job.id), RESET_POLL_MS);
    } else {
      this.history.reload();
    }
  }

  private async poll(id: string): Promise<void> {
    this.timer = null;
    try {
      const job = await this.api.get(this.groupId(), id);
      if (!this.alive) {
        return;
      }
      this.pollFailure.set(null);
      this.track(job);
    } catch (error) {
      if (!this.alive) {
        return;
      }
      this.pollFailure.set(failureMessage(this.i18n, error));
      this.timer = setTimeout(() => void this.poll(id), RESET_POLL_MS);
    }
  }

  private stop(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private requesterText(row: ResetJob): string {
    if (row.requestedBy === null) {
      return DASH;
    }
    // The name is the one the server read; without it the current user is still "you" and anybody else is not available.
    return row.requestedByName ?? this.i18n.t(row.requestedBy === this.session.me()?.id ? 'WAREHOUSE.RESET.YOU' : 'WAREHOUSE.RESET.USER_UNAVAILABLE');
  }
}
