import { httpResource } from '@angular/common/http';
import { afterNextRender, Component, computed, effect, inject, Injector, input, linkedSignal, resource, signal, untracked } from '@angular/core';
import { applyEach, FieldTree, form, FormField, ReadonlyFieldTree, submit, TreeValidationResult, validate, ValidationError } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiData } from '../../../core/api/api.types';
import { ApiError, apiErrorMessageKey } from '../../../core/api/api-error';
import { GroupFeatures } from '../../../core/groups/group-features';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TPipe } from '../../../core/i18n/t-pipe';
import { ReferenceApi, ReferenceItem } from '../../../core/reference/reference-api';
import { ReferenceStore } from '../../../core/reference/reference-store';
import { ServerClock } from '../../../core/session/server-clock';
import { SessionService } from '../../../core/session/session.service';
import { fieldErrorMessage, focusFirstError, SERVER_ERROR_KIND } from '../../../shared/forms/form-errors';
import { ActionBar } from '../../../shared/ui/action-bar/action-bar';
import { ActionOutcome } from '../../../shared/ui/action-bar/action-outcome';
import { Button } from '../../../shared/ui/button/button';
import { LinkButton } from '../../../shared/ui/button/link-button';
import { Checkbox } from '../../../shared/ui/checkbox/checkbox';
import { ConfirmDialog } from '../../../shared/ui/confirm-dialog/confirm-dialog';
import { ErrorState } from '../../../shared/ui/error-state/error-state';
import { FormError } from '../../../shared/ui/form-error/form-error';
import { PageHeader } from '../../../shared/ui/page-header/page-header';
import { SearchCombobox, SearchOption } from '../../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../../shared/ui/select/select';
import { TextField } from '../../../shared/ui/text-field/text-field';
import { Textarea } from '../../../shared/ui/textarea/textarea';
import { ToastService } from '../../../shared/ui/toast/toast.service';
import { IdempotencyKey } from '../../../shared/util/idempotency';
import { createDebouncer } from '../../../shared/util/debouncer';
import { loadAll } from '../../places/lookup-loader';
import { apiErrorOf } from '../../profile/sessions';
import { fieldAt } from '../../users/users-errors';
import { DocumentsApi } from '../documents-api';
import { dayOf } from '../documents-query';
import { SaleRow } from '../../sales/sale.types';
import { actionFailure, kindTitleKey } from '../documents-labels';
import { DocumentDetail, DocumentKind, documentsRoute, kindOfSlug, OBJECT_ID } from '../documents.types';
import { EditorCredit } from './editor-credit';
import { DocumentEditorApi } from './editor-api';
import { isStockRefusal, problemText, issueText } from './editor-errors';
import { EditorExtras } from './editor-extras';
import { EditorLines, LinePick, LoadChange } from './editor-lines';
import {
  BodyContext,
  buildBody,
  CreditRow,
  dayOfInstant,
  EditorModel,
  EditorSource,
  emptyModel,
  formPath,
  isDay,
  LineModel,
  modelFromDetail,
  newLine,
  newPayment,
  numberIssue,
  previewReady,
  quantityOfLoad,
  isLocalInstant,
  textIssue,
} from './editor-model';
import { ProductTracking, serialsIssue, Tracking } from '../lot-serials';
import { EditorPayments } from './editor-payments';
import { suggestPayment, withSuggestedPayments } from './editor-payment-defaults';
import { EDITOR_RULES, EditorRules, INVOICE_DOCUMENT_TYPES } from './editor-rules';
import { EditorSummary, SummaryProblem } from './editor-summary';
import { DocumentPreview, GroupTaxRate, WarehouseRuleRef } from './editor.types';
import { groupLookup } from '../../../core/reference/group-lookup';
import { createLeaveConfirmation } from '../../../shared/util/leave-confirmation';

/** Pause after the last change of the form before the preview is asked (milliseconds). */
export const PREVIEW_DEBOUNCE_MS = 400;

/** The most ids a summary invoice names (`deliveryIds` or `saleIds`). */
const MAX_SOURCES = 100;

/** What the form needs of the company of the document (`GET …/companies/{id}`). */
interface CompanyRead {
  readonly invoiceNumbering: { readonly values: readonly { readonly name: string }[] };
  readonly bankAccounts: readonly { readonly iban: string; readonly name: string | null; readonly default: boolean }[];
}

/** What the form needs of the customer or supplier of the document (`GET …/contacts/{id}`): how it pays. */
interface ContactRead {
  readonly eInvoicing: { readonly paymentTerms: string | null; readonly paymentMethod: string | null };
}

/** What the form needs of the store of the document (`GET …/places/{id}`): its warehouses. */
interface PlaceRead {
  readonly storages: { readonly items: readonly { readonly id: string; readonly name: string }[] };
}

/** The ids of a list in a query parameter, the valid ones only; `null` when there is no list. */
function idsOf(text: string | undefined): string[] | null {
  if (text === undefined) {
    return null;
  }
  return [...new Set(text.split(',').filter((id) => OBJECT_ID.test(id)))].slice(0, MAX_SOURCES);
}

/**
 * The editor of a document (`/groups/:groupId/documents/<type>/new` and `…/:documentId/edit`).
 * Saving issues the document: there are no drafts (decision 13 of `doc/Tasks.md` 9-terdecies.2).
 * The form shows only the sections of the type (header, customer or supplier, lines, payments,
 * transport, purchase order, warehouse, notes); everything it shows of the result (prices, totals,
 * VAT summary, number, the anomalies of the electronic invoice, the amount due and the problems of
 * the payments) comes from the server's preview, asked after every pause in the typing and
 * cancelled when stale. A new document starts empty, from an estimate or pro forma (to invoice it),
 * from delivery notes (a deferred invoice `TD24`) or from an invoice (a credit note, total or by
 * lines); an existing one starts from what it holds. The creation presents an `Idempotency-Key`
 * (the same on every retry of the same body), the replacement the version read in `If-Match`;
 * a `422` lands on the field it names (or in the list of problems), a `412` or `409` asks to read the document again.
 */
