import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, linkedSignal, model, output, signal, untracked } from '@angular/core';
import { ApiData } from '../../core/api/api.types';
import { GroupFeatures } from '../../core/groups/group-features';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { ReferenceApi } from '../../core/reference/reference-api';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { Checkbox } from '../../shared/ui/checkbox/checkbox';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { FormError } from '../../shared/ui/form-error/form-error';
import { SearchOption } from '../../shared/ui/search-combobox/search-combobox';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { DocumentsApi } from './documents-api';
import { DASH } from './documents-format';
import { issueText } from './editor/editor-errors';
import { LineStock } from './line-stock';
import { entryIssues, passiveStockLines, StockEntries, StockLineBody, stockLinesBody } from './line-stock.model';
import { trackedProductsRead } from './line-stock.read';
import { actionFailure } from './documents-labels';
import { DocumentDetail } from './documents.types';
import { PassiveFailure, passiveFailure } from './passive-errors';
import { MatchChoices, MatchLine, PassiveMatches } from './passive-matches';
import { matchesOf, PassiveChoices } from './passive.types';

/**
 * The change of the matches (and of the stock) of a registered passive invoice. It starts from the
 * choices stored on the document, lets the user confirm, change or clear each one, and sends the
 * whole set with the version of the document in `If-Match` (the lines left out become free). After
 * a `412` or a `409` it asks the page to read the document again and waits for it, so a retry never
 * carries an old version.
 */
