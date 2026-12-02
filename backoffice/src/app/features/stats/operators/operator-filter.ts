import { Component, computed, input, output } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../../../shared/ui/button/button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { Operator } from './operators-users';

/**
 * The multiple choice of the operators a page of the statistics is limited to (none chosen means
 * all of them): a button with the choice that opens the list of the operators, each a checkbox.
 */
@Component({
  selector: 'fc-stats-operator-filter',
  imports: [Button, Checkbox, TPipe],
  templateUrl: './operator-filter.html',
  styleUrl: './operator-filter.css',
})
export class OperatorFilter {
  /** The operators to choose from. */
  readonly operators = input.required<readonly Operator[]>();
  /** The ids chosen. */
  readonly chosen = input.required<readonly string[]>();
  /** What the list is doing: being read, shown, or not readable. */
  readonly state = input.required<'loading' | 'ready' | 'error'>();
  /** The ids chosen after a change. */
  readonly chosenChange = output<readonly string[]>();
  /** The user asks to read the list again. */
  readonly retry = output<void>();

  protected readonly set = computed(() => new Set(this.chosen()));

  protected toggle(id: string, checked: boolean): void {
    const others = this.chosen().filter((one) => one !== id);
    this.chosenChange.emit(checked ? [...others, id] : others);
  }
}