@Component({
  selector: 'fc-document-editor',
  imports: [
    ActionBar,
    Button,
    Checkbox,
    ConfirmDialog,
    EditorCredit,
    EditorExtras,
    EditorLines,
    EditorPayments,
    EditorSummary,
    ErrorState,
    FormError,
    FormField,
    LinkButton,
    PageHeader,
    RouterLink,
    SearchCombobox,
    Select,
    TextField,
    Textarea,
    TPipe,
  ],
  templateUrl: './document-editor.html',
  styleUrl: './document-editor.css',
})
export class DocumentEditor {
  private readonly api = inject(DocumentEditorApi);
  private readonly documents = inject(DocumentsApi);
  private readonly router = inject(Router);
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly store = inject(ReferenceStore);
  private readonly reference = inject(ReferenceApi);
  private readonly clock = inject(ServerClock);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly key = new IdempotencyKey();
  private readonly debouncer = createDebouncer(PREVIEW_DEBOUNCE_MS);
  protected readonly outcome = inject(ActionOutcome);
  protected readonly i18n = inject(I18nService);

  /** Route parameters and query parameters (bound by the router). */
  readonly groupId = input.required<string>();
  readonly kind = input.required<string>();
  readonly documentId = input<string>();
  /** The estimate or pro forma an invoice is made from, or the invoice a credit note corrects. */
  readonly fromDocumentId = input<string>();
  /** The delivery notes a deferred invoice gathers (ids separated by commas). */
  readonly deliveryIds = input<string>();
  /** The receipts and charges a summary invoice gathers (ids separated by commas), from the lists of the sales. */
  readonly saleIds = input<string>();

  protected readonly rules = computed<DocumentKind>(() => kindOfSlug(this.kind()) as DocumentKind);
  protected readonly editor = computed<EditorRules>(() => EDITOR_RULES[this.rules().type] as EditorRules);
  protected readonly isEdit = computed(() => this.documentId() !== undefined);
  protected readonly isCredit = computed(() => this.rules().type === 'credit-note');
  protected readonly isInvoice = computed(() => this.rules().type === 'invoice');
  protected readonly counterpartKey = computed(() => (this.rules().counterpart === 'supplier' ? 'DOCUMENTS.KIND_COUNTERPART.SUPPLIER' : 'DOCUMENTS.KIND_COUNTERPART.CUSTOMER'));
  protected readonly canWrite = computed(() => this.session.can('documents:write'));

  // ---- What the document is made from ----------------------------------------------------------

  private readonly fromId = computed(() => {
    const id = this.fromDocumentId();
    return id !== undefined && OBJECT_ID.test(id) && !this.isEdit() && (this.isInvoice() || this.isCredit()) ? id : null;
  });
  private readonly deliveries = computed(() => (this.isInvoice() && !this.isEdit() ? idsOf(this.deliveryIds()) : null));
  private readonly sales = computed(() => (this.isInvoice() && !this.isEdit() ? idsOf(this.saleIds()) : null));
  /** A source named in the address that is not a valid id (or two kinds of source together): nothing is read and the page says so. */
  protected readonly invalidSource = computed(() => {
    const named = !this.isEdit() && (this.isInvoice() || this.isCredit());
    const mixed = this.saleIds() !== undefined && (this.deliveryIds() !== undefined || this.fromDocumentId() !== undefined);
    return (
      named &&
      (mixed ||
        (this.fromDocumentId() !== undefined && this.fromId() === null) ||
        (this.deliveryIds() !== undefined && (this.deliveries() ?? []).length === 0) ||
        (this.saleIds() !== undefined && (this.sales() ?? []).length === 0))
    );
  });
  private readonly sourceId = computed(() => this.documentId() ?? this.fromId() ?? this.deliveries()?.[0]);

  private readonly sourceRead = httpResource<ApiData<DocumentDetail>>(() => {
    const id = this.sourceId();
    return id === undefined || this.invalidSource() ? undefined : `${this.documents.baseUrl(this.groupId())}/${encodeURIComponent(id)}`;
  });
  /** The first receipt or charge of a summary invoice: the sale the company, the store and the customer of the form come from. */
  private readonly saleRead = httpResource<ApiData<SaleRow>>(() => {
    const id = this.sales()?.[0];
    return id === undefined || this.invalidSource() ? undefined : `/v1/groups/${encodeURIComponent(this.groupId())}/sales/${encodeURIComponent(id)}`;
  });
  private readonly saleSource = computed(() => (this.saleRead.hasValue() ? this.saleRead.value().data : null));
  protected readonly source = computed(() => (this.sourceRead.hasValue() ? this.sourceRead.value().data : null));
  protected readonly etag = computed(() => (this.sourceRead.hasValue() ? (this.sourceRead.headers()?.get('ETag') ?? null) : null));
  /** The invoice a credit note being changed corrects: its lines are what the credit rows are made of. */
  private readonly invoiceId = computed(() => {
    const detail = this.source();
    return this.isEdit() && this.isCredit() && detail?.credit ? detail.links.fromDocument?.id : undefined;
  });
  private readonly invoiceRead = httpResource<ApiData<DocumentDetail>>(() => {
    const id = this.invoiceId();
    return id === undefined ? undefined : `${this.documents.baseUrl(this.groupId())}/${encodeURIComponent(id)}`;
  });
  /** The invoice of the credit note: the document the form starts from (new), or the one the note being changed corrects. */
  protected readonly invoice = computed(() => (this.isEdit() ? (this.invoiceRead.hasValue() ? this.invoiceRead.value().data : null) : this.source()));
  /** The lines and whether they are all listed, of the invoice a credit note takes back from (shown only once it is read). */
  protected readonly invoiceLines = computed(() => (this.invoice() as DocumentDetail).lines);
  protected readonly invoiceTruncated = computed(() => (this.invoice() as DocumentDetail).linesTruncated);
  protected readonly sourceError = computed(() => apiErrorOf(this.sourceRead.error()) ?? apiErrorOf(this.invoiceRead.error()) ?? apiErrorOf(this.saleRead.error()));
  protected readonly sourceErrorMessage = computed(() => {
    const error = this.sourceError();
    return this.i18n.t(error === null ? 'ERRORS.GENERIC.MESSAGE' : apiErrorMessageKey(error));
  });

