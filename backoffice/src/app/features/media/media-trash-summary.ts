import { Component, computed, inject, input, model } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { MEDIA_TRASH_ISSUES, MediaTrashIssue, MediaTrashResult } from './media.types';

/** Dictionary key of the reason of each issue. */
const ISSUE_KEYS: Readonly<Record<MediaTrashIssue, string>> = {
  forbidden: 'FORBIDDEN',
  alreadyTrashed: 'ALREADY_TRASHED',
  conflict: 'CONFLICT',
  notFound: 'NOT_FOUND',
};

/** One reason of the summary with the images skipped for it. */
interface IssueGroup {
  readonly issue: MediaTrashIssue;
  readonly reason: string;
  readonly names: readonly string[];
}

/**
 * Outcome of putting several images in the trash: how many went and, for the skipped ones, a
 * readable reason per issue with their names (an image the user did not select by name shows
 * as unknown).
 */
@Component({
  selector: 'fc-media-trash-summary',
  imports: [Button, Dialog, TPipe],
  templateUrl: './media-trash-summary.html',
  styleUrl: './media-trash-summary.css',
})
export class MediaTrashSummary {
  private readonly i18n = inject(I18nService);

  /** Results of the call, in the order of the request. */
  readonly results = input.required<readonly MediaTrashResult[]>();
  /** Names of the images by id. */
  readonly names = input<ReadonlyMap<string, string>>(new Map());
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);

  protected readonly trashed = computed(
    () => this.results().filter((result) => result.outcome === 'trashed').length,
  );
  protected readonly skipped = computed(() => this.results().length - this.trashed());
  protected readonly groups = computed<IssueGroup[]>(() =>
    MEDIA_TRASH_ISSUES.flatMap((issue) => {
      const names = this.results()
        .filter((result) => result.outcome === 'skipped' && (result.issue ?? 'notFound') === issue)
        .map((result) => this.names().get(result.id) ?? result.id);
      return names.length === 0
        ? []
        : [{ issue, reason: this.i18n.t(`MEDIA.TRASH_ISSUE.${ISSUE_KEYS[issue]}`), names }];
    }),
  );
}
