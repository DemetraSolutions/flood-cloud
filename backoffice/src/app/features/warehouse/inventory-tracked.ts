import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { formatDay, formatQuantity } from '../documents/documents-format';
import { LotCountView, TrackedCountView } from './inventory.types';

/**
 * What the count of a product tracked by lot or serial number says besides its total (D-42): one sentence for each lot with
 * what was counted, what the storage held and the difference, the same for the goods with no lot, or the serial numbers
 * counted with the ones missing and the ones extra. In a blind count the server sends no stock, so a sentence has only the
 * count; the page never works the figures out again.
 */
@Component({
  selector: 'fc-inventory-tracked',
  templateUrl: './inventory-tracked.html',
  styleUrl: './inventory-tracked.css',
})
export class InventoryTracked {
  private readonly i18n = inject(I18nService);

  readonly tracked = input.required<TrackedCountView>();

  /** The sentences for the lots and the goods with no lot. */
  protected readonly rows = computed<readonly string[]>(() => {
    const view = this.tracked();
    const lots = (view.lots ?? []).map((lot) => this.sentence(this.lotName(lot), lot.counted, lot.expected, lot.difference));
    const unassigned = view.unassigned === undefined ? [] : [this.sentence(this.i18n.t('WAREHOUSE.LOTS.INVENTORY.UNASSIGNED'), view.unassigned.counted, view.unassigned.expected, view.unassigned.difference)];
    return [...lots, ...unassigned];
  });

  /** The sentences for the serial numbers: how many were counted, which are missing, which are extra. */
  protected readonly serialRows = computed<readonly string[]>(() => {
    const serials = this.tracked().serials;
    if (serials === undefined) {
      return [];
    }
    const t = (key: string, params: Record<string, string | number>): string => this.i18n.t(key, params);
    return [
      serials.counted === null ? t('WAREHOUSE.LOTS.INVENTORY.SERIALS_NOT_COUNTED', {}) : t('WAREHOUSE.LOTS.INVENTORY.SERIALS_COUNTED', { count: serials.counted.length }),
      ...(serials.expectedCount === undefined || serials.expectedCount === null ? [] : [t('WAREHOUSE.LOTS.INVENTORY.SERIALS_EXPECTED', { count: serials.expectedCount })]),
      ...(serials.missing === undefined || serials.missing === null || serials.missing.length === 0 ? [] : [t('WAREHOUSE.LOTS.INVENTORY.SERIALS_MISSING', { serials: serials.missing.join(', ') })]),
      ...(serials.extra === undefined || serials.extra === null || serials.extra.length === 0 ? [] : [t('WAREHOUSE.LOTS.INVENTORY.SERIALS_EXTRA', { serials: serials.extra.join(', ') })]),
    ];
  });

  private lotName(lot: LotCountView): string {
    const base = lot.expiry === null ? lot.code : this.i18n.t('WAREHOUSE.LOTS.LINE.LOT_EXPIRY', { code: lot.code, expiry: formatDay(this.i18n, lot.expiry) });
    return lot.lotId === null ? this.i18n.t('WAREHOUSE.LOTS.INVENTORY.NEW_LOT', { lot: base }) : base;
  }

  private sentence(name: string, counted: number | null, expected: number | null | undefined, difference: number | null | undefined): string {
    const quantity = (value: number | null): string => formatQuantity(this.i18n, value);
    const signed = (value: number | null | undefined): string => (value === null || value === undefined ? quantity(null) : `${value > 0 ? '+' : ''}${quantity(value)}`);
    return expected === undefined
      ? this.i18n.t('WAREHOUSE.LOTS.INVENTORY.ROW_BLIND', { name, counted: quantity(counted) })
      : this.i18n.t('WAREHOUSE.LOTS.INVENTORY.ROW', { name, counted: quantity(counted), expected: quantity(expected), difference: signed(difference) });
  }
}