  /** Why the source cannot be used (`null` when it can): the wrong type, or a document the state forbids to change. */
  protected readonly sourceProblem = computed<string | null>(() => {
    const sale = this.saleSource();
    if (sale !== null) {
      // The server judges the other sales (and the company and the customer) when it previews; the first one is read here.
      return sale.invoiced ? 'DOCUMENTS.EDITOR.SOURCE_INVOICED' : sale.invoiceable ? null : 'DOCUMENTS.EDITOR.SOURCE_WRONG';
    }
    const detail = this.source();
    if (detail === null) {
      return null;
    }
    if (this.isEdit()) {
      if (detail.type !== this.rules().type) {
        return 'DOCUMENTS.EDITOR.NOT_FOUND';
      }
      if (this.isCredit() && detail.links.fromDocument !== null && detail.credit === null) {
        return 'DOCUMENTS.EDITOR.CREDIT_OF_INVOICE';
      }
      const allowed = this.rules().fiscal ? detail.actions?.edit === true : detail.flags.invoiced !== true;
      return allowed ? null : 'DOCUMENTS.EDITOR.NOT_EDITABLE';
    }
    const expected: readonly string[] = this.deliveries() !== null ? ['delivery'] : this.isCredit() ? ['invoice'] : ['estimate', 'proforma'];
    if (!expected.includes(detail.type)) {
      return 'DOCUMENTS.EDITOR.SOURCE_WRONG';
    }
    return detail.flags.invoiced === true ? 'DOCUMENTS.EDITOR.SOURCE_INVOICED' : null;
  });

  private readonly newSource = computed<EditorSource | null>(() => {
    const deliveries = this.deliveries();
    const sales = this.sales();
    const from = this.fromId();
    if (deliveries !== null && deliveries.length > 0) {
      return { field: 'deliveryIds', ids: deliveries };
    }
    if (sales !== null && sales.length > 0) {
      return { field: 'saleIds', ids: sales };
    }
    return from !== null && this.isInvoice() ? { field: 'fromDocumentId', ids: [from] } : null;
  });
  /** The invoice a credit note corrects, when it is not a free one. */
  protected readonly creditFrom = computed(() => (this.isCredit() ? (this.fromId() ?? this.invoiceId() ?? null) : null));
  /** The lines are the server's: an invoice of delivery notes, new or being changed. */
  protected readonly gathers = computed(() => {
    const detail = this.source();
    const own = this.isEdit() && detail !== null && (detail.links.gathered.deliveryIds.length > 0 || detail.links.gathered.saleIds.length > 0);
    return own || this.deliveries() !== null || this.sales() !== null;
  });

  // ---- Reference data --------------------------------------------------------------------------

  private readonly clockDay = dayOf(this.clock.nowSeconds());
  private readonly currencies = groupLookup<{ code: string }>('currencies', () => this.groupId());
  protected readonly currency = computed(() => (this.currencies.hasValue() ? (this.currencies.value().data[0]?.code ?? 'EUR') : 'EUR'));
  private readonly taxesRead = groupLookup<GroupTaxRate>('taxes', () =>
    this.session.can('products:read') || this.session.can('groups:read') ? this.groupId() : undefined,
  );
  private readonly taxes = computed(() => (this.taxesRead.hasValue() ? this.taxesRead.value().data : []));
  protected readonly taxOptions = computed<SelectOption[]>(() =>
    this.taxes().map((tax) => ({
      value: tax.id,
      label: [`${String(tax.rate)}%`, tax.vatNature, tax.description].filter((part) => part !== null && part !== '').join(' - '),
    })),
  );
  private readonly priceListsRead = groupLookup<{ id: string; name: string; enabled: boolean }>('price-lists', () => this.groupId());
  /** The price lists of the group the document can use (the one it has already is kept even if it was disabled since). */
  protected readonly priceListOptions = computed<SelectOption[]>(() =>
    (this.priceListsRead.hasValue() ? this.priceListsRead.value().data : [])
      .filter((list) => list.enabled || list.id === this.model().priceListId)
      .map((list) => ({ value: list.id, label: list.name })),
  );
  private readonly placesRead = resource({ params: () => this.groupId(), loader: ({ params }) => loadAll(this.store, params, 'places') });
  private readonly companiesRead = resource({
    params: () => (this.session.can('companies:read') ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'companies'),
  });
  private readonly places = computed<readonly ReferenceItem[]>(() => (this.placesRead.hasValue() ? this.placesRead.value() : []));
  private readonly companies = computed<readonly ReferenceItem[]>(() => (this.companiesRead.hasValue() ? this.companiesRead.value() : []));
  protected readonly warehouseOn = computed(() => this.features.enabledFor(this.groupId(), 'warehouse'));
  private readonly warehouse = computed(() => this.warehouseOn() && this.editor().warehouse !== null);

