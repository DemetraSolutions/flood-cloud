import { Component, computed, inject } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CardCsv } from '../stats-card-csv';
import { itemsPerSaleTable } from '../stats-card-tables';
import { ChangeTexts } from '../stats-compare';
import { CsvTexts } from '../stats-export-tables';
import { StatsChange, StatsDelta } from '../stats-delta';
import { StatsFormat } from '../stats-format';
import { StatsModelCard } from '../stats-model-card';
import { STATS_REQUEST } from '../stats-request';
import { StatsTable, TableCell } from '../stats-table';
import { isPlacesProfile, PlacesProfile } from '../stats-views';
import { changeCellOf, referenceChangeOf } from './sales-changes';
import { StatsValue } from '../stats-value';

/** The text of a figure that is not there (a store with no sales). */
const NONE = '–';

/**
 * The articles per sale (the card "Articoli per scontrino"): how many articles go in a sale over
 * all the stores read (one big number) and for each store (a table with a bar proportional to the
 * largest). Comparing, the big number and each store carry their change against the reference
 * (the view `placesProfile` answers it as `referenceResult`); a store the reference does not have
 * is "nuovo". It draws what the server derived (the `model` of the request of the page it is
 * projected in), so it is not there when the answer has no store.
 */
@Component({
  selector: 'fc-stats-items-per-sale',
  imports: [StatsDelta, StatsModelCard, StatsTable, StatsValue],
  templateUrl: './stats-items-per-sale.html',
  styleUrl: './sales-cards.css',
})
export class StatsItemsPerSale {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly request = inject(STATS_REQUEST);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The stores of the answer, `null` when it has none (an older server, no sales). */
  protected readonly profile = computed(() => {
    const model = this.request.model();
    return isPlacesProfile(model) && model.points.length > 0 ? model : null;
  });
  /** The stores of the reference period, `null` while the page does not compare or the reference has no sales. */
  private readonly reference = computed<PlacesProfile | null>(() => {
    const model = this.request.referenceModel();
    return isPlacesProfile(model) ? model : null;
  });
  /** The page compares its period with a reference. */
  protected readonly comparing = computed(() => this.request.comparison() !== null);
  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.ITEMS_PER_SALE'));

  /** The CSV of the stores: the articles per sale and, comparing, the reference and the change. */
  protected readonly csv = computed<CardCsv | null>(() => {
    const profile = this.profile();
    return profile === null
      ? null
      : {
          tables: [
            itemsPerSaleTable(
              this.title(),
              profile.points,
              this.reference()?.points ?? null,
              this.comparing(),
              this.texts,
            ),
          ],
        };
  });

  private readonly changeTexts = computed<ChangeTexts>(() => ({
    percent: this.format.percent,
    added: this.i18n.t('STATS.COMPARISON.NEW'),
    unknown: this.i18n.t('STATS.COMPARISON.UNKNOWN'),
  }));

  private ratioText(value: number | null): string {
    return value === null ? NONE : this.format.quantity(value);
  }

  /**
   * The change of the articles per sale of a store against the reference: "nuovo" for a store the
   * reference does not have, none when either side has no sale to divide by.
   *
   * @param value The articles per sale of the store, `null` without sales.
   * @param known The ones of the store in the reference: `undefined` when it is not there, `null` without sales.
   */
  private changeCell(value: number | null, known: number | null | undefined): string | TableCell {
    if (value === null || known === null) {
      return NONE;
    }
    const texts = this.changeTexts();
    return changeCellOf(
      known === undefined
        ? referenceChangeOf(0, value, 'revenue', texts, 'b')
        : referenceChangeOf(known, value, 'revenue', texts),
    );
  }

  /** The big number: the articles per sale of all the stores, with its change and its reference when comparing. */
  protected readonly figure = computed(() => {
    const total = this.profile()!.totals.itemsPerSale;
    const before = this.reference()?.totals.itemsPerSale ?? null;
    const change: StatsChange | null =
      total === null || before === null
        ? null
        : referenceChangeOf(before, total, 'revenue', this.changeTexts());
    const period = this.request.comparison()?.a.period;
    return {
      value: total === null ? null : this.format.quantity(total),
      change: change === null || change.text === NONE ? null : change,
      reference:
        this.comparing() && before !== null && period !== undefined
          ? this.i18n.t('STATS.COMPARISON.REFERENCE', {
              value: this.format.quantity(before),
              period: this.format.range(period),
            })
          : null,
    };
  });

  protected readonly headers = computed(() => [
    this.i18n.t('STATS.COLUMN.place'),
    this.i18n.t('STATS.COLUMN.itemsPerSale'),
    ...(this.comparing() ? [this.i18n.t('STATS.ITEMS_PER_SALE.CHANGE')] : []),
  ]);

  protected readonly rows = computed<(string | TableCell)[][]>(() => {
    const points = this.profile()!.points;
    const largest = Math.max(0, ...points.map((point) => point.itemsPerSale ?? 0));
    const comparing = this.comparing();
    const before = new Map(
      (this.reference()?.points ?? []).map((point) => [
        String(point.key['place']),
        point.itemsPerSale,
      ]),
    );
    return points.map((point) => {
      const key = String(point.key['place']);
      const value = point.itemsPerSale;
      const row: (string | TableCell)[] = [
        this.format.dimension('place', point.key),
        {
          text: this.ratioText(value),
          ...(value === null || largest === 0 ? {} : { bar: value / largest }),
        },
      ];
      if (comparing) {
        row.push(this.changeCell(value, before.get(key)));
      }
      return row;
    });
  });
}
