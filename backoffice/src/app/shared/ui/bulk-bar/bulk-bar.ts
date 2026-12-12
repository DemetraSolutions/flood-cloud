import { Component, input, output } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Checkbox } from '../checkbox/checkbox';

/**
 * The bar above a list with a selection: the "select all" box, how many are selected and, once
 * there is a selection, the bulk actions projected into it (buttons shown only to who may use
 * them). Nothing is shown when there is nothing to select.
 */
@Component({
  selector: 'fc-bulk-bar',
  imports: [Checkbox, TPipe],
  templateUrl: './bulk-bar.html',
  styleUrl: './bulk-bar.css',
})
export class BulkBar {
  /** How many rows can be selected. */
  readonly total = input.required<number>();
  /** How many are selected. */
  readonly selected = input.required<number>();
  /** Whether all of them are. */
  readonly allSelected = input.required<boolean>();
  /** Emitted when the user selects all or none. */
  readonly toggleAll = output<boolean>();
}
