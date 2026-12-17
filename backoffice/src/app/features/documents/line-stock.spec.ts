import { TestBed } from '@angular/core/testing';
import { echoTranslations } from '../../../testing/document-editor';
import { LineStock } from './line-stock';
import { NEW_LOT, StockEntries, StockLine } from './line-stock.model';

const LOT: StockLine = { index: 0, name: 'Latte', quantity: 4, tracking: { tracking: 'lot', lots: [{ id: 'l1', code: 'A', expiry: null }] } };
const EXPIRY: StockLine = { index: 1, name: 'Yogurt', quantity: 2, tracking: { tracking: 'lotExpiry', lots: [] } };
const SERIAL: StockLine = { index: 2, name: 'Telefono', quantity: 2, tracking: { tracking: 'serial', lots: [] } };

function render(lines: StockLine[], entries: StockEntries = {}, errors: Record<number, string> = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture = TestBed.createComponent(LineStock);
  fixture.componentRef.setInput('lines', lines);
  fixture.componentRef.setInput('entries', entries);
  fixture.componentRef.setInput('errors', errors);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const changes: StockEntries[] = [];
  fixture.componentInstance.entries.subscribe((value) => changes.push(value));
  const field = <T extends HTMLElement>(label: string) => {
    const element = [...root.querySelectorAll('label')].find((candidate) => candidate.textContent?.trim() === label) as HTMLLabelElement;
    return root.querySelector<T>(`#${element.htmlFor}`)!;
  };
  const type = (label: string, value: string) => {
    const control = field<HTMLInputElement | HTMLTextAreaElement>(label);
    control.value = value;
    control.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const choose = (label: string, value: string) => {
    const control = field<HTMLSelectElement>(label);
    control.value = value;
    control.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  };
  return { fixture, root, changes, type, choose, field };
}

describe('LineStock', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists the lots of a line and the choice of a new one, and asks for nothing until a lot is chosen', () => {
    const { root, field } = render([LOT]);
    expect(root.querySelector('strong')?.textContent).toContain('DOCUMENTS.LOTS.LINE {"position":1,"name":"Latte"');
    expect([...field<HTMLSelectElement>('DOCUMENTS.LOTS.LOT').options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.LOTS.CHOOSE', 'A', 'DOCUMENTS.LOTS.NEW_LOT']);
    expect(root.querySelectorAll('input').length).toBe(0);
  });

  it('asks how much goes to an existing lot', () => {
    const { choose, type, changes, field } = render([LOT]);
    choose('DOCUMENTS.LOTS.LOT', 'l1');
    expect(field<HTMLInputElement>('DOCUMENTS.LOTS.LOT_QUANTITY').value).toBe('4');
    type('DOCUMENTS.LOTS.LOT_QUANTITY', '3');
    expect(changes.at(-1)?.[0]).toMatchObject({ choice: 'l1', quantity: '3' });
  });

  it('asks for the code of a new lot and its expiry, required when the product needs it', () => {
    const plain = render([LOT]);
    plain.choose('DOCUMENTS.LOTS.LOT', NEW_LOT);
    plain.type('DOCUMENTS.LOTS.NEW_CODE', 'N1');
    plain.type('DOCUMENTS.LOTS.NEW_EXPIRY', '2027-03-01');
    expect(plain.changes.at(-1)?.[0]).toMatchObject({ choice: NEW_LOT, code: 'N1', expiry: '2027-03-01' });
    TestBed.resetTestingModule();
    const needed = render([EXPIRY], { 1: { choice: NEW_LOT, quantity: '2', code: '', expiry: '', serials: [] } });
    expect(needed.root.textContent).toContain('DOCUMENTS.LOTS.NEW_EXPIRY_REQUIRED');
  });

  it('lets a goods that leave the warehouse use the automatic choice, without a new lot', () => {
    const { field } = render([{ ...LOT, unload: true }]);
    expect([...field<HTMLSelectElement>('DOCUMENTS.LOTS.LOT').options].map((option) => option.textContent?.trim())).toEqual(['DOCUMENTS.LOTS.LOT_AUTOMATIC', 'A']);
  });

  it('takes the serial numbers of a serial product one by one', () => {
    const { root, fixture, changes } = render([SERIAL]);
    expect(root.querySelector('fc-serial-list')).not.toBeNull();
    expect(root.querySelector('textarea')).toBeNull();
    const input = root.querySelector<HTMLInputElement>('fc-serial-list input')!;
    input.value = 'A';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(changes.at(-1)?.[2]).toMatchObject({ serials: ['A'] });
  });

  it('shows the refusal on the field it concerns, tied to it, and not as an alert', () => {
    const serial = render([SERIAL], {}, { 2: 'Servono due matricole.' });
    const field = serial.root.querySelector('fc-serial-list input')!;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    const described = (field.getAttribute('aria-describedby') ?? '').split(' ').map((id) => serial.root.querySelector(`#${id}`)?.textContent ?? '');
    expect(described.some((text) => text.includes('Servono due matricole.'))).toBe(true);
    expect(serial.root.querySelectorAll('[role="alert"]').length).toBe(0);
    TestBed.resetTestingModule();
    const lots = (entry: Partial<StockEntries[number]>, line: StockLine = LOT) => render([line], { [line.index]: { choice: '', quantity: '1', code: '', expiry: '', serials: [], ...entry } }, { [line.index]: 'Problema.' });
    const invalid = (view: ReturnType<typeof render>) => [...view.root.querySelectorAll('[aria-invalid="true"]')].map((element) => element.closest('.field')?.querySelector('label')?.textContent?.trim());
    expect(invalid(lots({}))).toEqual(['DOCUMENTS.LOTS.LOT']);
    TestBed.resetTestingModule();
    expect(invalid(lots({ choice: NEW_LOT }))).toEqual(['DOCUMENTS.LOTS.NEW_CODE']);
    TestBed.resetTestingModule();
    expect(invalid(lots({ choice: NEW_LOT, code: 'N1' }))).toEqual(['DOCUMENTS.LOTS.NEW_EXPIRY']);
    TestBed.resetTestingModule();
    expect(invalid(lots({ choice: NEW_LOT, code: 'x'.repeat(51) }))).toEqual(['DOCUMENTS.LOTS.NEW_CODE']);
    TestBed.resetTestingModule();
    expect(invalid(lots({ choice: 'l1', quantity: '0' }))).toEqual(['DOCUMENTS.LOTS.LOT_QUANTITY']);
    TestBed.resetTestingModule();
    expect(invalid(lots({ choice: 'l1', quantity: '2' }))).toEqual(['DOCUMENTS.LOTS.LOT']);
  });
});
