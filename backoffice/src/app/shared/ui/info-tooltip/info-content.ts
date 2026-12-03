import { Component, computed, input } from '@angular/core';
import { parseInfoText } from './info-text';

/**
 * Presentational view of an informative text written in the line markup of {@link parseInfoText}:
 * headings, paragraphs, bulleted lists and bold spans, drawn as real elements (never parsed as HTML,
 * so the text can never inject markup).
 */
@Component({
  selector: 'fc-info-content',
  templateUrl: './info-content.html',
  styleUrl: './info-content.css',
})
export class InfoContent {
  /** The text, already in the language of the user. */
  readonly text = input.required<string>();

  protected readonly blocks = computed(() => parseInfoText(this.text()));
}
