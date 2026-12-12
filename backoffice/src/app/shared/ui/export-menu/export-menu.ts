import { Component, computed, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { ApiError } from '../../../core/api/api-error';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { saveFile } from '../../../features/diagnostics/diagnostics-api';
import { failureMessage } from '../../forms/form-errors';
import { Button } from '../button/button';
import { ToastService } from '../toast/toast.service';
import { uniqueId } from '../unique-id';
import { ExportChoice } from './export-file';

/**
 * Message key of a failed export, by HTTP status: `413` and `409` (too many rows), `429` (an
 * export already running or the limit reached), `422` (filters the server cannot export).
 *
 * @param error The caught error.
 * @returns The dictionary key, `null` when the status has no text of its own.
 */
export function exportFailureKey(error: unknown): string | null {
  const status = error instanceof ApiError ? error.status : 0;
  if (status === 413 || status === 409) {
    return 'SHARED.EXPORT.TOO_MANY_ROWS';
  }
  if (status === 429) {
    return 'SHARED.EXPORT.IN_PROGRESS';
  }
  return status === 422 ? 'SHARED.EXPORT.NOT_VALID' : null;
}

/**
 * The "Esporta" button of a page with a file to download: a menu of the formats on offer (CSV
 * and Excel, or the files a page names), one export at a time. While the server works the button
 * is busy and a status line says so; the file is saved with the name the server proposes
 * (`Content-Disposition`) or the fallback of the choice. A failure is shown as a toast: too many
 * rows (`413`, `409`) asks to narrow the filters, `429` says an export is already running, `422`
 * that the filters are not valid, the rest in the central words (or in the words of `failureText`, when the page has its own). It is a disclosure menu: Esc
 * closes it and gives the focus back to the button, so does leaving it. It is hidden on paper.
 *
 * @example
 * <fc-export-menu [choices]="choices()" [disabled]="request() === null" />
 */
@Component({
  selector: 'fc-export-menu',
  imports: [Button, TPipe],
  templateUrl: './export-menu.html',
  styleUrl: './export-menu.css',
  host: {
    '(focusout)': 'onFocusOut($event)',
    '(keydown.escape)': 'onEscape($event)',
  },
})
export class ExportMenu {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly trigger = viewChild.required('trigger', { read: ElementRef });
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);

  /** The files on offer, in order (see `formatChoices`). */
  readonly choices = input.required<readonly ExportChoice[]>();
  /** Nothing to export yet (the request of the page is not ready). */
  readonly disabled = input(false);
  /** The words of a failure when the page has its own (already translated); `null` uses the common ones. */
  readonly failureText = input<((error: unknown) => string) | null>(null);

  protected readonly panelId = uniqueId('fc-export-menu');
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly status = computed(() => (this.busy() ? this.i18n.t('SHARED.EXPORT.WORKING') : ''));

  protected toggle(): void {
    this.open.update((value) => !value);
  }

  /**
   * Downloads the file of a choice and saves it; ignored while another export runs. A failure is
   * announced as a toast.
   *
   * @param choice The choice made.
   */
  protected async run(choice: ExportChoice): Promise<void> {
    this.closeAndFocus();
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      const file = await choice.request();
      saveFile(file.blob, file.fileName ?? choice.fallbackName);
    } catch (error) {
      this.toast.error(this.failureOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  private failureOf(error: unknown): string {
    const own = this.failureText();
    if (own !== null) {
      return own(error);
    }
    const key = exportFailureKey(error);
    return key === null ? failureMessage(this.i18n, error) : this.i18n.t(key);
  }

  protected onEscape(event: Event): void {
    if (this.open()) {
      event.stopPropagation();
      this.closeAndFocus();
    }
  }

  protected onFocusOut(event: FocusEvent): void {
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) {
      this.open.set(false);
    }
  }

  private closeAndFocus(): void {
    this.open.set(false);
    (this.trigger().nativeElement as HTMLElement).focus();
  }
}
