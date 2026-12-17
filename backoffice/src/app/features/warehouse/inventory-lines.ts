import { Component, computed, ElementRef, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { createDebouncer, SEARCH_DEBOUNCE_MS } from '../../shared/util/debouncer';
import { DASH, formatQuantity, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { InventoryTracked } from './inventory-tracked';
import { InventoryTrackedCount } from './inventory-tracked-count';
import { Button } from '../../shared/ui/button/button';
import { CountSaver } from './inventory-counts';
import { COUNT_FILTERS, CountFilter, InventoryLine, parseCount, productName } from './inventory.types';

/** Lines on a page of the count. */
export const LINES_PAGE_SIZES = [25, 50, 100, 200] as const;

/**
 * The lines of the count of an inventory session: the products of the perimeter, searched by text and filtered by whether
 * they were counted, a page at a time. Where the session is open and the user may write, each line has a field for the
 * quantity counted, made for the keyboard: Enter goes to the field of the next line (a pause, or Enter on the last one,
 * saves what was typed, in blocks); a text that is not a quantity is flagged and is not sent; an empty field takes the
 * count away. In a blind count the stock is not shown (the server does not send it) and neither is the difference.
 */
@Component({
  selector: 'fc-inventory-lines',
  imports: [Button, CellTemplate, CursorPaginator, DataTable, ErrorState, InventoryTracked, InventoryTrackedCount, Select, TextField, TPipe],
  templateUrl: './inventory-lines.html',
  styleUrl: './inventory-lines.css',
})
export class InventoryLines {
  private readonly api = inject(InventoryApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly debouncer = createDebouncer(SEARCH_DEBOUNCE_MS);
  protected readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly inventoryId = input.required<string>();
  /** A blind count shows no stock and no difference. */
  readonly blind = input.required<boolean>();
  /**
   * The session is confirmed: the stock and the difference are the ones frozen when it was confirmed (the server sends them;
   * the client never works them out again), a dash where there are none (a product not counted, a session confirmed before
   * the figures were frozen). They are shown also in a blind count, whose difference is the point of the confirmation.
   */
  readonly confirmed = input(false);
  /** The user may type counts (the session is open and he holds `warehouse:write`). */
  readonly editable = input.required<boolean>();
  /** Saves the counts typed. */
  readonly saver = input.required<CountSaver>();

  /** The product being counted by lot or serial number in the dialog, `null` for none. */
  protected readonly trackedLine = signal<InventoryLine | null>(null);
  protected readonly trackedOpen = signal(false);
  protected readonly filter = signal<CountFilter>('all');
  protected readonly searchText = signal('');
  private readonly query = signal('');
  protected readonly limit = signal<number>(50);
  /** The text typed in each field, by product: it wins over what the server sent until the page is read again. */
  protected readonly typed = linkedSignal<string, Readonly<Record<string, string>>>({ source: () => this.inventoryId(), computation: () => ({}) });
  /** Cursors of the pages visited, the first is the start; another filter starts again. */
  private readonly cursors = linkedSignal<string, readonly (string | null)[]>({ source: () => JSON.stringify([this.inventoryId(), this.filter(), this.query(), this.limit()]), computation: () => [null] });

  protected readonly lines = resource({
    params: () => ({ group: this.groupId(), id: this.inventoryId(), filter: this.filter(), q: this.query(), limit: this.limit(), cursor: this.cursors().at(-1) ?? null }),
    loader: ({ params }) =>
      this.api.lines(params.group, params.id, {
        limit: params.limit,
        ...(params.cursor === null ? {} : { cursor: params.cursor }),
        ...(params.filter === 'all' ? {} : { counted: String(params.filter === 'counted') }),
        ...(params.q === '' ? {} : { q: params.q }),
      }),
  });
  protected readonly rows = computed(() => (this.lines.hasValue() ? this.lines.value().data : []));
  protected readonly nextCursor = computed(() => (this.lines.hasValue() ? this.lines.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.lines.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly pageSizes = LINES_PAGE_SIZES;
  protected readonly filterOptions = computed<SelectOption[]>(() => COUNT_FILTERS.map((filter) => ({ value: filter, label: this.i18n.t(`WAREHOUSE.INVENTORY.LINES.FILTER_${filter.toUpperCase()}`) })));

  protected readonly columns = computed<TableColumn<InventoryLine>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.INVENTORY.LINES.${key}`);
    return [
      { key: 'code', header: col('CODE'), hideNarrow: true, cell: (row) => textOrDash(row.code) },
      { key: 'name', header: col('NAME') },
      { key: 'unit', header: col('UNIT'), hideNarrow: true, cell: (row) => textOrDash(row.measureLoad) },
      ...(this.blind() ? [] : [{ key: 'stock', header: col('STOCK'), align: 'end' as const, cell: (row: InventoryLine) => this.stockText(row) }]),
      { key: 'counted', header: col('COUNTED'), align: 'end' as const },
      ...(this.blind() && !this.confirmed() ? [] : [{ key: 'difference', header: col('DIFFERENCE'), align: 'end' as const, hideNarrow: true, cell: (row: InventoryLine) => this.differenceText(row) }]),
    ];
  });
  protected readonly rowKey = (row: InventoryLine): string => row.productId;

  protected nameOf(row: InventoryLine): string {
    return productName(row.name, this.i18n.language()) ?? row.code ?? DASH;
  }

  /** The stock now (the frozen one when confirmed): a dash when the server has none. */
  protected stockText(row: InventoryLine): string {
    return row.currentStock === undefined || row.currentStock === null ? DASH : formatQuantity(this.i18n, row.currentStock);
  }

  /** The text of the field of a line: what was typed, else the count the server has. */
  protected valueOf(row: InventoryLine): string {
    return this.typed()[row.productId] ?? (row.countedQuantity === null ? '' : String(row.countedQuantity).replace('.', ','));
  }

  /** Whether what was typed in a line is not a quantity. */
  protected invalid(row: InventoryLine): boolean {
    return parseCount(this.valueOf(row)) === undefined;
  }

  protected inputLabel(row: InventoryLine): string {
    return this.i18n.t('WAREHOUSE.INVENTORY.LINES.COUNT_LABEL', { name: this.nameOf(row) });
  }

  /** What the count says against the stock now: the sign is the direction of the correction. */
  protected differenceText(row: InventoryLine): string {
    if (this.confirmed()) {
      return row.difference === undefined || row.difference === null ? DASH : this.signed(row.difference);
    }
    const counted = parseCount(this.valueOf(row));
    if (counted === null || counted === undefined || row.currentStock === undefined || row.currentStock === null) {
      return DASH;
    }
    return this.signed(Math.round((counted - row.currentStock) * 1e6) / 1e6);
  }

  private signed(difference: number): string {
    return `${difference > 0 ? '+' : ''}${formatQuantity(this.i18n, difference)}`;
  }

  protected onType(row: InventoryLine, text: string): void {
    this.typed.update((typed) => ({ ...typed, [row.productId]: text }));
    const count = parseCount(text);
    if (count !== undefined) {
      this.saver().set(row.productId, count);
    }
  }

  protected openTracked(row: InventoryLine): void {
    this.trackedLine.set(row);
    this.trackedOpen.set(true);
  }

  /** The label of the button that counts a tracked product: by lot, or the serial numbers. */
  protected trackedLabel(row: InventoryLine): string {
    return this.i18n.t(row.tracked?.tracking === 'serial' ? 'WAREHOUSE.LOTS.INVENTORY.COUNT_SERIALS' : 'WAREHOUSE.LOTS.INVENTORY.COUNT_LOTS');
  }

  protected trackedAria(row: InventoryLine): string {
    return this.i18n.t('WAREHOUSE.LOTS.INVENTORY.COUNT_NAMED', { label: this.trackedLabel(row), name: this.nameOf(row) });
  }

  /** Enter goes to the field of the next line, and saves when there is none. */
  protected onEnter(event: Event): void {
    event.preventDefault();
    const fields = [...this.host.nativeElement.querySelectorAll<HTMLInputElement>('input.count')];
    const next = fields[fields.indexOf(event.target as HTMLInputElement) + 1];
    if (next === undefined) {
      void this.saver().flush();
    } else {
      next.focus();
      next.select();
    }
  }

  protected onFilter(value: string): void {
    this.filter.set(value as CountFilter);
  }

  protected onSearch(text: string): void {
    this.searchText.set(text);
    this.debouncer.schedule(() => this.query.set(text.trim()));
  }

  protected onLimit(limit: number): void {
    this.limit.set(limit);
  }

  protected onNext(cursor: string): void {
    this.cursors.update((all) => [...all, cursor]);
  }

  protected onPrevious(): void {
    this.cursors.update((all) => all.slice(0, -1));
  }

  protected reload(): void {
    this.lines.reload();
  }
}
