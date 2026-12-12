import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../../testing/api';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import { DeferredInvoicesApi } from '../../deferred-invoices/deferred-invoices-api';
import { FromSalesGroup, FromSalesResult } from '../../deferred-invoices/deferred-invoices.types';
import { SaleRow } from '../sale.types';
import { ReceiptInvoiceDialog } from './receipt-invoice-dialog';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/deferred-invoices/from-sales`;

function sale(id: string, over: Partial<SaleRow> = {}): SaleRow {
  return {
    id,
    date: '2026-11-20T10:30:00.000Z',
    receiptType: 'receipt',
    nonFiscal: false,
    number: { report: 12, number: Number(id.replace('s', '')) },
    fiscalState: null,
    refunds: [],
    unpaid: 0,
    invoiced: false,
    total: 30,
    companyId: 'c1',
    placeId: 'p1',
    cashDesk: null,
    operator: null,
    table: null,
    customer: null,
    room: null,
    invoiceable: true,
    version: 'v1',
    ...over,
  };
}

function groupOf(over: Partial<FromSalesGroup> = {}): FromSalesGroup {
  return {
    companyId: 'c1',
    contactId: 'k1',
    source: 'receipts',
    saleIds: ['s1', 's2'],
    status: 'created',
    invoice: { id: 'inv1', number: 1, displayNumber: '1/A', documentType: 'TD24', date: '2026-12-01T10:00:00.000Z', total: 60 },
    error: null,
    ...over,
  };
}

function resultOf(over: Partial<FromSalesResult> = {}): FromSalesResult {
  return {
    results: [
      { id: 's1', outcome: 'invoiced', invoiceId: 'inv1' },
      { id: 's2', outcome: 'invoiced', invoiceId: 'inv1' },
    ],
    groups: [groupOf()],
    summary: { requested: 2, invoiced: 2, skipped: 0, invoices: 1 },
    ...over,
  };
}

function render(sales: SaleRow[] = [sale('s1'), sale('s2')], placeNames: Record<string, string> = { p1: 'Bar Centrale', p2: 'Bar Porto' }) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  const fixture = TestBed.createComponent(ReceiptInvoiceDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('sales', sales);
  set('placeNames', placeNames);
  set('open', true);
  let finished = 0;
  fixture.componentInstance.finished.subscribe(() => finished++);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('footer button')].find((b) => b.textContent?.trim().startsWith(text))!;
  const confirm = async () => {
    button('SALES.RECEIPTS.INVOICE.CONFIRM').click();
    await view();
  };
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  const type = async (label: string, value: string) => {
    const input = control(label);
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const choose = async (value: string) => {
    const select = control('SALES.RECEIPTS.INVOICE.PLACE') as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await view();
  };
  const request = () => backend().expectOne(URL);
  const answer = async (result: FromSalesResult) => {
    request().flush({ data: result });
    await view();
  };
  const refuse = async (code: string, status: number, details?: { field: string; issue: string }[]) => {
    request().flush(errorBody(code, details), { status, statusText: code });
    await view();
  };
  return { fixture, root, view, button, confirm, control, type, choose, request, answer, refuse, finished: () => finished, set };
}

describe('ReceiptInvoiceDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks for confirmation with the count and the options, with no point of sale when the sales are of one', async () => {
    const { root, control } = render();
    await settle();
    expect(root.querySelector('dialog')?.getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.INVOICE.TITLE');
    expect(root.textContent).toContain('SALES.RECEIPTS.INVOICE.MESSAGE {"count":2}');
    expect(root.textContent).toContain('SALES.RECEIPTS.INVOICE.NOTE');
    expect(root.textContent).not.toContain('SALES.RECEIPTS.INVOICE.PLACE');
    expect(control('DEFERRED_INVOICES.DIALOG.DATE').type).toBe('date');
    expect(control('DEFERRED_INVOICES.DIALOG.SECTIONAL')).toBeTruthy();
  });

  it('closes with the button of the heading', async () => {
    const { root, view, fixture } = render();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('has no invoices before the request is answered', () => {
    const { fixture } = render();
    expect((fixture.componentInstance as unknown as { invoices(): unknown[] }).invoices()).toEqual([]);
  });

  it('closes without writing when the user goes back', async () => {
    const { button, view, root, finished } = render();
    button('DOCUMENTS.ACTION.GO_BACK').click();
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(finished()).toBe(0);
  });

  it('posts only the ids with the idempotency key, then shows the invoices and links to them', async () => {
    const { confirm, request, root, finished, button, view, fixture } = render();
    await confirm();
    const sent = request();
    expect(sent.request.method).toBe('POST');
    expect(sent.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.request.body).toEqual({ ids: ['s1', 's2'] });
    sent.flush({ data: resultOf() });
    await view();
    expect(finished()).toBe(1);
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.INVOICE.RESULT_TITLE');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('SALES.RECEIPTS.INVOICE.SUMMARY {"requested":2,"invoiced":2,"skipped":0,"invoices":1}');
    const link = root.querySelector<HTMLAnchorElement>('li a')!;
    expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/inv1`);
    expect(link.textContent).toBe('1/A');
    expect(link.getAttribute('aria-label')).toBe('DEFERRED_INVOICES.DIALOG.OPEN_INVOICE_LABEL {"number":"1/A"}');
    expect(root.querySelector('li')?.textContent).toContain('DEFERRED_INVOICES.STATUS.CREATED');
    expect(root.querySelector('li')?.textContent).toContain('TD24');
    expect(root.querySelector('.sales')?.textContent).toBe('SALES.RECEIPTS.INVOICE.OF_SALES {"sales":"12-1, 12-2"}');
    expect(root.textContent).not.toContain('SALES.RECEIPTS.INVOICE.SKIPPED');
    expect([...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim())).toEqual(['DEFERRED_INVOICES.DIALOG.CLOSE']);
    button('DEFERRED_INVOICES.DIALOG.CLOSE').click();
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('shows an existing invoice, a failed group with its reason, a sale with no number and an invoice with a bare number', async () => {
    const { confirm, answer, root } = render([sale('s1', { number: null }), sale('s2'), sale('s3')]);
    await confirm();
    await answer(
      resultOf({
        groups: [
          groupOf({ saleIds: ['s1', 'zz'], status: 'existing', invoice: { id: 'inv1', number: 7, displayNumber: null, documentType: null, date: null, total: 1 } }),
          groupOf({ saleIds: ['s2'], status: 'failed', invoice: null, error: { code: 'CONFLICT', status: 409, details: [] } }),
          groupOf({ saleIds: ['s3'], invoice: { id: 'inv3', number: null, displayNumber: null, documentType: 'TD24', date: null, total: 1 } }),
        ],
        summary: { requested: 3, invoiced: 2, skipped: 0, invoices: 1 },
      }),
    );
    const items = [...root.querySelectorAll('li')];
    expect(items[0].textContent).toContain('DEFERRED_INVOICES.STATUS.EXISTING');
    expect(items[0].querySelector('a')?.textContent).toBe('7');
    expect(items[0].textContent).toContain('TD24 · —');
    expect(items[0].querySelector('.sales')?.textContent).toBe('SALES.RECEIPTS.INVOICE.OF_SALES {"sales":"SALES.NO_NUMBER, zz"}');
    expect(items[1].textContent).toContain('DEFERRED_INVOICES.STATUS.FAILED');
    expect(items[1].querySelector('a')).toBeNull();
    expect(items[1].querySelector('.reason')?.textContent).toBe('DEFERRED_INVOICES.FAILURE.CONFLICT');
    expect(items[2].querySelector('a')?.textContent).toBe('DOCUMENTS.NO_NUMBER');
    expect(items[2].querySelector('.reason')).toBeNull();
  });

  it('shows the date of an invoice formatted', async () => {
    const { confirm, answer, root } = render();
    await confirm();
    await answer(resultOf());
    expect(root.querySelector('li')?.textContent).not.toContain('TD24 · —');
  });

  it('lists the sales that were left out with their reasons', async () => {
    const { confirm, answer, root } = render([sale('s1'), sale('s2')]);
    await confirm();
    await answer(
      resultOf({
        results: [
          { id: 's1', outcome: 'invoiced', invoiceId: 'inv1' },
          { id: 's2', outcome: 'skipped', issue: 'noCustomer' },
        ],
        groups: [groupOf({ saleIds: ['s1'] })],
        summary: { requested: 2, invoiced: 1, skipped: 1, invoices: 1 },
      }),
    );
    expect(root.textContent).toContain('SALES.RECEIPTS.INVOICE.SKIPPED {"count":1}');
    const reason = root.querySelector('fc-bulk-reasons li')!;
    expect(reason.textContent).toContain('BULK.ISSUE.NO_CUSTOMER');
    expect(reason.textContent).toContain('12-2');
  });

  it('does not tell the page when no invoice was made', async () => {
    const { confirm, answer, finished, root } = render();
    await confirm();
    await answer(
      resultOf({
        results: [{ id: 's1', outcome: 'skipped', issue: 'invoiced' }],
        groups: [],
        summary: { requested: 1, invoiced: 0, skipped: 1, invoices: 0 },
      }),
    );
    expect(finished()).toBe(0);
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.INVOICE.RESULT_TITLE');
  });

  describe('options', () => {
    it('sends the day and the trimmed sectional, and leaves out a blank sectional', async () => {
      const { type, confirm, request, view } = render();
      await type('DEFERRED_INVOICES.DIALOG.DATE', '2026-12-01');
      await type('DEFERRED_INVOICES.DIALOG.SECTIONAL', '  B ');
      await confirm();
      const sent = request();
      expect(sent.request.body).toEqual({ ids: ['s1', 's2'], prefixSuffix: 'B', date: '2026-12-01' });
      sent.flush({ data: resultOf() });
      await view();
    });

    it('does not send a sectional that is only blanks', async () => {
      const { type, confirm, request, view } = render();
      await type('DEFERRED_INVOICES.DIALOG.SECTIONAL', '   ');
      await confirm();
      const sent = request();
      expect(sent.request.body).toEqual({ ids: ['s1', 's2'] });
      sent.flush({ data: resultOf() });
      await view();
    });
  });

  describe('several points of sale', () => {
    const several = () => [sale('s1'), sale('s2', { placeId: 'p2' }), sale('s3', { placeId: 'p3' }), sale('s4', { placeId: null })];

    it('asks for the point of sale and does not send until one is chosen', async () => {
      const { root, button, confirm, control, choose, request, view } = render(several());
      await settle();
      const select = control('SALES.RECEIPTS.INVOICE.PLACE') as HTMLSelectElement;
      expect([...select.options].map((o) => [o.value, o.textContent?.trim()])).toEqual([
        ['', 'SALES.RECEIPTS.INVOICE.CHOOSE_PLACE'],
        ['p1', 'Bar Centrale'],
        ['p2', 'Bar Porto'],
        ['p3', 'p3'],
      ]);
      expect(root.textContent).toContain('SALES.RECEIPTS.INVOICE.PLACE_HINT');
      expect(button('SALES.RECEIPTS.INVOICE.CONFIRM').disabled).toBe(true);
      await confirm();
      await choose('p2');
      expect(button('SALES.RECEIPTS.INVOICE.CONFIRM').disabled).toBe(false);
      await confirm();
      const sent = request();
      expect(sent.request.body).toEqual({ ids: ['s1', 's2', 's3', 's4'], placeId: 'p2' });
      sent.flush({ data: resultOf() });
      await view();
    });

    it('does not ask when the other sales have no point of sale', async () => {
      const { root } = render([sale('s1'), sale('s2', { placeId: null })]);
      await settle();
      expect(root.textContent).not.toContain('SALES.RECEIPTS.INVOICE.PLACE');
    });
  });

  describe('refusals', () => {
    it('does not send twice while the request runs or after it was answered', async () => {
      const { fixture, request, view } = render();
      const instance = fixture.componentInstance as unknown as { confirm(): Promise<void> };
      const first = instance.confirm();
      await instance.confirm();
      request().flush({ data: resultOf() });
      await first;
      await view();
      await instance.confirm();
    });

    it('does not send while the point of sale is missing', async () => {
      const { fixture } = render([sale('s1'), sale('s2', { placeId: 'p2' })]);
      await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
    });

    it('says the selection is too large for a 422 on the ids', async () => {
      const { confirm, refuse, root, fixture } = render();
      await confirm();
      await refuse('VALIDATION_ERROR', 422, [{ field: 'ids', issue: 'maximum' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('SALES.RECEIPTS.INVOICE.TOO_MANY');
      expect(fixture.componentInstance.open()).toBe(true);
    });

    it('reports another 422 with the central message', async () => {
      const { confirm, refuse, root } = render();
      await confirm();
      await refuse('VALIDATION_ERROR', 422, [{ field: 'date', issue: 'invalid' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.VALIDATION_ERROR');
    });

    it('reports a refusal of the role with the central message', async () => {
      const { confirm, refuse, root } = render();
      await confirm();
      await refuse('FORBIDDEN', 403);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.FORBIDDEN');
    });

    it.each([
      ['a server failure', 503, 'SERVICE_UNAVAILABLE'],
      ['an internal error', 500, 'INTERNAL_ERROR'],
    ])('warns that the outcome is uncertain after %s', async (_name, status, code) => {
      const { confirm, refuse, root } = render();
      await confirm();
      await refuse(code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DEFERRED_INVOICES.DIALOG.UNCERTAIN');
    });

    it('warns that the outcome is uncertain when no answer arrives', async () => {
      const { confirm, request, view, root } = render();
      await confirm();
      request().error(new ProgressEvent('error'));
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DEFERRED_INVOICES.DIALOG.UNCERTAIN');
    });

    it('reports a failure that is not the backend one generically, and logs it', async () => {
      const { confirm, root, view } = render();
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(TestBed.inject(DeferredInvoicesApi), 'fromSales').mockRejectedValue(new Error('boom'));
      await confirm();
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
      expect(log).toHaveBeenCalled();
    });

    it('keeps the idempotency key on a retry of the same body and changes it after success', async () => {
      const { confirm, request, view } = render();
      await confirm();
      const first = request();
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      await confirm();
      const retry = request();
      expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
      retry.flush({ data: resultOf() });
      await view();
    });

    it('uses a new key when the body changes between attempts', async () => {
      const { confirm, request, type, view } = render();
      await confirm();
      const first = request();
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      await type('DEFERRED_INVOICES.DIALOG.SECTIONAL', 'Z');
      await confirm();
      const second = request();
      expect(second.request.headers.get('Idempotency-Key')).not.toBe(key);
      second.flush({ data: resultOf() });
      await view();
    });
  });

  it('starts again from the first step when it is reopened', async () => {
    const { confirm, answer, fixture, view, root, type, set } = render();
    await type('DEFERRED_INVOICES.DIALOG.SECTIONAL', 'B');
    await confirm();
    await answer(resultOf());
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.INVOICE.RESULT_TITLE');
    set('open', false);
    fixture.detectChanges();
    set('open', true);
    await view();
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.INVOICE.TITLE');
    expect(root.querySelector('fc-form-error')).toBeNull();
    const input = [...root.querySelectorAll<HTMLInputElement>('input')].find((i) => i.type !== 'date')!;
    expect(input.value).toBe('');
  });
});
