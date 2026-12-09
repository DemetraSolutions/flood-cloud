import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { DocumentsApi } from './documents-api';
import { actionFailure } from './documents-labels';
import { DocumentAction, DocumentDetail } from './documents.types';

/**
 * The confirmation of a write on one document: send the invoice again, mark it as handled by
 * hand, take away the "invoiced" mark, delete the document. It says what happens, sends the request
 * with the version of the document in `If-Match` and tells the page when it is done. It is an
 * alert dialog (the focus starts on "Torna indietro", the safe answer), locked while the request
 * runs. After a `412`, a `409` or an uncertain outcome the page reads the document again and the
 * dialog cannot confirm until that read ends, so a retry never carries an old version.
 */
@Component({
  selector: 'fc-document-action-dialog',
  imports: [Button, Dialog, FormError, TPipe],
  templateUrl: './document-action-dialog.html',
  styleUrl: './document-action-dialog.css',
})
export class DocumentActionDialog {
  private readonly api = inject(DocumentsApi);
  private readonly i18n = inject(I18nService);

  readonly action = input.required<DocumentAction>();
  readonly groupId = input.required<string>();
  readonly document = input.required<DocumentDetail>();
  /** The version of the document read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** The page is reading the document. */
  readonly refreshing = input.required<boolean>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The write was done. */
  readonly done = output<DocumentAction>();
  /** The document has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  /** After a failure the dialog waits for the page to read the document again. */
  protected readonly waiting = signal(false);
  private sawRefresh = false;
  protected readonly blocked = computed(() => this.busy() || this.waiting());

  protected readonly key = computed(() => this.action().toUpperCase());
  protected readonly messageKey = computed(() =>
    this.action() === 'delete' && this.document().type === 'passive-invoice' ? 'DOCUMENTS.ACTION.DELETE_PASSIVE_MESSAGE' : `DOCUMENTS.ACTION.${this.key()}_MESSAGE`,
  );
  protected readonly reference = computed(() => {
    const detail = this.document();
    return detail.displayNumber ?? detail.number?.toString() ?? this.i18n.t('DOCUMENTS.NO_NUMBER');
  });
  protected readonly danger = computed(() => this.action() === 'delete');

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => this.begin());
      }
    });
    effect(() => {
      const refreshing = this.refreshing();
      untracked(() => {
        if (!this.waiting()) {
          return;
        }
        if (refreshing) {
          this.sawRefresh = true;
        } else if (this.sawRefresh) {
          this.sawRefresh = false;
          this.waiting.set(false);
        }
      });
    });
  }

  protected async confirm(): Promise<void> {
    if (this.blocked()) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.write();
      this.open.set(false);
      this.done.emit(this.action());
    } catch (error) {
      const failure = actionFailure(this.i18n, error);
      this.failure.set(failure.message);
      if (failure.reread) {
        this.sawRefresh = this.refreshing();
        this.waiting.set(true);
        this.reread.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }

  private begin(): void {
    this.busy.set(false);
    this.failure.set(null);
    this.waiting.set(false);
    this.sawRefresh = false;
  }

  private write(): Promise<void> {
    const group = this.groupId();
    const id = this.document().id;
    const etag = this.etag();
    switch (this.action()) {
      case 'resend':
        return this.api.resend(group, id, etag);
      case 'manual':
        return this.api.manual(group, id, etag);
      case 'reset':
        return this.api.reset(group, id, etag);
      case 'delete':
        return this.api.remove(group, id, etag, this.document().type === 'passive-invoice');
    }
  }
}
