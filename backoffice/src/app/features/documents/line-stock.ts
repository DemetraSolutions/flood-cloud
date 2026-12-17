import { Component, computed, inject, input, model } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { SerialList } from '../../shared/ui/serial-list/serial-list';
import { TextField } from '../../shared/ui/text-field/text-field';
import { formatQuantity } from './documents-format';
import { parseDecimal } from './editor/editor-model';
import { emptyEntry, MAX_LOT_CODE, NEW_LOT, StockEntries, StockEntry, StockLine } from './line-stock.model';
import { isLotTracked, lotOptions } from './lot-serials';

/** The field of a line a message can be shown on. */
type StockField = 'choice' | 'code' | 'expiry' | 'quantity' | 'serials';

/**
 * The lot or the serial numbers of the goods that go into the warehouse, line by line: for a
 * product tracked by lot the user chooses an existing lot (and how much goes to it) or asks for
 * a new one (code and, where the product needs it, expiry); for a product tracked by serial number
 * he enters them one by one (a scanner sends one and presses Enter). The message of a refused
 * line is shown on the field it most likely concerns, so that it is tied to it for assistive technology.
 * Only the lines of tracked products are given.
 */
@Component({
  selector: 'fc-line-stock',
  imports: [Select, SerialList, TextField, TPipe],
  templateUrl: './line-stock.html',
  styleUrl: './line-stock.css',
})
export class LineStock {
  private readonly i18n = inject(I18nService);

  /** The lines of tracked products whose goods are loaded. */
  readonly lines = input.required<readonly StockLine[]>();
  /** What the user typed, by position of the line (two-way). */
  readonly entries = model.required<StockEntries>();
  /** The message for a line, by position of the line. */
  readonly errors = input<Readonly<Record<number, string>>>({});

  protected readonly newLot = NEW_LOT;
  protected readonly rows = computed(() =>
    this.lines().map((line) => ({
      line,
      lot: isLotTracked(line.tracking.tracking),
      options: (line.unload === true ? lotOptions(this.i18n, line.tracking.lots) : [...lotOptions(this.i18n, line.tracking.lots), { value: NEW_LOT, label: this.i18n.t('DOCUMENTS.LOTS.NEW_LOT') }]) as SelectOption[],
      automatic: line.unload === true,
      expiryRequired: line.tracking.tracking === 'lotExpiry',
    })),
  );

  protected entryOf(line: StockLine): StockEntry {
    return this.entries()[line.index] ?? emptyEntry(line);
  }

  /**
   * The message of a line when it belongs to `field`, `null` otherwise. The message names no field, so it goes to the one the
   * entry points at: the lot (nothing chosen), the code or the expiry of a new lot, the quantity of an existing lot, the serial numbers.
   */
  protected errorOf(line: StockLine, field: StockField): string | null {
    const message = this.errors()[line.index] ?? null;
    return message !== null && this.fieldOf(line, this.entryOf(line)) === field ? message : null;
  }

  private fieldOf(line: StockLine, entry: StockEntry): StockField {
    if (!isLotTracked(line.tracking.tracking)) {
      return 'serials';
    }
    if (entry.choice === '') {
      return 'choice';
    }
    if (entry.choice === NEW_LOT) {
      const code = entry.code.trim();
      return code === '' || code.length > MAX_LOT_CODE ? 'code' : 'expiry';
    }
    const quantity = parseDecimal(entry.quantity);
    return quantity === null || quantity <= 0 ? 'quantity' : 'choice';
  }

  protected title(line: StockLine): string {
    return this.i18n.t('DOCUMENTS.LOTS.LINE', { position: line.index + 1, name: line.name, quantity: formatQuantity(this.i18n, line.quantity) });
  }

  /** Changes a part of the entry of a line. */
  protected patch(line: StockLine, change: Partial<StockEntry>): void {
    this.entries.update((entries) => ({ ...entries, [line.index]: { ...this.entryOf(line), ...change } }));
  }
}
