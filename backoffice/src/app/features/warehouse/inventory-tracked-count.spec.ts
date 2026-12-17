import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeApiError } from '../../../testing/warehouse';
import { fakeLine } from '../../../testing/warehouse-inventory';
import { I18nService } from '../../core/i18n/i18n.service';
import { CountSaver } from './inventory-counts';
import { InventoryTrackedCount, trackedEntry } from './inventory-tracked-count';
import { InventoryLine, TrackedCountView } from './inventory.types';
import { ProductLot, ProductTrackingInfo } from './tracking.types';
import { TrackingApi } from './tracking-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const LOTS: ProductLot[] = [
  { id: 'l1', code: 'A1', expiry: null },
  { id: 'l2', code: 'B2', expiry: '2027-03-01' },
];

interface Options {
  tracked?: TrackedCountView;
  line?: Partial<InventoryLine>;
  permissions?: string[];
  info?: ProductTrackingInfo;
  fail?: boolean;
  blind?: boolean;
}

async function render(options: Options = {}) {
  TestBed.configureTestingModule({});
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', groupId: GROUP, permissions: options.permissions ?? ['warehouse:read', 'warehouse:write', 'products:read'] });
  const product = vi.spyOn(TestBed.inject(TrackingApi), 'product').mockImplementation(() => (options.fail === true ? Promise.reject(fakeApiError(500, 'INTERNAL_ERROR')) : Promise.resolve(options.info ?? { tracking: 'lot', lots: LOTS })));
  const saver = { setEntry: vi.fn(), flush: vi.fn().mockResolvedValue(true) };
  const fixture = TestBed.createComponent(InventoryTrackedCount);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('line', fakeLine({ ...(options.tracked === undefined ? {} : { tracked: options.tracked }), ...options.line }));
  fixture.componentRef.setInput('blind', options.blind ?? false);
  fixture.componentRef.setInput('saver', saver as unknown as CountSaver);
  fixture.componentRef.setInput('open', true);
  const view = async () => {
    for (let i = 0; i < 4; i++) {
      await Promise.resolve();
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  fixture.detectChanges();
  await view();
  const root = fixture.nativeElement as HTMLElement;
  document.body.appendChild(root);
  const controls = (label: string) =>
    [...root.querySelectorAll('label')]
      .filter((l) => l.textContent?.trim().includes(label))
      .map((l) => root.querySelector<HTMLInputElement>(`#${(l as HTMLLabelElement).htmlFor}`)!);
  const type = async (input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().includes(text))!;
  return { fixture, root, view, product, saver, controls, type, button };
}

describe('trackedEntry', () => {
  it('carries the serial numbers counted', () => {
    expect(trackedEntry('p1', { tracking: 'serial', mode: 'existing', lots: [], newLots: [], unassigned: '', serials: ['a', 'b'] })).toEqual({ productId: 'p1', countedQuantity: 2, serials: ['a', 'b'] });
  });

  it('carries the lots, the new lots with a trimmed code and expiry, and the goods with no lot', () => {
    expect(
      trackedEntry('p1', {
        tracking: 'lotExpiry',
        mode: 'existing',
        lots: [{ lotId: 'l1', quantity: '2,5' }],
        newLots: [
          { code: ' N1 ', expiry: ' 2027-05-01 ', quantity: '3' },
          { code: 'N2', expiry: '  ', quantity: 'x' },
        ],
        unassigned: '',
        serials: [],
      }),
    ).toEqual({
      productId: 'p1',
      lots: [
        { lotId: 'l1', countedQuantity: 2.5 },
        { newLot: { code: 'N1', expiry: '2027-05-01' }, countedQuantity: 3 },
        { newLot: { code: 'N2' }, countedQuantity: 0 },
      ],
      unassigned: 0,
    });
  });
});

describe('InventoryTrackedCount', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
  });

  describe('a product with lots', () => {
    const tracked: TrackedCountView = {
      tracking: 'lotExpiry',
      lots: [
        { lotId: 'l1', code: 'A1', expiry: null, expected: 5, counted: 3, difference: -2 },
        { lotId: 'l3', code: 'C3', expiry: null, expected: 1, counted: null },
        { lotId: null, code: 'NEW', expiry: '2027-05-01', counted: 2 },
      ],
      unassigned: { counted: 1 },
    };

    it('reads the lots of the product and starts from the count the line has', async () => {
      const { product, root, controls } = await render({ tracked });
      expect(product).toHaveBeenCalledWith(GROUP, fakeLine().productId);
      expect(root.querySelector('h2')?.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.DIALOG_TITLE {"name":"Birra chiara"}');
      expect(root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.LOTS_HINT');
      expect(controls('A1')[0].value).toBe('3');
      expect(controls('WAREHOUSE.LOTS.LINE.LOT_EXPIRY')[0].value).toBe('');
      expect(controls('C3')[0].value).toBe('');
      expect(root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.EXPECTED {"quantity":"5"}');
      expect(controls('WAREHOUSE.LOTS.LINE.NEW_CODE')[0].value).toBe('NEW');
      expect(controls('WAREHOUSE.LOTS.LINE.NEW_EXPIRY')[0].value).toBe('2027-05-01');
      expect(controls('WAREHOUSE.LOTS.LINE.COUNTED')[0].value).toBe('2');
      expect(controls('WAREHOUSE.LOTS.LINE.UNASSIGNED')[0].value).toBe('1');
    });

    it('saves what was typed, adding a new lot, and closes', async () => {
      const { controls, type, button, saver, fixture, view } = await render({ tracked: { tracking: 'lot', lots: [] } });
      await type(controls('A1')[0], '4,5');
      button('WAREHOUSE.LOTS.LINE.ADD_NEW_LOT').click();
      await view();
      await type(controls('WAREHOUSE.LOTS.LINE.NEW_CODE')[0], 'N9');
      await type(controls('WAREHOUSE.LOTS.LINE.NEW_EXPIRY')[0], '2027-06-01');
      await type(controls('WAREHOUSE.LOTS.LINE.COUNTED')[0], '2');
      await type(controls('WAREHOUSE.LOTS.LINE.UNASSIGNED')[0], '1');
      button('WAREHOUSE.LOTS.INVENTORY.SAVE').click();
      await view();
      expect(saver.setEntry).toHaveBeenCalledWith({
        productId: fakeLine().productId,
        lots: [
          { lotId: 'l1', countedQuantity: 4.5 },
          { newLot: { code: 'N9', expiry: '2027-06-01' }, countedQuantity: 2 },
        ],
        unassigned: 1,
      });
      expect(saver.flush).toHaveBeenCalled();
      expect(fixture.componentInstance.open()).toBe(false);
    });

    it('removes a new lot', async () => {
      const { button, view, controls } = await render({ tracked: { tracking: 'lot', lots: [{ lotId: null, code: 'NEW', expiry: null, counted: 2 }] } });
      button('WAREHOUSE.LOTS.LINE.REMOVE').click();
      await view();
      expect(controls('WAREHOUSE.LOTS.LINE.NEW_CODE')).toHaveLength(0);
    });

    it('changes only the new lot that is edited, and closes with the close button of the dialog', async () => {
      const { controls, type, view, root, fixture } = await render({
        tracked: { tracking: 'lot', lots: [{ lotId: null, code: 'N1', expiry: null, counted: 1 }, { lotId: null, code: 'N2', expiry: null, counted: 2 }] },
      });
      await type(controls('WAREHOUSE.LOTS.LINE.NEW_CODE')[1], 'N3');
      expect(controls('WAREHOUSE.LOTS.LINE.NEW_CODE').map((c) => c.value)).toEqual(['N1', 'N3']);
      root.querySelector<HTMLButtonElement>('dialog header button')!.click();
      await view();
      expect(fixture.componentInstance.open()).toBe(false);
    });

    it('says what is missing before saving, and hides the message when it opens again', async () => {
      const { button, view, saver, root, fixture } = await render({ tracked: { tracking: 'lot', lots: [] } });
      expect(root.querySelector('.error')?.textContent?.trim()).toBe('');
      button('WAREHOUSE.LOTS.INVENTORY.SAVE').click();
      await view();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      const field = root.querySelector('dialog .error:not(:empty)')!;
      expect(field.textContent).toContain('WAREHOUSE.LOTS.ISSUE.COUNTREQUIRED');
      expect(root.querySelector(`input[aria-describedby~="${field.id}"]`)!.getAttribute('aria-invalid')).toBe('true');
      expect(saver.setEntry).not.toHaveBeenCalled();
      fixture.componentInstance.open.set(false);
      await view();
      fixture.componentInstance.open.set(true);
      await view();
      expect(root.querySelector('dialog .error:not(:empty)')).toBeNull();
    });

    it('takes the count away', async () => {
      const { button, saver, fixture, view } = await render({ tracked });
      button('WAREHOUSE.LOTS.INVENTORY.CLEAR').click();
      await view();
      expect(saver.setEntry).toHaveBeenCalledWith({ productId: fakeLine().productId, countedQuantity: null });
      expect(saver.flush).toHaveBeenCalled();
      expect(fixture.componentInstance.open()).toBe(false);
    });

    it('closes without saving on cancel', async () => {
      const { button, saver, fixture, view } = await render({ tracked });
      button('COMMON.CANCEL').click();
      await view();
      expect(saver.setEntry).not.toHaveBeenCalled();
      expect(fixture.componentInstance.open()).toBe(false);
    });

    it('shows the lots of the count alone when the user cannot read the products, without reading them', async () => {
      const { product, controls } = await render({ tracked, permissions: ['warehouse:read', 'warehouse:write'] });
      expect(product).not.toHaveBeenCalled();
      expect(controls('A1')[0].value).toBe('3');
      expect(controls('B2')).toHaveLength(0);
    });

    it('says the lots could not be read, and still lets the user count the ones it lists', async () => {
      const { root, controls } = await render({ tracked, fail: true });
      expect(root.querySelector('[role="alert"]')?.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.LOTS_ERROR');
      expect(controls('A1')[0].value).toBe('3');
    });

    it('names a line without a tracked view, a name or a code, and counts it as a product with lots', async () => {
      const first = await render({ line: { name: null } });
      expect(first.root.querySelector('h2')?.textContent).toContain('"name":"P1"');
      expect(first.root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.LOTS_HINT');
      expect(first.controls('B2')[0].value).toBe('');
      TestBed.resetTestingModule();
      document.body.replaceChildren();
      const second = await render({ line: { name: null, code: null } });
      expect(second.root.querySelector('h2')?.textContent).toContain('"name":""');
    });
  });

  describe('a product with serial numbers', () => {
    it('lists the numbers counted, adds one and saves them', async () => {
      const { root, controls, type, view, button, saver, product } = await render({ tracked: { tracking: 'serial', serials: { expectedCount: 3, counted: ['a1'] } }, info: { tracking: 'serial', lots: [] } });
      expect(product).not.toHaveBeenCalled();
      expect(root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.SERIALS_HINT');
      expect(root.textContent).toContain('WAREHOUSE.LOTS.INVENTORY.SERIALS_EXPECTED {"count":3}');
      expect(root.textContent).toContain('a1');
      const field = controls('WAREHOUSE.LOTS.INVENTORY.SERIALS')[0];
      await type(field, 'b2');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await view();
      button('WAREHOUSE.LOTS.INVENTORY.SAVE').click();
      await view();
      expect(saver.setEntry).toHaveBeenCalledWith({ productId: fakeLine().productId, countedQuantity: 2, serials: ['a1', 'b2'] });
    });

    it('starts empty when the numbers were not counted, and shows no expected figure in a blind count', async () => {
      const { root } = await render({ blind: true, tracked: { tracking: 'serial', serials: { counted: null } } });
      expect(root.textContent).not.toContain('SERIALS_EXPECTED');
      expect(root.textContent).toContain('SHARED.SERIALS.COUNT {"count":0');
    });

    it('starts empty when the line has no serial view', async () => {
      const { root } = await render({ tracked: { tracking: 'serial' } });
      expect(root.textContent).toContain('SHARED.SERIALS.COUNT {"count":0');
    });
  });
});
