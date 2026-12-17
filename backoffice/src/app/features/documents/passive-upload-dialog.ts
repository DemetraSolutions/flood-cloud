import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, linkedSignal, model, output, resource, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiData } from '../../core/api/api.types';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { GroupFeatures } from '../../core/groups/group-features';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ReferenceStore } from '../../core/reference/reference-store';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { StatusBadge } from '../../shared/ui/status-badge/status-badge';
import { IdempotencyKey } from '../../shared/util/idempotency';
import { loadAll } from '../places/lookup-loader';
import { DocumentsApi } from './documents-api';
import { DASH, formatAmount, formatDay } from './documents-format';
import { documentsRoute, kindOfType } from './documents.types';
import { issueText } from './editor/editor-errors';
import { LineStock } from './line-stock';
import { entryIssues, passiveStockLines, StockEntries, StockLineBody, stockLinesBody } from './line-stock.model';
import { trackedProductsRead } from './line-stock.read';
import { PassiveFailure, passiveFailure } from './passive-errors';
import { MatchChoices, MatchLine, PassiveMatches } from './passive-matches';
import { fileProblemKey, matchesOf, PassiveChoices, PassiveCreateData, PassivePreview } from './passive.types';

/** The electronic types that unload the warehouse instead of loading it. */
const UNLOADING_TYPE = 'TD04';

/**
 * The upload of a passive invoice, in two steps in one dialog: the user picks the XML file (also
 * the signed `.xml.p7m`, whose signature the server does not verify) and the server reads it and
 * shows what would be registered, writing nothing; the user then checks the anomalies, whether
 * the invoice is already there, the supplier (found or to be created), the product each line is
 * matched to (the proposal can be confirmed, changed with a search or cleared) and, if the group
 * has the warehouse module, whether the goods are loaded and where. Confirming registers it, with
 * an `Idempotency-Key` that stays the same on every retry of the same submission.
 */
@Component({
  selector: 'fc-passive-upload-dialog',
  imports: [Button, Checkbox, Dialog, FormError, LineStock, PassiveMatches, RouterLink, Select, StatusBadge, TPipe],
  templateUrl: './passive-upload-dialog.html',
  styleUrl: './passive-upload-dialog.css',
})
export class PassiveUploadDialog {
  private readonly api = inject(DocumentsApi);
  private readonly reference = inject(ReferenceApi);
  private readonly store = inject(ReferenceStore);
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly key = new IdempotencyKey();
  protected readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The id of the invoice registered. */
  readonly registered = output<string>();

  protected readonly file = signal<File | null>(null);
  protected readonly preview = signal<PassivePreview | null>(null);
  protected readonly reading = signal(false);
  protected readonly submitting = signal(false);
  protected readonly fileProblem = signal<string | null>(null);
  protected readonly failure = signal<PassiveFailure | null>(null);
  protected readonly placeId = linkedSignal<PassivePreview | null, string>({
    source: this.preview,
    computation: () => '',
  });
  protected readonly choices = linkedSignal<PassivePreview | null, MatchChoices>({
    source: this.preview,
    computation: (preview) =>
      Object.fromEntries(
        (preview?.lines ?? []).flatMap((line) =>
          line.proposal === null ? [] : [[line.index, { productId: line.proposal.productId, name: line.proposal.name ?? line.proposal.code ?? DASH, by: line.proposal.by }]],
        ),
      ),
  });
  protected readonly loadStock = linkedSignal<PassivePreview | null, boolean>({ source: this.preview, computation: () => false });
  /** The lot or the serial numbers typed for the lines of tracked products; a change of the matches starts them again. */
  protected readonly entries = linkedSignal<MatchChoices, StockEntries>({ source: this.choices, computation: () => ({}) });
  /** What the form refused in them: the checks before sending and the answer of the server (by position in the lines sent). */
  private readonly entryProblems = signal<Readonly<Record<number, string>>>({});
  private sent: readonly StockLineBody[] = [];
  protected readonly storageId = linkedSignal<string, string>({ source: this.placeId, computation: () => '' });
  protected readonly ruleId = linkedSignal<PassivePreview | null, string>({ source: this.preview, computation: () => '' });

