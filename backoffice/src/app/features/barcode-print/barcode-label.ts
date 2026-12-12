import { Component, computed, input } from '@angular/core';
import { Barcode } from '../../shared/barcode/barcode';
import { LABEL_FORMATS, PrintKind } from './barcode-print.model';

/**
 * One label as it comes out of the printer: the barcode with its text and, for the price tag,
 * the name of the product and its price on the right. The paper is as big as the label (the
 * named page of its kind), so each copy is one page. Everything is drawn through Angular
 * bindings: a name with markup is shown as text.
 */
@Component({
  selector: 'fc-barcode-label',
  imports: [Barcode],
  templateUrl: './barcode-label.html',
  styleUrl: './barcode-label.css',
  host: {
    '[class]': 'kind()',
    '[style.width.mm]': 'format().width',
    '[style.height.mm]': 'format().height',
  },
})
export class BarcodeLabel {
  /** Which print the label belongs to (it decides the size and the layout). */
  readonly kind = input.required<PrintKind>();
  /** The text of the barcode. */
  readonly code = input.required<string>();
  /** The name of the product (price tag only). */
  readonly name = input<string | null>(null);
  /** The price, already formatted (price tag only). */
  readonly price = input<string | null>(null);

  protected readonly format = computed(() => LABEL_FORMATS[this.kind()]);
}
