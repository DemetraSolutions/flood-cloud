import { Component, computed, effect, inject, input, output, resource, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t-pipe';
import { Button } from '../../shared/ui/button/button';
import { Icon } from '../../shared/ui/icon/icon';
import { SerialList } from '../../shared/ui/serial-list/serial-list';
import { Select, SelectOption } from '../../shared/ui/select/select';
import { TextField } from '../../shared/ui/text-field/text-field';
import { formatDay, formatQuantity } from '../documents/documents-format';
import { initialPart, isLotTracking, LotShare, MAX_LOTS, NewLotShare, ProductLot, TrackedKind, TrackedMode, TrackedPart, trackedIssue } from './tracking.types';
import { TrackingApi } from './tracking-api';

/**
 * What the line of a movement asks for a product that is tracked (D-42), read from the product when it is chosen: for a
 * product with lots, which lot the goods are of (an existing lot with its quantity, a new lot a load creates, or in an
 * unload and in a correction by total no choice at all: the warehouse takes the lots that expire first), for a product with
 * serial numbers the list of the numbers, entered one at a time (scanner friendly). For a correction by lot the user counts
 * each lot, the new lots and the goods with no lot. The quantity of the line then comes from the lots or the numbers.
 * Nothing is shown for a product that is not tracked. The component keeps no copy of the line: it shows `value` and says
 * the new one in `valueChange`.
 */
@Component({
  selector: 'fc-line-tracking',
  imports: [Button, Icon, Select, SerialList, TextField, TPipe],
  templateUrl: './line-tracking.html',
  styleUrl: './line-tracking.css',
})
export class LineTracking {
  private readonly api = inject(TrackingApi);
  private readonly i18n = inject(I18nService);

  readonly groupId = input.required<string>();
  readonly productId = input.required<string>();
  readonly kind = input.required<TrackedKind>();
  /** What the line carries now. */
  readonly value = input.required<TrackedPart>();
  /** The store and the storage the goods leave or are counted in (to show what each lot holds), empty while not chosen. */
  readonly placeId = input('');
  readonly storageId = input('');
  /** The problem of the lots or numbers is shown (the user tried to save). */
  readonly showIssue = input(false);
  /** What the server refused for the lots or the numbers of this line, `null` for nothing. */
  readonly serverError = input<string | null>(null);

  /** The new content of the line. */
  readonly valueChange = output<TrackedPart>();

  private readonly read = resource({
    params: () => (this.productId() === '' ? undefined : { group: this.groupId(), product: this.productId() }),
    loader: ({ params }) => this.api.product(params.group, params.product),
  });
  protected readonly failed = computed(() => this.read.status() === 'error');
  protected readonly loading = computed(() => this.read.isLoading());
  protected readonly lots = computed<readonly ProductLot[]>(() => (this.read.hasValue() ? this.read.value().lots : []));

  protected readonly lotTracked = computed(() => isLotTracking(this.value().tracking));
  protected readonly counting = computed(() => this.kind() === 'adjust');
  protected readonly legend = computed(() => this.i18n.t(`WAREHOUSE.LOTS.LINE.LEGEND_${this.value().tracking.toUpperCase()}`));
  protected readonly quantityLabel = computed(() => this.i18n.t(this.counting() ? 'WAREHOUSE.LOTS.LINE.COUNTED' : 'WAREHOUSE.LOTS.LINE.QUANTITY'));
  protected readonly modeOptions = computed<SelectOption[]>(() => {
    const group = this.kind() === 'load' || this.kind() === 'production' ? 'LOAD' : this.counting() ? 'ADJUST' : 'UNLOAD';
    const modes: readonly TrackedMode[] = group === 'LOAD' ? ['existing', 'new'] : ['auto', 'existing'];
    return modes.map((mode) => ({ value: mode, label: this.i18n.t(`WAREHOUSE.LOTS.LINE.MODE_${group}_${mode.toUpperCase()}`) }));
  });
  protected readonly lotOptions = computed<SelectOption[]>(() =>
    this.lots().map((lot) => {
      const held = this.heldBy(lot);
      const base = lot.expiry === null ? lot.code : this.i18n.t('WAREHOUSE.LOTS.LINE.LOT_EXPIRY', { code: lot.code, expiry: formatDay(this.i18n, lot.expiry) });
      return { value: lot.id, label: held === null ? base : this.i18n.t('WAREHOUSE.LOTS.LINE.LOT_HELD', { lot: base, quantity: formatQuantity(this.i18n, held) }) };
    }),
  );
  protected readonly issue = computed(() => trackedIssue(this.value(), this.kind()));
  /** The sentence of the problem, shown once the user tried to save, or when the server refused. */
  protected readonly problem = computed(() => {
    const server = this.serverError();
    const issue = this.issue();
    return server ?? (this.showIssue() && issue !== undefined ? this.i18n.t(`WAREHOUSE.LOTS.ISSUE.${issue.toUpperCase()}`) : null);
  });
  protected readonly canAddLot = computed(() => this.value().lots.length + this.value().newLots.length < MAX_LOTS);

  constructor() {
    // The tracking of the product arrives after the product is chosen: the line starts the way its kind needs.
    effect(() => {
      const info = this.read.hasValue() ? this.read.value() : null;
      const kind = this.kind();
      untracked(() => {
        if (info !== null && info.tracking !== this.value().tracking) {
          this.valueChange.emit(initialPart(kind, info.tracking));
        }
      });
    });
  }

  private heldBy(lot: ProductLot): number | null {
    const place = this.placeId();
    const storage = this.storageId();
    return place === '' || storage === '' ? null : (lot.stock?.find((stock) => stock.placeId === place && stock.storageId === storage)?.quantity ?? (lot.stock === undefined ? null : 0));
  }

  protected onMode(mode: string): void {
    const part = this.value();
    const next = mode as TrackedMode;
    this.valueChange.emit({ ...part, mode: next, lots: [], newLots: next === 'new' ? [{ code: '', expiry: '', quantity: '' }] : [], unassigned: '' });
  }

  // ---- Lots already there ------------------------------------------------------------------------

  protected addLot(): void {
    this.valueChange.emit({ ...this.value(), lots: [...this.value().lots, { lotId: '', quantity: '' }] });
  }

  protected setLot(index: number, lotId: string): void {
    this.valueChange.emit({ ...this.value(), lots: this.value().lots.map((lot, at): LotShare => (at === index ? { ...lot, lotId } : lot)) });
  }

  protected setLotQuantity(index: number, quantity: string): void {
    this.valueChange.emit({ ...this.value(), lots: this.value().lots.map((lot, at): LotShare => (at === index ? { ...lot, quantity } : lot)) });
  }

  protected removeLot(index: number): void {
    this.valueChange.emit({ ...this.value(), lots: this.value().lots.filter((_, at) => at !== index) });
  }

  // ---- Lots to create ----------------------------------------------------------------------------

  protected addNewLot(): void {
    this.valueChange.emit({ ...this.value(), newLots: [...this.value().newLots, { code: '', expiry: '', quantity: '' }] });
  }

  protected setNewLot(index: number, change: Partial<NewLotShare>): void {
    this.valueChange.emit({ ...this.value(), newLots: this.value().newLots.map((lot, at): NewLotShare => (at === index ? { ...lot, ...change } : lot)) });
  }

  protected removeNewLot(index: number): void {
    this.valueChange.emit({ ...this.value(), newLots: this.value().newLots.filter((_, at) => at !== index) });
  }

  protected setUnassigned(unassigned: string): void {
    this.valueChange.emit({ ...this.value(), unassigned });
  }

  // ---- Serial numbers ----------------------------------------------------------------------------

  protected setSerials(serials: readonly string[]): void {
    this.valueChange.emit({ ...this.value(), serials });
  }

  protected retry(): void {
    this.read.reload();
  }
}
