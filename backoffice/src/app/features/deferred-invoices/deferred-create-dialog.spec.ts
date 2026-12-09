import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { DeferredInvoicesApi } from './deferred-invoices-api';
import { DeferredCreateDialog } from './deferred-create-dialog';
import { BatchResult, CandidateGroup, DeferredSource, GroupOutcome } from './deferred-invoices.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/deferred-invoices`;

function group(n: number, over: Partial<CandidateGroup> = {}): CandidateGroup {
  return {
    company: { id: 'c1', name: 'Bar Esempio' },
    customer: { id: `k${String(n)}`, name: `Cliente ${String(n)}`, type: 'company' },
    count: 2,
    total: 12.5,
    unpaid: 12.5,
    placeIds: ['p1'],
    firstDate: '2026-11-01T00:00:00.000Z',
    lastDate: '2026-11-20T00:00:00.000Z',
    ids: [`s${String(n)}a`, `s${String(n)}b`],
    truncated: false,
    ...over,
  };
}

function outcome(index: number, over: Partial<GroupOutcome> = {}): GroupOutcome {
  return {
    index,
    companyId: 'c1',
    contactId: `k${String(index + 1)}`,
    status: 'created',
    invoice: { id: `inv${String(index)}`, number: index + 1, displayNumber: `${String(index + 1)}/A`, documentType: 'TD24', date: '2026-12-01T10:00:00.000Z', total: 12.5 },
    error: null,
    ...over,
  };
}

