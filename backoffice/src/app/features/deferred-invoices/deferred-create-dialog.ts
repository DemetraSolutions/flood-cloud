import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api/api-error';
import { formatDate } from '../../core/i18n/format';
import { DEFAULT_LANGUAGE } from '../../core/i18n/language';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { failureMessage } from '../../shared/forms/form-errors';
import { Button } from '../../shared/ui/button/button';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { TextField } from '../../shared/ui/text-field/text-field';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { DASH, formatAmount } from '../documents/documents-format';
import { DocumentKind, documentsRoute, kindOfType } from '../documents/documents.types';
import { DeferredInvoicesApi } from './deferred-invoices-api';
import { batchBody, editorQuery, failureText, needsPlace } from './deferred-invoices-support';
import { BatchResult, CandidateGroup, DeferredSource, GroupOutcome, groupKey, InvoiceOutcome } from './deferred-invoices.types';

/** A group of the result as the dialog shows it: what was asked and what happened. */
interface OutcomeRow {
  readonly outcome: GroupOutcome;
  readonly group: CandidateGroup;
  readonly text: string | null;
  readonly invoiceLink: string[] | null;
  readonly editorLink: string[] | null;
  readonly editorQuery: Record<string, string>;
}

/**
 * The creation of the deferred invoices of the groups selected. First a confirmation that says what
 * will be made (one `TD24` for each group, with the payments of the customer), with the optional
 * day and sectional and the point of sale of the groups that have several; then, after the
 * request, the outcome of each group (created with the link to the invoice, already there, or
 * failed with the reason and, for a refusal of the data, the link to make the one invoice in the
 * editor). The `Idempotency-Key` stays the same on a retry of the same body, so a retry after an
 * uncertain answer never invoices twice. The page reads the candidates again on `finished`.
 */
@Component({
  selector: 'fc-deferred-create-dialog',
  imports: [Button, Dialog, FormError, RouterLink, Select, StatusBadge, TextField, TPipe],
  templateUrl: './deferred-create-dialog.html',
  styleUrl: './deferred-create-dialog.css',
})
export class DeferredCreateDialog {
  private readonly api = inject(DeferredInvoicesApi);
  private readonly i18n = inject(I18nService);
  private readonly key = new IdempotencyKey();

  readonly groupId = input.required<string>();
  readonly source = input.required<DeferredSource>();
  /** The groups selected, as the page read them. */
  readonly groups = input.required<readonly CandidateGroup[]>();
  /** The names of the points of sale. */
  readonly placeNames = input.required<Readonly<Record<string, string>>>();
  readonly currency = input.required<string>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The request was answered: the page reads the candidates again. */
  readonly finished = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly date = signal('');
  protected readonly prefixSuffix = signal('');
  protected readonly places = signal<Readonly<Record<string, string>>>({});
  /** The groups of the request that was answered (the page may select others meanwhile). */
  private readonly sent = signal<readonly CandidateGroup[]>([]);
  protected readonly result = signal<BatchResult | null>(null);

  protected readonly singleCompany = computed(() => new Set(this.groups().map((group) => group.company.id)).size === 1);
  protected readonly blocked = computed(() => needsPlace(this.groups(), this.places()));
  protected readonly rows = computed(() =>
    this.groups().map((group) => ({
      group,
      key: groupKey(group),
      name: this.groupName(group),
      total: formatAmount(this.i18n, group.total, this.currency()),
      several: group.placeIds.length > 1,
      placeOptions: group.placeIds.map((id): SelectOption => ({ value: id, label: this.placeNames()[id] ?? id })),
    })),
  );
  protected readonly outcomes = computed<OutcomeRow[]>(() => {
    const result = this.result();
    const invoices = kindOfType('invoice') as DocumentKind;
    return (result?.results ?? []).map((outcome) => {
      const group = this.sent()[outcome.index];
      return {
        outcome,
        group,
        text: outcome.error === null ? null : this.failureMessage(outcome),
        invoiceLink: outcome.invoice === null ? null : documentsRoute(this.groupId(), invoices, outcome.invoice.id),
        editorLink: outcome.error?.status === 422 ? [...documentsRoute(this.groupId(), invoices), 'new'] : null,
        editorQuery: editorQuery(this.source(), group.ids),
      };
    });
  });

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => this.begin());
      }
    });
  }

  protected setPlace(group: string, place: string): void {
    this.places.update((places) => ({ ...places, [group]: place }));
  }

  /** The type and the date of a created invoice, after its number. */
  protected invoiceLine(invoice: InvoiceOutcome): string {
    const date = invoice.date === null ? DASH : formatDate(invoice.date, this.i18n.language() ?? DEFAULT_LANGUAGE, { dateStyle: 'medium' });
    return `· ${invoice.documentType ?? 'TD24'} · ${date}`;
  }

  protected outcomeName(row: OutcomeRow): string {
    return this.groupName(row.group);
  }

  private groupName(group: CandidateGroup): string {
    return `${group.company.name ?? DASH} · ${group.customer.name ?? this.i18n.t('DEFERRED_INVOICES.NO_NAME')}`;
  }

  protected invoiceNumber(outcome: GroupOutcome): string {
    return outcome.invoice?.displayNumber ?? outcome.invoice?.number?.toString() ?? this.i18n.t('DOCUMENTS.NO_NUMBER');
  }

  protected async confirm(): Promise<void> {
    if (this.busy() || this.blocked() || this.result() !== null) {
      return;
    }
    this.busy.set(true);
    this.failure.set(null);
    const groups = this.groups();
    const body = batchBody(this.source(), groups, { date: this.date(), prefixSuffix: this.singleCompany() ? this.prefixSuffix() : '', places: this.places() });
    try {
      const result = await this.api.create(this.groupId(), body, this.key.forBody(body));
      this.key.reset();
      this.sent.set(groups);
      this.result.set(result);
      this.finished.emit();
    } catch (error) {
      this.failure.set(this.requestFailure(error));
    } finally {
      this.busy.set(false);
    }
  }

  /** The text of a request that was refused as a whole, or whose answer was not received. */
  private requestFailure(error: unknown): string {
    if (error instanceof ApiError) {
      if (error.status === 0 || error.status >= 500) {
        return this.i18n.t('DEFERRED_INVOICES.DIALOG.UNCERTAIN');
      }
    }
    return failureMessage(this.i18n, error);
  }

  private failureMessage(outcome: GroupOutcome): string {
    const text = failureText(outcome.error as NonNullable<GroupOutcome['error']>);
    return this.i18n.t(text.key, text.params);
  }

  private begin(): void {
    this.busy.set(false);
    this.failure.set(null);
    this.result.set(null);
    this.sent.set([]);
    this.date.set('');
    this.prefixSuffix.set('');
    this.places.set({});
  }
}
