import { Component, computed, effect, inject, input, linkedSignal, resource, signal, untracked } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiPage } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { DASH, formatAmount, formatQuantity, textOrDash } from '../documents/documents-format';
import { DocumentKind, documentsRoute, kindOfType, OBJECT_ID } from '../documents/documents.types';
import { selectionNames } from '../groups/catalogs/reference-loaders';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { setupFailureMessage } from './inventory-errors';
import { orderFailure } from './reorder-errors';
import { ReorderApi } from './reorder-api';
import { CreatedOrder, groupBySupplier, parseOrderQuantity, quantityText, ReorderGroup, ReorderRow } from './reorder.types';
import { StorageSelect } from './storage-select';
import { WarehouseApi } from './warehouse-api';

/** Page sizes offered by the paginator. */
export const REORDER_PAGE_SIZES = [25, 50, 100] as const;
const DEFAULT_LIMIT = 50;
const NO_PAGE: ApiPage<ReorderRow> = { data: [], page: { limit: DEFAULT_LIMIT, next: null } };

/** An order made, to link in the page. */
export interface OrderMade {
  readonly supplier: string;
  readonly order: CreatedOrder;
}

/**
 * The proposal of reorder of a storage (`/groups/:groupId/warehouse/reorder`): the products below their minimum stock,
 * grouped by their supplier, with the quantity that brings them up to the maximum (or the minimum), which the user can
 * change. The products with no supplier come last, as a group of their own, with no action. The point of sale, the storage
 * and the filters (supplier, category) are in the URL. Who also holds `documents:write` chooses the rows of a supplier and
 * makes one supplier order of them (prices and discounts come from the price list of the supplier, never from the page);
 * the order is linked, and the same body sent again does not make the order twice.
 */
