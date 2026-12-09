import { Component, inject, input, model } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SearchCombobox, SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { DASH, formatAmount, formatQuantity } from './documents-format';

/** A line of a passive invoice as the matcher shows it. */
export interface MatchLine {
  readonly index: number;
  readonly description: string;
  readonly quantity: number;
  readonly unit: string | null;
  readonly netTotal: number;
  /** More than one product has the code of the line. */
  readonly ambiguous: boolean;
}

/** The product a line is matched to. */
export interface MatchChoice {
  readonly productId: string;
  readonly name: string;
  /** How the server found it (`supplierCode`, `barcode`); `null` for a choice of the user. */
  readonly by: string | null;
}

/** The choices by index of the line; a line without one is free. */
export type MatchChoices = Readonly<Record<number, MatchChoice>>;

/**
 * The lines of a passive invoice with the product each one is matched to: the one the server
 * proposed (by the code of the supplier or the barcode), which the user confirms, changes with a
 * search in the catalog, or clears to leave the line free. Without a way to search the user can
 * only keep or clear what is there.
 */
@Component({
  selector: 'fc-passive-matches',
  imports: [SearchCombobox, StatusBadge, TPipe],
  templateUrl: './passive-matches.html',
  styleUrl: './passive-matches.css',
})
export class PassiveMatches {
  private readonly i18n = inject(I18nService);

  readonly lines = input.required<readonly MatchLine[]>();
  /** The currency of the amounts. */
  readonly currency = input.required<string>();
  /** The choices (two-way). */
  readonly choices = model.required<MatchChoices>();
  /** Searches the catalog by text; `null` when the user cannot read the products. */
  readonly search = input<((text: string) => Promise<readonly SearchOption[]>) | null>(null);
  /** The message of the server for a line, by index. */
  readonly errors = input<Readonly<Record<number, string>>>({});

  protected amount(line: MatchLine): string {
    return formatAmount(this.i18n, line.netTotal, this.currency());
  }

  protected quantity(line: MatchLine): string {
    const text = formatQuantity(this.i18n, line.quantity);
    return line.unit === null ? text : `${text} ${line.unit}`;
  }

  protected figures(line: MatchLine): string {
    return `${this.quantity(line)} · ${this.amount(line)}`;
  }

  protected description(line: MatchLine): string {
    return line.description === '' ? DASH : line.description;
  }

  protected choiceOf(line: MatchLine): MatchChoice | null {
    return this.choices()[line.index] ?? null;
  }

  protected errorOf(line: MatchLine): string | null {
    return this.errors()[line.index] ?? null;
  }

  /** The user chose a product or cleared the choice. */
  protected pick(line: MatchLine, option: SearchOption | null): void {
    const next = { ...this.choices() };
    if (option === null) {
      delete next[line.index];
    } else {
      next[line.index] = { productId: option.value, name: option.label, by: null };
    }
    this.choices.set(next);
  }
}
