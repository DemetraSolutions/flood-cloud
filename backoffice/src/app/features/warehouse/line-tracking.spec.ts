import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { fakeApiError } from '../../../testing/warehouse';
import { I18nService } from '../../core/i18n/i18n.service';
import { LineTracking } from './line-tracking';
import { initialPart, MAX_LOTS, NO_TRACKED, ProductLot, ProductTrackingInfo, TrackedKind, TrackedPart } from './tracking.types';
import { TrackingApi } from './tracking-api';

const L = 'WAREHOUSE.LOTS.LINE.';

@Component({
  imports: [LineTracking],
  template: `<fc-line-tracking
    groupId="g1"
    [productId]="productId()"
    [kind]="kind()"
    [value]="value()"
    [placeId]="placeId()"
    [storageId]="storageId()"
    [showIssue]="showIssue()"
    [serverError]="serverError()"
    (valueChange)="changed($event)"
  />`,
})
class Host {
  readonly productId = signal('p1');
  readonly kind = signal<TrackedKind>('load');
  readonly value = signal<TrackedPart>(NO_TRACKED);
  readonly placeId = signal('');
  readonly storageId = signal('');
  readonly showIssue = signal(false);
  readonly serverError = signal<string | null>(null);
  readonly emitted: TrackedPart[] = [];
  changed(part: TrackedPart): void {
    this.emitted.push(part);
    this.value.set(part);
  }
}

const LOTS: ProductLot[] = [
  { id: 'l1', code: 'A1', expiry: null },
  { id: 'l2', code: 'B2', expiry: '2027-01-31', stock: [{ placeId: 'pl', storageId: 'st', quantity: 4 }] },
  { id: 'l3', code: 'C3', expiry: null, stock: [] },
];

