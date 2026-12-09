import { inject, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { saveFile } from '../diagnostics/diagnostics-api';
import { Download } from './documents-api';
import { downloadFailure } from './documents-labels';

/**
 * The downloads of a page: one at a time, with the outcome the page announces. Create it in a
 * field initializer (it injects the translation service).
 */
export class DownloadRun {
  private readonly i18n = inject(I18nService);

  /** A download is in progress. */
  readonly busy = signal(false);
  /** The message of the last failure, `null` when there is none. */
  readonly failure = signal<string | null>(null);

  /**
   * Runs a download and saves the file.
   *
   * @param request The request.
   * @param fallbackName The name of the file when the server proposes none.
   * @returns `true` when the file was saved.
   */
  async run(request: () => Promise<Download>, fallbackName: string): Promise<boolean> {
    if (this.busy()) {
      return false;
    }
    this.busy.set(true);
    this.failure.set(null);
    try {
      const file = await request();
      saveFile(file.blob, file.fileName ?? fallbackName);
      return true;
    } catch (error) {
      this.failure.set(downloadFailure(this.i18n, error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