@Component({
  selector: 'fc-passive-edit-dialog',
  imports: [Button, Checkbox, Dialog, FormError, LineStock, PassiveMatches, Select, TPipe],
  templateUrl: './passive-edit-dialog.html',
  styleUrl: './passive-edit-dialog.css',
})
export class PassiveEditDialog {
  private readonly api = inject(DocumentsApi);
  private readonly reference = inject(ReferenceApi);
  private readonly session = inject(SessionService);
  private readonly features = inject(GroupFeatures);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly document = input.required<DocumentDetail>();
  /** The version of the document read (`ETag` of the detail). */
  readonly etag = input.required<string | null>();
  /** The page is reading the document. */
  readonly refreshing = input.required<boolean>();
  /** The currency of the amounts. */
  readonly currency = input.required<string>();
  /** Names of the products already matched, by id. */
  readonly productNames = input<Readonly<Record<string, string>>>({});
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);
  /** The change was saved. */
  readonly done = output<void>();
  /** The document has to be read again. */
  readonly reread = output<void>();

  protected readonly busy = signal(false);
  protected readonly failure = signal<PassiveFailure | null>(null);
  protected readonly waiting = signal(false);
  private sawRefresh = false;
  protected readonly blocked = computed(() => this.busy() || this.waiting());

  protected readonly choices = linkedSignal<DocumentDetail, MatchChoices>({
    source: this.document,
    computation: (detail) =>
      Object.fromEntries(
        (detail.passive?.matches ?? []).flatMap((match) =>
          match.productId === null ? [] : [[match.line, { productId: match.productId, name: this.productNames()[match.productId] ?? DASH, by: match.by }]],
        ),
      ),
  });
  protected readonly loadStock = linkedSignal<DocumentDetail, boolean>({ source: this.document, computation: (detail) => detail.passive?.stockLoaded === true });
  protected readonly storageId = linkedSignal<DocumentDetail, string>({ source: this.document, computation: () => '' });
  protected readonly ruleId = linkedSignal<DocumentDetail, string>({ source: this.document, computation: () => '' });

  /** The lot or the serial numbers typed for the lines of tracked products; a change of the matches or of the document starts them again. */
  protected readonly entries = linkedSignal<MatchChoices, StockEntries>({ source: this.choices, computation: () => ({}) });
  private readonly entryProblems = signal<Readonly<Record<number, string>>>({});
  private sent: readonly StockLineBody[] = [];
  private readonly tracking = trackedProductsRead(() => {
    const ids = [...new Set(Object.values(this.choices()).map((choice) => choice.productId))].sort();
    return this.open() && this.warehouse() && this.loadStock() && ids.length > 0 && this.features.enabledFor(this.groupId(), 'stockTracking') && this.session.can('products:read')
      ? { groupId: this.groupId(), ids: ids.join(',') }
      : undefined;
  });
  protected readonly trackingFailed = computed(() => this.tracking.error() !== undefined);
  protected readonly unloads = computed(() => this.document().documentType === 'TD04');
  protected readonly stockLines = computed(() =>
    passiveStockLines(
      this.document().lines.map((line) => ({ index: line.index, description: line.name ?? line.code ?? '', quantity: line.quantity })),
      this.choices(),
      this.tracking.hasValue() ? this.tracking.value() : undefined,
      this.unloads(),
    ),
  );
  protected readonly stockErrors = computed<Readonly<Record<number, string>>>(() => {
    const server = Object.entries(this.failure()?.stock ?? {}).flatMap(([position, message]) => {
      const index = this.sent[Number(position)]?.index;
      return index === undefined ? [] : [[index, message] as const];
    });
    return { ...Object.fromEntries(server), ...this.entryProblems() };
  });
  protected readonly lines = computed<MatchLine[]>(() =>
    this.document().lines.map((line) => ({ index: line.index, description: line.name ?? line.code ?? '', quantity: line.quantity, unit: null, netTotal: line.netTotal, ambiguous: false })),
  );
  protected readonly search = computed<((text: string) => Promise<readonly SearchOption[]>) | null>(() =>
    this.session.can('products:read')
      ? async (text) => (await this.reference.lookup(this.groupId(), 'products', { q: text, modifier: false, limit: 25 })).data.map((item) => ({ value: item.id, label: item.name }))
      : null,
  );
  protected readonly warehouse = computed(() => this.features.enabled('warehouse'));
  protected readonly canReadPlaces = computed(() => this.session.can('places:read'));
  private readonly placeRead = httpResource<ApiData<{ storages?: { items?: readonly { id?: unknown; name?: unknown }[] } | null }>>(() => {
    const placeId = this.document().placeId;
    return this.open() && this.warehouse() && this.loadStock() && placeId !== null && this.canReadPlaces()
      ? `/v1/groups/${encodeURIComponent(this.groupId())}/places/${encodeURIComponent(placeId)}`
      : undefined;
  });
  private readonly rulesRead = httpResource<{ data: readonly { id: string; name: string; type: string | null }[] }>(() =>
    this.open() && this.warehouse() && this.loadStock() && this.session.can('groups:read') ? `/v1/groups/${encodeURIComponent(this.groupId())}/warehouse-rules` : undefined,
  );
  protected readonly storageOptions = computed<SelectOption[]>(() =>
    (this.placeRead.hasValue() ? (this.placeRead.value().data.storages?.items ?? []) : []).flatMap((item) => (typeof item.id === 'string' && typeof item.name === 'string' && item.id !== '' ? [{ value: item.id, label: item.name }] : [])),
  );
  protected readonly ruleOptions = computed<SelectOption[]>(() =>
    (this.rulesRead.hasValue() ? this.rulesRead.value().data : []).filter((rule) => rule.type === 'load').map((rule) => ({ value: rule.id, label: rule.name })),
  );
  protected readonly canSave = computed(() => !this.blocked() && (!this.loadStock() || this.storageId() !== ''));
  protected readonly lineErrors = computed(() => this.failure()?.lines ?? {});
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
        if (refreshing) {
          this.sawRefresh = true;
        } else if (this.sawRefresh) {
          this.sawRefresh = false;
          this.waiting.set(false);
        }
      });
    });
    effect(() => {
      const options = this.storageOptions();
      if (options.length === 1 && untracked(this.storageId) === '') {
        untracked(() => this.storageId.set(options[0].value));
      }
    });
  }

  protected async save(): Promise<void> {
    if (!this.canSave()) {
      return;
    }
    this.entryProblems.set({});
    const lines = this.warehouse() && this.loadStock() ? this.stockLines() : [];
    const issues = entryIssues(lines, this.entries());
    if (Object.keys(issues).length > 0) {
      this.entryProblems.set(Object.fromEntries(Object.entries(issues).map(([line, issue]) => [line, issueText(this.i18n, issue)])));
      this.failure.set({ message: this.i18n.t('DOCUMENTS.LOTS.FIX_LINES'), fields: {}, lines: {}, stock: {}, uncertain: false });
      return;
    }
    this.sent = stockLinesBody(lines, this.entries());
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.api.updatePassive(this.groupId(), this.document().id, this.etag(), this.choicesToSend());
      this.open.set(false);
      this.done.emit();
    } catch (error) {
      const failure = passiveFailure(this.i18n, error);
      this.failure.set(failure);
      if (Object.keys(failure.stock).length === 0 && actionFailure(this.i18n, error).reread) {
        this.sawRefresh = this.refreshing();
        this.waiting.set(true);
        this.reread.emit();
      }
    } finally {
      this.busy.set(false);
    }
  }

  private choicesToSend(): PassiveChoices {
    const decided = new Map<number, string | null>(this.document().lines.map((line) => [line.index, this.choices()[line.index]?.productId ?? null]));
    const stock: PassiveChoices = this.warehouse() && this.loadStock()
      ? { loadStock: true, storageId: this.storageId(), ...(this.ruleId() === '' ? {} : { warehouseRuleId: this.ruleId() }), ...(this.sent.length === 0 ? {} : { lines: this.sent }) }
      : this.warehouse() && this.document().passive?.stockLoaded === true
        ? { loadStock: false }
        : {};
    return { matches: matchesOf(decided), ...stock };
  }

  private begin(): void {
    this.entryProblems.set({});
    this.sent = [];
    this.busy.set(false);
    this.failure.set(null);
    this.waiting.set(false);
    this.sawRefresh = false;
  }
}