interface Options {
  kind?: TrackedKind;
  info?: ProductTrackingInfo;
  value?: TrackedPart;
  productId?: string;
  fail?: boolean;
  pending?: boolean;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const product = vi.spyOn(TestBed.inject(TrackingApi), 'product').mockImplementation(() =>
    options.pending ? new Promise(() => undefined) : options.fail ? Promise.reject(fakeApiError(500, 'INTERNAL_ERROR')) : Promise.resolve(options.info ?? { tracking: 'lot', lots: LOTS }),
  );
  const fixture = TestBed.createComponent(Host);
  const host = fixture.componentInstance;
  host.kind.set(options.kind ?? 'load');
  host.productId.set(options.productId ?? 'p1');
  if (options.value !== undefined) {
    host.value.set(options.value);
  }
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    for (let i = 0; i < 3; i++) {
      await Promise.resolve();
      // A read that never ends keeps the app unstable: only the DOM is refreshed then.
      if (!options.pending) {
        await fixture.whenStable();
      }
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const controls = (label: string) =>
    [...root.querySelectorAll('label')]
      .filter((l) => l.textContent?.trim() === label)
      .map((l) => root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(l as HTMLLabelElement).htmlFor}`)!);
  const set = async (control: HTMLInputElement | HTMLSelectElement, value: string) => {
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
    await view();
  };
  const buttons = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].filter((b) => b.textContent?.trim().includes(text));
  const click = async (button: HTMLButtonElement) => {
    button.click();
    await view();
  };
  const alert = () => root.querySelector('.problem[role=alert]')?.textContent?.trim() ?? null;
  const fieldError = () => root.querySelector('fieldset .error')?.textContent?.trim() || null;
  return { fixture, host, root, view, product, controls, set, buttons, click, alert, fieldError };
}

describe('LineTracking', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows nothing for a product that is not tracked', async () => {
    const { root, host } = await render({ info: { tracking: 'none', lots: [] } });
    expect(root.querySelector('fieldset')).toBeNull();
    expect(host.emitted).toEqual([]);
  });

  it('reads nothing while no product is chosen', async () => {
    const { root, product } = await render({ productId: '' });
    expect(product).not.toHaveBeenCalled();
    expect(root.querySelector('fieldset')).toBeNull();
  });

  it('says it is loading while the product is read', async () => {
    const { root } = await render({ pending: true });
    expect(root.querySelector('[role=status]')!.textContent).toContain(`${L}LOADING`);
  });

  it('says the read failed and reads again on retry', async () => {
    const { alert, buttons, click, product } = await render({ fail: true });
    expect(alert()).toBe(`${L}LOAD_ERROR`);
    expect(buttons('COMMON.RETRY')[0].closest('[role=alert]')).toBeNull();
    await click(buttons('COMMON.RETRY')[0]);
    expect(product).toHaveBeenCalledTimes(2);
  });

  it('starts the line the way its kind needs, once the tracking is known', async () => {
    const { host, root } = await render({ kind: 'load' });
    expect(host.emitted).toEqual([initialPart('load', 'lot')]);
    expect(root.querySelector('legend')!.textContent).toBe(`${L}LEGEND_LOT`);
  });

  it('does not emit when the line already has the tracking', async () => {
    const { host } = await render({ value: initialPart('unload', 'lot'), kind: 'unload' });
    expect(host.emitted).toEqual([]);
  });

  describe('load with lots', () => {
    it('offers existing and new lots', async () => {
      const { controls } = await render();
      const mode = controls(`${L}MODE`)[0] as HTMLSelectElement;
      expect([...mode.options].map((o) => o.textContent?.trim())).toEqual([`${L}MODE_LOAD_EXISTING`, `${L}MODE_LOAD_NEW`]);
    });

    it('lists the lots with their expiry and holds, and edits a row', async () => {
      const { host, controls, buttons, click, set, root } = await render({ kind: 'unload' });
      await set(controls(`${L}MODE`)[0], 'existing');
      host.placeId.set('pl');
      host.storageId.set('st');
      await click(buttons(`${L}ADD_LOT`)[0]);
      const lot = controls(`${L}LOT`)[0] as HTMLSelectElement;
      const labels = [...lot.options].map((o) => o.textContent?.trim());
      expect(labels[0]).toBe(`${L}LOT_PLACEHOLDER`);
      expect(labels[1]).toBe('A1');
      expect(labels[2]).toContain(`${L}LOT_HELD {"lot":"${L}LOT_EXPIRY`);
      expect(labels[2]).toContain('"quantity":"4"');
      expect(labels[3]).toBe(`${L}LOT_HELD {"lot":"C3","quantity":"0"}`);
      await set(lot, 'l2');
      await set(controls(`${L}QUANTITY`)[0], '2');
      expect(host.value().lots).toEqual([{ lotId: 'l2', quantity: '2' }]);
      expect(root.querySelector('.row button')!.getAttribute('aria-label')).toBe(`${L}REMOVE_LOT_NAMED {"position":1}`);
      await click(root.querySelector<HTMLButtonElement>('.row button')!);
      expect(host.value().lots).toEqual([]);
    });

    it('does not say what a lot holds while the storage is not chosen', async () => {
      const { host, controls, buttons, click, set } = await render({ kind: 'unload' });
      await set(controls(`${L}MODE`)[0], 'existing');
      await click(buttons(`${L}ADD_LOT`)[0]);
      host.placeId.set('pl');
      await set(controls(`${L}LOT`)[0], '');
      const options = [...(controls(`${L}LOT`)[0] as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(options.slice(1).every((label) => !label?.includes('LOT_HELD'))).toBe(true);
      host.storageId.set('st');
      host.placeId.set('');
      await set(controls(`${L}LOT`)[0], '');
      expect([...(controls(`${L}LOT`)[0] as HTMLSelectElement).options].some((o) => o.textContent?.includes('LOT_HELD'))).toBe(false);
    });

    it('turns a lot of unknown holds into no hold at all', async () => {
      const { host, controls, buttons, click, set } = await render({ kind: 'unload' });
      host.placeId.set('pl');
      host.storageId.set('st');
      await set(controls(`${L}MODE`)[0], 'existing');
      await click(buttons(`${L}ADD_LOT`)[0]);
      const options = [...(controls(`${L}LOT`)[0] as HTMLSelectElement).options].map((o) => o.textContent?.trim());
      expect(options).toHaveLength(4);
    });

    it('creates a new lot in a load', async () => {
      const { host, controls, set } = await render();
      await set(controls(`${L}MODE`)[0], 'new');
      expect(host.value().mode).toBe('new');
      expect(host.value().newLots).toEqual([{ code: '', expiry: '', quantity: '' }]);
      await set(controls(`${L}NEW_CODE`)[0], 'Z9');
      await set(controls(`${L}NEW_EXPIRY`)[0], '2027-05-05');
      expect(host.value().newLots[0]).toEqual({ code: 'Z9', expiry: '2027-05-05', quantity: '' });
      expect(controls(`${L}NEW_EXPIRY`)[0].required).toBe(false);
    });

    it('goes back to existing lots clearing the new ones', async () => {
      const { host, controls, set } = await render();
      await set(controls(`${L}MODE`)[0], 'new');
      await set(controls(`${L}MODE`)[0], 'existing');
      expect(host.value()).toMatchObject({ mode: 'existing', lots: [], newLots: [], unassigned: '' });
    });

    it('does not offer a correction field or a new lot button', async () => {
      const { buttons, controls } = await render();
      expect(buttons(`${L}ADD_NEW_LOT`)).toHaveLength(0);
      expect(controls(`${L}UNASSIGNED`)).toHaveLength(0);
    });

    it('stops adding at the most lots', async () => {
      const lots = Array.from({ length: MAX_LOTS }, (_, i) => ({ lotId: `l${i}`, quantity: '1' }));
      const { buttons } = await render({ value: { ...initialPart('load', 'lot'), lots } });
      expect(buttons(`${L}ADD_LOT`)[0].disabled).toBe(true);
    });
  });

