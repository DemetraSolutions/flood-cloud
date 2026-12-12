import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { encodeBarcode, MAX_BARCODE_LENGTH } from './barcode-encoder';

/**
 * A barcode drawn as SVG from the bars `encodeBarcode` computes: EAN-13 or EAN-8 for a valid
 * code of 13 or 8 digits, Code 128 for any other ASCII text. The value only goes through Angular
 * bindings (no HTML is built from it). A value that cannot be drawn shows a message, never an
 * empty code. The figure has the value as its accessible name, so the barcode has a text
 * alternative whether or not the readable text is shown.
 *
 * ```html
 * <fc-barcode value="4006381333931" [height]="12" [moduleWidth]="0.33" />
 * ```
 */
@Component({
  selector: 'fc-barcode',
  imports: [TPipe],
  templateUrl: './barcode.html',
  styleUrl: './barcode.css',
})
export class Barcode {
  private readonly i18n = inject(I18nService);

  /** The text to encode. */
  readonly value = input.required<string>();
  /** Height of the bars in millimetres. */
  readonly height = input(12);
  /** Width of the narrowest bar in millimetres. */
  readonly moduleWidth = input(0.33);
  /** Whether the readable text is shown under the bars. */
  readonly showText = input(true);

  private readonly result = computed(() => encodeBarcode(this.value()));
  /** What to show: the symbol with its SVG path (one rectangle for each bar, in modules), or the message that says why there is none. */
  protected readonly drawing = computed(() => {
    const result = this.result();
    if (result.ok) {
      const path = result.symbol.bars
        .map((bar) => `M${bar.x} 0h${bar.width}v1h${-bar.width}z`)
        .join('');
      return { ok: true as const, symbol: result.symbol, path };
    }
    const message =
      result.issue === 'empty'
        ? this.i18n.t('BARCODE.ERROR.EMPTY')
        : result.issue === 'tooLong'
          ? this.i18n.t('BARCODE.ERROR.TOO_LONG', { max: MAX_BARCODE_LENGTH })
          : this.i18n.t('BARCODE.ERROR.UNSUPPORTED', { character: result.character as string });
    return { ok: false as const, message };
  });
}
