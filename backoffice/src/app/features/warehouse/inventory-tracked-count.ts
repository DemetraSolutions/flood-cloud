import { Component, computed, inject, input, linkedSignal, model, resource } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { SessionService } from '../../core/session/session.service';
import { Button } from '../../shared/ui/button/button';
import { QuickHelpButton } from '../../shared/ui/quick-help/quick-help';
import { Dialog } from '../../shared/ui/dialog/dialog';
import { SerialList } from '../../shared/ui/serial-list/serial-list';
import { TextField } from '../../shared/ui/text-field/text-field';
import { formatDay, formatQuantity } from '../documents/documents-format';
import { parseDecimal } from '../documents/editor/editor-model';
import { CountSaver } from './inventory-counts';
import { CountEntry, InventoryLine, productName } from './inventory.types';
import { NewLotShare, ProductLot, TrackedPart, trackedIssue } from './tracking.types';
import { TrackingApi } from './tracking-api';

/** What the dialog keeps while it is open. */
interface Draft {
  /** The text typed for each lot already there, by lot. */
  readonly counts: Readonly<Record<string, string>>;
  readonly newLots: readonly NewLotShare[];
  readonly unassigned: string;
  readonly serials: readonly string[];
}

/**
 * The count of one product tracked by lot or serial number in an inventory (D-42), as the request carries it.
 *
 * @param productId The product.
 * @param part The lots (with the count typed for each) and the serial numbers.
 */
export function trackedEntry(productId: string, part: TrackedPart): CountEntry {
  if (part.tracking === 'serial') {
    return { productId, countedQuantity: part.serials.length, serials: [...part.serials] };
  }
  const number = (text: string): number => parseDecimal(text) ?? 0;
  return {
    productId,
    lots: [
      ...part.lots.map((lot) => ({ lotId: lot.lotId, countedQuantity: number(lot.quantity) })),
      ...part.newLots.map((lot) => ({ newLot: { code: lot.code.trim().normalize('NFC'), ...(lot.expiry.trim() === '' ? {} : { expiry: lot.expiry.trim() }) }, countedQuantity: number(lot.quantity) })),
    ],
    unassigned: number(part.unassigned),
  };
}

/**
 * The dialog where a product with lots or serial numbers is counted (D-42): for a product with lots every lot of the product
 * with a field for what was counted (a lot left empty counts zero), the lots found that are not yet in the system (code and
 * expiry) and what was counted with no lot; for a product with serial numbers the list of the numbers counted, entered one at
 * a time. In a blind count it shows no stock and no expected figure. Saving adds the count to the ones being saved; the
 * count by lot is the whole truth about the product.
 */
@Component({
  selector: 'fc-inventory-tracked-count',
  imports: [Button, Dialog, QuickHelpButton, SerialList, TextField, TPipe],
  templateUrl: './inventory-tracked-count.html',
  styleUrl: './inventory-tracked-count.css',
})
export class InventoryTrackedCount {
  private readonly api = inject(TrackingApi);
  private readonly session = inject(SessionService);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  /** The line of the product (it must carry `tracked`). */
  readonly line = input.required<InventoryLine>();
  /** A blind count shows no stock. */
  readonly blind = input.required<boolean>();
  /** Saves the count. */
  readonly saver = input.required<CountSaver>();
  /** Whether the dialog is open (two-way). */
  readonly open = model(false);

  protected readonly tracking = computed(() => this.line().tracked?.tracking ?? 'lot');
  protected readonly isSerial = computed(() => this.tracking() === 'serial');
  protected readonly title = computed(() => this.i18n.t('WAREHOUSE.LOTS.INVENTORY.DIALOG_TITLE', { name: productName(this.line().name, this.i18n.language()) ?? this.line().code ?? '' }));

  /** The lots of the product, read once the dialog opens (only for who reads the products). */
  private readonly read = resource({
    params: () => (this.open() && !this.isSerial() && this.session.can('products:read') ? { group: this.groupId(), product: this.line().productId } : undefined),
    loader: ({ params }) => this.api.product(params.group, params.product),
  });
  protected readonly readFailed = computed(() => this.read.status() === 'error');
  /** Every lot the user can count: the ones of the product, or at least the ones the count already lists. */
  protected readonly lots = computed<readonly ProductLot[]>(() => {
    const known = new Map<string, ProductLot>();
    for (const lot of this.line().tracked?.lots ?? []) {
      if (lot.lotId !== null) {
        known.set(lot.lotId, { id: lot.lotId, code: lot.code, expiry: lot.expiry });
      }
    }
    for (const lot of this.read.hasValue() ? this.read.value().lots : []) {
      known.set(lot.id, lot);
    }
    return [...known.values()];
  });

