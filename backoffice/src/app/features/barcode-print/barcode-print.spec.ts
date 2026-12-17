import { Location } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { settle } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceStore } from '../../core/reference/reference-store';
import { ProductApi } from '../products/product-api';
import { BarcodePrint } from './barcode-print';
import { LotLabelApi } from './lot-label-api';
import { PrintKind } from './barcode-print.model';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PRODUCT = '665f1c2e9b1d4a0012ab3701';
const USER = '665f1c2e9b1d4a0012ab34ce';

const WITH_PRICES = {
  etag: 'v1',
  item: {
    id: PRODUCT,
    code: 'PZ-1',
    name: { it: 'Pizza <b>Margherita</b>' },
    prices: [
      { id: 'a', priceListId: 'l1', currency: 'EUR', gross: 12.5, discount: null },
      { id: 'b', priceListId: 'l2', currency: 'EUR', gross: 10, discount: 10 },
      { id: 'c', priceListId: 'l3', currency: 'EUR', gross: null, discount: null },
    ],
  },
};

interface Setup {
  kind: PrintKind;
  inputs?: Record<string, string>;
  read?: ReturnType<typeof vi.fn>;
  lists?: ReturnType<typeof vi.fn>;
  lots?: ReturnType<typeof vi.fn>;
}

