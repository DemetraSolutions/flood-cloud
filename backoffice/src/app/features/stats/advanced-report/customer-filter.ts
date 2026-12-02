import { Component, input, output } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { Button } from '../../../shared/ui/button/button';
import { SearchCombobox, SearchOption } from '../../../shared/ui/search-combobox/search-combobox';

/**
 * The customers a page of the statistics is limited to (none means all of them): a search over the
 * contacts of the group that adds a customer to the list, and the list with a button to remove
 * each one. Only ids travel in the request; the name of a customer that was not chosen here
 * (a link opened from the URL) is not known and shows as "Cliente selezionato".
 */
@Component({
  selector: 'fc-stats-customer-filter',
  imports: [Button, SearchCombobox, TPipe],
  templateUrl: './customer-filter.html',
  styleUrl: './customer-filter.css',
})
export class CustomerFilter {
  /** The ids chosen. */
  readonly chosen = input.required<readonly string[]>();
  /** The names of the customers chosen in this session, by id. */
  readonly names = input.required<Readonly<Record<string, string>>>();
  /** Searches the contacts that match a text. */
  readonly search = input.required<(text: string) => Promise<readonly SearchOption[]>>();
  /** Whether more customers can be added. */
  readonly canAdd = input(true);
  /** A customer was chosen in the search. */
  readonly add = output<SearchOption>();
  /** The user removed a customer from the list. */
  readonly remove = output<string>();
}