@Component({
  selector: 'fc-reorder-page',
  imports: [Button, CursorPaginator, ErrorState, PageHeader, RouterLink, SearchCombobox, StorageSelect, TPipe],
  templateUrl: './reorder-page.html',
  styleUrl: './reorder-page.css',
})
export class ReorderPage {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ReorderApi);
  private readonly inventory = inject(InventoryApi);
  private readonly warehouse = inject(WarehouseApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);

  /** Route parameter and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly placeId = input<string>();
  readonly storageId = input<string>();
  readonly supplierId = input<string>();
  readonly categoryId = input<string>();
  readonly limit = input<string>();
  readonly cursor = input<string>();

  // ---- The choice ----------------------------------------------------------------------------------

  private readonly setupRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.warehouse.setup(params) });
  protected readonly places = computed(() => (this.setupRead.hasValue() ? this.setupRead.value().places : []));
  protected readonly setupError = computed(() => apiErrorOf(this.setupRead.error()));
  protected readonly setupFailed = computed(() => this.setupRead.error() !== undefined);
  protected readonly setupMessage = computed(() => setupFailureMessage(this.i18n, this.setupError(), 'WAREHOUSE.REORDER.TOO_MANY_PLACES'));
  private readonly currencyRead = resource({ params: () => this.groupId(), loader: ({ params }) => this.inventory.currency(params) });
  protected readonly currency = computed(() => (this.currencyRead.hasValue() ? this.currencyRead.value() : 'EUR'));

  protected readonly filters = computed<Record<string, string>>(() => {
    const valid = (value: string | undefined): value is string => value !== undefined && OBJECT_ID.test(value);
    const place = this.placeId();
    const storage = this.storageId();
    const supplier = this.supplierId();
    const category = this.categoryId();
    return {
      ...(valid(place) ? { placeId: place } : {}),
      ...(valid(storage) ? { storageId: storage } : {}),
      ...(valid(supplier) ? { supplierId: supplier } : {}),
      ...(valid(category) ? { categoryId: category } : {}),
    };
  });
  protected readonly chosen = computed(() => this.filters()['placeId'] !== undefined && this.filters()['storageId'] !== undefined);
  protected readonly pageSize = computed(() => {
    const value = Number(this.limit());
    return (REORDER_PAGE_SIZES as readonly number[]).includes(value) ? value : DEFAULT_LIMIT;
  });
  protected readonly pageSizes = REORDER_PAGE_SIZES;

  protected readonly canReadProducts = computed(() => this.session.can('products:read'));
  /** The order is a document: it is linked only for who may read the documents. */
  protected readonly canOpenOrders = computed(() => this.session.can('documents:read'));
  protected readonly canOrder = computed(() => this.session.can('warehouse:read') && this.session.can('documents:write'));
  protected readonly supplierSearch = async (text: string): Promise<readonly SearchOption[]> =>
    (await this.reference.lookup(this.groupId(), 'suppliers', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }));
  protected readonly categorySearch = async (text: string): Promise<readonly SearchOption[]> =>
    (await this.reference.lookup(this.groupId(), 'product-categories', { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }));
  private readonly supplierNames = selectionNames(
    () => (this.canReadProducts() && this.filters()['supplierId'] !== undefined ? [this.filters()['supplierId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'suppliers', ids),
  );
  private readonly categoryNames = selectionNames(
    () => (this.canReadProducts() && this.filters()['categoryId'] !== undefined ? [this.filters()['categoryId']] : []),
    (ids) => this.reference.lookupNames(this.groupId(), 'product-categories', ids),
  );
  protected readonly supplierLabel = computed(() => this.supplierNames()[this.filters()['supplierId'] ?? ''] ?? null);
  protected readonly categoryLabel = computed(() => this.categoryNames()[this.filters()['categoryId'] ?? ''] ?? null);

  // ---- The proposals ----------------------------------------------------------------------------------

  /** Cursors of the pages visited; another filter starts again from the first page. */
  protected readonly cursorStack = linkedSignal<string, readonly (string | null)[]>({ source: () => JSON.stringify([this.groupId(), this.filters()]), computation: () => [] });

  protected readonly proposals = resource({
    params: () => (this.chosen() ? { group: this.groupId(), filters: this.filters(), limit: this.pageSize(), cursor: this.cursor() ?? null } : undefined),
    loader: ({ params }) => this.api.proposals(params.group, { ...params.filters, limit: params.limit, ...(params.cursor === null ? {} : { cursor: params.cursor }) }),
  });
  private readonly page = computed(() => (this.proposals.hasValue() ? this.proposals.value() : NO_PAGE));
  protected readonly rows = computed(() => this.page().data);
  protected readonly nextCursor = computed(() => this.page().page.next);
  protected readonly groups = computed<ReorderGroup[]>(() => groupBySupplier(this.rows()));
  protected readonly loadError = computed(() => apiErrorOf(this.proposals.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  // ---- What the user chooses --------------------------------------------------------------------------

  /** The rows seen on the pages visited, by product: an order takes the rows chosen on any of them. */
  private readonly known = linkedSignal<string, Readonly<Record<string, ReorderRow>>>({ source: () => JSON.stringify([this.groupId(), this.filters()]), computation: () => ({}) });
  protected readonly selected = linkedSignal<string, ReadonlySet<string>>({ source: () => JSON.stringify([this.groupId(), this.filters()]), computation: () => new Set() });
  protected readonly typed = linkedSignal<string, Readonly<Record<string, string>>>({ source: () => JSON.stringify([this.groupId(), this.filters()]), computation: () => ({}) });
  protected readonly busy = signal<string | null>(null);
  protected readonly problems = signal<Readonly<Record<string, readonly string[]>>>({});
  protected readonly made = signal<readonly OrderMade[]>([]);
  private readonly keys = new Map<string, IdempotencyKey>();
  private readonly orderKind: DocumentKind = kindOfType('order')!;

  constructor() {
    // The rows of a page are remembered, so that the choice survives a change of page.
    effect(() => {
      const rows = this.rows();
      untracked(() => this.known.update((all) => ({ ...all, ...Object.fromEntries(rows.map((row) => [row.productId, row])) })));
    });
  }

  /** Whether the user can choose the rows of this group: with a supplier, and who may write documents. */
  protected canChoose(group: ReorderGroup): boolean {
    return this.canOrder() && group.supplierId !== null;
  }

  protected isSelected(row: ReorderRow): boolean {
    return this.selected().has(row.productId);
  }

  protected allSelected(group: ReorderGroup): boolean {
    return group.rows.every((row) => this.isSelected(row));
  }

  protected toggle(row: ReorderRow, checked: boolean): void {
    this.selected.update((all) => {
      const next = new Set(all);
      if (checked) {
        next.add(row.productId);
      } else {
        next.delete(row.productId);
      }
      return next;
    });
  }

  protected toggleGroup(group: ReorderGroup, checked: boolean): void {
    for (const row of group.rows) {
      this.toggle(row, checked);
    }
  }

  protected valueOf(row: ReorderRow): string {
    return this.typed()[row.productId] ?? quantityText(row.quantity);
  }

  protected invalid(row: ReorderRow): boolean {
    return parseOrderQuantity(this.valueOf(row)) === undefined;
  }

  protected onType(row: ReorderRow, text: string): void {
    this.typed.update((typed) => ({ ...typed, [row.productId]: text }));
  }

  /** The rows chosen for a supplier, on every page seen. */
  private chosenFor(supplierId: string): ReorderRow[] {
    const selected = this.selected();
    return Object.values(this.known()).filter((row) => selected.has(row.productId) && row.supplier?.contactId === supplierId);
  }

  protected chosenCount(group: ReorderGroup): number {
    return group.supplierId === null ? 0 : this.chosenFor(group.supplierId).length;
  }

  /** The order can be made when something is chosen and every quantity chosen is acceptable. */
  protected canMake(group: ReorderGroup): boolean {
    const chosen = group.supplierId === null ? [] : this.chosenFor(group.supplierId);
    return chosen.length > 0 && chosen.every((row) => !this.invalid(row));
  }

  // ---- What the page shows -----------------------------------------------------------------------------

  protected nameOf(row: ReorderRow): string {
    return row.name ?? row.code ?? DASH;
  }

  protected codeOf(row: ReorderRow): string {
    return textOrDash(row.code);
  }

  protected number(value: number | null): string {
    return value === null ? DASH : formatQuantity(this.i18n, value);
  }

  protected price(row: ReorderRow): string {
    return row.supplier?.price === null || row.supplier === null ? DASH : formatAmount(this.i18n, row.supplier.price, this.currency());
  }

  protected groupName(group: ReorderGroup): string {
    return group.supplierId === null ? this.i18n.t('WAREHOUSE.REORDER.NO_SUPPLIER') : (group.name ?? this.i18n.t('WAREHOUSE.REORDER.UNNAMED_SUPPLIER'));
  }

  protected quantityLabel(row: ReorderRow): string {
    return this.i18n.t('WAREHOUSE.REORDER.QUANTITY_LABEL', { name: this.nameOf(row) });
  }

  protected selectLabel(row: ReorderRow): string {
    return this.i18n.t('WAREHOUSE.REORDER.SELECT_LABEL', { name: this.nameOf(row) });
  }

  protected orderRoute(order: CreatedOrder): string[] {
    return documentsRoute(this.groupId(), this.orderKind, order.id);
  }

  protected orderText(made: OrderMade): string {
    const number = made.order.displayNumber ?? (made.order.number === null ? null : String(made.order.number));
    return number === null
      ? this.i18n.t('WAREHOUSE.REORDER.ORDER_LINK', { supplier: made.supplier })
      : this.i18n.t('WAREHOUSE.REORDER.ORDER_LINK_NUMBER', { supplier: made.supplier, number });
  }

  // ---- What the user does ----------------------------------------------------------------------------------

  protected onPlace(placeId: string): void {
    void this.navigate({ placeId: placeId === '' ? null : placeId, storageId: null, cursor: null });
  }

  protected onStorage(storageId: string): void {
    void this.navigate({ storageId: storageId === '' ? null : storageId, cursor: null });
  }

  protected onSupplier(option: SearchOption | null): void {
    void this.navigate({ supplierId: option?.value ?? null, cursor: null });
  }

  protected onCategory(option: SearchOption | null): void {
    void this.navigate({ categoryId: option?.value ?? null, cursor: null });
  }

  protected onLimit(limit: number): void {
    void this.navigate({ limit: String(limit), cursor: null });
  }

  protected onNext(cursor: string): void {
    this.cursorStack.update((stack) => [...stack, this.cursor() ?? null]);
    void this.navigate({ cursor });
  }

  protected onPrevious(): void {
    const stack = this.cursorStack();
    this.cursorStack.set(stack.slice(0, -1));
    void this.navigate({ cursor: stack[stack.length - 1] });
  }

  protected refresh(): void {
    this.proposals.reload();
  }

  protected reloadSetup(): void {
    this.setupRead.reload();
  }

  /** Makes the supplier order of the rows chosen for a supplier. */
  protected async makeOrder(group: ReorderGroup): Promise<void> {
    const supplierId = group.supplierId;
    if (supplierId === null || this.busy() !== null || !this.canMake(group)) {
      return;
    }
    const rows = this.chosenFor(supplierId);
    const body = {
      placeId: this.filters()['placeId'],
      supplierId,
      lines: rows.map((row) => ({ productId: row.productId, quantity: parseOrderQuantity(this.valueOf(row)) })),
    };
    const key = this.keys.get(supplierId) ?? new IdempotencyKey();
    this.keys.set(supplierId, key);
    this.busy.set(supplierId);
    this.problems.update((all) => ({ ...all, [supplierId]: [] }));
    try {
      const order = await this.api.createOrder(this.groupId(), body, key.forBody(body));
      key.reset();
      this.made.update((all) => [...all, { supplier: this.groupName(group), order }]);
      this.selected.update((all) => new Set([...all].filter((id) => !rows.some((row) => row.productId === id))));
    } catch (error) {
      this.problems.update((all) => ({ ...all, [supplierId]: orderFailure(this.i18n, error, rows.map((row) => this.nameOf(row))) }));
    } finally {
      this.busy.set(null);
    }
  }

  private navigate(change: Record<string, string | null>): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: change, queryParamsHandling: 'merge' });
  }
}
