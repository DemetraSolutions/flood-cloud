import { Component, computed, input } from '@angular/core';
import { Barcode } from '../../shared/barcode/barcode';
import { Gs1Element } from '../../shared/barcode/gs1';
import { labelFormatOf, PrintKind } from './barcode-print.model';

/**
 * One label as it comes out of the printer: the barcode with its text and, for the price tag,
 * the name of the product and its price on the right; the label of a lot has the name of the
 * product above the barcode and the lot and its expiry below it (the GS1-128 one draws the
 * elements instead of a text). The paper is as big as the label (the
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
    '[class.narrow]': 'narrow()',
    '[style.width.mm]': 'format().width',
    '[style.height.mm]': 'format().height',
  },
})
export class BarcodeLabel {
  /** Which print the label belongs to (it decides the size and the layout). */
  readonly kind = input.required<PrintKind>();
  /** The text of the barcode. */
  readonly code = input.required<string>();
  /** The elements of a GS1-128 symbol (the GS1-128 label of a lot only); `code` is its text. */
  readonly elements = input<readonly Gs1Element[] | null>(null);
  /** Width of the paper in millimetres, when it depends on the content (GS1-128 label). */
  readonly width = input<number | null>(null);
  /** The lot and its expiry, already formatted (labels of a lot only). */
  readonly detail = input<string | null>(null);
  /** The name of the product (price tag and labels of a lot). */
  readonly name = input<string | null>(null);
  /** The price, already formatted (price tag only). */
  readonly price = input<string | null>(null);

  protected readonly format = computed(() => labelFormatOf(this.kind(), this.width()));
  /** Whether the label is a lot label (name above the barcode, lot below). */
  protected readonly isLot = computed(() => this.kind() === 'lot-code' || this.kind() === 'lot-gs1');
  /** The GS1-128 label on the 62 mm paper (it has its own page size). */
  protected readonly narrow = computed(() => this.kind() === 'lot-gs1' && this.format().width < 100);
}
