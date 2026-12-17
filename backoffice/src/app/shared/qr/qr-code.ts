import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { MAX_QR_BYTES } from './qr-encoder';
import { qrDrawing } from './qr-svg';

/**
 * A QR Code drawn as SVG by the in-project encoder (byte mode, error correction level M, versions
 * 1 to 10). The modules become one single path (`d` attribute) through Angular bindings: no HTML is
 * built from the value, nothing is bypassed, no inline script or style is needed, so it works under
 * a strict Content Security Policy. Black on white with a quiet zone of four modules, because
 * scanners need the contrast. A value that does not fit shows a message, never a partial code.
 *
 * ```html
 * <fc-qr-code value="https://pay.example/t/abc" label="QR code of table 4" [size]="160" />
 * ```
 */
@Component({
  selector: 'fc-qr-code',
  templateUrl: './qr-code.html',
  styleUrl: './qr-code.css',
})
export class QrCode {
  private readonly i18n = inject(I18nService);

  /** The text to encode (UTF-8). */
  readonly value = input.required<string>();
  /** Accessible name of the image (already translated). */
  readonly label = input.required<string>();
  /** Side of the drawing in CSS pixels, quiet zone included. */
  readonly size = input(192);

  /** What to show: the path and the viewBox side, or the message that says why there is no code. */
  protected readonly drawing = computed(() => {
    const drawing = qrDrawing(this.value());
    if (drawing === null) {
      return {
        ok: false as const,
        message: this.i18n.t('QR.ERROR.TOO_LONG', { max: MAX_QR_BYTES }),
      };
    }
    return { ok: true as const, ...drawing };
  });
}

