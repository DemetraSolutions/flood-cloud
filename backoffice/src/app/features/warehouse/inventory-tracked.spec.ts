import { TestBed } from '@angular/core/testing';
import { I18nService } from '../../core/i18n/i18n.service';
import { InventoryTracked } from './inventory-tracked';
import { TrackedCountView } from './inventory.types';

function render(tracked: TrackedCountView) {
  TestBed.configureTestingModule({});
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(InventoryTracked);
  fixture.componentRef.setInput('tracked', tracked);
  fixture.detectChanges();
  return [...(fixture.nativeElement as HTMLElement).querySelectorAll('li')].map((li) => li.textContent?.trim());
}

describe('InventoryTracked', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('says what each lot and the goods with no lot hold, counted and expected, with the signed difference', () => {
    const rows = render({
      tracking: 'lotExpiry',
      lots: [
        { lotId: 'l1', code: 'A1', expiry: '2027-01-31', expected: 5, counted: 7, difference: 2 },
        { lotId: 'l2', code: 'B2', expiry: null, expected: 4, counted: 1, difference: -3 },
        { lotId: 'l3', code: 'C3', expiry: null, expected: 4, counted: 4, difference: 0 },
        { lotId: 'l4', code: 'D4', expiry: null, expected: 4, counted: null, difference: null },
        { lotId: 'l5', code: 'E5', expiry: null, expected: 4, counted: 4 },
      ],
      unassigned: { expected: 1, counted: 3, difference: 2 },
    });
    expect(rows).toHaveLength(6);
    expect(rows[0]).toContain('WAREHOUSE.LOTS.INVENTORY.ROW {"name":"WAREHOUSE.LOTS.LINE.LOT_EXPIRY');
    expect(rows[0]).toContain('"counted":"7","expected":"5","difference":"+2"');
    expect(rows[1]).toContain('"name":"B2"');
    expect(rows[1]).toContain('"difference":"-3"');
    expect(rows[2]).toContain('"difference":"0"');
    expect(rows[3]).toContain('"counted":"—","expected":"4","difference":"—"');
    expect(rows[4]).toContain('"difference":"—"');
    expect(rows[5]).toContain('"name":"WAREHOUSE.LOTS.INVENTORY.UNASSIGNED","counted":"3","expected":"1","difference":"+2"');
  });

  it('names a lot that the confirmation creates', () => {
    const rows = render({ tracking: 'lot', lots: [{ lotId: null, code: 'NEW', expiry: null, expected: 0, counted: 2, difference: 2 }] });
    expect(rows[0]).toContain('"name":"WAREHOUSE.LOTS.INVENTORY.NEW_LOT {\\"lot\\":\\"NEW\\"}"');
  });

  it('shows only the count in a blind session', () => {
    const rows = render({ tracking: 'lot', lots: [{ lotId: 'l1', code: 'A1', expiry: null, counted: 3 }], unassigned: { counted: 1 } });
    expect(rows[0]).toBe('WAREHOUSE.LOTS.INVENTORY.ROW_BLIND {"name":"A1","counted":"3"}');
    expect(rows[1]).toBe('WAREHOUSE.LOTS.INVENTORY.ROW_BLIND {"name":"WAREHOUSE.LOTS.INVENTORY.UNASSIGNED","counted":"1"}');
  });

  it('says the serial numbers counted, expected, missing and extra', () => {
    const rows = render({ tracking: 'serial', serials: { expectedCount: 3, counted: ['a', 'b'], missing: ['c'], extra: ['d', 'e'] } });
    expect(rows).toEqual([
      'WAREHOUSE.LOTS.INVENTORY.SERIALS_COUNTED {"count":2}',
      'WAREHOUSE.LOTS.INVENTORY.SERIALS_EXPECTED {"count":3}',
      'WAREHOUSE.LOTS.INVENTORY.SERIALS_MISSING {"serials":"c"}',
      'WAREHOUSE.LOTS.INVENTORY.SERIALS_EXTRA {"serials":"d, e"}',
    ]);
  });

  it('says the serial numbers were not counted, and leaves out what the server did not send or is empty', () => {
    expect(render({ tracking: 'serial', serials: { counted: null } })).toEqual(['WAREHOUSE.LOTS.INVENTORY.SERIALS_NOT_COUNTED {}']);
    TestBed.resetTestingModule();
    expect(render({ tracking: 'serial', serials: { expectedCount: null, counted: ['a'], missing: null, extra: null } })).toEqual(['WAREHOUSE.LOTS.INVENTORY.SERIALS_COUNTED {"count":1}']);
    TestBed.resetTestingModule();
    expect(render({ tracking: 'serial', serials: { counted: ['a'], missing: [], extra: [] } })).toEqual(['WAREHOUSE.LOTS.INVENTORY.SERIALS_COUNTED {"count":1}']);
  });

  it('shows nothing for a view without lots, goods with no lot or serial numbers', () => {
    expect(render({ tracking: 'lot' })).toEqual([]);
  });
});
