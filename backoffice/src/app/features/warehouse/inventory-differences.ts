import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { CursorPaginator } from '../../shared/ui/cursor-paginator/cursor-paginator';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { DASH, formatAmount, formatQuantity, textOrDash } from '../documents/documents-format';
import { apiErrorOf } from '../profile/sessions';
import { InventoryApi } from './inventory-api';
import { InventoryTracked } from './inventory-tracked';
import { InventoryDifference, productName } from './inventory.types';

/** Differences on a page of the summary. */
export const DIFFERENCE_PAGE_SIZES = [50, 100, 200] as const;

/**
 * The summary of an inventory session before the confirmation: the counted products whose count is not the stock now, with
 * the difference and what it is worth at the weighted average cost. It is shown also in a blind count (that is the point of
 * the summary). A product whose stock is not a number has no difference and is left out of the confirmation: it is
 * flagged. The page that holds it changes `refresh` when counts were saved, to read the summary again.
 */
@Component({
  selector: 'fc-inventory-differences',
  imports: [CellTemplate, CursorPaginator, DataTable, ErrorState, InventoryTracked, TPipe],
  templateUrl: './inventory-differences.html',
  styleUrl: './inventory-differences.css',
})
export class InventoryDifferences {
  private readonly api = inject(InventoryApi);
  protected readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly inventoryId = input.required<string>();
  /** ISO 4217 code of the currency of the group. */
  readonly currency = input.required<string>();
  /** Changes when the counts changed, to read the summary again. */
  readonly refresh = input(0);

  protected readonly limit = signal<number>(50);
  private readonly cursors = linkedSignal<string, readonly (string | null)[]>({ source: () => JSON.stringify([this.inventoryId(), this.limit()]), computation: () => [null] });

  protected readonly differences = resource({
    params: () => ({ group: this.groupId(), id: this.inventoryId(), limit: this.limit(), cursor: this.cursors().at(-1) ?? null, refresh: this.refresh() }),
    loader: ({ params }) => this.api.differences(params.group, params.id, { limit: params.limit, ...(params.cursor === null ? {} : { cursor: params.cursor }) }),
  });
  protected readonly rows = computed(() => (this.differences.hasValue() ? this.differences.value().data : []));
  protected readonly nextCursor = computed(() => (this.differences.hasValue() ? this.differences.value().page.next : null));
  protected readonly loadError = computed(() => apiErrorOf(this.differences.error()));
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });
  protected readonly pageSizes = DIFFERENCE_PAGE_SIZES;
  protected readonly skipped = computed(() => this.rows().filter((row) => row.difference === null).length);

  protected readonly columns = computed<TableColumn<InventoryDifference>[]>(() => {
    const col = (key: string): string => this.i18n.t(`WAREHOUSE.INVENTORY.DIFFERENCES.${key}`);
    return [
      { key: 'code', header: col('CODE'), hideNarrow: true, cell: (row) => textOrDash(row.code) },
      { key: 'name', header: col('NAME') },
      { key: 'unit', header: col('UNIT'), hideNarrow: true, cell: (row) => textOrDash(row.measureLoad) },
      { key: 'counted', header: col('COUNTED'), align: 'end', cell: (row) => formatQuantity(this.i18n, row.countedQuantity) },
      { key: 'stock', header: col('STOCK'), align: 'end', cell: (row) => formatQuantity(this.i18n, row.currentStock) },
      { key: 'difference', header: col('DIFFERENCE'), align: 'end', cell: (row) => this.differenceText(row) },
      { key: 'value', header: col('VALUE'), align: 'end', hideNarrow: true, cell: (row) => formatAmount(this.i18n, row.value, this.currency()) },
    ];
  });
  protected readonly rowKey = (row: InventoryDifference): string => row.productId;

  protected nameOf(row: InventoryDifference): string {
    return productName(row.name, this.i18n.language()) ?? row.code ?? DASH;
  }

  /** The difference with its sign; a dash when the stock is not a number. */
  protected differenceText(row: InventoryDifference): string {
    return row.difference === null ? DASH : `${row.difference > 0 ? '+' : ''}${formatQuantity(this.i18n, row.difference)}`;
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
    this.differences.reload();
  }
}
