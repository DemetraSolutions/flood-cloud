import { RouterLink } from '@angular/router';
import { Component, computed, effect, inject, input, output, resource, signal, untracked } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { formatDate, formatNumber } from '../../core/i18n/format';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi, ReferenceItem } from '../../core/reference/reference-api';
import { Button } from '../../shared/ui/button/button';
import { LinkButton } from '../../shared/ui/button/link-button';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog/confirm-dialog';
import { EmptyState } from '../../shared/ui/empty-state/empty-state';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { FormError } from '../../shared/ui/form-error/form-error';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { PlaceSetupReader } from '../product-categories/category-place-setup';
import { apiErrorOf } from '../profile/sessions';
import { placeIdsOf, storageText } from './product-lot-places';
import { ProductLotForm } from './product-lot-form';
import { ProductLotsApi } from './product-lots-api';
import { lotFailure } from './product-lots-errors';
import { Lot, LOT_LIMIT, LotWrite } from './product-lots.types';

/**
 * The lots of a saved product tracked by lot: the list (earliest expiry first) with, for each lot,
 * its code, expiry, supplier, label barcode and, for who also reads the warehouse, the stock in
 * each storage (and what has no lot yet); new lots, changes, deletions (refused while the lot has
 * stock), a button that generates the label barcode, and the two label prints. The writes present
 * the version of the product (`version`) and tell the page the new one (`versionChange`); a `412`
 * asks the page to read the product again (`stale`).
 */
@Component({
  selector: 'fc-product-lots',
  imports: [
    Button,
    ConfirmDialog,
    EmptyState,
    ErrorState,
    FormError,
    LinkButton,
    ProductLotForm,
    RouterLink,
    StatusBadge,
    TPipe,
  ],
  templateUrl: './product-lots.html',
  styleUrl: './product-section.css',
})
export class ProductLots {
  private readonly api = inject(ProductLotsApi);
  private readonly reference = inject(ReferenceApi);
  private readonly reader = inject(PlaceSetupReader);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly productId = input.required<string>();
  /** The product tracks the expiry of its lots. */
  readonly withExpiry = input(false);
  /** Version of the product (`If-Match` of the writes). */
  readonly version = input<string | null>(null);
  /** The user may write the lots (`products:update` on a product that is theirs). */
  readonly canWrite = input(false);
  /** The stores, to name the places of the stock. */
  readonly places = input<readonly ReferenceItem[]>([]);
  /** A write changed the product: its new version. */
  readonly versionChange = output<string | null>();
  /** The product changed under the page: it must be read again. */
  readonly stale = output<void>();

