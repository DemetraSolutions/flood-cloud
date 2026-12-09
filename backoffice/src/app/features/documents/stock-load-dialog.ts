import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { ApiError } from '../../core/api/api-error';
import { issueMessageKey } from '../../core/api/field-issues';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { DocumentsApi, StockLoadBody } from './documents-api';
import { actionFailure } from './documents-labels';
import { DocumentDetail } from './documents.types';

/**
 * The load of the goods of a supplier order into the warehouse. The user may choose the storage (of
 * the place of the order) and the load rule; left on "default" the server chooses. It sends the
 * body with the version of the document in `If-Match` and an `Idempotency-Key` that stays the same
 * on a retry of the same body, so a retry never loads twice. After a `412`, a `409` or an uncertain
 * outcome it asks the page to read the document again and waits for it. A user who cannot read the
 * places or the groups does not choose what he cannot list: the server decides.
 */
@Component({
  selector: 'fc-stock-load-dialog',
  imports: [Button, Dialog, FormError, Select, TPipe],
  templateUrl: './stock-load-dialog.html',
  styleUrl: './stock-load-dialog.css',
})
export class StockLoadDialog {
  private readonly api = inject(DocumentsApi);
  private readonly session = inject(SessionService);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly document = input.required<DocumentDetail>();
  /** The version of the document read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** The page is reading the document. */
  readonly refreshing = input.required<boolean>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The goods were loaded. */
  readonly done = output<void>();
  /** The document has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly fields = signal<Readonly<Record<string, string>>>({});
  protected readonly waiting = signal(false);
  protected readonly blocked = computed(() => this.busy() || this.waiting());
  protected readonly storageId = signal('');
  protected readonly ruleId = signal('');

  protected readonly canReadPlaces = computed(() => this.session.can('places:read'));
  private readonly placeRead = httpResource<ApiData<{ storages?: { items?: readonly { id?: unknown; name?: unknown }[] } | null }>>(() => {
    const placeId = this.document().placeId;
    return this.open() && placeId !== null && this.canReadPlaces() ? `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(placeId)}` : undefined;
  });
  private readonly rulesRead = httpResource<{ data: readonly { id: string; name: string; type: string | null; quantity?: string | null }[] }>(() =>
    this.open() && this.session.can('groups:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/warehouse-rules` : undefined,
  );
  protected readonly storageOptions = computed<SelectOption[]>(() =>
    (this.placeRead.hasValue() ? (this.placeRead.value().data.storages?.items ?? []) : []).flatMap((item) => (typeof item.id === 'string' && typeof item.name === 'string' && item.id !== '' ? [{ value: item.id, label: item.name }] : [])),
  );
  /** The rules that load the stock (type load, sign plus). */
  protected readonly ruleOptions = computed<SelectOption[]>(() =>
    (this.rulesRead.hasValue() ? this.rulesRead.value().data : []).filter((rule) => rule.type === 'load' && rule.quantity === '+').map((rule) => ({ value: rule.id, label: rule.name })),
  );
  protected readonly title = computed(() => this.document().displayNumber ?? this.document().number?.toString() ?? this.i18n.t('DOCUMENTS.NO_NUMBER'));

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
        // The reads and the end of a read alternate: the first end of a read after the failure frees the dialog.
        if (!refreshing) {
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
    this.fields.set({});
    const body: StockLoadBody = {
      ...(this.storageId() === '' ? {} : { storageId: this.storageId() }),
      ...(this.ruleId() === '' ? {} : { warehouseRuleId: this.ruleId() }),
    };
    try {
      await this.api.stockLoad(this.groupId(), this.document().id, this.etag(), body, this.key.forBody(body));
      this.key.reset();
      this.open.set(false);
      this.done.emit();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }

  private fail(error: unknown): void {
    if (error instanceof ApiError && error.status === 422) {
      const fields: Record<string, string> = {};
      for (const detail of error.details) {
        if (detail.field === 'storageId' || detail.field === 'warehouseRuleId') {
          fields[detail.field] ??= this.i18n.t(issueMessageKey(detail.issue));
        }
      }
      this.fields.set(fields);
      if (Object.keys(fields).length === 0) {
        this.failure.set(error.details.some((detail) => detail.field === 'lines') ? this.i18n.t('DOCUMENTS.ORDER.NO_LINES') : actionFailure(this.i18n, error).message);
      }
      return;
    }
    const failure = actionFailure(this.i18n, error);
    this.failure.set(failure.message);
    if (failure.reread) {
      this.waiting.set(true);
      this.reread.emit();
    }
  }

  private begin(): void {
    this.busy.set(false);
    this.failure.set(null);
    this.fields.set({});
    this.waiting.set(false);
    this.storageId.set('');
    this.ruleId.set('');
  }
}
