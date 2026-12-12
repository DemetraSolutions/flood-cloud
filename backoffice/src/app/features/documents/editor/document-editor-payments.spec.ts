import { backend } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { fakePreview } from '../../../../testing/document-editor';
import { COMPANY, CONTACT, DOC, EDITOR_PERMISSIONS, PLACE, renderEditor } from '../../../../testing/document-editor-page';

type Page = Awaited<ReturnType<typeof renderEditor>>;

const WITH_CONTACTS = [...EDITOR_PERMISSIONS, 'contacts:read'];
const BANKS = {
  invoiceNumbering: { values: [] },
  bankAccounts: [
    { iban: 'IT11', name: 'Uno', default: false },
    { iban: 'IT22', name: 'Due', default: true },
  ],
};
/** What the reads of the customer answer: the test helper answers them like the other reads, with `rules`. */
const customer = (paymentTerms: string, paymentMethod: string) => ({ eInvoicing: { paymentTerms, paymentMethod } }) as unknown as object[];

async function fill(page: Page): Promise<void> {
  await page.type('DOCUMENTS.FILTER.COMPANY', COMPANY);
  await page.type('DOCUMENTS.FILTER.PLACE', PLACE);
  page.combos()[0].choice.emit({ value: CONTACT, label: 'Mario Rossi' });
  await page.serve();
  await page.type('DOCUMENTS.EDITOR.LINE.NAME', 'Caffe');
  await page.type('DOCUMENTS.LINE.TAX', 't22');
  await page.type('DOCUMENTS.EDITOR.LINE.PRICE', '2');
}

const model = (page: Page) => page.internals()['model']();

describe('DocumentEditor, the payments a new document starts from', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().match(() => true);
  });

  it('follows the customer, the bank of the company and the total, until the user works on the payments', async () => {
    const page = await renderEditor({ permissions: WITH_CONTACTS });
    await page.serve({ company: BANKS, rules: customer('TP-02', 'mp8') });
    await fill(page);
    await page.previewAnswer();
    expect(model(page).paymentConditions).toBe('TP02');
    expect(model(page).payments).toEqual([expect.objectContaining({ method: 'MP08', iban: 'IT22', amount: '2.44', dueDate: '' })]);
    const key = model(page).payments[0].key;
    // The amount follows the total.
    await page.previewAnswer(fakePreview({ totals: { ...fakePreview().totals, total: 5 } }));
    expect(model(page).payments).toEqual([expect.objectContaining({ amount: '5', key })]);
    // The amount due the server calculated comes first.
    await page.previewAnswer(fakePreview({ invoice: { documentType: 'TD01', splitPayment: false, queued: false, amountDue: 4, warnings: [] } }));
    expect(model(page).payments[0].amount).toBe('4');
    // Typing in the payments stops it.
    const amount = page.control('DOCUMENTS.EDITOR.PAYMENT.AMOUNT');
    amount.value = '1';
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    await page.view();
    await page.previewAnswer(fakePreview({ totals: { ...fakePreview().totals, total: 9 } }));
    expect(model(page).payments[0].amount).toBe('1');
  });

  it('starts with the defaults when the user may not read the customer, and does not read it', async () => {
    const page = await renderEditor();
    await page.serve({ company: { ...BANKS, bankAccounts: [{ iban: 'IT11', name: 'Uno', default: false }] } });
    await fill(page);
    await page.previewAnswer();
    expect(backend().match((r) => r.url.includes('/contacts/'))).toHaveLength(0);
    expect(model(page).paymentConditions).toBe('TP02');
    expect(model(page).payments).toEqual([expect.objectContaining({ method: 'MP05', iban: '', amount: '2.44' })]);
  });

  it('starts with no detail for a condition that is not TP02', async () => {
    const page = await renderEditor({ permissions: WITH_CONTACTS });
    await page.serve({ company: BANKS, rules: customer('TP01', 'MP05') });
    await fill(page);
    await page.previewAnswer();
    expect(model(page).paymentConditions).toBe('TP01');
    expect(model(page).payments).toEqual([]);
  });

  it('reapplies the payments when the customer changes, if the user has not touched them', async () => {
    const page = await renderEditor({ permissions: WITH_CONTACTS });
    await page.serve({ company: BANKS, rules: customer('TP02', 'MP05') });
    await fill(page);
    await page.previewAnswer();
    await page.serve({ company: BANKS, rules: customer('TP03', 'MP12') });
    page.combos()[0].choice.emit({ value: '665f1c2e9b1d4a0012ab34f2', label: 'Altro' });
    await page.serve();
    expect(model(page).paymentConditions).toBe('TP03');
    expect(model(page).payments).toEqual([]);
  });

  it('adds a payment with the mode of the customer and the bank of the company', async () => {
    const page = await renderEditor({ permissions: WITH_CONTACTS });
    await page.serve({ company: BANKS, rules: customer('TP01', 'MP08') });
    await fill(page);
    await page.previewAnswer();
    await page.click('DOCUMENTS.EDITOR.PAYMENT.ADD');
    expect(model(page).payments).toEqual([expect.objectContaining({ method: 'MP08', iban: 'IT22', amount: '' })]);
    // From then on the form is the user's.
    await page.previewAnswer(fakePreview({ totals: { ...fakePreview().totals, total: 7 } }));
    expect(model(page).paymentConditions).toBe('TP01');
    expect(model(page).payments).toHaveLength(1);
    await page.click('DOCUMENTS.EDITOR.PAYMENT.REMOVE');
    expect(model(page).payments).toHaveLength(0);
  });

  it('adds a payment with the usual defaults while the company is still being read', async () => {
    const page = await renderEditor();
    await page.serve();
    const company = page.control('DOCUMENTS.FILTER.COMPANY');
    company.value = COMPANY;
    company.dispatchEvent(new Event('change', { bubbles: true }));
    await page.view();
    expect(page.internals()['paymentSuggestion']()).toBeNull();
    page.internals()['addPayment']();
    expect(model(page).payments).toEqual([expect.objectContaining({ method: 'MP05', iban: '' })]);
    await page.serve();
  });

  it('suggests nothing when it changes a document', async () => {
    const page = await renderEditor({ path: `${DOC}/edit`, permissions: WITH_CONTACTS });
    await page.serve({ source: fakeDocument(), company: BANKS, rules: customer('TP01', 'MP08') });
    expect(page.internals()['paymentSuggestion']()).toBeNull();
    expect(backend().match((r) => r.url.includes('/contacts/'))).toHaveLength(0);
  });

  it('suggests nothing when the document comes from another one', async () => {
    const page = await renderEditor({ query: `fromDocumentId=${DOC}`, permissions: WITH_CONTACTS });
    await page.serve({ source: fakeDocument() });
    expect(page.internals()['paymentSuggestion']()).toBeNull();
  });

  it('suggests nothing when the document gathers deliveries or sales', async () => {
    const deliveries = await renderEditor({ query: `deliveryIds=${DOC}`, permissions: WITH_CONTACTS });
    await deliveries.serve({ source: fakeDocument() });
    expect(deliveries.internals()['paymentSuggestion']()).toBeNull();
  });

  it('suggests nothing when the document gathers sales', async () => {
    const sales = await renderEditor({ query: `saleIds=${DOC}`, permissions: WITH_CONTACTS });
    await sales.serve({ sale: {} });
    expect(sales.internals()['paymentSuggestion']()).toBeNull();
  });
});
