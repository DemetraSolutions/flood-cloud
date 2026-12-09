import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { DataTable } from '../../shared/ui/data-table/data-table';
import { TableColumn } from '../../shared/ui/data-table/data-table.types';
import { CellTemplate } from '../../shared/ui/data-table/table-templates';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { abbreviateId } from '../activity-log/activity-log.types';
import { DASH } from '../documents/documents-format';
import { ANOMALY_SUFFIX, dayText, money } from './receipts-invoices-support';
import { Anomaly, PlaceReport } from './receipts-invoices.types';

/** A row of the table, ready to show. */
interface Line {
  readonly key: string;
  readonly day: string;
  readonly place: string;
  readonly titleKey: string;
  readonly textKey: string;
  readonly repeats: string | null;
  readonly stored: string;
  readonly counted: string;
  readonly excluded: boolean;
}

/**
 * The anomalies of the report "receipts and invoices": the closures of the printers that are not summed blindly. The count is always the whole one; the list the server
 * sends is limited. For each closure it says, in plain words, what was wrong, what the closure stored and what it counts for in the totals; the closures left out of the
 * totals are marked, the corrected ones are not.
 */
@Component({
  selector: 'fc-anomalies-panel',
  imports: [CellTemplate, DataTable, StatusBadge, TPipe],
  templateUrl: './anomalies-panel.html',
  styleUrl: './anomalies-panel.css',
})
export class AnomaliesPanel {
  private readonly i18n = inject(I18nService);

  /** The anomalies listed by the server. */
  readonly anomalies = input.required<readonly Anomaly[]>();
  /** How many anomalies there are in all. */
  readonly count = input.required<number>();
  /** The places of the report (the short id is shown for an anomaly of one that is not there or has no name). */
  readonly places = input.required<readonly PlaceReport[]>();
  /** ISO 4217 code of the currency of the group. */
  readonly currency = input.required<string>();

  private readonly placeNames = computed(() =>
    Object.fromEntries(this.places().flatMap((place) => (place.placeId === null || place.name === null ? [] : [[place.placeId, place.name] as const]))),
  );
  protected readonly cut = computed(() => this.count() > this.anomalies().length);
  protected readonly lines = computed<Line[]>(() =>
    this.anomalies().map((anomaly) => {
      const suffix = ANOMALY_SUFFIX[anomaly.kind];
      return {
        key: `${anomaly.closureId}|${anomaly.kind}`,
        day: dayText(this.i18n, anomaly.day),
        place: this.placeNames()[anomaly.placeId] ?? abbreviateId(anomaly.placeId),
        titleKey: `RECEIPTS_INVOICES.ANOMALY.${suffix}.TITLE`,
        textKey: `RECEIPTS_INVOICES.ANOMALY.${suffix}.TEXT`,
        repeats: anomaly.duplicateOf === null ? null : abbreviateId(anomaly.duplicateOf),
        stored: anomaly.storedAmountCents === null ? DASH : money(this.i18n, anomaly.storedAmountCents, this.currency()),
        counted: money(this.i18n, anomaly.countedCents, this.currency()),
        excluded: anomaly.excluded,
      };
    }),
  );
  protected readonly columns = computed<TableColumn<Line>[]>(() => {
    const col = (key: string): string => this.i18n.t(`RECEIPTS_INVOICES.ANOMALIES.${key}`);
    return [
      { key: 'day', header: col('DAY'), cell: (row) => row.day },
      { key: 'place', header: col('PLACE'), cell: (row) => row.place },
      { key: 'kind', header: col('KIND') },
      { key: 'stored', header: col('STORED'), align: 'end', cell: (row) => row.stored },
      { key: 'counted', header: col('COUNTED'), align: 'end', cell: (row) => row.counted },
      { key: 'state', header: col('STATE') },
    ];
  });
  protected readonly rowKey = (row: Line): string => row.key;
}