function render(groups: CandidateGroup[], source: DeferredSource = 'receipts') {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', permissions: ['documents:write', 'sales:write'] });
  const fixture = TestBed.createComponent(DeferredCreateDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('source', source);
  set('groups', groups);
  set('placeNames', { p1: 'Bar Centrale' });
  set('currency', 'EUR');
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  let finished = 0;
  fixture.componentInstance.finished.subscribe(() => finished++);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().startsWith(text))!;
  const confirm = async () => {
    button('DEFERRED_INVOICES.DIALOG.CONFIRM').click();
    await view();
  };
  const request = () => backend().expectOne(URL);
  const answer = async (results: GroupOutcome[]) => {
    const summary = { requested: results.length, created: results.filter((r) => r.status === 'created').length, existing: results.filter((r) => r.status === 'existing').length, failed: results.filter((r) => r.status === 'failed').length };
    request().flush({ data: { source, results, summary } satisfies BatchResult });
    await view();
  };
  const control = (label: string) => {
    const element = [...root.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)!;
    return root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${(element as HTMLLabelElement).htmlFor}`)!;
  };
  return { fixture, root, view, button, confirm, request, answer, control, finished: () => finished };
}

describe('DeferredCreateDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('lists what will be created, one invoice for each group, with the payments note', async () => {
    const { root } = render([group(1), group(2)]);
    await settle();
    expect(root.querySelector('dialog')?.getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('DEFERRED_INVOICES.DIALOG.TITLE');
    expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.MESSAGE {"count":2}');
    const items = [...root.querySelectorAll('li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(items[0]).toContain('Bar Esempio · Cliente 1');
    expect(items[0]).toContain('DEFERRED_INVOICES.DIALOG.GROUP_LINE {"count":2,"total":"12,50');
    expect(items[1]).toContain('Cliente 2');
    expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.PAYMENTS_NOTE');
    expect([...root.querySelectorAll('footer button')].at(-1)?.textContent).toContain('DEFERRED_INVOICES.DIALOG.CONFIRM {"count":2}');
  });

  it('names a company and a customer that have no name, and warns about a truncated group', async () => {
    const { root } = render([group(1, { company: { id: 'c1', name: null }, customer: { id: 'k1', name: null, type: null }, count: 130, truncated: true, ids: Array.from({ length: 100 }, (_, i) => `s${String(i)}`) })]);
    await settle();
    expect(root.textContent).toContain('— · DEFERRED_INVOICES.NO_NAME');
    expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.TRUNCATED {"sent":100,"count":130}');
  });

  it('closes with the button of the heading', async () => {
    const { root, view, fixture } = render([group(1)]);
    await settle();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('closes without writing when the user goes back', async () => {
    const { button, view, root, finished } = render([group(1)]);
    button('DOCUMENTS.ACTION.GO_BACK').click();
    await view();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(false);
    expect(finished()).toBe(0);
  });

  it('posts one group for each choice with the key, then shows the invoices created', async () => {
    const { confirm, request, view, root, finished, fixture } = render([group(1), group(2)]);
    await confirm();
    const sent = request();
    expect(sent.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent.request.body).toEqual({ source: 'receipts', groups: [{ companyId: 'c1', contactId: 'k1', ids: ['s1a', 's1b'] }, { companyId: 'c1', contactId: 'k2', ids: ['s2a', 's2b'] }] });
    sent.flush({ data: { source: 'receipts', results: [outcome(0), outcome(1, { status: 'existing' })], summary: { requested: 2, created: 1, existing: 1, failed: 0 } } });
    await view();
    expect(finished()).toBe(1);
    expect(root.querySelector('h2')?.textContent).toBe('DEFERRED_INVOICES.DIALOG.RESULT_TITLE');
    expect(root.querySelector('[role="status"]')?.textContent).toContain('DEFERRED_INVOICES.DIALOG.SUMMARY {"requested":2,"created":1,"existing":1,"failed":0}');
    const links = [...root.querySelectorAll<HTMLAnchorElement>('li a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([`/groups/${GROUP}/documents/invoices/inv0`, `/groups/${GROUP}/documents/invoices/inv1`]);
    expect(links[0].textContent).toBe('1/A');
    expect(links[0].getAttribute('aria-label')).toBe('DEFERRED_INVOICES.DIALOG.OPEN_INVOICE_LABEL {"number":"1/A"}');
    expect(root.textContent).toContain('DEFERRED_INVOICES.STATUS.CREATED');
    expect(root.textContent).toContain('DEFERRED_INVOICES.STATUS.EXISTING');
    expect(root.textContent).toContain('TD24');
    // The only action left is to close.
    expect([...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim())).toEqual(['DEFERRED_INVOICES.DIALOG.CLOSE']);
    root.querySelector<HTMLButtonElement>('footer button')!.click();
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('does not send twice while the request runs or after it was answered', async () => {
    const { fixture, request, view } = render([group(1)]);
    const instance = fixture.componentInstance as unknown as { confirm(): Promise<void> };
    const first = instance.confirm();
    await instance.confirm();
    request().flush({ data: { source: 'receipts', results: [outcome(0)], summary: { requested: 1, created: 1, existing: 0, failed: 0 } } });
    await first;
    await view();
    await instance.confirm();
  });

  it('shows the reason of each group that failed, with the editor for a refusal of the data', async () => {
    const { confirm, answer, root } = render([group(1), group(2), group(3)]);
    await confirm();
    await answer([
      outcome(0, { status: 'failed', invoice: null, error: { code: 'VALIDATION_ERROR', status: 422, details: [{ field: 'payments', issue: 'required' }] } }),
      outcome(1, { status: 'failed', invoice: null, error: { code: 'CONFLICT', status: 409, details: [] } }),
      outcome(2, { status: 'created', invoice: { id: 'inv2', number: null, displayNumber: null, documentType: null, date: null, total: 1 } }),
    ]);
    const items = [...root.querySelectorAll('li')];
    expect(items[0].textContent).toContain('DEFERRED_INVOICES.STATUS.FAILED');
    expect(items[0].querySelector('.reason')?.textContent).toBe('DEFERRED_INVOICES.FAILURE.PAYMENTS_REQUIRED');
    const editor = items[0].querySelector<HTMLAnchorElement>('a')!;
    expect(editor.textContent?.trim()).toBe('DEFERRED_INVOICES.DIALOG.OPEN_EDITOR');
    expect(editor.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?saleIds=s1a,s1b`);
    expect(items[1].querySelector('.reason')?.textContent).toBe('DEFERRED_INVOICES.FAILURE.CONFLICT');
    expect(items[1].querySelector('a')).toBeNull();
    // An invoice with no number and no date still has its link.
    expect(items[2].querySelector('a')?.textContent).toBe('DOCUMENTS.NO_NUMBER');
    expect(items[2].textContent).toContain('TD24 · —');
  });

  it('names the companies and customers without a name and an invoice with a number only', async () => {
    const { confirm, answer, root } = render([group(1, { company: { id: 'c1', name: null }, customer: { id: 'k1', name: null, type: null } })]);
    await confirm();
    await answer([outcome(0, { invoice: { id: 'inv0', number: 5, displayNumber: null, documentType: 'TD24', date: null, total: 1 } })]);
    expect(root.querySelector('li strong')?.textContent).toBe('— · DEFERRED_INVOICES.NO_NAME');
    expect(root.querySelector('li a')?.textContent).toBe('5');
  });

  it('has no outcomes before the request is answered', () => {
    const { fixture } = render([group(1)]);
    expect((fixture.componentInstance as unknown as { outcomes(): unknown[] }).outcomes()).toEqual([]);
  });

  it('reports a failure that is not the backend one generically, and logs it', async () => {
    const { confirm, fixture, view, root } = render([group(1)]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(TestBed.inject(DeferredInvoicesApi), 'create').mockRejectedValue(new Error('boom'));
    await confirm();
    await view();
    expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.GENERIC.MESSAGE');
    expect(log).toHaveBeenCalled();
    expect(fixture.componentInstance.open()).toBe(true);
  });

  it('opens the delivery notes in the editor with deliveryIds', async () => {
    const { confirm, answer, root } = render([group(1)], 'deliveries');
    await confirm();
    await answer([outcome(0, { status: 'failed', invoice: null, error: { code: 'VALIDATION_ERROR', status: 422, details: [{ field: 'ids.0', issue: 'customerMismatch' }] } })]);
    expect(root.querySelector('.reason')?.textContent).toBe('DEFERRED_INVOICES.FAILURE.SOURCE_CUSTOMER_MISMATCH');
    expect(root.querySelector<HTMLAnchorElement>('li a')?.getAttribute('href')).toBe(`/groups/${GROUP}/documents/invoices/new?deliveryIds=s1a,s1b`);
  });

  describe('options', () => {
    it('sends the day and the sectional of the company', async () => {
      const { confirm, request, control, view } = render([group(1), group(2)]);
      const date = control('DEFERRED_INVOICES.DIALOG.DATE');
      date.value = '2026-12-01';
      date.dispatchEvent(new Event('input'));
      const sectional = control('DEFERRED_INVOICES.DIALOG.SECTIONAL');
      sectional.value = 'B';
      sectional.dispatchEvent(new Event('input'));
      await view();
      await confirm();
      const groups = (request().request.body as { groups: object[] }).groups;
      expect(groups[0]).toMatchObject({ date: '2026-12-01T12:00:00.000Z', prefixSuffix: 'B' });
      expect(groups[1]).toMatchObject({ date: '2026-12-01T12:00:00.000Z', prefixSuffix: 'B' });
    });

    it('offers no sectional when the groups are of several companies, and sends none', async () => {
      const { root, confirm, request } = render([group(1), group(2, { company: { id: 'c2', name: 'Pub' } })]);
      await settle();
      expect([...root.querySelectorAll('label')].some((l) => l.textContent?.trim() === 'DEFERRED_INVOICES.DIALOG.SECTIONAL')).toBe(false);
      await confirm();
      expect((request().request.body as { groups: object[] }).groups[0]).not.toHaveProperty('prefixSuffix');
    });

    it('asks the point of sale of a group with several, and does not confirm before', async () => {
      const { root, confirm, request, control, view, button } = render([group(1, { placeIds: ['p1', 'p2'] })]);
      await settle();
      expect(button('DEFERRED_INVOICES.DIALOG.CONFIRM').disabled).toBe(true);
      const select = control('DEFERRED_INVOICES.DIALOG.PLACE') as HTMLSelectElement;
      expect([...select.options].map((o) => o.textContent?.trim())).toEqual(['DEFERRED_INVOICES.DIALOG.CHOOSE_PLACE', 'Bar Centrale', 'p2']);
      await confirm();
      select.value = 'p2';
      select.dispatchEvent(new Event('change'));
      await view();
      expect(button('DEFERRED_INVOICES.DIALOG.CONFIRM').disabled).toBe(false);
      await confirm();
      expect((request().request.body as { groups: object[] }).groups[0]).toMatchObject({ placeId: 'p2' });
      expect(root).toBeTruthy();
    });
  });

  describe('a request that is not answered with an outcome', () => {
    it('says the outcome is uncertain after a network error or a 5xx and reuses the key on retry', async () => {
      const { confirm, view, root } = render([group(1)]);
      await confirm();
      backend().expectOne(URL).error(new ProgressEvent('error'));
      await view();
      expect(root.textContent).toContain('DEFERRED_INVOICES.DIALOG.UNCERTAIN');
      expect(root.querySelector('h2')?.textContent).toBe('DEFERRED_INVOICES.DIALOG.TITLE');
      await confirm();
      const first = backend().expectOne(URL);
      const key = first.request.headers.get('Idempotency-Key');
      first.flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
      await view();
      await confirm();
      const second = backend().expectOne(URL);
      expect(second.request.headers.get('Idempotency-Key')).toBe(key);
      second.flush({ data: { source: 'receipts', results: [outcome(0)], summary: { requested: 1, created: 1, existing: 0, failed: 0 } } });
      await view();
      expect(root.querySelector('h2')?.textContent).toBe('DEFERRED_INVOICES.DIALOG.RESULT_TITLE');
    });

    it('shows the central message of a request refused as a whole', async () => {
      const { confirm, view, root, finished } = render([group(1)]);
      await confirm();
      backend().expectOne(URL).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.FORBIDDEN');
      expect(finished()).toBe(0);
    });

    it('starts again clean when it is opened again', async () => {
      const { confirm, view, root, fixture } = render([group(1)]);
      await confirm();
      backend().expectOne(URL).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
      await view();
      fixture.componentInstance.open.set(false);
      await view();
      fixture.componentInstance.open.set(true);
      await view();
      expect(root.querySelector('fc-form-error')).toBeNull();
    });
  });
});