  describe('unload and transfer', () => {
    it('lets the warehouse choose', async () => {
      const { root, controls } = await render({ kind: 'transfer' });
      const mode = controls(`${L}MODE`)[0] as HTMLSelectElement;
      expect([...mode.options].map((o) => o.textContent?.trim())).toEqual([`${L}MODE_UNLOAD_AUTO`, `${L}MODE_UNLOAD_EXISTING`]);
      expect(root.textContent).toContain(`${L}AUTO_HINT`);
      expect(root.textContent).not.toContain('AUTO_COUNT_HINT');
    });
  });

  describe('production', () => {
    it('names lots like a load', async () => {
      const { controls } = await render({ kind: 'production' });
      expect((controls(`${L}MODE`)[0] as HTMLSelectElement).value).toBe('existing');
    });
  });

  describe('adjust', () => {
    const ADJUST = (tracking: 'lot' | 'lotExpiry' = 'lot') => ({ ...initialPart('adjust', tracking), mode: 'existing' as const });

    it('offers the count modes and says what automatic means', async () => {
      const { root, controls } = await render({ kind: 'adjust' });
      const mode = controls(`${L}MODE`)[0] as HTMLSelectElement;
      expect([...mode.options].map((o) => o.textContent?.trim())).toEqual([`${L}MODE_ADJUST_AUTO`, `${L}MODE_ADJUST_EXISTING`]);
      expect(root.textContent).toContain(`${L}AUTO_COUNT_HINT`);
    });

    it('counts lots, new lots and the goods with no lot', async () => {
      const { host, controls, buttons, click, set, root } = await render({ kind: 'adjust', value: ADJUST('lotExpiry'), info: { tracking: 'lotExpiry', lots: LOTS } });
      const warning = root.querySelector('.warning')!;
      expect(warning.textContent).toContain(`${L}COUNT_HINT`);
      expect(warning.querySelector('fc-icon')).not.toBeNull();
      await click(buttons(`${L}ADD_LOT`)[0]);
      await set(controls(`${L}COUNTED`)[0], '5');
      await click(buttons(`${L}ADD_NEW_LOT`)[0]);
      expect(controls(`${L}NEW_EXPIRY`)[0].required).toBe(true);
      await set(controls(`${L}NEW_CODE`)[0], 'N1');
      await set(controls(`${L}NEW_EXPIRY`)[0], '2027-02-02');
      await set(controls(`${L}COUNTED`)[1], '3');
      await set(controls(`${L}UNASSIGNED`)[0], '1');
      expect(host.value()).toMatchObject({ lots: [{ lotId: '', quantity: '5' }], newLots: [{ code: 'N1', expiry: '2027-02-02', quantity: '3' }], unassigned: '1' });
      const removers = buttons(`${L}REMOVE`);
      expect(removers[1].getAttribute('aria-label')).toBe(`${L}REMOVE_LOT_NAMED {"position":2}`);
      await click(removers[1]);
      expect(host.value().newLots).toEqual([]);
    });

    it('edits only the row that changes', async () => {
      const value: TrackedPart = {
        ...ADJUST(),
        lots: [{ lotId: 'l1', quantity: '1' }, { lotId: 'l2', quantity: '2' }],
        newLots: [{ code: 'n1', expiry: '', quantity: '1' }, { code: 'n2', expiry: '', quantity: '2' }],
      };
      const { host, controls, set } = await render({ kind: 'adjust', value });
      await set(controls(`${L}LOT`)[1], 'l3');
      await set(controls(`${L}COUNTED`)[1], '7');
      await set(controls(`${L}NEW_CODE`)[1], 'n9');
      expect(host.value().lots).toEqual([{ lotId: 'l1', quantity: '1' }, { lotId: 'l3', quantity: '7' }]);
      expect(host.value().newLots.map((lot) => lot.code)).toEqual(['n1', 'n9']);
    });

    it('stops adding at the most lots counting the new ones too', async () => {
      const newLots = Array.from({ length: MAX_LOTS }, (_, i) => ({ code: `c${i}`, expiry: '', quantity: '1' }));
      const { buttons } = await render({ kind: 'adjust', value: { ...ADJUST(), newLots } });
      expect(buttons(`${L}ADD_LOT`)[0].disabled).toBe(true);
      expect(buttons(`${L}ADD_NEW_LOT`)[0].disabled).toBe(true);
    });
  });

