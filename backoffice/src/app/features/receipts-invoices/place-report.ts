import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH } from '../documents/documents-format';
import { Cell, cellsOf, columnGroups, dayText, numberingCheck, vatColumnsOf } from './receipts-invoices-support';
import { PlaceReport } from './receipts-invoices.types';

/** A row of the table of a place. */
interface Line {
  readonly key: string;
  readonly label: string;
  readonly rebuilt: boolean;
  readonly cells: readonly Cell[];
}

/**
 * The table of a place of the report "receipts and invoices": a row for each day with something, with the net receipts of the printers (with the VAT of each rate or nature
 * and what an invoice gathered later), the invoices by type and the combined total, then the totals of the place and the numbers each sectional used. Presentation only:
 * every figure comes from the server, already added up; here they are only formatted. A day rebuilt from the receipts carries a marker with its explanation.
 */
@Component({
  selector: 'fc-place-report',
  imports: [StatusBadge, TPipe],
  templateUrl: './place-report.html',
  styleUrl: './place-report.css',
})
export class PlaceReportTable {
  private readonly i18n = inject(I18nService);

  /** The place and its figures. */
  readonly place = input.required<PlaceReport>();
  /** ISO 4217 code of the currency of the group. */
  readonly currency = input.required<string>();

  protected readonly title = computed(() => {
    const place = this.place();
    return place.placeId === null ? this.i18n.t('RECEIPTS_INVOICES.NO_PLACE') : (place.name ?? this.i18n.t('RECEIPTS_INVOICES.UNNAMED_PLACE'));
  });
  protected readonly headingId = computed(() => `place-${this.place().placeId ?? 'none'}`);
  private readonly vat = computed(() => vatColumnsOf(this.place()));
  protected readonly groups = computed(() => columnGroups(this.i18n, this.vat()));
  protected readonly lines = computed<Line[]>(() => {
    const place = this.place();
    return place.days.map((day) => ({
      key: day.date,
      label: dayText(this.i18n, day.date),
      rebuilt: day.rt.rebuilt,
      cells: cellsOf(this.i18n, day, this.vat(), this.currency()),
    }));
  });
  protected readonly totals = computed(() => cellsOf(this.i18n, this.place().totals, this.vat(), this.currency()));
  protected readonly anyRebuilt = computed(() => this.lines().some((line) => line.rebuilt));
  protected readonly numbering = computed(() =>
    this.place().numbering.map((range, index) => ({
      key: `${String(index)}`,
      sectional: range.sectional ?? DASH,
      credit: range.credit,
      first: range.first,
      last: range.last,
      count: range.count,
      check: numberingCheck(range),
    })),
  );
}
