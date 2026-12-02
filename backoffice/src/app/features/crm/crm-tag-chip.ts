import { Component, computed, input } from '@angular/core';
import { TPipe } from '../../core/i18n/t-pipe';
import { TAG_COLORS, TagColor } from './crm-definitions.types';
import { CrmTagOrigin } from './crm.types';

/**
 * The chip of a tag: its name (as text, never as markup) on the color of its palette key, which
 * the style sheet maps to a design token (a color code never reaches the page). A key the
 * palette does not know is drawn gray. With an `origin` the chip says where the tag of a
 * customer comes from ("dinamico" or "conquistato"; a manual one needs no word).
 *
 * @example
 * <fc-crm-tag-chip name="Abituale" color="blue" origin="dynamic" />
 */
@Component({
  selector: 'fc-crm-tag-chip',
  imports: [TPipe],
  template: `{{ name() }}@if (marked(); as origin) {
      <span class="origin">({{ 'CRM.TAGS.ORIGIN.' + origin | t }})</span>
    }`,
  styleUrl: './crm-tag-chip.css',
  host: { '[attr.data-color]': 'key()' },
})
export class CrmTagChip {
  /** Name of the tag. */
  readonly name = input.required<string>();
  /** Palette key of the tag. */
  readonly color = input.required<string>();
  /** Where the tag of a customer comes from. */
  readonly origin = input<CrmTagOrigin | null>(null);

  protected readonly key = computed<TagColor>(
    () => TAG_COLORS.find((color) => color === this.color()) ?? 'gray',
  );
  protected readonly marked = computed(() => {
    const origin = this.origin();
    return origin === 'manual' ? null : origin;
  });
}