  protected readonly limit = LOT_LIMIT;
  protected readonly listed = resource({
    params: () => ({ groupId: this.groupId(), productId: this.productId() }),
    loader: ({ params }) => this.api.list(params.groupId, params.productId),
  });
  protected readonly lots = computed(() => (this.listed.hasValue() ? this.listed.value().lots : []));
  /** What has no lot yet, `null` when the user cannot read the warehouse. */
  protected readonly unassigned = computed(() => {
    const rows = this.listed.hasValue() ? this.listed.value().unassigned : null;
    return rows?.filter((row) => row.quantity !== 0) ?? null;
  });
  private readonly loadError = computed(() => (this.listed.error() === undefined ? undefined : apiErrorOf(this.listed.error())));
  protected readonly loadFailure = computed(() => {
    const error = this.loadError();
    return error === undefined ? null : this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  /** The id the server gave to the request that failed (to quote to the support), `null` when it has none. */
  protected readonly loadRequestId = computed(() => this.loadError()?.requestId ?? null);
  private readonly names = resource({
    params: () => {
      const ids = [...new Set(this.lots().flatMap((lot) => (lot.supplierId === null ? [] : [lot.supplierId])))];
      return ids.length === 0 ? undefined : { groupId: this.groupId(), ids };
    },
    loader: async ({ params }) => {
      const page = await this.reference.lookup(params.groupId, 'suppliers', { ids: params.ids, limit: 100 });
      return new Map<string, string>(page.data.map((item) => [item.id, item.name]));
    },
  });
  private readonly placeNames = computed(
    () => new Map(this.places().map((place) => [place.id, place.name])),
  );
  /** The lots as the page shows them. */
  protected readonly rows = computed(() => {
    const today = new Date().toLocaleDateString('en-CA');
    const names = this.names.hasValue() ? this.names.value() : new Map<string, string>();
    return this.lots().map((lot) => ({
      lot,
      expired: lot.expiry !== null && lot.expiry < today,
      expiry: lot.expiry === null ? null : this.day(lot.expiry),
      supplier: lot.supplierId === null ? null : (names.get(lot.supplierId) ?? lot.supplierId),
      stock: (lot.stock ?? []).map((row) => ({
        where: storageText(this.placeNames(), this.reader.states(), row),
        quantity: formatNumber(row.quantity, this.i18n.locale(), { maximumFractionDigits: 6 }),
      })),
    }));
  });
  protected readonly unassignedRows = computed(() =>
    (this.unassigned() ?? []).map((row) => ({
      where: storageText(this.placeNames(), this.reader.states(), row),
      quantity: formatNumber(row.quantity, this.i18n.locale(), { maximumFractionDigits: 6 }),
    })),
  );
  protected readonly full = computed(() => this.lots().length >= LOT_LIMIT);

  /** The lot being created (`'new'`), changed or deleted; `null` for none. */
  protected readonly editing = signal<Lot | 'new' | null>(null);
  protected readonly deleting = signal<Lot | null>(null);
  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly staleVersion = signal(false);

  constructor() {
    // The names of the storages of the stores that hold stock are read once.
    effect(() => {
      const rows = [...this.lots().flatMap((lot) => lot.stock ?? []), ...(this.unassigned() ?? [])];
      const groupId = this.groupId();
      untracked(() => placeIdsOf(rows).forEach((placeId) => this.reader.load(groupId, placeId)));
    });
  }

  protected reload(): void {
    this.failure.set(null);
    this.staleVersion.set(false);
    this.listed.reload();
  }

  protected printCode(lot: Lot): string[] {
    return ['/groups', this.groupId(), 'print', 'lot-code', this.productId(), lot.id];
  }

  protected printGs1(lot: Lot): string[] {
    return ['/groups', this.groupId(), 'print', 'lot-gs1', this.productId(), lot.id];
  }

  /** A lot was written: the page learns the new version and the list is read again. */
  protected onSaved(result: LotWrite): void {
    this.editing.set(null);
    this.versionChange.emit(result.etag);
    this.listed.reload();
  }

  protected onStale(): void {
    this.editing.set(null);
    this.stale.emit();
    this.listed.reload();
  }

  /** Gives the lot a barcode the server generates. */
  protected async generate(lot: Lot): Promise<void> {
    await this.run(() =>
      this.api.update(this.groupId(), this.productId(), lot.id, { generateBarcode: true }, this.version()),
    );
  }

  protected async remove(): Promise<void> {
    const lot = this.deleting();
    if (lot === null) {
      return;
    }
    const done = await this.run(() =>
      this.api.remove(this.groupId(), this.productId(), lot.id, this.version()),
    );
    if (done) {
      this.deleting.set(null);
    }
  }

  /** Runs a write: the new version goes to the page, the failure is explained. */
  private async run(write: () => Promise<LotWrite>): Promise<boolean> {
    this.busy.set(true);
    this.failure.set(null);
    this.staleVersion.set(false);
    try {
      this.onSaved(await write());
      return true;
    } catch (error) {
      const failure = lotFailure(this.i18n, error);
      this.failure.set(failure.summary);
      this.staleVersion.set(failure.stale);
      this.deleting.set(null);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private day(value: string): string {
    return formatDate(new Date(`${value}T12:00:00`), this.i18n.locale());
  }
}
