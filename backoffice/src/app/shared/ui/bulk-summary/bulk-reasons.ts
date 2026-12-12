import { Component, computed, inject, input } from '@angular/core';
import { bulkReasons } from '../../bulk/bulk-reasons';
import { BulkResult } from '../../bulk/bulk.types';
import { I18nService } from '../../../core/i18n/i18n.service';

/** The skipped results of a bulk run, one line per reason with the names of the elements. */
@Component({
  selector: 'fc-bulk-reasons',
  template: `
    <ul class="reasons">
      @for (group of groups(); track group.issue) {
        <li>
          <strong>{{ group.reason }}</strong>
          <span class="names">{{ group.names }}</span>
        </li>
      }
    </ul>
  `,
  styleUrl: './bulk-reasons.css',
})
export class BulkReasons {
  private readonly i18n = inject(I18nService);

  /** Results of the run. */
  readonly results = input.required<readonly BulkResult[]>();
  /** Names of the elements by id. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());

  protected readonly groups = computed(() => bulkReasons(this.i18n, this.results(), this.names()));
}