  /** What was typed: it starts from the count the line already has each time the dialog opens. */
  protected readonly draft = linkedSignal<{ open: boolean; line: InventoryLine }, Draft>({
    source: () => ({ open: this.open(), line: this.line() }),
    computation: ({ line }) => {
      const view = line.tracked;
      const text = (value: number | null | undefined): string => (value === null || value === undefined ? '' : String(value).replace('.', ','));
      return {
        counts: Object.fromEntries((view?.lots ?? []).flatMap((lot) => (lot.lotId === null || lot.counted === null ? [] : [[lot.lotId, text(lot.counted)]]))),
        newLots: (view?.lots ?? []).filter((lot) => lot.lotId === null).map((lot) => ({ code: lot.code, expiry: lot.expiry ?? '', quantity: text(lot.counted) })),
        unassigned: text(view?.unassigned?.counted),
        serials: view?.serials?.counted ?? [],
      };
    },
  });

  /** What the count says now, in the form the checks and the request use. */
  protected readonly part = computed<TrackedPart>(() => {
    const draft = this.draft();
    return {
      tracking: this.tracking(),
      mode: 'existing',
      lots: Object.entries(draft.counts).filter(([, quantity]) => quantity.trim() !== '').map(([lotId, quantity]) => ({ lotId, quantity })),
      newLots: draft.newLots,
      unassigned: draft.unassigned,
      serials: draft.serials,
    };
  });
  protected readonly issue = computed(() => {
    const issue = trackedIssue(this.part(), 'adjust');
    return issue === undefined ? null : this.i18n.t(`WAREHOUSE.LOTS.ISSUE.${issue.toUpperCase()}`);
  });
  protected readonly expectedCount = computed(() => this.line().tracked?.serials?.expectedCount ?? null);
  protected readonly lotLabel = (lot: ProductLot): string => (lot.expiry === null ? lot.code : this.i18n.t('WAREHOUSE.LOTS.LINE.LOT_EXPIRY', { code: lot.code, expiry: formatDay(this.i18n, lot.expiry) }));

  /** The stock a lot held (not in a blind count), as text for the label of its field. */
  protected expectedText(lot: ProductLot): string | null {
    const found = this.line().tracked?.lots?.find((candidate) => candidate.lotId === lot.id);
    return found?.expected === undefined ? null : this.i18n.t('WAREHOUSE.LOTS.INVENTORY.EXPECTED', { quantity: formatQuantity(this.i18n, found.expected) });
  }

  protected countOf(lot: ProductLot): string {
    return this.draft().counts[lot.id] ?? '';
  }

  protected setCount(lot: ProductLot, text: string): void {
    this.draft.update((draft) => ({ ...draft, counts: { ...draft.counts, [lot.id]: text } }));
  }

  protected addNewLot(): void {
    this.draft.update((draft) => ({ ...draft, newLots: [...draft.newLots, { code: '', expiry: '', quantity: '' }] }));
  }

  protected setNewLot(index: number, change: Partial<NewLotShare>): void {
    this.draft.update((draft) => ({ ...draft, newLots: draft.newLots.map((lot, at) => (at === index ? { ...lot, ...change } : lot)) }));
  }

  protected removeNewLot(index: number): void {
    this.draft.update((draft) => ({ ...draft, newLots: draft.newLots.filter((_, at) => at !== index) }));
  }

  protected setUnassigned(text: string): void {
    this.draft.update((draft) => ({ ...draft, unassigned: text }));
  }

  protected setSerials(serials: readonly string[]): void {
    this.draft.update((draft) => ({ ...draft, serials }));
  }

  protected readonly showIssue = linkedSignal<boolean, boolean>({ source: this.open, computation: () => false });

  protected save(): void {
    if (this.issue() !== null) {
      this.showIssue.set(true);
      return;
    }
    this.saver().setEntry(trackedEntry(this.line().productId, this.part()));
    void this.saver().flush();
    this.open.set(false);
  }

  /** Takes the count of the product away. */
  protected clear(): void {
    this.saver().setEntry({ productId: this.line().productId, countedQuantity: null });
    void this.saver().flush();
    this.open.set(false);
  }
}
