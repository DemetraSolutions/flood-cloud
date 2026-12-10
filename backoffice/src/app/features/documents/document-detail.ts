import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, resource, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { apiErrorMessageKey } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { ErrorState } from '../../shared/ui/error-state/error-state';
import { PageHeader } from '../../shared/ui/page-header/page-header';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { apiErrorOf } from '../profile/sessions';
import { DocumentActionDialog } from './document-action-dialog';
import { DocumentBody } from './document-body';
import { DocumentsApi } from './documents-api';
import { DownloadRun } from './documents-download';
import { indicatorsOf, kindTitleKey } from './documents-labels';
import { availableActions, DocumentAction, DocumentDetail, documentsRoute, kindOfSlug, kindOfType, sendStatusKey, sendStatusTone } from './documents.types';
import { Conversion, conversionsOf, editRoute } from './editor/editor-links';
import { PassiveEditDialog } from './passive-edit-dialog';
import { SupplierOrderActions } from './supplier-order-actions';
import { groupLookup } from '../../core/reference/group-lookup';

/**
 * The page of one document (`/groups/:groupId/documents/<type>/:documentId`): the read-only
 * body with, for who may write, the actions the document allows now (send again, mark as handled
 * by hand, take away the "invoiced" mark, delete, change the matches of a passive invoice), each
 * with its own confirmation and the version of the document in `If-Match`. The XML of a fiscal
 * document and the original file of a passive invoice can be downloaded. A document opened
 * under the wrong type is redirected to its own.
 */
@Component({
  selector: 'fc-document-detail',
  imports: [Button, DocumentActionDialog, DocumentBody, ErrorState, PageHeader, PassiveEditDialog, RouterLink, StatusBadge, SupplierOrderActions, TPipe],
  templateUrl: './document-detail.html',
  styleUrl: './document-detail.css',
})
export class DocumentDetailPage {
  private readonly router = inject(Router);
  private readonly api = inject(DocumentsApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  protected readonly i18n = inject(I18nService);
  protected readonly downloads = new DownloadRun();

  /** Route parameters and data (bound by the router). */
  readonly groupId = input.required<string>();
  readonly kind = input.required<string>();
  readonly documentId = input.required<string>();

  protected readonly rules = computed(() => kindOfSlug(this.kind()));
  protected readonly listRoute = computed(() => documentsRoute(this.groupId(), this.rules() as NonNullable<ReturnType<typeof kindOfSlug>>));
  protected readonly titleKey = computed(() => kindTitleKey(this.rules() as NonNullable<ReturnType<typeof kindOfSlug>>));

  protected readonly read = httpResource<ApiData<DocumentDetail>>(() => `${this.api.baseUrl(this.groupId())}/${encodeURIComponent(this.documentId())}`);
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());

  protected readonly detail = computed(() => (this.read.hasValue() ? this.read.value().data : null));
  protected readonly etag = computed(() => (this.read.hasValue() ? (this.read.headers()?.get('ETag') ?? null) : null));
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  protected readonly loadError = computed(() => apiErrorOf(this.read.error()));
  protected readonly notFound = computed(() => this.loadError()?.status === 404);
  protected readonly errorMessage = computed(() => {
    const error = this.loadError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  protected readonly canWrite = computed(() => this.session.can('documents:write'));
  protected readonly actions = computed(() => {
    const detail = this.detail();
    return detail === null ? [] : availableActions(detail, this.canWrite());
  });
  /** Where the editor changes this document, `null` when it cannot be changed now. */
  protected readonly editLink = computed(() => {
    const detail = this.detail();
    return detail === null ? null : editRoute(this.groupId(), detail, this.canWrite());
  });
  /** The documents that can be made from this one (an invoice, a deferred invoice, a credit note). */
  protected readonly conversions = computed<Conversion[]>(() => {
    const detail = this.detail();
    return detail === null ? [] : conversionsOf(this.groupId(), detail, this.canWrite());
  });
  protected readonly canEditMatches = computed(() => this.canWrite() && this.detail()?.passive != null);
  protected readonly canDownloadXml = computed(() => this.detail()?.send != null);
  protected readonly canDownloadFile = computed(() => this.detail()?.passive?.hasFile === true);

  private readonly productIds = computed(() => [...new Set((this.detail()?.passive?.matches ?? []).flatMap((match) => (match.productId === null ? [] : [match.productId])))]);
  private readonly names = resource({
    params: () => (this.session.can('products:read') && this.productIds().length > 0 ? { group: this.groupId(), ids: this.productIds() } : undefined),
    loader: ({ params }) => this.reference.lookupNames(params.group, 'products', params.ids),
  });
  protected readonly productNames = computed<Readonly<Record<string, string>>>(() => (this.names.hasValue() ? this.names.value() : {}));
  protected readonly canOpenSale = computed(() => this.session.can('sales:read'));

  protected readonly sendBadge = computed(() => {
    const send = this.detail()?.send;
    return send == null ? null : { text: this.i18n.t(sendStatusKey(send.status)), tone: sendStatusTone(send.status) };
  });
  protected readonly indicators = computed(() => {
    const detail = this.detail();
    return detail === null ? [] : indicatorsOf(detail.flags).map((item) => ({ text: this.i18n.t(item.key, item.params), tone: item.tone }));
  });
  protected readonly heading = computed(() => {
    const detail = this.detail();
    const number = detail?.displayNumber ?? detail?.number?.toString();
    return number === undefined ? this.i18n.t(this.titleKey()) : this.i18n.t('DOCUMENTS.DETAIL_TITLE', { number });
  });

  protected readonly pending = signal<DocumentAction | null>(null);
  protected readonly actionOpen = signal(false);
  protected readonly editOpen = signal(false);
  protected readonly notice = signal<string | null>(null);
  /** The failure of an action of a supplier order. */
  protected readonly orderFailure = signal<string | null>(null);

  constructor() {
    // A document opened under the wrong type goes to the right one.
    effect(() => {
      const detail = this.detail();
      const own = detail === null ? null : kindOfType(detail.type);
      if (detail !== null && own !== null && own.slug !== this.kind()) {
        untracked(() => void this.router.navigate(documentsRoute(this.groupId(), own, detail.id), { replaceUrl: true }));
      }
    });
  }

  protected ask(action: DocumentAction): void {
    this.pending.set(action);
    this.actionOpen.set(true);
  }

  protected reload(): void {
    this.read.reload();
  }

  protected onDone(action: DocumentAction): void {
    if (action === 'delete') {
      void this.router.navigate(this.listRoute());
      return;
    }
    this.notice.set(this.i18n.t(`DOCUMENTS.ACTION.${action.toUpperCase()}_DONE`));
    this.reload();
  }

  protected onEdited(): void {
    this.notice.set(this.i18n.t('DOCUMENTS.PASSIVE.EDIT_DONE'));
    this.reload();
  }

  /** Prints the document with the print of the browser (the shell and the actions stay out of the page). */
  protected print(): void {
    window.print();
  }

  protected async downloadXml(): Promise<void> {
    await this.downloads.run(() => this.api.xml(this.groupId(), this.documentId()), `${this.heading()}.xml`);
  }

  protected async downloadFile(): Promise<void> {
    await this.downloads.run(() => this.api.file(this.groupId(), this.documentId()), `${this.heading()}.xml`);
  }
}
