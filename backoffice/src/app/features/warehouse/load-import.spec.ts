import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideApiTesting, settle } from '../../../testing/api';
import { echoTranslations } from '../../../testing/document-editor';
import { signIn } from '../../../testing/session';
import { fakeApiError } from '../../../testing/warehouse';
import { LoadImport } from './load-import';
import { LoadPreview, LoadPreviewLine } from './load-preview';
import { WarehouseApi } from './warehouse-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

const line = (overrides: Partial<LoadPreviewLine> = {}): LoadPreviewLine => ({
  index: 0,
  description: 'Birra chiara',
  quantity: 24,
  unit: 'PZ',
  price: 1.2,
  tax: 22,
  discount1: 0,
  supplierCode: 'BC',
  supplierName: 'Birra chiara',
  barcode: null,
  productId: 'p1',
  product: { code: 'P1', name: 'Birra' },
  matchedBy: 'supplierCode',
  ambiguous: false,
  ...overrides,
});

const preview = (overrides: Partial<LoadPreview> = {}): LoadPreview => ({
  file: { kind: 'xml', signature: 'none' },
  company: { id: 'c1', name: 'Azienda Uno' },
  type: 'L',
  suggestedRuleId: 'r1',
  date: '2026-12-03',
  document: { type: 'TD01', number: '17', date: '2026-12-03', currency: 'EUR' },
  supplier: { name: 'Fornitore Srl', vatNumber: '01234567890', taxCode: null, match: { kind: 'existing', contactId: 's1', displayName: 'Fornitore Srl', isSupplier: true, ambiguous: false } },
  lines: [line()],
  unmatched: 0,
  duplicate: null,
  issues: [],
  ...overrides,
});

function render(read: LoadPreview | Error = preview()) {
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  echoTranslations();
  signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read', 'warehouse:write'] });
  const previewLoad = vi.spyOn(TestBed.inject(WarehouseApi), 'previewLoad').mockImplementation(() => (read instanceof Error ? Promise.reject(read) : Promise.resolve(read)));
  const fixture = TestBed.createComponent(LoadImport);
  fixture.componentRef.setInput('groupId', GROUP);
  const imported: LoadPreview[] = [];
  fixture.componentInstance.imported.subscribe((value) => imported.push(value));
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const fileInput = () => root.querySelector<HTMLInputElement>('input[type="file"]')!;
  const pick = async (file: File | null) => {
    Object.defineProperty(fileInput(), 'files', { configurable: true, value: { item: () => file, length: file === null ? 0 : 1 } });
    fileInput().dispatchEvent(new Event('change'));
    await view();
  };
  const text = () => (root.textContent ?? '').replace(/\s+/g, ' ');
  fixture.detectChanges();
  return { fixture, root, view, pick, previewLoad, imported, text, fileInput };
}

const xml = () => new File(['<x/>'], 'IT01.xml', { type: 'text/xml' });