  describe('serial numbers', () => {
    const info: ProductTrackingInfo = { tracking: 'serial', lots: [] };

    it('collects the numbers and emits the new list', async () => {
      const { host, root, view } = await render({ info, kind: 'load' });
      expect(root.querySelector('legend')!.textContent).toBe(`${L}LEGEND_SERIAL`);
      expect(root.textContent).toContain('SHARED.SERIALS.HINT');
      expect(root.textContent).not.toContain(`${L}SERIALS_COUNT_HINT`);
      const input = root.querySelector<HTMLInputElement>('fc-serial-list input')!;
      input.value = 'SN1';
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await view();
      expect(host.value().serials).toEqual(['SN1']);
    });

    it('explains the count of a correction', async () => {
      const { root } = await render({ info, kind: 'adjust' });
      expect(root.textContent).toContain(`${L}SERIALS_COUNT_HINT`);
    });
  });

  describe('problems', () => {
    it('shows none until the user tried to save', async () => {
      const { fieldError } = await render();
      expect(fieldError()).toBeNull();
    });

    it('links the problem of the line to the field once the user tried to save', async () => {
      const { host, view, fieldError, alert, root } = await render();
      host.showIssue.set(true);
      await view();
      expect(fieldError()).toBe('WAREHOUSE.LOTS.ISSUE.LOTREQUIRED');
      const select = root.querySelector('fieldset select')!;
      expect(select.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector(`#${select.getAttribute('aria-describedby')}`)!.textContent).toContain('WAREHOUSE.LOTS.ISSUE.LOTREQUIRED');
      expect(alert()).toBeNull();
    });

    it('links the problem of serial numbers to the list', async () => {
      const { host, view, root } = await render({ info: { tracking: 'serial', lots: [] }, kind: 'load' });
      host.serverError.set('Matricola già presente');
      await view();
      expect(root.querySelector('fc-serial-list input')!.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector('fc-serial-list .error')!.textContent).toContain('Matricola già presente');
    });

    it('shows nothing when the line is fine', async () => {
      const { host, view, fieldError } = await render({ kind: 'unload', value: initialPart('unload', 'lot'), info: { tracking: 'lot', lots: LOTS } });
      host.showIssue.set(true);
      await view();
      expect(fieldError()).toBeNull();
    });

    it('shows what the server refused, with or without the line problem', async () => {
      const { host, view, fieldError } = await render();
      host.serverError.set('Lotto esaurito');
      await view();
      expect(fieldError()).toBe('Lotto esaurito');
      host.showIssue.set(true);
      await view();
      expect(fieldError()).toBe('Lotto esaurito');
    });
  });
});
