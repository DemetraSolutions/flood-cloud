import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../../testing/api';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { signIn } from '../../../../testing/session';
import { aSaleDetail } from '../../../../testing/sales';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SaleRow } from '../sale.types';
import { ReceiptResetDialog } from './receipt-reset-dialog';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const SALE = '665f1c2e9b1d4a0012ab4001';
const URL = `${API}/v1/groups/${GROUP}/sales/${SALE}/invoicing-reset`;

function render(over: Partial<SaleRow> = {}) {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', permissions: ['documents:write'] });
  const fixture = TestBed.createComponent(ReceiptResetDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('sale', { ...aSaleDetail({ invoiced: true, version: 'v1' }), ...over });
  set('refreshing', false);
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  let done = 0;
  let rereads = 0;
  fixture.componentInstance.done.subscribe(() => done++);
  fixture.componentInstance.reread.subscribe(() => rereads++);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog')!;
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const confirm = async () => {
    button('SALES.RECEIPTS.RESET.CONFIRM').click();
    await view();
  };
  const refreshing = async (value: boolean) => {
    fixture.componentRef.setInput('refreshing', value);
    await view();
  };
  const fail = async (code: string, status: number, details?: { field: string; issue: string }[]) => {
    backend().expectOne((r) => r.url === URL).flush(errorBody(code, details), { status, statusText: 'x' });
    await view();
  };
  return { fixture, root, done: () => done, rereads: () => rereads, view, dialog, button, confirm, refreshing, fail };
}

describe('ReceiptResetDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks for the confirmation naming the receipt, as an alert with the safe answer first', async () => {
    const { dialog, root } = render();
    await settle();
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('SALES.RECEIPTS.RESET.TITLE {"number":"12-345"}');
    expect(root.querySelector('.body p')?.textContent).toBe('SALES.RECEIPTS.RESET.RECEIPT_MESSAGE {"number":"12-345"}');
    expect([...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim())).toEqual(['DOCUMENTS.ACTION.GO_BACK', 'SALES.RECEIPTS.RESET.CONFIRM']);
  });

  it('has its own message for a charge and says a sale has no number', () => {
    const { root } = render({ receiptType: 'charge', number: null });
    expect(root.querySelector('.body p')?.textContent).toBe('SALES.RECEIPTS.RESET.CHARGE_MESSAGE {"number":"SALES.NO_NUMBER"}');
  });

  it('closes without writing when the user goes back', async () => {
    const { button, view, dialog, done } = render();
    button('DOCUMENTS.ACTION.GO_BACK').click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done()).toBe(0);
  });

  it('closes with the button of the heading', async () => {
    const { root, view, dialog } = render();
    await settle();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('writes with the version of the row, closes and tells the page', async () => {
    const { button, view, dialog, done, rereads } = render();
    await settle();
    button('SALES.RECEIPTS.RESET.CONFIRM').click();
    await settle();
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(true);
    request.flush({ data: { id: SALE, invoiced: false, version: 'v2' } });
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done()).toBe(1);
    expect(rereads()).toBe(0);
  });

  describe('failures', () => {
    it.each([
      [404, 'NOT_FOUND', 'ERRORS.API.NOT_FOUND'],
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN'],
    ])('shows the central message of a %i and lets the user try again at once', async (status, code, message) => {
      const { confirm, root, done, rereads, dialog, fail } = render();
      await settle();
      await confirm();
      await fail(code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain(message);
      expect(rereads()).toBe(0);
      expect(root.querySelector('[role="status"]')).toBeNull();
      expect(dialog().hasAttribute('open')).toBe(true);
      expect(done()).toBe(0);
    });

    it('explains a 409 and asks the page to read the list again', async () => {
      const { confirm, root, rereads, fail } = render();
      await settle();
      await confirm();
      await fail('CONFLICT', 409, [{ field: 'status', issue: 'notInvoiced' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.CONFLICT.STATUS_NOTINVOICED');
      expect(rereads()).toBe(1);
      expect(root.querySelector('[role="status"]')?.textContent).toContain('DOCUMENTS.ACTION.REREADING');
    });

    it('tells the sale changed after a 412 and does not confirm until the new read ends', async () => {
      const { confirm, root, rereads, button, refreshing, fail } = render();
      await settle();
      await confirm();
      await fail('PRECONDITION_FAILED', 412);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.STALE');
      expect(rereads()).toBe(1);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(true);
      await refreshing(true);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(true);
      await refreshing(false);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(false);
      expect(root.querySelector('[role="status"]')).toBeNull();
    });

    it('waits for the end of a read that was already running', async () => {
      const { confirm, button, refreshing, fail } = render();
      await settle();
      await refreshing(true);
      await confirm();
      await fail('PRECONDITION_FAILED', 412);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(true);
      await refreshing(false);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(false);
    });

    it('keeps waiting when the page never showed the read as running', async () => {
      const { fixture, confirm, view, button, fail } = render();
      await settle();
      await confirm();
      await fail('PRECONDITION_FAILED', 412);
      fixture.componentRef.setInput('refreshing', true);
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(true);
    });

    it('ignores the changes of the reading while it does not wait', async () => {
      const { refreshing, button } = render();
      await settle();
      await refreshing(true);
      await refreshing(false);
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(false);
    });

    it.each([
      [500, 'INTERNAL_ERROR'],
      [503, 'SERVICE_UNAVAILABLE'],
    ])('leaves the outcome unknown after a %i and reads the list again', async (status, code) => {
      const { confirm, root, rereads, fail } = render();
      await settle();
      await confirm();
      await fail(code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.UNCERTAIN');
      expect(rereads()).toBe(1);
    });

    it('does not write twice while it is waiting', async () => {
      const { fixture, confirm, fail } = render();
      await settle();
      await confirm();
      await fail('PRECONDITION_FAILED', 412);
      await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
      backend().expectNone(URL);
    });

    it('forgets the failure and the wait when it is opened again', async () => {
      const { fixture, confirm, view, root, button, fail } = render();
      await settle();
      await confirm();
      await fail('PRECONDITION_FAILED', 412);
      button('DOCUMENTS.ACTION.GO_BACK').click();
      await view();
      fixture.componentRef.setInput('open', false);
      await view();
      fixture.componentRef.setInput('open', true);
      await view();
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(button('SALES.RECEIPTS.RESET.CONFIRM').disabled).toBe(false);
    });
  });
});
