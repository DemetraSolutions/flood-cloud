import { Component, computed, inject, input, signal } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { CardCsv } from '../stats-card-csv';
import { commissionTable, CommissionLine } from '../stats-card-tables';
import { CsvTexts } from '../stats-export-tables';
import { StatsFormat } from '../stats-format';
import { StatsModelCard } from '../stats-model-card';
import { StatsTable } from '../stats-table';
import { StatsResult } from '../stats.types';

/** A percentage of at most two digits before the point and two after (the text is already written with a point). */
const PERCENT = /^\d{1,2}(\.\d{1,2})?$/;

/** Highest commission the simulator takes, in hundredths of a percent (10%). */
const MAX_HUNDREDTHS = 1000;

/** What the field says: nothing yet, a percentage in hundredths of a percent, or a text that is not one. */
type Entry = { readonly kind: 'empty' } | { readonly kind: 'invalid' } | { readonly kind: 'ok'; readonly hundredths: number };

/**
 * What a text typed in the field means: a percentage from 0 to 10 with at most two decimals, written
 * with a comma or a point; empty is "nothing asked yet".
 *
 * @param text What the user typed.
 */
function entryOf(text: string): Entry {
  const clean = text.trim().replace(',', '.');
  if (clean === '') {
    return { kind: 'empty' };
  }
  if (!PERCENT.test(clean)) {
    return { kind: 'invalid' };
  }
  const hundredths = Math.round(Number(clean) * 100);
  return hundredths > MAX_HUNDREDTHS ? { kind: 'invalid' } : { kind: 'ok', hundredths };
}

/**
 * The simulator of the commissions of the POS terminals (the card "Simulatore delle commissioni
 * POS" of the tab Terminals): a field "Commissione %" (0 to 10, two decimals, a comma or a point)
 * and, with a percentage, a table with the electronic turnover of each terminal, the commission it
 * would cost (turnover times the percentage) and what is left, with the totals; "Esporta CSV" saves
 * that table (the percentage typed is a line of the file, nothing else). The computation is
 * in the browser only: the percentage is not kept anywhere (not in the URL, not in the storage, not
 * sent to the server) and is gone when the page is left. Amounts are summed in cents, so the lines
 * add up to the totals. It draws the plain answer of the query `terminals` of the page (the page
 * hands it over) and must be projected in a `StatsView`.
 */
@Component({
  selector: 'fc-stats-commission-simulator',
  imports: [StatsModelCard, StatsTable, TextField, TPipe],
  templateUrl: './stats-commission-simulator.html',
  styleUrl: '../sales/sales-cards.css',
})
export class StatsCommissionSimulator {
  private readonly format = inject(StatsFormat);
  private readonly i18n = inject(I18nService);
  private readonly texts: CsvTexts = {
    t: (key, params) => this.i18n.t(key, params),
    format: this.format,
  };

  /** The answer of the query `terminals`, `null` while the page has none. */
  readonly result = input<StatsResult | null>(null);

  protected readonly title = computed(() => this.i18n.t('STATS.SECTION.COMMISSION_SIMULATOR'));
  /** What the user typed in the field (never kept). */
  protected readonly text = signal('');
  private readonly entry = computed(() => entryOf(this.text()));
  protected readonly error = computed(() =>
    this.entry().kind === 'invalid' ? this.i18n.t('STATS.COMMISSION.INVALID') : null,
  );
  /** The card has terminals to draw. */
  protected readonly ready = computed(() => (this.result()?.rows.length ?? 0) > 0);

  /** The terminals with their turnover and commission in cents, `null` without a valid percentage. */
  private readonly lines = computed<readonly CommissionLine[] | null>(() => {
    const entry = this.entry();
    const result = this.result();
    if (entry.kind !== 'ok' || result === null) {
      return null;
    }
    return result.rows.map((row) => {
      const turnover = Math.round(Number(row['electronic']) * 100);
      const commission = Math.round((turnover * entry.hundredths) / 10_000);
      return { name: this.format.dimension('posTerminal', row), turnover, commission };
    });
  });

  /** The CSV of the table: only there with a valid percentage, which the file says (the only place it is written). */
  protected readonly csv = computed<CardCsv | null>(() => {
    const lines = this.lines();
    const entry = this.entry();
    return lines === null || entry.kind !== 'ok'
      ? null
      : {
          tables: [commissionTable(this.title(), lines, this.texts)],
          options: {
            header: [
              {
                label: this.i18n.t('STATS.COMMISSION.FIELD'),
                value: (entry.hundredths / 100)
                  .toFixed(2)
                  .replace('.', this.format.decimalSeparator()),
              },
            ],
          },
        };
  });

  /** The table of the percentage typed, `null` without a valid one. */
  protected readonly table = computed(() => {
    const lines = this.lines();
    if (lines === null) {
      return null;
    }
    const money = (cents: number) => this.format.money(cents / 100);
    const sums = lines.reduce(
      (sum, line) => ({
        turnover: sum.turnover + line.turnover,
        commission: sum.commission + line.commission,
      }),
      { turnover: 0, commission: 0 },
    );
    return {
      headers: [
        this.i18n.t('STATS.COLUMN.posTerminal'),
        this.i18n.t('STATS.COMMISSION.TURNOVER'),
        this.i18n.t('STATS.COMMISSION.COMMISSION'),
        this.i18n.t('STATS.COMMISSION.NET'),
      ],
      rows: lines.map((line) => [
        line.name,
        money(line.turnover),
        money(line.commission),
        money(line.turnover - line.commission),
      ]),
      totals: [
        this.i18n.t('STATS.TOTAL'),
        money(sums.turnover),
        money(sums.commission),
        money(sums.turnover - sums.commission),
      ],
    };
  });
}
