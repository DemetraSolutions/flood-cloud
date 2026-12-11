import { backend } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { BASE, DOC, EDITOR_PERMISSIONS, renderEditor } from '../../../../testing/document-editor-page';

const LISTS = [
  { id: 'l1', name: 'Listino base', enabled: true },
  { id: 'l2', name: 'Listino spento', enabled: false },
];

describe('DocumentEditor, the price list and the way the customer is treated', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  it('offers the enabled price lists, and sends the one chosen', async () => {
    const page = await renderEditor();
    await page.serve({ priceLists: LISTS });
    const options = [...(page.control('DOCUMENTS.EDITOR.PRICE_LIST') as HTMLSelectElement).options].map((option) => option.textContent?.trim());
    expect(options).toEqual(['DOCUMENTS.EDITOR.PRICE_LIST_DEFAULT', 'Listino base']);
    await page.type('DOCUMENTS.EDITOR.PRICE_LIST', 'l1');
    expect(page.internals()['model']().priceListId).toBe('l1');
  });

  it('offers no price list when the group has none', async () => {
    const page = await renderEditor();
    await page.serve();
    expect(page.controls('DOCUMENTS.EDITOR.PRICE_LIST')).toHaveLength(0);
  });

  it('keeps the price list of a document even when it was disabled since, and the way the customer is treated', async () => {
    const source = fakeDocument({ actions: { resend: false, edit: true, manual: false }, edit: { ...fakeDocument().edit, priceListId: 'l2', customerType: 'private' } });
    const page = await renderEditor({ path: `${DOC}/edit` });
    await page.serve({ source, priceLists: LISTS });
    expect((page.control('DOCUMENTS.EDITOR.PRICE_LIST') as HTMLSelectElement).value).toBe('l2');
    expect((page.control('DOCUMENTS.EDITOR.CUSTOMER_TYPE.LABEL') as HTMLSelectElement).value).toBe('private');
    await page.type('DOCUMENTS.EDITOR.CUSTOMER_TYPE.LABEL', 'company');
    expect(page.internals()['model']().customerType).toBe('company');
  });

  it('does not offer the way the customer is treated for a supplier', async () => {
    const page = await renderEditor({ slug: 'supplier-orders' });
    await page.serve({ priceLists: LISTS });
    expect(page.controls('DOCUMENTS.EDITOR.CUSTOMER_TYPE.LABEL')).toHaveLength(0);
  });
});

describe('DocumentEditor, the whole transport', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  it('refuses what the server would refuse, on the fields it names', async () => {
    const page = await renderEditor();
    await page.serve();
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_COUNTRY', 'ITA');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_TAX_CODE', 'AB');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_EORI', 'x');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_TITLE', 'x');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_FIRST_NAME', 'a'.repeat(61));
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.ADDRESS_POSTCODE', '12');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.ADDRESS_PROVINCE', 'M1');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.PICKUP', '');
    await page.submit();
    expect(page.errors()).toEqual(expect.arrayContaining(['FORM.ISSUE.MIN_LENGTH', 'FORM.ISSUE.PATTERN', 'FORM.ISSUE.MAX_LENGTH']));
    expect(backend().match((r) => r.method === 'POST')).toHaveLength(0);
  });

  it('wants the country and the code of the fiscal identification of the carrier together', async () => {
    const page = await renderEditor();
    await page.serve();
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_VAT', '0123');
    await page.submit();
    expect(page.errors()).toContain('FORM.ISSUE.REQUIRED');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_VAT', '');
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.CARRIER_COUNTRY', 'it');
    await page.submit();
    expect(page.errors()).toContain('FORM.ISSUE.REQUIRED');
  });

  it('refuses an instant that is not a date and a time', async () => {
    const page = await renderEditor();
    await page.serve();
    const pickup = page.control('DOCUMENTS.EDITOR.TRANSPORT.PICKUP') as HTMLInputElement;
    await page.type('DOCUMENTS.EDITOR.TRANSPORT.DELIVERED', '2026-12-05T10:00');
    expect(pickup.type).toBe('datetime-local');
    page.internals()['model'].update((model: object) => ({ ...model, pickupAt: 'bad' }));
    await page.submit();
    expect(page.errors()).toContain('FORM.ISSUE.FORMAT');
  });

  it('keeps the carrier, the address and the instants of a transport in the form', async () => {
    const page = await renderEditor();
    await page.serve();
    const fill = { CARRIER_COUNTRY: 'it', CARRIER_VAT: '0123', CARRIER_LAST_NAME: 'Rossi', WEIGHT_UNIT: 'KG', ADDRESS_STREET: 'Via Roma', ADDRESS_POSTCODE: '20100', ADDRESS_PROVINCE: 'mi', PICKUP: '2026-12-05T08:00' };
    for (const [key, value] of Object.entries(fill)) {
      await page.type(`DOCUMENTS.EDITOR.TRANSPORT.${key}`, value);
    }
    const model = page.internals()['model']();
    expect(model).toMatchObject({ carrierCountry: 'it', deliveryProvince: 'mi', pickupAt: '2026-12-05T08:00' });
  });
});

