import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input, linkedSignal, resource, viewChildren } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { TabItem, TabList } from '../../shared/ui/tab-list/tab-list';
import { apiErrorOf } from '../profile/sessions';
import { AdjustForm } from './adjust-form';
import { LeaveAware, LeaveConfirm } from './leave-confirm';
import { ProductionForm } from './production-form';
import { StockForm } from './stock-form';
import { TransferForm } from './transfer-form';
import { WarehouseApi } from './warehouse-api';
import { warehouseRoute } from './warehouse.types';

/** The five kinds of movement the user writes by hand, one tab each. */
export const NEW_TABS = ['load', 'unload', 'adjust', 'transfer', 'production'] as const;

/** A tab of the new movement page. */
export type NewTab = (typeof NEW_TABS)[number];

/**
 * The page of a new movement (`/groups/:groupId/warehouse/movements/new`, for who holds `warehouse:write`): five tabs, one
 * per kind (load, unload, correction, transfer, production), each its own form. A tab opened keeps what was typed while the
 * user looks at another, and the tab is in the URL (`?tab=`), so a link opens the right one. The points of sale, their
 * storages and the rules come from one read of the setup of the warehouse (only `warehouse:read` is needed). Leaving with
 * something typed asks for a confirmation.
 */
@Component({
  selector: 'fc-movement-new',
  imports: [AdjustForm, ConfirmDialog, ErrorState, PageHeader, ProductionForm, RouterLink, StockForm, TabList, TPipe, TransferForm],
  templateUrl: './movement-new.html',
  styleUrl: './movement-new.css',
})
export class MovementNew implements LeaveAware {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(WarehouseApi);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameter (bound by the router). */
  readonly groupId = input.required<string>();
  readonly tab = input<string>();

  protected readonly current = computed<NewTab>(() => NEW_TABS.find((id) => id === this.tab()) ?? 'load');
  /** The tabs opened so far: their forms stay alive (and keep their data) while another one is shown. */
  protected readonly visited = linkedSignal<NewTab, ReadonlySet<NewTab>>({
    source: this.current,
    computation: (current, previous) => new Set([...(previous?.value ?? []), current]),
  });
  protected readonly tabs = computed<TabItem[]>(() => NEW_TABS.map((id) => ({ id, label: this.i18n.t(`WAREHOUSE.NEW.TAB.${id.toUpperCase()}`) })));
  protected readonly listRoute = computed(() => warehouseRoute(this.groupId(), 'movements'));

  private readonly setupRead = resource({
    params: () => this.groupId(),
    loader: ({ params }) => this.api.setup(params),
  });
  private readonly currencies = httpResource<ApiData<{ code: string }[]>>(() => `/v1/groups/${encodeURIComponent(this.groupId())}/lookup/currencies`);
  protected readonly places = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly rules = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().rules : []));
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly loadError = computed(() => apiErrorOf(this.setupRead.error()));
  protected readonly failed = computed(() => this.setupRead.error() !== undefined);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    if (error === null) {
      return this.i18n.t('ERRORS.GENERIC.MESSAGE');
    }
    // More than 500 points of sale in the perimeter: the server shows none rather than a partial list.
    return this.i18n.t(error.details.some((detail) => detail.field === 'places' && detail.issue === 'tooMany') ? 'WAREHOUSE.NEW.TOO_MANY_PLACES' : apiErrorMessageKey(error));
  });
  protected readonly loading = computed(() => this.setupRead.isLoading());

  /** The forms opened so far (`#form` in the template): each knows, synchronously, whether it has work in it (nothing once it is written). */
  private readonly forms = viewChildren<{ dirty(): boolean }>('form');
  /** Whether any form of any tab has work in it that leaving would lose (derived from the forms, never copied). */
  protected readonly unsaved = computed(() => this.forms().some((form) => form.dirty()));
  protected readonly leave = new LeaveConfirm();

  /**
   * Asked by the route guard when the user leaves the page: immediate when no form has work in it, otherwise the user
   * confirms in a dialog.
   *
   * @returns `true` to leave, `false` to stay.
   */
  confirmLeave(): boolean | Promise<boolean> {
    return this.unsaved() ? this.leave.ask() : true;
  }

  protected onTab(tab: string): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'load' ? null : tab }, queryParamsHandling: 'merge' });
  }

  protected reload(): void {
    this.setupRead.reload();
  }
}
