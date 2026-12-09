import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDocument, fakePassive } from '../../../testing/documents';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { DocumentActionDialog } from './document-action-dialog';
import { DocumentAction, DocumentDetail } from './documents.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}/documents`;

function render(action: DocumentAction, document: DocumentDetail = fakeDocument(), etag: string | null = '"v1"') {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', permissions: ['documents:write'] });
  const fixture = TestBed.createComponent(DocumentActionDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('action', action);
  set('groupId', GROUP);
  set('document', document);
  set('etag', etag);
  set('refreshing', false);
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const done: DocumentAction[] = [];
  let rereads = 0;
  fixture.componentInstance.done.subscribe((value) => done.push(value));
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
    button(`DOCUMENTS.ACTION.${action.toUpperCase()}_CONFIRM`).click();
    await view();
  };
  const refreshing = async (value: boolean) => {
    set('refreshing', value);
    await view();
  };
  return { fixture, root, done, rereads: () => rereads, view, dialog, button, confirm, refreshing };
}

describe('DocumentActionDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('asks for the confirmation naming the document, as an alert with the safe answer first', async () => {
    const { dialog, root, button } = render('resend');
    await settle();
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('DOCUMENTS.ACTION.RESEND_TITLE {"number":"FT 12"}');
    expect(root.querySelector('.body p')?.textContent).toBe('DOCUMENTS.ACTION.RESEND_MESSAGE {"number":"FT 12"}');
    const buttons = [...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(['DOCUMENTS.ACTION.GO_BACK', 'DOCUMENTS.ACTION.RESEND_CONFIRM']);
    expect(button('DOCUMENTS.ACTION.RESEND_CONFIRM').getAttribute('data-variant')).toBe('primary');
  });

  it('names the document by its number, or says it has none', () => {
    expect(render('manual', fakeDocument({ displayNumber: null, number: 5 })).root.querySelector('h2')?.textContent).toContain('"number":"5"');
  });

  it('says the document has no number', () => {
    expect(render('manual', fakeDocument({ displayNumber: null, number: null })).root.querySelector('h2')?.textContent).toContain('"number":"DOCUMENTS.NO_NUMBER"');
  });

  it('shows the delete in danger colors, with its own message for a passive invoice', () => {
    const plain = render('delete', fakeDocument({ type: 'delivery' }));
    expect(plain.root.querySelector('.body p')?.textContent).toContain('DOCUMENTS.ACTION.DELETE_MESSAGE');
    expect(plain.button('DOCUMENTS.ACTION.DELETE_CONFIRM').getAttribute('data-variant')).toBe('danger');
  });

  it('shows the message of the delete of a passive invoice', () => {
    expect(render('delete', fakePassive()).root.querySelector('.body p')?.textContent).toContain('DOCUMENTS.ACTION.DELETE_PASSIVE_MESSAGE');
  });

  it('closes without writing when the user goes back', async () => {
    const { button, view, dialog, done } = render('reset');
    button('DOCUMENTS.ACTION.GO_BACK').click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done).toEqual([]);
  });

  describe.each([
    ['resend', 'POST', `${BASE}/${DOC}/resend`],
    ['manual', 'POST', `${BASE}/${DOC}/manual`],
    ['reset', 'POST', `${BASE}/${DOC}/invoicing-reset`],
    ['delete', 'DELETE', `${BASE}/${DOC}`],
  ] as const)('%s', (action, method, url) => {
    it('writes with the version read, closes and tells the page', async () => {
      const { button, view, dialog, done, rereads } = render(action, fakeDocument({ type: 'delivery' }));
      await settle();
      button(`DOCUMENTS.ACTION.${action.toUpperCase()}_CONFIRM`).click();
      await settle();
      const request = backend().expectOne((r) => r.url === url);
      expect(request.request.method).toBe(method);
      expect(request.request.headers.get('If-Match')).toBe('"v1"');
      expect(button(`DOCUMENTS.ACTION.${action.toUpperCase()}_CONFIRM`).disabled).toBe(true);
      request.flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
      expect(done).toEqual([action]);
      expect(rereads()).toBe(0);
    });
  });

  it('deletes a passive invoice with its own route', async () => {
    const { confirm } = render('delete', fakePassive());
    await settle();
    await confirm();
    const request = backend().expectOne((r) => r.url === `${BASE}/passive/${DOC}`);
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await settle();
  });

  describe('failures', () => {
    const fail = async (view: () => Promise<void>, url: string, code: string, status: number, details?: { field: string; issue: string }[]) => {
      backend()
        .expectOne((r) => r.url === url)
        .flush(errorBody(code, details), { status, statusText: 'x' });
      await view();
    };

    it.each([
      [404, 'NOT_FOUND', 'ERRORS.API.NOT_FOUND'],
      [403, 'FORBIDDEN', 'ERRORS.API.FORBIDDEN'],
    ])('shows the central message of a %i and lets the user try again at once', async (status, code, message) => {
      const { confirm, view, root, done, rereads, dialog } = render('manual');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain(message);
      expect(rereads()).toBe(0);
      expect(root.querySelector('[role="status"]')).toBeNull();
      expect(dialog().hasAttribute('open')).toBe(true);
      expect(done).toEqual([]);
    });

    it('explains a 409 and asks the page to read the document again', async () => {
      const { confirm, view, root, rereads } = render('resend');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/resend`, 'CONFLICT', 409, [{ field: 'queue', issue: 'inFlight' }]);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.CONFLICT.QUEUE_INFLIGHT');
      expect(rereads()).toBe(1);
      expect(root.querySelector('[role="status"]')?.textContent).toContain('DOCUMENTS.ACTION.REREADING');
    });

    it('tells the document changed after a 412 and does not confirm until the new read ends', async () => {
      const { confirm, view, root, rereads, button, refreshing } = render('manual');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, 'PRECONDITION_FAILED', 412);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.STALE');
      expect(rereads()).toBe(1);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(true);
      // The page starts reading: still waiting. When the read ends the dialog can confirm again.
      await refreshing(true);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(true);
      await refreshing(false);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(false);
      expect(root.querySelector('[role="status"]')).toBeNull();
    });

    it('waits for the end of a read that was already running', async () => {
      const { confirm, view, button, refreshing } = render('manual');
      await settle();
      await refreshing(true);
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, 'PRECONDITION_FAILED', 412);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(true);
      await refreshing(false);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(false);
    });

    it('keeps waiting when the page never showed the read as running', async () => {
      const { fixture, confirm, view, button } = render('manual');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, 'PRECONDITION_FAILED', 412);
      fixture.componentRef.setInput('refreshing', true);
      fixture.componentRef.setInput('refreshing', false);
      await view();
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(true);
    });

    it('closes with the button of the heading', async () => {
      const { root, view, dialog } = render('manual');
      await settle();
      root.querySelector<HTMLButtonElement>('header button')!.click();
      await view();
      expect(dialog().hasAttribute('open')).toBe(false);
    });

    it('ignores the changes of the reading while it does not wait', async () => {
      const { refreshing, button } = render('manual');
      await settle();
      await refreshing(true);
      await refreshing(false);
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(false);
    });

    it.each([
      [500, 'INTERNAL_ERROR'],
      [503, 'SERVICE_UNAVAILABLE'],
    ])('leaves the outcome unknown after a %i and reads the document again', async (status, code) => {
      const { confirm, view, root, rereads } = render('delete');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}`, code, status);
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.UNCERTAIN');
      expect(rereads()).toBe(1);
    });

    it('leaves the outcome unknown when there is no answer', async () => {
      const { confirm, view, root, rereads } = render('resend');
      await settle();
      await confirm();
      backend().expectOne((r) => r.url === `${BASE}/${DOC}/resend`).error(new ProgressEvent('error'));
      await view();
      expect(root.querySelector('fc-form-error')?.textContent).toContain('DOCUMENTS.ACTION.UNCERTAIN');
      expect(rereads()).toBe(1);
    });

    it('does not write twice while it is waiting', async () => {
      const { fixture, confirm, view } = render('manual');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, 'PRECONDITION_FAILED', 412);
      await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
      backend().expectNone((r) => r.url === `${BASE}/${DOC}/manual`);
    });

    it('forgets the failure and the wait when it is opened again', async () => {
      const { fixture, confirm, view, root, button } = render('manual');
      await settle();
      await confirm();
      await fail(view, `${BASE}/${DOC}/manual`, 'PRECONDITION_FAILED', 412);
      button('DOCUMENTS.ACTION.GO_BACK').click();
      await view();
      fixture.componentRef.setInput('open', false);
      await view();
      fixture.componentRef.setInput('open', true);
      await view();
      expect(root.querySelector('fc-form-error')).toBeNull();
      expect(button('DOCUMENTS.ACTION.MANUAL_CONFIRM').disabled).toBe(false);
    });
  });
});