describe('DocumentEditor, the quantity of load of a supplier order', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 4, 12) }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    backend().verify();
  });

  const pick = async (page: Awaited<ReturnType<typeof renderEditor>>, id: string): Promise<void> => {
    page.internals()['pickProduct']({ index: 0, option: { value: id, label: 'Caffe' } });
    await page.view();
  };
  const loadControl = (page: Awaited<ReturnType<typeof renderEditor>>) => page.control('DOCUMENTS.EDITOR.LINE.LOAD_QUANTITY') as HTMLInputElement | undefined;
  const ratioRead = (id: string) => backend().expectOne(`${BASE}/products/${id}`);

  it('shows nothing until the order counts in the unit of load', async () => {
    const page = await renderEditor({ slug: 'supplier-orders' });
    await page.serve();
    await pick(page, 'p1');
    expect(loadControl(page)).toBeUndefined();
  });

  it('shows the quantity of load, and each one follows the other', async () => {
    const page = await renderEditor({ slug: 'supplier-orders' });
    await page.serve();
    await page.check('DOCUMENTS.EDITOR.LOAD_UNIT', true);
    await pick(page, 'p1');
    ratioRead('p1').flush({ data: { conversionRatio: 4 } });
    await page.view();
    await page.type('DOCUMENTS.LINE.QUANTITY', '10');
    expect(loadControl(page)!.value).toBe('2.5');
    await page.type('DOCUMENTS.EDITOR.LINE.LOAD_QUANTITY', '3');
    expect(page.internals()['model']().lines[0].qt).toBe('12');
    expect((page.control('DOCUMENTS.LINE.QUANTITY') as HTMLInputElement).value).toBe('12');
    await page.type('DOCUMENTS.EDITOR.LINE.LOAD_QUANTITY', 'x');
    expect(page.internals()['model']().lines[0].qt).toBe('12');
  });

  it('shows a dash for a product without a ratio, where the quantity of load changes nothing', async () => {
    const page = await renderEditor({ slug: 'supplier-orders' });
    await page.serve();
    await page.check('DOCUMENTS.EDITOR.LOAD_UNIT', true);
    await pick(page, 'p2');
    ratioRead('p2').flush({ data: {} });
    await page.view();
    expect(loadControl(page)!.value).toBe('—');
    page.internals()['changeLoad']({ index: 0, text: '5' });
    expect(page.internals()['model']().lines[0].qt).toBe('1');
  });

  it('reads the ratio of a product once, and does not read it for who cannot read the products', async () => {
    const page = await renderEditor({ slug: 'supplier-orders' });
    await page.serve();
    await page.check('DOCUMENTS.EDITOR.LOAD_UNIT', true);
    await pick(page, 'p1');
    ratioRead('p1').flush({ data: { conversionRatio: 2 } });
    await page.view();
    await page.click('DOCUMENTS.EDITOR.LINE.ADD');
    page.internals()['pickProduct']({ index: 1, option: { value: 'p3', label: 'Te' } });
    await page.view();
    ratioRead('p3').flush({ data: { conversionRatio: 5 } });
    await page.view();
    expect(page.internals()['ratios']().get('p1')).toBe(2);
    expect(page.internals()['ratios']().get('p3')).toBe(5);
  });

  it('shows no quantity of load to who cannot read the products', async () => {
    const page = await renderEditor({ slug: 'supplier-orders', permissions: EDITOR_PERMISSIONS.filter((permission) => permission !== 'products:read') });
    await page.serve();
    await page.check('DOCUMENTS.EDITOR.LOAD_UNIT', true);
    await pick(page, 'p1');
    expect(backend().match(`${BASE}/products/p1`)).toHaveLength(0);
  });
});
