import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { ReferenceApi } from '../../core/reference/reference-api';
import { ClosureDetailPage } from './closure-detail';
import { ClosureDetail, TaxDetail } from './pos-records.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const COMPANY = '665f1c2e9b1d4a0012ab34c1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const USER = '665f1c2e9b1d4a0012ab34e1';
const ID = '665f1c2e9b1d4a0012ab3501';
const BASE = `${API}/v1/groups/${GROUP}`;
const URL = `${BASE}/closures/${ID}`;
const CURRENCIES = `${BASE}/lookup/currencies`;

const SALES_ROWS: TaxDetail[] = [
  { rate: 22, nature: null, taxable: 100, tax: 22 },
  { rate: null, nature: 'N4', taxable: 50, tax: 0 },
];

function closure(over: Partial<ClosureDetail> = {}): ClosureDetail {
  return {
    id: ID,
    date: '2026-11-20T10:30:00.000Z',
    companyId: COMPANY,
    placeId: BAR,
    cashDesk: { id: 'd1', name: 'Cassa 1', serialNumber: 'SN-77', driver: 'epson' },
    operator: { id: USER, name: 'Mario Verdi' },
    amount: 1234.5,
    receiptsNumber: 17,
    receiptsTotal: 1300,
    refundedReceiptsTotal: 10,
    canceledReceiptsNumber: 2,
    canceledReceiptsTotal: 55,
    taxDetails: SALES_ROWS,
    refundedTaxDetails: [{ rate: 10, nature: null, taxable: 9, tax: 1 }],
    canceledTaxDetails: [],
    totals: { taxable: 150, tax: 22 },
    ...over,
  };
}

