import { Component, computed, input, model } from '@angular/core';
import { TPipe } from '../../../core/i18n/t-pipe';
import { BulkResult } from '../../bulk/bulk.types';
import { Button } from '../button/button';
import { Dialog } from '../dialog/dialog';
import { BulkReasons } from './bulk-reasons';

/**
 * What a bulk action did: how many elements it reached and, for the skipped ones, a readable
 * reason with their names; a run that stopped on a failure says so.
 */
@Component({
  selector: 'fc-bulk-summary',
  imports: [BulkReasons, Button, Dialog, TPipe],
  templateUrl: './bulk-summary.html',
  styleUrl: './bulk-summary.css',
})
export class BulkSummary {
  /** Results of the run, in the order of the request. */
  readonly results = input.required<readonly BulkResult[]>();
  /** The outcome of an element that was done. */
  readonly okOutcome = input.required<string>();
  /** Dictionary prefix of the texts of the action (`DONE` is the line of the elements done). */
  readonly text = input.required<string>();
  /** Names of the elements by id. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  /** The message of the failure that stopped the run, if any. */
  readonly failure = input<string | null>(null);
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);

  protected readonly done = computed(
    () => this.results().filter((result) => result.outcome === this.okOutcome()).length,
  );
  protected readonly skipped = computed(
    () => this.results().filter((result) => result.outcome === 'skipped').length,
  );
  protected readonly doneKey = computed(() => `${this.text()}.DONE`);
}
