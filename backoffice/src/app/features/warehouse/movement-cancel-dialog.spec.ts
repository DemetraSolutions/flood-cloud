import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeMovementDetail, fakeMovementRow } from '../../../testing/warehouse';
import { I18nService } from '../../core/i18n/i18n.service';
import { MovementCancelDialog } from './movement-cancel-dialog';
import { MovementDetail } from './warehouse.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/warehouse/movements/665f1c2e9b1d4a0012ab3501/cancellation`;
const CONFIRM = 'WAREHOUSE.CANCEL.CONFIRM';
const BACK = 'WAREHOUSE.CANCEL.GO_BACK';

function render(movement: MovementDetail = fakeMovementDetail(), etag: string | null = '"v1"') {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', permissions: ['warehouse:write'] });
  const fixture = TestBed.createComponent(MovementCancelDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('movement', movement);
  set('etag', etag);
  set('refreshing', false);
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const done: unknown[] = [];
  let rereads = 0;
  fixture.componentInstance.done.subscribe(() => done.push(1));
  fixture.componentInstance.reread.subscribe(() => rereads++);
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const confirm = async () => {
    button(CONFIRM).click();
    await view();
  };
  const refreshing = async (value: boolean) => {
    set('refreshing', value);
    await view();
  };
  const fail = async (code: string, status: number, details?: { field: string; issue: string }[]) => {
    backend().expectOne(URL).flush(errorBody(code, details), { status, statusText: 'x' });
    await view();
  };
  return { fixture, root, done, rereads: () => rereads, view, dialog: () => root.querySelector<HTMLDialogElement>('dialog')!, button, confirm, refreshing, fail };
}

describe('MovementCancelDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('explains the reversal, as an alert with the safe answer first', async () => {
    const { root, dialog } = render();
    await settle();
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(root.querySelector('h2')?.textContent).toBe('WAREHOUSE.CANCEL.TITLE');
    expect(root.querySelector('.body p')?.textContent).toBe('WAREHOUSE.CANCEL.MESSAGE');
    expect(root.querySelectorAll('.body p')).toHaveLength(1);
    expect([...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim())).toEqual([BACK, CONFIRM]);
  });

  it('says the whole operation is canceled, counting the siblings', async () => {
    const { root } = render(fakeMovementDetail({ operation: { id: 'o', kind: 'transfer' }, siblings: [fakeMovementRow()] }));
    await settle();
    expect(root.textContent).toContain('WAREHOUSE.CANCEL.OPERATION {"count":2}');
  });

  it('counts one movement when an operation has no siblings listed', async () => {
    const { root } = render(fakeMovementDetail({ operation: { id: 'o', kind: 'transfer' } }));
    await settle();
    expect(root.textContent).toContain('"count":1');
  });

  it('closes with the button of the heading', async () => {
    const { root, view, dialog } = render();
    await settle();
    root.querySelector<HTMLButtonElement>('header button')!.click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('closes without writing when the user goes back', async () => {
    const { button, view, dialog, done } = render();
    button(BACK).click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done).toEqual([]);
  });

  it('cancels with the version read, closes and tells the page', async () => {
    const { button, view, dialog, done, rereads } = render();
    await settle();
    button(CONFIRM).click();
    await settle();
    const request = backend().expectOne(URL);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('If-Match')).toBe('"v1"');
    request.flush({ data: fakeMovementDetail({ canceled: true }) });
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
    expect(done).toHaveLength(1);
    expect(rereads()).toBe(0);
  });

  it('writes without If-Match when the version is unknown', async () => {
    const { confirm } = render(fakeMovementDetail(), null);
    await settle();
    await confirm();
    const request = backend().expectOne(URL);
    expect(request.request.headers.has('If-Match')).toBe(false);
    request.flush({ data: fakeMovementDetail() });
    await settle();
  });

  it('shows the central message of a 404 and lets the user try again at once', async () => {
    const { confirm, fail, root, rereads, dialog } = render();
    await settle();
    await confirm();
    await fail('NOT_FOUND', 404);
    expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.NOT_FOUND');
    expect(rereads()).toBe(0);
    expect(dialog().hasAttribute('open')).toBe(true);
  });

  it('explains a 409 and asks the page to read the movement again', async () => {
    const { confirm, fail, root, rereads } = render();
    await settle();
    await confirm();
    await fail('CONFLICT', 409, [{ field: 'canceled', issue: 'already' }]);
    expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.ERROR.ALREADY_CANCELED');
    expect(rereads()).toBe(1);
    expect(root.querySelector('[role="status"]')?.textContent).toContain('WAREHOUSE.CANCEL.REREADING');
  });

  it('tells the movement changed after a 412 and confirms again only after the new read', async () => {
    const { confirm, fail, root, rereads, button, refreshing } = render();
    await settle();
    await confirm();
    await fail('PRECONDITION_FAILED', 412);
    expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.ERROR.STALE');
    expect(rereads()).toBe(1);
    expect(button(CONFIRM).disabled).toBe(true);
    await refreshing(true);
    expect(button(CONFIRM).disabled).toBe(true);
    await refreshing(false);
    expect(button(CONFIRM).disabled).toBe(false);
    expect(root.querySelector('[role="status"]')).toBeNull();
  });

  it('waits for the end of a read that was already running', async () => {
    const { confirm, fail, button, refreshing } = render();
    await settle();
    await refreshing(true);
    await confirm();
    await fail('PRECONDITION_FAILED', 412);
    await refreshing(false);
    expect(button(CONFIRM).disabled).toBe(false);
  });

  it('keeps waiting when the page never showed the read as running', async () => {
    const { fixture, confirm, fail, view, button } = render();
    await settle();
    await confirm();
    await fail('PRECONDITION_FAILED', 412);
    fixture.componentRef.setInput('refreshing', true);
    fixture.componentRef.setInput('refreshing', false);
    await view();
    expect(button(CONFIRM).disabled).toBe(true);
  });

  it('ignores the changes of the reading while it does not wait', async () => {
    const { refreshing, button } = render();
    await settle();
    await refreshing(true);
    await refreshing(false);
    expect(button(CONFIRM).disabled).toBe(false);
  });

  it.each([
    [500, 'INTERNAL_ERROR'],
    [503, 'SERVICE_UNAVAILABLE'],
  ])('leaves the outcome unknown after a %i and reads the movement again', async (status, code) => {
    const { confirm, fail, root, rereads } = render();
    await settle();
    await confirm();
    await fail(code, status);
    expect(root.querySelector('fc-form-error')?.textContent).toContain('WAREHOUSE.ERROR.UNCERTAIN_CANCEL');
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
    const { fixture, confirm, fail, view, root, button } = render();
    await settle();
    await confirm();
    await fail('PRECONDITION_FAILED', 412);
    button(BACK).click();
    await view();
    fixture.componentRef.setInput('open', false);
    await view();
    fixture.componentRef.setInput('open', true);
    await view();
    expect(root.querySelector('fc-form-error')).toBeNull();
    expect(button(CONFIRM).disabled).toBe(false);
  });
});