async function render(names: 'ok' | 'none' = 'ok', noApi = false) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...(noApi ? [{ provide: AppConfig, useValue: { apiBaseUrl: signal(null) } }] : []),
      provideRouter(
        [
          { path: 'groups/:groupId/documents/closures/:recordId', component: ClosureDetailPage },
          { path: 'groups/:groupId/documents/closures', children: [] },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  const reference = TestBed.inject(ReferenceApi);
  vi.spyOn(reference, 'companyNames').mockResolvedValue(names === 'ok' ? { [COMPANY]: 'Azienda Uno' } : {});
  vi.spyOn(reference, 'placeNames').mockResolvedValue(names === 'ok' ? { [BAR]: 'Bar Centrale' } : {});
  signIn({ role: 'SA', groupId: GROUP, permissions: ['closures:read'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/documents/closures/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === URL);
  const answerCurrency = () =>
    backend()
      .match((r) => r.url === CURRENCIES)
      .forEach((r) => r.flush({ data: [{ code: 'EUR' }] }));
  const flush = async (body: ClosureDetail) => {
    read().flush({ data: body });
    answerCurrency();
    await view();
  };
  const dd = (label: string) => {
    const term = [...root.querySelectorAll('dt')].find((t) => t.textContent?.trim() === label)!;
    return term.nextElementSibling as HTMLElement;
  };
  const text = (element: Element | null | undefined) => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const table = (title: string) => {
    const section = [...root.querySelectorAll('section.block')].find((s) => text(s.querySelector('h2')) === title)!;
    return {
      section,
      rows: [...section.querySelectorAll('tbody tr')].map((row) => [...row.querySelectorAll('th, td')].map((c) => text(c))),
    };
  };
  const button = (label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === label);
  return { root, view, read, flush, answerCurrency, dd, text, table, button };
}

describe('ClosureDetailPage', () => {
  afterEach(() => {
    for (const request of backend().match(() => true)) {
      if (!request.cancelled) {
        request.flush({ data: [] });
      }
    }
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows a loading message and the generic heading before the closure is read', async () => {
    const { root, text, view } = await render();
    await view();
    expect(text(root.querySelector('[role=status]'))).toBe('COMMON.LOADING');
    expect(text(root.querySelector('h1'))).toBe('POS.CLOSURES.DETAIL_PAGE_TITLE');
  });

  describe('summary', () => {
    it('shows the closure with the names of the store and company', async () => {
      const { flush, root, dd, text } = await render();
      await flush(closure());
      const heading = text(root.querySelector('h1'));
      expect(heading).toContain('POS.CLOSURES.DETAIL_TITLE');
      expect(heading).toContain('2026');
      expect(text(dd('POS.COLUMN.DATE'))).toContain('2026');
      expect(text(dd('POS.COLUMN.PLACE'))).toBe('Bar Centrale');
      expect(text(dd('POS.COLUMN.COMPANY'))).toBe('Azienda Uno');
      expect(text(dd('POS.COLUMN.CASH_DESK'))).toBe('Cassa 1');
      expect(text(dd('POS.CLOSURES.SERIAL'))).toBe('SN-77');
      expect(text(dd('POS.CLOSURES.DRIVER'))).toBe('epson');
      expect(text(dd('POS.COLUMN.OPERATOR'))).toBe('Mario Verdi');
      expect(text(dd('POS.COLUMN.RECEIPTS'))).toBe('17');
      expect(text(dd('POS.COLUMN.RECEIPTS_TOTAL'))).toMatch(/1\.?300,00\s€/);
      expect(text(dd('POS.COLUMN.REFUNDED'))).toMatch(/10,00\s€/);
      expect(text(dd('POS.COLUMN.AMOUNT'))).toMatch(/1\.?234,50\s€/);
      expect(text(root.querySelector('.note'))).toBe('POS.CLOSURES.AMOUNT_NOTE');
    });

    it('says how many receipts were canceled and for how much, counting them for the total', async () => {
      const { flush, dd } = await render();
      await flush(closure());
      const canceled = dd('POS.COLUMN.CANCELED').textContent ?? '';
      expect(canceled).toContain('POS.CLOSURES.CANCELED_OF');
      expect(canceled).toContain('"count":2');
      expect(canceled).toMatch(/55,00/);
    });

    it('falls back to the short id of what the user cannot read the name of', async () => {
      const { flush, dd } = await render('none');
      await flush(closure({ operator: { id: USER, name: null } }));
      expect(dd('POS.COLUMN.PLACE').textContent?.trim()).toBe('…ab34b3');
      expect(dd('POS.COLUMN.COMPANY').textContent?.trim()).toBe('…ab34c1');
      expect(dd('POS.COLUMN.OPERATOR').textContent?.trim()).toBe('…ab34e1');
    });

    it('shows dashes for what the closure does not carry', async () => {
      const { flush, dd, root, text } = await render();
      await flush(closure({ date: null, placeId: null, companyId: null, cashDesk: null, operator: null }));
      for (const label of [
        'POS.COLUMN.DATE',
        'POS.COLUMN.PLACE',
        'POS.COLUMN.COMPANY',
        'POS.COLUMN.CASH_DESK',
        'POS.CLOSURES.SERIAL',
        'POS.CLOSURES.DRIVER',
        'POS.COLUMN.OPERATOR',
      ]) {
        expect(dd(label).textContent?.trim()).toBe('—');
      }
      expect(text(root.querySelector('h1'))).toContain('"date":"—"');
    });

    it('uses the serial number as the name of a cash desk that has none', async () => {
      const { flush, dd } = await render();
      await flush(closure({ cashDesk: { id: null, name: null, serialNumber: 'SN-9', driver: null } }));
      expect(dd('POS.COLUMN.CASH_DESK').textContent?.trim()).toBe('SN-9');
      expect(dd('POS.CLOSURES.DRIVER').textContent?.trim()).toBe('—');
    });
  });

  describe('tax tables', () => {
    it('shows the three tables with rate, nature, taxable and tax', async () => {
      const { flush, table } = await render();
      await flush(closure());
      const sales = table('POS.CLOSURES.TAX_SALES').rows;
      expect(sales).toHaveLength(2);
      expect(sales[0][0]).toMatch(/22\s?%/);
      expect(sales[0][1]).toBe('—');
      expect(sales[0][2]).toMatch(/100,00\s€/);
      expect(sales[0][3]).toMatch(/22,00\s€/);
      expect(sales[1][0]).toBe('—');
      expect(sales[1][1]).toBe('N4');
      const refunded = table('POS.CLOSURES.TAX_REFUNDED').rows;
      expect(refunded).toHaveLength(1);
      expect(refunded[0][0]).toMatch(/10\s?%/);
    });

    it('shows an empty state for a table without rows', async () => {
      const { flush, table } = await render();
      await flush(closure());
      const canceled = table('POS.CLOSURES.TAX_CANCELED');
      expect(canceled.section.textContent).toContain('POS.TAX.EMPTY');
      expect(canceled.section.textContent).toContain('POS.TAX.EMPTY_MESSAGE');
    });

    it('shows the totals of the sales only under the sales table', async () => {
      const { flush, root, table } = await render();
      await flush(closure());
      const totals = root.querySelectorAll('.totals');
      expect(totals).toHaveLength(1);
      expect(table('POS.CLOSURES.TAX_SALES').section.querySelector('.totals')).toBe(totals[0]);
      expect(totals[0].textContent).toContain('POS.TAX.TOTAL_TAXABLE');
      expect(totals[0].textContent).toMatch(/150,00\s€/);
      expect(totals[0].textContent).toContain('POS.TAX.TOTAL_TAX');
      expect(totals[0].textContent).toMatch(/22,00\s€/);
    });
  });

  describe('navigation and refresh', () => {
    it('leads back to the list', async () => {
      const { flush, root } = await render();
      await flush(closure());
      expect(root.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/documents/closures`);
    });

    it('reads the closure again on request', async () => {
      const { flush, button, view, read, root, dd } = await render();
      await flush(closure());
      button('DOCUMENTS.REFRESH')!.click();
      await view();
      expect(button('DOCUMENTS.REFRESH')!.getAttribute('aria-busy')).toBe('true');
      read().flush({ data: closure({ receiptsNumber: 99 }) });
      await view();
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(dd('POS.COLUMN.RECEIPTS').textContent?.trim()).toBe('99');
    });
  });

  describe('errors', () => {
    it('says the closure is not there, with a link back and no refresh button', async () => {
      const { read, view, root, button } = await render();
      read().flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      const gone = root.querySelector('.gone')!;
      expect(gone.getAttribute('role')).toBe('alert');
      expect(gone.textContent).toContain('POS.NOT_FOUND');
      expect(gone.querySelector('a')!.getAttribute('href')).toBe(`/groups/${GROUP}/documents/closures`);
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(button('DOCUMENTS.REFRESH')).toBeUndefined();
    });

    it('explains another error with the request id and reads again on retry', async () => {
      const { read, view, root, flush, dd } = await render();
      read().flush(errorBody('INTERNAL_ERROR'), {
        status: 500,
        statusText: 'x',
        headers: { 'X-Request-Id': 'req-123' },
      });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('POS.DETAIL_LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
      expect(root.querySelector('.gone')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      await flush(closure());
      expect(dd('POS.COLUMN.RECEIPTS').textContent?.trim()).toBe('17');
    });

    it('shows the generic message for a failure that is not an API error', async () => {
      const { view, root } = await render('ok', true);
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('POS.DETAIL_LOAD_ERROR');
      expect(state.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    });
  });
});