async function render(setup: Setup) {
  const read = setup.read ?? vi.fn().mockResolvedValue(WITH_PRICES);
  const page = setup.lists ?? vi.fn().mockResolvedValue({ data: [{ id: 'l1', name: 'Listino base' }] });
  const back = vi.fn();
  const lots = setup.lots ?? vi.fn().mockResolvedValue({ data: [] });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ProductApi, useValue: { read } },
      { provide: LotLabelApi, useValue: { read: lots } },
      { provide: ReferenceStore, useValue: { page } },
      { provide: Location, useValue: { back } },
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(BarcodePrint);
  fixture.componentRef.setInput('kind', setup.kind);
  for (const [name, value] of Object.entries(setup.inputs ?? {})) {
    fixture.componentRef.setInput(name, value);
  }
  document.body.appendChild(fixture.nativeElement);
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await Promise.race([fixture.whenStable(), settle()]);
    fixture.detectChanges();
  };
  await view();
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const type = async (value: string) => {
    const input = root.querySelector<HTMLInputElement>('input')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const labels = () => [...root.querySelectorAll<HTMLElement>('fc-barcode-label')];
  return { fixture, root, view, button, type, labels, read, page, back, print, lots };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('BarcodePrint: the code of a product', () => {
  it('shows the label of 62 x 30 mm for the code of the query and prints it', async () => {
    const { root, labels, button, print, read } = await render({
      kind: 'product-code',
      inputs: { groupId: GROUP, code: '4006381333931' },
    });
    expect(root.querySelector('h1')!.textContent).toBe('BARCODE_PRINT.TITLE.PRODUCT_CODE');
    expect(root.querySelector('fc-quick-help')).not.toBeNull();
    expect(labels()).toHaveLength(1);
    expect(labels()[0].classList.contains('product-code')).toBe(true);
    expect(labels()[0].querySelector('figure')!.getAttribute('data-symbology')).toBe('ean13');
    expect(root.textContent).toContain('"width":62,"height":30');
    expect(root.querySelector('select')).toBeNull();
    expect(read).not.toHaveBeenCalled();
    button('BARCODE_PRINT.PRINT').click();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('goes back to the page it came from', async () => {
    const { button, back } = await render({ kind: 'product-code', inputs: { code: 'ABC-1' } });
    button('BARCODE_PRINT.BACK').click();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('does not print a code that cannot be drawn', async () => {
    const missing = await render({ kind: 'product-code', inputs: { groupId: GROUP } });
    expect(missing.button('BARCODE_PRINT.PRINT').disabled).toBe(true);
    expect(missing.root.querySelector('[role=alert]')!.textContent).toBe('BARCODE.ERROR.EMPTY');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const accent = await render({ kind: 'product-code', inputs: { code: 'caffè' } });
    expect(accent.button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });
});

describe('BarcodePrint: copies', () => {
  it('repeats the label, one for each copy, and shows only the first on screen', async () => {
    const { labels, type, root } = await render({ kind: 'product-code', inputs: { code: 'ABC-1' } });
    await type('3');
    expect(labels()).toHaveLength(3);
    expect(labels().map((label) => label.classList.contains('extra'))).toEqual([false, true, true]);
    expect(root.textContent).toContain('BARCODE_PRINT.PAGES {"count":3}');
    await type('100');
    expect(labels()).toHaveLength(100);
  });

  it('refuses a number of copies out of 1 to 100 and does not print', async () => {
    const { labels, type, root, button } = await render({
      kind: 'user-code',
      inputs: { userId: USER },
    });
    for (const text of ['0', '101', '', '2.5', 'x']) {
      await type(text);
      expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
      expect(labels()).toHaveLength(0);
      expect(root.textContent).toContain('BARCODE_PRINT.COPIES_ERROR {"min":1,"max":100}');
    }
    await type('2');
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(false);
    expect(root.textContent).not.toContain('BARCODE_PRINT.COPIES_ERROR');
  });
});

describe('BarcodePrint: the code of a user', () => {
  it('prints the id of the user on the label of 90 x 36 mm', async () => {
    const { root, labels, read, page } = await render({ kind: 'user-code', inputs: { userId: USER } });
    expect(root.querySelector('h1')!.textContent).toBe('BARCODE_PRINT.TITLE.USER_CODE');
    expect(labels()[0].classList.contains('user-code')).toBe(true);
    expect(labels()[0].querySelector('figcaption')!.textContent).toBe(USER);
    expect(root.textContent).toContain('"width":90,"height":36');
    expect(read).not.toHaveBeenCalled();
    expect(page).not.toHaveBeenCalled();
  });
});

describe('BarcodePrint: the price tag', () => {
  const label = (extra: Record<string, string> = {}): Setup => ({
    kind: 'product-label',
    inputs: { groupId: GROUP, productId: PRODUCT, code: '8001', ...extra },
  });

  it('reads the product and shows its name and the first price with tax', async () => {
    const { root, labels, read, page } = await render(label());
    expect(read).toHaveBeenCalledWith(GROUP, PRODUCT);
    expect(page).toHaveBeenCalledWith(GROUP, 'price-lists');
    expect(labels()).toHaveLength(1);
    expect(labels()[0].querySelector('.name')!.textContent).toBe('Pizza <b>Margherita</b>');
    expect(labels()[0].querySelector('.price')!.textContent!.replace(/\s/g, ' ')).toBe('12,50 €');
    expect(labels()[0].querySelector('.info b')).toBeNull();
    expect(root.textContent).toContain('"width":124,"height":30');
    const options = [...root.querySelectorAll('option')].map((option) =>
      option.textContent!.replace(/\s/g, ' ').trim(),
    );
    expect(options).toEqual([
      'BARCODE_PRINT.PRICE_OPTION {"list":"Listino base","amount":"12,50 €"}'.replace(/ /g, ' '),
      options[1],
    ]);
    expect(options[1]).toContain('9,00');
  });

  it('prints the price the user picks', async () => {
    const { root, labels, view } = await render(label());
    const select = root.querySelector('select')!;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await view();
    expect(labels()[0].querySelector('.price')!.textContent!.replace(/\s/g, ' ')).toBe('9,00 €');
  });

  it('still offers the prices when the names of the price lists cannot be read', async () => {
    const { root, labels } = await render({
      ...label(),
      lists: vi.fn().mockRejectedValue(new Error('down')),
    });
    expect(labels()).toHaveLength(1);
    expect(root.querySelectorAll('option')).toHaveLength(2);
  });

  it('refuses to print without a price with tax and says why', async () => {
    const { root, labels, button } = await render({
      ...label(),
      read: vi.fn().mockResolvedValue({
        etag: 'v',
        item: { ...WITH_PRICES.item, prices: [WITH_PRICES.item.prices[2]] },
      }),
    });
    expect(root.querySelector('select')).toBeNull();
    expect(root.querySelector('[role=note]')!.textContent).toBe('BARCODE_PRINT.NO_PRICES');
    expect(labels()).toHaveLength(0);
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });

  it('shows a message with a retry when the product cannot be read', async () => {
    const read = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ status: 500, code: 'INTERNAL_ERROR', message: 'x', requestId: 'req-9' }))
      .mockResolvedValue(WITH_PRICES);
    const { root, labels, view } = await render({ ...label(), read });
    const error = root.querySelector('fc-error-state')!;
    expect(error.textContent).toContain('BARCODE_PRINT.LOAD_ERROR');
    expect(error.textContent).toContain('req-9');
    expect(labels()).toHaveLength(0);
    (error.querySelector('button') as HTMLButtonElement).click();
    await view();
    await view();
    expect(root.querySelector('fc-error-state')).toBeNull();
    expect(labels()).toHaveLength(1);
  });

  it('shows the generic message for an error that is not from the API', async () => {
    const { root } = await render({ ...label(), read: vi.fn().mockRejectedValue(new Error('boom')) });
    expect(root.querySelector('fc-error-state')!.textContent).toContain('ERRORS.GENERIC.MESSAGE');
  });

  it('shows the loading state while the product is read', async () => {
    const read = vi.fn().mockReturnValue(new Promise(() => undefined));
    const { root, labels } = await render({ ...label(), read });
    expect(root.querySelector('[role=status]')!.textContent).toBe('COMMON.LOADING');
    expect(labels()).toHaveLength(0);
  });
});

const LOT = '665f1c2e9b1d4a0012ab3801';
const MILK = {
  etag: 'v1',
  item: {
    id: PRODUCT,
    code: 'LT-1',
    name: { it: 'Latte <b>fresco</b>' },
    barcodes: [
      { value: 'PLU-9', saleQuantity: 1 },
      { value: '4006381333931', saleQuantity: 1 },
      { value: 'LT7K3M9Q0ZXA', saleQuantity: 1, lotId: LOT },
    ],
    prices: [],
  },
};
const LOTS = {
  data: [
    { id: 'other', code: 'X', expiry: null, barcode: null },
    { id: LOT, code: 'L-2026-001', expiry: '2026-12-31', barcode: 'LT7K3M9Q0ZXA' },
  ],
};

describe('BarcodePrint: the internal label of a lot', () => {
  const lotLabel = (extra: Partial<Setup> = {}): Setup => ({
    kind: 'lot-code',
    inputs: { groupId: GROUP, productId: PRODUCT, lotId: LOT },
    read: vi.fn().mockResolvedValue(MILK),
    lots: vi.fn().mockResolvedValue(LOTS),
    ...extra,
  });

  it('reads the product and its lots and prints the barcode of the lot on 62 x 30 mm', async () => {
    const { root, labels, read, lots, button, print } = await render(lotLabel());
    expect(read).toHaveBeenCalledWith(GROUP, PRODUCT);
    expect(lots).toHaveBeenCalledWith(GROUP, PRODUCT);
    expect(root.querySelector('h1')!.textContent).toBe('BARCODE_PRINT.TITLE.LOT_CODE');
    expect(root.querySelector('fc-quick-help')).not.toBeNull();
    expect(labels()).toHaveLength(1);
    expect(labels()[0].classList.contains('lot-code')).toBe(true);
    expect(labels()[0].querySelector('figure')!.getAttribute('data-symbology')).toBe('code128');
    expect(labels()[0].querySelector('figcaption')!.textContent).toBe('LT7K3M9Q0ZXA');
    expect(labels()[0].querySelector('.lot-name')!.textContent).toBe('Latte <b>fresco</b>');
    expect(labels()[0].querySelector('.lot-name b')).toBeNull();
    expect(labels()[0].querySelector('.detail')!.textContent).toContain(
      'BARCODE_PRINT.LOT_DETAIL_EXPIRY {"lot":"L-2026-001","expiry":"31 dic 2026"}',
    );
    expect(root.textContent).toContain('"width":62,"height":30');
    expect(root.querySelector('[role=alert]')).toBeNull();
    button('BARCODE_PRINT.PRINT').click();
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('prints a lot without expiry with only its code', async () => {
    const { labels } = await render(
      lotLabel({
        lots: vi.fn().mockResolvedValue({
          data: [{ id: LOT, code: 'A1', expiry: null, barcode: 'LT7K3M9Q0ZXA' }],
        }),
      }),
    );
    expect(labels()[0].querySelector('.detail')!.textContent).toBe('BARCODE_PRINT.LOT_DETAIL {"lot":"A1"}');
  });

  it('repeats the label for each copy', async () => {
    const { labels, type } = await render(lotLabel());
    await type('3');
    expect(labels()).toHaveLength(3);
  });

  it('says a lot barcode must be generated first, and does not print, when the lot has none', async () => {
    const { root, labels, button } = await render(
      lotLabel({
        lots: vi.fn().mockResolvedValue({
          data: [{ id: LOT, code: 'A1', expiry: null, barcode: null }],
        }),
      }),
    );
    expect(root.querySelector('[role=alert]')!.textContent).toContain('BARCODE_PRINT.LOT_ISSUE.NO_LOT_BARCODE');
    expect(root.querySelector('[role=alert] a')).toBeNull();
    expect(labels()).toHaveLength(0);
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });

  it('says the lot is not in the product when the id does not match', async () => {
    const { root, labels } = await render(lotLabel({ lots: vi.fn().mockResolvedValue({ data: [] }) }));
    expect(root.querySelector('[role=alert]')!.textContent).toContain('BARCODE_PRINT.LOT_ISSUE.LOT_MISSING');
    expect(labels()).toHaveLength(0);
  });

  it('shows a message with a retry when the lots cannot be read, and again prints after it', async () => {
    const lots = vi
      .fn()
      .mockRejectedValueOnce(new ApiError({ status: 403, code: 'FEATURE_DISABLED', message: 'x', requestId: 'req-3' }))
      .mockResolvedValue(LOTS);
    const { root, labels, view } = await render(lotLabel({ lots }));
    const error = root.querySelector('fc-error-state')!;
    expect(error.textContent).toContain('req-3');
    expect(labels()).toHaveLength(0);
    (error.querySelector('button') as HTMLButtonElement).click();
    await view();
    await view();
    expect(root.querySelector('fc-error-state')).toBeNull();
    expect(labels()).toHaveLength(1);
  });

  it('shows the loading state while the lots are read', async () => {
    const { root, labels, button } = await render(
      lotLabel({ lots: vi.fn().mockReturnValue(new Promise(() => undefined)) }),
    );
    expect(root.querySelector('[role=status]')!.textContent).toBe('COMMON.LOADING');
    expect(labels()).toHaveLength(0);
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });

  it('does not draw a lot barcode that cannot be encoded', async () => {
    const { button } = await render(
      lotLabel({
        lots: vi.fn().mockResolvedValue({
          data: [{ id: LOT, code: 'A1', expiry: null, barcode: 'lòt' }],
        }),
      }),
    );
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });
});

describe('BarcodePrint: the GS1-128 label of a lot', () => {
  const gs1 = (extra: Partial<Setup> = {}): Setup => ({
    kind: 'lot-gs1',
    inputs: { groupId: GROUP, productId: PRODUCT, lotId: LOT },
    read: vi.fn().mockResolvedValue(MILK),
    lots: vi.fn().mockResolvedValue(LOTS),
    ...extra,
  });
  const only = (code: string, expiry: string | null = '2026-12-31') =>
    vi.fn().mockResolvedValue({ data: [{ id: LOT, code, expiry, barcode: null }] });

  it('prints (01)(17)(10) of the first GTIN, skipping the lot barcode rows, on 100 x 30 mm', async () => {
    const { root, labels, button } = await render(gs1());
    expect(root.querySelector('h1')!.textContent).toBe('BARCODE_PRINT.TITLE.LOT_GS1');
    expect(labels()).toHaveLength(1);
    expect(labels()[0].classList.contains('lot-gs1')).toBe(true);
    expect(labels()[0].classList.contains('narrow')).toBe(false);
    expect(labels()[0].querySelector('figure')!.getAttribute('data-symbology')).toBe('gs1128');
    expect(labels()[0].querySelector('figcaption')!.textContent).toBe(
      '(01)04006381333931(17)261231(10)L-2026-001',
    );
    expect(root.textContent).toContain('"width":100,"height":30');
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(false);
  });

  it('uses the 62 mm paper for a short symbol', async () => {
    const { labels, root } = await render(gs1({ lots: only('A', null) }));
    expect(labels()[0].classList.contains('narrow')).toBe(true);
    expect(labels()[0].style.width).toBe('62mm');
    expect(root.textContent).toContain('"width":62,"height":30');
  });

  it.each([
    ['PLU-1 only', 'noGtin', 'NO_GTIN', 'L1'],
    ['a lot code with a space', 'lotCharset', 'LOT_CHARSET', 'L 1'],
    ['a lot code of 21 characters', 'lotLength', 'LOT_LENGTH', 'A'.repeat(21)],
    ['a lot code that is too wide', 'tooWide', 'TOO_WIDE', 'a1'.repeat(10)],
  ])('explains %s and offers the internal label', async (_, __, key, code) => {
    const product =
      key === 'NO_GTIN'
        ? { ...MILK, item: { ...MILK.item, barcodes: [{ value: 'PLU-1', saleQuantity: 1 }] } }
        : MILK;
    const { root, labels, button } = await render(gs1({ read: vi.fn().mockResolvedValue(product), lots: only(code) }));
    const problem = root.querySelector('[role=alert]')!;
    expect(problem.textContent).toContain(`BARCODE_PRINT.LOT_ISSUE.${key}`);
    expect(problem.querySelector('a')!.getAttribute('href')).toBe(
      `/groups/${GROUP}/print/lot-code/${PRODUCT}/${LOT}`,
    );
    expect(labels()).toHaveLength(0);
    expect(button('BARCODE_PRINT.PRINT').disabled).toBe(true);
  });

  it('explains an expiry that is not a date', async () => {
    const { root } = await render(gs1({ lots: only('L1', '2026-02-30') }));
    expect(root.querySelector('[role=alert]')!.textContent).toContain('BARCODE_PRINT.LOT_ISSUE.EXPIRY');
  });
});
