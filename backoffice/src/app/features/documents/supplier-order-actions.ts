import { Component, computed, inject, input, output, signal } from '@angular/core';
import { ApiError } from '../../core/api/api-error';
import { GroupFeatures } from '../../core/groups/group-features';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { saveFile } from '../diagnostics/diagnostics-api';
import { DocumentsApi } from './documents-api';
import { actionFailure } from './documents-labels';
import { DocumentDetail } from './documents.types';
import { StockLoadDialog } from './stock-load-dialog';

/**
 * The actions of a supplier order in the detail: the export to the Logista file (XLSX, downloaded
 * at once; the lines without a code are named after it) and the load of the goods into the
 * warehouse (with its own confirmation, only when the group uses the warehouse). Each shows only
 * when the detail allows it and the user may write documents. The page is told what to announce
 * (`notice`, `problem`) and when to read the order again (`reread`).
 */
@Component({
  selector: 'fc-supplier-order-actions',
  imports: [Button, StockLoadDialog, TPipe],
  templateUrl: './supplier-order-actions.html',
  host: { class: 'no-print', 'data-slot': 'supplier-order-actions' },
})
export class SupplierOrderActions {
  private readonly api = inject(DocumentsApi);
  private readonly features = inject(GroupFeatures);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly document = input.required<DocumentDetail>();
  /** The version of the document read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** The page is reading the document. */
  readonly refreshing = input.required<boolean>();
  /** The user may write documents. */
  readonly canWrite = input.required<boolean>();
  /** What the page announces after an action. */
  readonly notice = output<string>();
  /** The message of a failure, `null` when a new action starts. */
  readonly problem = output<string | null>();
  /** The order has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly loadOpen = signal(false);
  protected readonly canExport = computed(() => this.canWrite() && this.document().actions?.logistaExport === true);
  protected readonly canLoad = computed(() => this.canWrite() && this.features.enabled('warehouse') && this.document().actions?.stockLoad === true);

  protected async exportFile(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.problem.emit(null);
    try {
      const file = await this.api.logistaExport(this.groupId(), this.document().id);
      saveFile(file.blob, file.fileName ?? 'order.xlsx');
      this.notice.emit(file.skipped.length === 0 ? this.i18n.t('DOCUMENTS.ORDER.EXPORTED') : this.i18n.t('DOCUMENTS.ORDER.EXPORTED_SKIPPED', { lines: file.skipped.join(', ') }));
      this.reread.emit();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        this.problem.emit(this.i18n.t('DOCUMENTS.ORDER.NO_CODES'));
      } else {
        const failure = actionFailure(this.i18n, error);
        this.problem.emit(failure.message);
        if (failure.reread) {
          this.reread.emit();
        }
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected loaded(): void {
    this.notice.emit(this.i18n.t('DOCUMENTS.ORDER.LOAD_DONE'));
    this.reread.emit();
  }
}