  /** The reads the form waits for before it starts: the document it starts from, the tax rates and the places. */
  protected readonly loading = computed(
    () =>
      (this.sourceId() !== undefined && !this.invalidSource() && this.source() === null && this.sourceError() === null) ||
      (this.invoiceId() !== undefined && this.invoice() === null && this.sourceError() === null) ||
      (this.sales() !== null && !this.invalidSource() && this.saleSource() === null && this.sourceError() === null) ||
      this.taxesRead.isLoading() || this.placesRead.isLoading() || this.companiesRead.isLoading(),
  );

  // ---- The form --------------------------------------------------------------------------------

  private lastKey = 0;
  private nextKey = (): number => ++this.lastKey;

  /** What the form starts from: empty, or what the source document holds. */
  private readonly initial = computed<EditorModel>(() => {
    const detail = this.source();
    const rules = this.editor();
    const sale = this.saleSource();
    if (sale !== null && this.sourceProblem() === null) {
      // A summary invoice of receipts: the company, the store and the customer of the first one; the server writes the lines.
      return {
        ...emptyModel(rules, this.clockDay, 0),
        companyId: sale.companyId ?? '',
        placeId: sale.placeId ?? '',
        contactId: sale.customer?.id ?? '',
        lines: [],
        payments: [],
        documentType: 'TD24',
      };
    }
    if (detail !== null && this.sourceProblem() === null) {
      const mode = this.isEdit() ? 'edit' : 'convert';
      const invoice = this.invoice();
      if (this.creditFrom() !== null && invoice !== null) {
        const kept = this.isEdit() ? detail.credit : null;
        const rows = invoice.lines.map((line) => {
          const taken = kept?.lines.find((entry) => entry.index === line.index);
          return { index: line.index, selected: taken !== undefined, qt: String(taken?.qt ?? line.quantity), serials: [...(taken?.serials ?? [])] };
        });
        // The credit note being changed starts from what it took back (every line it names, with its quantity).
        return kept === null
          ? {
              ...emptyModel(rules, this.clockDay, 0),
              companyId: detail.company.id ?? '',
              placeId: detail.placeId ?? '',
              contactId: detail.counterpart?.id ?? '',
              lines: [],
              credit: rows,
            }
          : { ...modelFromDetail(detail, 'edit', this.clockDay, this.taxes(), rules, this.nextKey), lines: [], payments: [], credit: rows, creditMode: 'partial', loadStock: kept.loadStock };
      }
      const model = modelFromDetail(detail, mode, this.clockDay, this.taxes(), rules, this.nextKey);
      return this.deliveries() === null ? model : { ...model, lines: [], payments: [], notes: '', prefixSuffix: '', documentType: 'TD24' };
    }
    const base = emptyModel(rules, this.clockDay, this.nextKey());
    const only = this.places().length === 1 ? this.places()[0] : null;
    return { ...base, placeId: only?.id ?? '', companyId: only?.companyId ?? (this.companies().length === 1 ? this.companies()[0].id : '') };
  });
  protected readonly model = linkedSignal<EditorModel>(() => this.initial());
  private readonly saved = signal(false);

  private readonly context = computed<BodyContext>(() => ({
    kind: this.rules(),
    rules: this.editor(),
    warehouse: this.warehouse(),
    source: this.newSource(),
    creditFrom: this.creditFrom(),
    gathers: this.gathers(),
    tracking: this.trackingKinds(),
    original: this.isEdit() && this.source() !== null ? { date: (this.source() as DocumentDetail).date, number: (this.source() as DocumentDetail).number?.toString() ?? '' } : null,
  }));

