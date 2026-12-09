import { ComponentFixture, TestBed } from '@angular/core/testing';
import { echoTranslations, fakePreview } from '../../../../testing/document-editor';
import { EditorSummary, SummaryProblem } from './editor-summary';
import { DocumentPreview } from './editor.types';

function render(inputs: { preview?: DocumentPreview | null; loading?: boolean; problems?: SummaryProblem[] } = {}) {
  TestBed.configureTestingModule({});
  echoTranslations();
  const fixture: ComponentFixture<EditorSummary> = TestBed.createComponent(EditorSummary);
  fixture.componentRef.setInput('currency', 'EUR');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const plain = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();
  const text = () => plain(root.textContent);
  return { fixture, root, text, notes: () => [...root.querySelectorAll('[role="note"]')].map((n) => plain(n.textContent)), alerts: () => [...root.querySelectorAll('[role="alert"]')].map((n) => plain(n.textContent)), plain };
}

describe('EditorSummary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says there is nothing to show before the first preview', () => {
    const { text, root } = render();
    expect(text()).toContain('DOCUMENTS.EDITOR.SUMMARY.EMPTY');
    expect(root.querySelector('[role="status"]')).toBeNull();
    expect(root.querySelector('table')).toBeNull();
  });

  it('announces the calculation in progress and lists what the server refused', () => {
    const { root, alerts } = render({ loading: true, problems: [{ text: 'Troppe righe' }, { text: 'Altro' }] });
    expect(root.querySelector('[role="status"]')?.textContent).toContain('DOCUMENTS.EDITOR.SUMMARY.CALCULATING');
    expect(alerts()).toEqual(['Troppe righe', 'Altro']);
  });

  it('has nothing to say of a preview that does not exist yet', () => {
    const { fixture } = render();
    const summary = fixture.componentInstance as unknown as Record<string, () => unknown>;
    expect(summary['issues']()).toEqual([]);
    expect(summary['anomalies']()).toEqual([]);
    expect(summary['warnings']()).toEqual([]);
    expect(summary['blocking']()).toBe(false);
    expect(summary['isInvoice']()).toBe(false);
  });

  it('knows an invoice from the other types', () => {
    const { fixture } = render({ preview: fakePreview({ xml: null }) });
    const summary = fixture.componentInstance as unknown as Record<string, () => unknown>;
    expect(summary['isInvoice']()).toBe(true);
    expect(summary['issues']()).toEqual([]);
    expect(summary['blocking']()).toBe(false);
  });

  it('shows the number, the VAT summary and the totals the server calculated', () => {
    const { text, root } = render({
      preview: fakePreview({
        summary: [
          { taxRate: 22, taxNature: null, taxReference: null, taxableWithoutDiscount: 2, taxable: 2, tax: 0.44, total: 2.44 },
          { taxRate: 0, taxNature: 'N2.2', taxReference: null, taxableWithoutDiscount: 5, taxable: 5, tax: 0, total: 5 },
        ],
      }),
    });
    expect(text()).toContain('DOCUMENTS.EDITOR.SUMMARY.NUMBER {"number":"FT 13"}');
    const rows = [...root.querySelectorAll('tbody tr')].map((row) => row.querySelector('th')?.textContent?.trim());
    expect(rows).toEqual(['22%', '0% N2.2']);
    expect(text()).toContain('2,44');
    expect(root.querySelector('.grand dd')?.textContent).toContain('2,44');
    expect(text()).not.toContain('DOCUMENTS.TOTALS.DISCOUNT');
    expect(text()).not.toContain('DOCUMENTS.EDITOR.SUMMARY.AMOUNT_DUE');
    expect(text()).not.toContain('DOCUMENTS.ISSUES.TITLE');
  });

  it.each([
    ['discount', 'DOCUMENTS.TOTALS.DISCOUNT'],
    ['surcharge', 'DOCUMENTS.TOTALS.SURCHARGE'],
  ] as const)('shows the %s of the whole document', (adjustmentType, label) => {
    const { text } = render({ preview: fakePreview({ totals: { ...fakePreview().totals, adjustmentType, discountPercentage: 10, discountValue: 0.2 } }) });
    expect(text()).toContain(label);
    expect(text()).toContain('"percentage":10');
  });

  it('shows the amount due and the problems of the payments of an invoice', () => {
    const { text, alerts } = render({
      preview: fakePreview({
        invoice: {
          documentType: 'TD01',
          splitPayment: false,
          queued: false,
          amountDue: 2.44,
          warnings: [{ field: 'payments', issue: 'underTotal', amount: 1 }, { field: 'payments', issue: 'required' }],
        },
      }),
    });
    expect(text()).toContain('DOCUMENTS.EDITOR.SUMMARY.AMOUNT_DUE');
    expect(alerts()).toEqual(['DOCUMENTS.EDITOR.WARNING.UNDERTOTAL {"amount":"1,00 €"}', 'DOCUMENTS.EDITOR.WARNING.REQUIRED {"amount":"—"}']);
  });

  it('does not show an amount due the server did not calculate', () => {
    const { text } = render({ preview: fakePreview({ invoice: { documentType: 'TD01', splitPayment: false, queued: false, amountDue: null, warnings: [] } }) });
    expect(text()).not.toContain('DOCUMENTS.EDITOR.SUMMARY.AMOUNT_DUE');
  });

  it('shows the anomalies of the calculation as notes', () => {
    const { notes } = render({
      preview: fakePreview({
        anomalies: [
          { code: 'maxQtSell', line: 1, requested: 5, applied: 3, max: 3 },
          { code: 'natureMissing', line: 0 },
        ],
      }),
    });
    expect(notes()).toEqual([
      'DOCUMENTS.EDITOR.ANOMALY.MAXQTSELL {"line":2,"requested":"5","applied":"3","max":"3"}',
      'DOCUMENTS.EDITOR.ANOMALY.NATUREMISSING {"line":1,"requested":"—","applied":"—","max":"—"}',
    ]);
  });

  it('shows what an invoice is made from and what blocks it', () => {
    const source = { id: 's1', type: 'delivery', displayNumber: 'DDT 1', date: '2026-11-01T10:00:00.000Z', total: 10, invoiced: false };
    const { text, alerts, root } = render({
      preview: fakePreview({
        sources: { field: 'deliveryIds', items: [source, { ...source, id: 's2', displayNumber: null, date: null, invoiced: true }], blocking: [{ field: 'deliveryIds', issue: 'invoiced' }] },
      }),
    });
    expect(text()).toContain('"number":"DDT 1"');
    expect(text()).toContain('"number":"—","date":"—"');
    expect(root.querySelectorAll('fc-status-badge')).toHaveLength(1);
    expect(alerts()).toEqual(['DOCUMENTS.EDITOR.SUMMARY.SOURCE_INVOICED']);
  });

  it('shows the sources without a blocking problem', () => {
    const { alerts } = render({ preview: fakePreview({ sources: { field: 'fromDocumentId', items: [], blocking: [] } }) });
    expect(alerts()).toEqual([]);
  });

  it('warns that the invoice of a credit note has credit notes already, and lists them', () => {
    const credit = {
      fromDocumentId: 'i1',
      note: '',
      lines: [],
      existing: [{ id: 'n1', displayNumber: 'NC 1', date: '2026-11-02T10:00:00.000Z', total: 3 }],
      warnings: ['alreadyCredited'],
    };
    const { text, notes } = render({ preview: fakePreview({ credit }) });
    expect(notes()).toEqual(['DOCUMENTS.EDITOR.SUMMARY.ALREADY_CREDITED {"count":1}']);
    expect(text()).toContain('DOCUMENTS.EDITOR.SUMMARY.EXISTING_NOTE');
  });

  it('shows a credit note of an invoice that has none already without a warning', () => {
    const { notes, text } = render({ preview: fakePreview({ credit: { fromDocumentId: 'i1', note: '', lines: [], existing: [], warnings: [] } }) });
    expect(notes()).toEqual([]);
    expect(text()).not.toContain('EXISTING_NOTE');
  });

  describe('the anomalies of the electronic invoice', () => {
    it('lists them with their severity, the message or the code, and the field', () => {
      const { root, notes, plain } = render({
        preview: fakePreview({
          xml: {
            buildable: false,
            issues: [
              { severity: 'error', code: 'E1', message: 'Manca il codice', field: 'a.b' },
              { severity: 'warning', code: 'W1', field: 'c' },
            ],
          },
        }),
      });
      expect(notes()).toEqual(['DOCUMENTS.ISSUES.NOT_BUILDABLE']);
      const items = [...root.querySelectorAll('li')].map((li) => plain(li.textContent));
      expect(items).toEqual(['DOCUMENTS.ISSUES.ERRORManca il codicea.b', 'DOCUMENTS.ISSUES.WARNINGW1c']);
    });

    it('says there are none when the invoice can be built', () => {
      const { text, notes } = render({ preview: fakePreview({ xml: { buildable: true, issues: [] } }) });
      expect(text()).toContain('DOCUMENTS.ISSUES.NONE');
      expect(notes()).toEqual([]);
    });
  });
});
