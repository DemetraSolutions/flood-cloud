import { Component, computed, inject, input, model, signal, viewChild } from '@angular/core';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { addSerials, MAX_SERIALS, splitSerials } from '../../util/serials';
import { Button } from '../button/button';
import { TextField } from '../text-field/text-field';

/**
 * The entry of a list of serial numbers, made for a barcode scanner: one number is typed (or scanned) in the field and
 * Enter adds it to the list, which stays below, one number per row with its own remove button. A block pasted with several
 * lines adds every line. Numbers are normalized (NFC, no spaces at the ends); an empty, too long, repeated or surplus number
 * is left out and the reason is said in a message the screen readers announce. A number is also added when the field loses
 * focus with text in it (scanners that end with Tab), and after every addition the focus goes back to the field. The live
 * region announces only the count; the longer message is said when several numbers are added or some are left out. The list
 * is two-way (`serials`).
 *
 * @example
 * <fc-serial-list [label]="'Matricole'" [(serials)]="serials" />
 */
@Component({
  selector: 'fc-serial-list',
  imports: [Button, TextField, TPipe],
  templateUrl: './serial-list.html',
  styleUrl: './serial-list.css',
})
export class SerialList {
  private readonly i18n = inject(I18nService);

  /** Text of the field (already translated). */
  readonly label = input.required<string>();
  /** Help under the field. */
  readonly hint = input<string | null>(null);
  /** The message of a problem with the whole list. */
  readonly error = input<string | null>(null);
  /** The most numbers the list takes. */
  readonly max = input(MAX_SERIALS);
  /** The serial numbers (two-way). */
  readonly serials = model<readonly string[]>([]);

  protected readonly draft = signal('');
  /** What the last addition did, in words. */
  protected readonly note = signal<string | null>(null);
  protected readonly count = computed(() => this.i18n.t('SHARED.SERIALS.COUNT', { count: this.serials().length, max: this.max() }));

  private readonly field = viewChild.required<TextField>('field');

  protected onEnter(event: Event): void {
    event.preventDefault();
    this.commit(true);
  }

  protected onAddClick(): void {
    this.commit(true);
  }

  protected onBlur(): void {
    this.commit(false);
  }

  /** A pasted block with several lines adds them all; a single line is left to the field. */
  protected onPaste(event: ClipboardEvent): void {
    const lines = splitSerials(event.clipboardData?.getData('text') ?? '');
    if (lines.length > 1) {
      event.preventDefault();
      this.add(lines);
      this.field().focus();
    }
  }

  protected remove(index: number): void {
    this.note.set(null);
    this.serials.update((current) => current.filter((_, at) => at !== index));
  }

  /** Adds what is in the field, if anything, and clears it; the focus goes back to the field when asked. */
  private commit(refocus: boolean): void {
    const text = this.draft();
    if (text.trim() !== '') {
      this.add([text]);
    }
    this.draft.set('');
    if (refocus) {
      this.field().focus();
    }
  }

  private add(texts: readonly string[]): void {
    const result = addSerials(this.serials(), texts, this.max());
    if (result.added > 0) {
      this.serials.set(result.serials);
    }
    const parts: string[] = [];
    if (result.added > 1 || (result.added > 0 && result.rejected.length > 0)) {
      parts.push(this.i18n.t(result.added === 1 ? 'SHARED.SERIALS.ADDED_ONE' : 'SHARED.SERIALS.ADDED_OTHER', { count: result.added }));
    }
    for (const reason of result.rejected) {
      parts.push(this.i18n.t(`SHARED.SERIALS.REJECTED_${reason.toUpperCase()}`));
    }
    this.note.set(parts.length === 0 ? null : parts.join(' '));
  }
}
