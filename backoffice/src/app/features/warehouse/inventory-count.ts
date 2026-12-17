import { Component, computed, effect, inject, input, resource, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { createDebouncer } from '../../shared/util/debouncer';
import { DASH, formatAmount, formatQuantity, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { InventoryConfirm } from './inventory-confirm';
import { CountSaver } from './inventory-counts';
import { InventoryDifferences } from './inventory-differences';
import { inventoryFailure } from './inventory-errors';
import { InventoryLines } from './inventory-lines';
import { ConfirmationOutcome, inventoryRoute, InventoryConfirmation, InventorySession, isWorking, stateKey, stateTone, VersionedSession } from './inventory.types';
import { WriteFailure } from './warehouse-errors';
import { WarehouseApi } from './warehouse-api';
import { formatDateTime } from './warehouse-format';
import { warehouseRoute } from './warehouse.types';

/** Milliseconds between two reads of a session whose confirmation goes on in the background. */
export const CONFIRMATION_POLL_MS = 3000;

/** Milliseconds after a save before the progress is read again. */
export const PROGRESS_DELAY_MS = 1000;

/** The tabs of an open session. */
const TABS = ['count', 'differences'] as const;

/**
 * The page of an inventory session (`/groups/:groupId/warehouse/inventories/:inventoryId`). While the session is open it is
 * the count: the lines with a field for the quantity counted (saved in blocks as the user types), and the summary of the
 * differences with their value; from here the session is confirmed, after an explicit choice for the products not counted, or
 * canceled. When it is confirmed the corrections are written in blocks, in the request or in the background: the page reads
 * the session at intervals until the work ends (and stops when the page closes), and shows the progress, the movements
 * written and, for a session that `failed`, how to resume it or cancel it. Without `warehouse:write` the page only reads.
 */
@Component({
  selector: 'fc-inventory-count',
  imports: [Button, ConfirmDialog, ErrorState, FormError, InventoryConfirm, InventoryDifferences, InventoryLines, PageHeader, RouterLink, StatusBadge, TabList, TPipe],
  templateUrl: './inventory-count.html',
  styleUrl: './inventory-count.css',
})
export class InventoryCount {
  private readonly api = inject(InventoryApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly session = inject(SessionService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);
  private readonly progressDebouncer = createDebouncer(PROGRESS_DELAY_MS);
  protected readonly i18n = inject(I18nService);

  /** Route parameters and query parameter (bound by the router). */
  readonly groupId = input.required<string>();
  readonly inventoryId = input.required<string>();
  readonly tab = input<string>();

  protected readonly detail = resource({
    params: () => ({ group: this.groupId(), id: this.inventoryId() }),
    loader: ({ params }) => this.api.detail(params.group, params.id),
  });
  protected readonly read = computed<VersionedSession | null>(() => (this.detail.hasValue() ? this.detail.value() : null));
  protected readonly inventory = computed<InventorySession | null>(() => this.read()?.session ?? null);
  protected readonly loadError = computed(() => apiErrorOf(this.detail.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  private readonly currencyRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.api.currency(params) });
  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });
  protected readonly currency = computed(() => (this.currencyRead.hasValue() ? this.currencyRead.value() : 'EUR'));
  private readonly place = computed(() => {
    const placeId = this.inventory()?.placeId;
    return (this.setupRead.hasValue() ? this.setupRead.value().places : []).find((place) => place.id === placeId);
  });
  protected readonly placeName = computed(() => textOrDash(this.place()?.name));
  protected readonly storageName = computed(() => textOrDash(this.place()?.storages.find((storage) => storage.id === this.inventory()?.storageId)?.name));

  protected readonly canWrite = computed(() => this.session.can('warehouse:write'));
  protected readonly editable = computed(() => this.canWrite() && this.inventory()?.state === 'open');
  protected readonly isOpen = computed(() => this.inventory()?.state === 'open');

  protected readonly current = computed(() => (this.tab() === 'differences' ? 'differences' : 'count'));
  protected readonly tabs = computed<TabItem[]>(() => TABS.map((id) => ({ id, label: this.i18n.t(`WAREHOUSE.INVENTORY.TAB.${id.toUpperCase()}`) })));
  protected readonly listRoute = computed(() => inventoryRoute(this.groupId()));
  protected readonly notice = signal<string | null>(null);
  /** Changes when counts were saved: the summary of the differences is read again. */
  protected readonly savedCount = signal(0);

  /** Saves the counts typed, in blocks; a save changes the progress. */
  protected readonly saver = new CountSaver({
    save: (counts) => this.api.saveCounts(this.groupId(), this.inventoryId(), counts),
    describe: (error) => inventoryFailure(this.i18n, error).message,
    saved: () => {
      this.savedCount.update((count) => count + 1);
      this.progressDebouncer.schedule(() => this.detail.reload());
    },
  });

  constructor() {
    // A session whose confirmation goes on is read again at intervals; the timer goes with the page and with the state.
    effect((onCleanup) => {
      const read = this.read();
      if (read !== null && isWorking(read.session.state)) {
        const timer = setTimeout(() => this.detail.reload(), CONFIRMATION_POLL_MS);
        onCleanup(() => clearTimeout(timer));
      }
    });
  }

  // ---- What the page shows -----------------------------------------------------------------------

  protected stateText(session: InventorySession): string {
    return this.i18n.t(stateKey(session.state));
  }

  protected tone(session: InventorySession) {
    return stateTone(session.state);
  }

  protected date(value: string | null): string {
    return formatDateTime(this.i18n, value);
  }

  protected number(value: number | null): string {
    return value === null ? DASH : formatQuantity(this.i18n, value);
  }

  protected amount(value: number | null): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected categoriesText(session: InventorySession): string {
    return session.categoryIds.length === 0 ? this.i18n.t('WAREHOUSE.INVENTORY.ALL_PRODUCTS') : this.i18n.t('WAREHOUSE.INVENTORY.CATEGORIES_COUNT', { count: session.categoryIds.length });
  }

  /** What the confirmation could not write as counted (D-42), as sentences; empty when it wrote everything as counted. */
  protected anomalyRows(confirmation: InventoryConfirmation): readonly string[] {
    return Object.entries(confirmation.anomalies ?? {}).map(([code, count]) => this.i18n.t('WAREHOUSE.LOTS.INVENTORY.ANOMALY', { text: this.i18n.t(`WAREHOUSE.LOTS.INVENTORY.ANOMALY_${code.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase()}`), count: formatQuantity(this.i18n, count) }));
  }

  protected phaseText(phase: 'counts' | 'uncounted' | 'done'): string {
    return this.i18n.t(`WAREHOUSE.INVENTORY.PHASE.${phase.toUpperCase()}`);
  }

  /** The list of the movements; the filter of the session (all of its movements, whatever their date) is its query. */
  protected readonly movementsRoute = computed(() => warehouseRoute(this.groupId(), 'movements'));

  protected movementsQuery(session: InventorySession): Record<string, string> {
    return { inventoryId: session.id };
  }

  // ---- What the user does ------------------------------------------------------------------------

  protected onTab(tab: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'count' ? null : tab }, queryParamsHandling: 'merge' });
  }

  protected refresh(): void {
    this.detail.reload();
  }

  // The confirmation: what is typed is saved first and the session read again, so the dialog carries the version of the moment.
  protected readonly confirmOpen = signal(false);
  protected readonly confirmFor = signal<VersionedSession | null>(null);
  protected readonly preparing = signal(false);

  protected async askConfirmation(): Promise<void> {
    this.notice.set(null);
    this.preparing.set(true);
    try {
      if (!(await this.saver.flush())) {
        this.notice.set(this.i18n.t('WAREHOUSE.INVENTORY.ERROR.UNSAVED'));
        return;
      }
      this.confirmFor.set(await this.api.detail(this.groupId(), this.inventoryId()));
      this.confirmOpen.set(true);
    } catch (error) {
      this.notice.set(inventoryFailure(this.i18n, error).message);
    } finally {
      this.preparing.set(false);
    }
  }

  protected onConfirmed(outcome: ConfirmationOutcome): void {
    this.toast.success(this.i18n.t(outcome.finished ? 'WAREHOUSE.INVENTORY.CONFIRM.DONE' : 'WAREHOUSE.INVENTORY.CONFIRM.STARTED'));
    this.detail.reload();
  }

  protected onConfirmFailed(failure: WriteFailure): void {
    this.notice.set(failure.message);
    if (failure.reread) {
      // After a `412` somebody saved counts: the session and the differences are read again, and the user confirms again.
      this.savedCount.update((count) => count + 1);
      this.detail.reload();
    }
  }

  // The cancellation.
  protected readonly cancelOpen = signal(false);
  protected readonly cancelBusy = signal(false);

  protected async cancelSession(): Promise<void> {
    this.cancelBusy.set(true);
    try {
      await this.api.cancel(this.groupId(), this.inventoryId());
      this.cancelOpen.set(false);
      this.toast.success(this.i18n.t('WAREHOUSE.INVENTORY.CANCEL.DONE'));
    } catch (error) {
      this.cancelOpen.set(false);
      this.notice.set(inventoryFailure(this.i18n, error).message);
    } finally {
      this.cancelBusy.set(false);
      this.detail.reload();
    }
  }
}
