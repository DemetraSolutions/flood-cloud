import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { documentsRoute, kindOfType } from '../documents/documents.types';
import { passiveFailure } from '../documents/passive-errors';
import { fileProblemKey } from '../documents/passive.types';
import { LoadPreview, LoadPreviewLine } from './load-preview';
import { WarehouseApi } from './warehouse-api';

/** The kind of document a duplicate of the invoice is. */
const PASSIVE_KIND = kindOfType('passive-invoice')!;

/**
 * "Import from an electronic invoice" of the load form: the user picks the XML file of a supplier invoice (or the signed
 * `.xml.p7m`), the server reads it and proposes the load (supplier, document, lines matched to products), and the form
 * is filled with it. Nothing is written by the preview: the load is registered with the form, after the user checked it.
 * The page lists what needs a look (a supplier that is not among the contacts, an invoice already registered, the
 * anomalies of the file, the lines to match by hand). A credit note of the supplier is an unload: it is not applied here
 * and the user is sent to the unload tab.
 */
@Component({
  selector: 'fc-load-import',
  imports: [RouterLink, StatusBadge, TPipe],
  templateUrl: './load-import.html',
  styleUrl: './load-import.css',
})
export class LoadImport {
  private readonly api = inject(WarehouseApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** The preview was read and fits this form: the form fills itself with it. */
  readonly imported = output<LoadPreview>();

  protected readonly reading = signal(false);
  protected readonly fileProblem = signal<string | null>(null);
  protected readonly failure = signal<string | null>(null);
  /** The last preview read (the notes are about it). */
  protected readonly preview = signal<LoadPreview | null>(null);
  protected readonly fileName = signal('');

  /** The credit note of a supplier takes goods out: it belongs to the unload tab. */
  protected readonly wrongKind = computed(() => this.preview()?.type === 'D');
  /** Where the invoice already registered is. */
  protected duplicateRoute(id: string): string[] {
    return documentsRoute(this.groupId(), PASSIVE_KIND, id);
  }

  /** The lines of the preview that have no product. */
  protected unmatchedOf(read: LoadPreview): LoadPreviewLine[] {
    return read.lines.filter((line) => line.productId === null);
  }

  /** The user picked a file: it is checked here and read by the server. */
  protected async onFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const picked = input.files?.item(0) ?? null;
    input.value = '';
    if (picked === null) {
      return;
    }
    this.failure.set(null);
    this.preview.set(null);
    const problem = fileProblemKey(picked);
    this.fileProblem.set(problem);
    if (problem !== null) {
      return;
    }
    this.fileName.set(picked.name);
    this.reading.set(true);
    try {
      const preview = await this.api.previewLoad(this.groupId(), picked);
      this.preview.set(preview);
      if (preview.type === 'L') {
        this.imported.emit(preview);
      }
    } catch (error) {
      // A refusal of the permission is not "the file is not an invoice": the central message tells it.
      this.failure.set(error instanceof ApiError && error.status === 403 ? failureMessage(this.i18n, error) : passiveFailure(this.i18n, error).message);
    } finally {
      this.reading.set(false);
    }
  }
}