  private readonly placesRead = resource({
    params: () => (this.open() ? this.groupId() : undefined),
    loader: ({ params }) => loadAll(this.store, params, 'places'),
  });
  /** The storages of the place chosen, read from its record (needs `places:read`). */
  private readonly placeRead = httpResource<ApiData<{ storages?: { items?: readonly { id?: unknown; name?: unknown }[] } | null }>>(() =>
    this.loadStock() && this.placeId() !== '' && this.session.can('places:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(this.placeId())}` : undefined,
  );
  private readonly rulesRead = httpResource<{ data: readonly { id: string; name: string; type: string | null }[] }>(() =>
    this.loadStock() && this.session.can('groups:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/warehouse-rules` : undefined,
  );

  private readonly tracking = trackedProductsRead(() => {
    const ids = [...new Set(Object.values(this.choices()).map((choice) => choice.productId))].sort();
    return this.open() && this.loadStock() && ids.length > 0 && this.features.enabledFor(this.groupId(), 'stockTracking') && this.session.can('products:read') ? { groupId: this.groupId(), ids: ids.join(',') } : undefined;
  });
  protected readonly trackingFailed = computed(() => this.tracking.error() !== undefined);
  protected readonly stockLines = computed(() =>
    passiveStockLines(this.preview()?.lines ?? [], this.choices(), this.tracking.hasValue() ? this.tracking.value() : undefined, this.unloads()),
  );
  protected readonly stockErrors = computed<Readonly<Record<number, string>>>(() => {
    const server = Object.entries(this.failure()?.stock ?? {}).flatMap(([position, message]) => {
      const index = this.sent[Number(position)]?.index;
      return index === undefined ? [] : [[index, message] as const];
    });
    return { ...Object.fromEntries(server), ...this.entryProblems() };
  });
  protected readonly currency = computed(() => this.preview()?.invoice.currency ?? 'EUR');
  protected readonly lines = computed<MatchLine[]>(() =>
    (this.preview()?.lines ?? []).map((line) => ({ index: line.index, description: line.description, quantity: line.quantity, unit: line.unit, netTotal: line.netTotal, ambiguous: line.ambiguous })),
  );
  protected readonly search = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read')
      ? async (text) => (await this.reference.lookup(this.groupId(), 'products', { q: text, modifier: false, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }))
      : null,
  );
  protected readonly placeOptions = computed<SelectOption[]>(() => {
    const company = this.preview()?.company.id;
    return (this.placesRead.hasValue() ? this.placesRead.value() : []).filter((place) => place.companyId === company).map((place) => ({ value: place.id, label: place.name }));
  });
  protected readonly storageOptions = computed<SelectOption[]>(() =>
    (this.placeRead.hasValue() ? (this.placeRead.value().data.storages?.items ?? []) : []).flatMap((item) => (typeof item.id === 'string' && typeof item.name === 'string' && item.id !== '' ? [{ value: item.id, label: item.name }] : [])),
  );
  protected readonly ruleOptions = computed<SelectOption[]>(() =>
    (this.rulesRead.hasValue() ? this.rulesRead.value().data : []).filter((rule) => rule.type === 'load').map((rule) => ({ value: rule.id, label: rule.name })),
  );
  protected readonly canReadPlaces = computed(() => this.session.can('places:read'));
  protected readonly unloads = computed(() => this.preview()?.invoice.documentType === UNLOADING_TYPE);
  protected readonly issues = computed(() => this.preview()?.invoice.issues ?? []);
  protected readonly duplicateRoute = computed(() => {
    const id = this.preview()?.duplicate?.id;
    const kind = kindOfType('passive-invoice');
    return id === undefined || id === null || kind === null ? null : documentsRoute(this.groupId(), kind, id);
  });
  /** The supplier has to be created and the user may not create contacts: the server would refuse. */
  protected readonly cannotCreate = computed(() => {
    const match = this.preview()?.supplier.match;
    return match?.kind === 'create' && !match.canCreate;
  });
  protected readonly canRegister = computed(
    () =>
      this.preview() !== null &&
      this.preview()?.duplicate === null &&
      !this.cannotCreate() &&
      this.placeId() !== '' &&
      (!this.loadStock() || this.storageId() !== '') &&
      !this.submitting(),
  );
  protected readonly fileFailure = computed(() => (this.preview() === null ? (this.failure()?.message ?? null) : null));
  protected readonly lineErrors = computed(() => this.failure()?.lines ?? {});

  constructor() {
    effect(() => {
      if (this.open()) {
        untracked(() => this.reset());
      }
    });
    // A place or a storage that is the only one is chosen for the user.
    effect(() => {
      const options = this.placeOptions();
      if (options.length === 1 && untracked(this.placeId) === '') {
        untracked(() => this.placeId.set(options[0].value));
      }
    });
    effect(() => {
      const options = this.storageOptions();
      if (options.length === 1 && untracked(this.storageId) === '') {
        untracked(() => this.storageId.set(options[0].value));
      }
    });
  }

  protected total(value: number): string {
    return formatAmount(this.i18n, value, this.currency());
  }

  protected day(value: string): string {
    return formatDay(this.i18n, value);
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
    const problem = fileProblemKey(picked);
    this.fileProblem.set(problem);
    if (problem !== null) {
      return;
    }
    this.file.set(picked);
    this.reading.set(true);
    try {
      this.preview.set(await this.api.previewPassive(this.groupId(), picked));
    } catch (error) {
      this.failure.set(passiveFailure(this.i18n, error));
    } finally {
      this.reading.set(false);
    }
  }

  /** Back to the choice of the file. */
  protected another(): void {
    this.reset();
  }

  protected async register(): Promise<void> {
    const file = this.file();
    const preview = this.preview();
    if (file === null || preview === null || !this.canRegister()) {
      return;
    }
    this.entryProblems.set({});
    const lines = this.loadStock() ? this.stockLines() : [];
    const issues = entryIssues(lines, this.entries());
    if (Object.keys(issues).length > 0) {
      this.entryProblems.set(Object.fromEntries(Object.entries(issues).map(([line, issue]) => [line, issueText(this.i18n, issue)])));
      this.failure.set({ message: this.i18n.t('DOCUMENTS.LOTS.FIX_LINES'), fields: {}, lines: {}, stock: {}, uncertain: false });
      return;
    }
    this.sent = stockLinesBody(lines, this.entries());
    const data = this.dataToSend();
    this.submitting.set(true);
    this.failure.set(null);
    try {
      const created = await this.api.createPassive(this.groupId(), file, data, this.key.forBody({ data, name: file.name, size: file.size, modified: file.lastModified }));
      this.key.reset();
      this.open.set(false);
      this.registered.emit(created.id);
    } catch (error) {
      this.failure.set(passiveFailure(this.i18n, error));
    } finally {
      this.submitting.set(false);
    }
  }

  private dataToSend(): PassiveCreateData {
    const stock: PassiveChoices = this.loadStock()
      ? { loadStock: true, storageId: this.storageId(), ...(this.ruleId() === '' ? {} : { warehouseRuleId: this.ruleId() }), ...(this.sent.length === 0 ? {} : { lines: this.sent }) }
      : {};
    const decided = new Map<number, string | null>(Object.entries(this.choices()).map(([line, choice]) => [Number(line), choice.productId]));
    return { placeId: this.placeId(), matches: matchesOf(decided), ...stock };
  }

  private reset(): void {
    this.file.set(null);
    this.preview.set(null);
    this.reading.set(false);
    this.submitting.set(false);
    this.fileProblem.set(null);
    this.failure.set(null);
    this.entryProblems.set({});
    this.sent = [];
    this.key.reset();
  }
}