describe('LoadImport', () => {
  afterEach(() => vi.restoreAllMocks());

  it('asks for the file and shows nothing else at first', () => {
    const { root, text } = render();
    expect(root.querySelector('legend')?.textContent).toContain('WAREHOUSE.LOAD_XML.TITLE');
    expect(fileAccept(root)).toContain('.p7m');
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.APPLIED');
  });

  it('does nothing when no file is picked', async () => {
    const { pick, previewLoad } = render();
    await pick(null);
    expect(previewLoad).not.toHaveBeenCalled();
  });

  it('refuses a file that is not an invoice file, empty or too large without asking the server', async () => {
    const { pick, previewLoad, text } = render();
    await pick(new File(['x'], 'IT01.pdf'));
    expect(text()).toContain('DOCUMENTS.PASSIVE.FILE_EXTENSION');
    await pick(new File([], 'IT01.xml'));
    expect(text()).toContain('DOCUMENTS.PASSIVE.FILE_EMPTY');
    await pick(new File(['x'], 'IT01.xml.p7m'));
    expect(previewLoad).toHaveBeenCalledTimes(1);
    expect(text()).not.toContain('DOCUMENTS.PASSIVE.FILE_EMPTY');
  });

  it('reads the file, says what was read and hands the load to the form', async () => {
    const { pick, previewLoad, imported, text, fixture } = render();
    const file = xml();
    await pick(file);
    expect(previewLoad).toHaveBeenCalledWith(GROUP, file);
    expect(imported).toEqual([preview()]);
    expect(text()).toContain('WAREHOUSE.LOAD_XML.APPLIED');
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.SUPPLIER_MISSING');
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.NO_RULE');
    expect(fixture.nativeElement.querySelector('.status').textContent.trim()).toBe('');
  });

  it('says it is reading while the server answers', async () => {
    const { fixture, root, fileInput, previewLoad } = render();
    let answer: (value: LoadPreview) => void = () => undefined;
    previewLoad.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    Object.defineProperty(fileInput(), 'files', { configurable: true, value: { item: () => xml(), length: 1 } });
    fileInput().dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(root.textContent).toContain('WAREHOUSE.LOAD_XML.READING');
    expect(fileInput().disabled).toBe(true);
    answer(preview());
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fileInput().disabled).toBe(false);
  });

  it('warns about the supplier that is not a contact, the missing rule, the signature and the contact that is not a supplier', async () => {
    const { pick, text } = render(preview({ suggestedRuleId: null, file: { kind: 'p7m', signature: 'notVerified' }, supplier: { name: null, vatNumber: null, taxCode: '12345', match: { kind: 'missing' } } }));
    await pick(xml());
    expect(text()).toContain('WAREHOUSE.LOAD_XML.SUPPLIER_MISSING');
    expect(text()).toContain('WAREHOUSE.LOAD_XML.NO_RULE');
    TestBed.resetTestingModule();
    const named = render(preview({ supplier: { name: 'F', vatNumber: '9', taxCode: null, match: { kind: 'missing' } } }));
    await named.pick(xml());
    expect(named.text()).toContain('SUPPLIER_MISSING');
    TestBed.resetTestingModule();
    const bare = render(preview({ supplier: { name: null, vatNumber: null, taxCode: null, match: { kind: 'missing' } } }));
    await bare.pick(xml());
    expect(bare.text()).toContain('SUPPLIER_MISSING');
    expect(text()).toContain('DOCUMENTS.PASSIVE.SIGNATURE_NOT_VERIFIED');
  });

  it('warns about a supplier that is not flagged, or that more contacts could be', async () => {
    const { pick, text } = render(preview({ supplier: { name: 'F', vatNumber: '1', taxCode: null, match: { kind: 'existing', contactId: 's1', displayName: null, isSupplier: false, ambiguous: true } } }));
    await pick(xml());
    expect(text()).toContain('WAREHOUSE.LOAD_XML.SUPPLIER_NOT_FLAGGED');
    expect(text()).toContain('WAREHOUSE.LOAD_XML.SUPPLIER_AMBIGUOUS');
  });

  it('warns about an invoice already registered, with the link to it when the user may see it', async () => {
    const first = render(preview({ duplicate: { id: 'doc1' } }));
    await first.pick(xml());
    expect(first.text()).toContain('WAREHOUSE.LOAD_XML.DUPLICATE');
    expect(first.root.querySelector('a')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/passive-invoices/doc1`);
    TestBed.resetTestingModule();
    const second = render(preview({ duplicate: { id: null } }));
    await second.pick(xml());
    expect(second.text()).toContain('WAREHOUSE.LOAD_XML.DUPLICATE');
    expect(second.root.querySelector('a')).toBeNull();
  });

  it('lists the lines to match by hand, saying which have more than one product', async () => {
    const { pick, text, root } = render(preview({ unmatched: 2, lines: [line(), line({ index: 1, description: 'Vino', productId: null, product: null }), line({ index: 2, description: 'Acqua', productId: null, product: null, ambiguous: true })] }));
    await pick(xml());
    expect(text()).toContain('WAREHOUSE.LOAD_XML.UNMATCHED');
    expect([...root.querySelectorAll('.unmatched li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Vino', 'AcquaWAREHOUSE.LOAD_XML.AMBIGUOUS']);
  });

  it('lists the anomalies of the file', async () => {
    const { pick, root } = render(preview({ issues: [{ field: 'totals', code: 'totalMismatch', severity: 'error', message: 'Totale diverso' }, { field: 'x', code: 'noRows', severity: 'warning' }] }));
    await pick(xml());
    expect([...root.querySelectorAll('.issues li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['DOCUMENTS.ISSUES.ERRORTotale diverso', 'DOCUMENTS.ISSUES.WARNINGnoRows']);
  });

  it('does not fill the form with a credit note, and sends the user to the unload tab', async () => {
    const { pick, imported, text } = render(preview({ type: 'D' }));
    await pick(xml());
    expect(imported).toEqual([]);
    expect(text()).toContain('WAREHOUSE.LOAD_XML.CREDIT_NOTE');
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.APPLIED');
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.UNMATCHED');
  });

  it('shows what the server refused, and nothing is filled', async () => {
    const cases: [number, Parameters<typeof fakeApiError>[1], string][] = [
      [413, 'PAYLOAD_TOO_LARGE', 'DOCUMENTS.PASSIVE.FILE_TOO_LARGE'],
      [415, 'UNSUPPORTED_MEDIA_TYPE', 'DOCUMENTS.PASSIVE.FILE_FORMAT'],
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN'],
      [429, 'RATE_LIMITED', 'ERRORS.API.RATE_LIMITED'],
    ];
    for (const [status, code, message] of cases) {
      TestBed.resetTestingModule();
      const { pick, imported, text, previewLoad } = render(fakeApiError(status, code));
      await pick(xml());
      expect(previewLoad).toHaveBeenCalled();
      expect(text()).toContain(message);
      expect(imported).toEqual([]);
    }
  });

  it('forgets the last invoice when another file is picked', async () => {
    const { pick, text, previewLoad } = render(preview({ duplicate: { id: null } }));
    await pick(xml());
    expect(text()).toContain('WAREHOUSE.LOAD_XML.DUPLICATE');
    previewLoad.mockRejectedValue(fakeApiError(422, 'VALIDATION_ERROR', [{ field: 'file', issue: 'required' }]));
    await pick(xml());
    expect(text()).not.toContain('WAREHOUSE.LOAD_XML.DUPLICATE');
    expect(text()).toContain('DOCUMENTS.PASSIVE.REFUSAL.FILE_REQUIRED');
  });
});

function fileAccept(root: HTMLElement): string {
  return root.querySelector('input[type="file"]')?.getAttribute('accept') ?? '';
}