  protected readonly editorForm: FieldTree<EditorModel> = form(this.model, (path) => {
    const requiredText = (value: string) => (value === '' ? { kind: 'required' } : undefined);
    const numberKind = (text: string, limits: Parameters<typeof numberIssue>[1]) => {
      const issue = numberIssue(text, limits);
      return issue === undefined ? undefined : { kind: issue };
    };
    const serialsKind = (serials: readonly string[]) => {
      const issue = serialsIssue(serials);
      return issue === undefined ? undefined : { kind: issue };
    };
    validate(path.companyId, ({ value }) => requiredText(value()));
    validate(path.placeId, ({ value }) => requiredText(value()));
    validate(path.date, ({ value }) => (isDay(value()) ? undefined : { kind: value() === '' ? 'required' : 'format' }));
    validate(path.contactId, ({ value }) => (this.editor().contactRequired && this.creditFrom() === null ? requiredText(value()) : undefined));
    validate(path.number, ({ value }) => numberKind(value(), { min: 1, max: 999_999_999, required: false }));
    validate(path.adjustmentValue, ({ value, valueOf }) => (valueOf(path.adjustment) === '' ? undefined : numberKind(value(), { min: 0, max: 100, required: true })));
    validate(path.packages, ({ value }) => numberKind(value(), { min: 1, max: 9999, required: false }));
    validate(path.grossWeight, ({ value }) => numberKind(value(), { min: 0, max: 9999.99, required: false }));
    validate(path.netWeight, ({ value }) => numberKind(value(), { min: 0, max: 9999.99, required: false }));
    const textKind = (text: string, limits: Parameters<typeof textIssue>[1]) => {
      const issue = textIssue(text, limits);
      return issue === undefined ? undefined : { kind: issue };
    };
    const printable = /^[ -~]+$/;
    const alphanumeric = /^[A-Za-z0-9]+$/;
    const instantKind = (text: string) => (text === '' || isLocalInstant(text) ? undefined : { kind: 'format' });
    validate(path.carrier, ({ value }) => textKind(value(), { max: 80 }));
    validate(path.carrierCountry, ({ value, valueOf }) =>
      value().trim() === '' && valueOf(path.carrierVat).trim() !== '' ? { kind: 'required' } : textKind(value(), { max: 2, min: 2, pattern: /^[A-Za-z]{2}$/ }),
    );
    validate(path.carrierVat, ({ value, valueOf }) =>
      value().trim() === '' && valueOf(path.carrierCountry).trim() !== '' ? { kind: 'required' } : textKind(value(), { max: 28, pattern: alphanumeric }),
    );
    validate(path.carrierTaxCode, ({ value }) => textKind(value(), { min: 11, max: 16, pattern: alphanumeric }));
    validate(path.carrierFirstName, ({ value }) => textKind(value(), { max: 60 }));
    validate(path.carrierLastName, ({ value }) => textKind(value(), { max: 60 }));
    validate(path.carrierTitle, ({ value }) => textKind(value(), { min: 2, max: 10, pattern: printable }));
    validate(path.carrierEori, ({ value }) => textKind(value(), { min: 13, max: 17, pattern: alphanumeric }));
    validate(path.carrierLicense, ({ value }) => textKind(value(), { max: 20, pattern: printable }));
    validate(path.weightUnit, ({ value }) => textKind(value(), { max: 10, pattern: printable }));
    validate(path.pickupAt, ({ value }) => instantKind(value()));
    validate(path.deliveredAt, ({ value }) => instantKind(value()));
    validate(path.deliveryStreet, ({ value }) => textKind(value(), { max: 60 }));
    validate(path.deliveryStreetNumber, ({ value }) => textKind(value(), { max: 8, pattern: printable }));
    validate(path.deliveryPostcode, ({ value }) => textKind(value(), { max: 5, min: 5, pattern: /^\d{5}$/ }));
    validate(path.deliveryCity, ({ value }) => textKind(value(), { max: 60 }));
    validate(path.deliveryProvince, ({ value }) => textKind(value(), { max: 2, min: 2, pattern: /^[A-Za-z]{2}$/ }));
    validate(path.deliveryCountry, ({ value }) => textKind(value(), { max: 2, min: 2, pattern: /^[A-Za-z]{2}$/ }));
    validate(path.poReference, ({ value, valueOf }) => (value().trim() === '' && [valueOf(path.poDate), valueOf(path.poCup), valueOf(path.poCig)].some((text) => text.trim() !== '') ? { kind: 'required' } : undefined));
    applyEach(path.lines, (line) => {
      validate(line.qt, ({ value }) => numberKind(value(), { min: 0, max: 1_000_000, required: true, exclusiveMin: true }));
      validate(line.price, ({ value, valueOf }) => numberKind(value(), { min: 0, max: 1_000_000, required: valueOf(line.productId) === '' }));
      validate(line.discount, ({ value }) => numberKind(value(), { min: 0, max: 100, required: false }));
      validate(line.name, ({ value, valueOf }) => (valueOf(line.productId) === '' ? requiredText(value().trim()) : undefined));
      validate(line.taxId, ({ value, valueOf }) => (valueOf(line.productId) === '' ? requiredText(value()) : undefined));
      validate(line.serials, ({ value }) => serialsKind(value()));
    });
    applyEach(path.payments, (payment) => {
      validate(payment.amount, ({ value }) => numberKind(value(), { min: 0, max: 1_000_000_000, required: false }));
      validate(payment.dueDate, ({ value }) => (value() === '' || isDay(value()) ? undefined : { kind: 'format' }));
    });
    applyEach(path.credit, (row) => {
      validate(row.serials, ({ value, valueOf }) => (valueOf(row.selected) ? serialsKind(value()) : undefined));
      validate(row.qt, ({ value, valueOf }) => (valueOf(row.selected) ? numberKind(value(), { min: 0, max: 1_000_000, required: true, exclusiveMin: true }) : undefined));
    });
  });
  protected readonly submitting = computed(() => this.editorForm().submitting());

  // ---- The preview -----------------------------------------------------------------------------

