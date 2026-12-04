import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { TableStatesClear } from './table-states-clear';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const PUB = '665f1c2e9b1d4a0012ab34b4';
const URL = (place: string) => `${API}/v1/groups/${GROUP}/places/${place}/table-states`;

function render(preselected = '') {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', permissions: ['tableStates:read', 'tableStates:clear'] });
  const fixture = TestBed.createComponent(TableStatesClear);
  fixture.componentRef.setInput('groupId', GROUP);
  fixture.componentRef.setInput('places', [
    { value: BAR, label: 'Bar Centrale' },
    { value: PUB, label: 'Pub Nord' },
  ]);
  fixture.componentRef.setInput('preselected', preselected);
  const cleared = vi.fn();
  fixture.componentInstance.cleared.subscribe(cleared);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const dialog = () => root.querySelector<HTMLDialogElement>('dialog')!;
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  const open = async () => {
    button('TABLE_STATES.CLEAR.ACTION').click();
    await view();
  };
  const choose = async (value: string) => {
    const select = root.querySelector<HTMLSelectElement>('dialog select')!;
    select.value = value;
    select.dispatchEvent(new Event('change'));
    await view();
  };
  const confirm = async () => {
    button('TABLE_STATES.CLEAR.CONFIRM').click();
    await view();
  };
  const toasts = () =>
    TestBed.inject(ToastService)
      .toasts()
      .map((t) => `${t.kind}: ${t.message}`);
  return { fixture, root, view, dialog, button, open, choose, confirm, cleared, toasts };
}

describe('TableStatesClear', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows only the button until the user asks', () => {
    const { dialog } = render();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('opens a warning that says what the clean-up does and asks for a place', async () => {
    const { open, dialog, root, button } = render();
    await open();
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    const text = root.querySelector('dialog')!.textContent;
    for (const key of ['EFFECT_DELETE', 'EFFECT_REFILL', 'EFFECT_BACKUP', 'EFFECT_FINAL']) {
      expect(text).toContain(`TABLE_STATES.CLEAR.${key}`);
    }
    expect(text).not.toContain('TABLE_STATES.CLEAR.QUESTION');
    expect(button('TABLE_STATES.CLEAR.CONFIRM').disabled).toBe(true);
  });

  it('starts with the place the page is filtered by and names it in the question', async () => {
    const { open, root, button } = render(PUB);
    await open();
    expect(root.querySelector('dialog')!.textContent).toContain(
      'TABLE_STATES.CLEAR.QUESTION {"place":"Pub Nord"}',
    );
    expect(button('TABLE_STATES.CLEAR.CONFIRM').disabled).toBe(false);
  });

  it('does not delete for a place the user does not see (a filter of the URL may name any)', async () => {
    const { open, button } = render('665f1c2e9b1d4a0012ab34ff');
    await open();
    expect(button('TABLE_STATES.CLEAR.CONFIRM').disabled).toBe(true);
  });

  it('deletes the checks of the chosen place, reports it and asks the page to read again', async () => {
    const { open, choose, confirm, dialog, cleared, toasts, view } = render();
    await open();
    await choose(BAR);
    await confirm();
    const request = backend().expectOne(
      (r) => r.url === URL(BAR) && r.params.get('confirm') === 'true',
    );
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(cleared).toHaveBeenCalledOnce();
    expect(toasts()).toEqual(['success: TABLE_STATES.CLEAR.DONE {"place":"Bar Centrale"}']);
  });

  it('forgets the last failure and the choice when it is opened again', async () => {
    const { open, choose, confirm, button, view, root } = render(BAR);
    await open();
    await choose(PUB);
    await confirm();
    backend()
      .expectOne((r) => r.url === URL(PUB))
      .flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
    await view();
    expect(root.querySelector('fc-form-error')).not.toBeNull();
    button('COMMON.CANCEL').click();
    await view();
    await open();
    expect(root.querySelector('fc-form-error')).toBeNull();
    expect(root.querySelector('dialog select')).toHaveProperty('value', BAR);
  });

  it.each([
    [404, 'NOT_FOUND', undefined, 'TABLE_STATES.CLEAR.NOT_FOUND'],
    [503, 'SERVICE_UNAVAILABLE', undefined, 'TABLE_STATES.CLEAR.INTERRUPTED'],
    [429, 'RATE_LIMITED', '120', 'ERRORS.API.RATE_LIMITED_WAIT'],
    [403, 'FORBIDDEN', undefined, 'ERRORS.API.FORBIDDEN'],
  ])('keeps the dialog open and explains a %s', async (status, code, retryAfter, message) => {
    const { open, confirm, dialog, cleared, toasts, view, root, button } = render(BAR);
    await open();
    await confirm();
    expect(button('TABLE_STATES.CLEAR.CONFIRM').getAttribute('aria-busy')).toBe('true');
    backend()
      .expectOne((r) => r.url === URL(BAR))
      .flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
    await view();
    expect(dialog().hasAttribute('open')).toBe(true);
    expect(root.querySelector('fc-form-error')!.textContent).toContain(message);
    // An interrupted clean-up may have deleted part of the checks: the page reads again.
    expect(cleared).toHaveBeenCalledTimes(code === 'SERVICE_UNAVAILABLE' ? 1 : 0);
    expect(toasts()).toEqual([]);
    expect(button('TABLE_STATES.CLEAR.CONFIRM').getAttribute('aria-busy')).toBeNull();
  });

  it('sends one request even when confirm is called twice in a row', async () => {
    const { open, fixture, view } = render(BAR);
    await open();
    const confirm = (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm;
    const first = confirm.call(fixture.componentInstance);
    const second = confirm.call(fixture.componentInstance);
    backend()
      .expectOne((r) => r.url === URL(BAR))
      .flush(null, { status: 204, statusText: 'No Content' });
    await Promise.all([first, second]);
    await view();
  });

  it('closes without deleting when the user cancels', async () => {
    const { open, button, dialog, view } = render(BAR);
    await open();
    button('COMMON.CANCEL').click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('follows the dialog when it closes by itself (Esc or the close button)', async () => {
    const { open, dialog, view } = render(BAR);
    await open();
    dialog().dispatchEvent(new Event('close'));
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    await open();
    expect(dialog().hasAttribute('open')).toBe(true);
  });
});
