import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { form } from '@angular/forms/signals';
import { echoTranslations } from '../../../../testing/document-editor';
import { fakeDocument } from '../../../../testing/documents';
import { EditorCredit } from './editor-credit';
import { CreditRow, EditorModel, emptyModel } from './editor-model';
import { EDITOR_RULES } from './editor-rules';
import { PreviewCredit } from './editor.types';

const LINE = fakeDocument().lines[0];
const LINES = [
  { ...LINE, index: 0, name: 'Caffe', quantity: 4 },
  { ...LINE, index: 1, name: null, code: 'ZUC', quantity: 2 },
  { ...LINE, index: 2, name: null, code: null, quantity: 1 },
];
const ALL_ROWS: CreditRow[] = [
  { index: 0, selected: false, qt: '4', serials: [] },
  { index: 1, selected: true, qt: '2', serials: [] },
  { index: 9, selected: false, qt: '1', serials: [] },
];

function render(options: { mode?: 'total' | 'partial'; credit?: PreviewCredit | null; truncated?: boolean; lines?: typeof LINES; rows?: CreditRow[] } = {}) {
  const rows = options.rows ?? ALL_ROWS;
  const lines = options.lines ?? LINES;
  TestBed.configureTestingModule({});
  echoTranslations();
  const model = signal<EditorModel>({ ...emptyModel(EDITOR_RULES['credit-note']!, '2026-12-04', 0), creditMode: options.mode ?? 'partial', credit: rows });
  const fields = TestBed.runInInjectionContext(() => form(model));
  const fixture = TestBed.createComponent(EditorCredit);
  fixture.componentRef.setInput('form', fields);
  fixture.componentRef.setInput('rows', rows);
  fixture.componentRef.setInput('invoiceLines', lines);
  fixture.componentRef.setInput('credit', options.credit ?? null);
  fixture.componentRef.setInput('truncated', options.truncated ?? false);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, fields, model, text: () => (root.textContent ?? '').replace(/\s+/g, ' ') };
}

describe('EditorCredit', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takes back the whole invoice by default, with no rows to choose', () => {
    const { text, root } = render({ mode: 'total' });
    expect(text()).toContain('DOCUMENTS.EDITOR.CREDIT.TOTAL_HINT');
    expect(root.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('lists the lines of the invoice with what it sold, to take back some of them', () => {
    const { text, root } = render();
    expect(text()).toContain('DOCUMENTS.EDITOR.CREDIT.PARTIAL_HINT');
    const names = [...root.querySelectorAll('label')].map((label) => label.textContent?.trim()).filter((label) => label?.startsWith('DOCUMENTS.EDITOR.CREDIT.ROW'));
    expect(names).toEqual([
      'DOCUMENTS.EDITOR.CREDIT.ROW {"position":1,"name":"Caffe","sold":"4"}',
      'DOCUMENTS.EDITOR.CREDIT.ROW {"position":2,"name":"ZUC","sold":"2"}',
      'DOCUMENTS.EDITOR.CREDIT.ROW {"position":10,"name":"—","sold":"—"}',
    ]);
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
  });

  it('writes the choice and the quantity into the form', () => {
    const { root, fields } = render();
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change'));
    expect(fields.credit[0].selected().value()).toBe(true);
    const quantity = [...root.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')][0];
    quantity.value = '3';
    quantity.dispatchEvent(new Event('input'));
    expect(fields.credit[0].qt().value()).toBe('3');
  });

  it('marks the quantity as touched when the user leaves it', () => {
    const { root, fields } = render();
    root.querySelectorAll('input').forEach((element) => element.dispatchEvent(new Event('blur')));
    expect(fields.credit[0].qt().touched()).toBe(true);
  });

  it('shows what the credit notes already made took back, for the lines the preview knows', () => {
    const credit: PreviewCredit = {
      fromDocumentId: 'i1',
      note: '',
      lines: [{ index: 0, invoiced: 4, credited: 1, remaining: 3 }],
      existing: [],
      warnings: [],
    };
    const { root } = render({ credit });
    const left = [...root.querySelectorAll('.muted')].map((element) => element.textContent?.trim()).filter((text) => text?.includes('LEFT'));
    expect(left).toEqual(['DOCUMENTS.EDITOR.CREDIT.LEFT {"credited":"1","remaining":"3"}']);
  });

  it('warns when the invoice has more lines than the detail lists', () => {
    expect(render({ truncated: true }).root.querySelector('[role="note"]')?.textContent).toContain('DOCUMENTS.EDITOR.CREDIT.TRUNCATED');
    TestBed.resetTestingModule();
    expect(render().root.querySelector('[role="note"]')).toBeNull();
  });

  it('changes between the whole invoice and some lines', () => {
    const { fixture, root, fields } = render({ mode: 'total' });
    fields.creditMode().value.set('partial');
    fixture.detectChanges();
    expect(root.querySelectorAll('input[type="checkbox"]')).toHaveLength(3);
  });

  it('asks for the serial numbers taken back only for a chosen line that has some', () => {
    const withSerials = [{ ...LINES[0], serials: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'] }, { ...LINES[1], serials: ['T1'] }, LINES[2]];
    const chosen: CreditRow[] = [
      { index: 0, selected: true, qt: '2', serials: [] },
      { index: 1, selected: false, qt: '1', serials: [] },
      { index: 2, selected: true, qt: '1', serials: [] },
    ];
    const { root, fields, fixture } = render({ lines: withSerials, rows: chosen });
    const left = [...root.querySelectorAll('.muted')].map((note) => note.textContent?.trim()).filter((text) => text?.startsWith('DOCUMENTS.LOTS.CREDIT_SERIALS_LEFT'));
    expect(left).toEqual(['DOCUMENTS.LOTS.CREDIT_SERIALS_LEFT {"serials":"DOCUMENTS.LOTS.CELL_SERIALS_MORE {\\"serials\\":\\"S1, S2, S3, S4, S5, S6, S7, S8\\",\\"more\\":1}"}']);
    expect(root.querySelectorAll('fc-serial-list')).toHaveLength(1);
    expect(root.querySelector('textarea')).toBeNull();
    const entry = root.querySelector<HTMLInputElement>('fc-serial-list input')!;
    entry.value = 'S1';
    entry.dispatchEvent(new Event('input'));
    entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    fixture.detectChanges();
    expect(fields.credit[0].serials().value()).toEqual(['S1']);
    expect(fields.credit[0].serials().touched()).toBe(true);
  });

  it('asks for no serial numbers of a row that is not a line of the invoice', () => {
    const { root } = render({ rows: [{ index: 9, selected: true, qt: '1', serials: [] }] });
    expect(root.querySelector('fc-serial-list')).toBeNull();
  });

  it('shows a few serial numbers of a line in full', () => {
    const { root } = render({ lines: [{ ...LINES[0], serials: ['S1', 'S2'] }], rows: [{ index: 0, selected: true, qt: '2', serials: [] }] });
    expect([...root.querySelectorAll('.muted')].map((note) => note.textContent).join(' ')).toContain('"serials":"S1, S2"');
  });
});