  private readonly previewBody = computed(
    () => (this.loading() || this.sourceProblem() !== null || !previewReady(this.model(), this.context()) ? null : buildBody(this.model(), this.context(), false)),
    { equal: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );
  private readonly settled = signal<Record<string, unknown> | null>(null);
  private readonly previewRead = httpResource<ApiData<DocumentPreview>>(() => {
    const body = this.settled();
    return body === null ? undefined : { url: this.api.previewUrl(this.groupId()), method: 'POST', body };
  });
  /** The last preview the server answered, kept while the next one is calculated. */
  protected readonly preview = linkedSignal<DocumentPreview | undefined, DocumentPreview | null>({
    source: () => (this.previewRead.hasValue() ? this.previewRead.value().data : undefined),
    computation: (value, previous) => value ?? (this.previewBody() === null ? null : (previous?.value ?? null)),
  });
  protected readonly calculating = computed(() => this.previewBody() !== null && (this.settled() === null || this.previewRead.isLoading() || JSON.stringify(this.settled()) !== JSON.stringify(this.previewBody())));
  /** What the server refused in the form while it was being written. */
  protected readonly previewProblems = computed<SummaryProblem[]>(() => {
    const error = apiErrorOf(this.previewRead.error());
    if (error === null || this.previewBody() === null) {
      return [];
    }
    return error.details.length > 0 ? error.details.map((detail) => ({ text: problemText(this.i18n, detail) })) : [{ text: this.i18n.t(apiErrorMessageKey(error)) }];
  });

  // ---- Options ---------------------------------------------------------------------------------

  /** The customer or the supplier is a lookup that needs the permission to read the products. */
  protected readonly contactSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() => {
    if (!this.session.can('products:read')) {
      return null;
    }
    const kind = this.rules().counterpart === 'supplier' ? 'suppliers' : 'customers';
    return async (text) => (await this.reference.lookup(this.groupId(), kind, { q: text, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }));
  });
  protected readonly productSearch = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() => {
    if (!this.session.can('products:read')) {
      return null;
    }
    return async (text) =>
      (await this.api.products(this.groupId(), text)).map((hit) => {
        this.genericHits.set(hit.id, hit.generic);
        return { value: hit.id, label: hit.code === null || hit.code === '' ? hit.name : `${hit.name} (${hit.code})` };
      });
  });
  /** The ratios of conversion of the products of an order that counts in the unit of load (read once per product). */
  private readonly ratioCache = new Map<string, Promise<number | null>>();
  private readonly ratioIds = computed(() => {
    if (!this.editor().loadUnit || !this.model().useLoadMeasureUnit || !this.session.can('products:read')) {
      return undefined;
    }
    const ids = [...new Set(this.model().lines.map((line) => line.productId).filter((id) => id !== ''))].sort();
    return ids.length === 0 ? undefined : ids.join(',');
  });
  private readonly ratiosRead = resource({
    params: () => this.ratioIds(),
    loader: async ({ params }): Promise<ReadonlyMap<string, number | null>> => {
      const ids = params.split(',');
      const ratios = await Promise.all(
        ids.map((id) => {
          const known = this.ratioCache.get(id) ?? this.api.conversionRatio(this.groupId(), id);
          this.ratioCache.set(id, known);
          return known;
        }),
      );
      return new Map(ids.map((id, at) => [id, ratios[at]]));
    },
  });
  protected readonly ratios = computed<ReadonlyMap<string, number | null>>(() => (this.ratiosRead.hasValue() ? this.ratiosRead.value() : new Map()));
  /** The group tracks the stock and the type moves it: the lines may carry a lot and serial numbers. */
  private readonly stockTracked = computed(() => this.warehouse() && this.features.enabledFor(this.groupId(), 'stockTracking'));
  private readonly trackingCache = new Map<string, Promise<ProductTracking>>();
  private readonly trackingIds = computed(() => {
    if (!this.stockTracked() || !this.session.can('products:read')) {
      return undefined;
    }
    const ids = [...new Set(this.model().lines.map((line) => line.productId).filter((id) => id !== ''))].sort();
    return ids.length === 0 ? undefined : ids.join(',');
  });
  private readonly trackingRead = resource({
    params: () => this.trackingIds(),
    loader: async ({ params }): Promise<ReadonlyMap<string, ProductTracking>> => {
      const ids = params.split(',');
      const infos = await Promise.all(
        ids.map((id) => {
          const known = this.trackingCache.get(id) ?? this.api.tracking(this.groupId(), id);
          this.trackingCache.set(id, known);
          // A failed read is not kept: the next change of the lines asks again.
          known.catch(() => this.trackingCache.delete(id));
          return known;
        }),
      );
      return new Map(ids.map((id, at) => [id, infos[at]]));
    },
  });
  /** How the products of the lines are tracked and their lots, by id. */
  protected readonly tracking = computed<ReadonlyMap<string, ProductTracking>>(() => (this.trackingRead.hasValue() ? this.trackingRead.value() : new Map()));
  protected readonly trackingFailed = computed(() => this.trackingRead.error() !== undefined);
  /** What the body needs to know of the products: only when the stock is tracked (`null`: no lot and no serial numbers are sent). */
  private readonly trackingKinds = computed<ReadonlyMap<string, Tracking> | null>(() =>
    this.stockTracked() ? new Map([...this.tracking()].map(([id, info]) => [id, info.tracking])) : null,
  );
  /** Whether each product found by the search is a generic one (`generic` of the hit), by id. */
  private readonly genericHits = new Map<string, boolean>();
  /** The name of the customer chosen, until the form is read again. */
  protected readonly contactLabel = linkedSignal<string | null>(() => this.source()?.counterpart?.displayName ?? this.saleSource()?.customer?.displayName ?? null);

  /** The company and the store cannot change once the document exists, nor in the credit note of an invoice. */
  protected readonly locked = computed(() => this.isEdit() || this.creditFrom() !== null);
  protected readonly companyOptions = computed<SelectOption[] | null>(() => (this.session.can('companies:read') ? this.companies().map((company) => ({ value: company.id, label: company.name })) : null));
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.model().companyId;
    return this.places()
      .filter((place) => company === '' || place.companyId === company)
      .map((place) => ({ value: place.id, label: place.name }));
  });
  protected readonly lockedCompany = computed(() => this.source()?.company.name ?? this.companies().find((company) => company.id === this.model().companyId)?.name ?? '');
  protected readonly lockedPlace = computed(() => this.places().find((place) => place.id === this.model().placeId)?.name ?? '');
  /** The company and the store of the form as plain texts, so that a read follows them and not every keystroke of the form. */
  private readonly chosenCompany = computed(() => this.model().companyId);
  private readonly chosenPlace = computed(() => this.model().placeId);
  private readonly companyRead = httpResource<ApiData<CompanyRead>>(() => {
    const id = this.chosenCompany();
    return id !== '' && this.session.can('companies:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/companies/${encodeURIComponent(id)}` : undefined;
  });
  protected readonly sectionalOptions = computed<SelectOption[]>(() => (this.companyRead.hasValue() ? this.companyRead.value().data.invoiceNumbering.values.map((value) => ({ value: value.name, label: value.name })) : []));
  protected readonly bankOptions = computed<SelectOption[]>(() =>
    this.companyRead.hasValue() ? this.companyRead.value().data.bankAccounts.map((bank) => ({ value: bank.iban, label: bank.name === null || bank.name === '' ? bank.iban : `${bank.name} - ${bank.iban}` })) : [],
  );
  // ---- The payments a new document starts from -------------------------------------------------

  /** Whether the user has worked on the payments: from then on the form leaves them alone. */
  private readonly paymentsTouched = signal(false);
  /** A new document of a type with payments (not a change, not made from another document). */
  private readonly freshPayments = computed(() => !this.isEdit() && this.editor().payments !== null && this.sourceId() === undefined && this.sales() === null && !this.invalidSource());
  private readonly chosenContact = computed(() => this.model().contactId);
  private readonly contactRead = httpResource<ApiData<ContactRead>>(() => {
    const id = this.chosenContact();
    return this.freshPayments() && id !== '' && this.session.can('contacts:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/contacts/${encodeURIComponent(id)}` : undefined;
  });
  /** What the payments start from, once the customer and the company are read; `null` when the form does not follow them. */
  private readonly paymentSuggestion = computed(() => {
    if (!this.freshPayments() || this.contactRead.isLoading() || this.companyRead.isLoading()) {
      return null;
    }
    const invoicing = this.contactRead.hasValue() ? this.contactRead.value().data.eInvoicing : null;
    const bank = this.companyRead.hasValue() ? this.companyRead.value().data.bankAccounts.find((account) => account.default) : undefined;
    const preview = this.preview();
    return suggestPayment(invoicing?.paymentTerms, invoicing?.paymentMethod, bank?.iban ?? null, preview?.invoice?.amountDue ?? preview?.totals.total ?? null);
  });

  private readonly placeRead = httpResource<ApiData<PlaceRead>>(() => {
    const id = this.chosenPlace();
    return this.warehouse() && id !== '' && this.session.can('places:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(id)}` : undefined;
  });
  protected readonly storageOptions = computed<SelectOption[]>(() => (this.placeRead.hasValue() ? this.placeRead.value().data.storages.items.map((item) => ({ value: item.id, label: item.name })) : []));
  private readonly rulesRead = httpResource<{ data: WarehouseRuleRef[] }>(() => (this.warehouse() && this.session.can('groups:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/warehouse-rules` : undefined));
  protected readonly ruleOptions = computed<SelectOption[]>(() => {
    const wanted = this.editor().warehouse === 'load' ? 'load' : 'unload';
    return (this.rulesRead.hasValue() ? this.rulesRead.value().data : []).filter((rule) => rule.type === wanted).map((rule) => ({ value: rule.id, label: rule.name }));
  });
  protected readonly documentTypeOptions = computed<SelectOption[]>(() => INVOICE_DOCUMENT_TYPES.map((code) => ({ value: code, label: this.i18n.t(`DOCUMENTS.EDITOR.DOCUMENT_TYPE.${code}`) })));
  protected readonly orderStatusOptions = computed<SelectOption[]>(() => Array.from({ length: 12 }, (_, index) => ({ value: String(index + 1), label: this.i18n.t('DOCUMENTS.INDICATOR.ORDER_STATUS', { status: index + 1 }) })));
  protected readonly customerTypeOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('DOCUMENTS.EDITOR.CUSTOMER_TYPE.AUTO') },
    { value: 'company', label: this.i18n.t('DOCUMENTS.EDITOR.CUSTOMER_TYPE.COMPANY') },
    { value: 'private', label: this.i18n.t('DOCUMENTS.EDITOR.CUSTOMER_TYPE.PRIVATE') },
  ]);
  protected readonly splitOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('DOCUMENTS.EDITOR.SPLIT.AUTO') },
    { value: 'yes', label: this.i18n.t('DOCUMENTS.EDITOR.SPLIT.YES') },
    { value: 'no', label: this.i18n.t('DOCUMENTS.EDITOR.SPLIT.NO') },
  ]);
  protected readonly adjustmentOptions = computed<SelectOption[]>(() => [
    { value: '', label: this.i18n.t('DOCUMENTS.EDITOR.ADJUSTMENT.NONE') },
    { value: 'discount', label: this.i18n.t('DOCUMENTS.EDITOR.ADJUSTMENT.DISCOUNT') },
    { value: 'surcharge', label: this.i18n.t('DOCUMENTS.EDITOR.ADJUSTMENT.SURCHARGE') },
  ]);

  // ---- Titles and state ------------------------------------------------------------------------

  protected readonly listRoute = computed(() => documentsRoute(this.groupId(), this.rules()));
  protected readonly heading = computed(() => {
    const kind = this.i18n.t(kindTitleKey(this.rules()));
    if (this.isEdit()) {
      const detail = this.source();
      return this.i18n.t('DOCUMENTS.EDITOR.EDIT_TITLE', { number: detail?.displayNumber ?? detail?.number?.toString() ?? '' });
    }
    return this.i18n.t(`DOCUMENTS.KIND.${this.rules().key}.NEW`, { type: kind });
  });
  protected readonly helpId = computed(() => (this.isCredit() ? 'documents-credit-notes-new' : 'documents-invoices-new'));
  protected readonly failure = signal<string | null>(null);
  protected readonly problems = signal<readonly SummaryProblem[]>([]);
  /** The version read is no longer the current one: the page offers to read the document again. */
  protected readonly stale = signal(false);
  /** Whether the form differs from where it started. */
  protected readonly unsaved = computed(() => !this.saved() && JSON.stringify(this.model()) !== JSON.stringify(this.initial()));
  protected readonly leave = createLeaveConfirmation();

  constructor() {
    // The payments follow the customer, the company and the total until the user works on them: the form model is set from the outside.
    effect(() => {
      const suggestion = this.paymentSuggestion();
      if (suggestion !== null && !this.paymentsTouched()) {
        untracked(() => this.model.update((model) => withSuggestedPayments(model, suggestion, this.nextKey)));
      }
    });
    // The preview follows the form, after a pause in the typing: a timer is the one effect here, it derives no state.
    effect(() => {
      const body = this.previewBody();
      untracked(() => {
        if (body === null) {
          this.debouncer.cancel();
          this.settled.set(null);
        } else {
          this.debouncer.schedule(() => this.settled.set(body));
        }
      });
    });
  }

  /**
   * Asked by the route guard when the user leaves the page: immediate when nothing is unsaved,
   * otherwise the user confirms in a dialog.
   *
   * @returns `true` to leave, `false` to stay.
   */
  confirmLeave(): boolean | Promise<boolean> {
    if (!this.canWrite() || !this.unsaved()) {
      return true;
    }
    return this.leave.ask();
  }

  // ---- Changes of the form ---------------------------------------------------------------------

  protected error(field: ReadonlyFieldTree<unknown>): string | null {
    return fieldErrorMessage(this.i18n, field());
  }

  protected onCompany(companyId: string): void {
    this.model.update((model) => ({ ...model, companyId, placeId: this.places().some((place) => place.id === model.placeId && place.companyId === companyId) ? model.placeId : '', prefixSuffix: '', storageId: '' }));
  }

  protected onPlace(placeId: string): void {
    const place = this.places().find((candidate) => candidate.id === placeId);
    this.model.update((model) => ({ ...model, placeId, companyId: place?.companyId ?? model.companyId, storageId: '' }));
  }

  protected onContact(option: SearchOption | null): void {
    this.contactLabel.set(option?.label ?? null);
    this.model.update((model) => ({ ...model, contactId: option?.value ?? '' }));
  }

  protected addLine(): void {
    this.model.update((model) => ({ ...model, lines: [...model.lines, newLine(this.nextKey())] }));
  }

  protected removeLine(index: number): void {
    this.model.update((model) => ({ ...model, lines: model.lines.filter((_, at) => at !== index) }));
  }

  protected pickProduct(pick: LinePick): void {
    this.updateLine(pick.index, (line) => ({ ...line, productId: pick.option?.value ?? '', label: pick.option?.label ?? '', generic: this.genericHits.get(pick.option?.value ?? '') ?? false, lotId: '', serials: [] }));
  }

  /** The user typed a quantity of load: the quantity in sale units follows (quantity = load × ratio). */
  protected changeLoad(change: LoadChange): void {
    const line = this.model().lines[change.index];
    const ratio = this.ratios().get(line.productId);
    const qt = typeof ratio === 'number' ? quantityOfLoad(change.text, ratio) : null;
    if (qt !== null) {
      this.updateLine(change.index, (current) => ({ ...current, qt }));
    }
  }

  private updateLine(index: number, change: (line: LineModel) => LineModel): void {
    this.model.update((model) => ({ ...model, lines: model.lines.map((line, at) => (at === index ? change(line) : line)) }));
  }

  protected addPayment(): void {
    // A new document adds a payment with the mode of the customer and the bank of the company.
    const base = newPayment(this.nextKey());
    const suggestion = this.paymentSuggestion();
    this.model.update((model) => ({ ...model, payments: [...model.payments, suggestion === null ? base : { ...base, method: suggestion.method, iban: suggestion.iban }] }));
  }

  protected removePayment(index: number): void {
    this.model.update((model) => ({ ...model, payments: model.payments.filter((_, at) => at !== index) }));
  }

  /** The user worked on the payments: the form stops following the customer, the company and the total. */
  protected touchPayments(): void {
    this.paymentsTouched.set(true);
  }

  /** The rows of a credit note the user may choose from. */
  protected readonly creditRows = computed<readonly CreditRow[]>(() => this.model().credit);

  // ---- Saving ----------------------------------------------------------------------------------

  protected reload(): void {
    this.stale.set(false);
    this.failure.set(null);
    this.problems.set([]);
    this.sourceRead.reload();
    this.saleRead.reload();
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.editorForm, {
      action: async () => {
        this.failure.set(null);
        this.problems.set([]);
        this.stale.set(false);
        const body = buildBody(this.model(), this.context(), this.isEdit());
        let result: DocumentDetail;
        try {
          result = this.isEdit() ? await this.api.update(this.groupId(), this.documentId() as string, body, this.etag()) : await this.api.create(this.groupId(), body, this.key.forBody(body));
        } catch (error) {
          return this.reject(error);
        }
        this.key.reset();
        this.saved.set(true);
        this.toast.success(this.i18n.t(this.isEdit() ? 'DOCUMENTS.EDITOR.SAVED' : 'DOCUMENTS.EDITOR.CREATED'));
        await this.router.navigate(documentsRoute(this.groupId(), this.rules(), result.id));
        return undefined;
      },
      onInvalid: () => afterNextRender(() => focusFirstError(this.editorForm), { injector: this.injector }),
    });
  }

  /** Puts what the server refused on the field it names, and the rest in the list of problems. */
  private reject(error: unknown): TreeValidationResult {
    if (error instanceof ApiError && (error.code === 'VALIDATION_ERROR' || error.code === 'CONFLICT') && error.details.length > 0) {
      const selected = this.model()
        .credit.map((row, at) => (row.selected ? at : -1))
        .filter((at) => at >= 0);
      const errors: ValidationError.WithFieldTree[] = [];
      const rest: SummaryProblem[] = [];
      const seen = new Set<string>();
      for (const detail of error.details) {
        const path = formPath(detail.field, selected);
        const tree = path === null ? undefined : fieldAt(this.editorForm, path);
        if (tree === undefined) {
          rest.push({ text: problemText(this.i18n, detail) });
        } else if (!seen.has(path as string)) {
          seen.add(path as string);
          errors.push({ kind: SERVER_ERROR_KIND, fieldTree: tree, message: issueText(this.i18n, detail.issue) });
        }
      }
      this.problems.set(rest);
      if (isStockRefusal(error.details)) {
        this.failure.set(this.i18n.t('DOCUMENTS.LOTS.STOCK_REFUSED'));
      } else if (errors.length === 0 || error.code === 'CONFLICT') {
        this.failure.set(actionFailure(this.i18n, error).message);
      }
      return errors;
    }
    const failure = actionFailure(this.i18n, error);
    this.failure.set(failure.message);
    this.stale.set(failure.reread);
    return undefined;
  }
}
