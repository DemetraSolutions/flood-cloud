import { Component, input } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { ManualAnchor } from './manual-anchor';
import { ManualInlines } from './manual-inlines';
import { ManualBlock, ManualCallout } from './manual.types';

/** Base path of the files the manual serves (images live under `images/`). */
const MANUAL_BASE = '/manual/';

/** Dictionary key of the title of each kind of callout (static keys, so a spec can check them). */
export const CALLOUT_KEYS: Readonly<Record<ManualCallout['kind'], string>> = {
  note: 'MANUAL.CALLOUT.NOTE',
  tip: 'MANUAL.CALLOUT.TIP',
  warning: 'MANUAL.CALLOUT.WARNING',
};

/**
 * Draws the blocks of a chapter with templates only, never as HTML: headings (with an `id` for
 * the URL fragment and an anchor), paragraphs, lists, code, tables, callouts and images.
 * Lists and callouts hold blocks, so the component draws itself. Each block type has its own
 * case and the `switch` is closed with `default never`, so a new type fails to compile until
 * it is drawn.
 */
@Component({
  selector: 'fc-manual-blocks',
  imports: [ManualAnchor, ManualInlines, TPipe],
  templateUrl: './manual-blocks.html',
  styleUrl: './manual-blocks.css',
})
export class ManualBlocks {
  /** The blocks to draw. */
  readonly blocks = input.required<readonly ManualBlock[]>();

  /**
   * Dictionary key of the title of a callout.
   *
   * @param kind Kind of the callout.
   */
  protected calloutKey(kind: ManualCallout['kind']): string {
    return CALLOUT_KEYS[kind];
  }

  /**
   * URL of an image of the manual.
   *
   * @param src Path of the image relative to the manual (`images/<file>`).
   */
  protected imageUrl(src: string): string {
    return `${MANUAL_BASE}${src}`;
  }
}
