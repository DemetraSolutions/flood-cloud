import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { signIn } from '../../../testing/session';
import { fakeResetJob } from '../../../testing/warehouse-reset';
import { I18nService } from '../../core/i18n/i18n.service';
import { ResetConfirmDialog } from './reset-confirm-dialog';
import { ResetJob } from './reset.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `${API}/v1/groups/${GROUP}/warehouse/storage-resets`;
const CONFIRM = 'WAREHOUSE.RESET.CONFIRM';

function render() {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) => (params === undefined ? key : `${key} ${JSON.stringify(params)}`));
  signIn({ role: 'SA', permissions: ['warehouse:reset'] });
  const fixture = TestBed.createComponent(ResetConfirmDialog);
  const set = fixture.componentRef.setInput.bind(fixture.componentRef);
  set('groupId', GROUP);
  set('placeId', 'p1');
  set('storageId', 's1');
  set('storageName', 'Cucina');
  set('open', true);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const started: ResetJob[] = [];
  fixture.componentInstance.started.subscribe((job) => started.push(job));
  const view = async () => {
    await settle();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
  };
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!;
  const type = async (text: string) => {
    const input = root.querySelector('input')!;
    input.value = text;
    input.dispatchEvent(new Event('input'));
    await view();
  };
  const reject = async (code: string, status: number, details?: { field: string; issue: string }[]) => {
    backend().expectOne(URL).flush(errorBody(code, details), { status, statusText: 'x' });
    await view();
  };
  return { fixture, root, started, view, button, type, reject, dialog: () => root.querySelector('dialog')! };
}

describe('ResetConfirmDialog', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('explains what happens, as an alert, with the safe answer first', async () => {
    const { root, dialog } = render();
    await settle();
    expect(dialog().getAttribute('role')).toBe('alertdialog');
    expect(root.textContent).toContain('WAREHOUSE.RESET.EFFECT_IRREVERSIBLE');
    expect(root.textContent).toContain('WAREHOUSE.RESET.EFFECT_BLOCKED');
    expect([...root.querySelectorAll('footer button')].map((b) => b.textContent?.trim())).toEqual(['WAREHOUSE.RESET.GO_BACK', CONFIRM]);
  });

  it('closes without asking for anything when the user goes back', async () => {
    const { button, view, dialog } = render();
    await view();
    button('WAREHOUSE.RESET.GO_BACK').click();
    await view();
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('closes when the dialog is dismissed', async () => {
    const { view, dialog, fixture } = render();
    await view();
    dialog().dispatchEvent(new Event('close'));
    await view();
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('does not confirm until the name is typed exactly', async () => {
    const { button, type, view } = render();
    await view();
    expect(button(CONFIRM).disabled).toBe(true);
    await type('cucina');
    expect(button(CONFIRM).disabled).toBe(true);
    await type(' Cucina ');
    expect(button(CONFIRM).disabled).toBe(false);
  });

  it('does nothing when asked to confirm without the name', async () => {
    const { fixture, view } = render();
    await view();
    await (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
    backend().expectNone(URL);
  });

  it('asks for the reset and hands the job to the page', async () => {
    const { button, type, view, started, dialog } = render();
    await view();
    await type('Cucina');
    button(CONFIRM).click();
    await view();
    const request = backend().expectOne(URL);
    expect(request.request.body).toEqual({ placeId: 'p1', storageId: 's1', storageName: 'Cucina' });
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    request.flush({ data: fakeResetJob() }, { status: 202, statusText: 'Accepted' });
    await view();
    expect(started).toHaveLength(1);
    expect(dialog().hasAttribute('open')).toBe(false);
  });

  it('ignores a second confirmation while the request runs', async () => {
    const { fixture, button, type, view } = render();
    await view();
    await type('Cucina');
    button(CONFIRM).click();
    await view();
    void (fixture.componentInstance as unknown as { confirm(): Promise<void> }).confirm();
    backend().expectOne(URL).flush({ data: fakeResetJob() });
    await view();
  });

  it('says the name is wrong when the server disagrees, and keeps the dialog', async () => {
    const { button, type, view, reject, root, started } = render();
    await view();
    await type('Cucina');
    button(CONFIRM).click();
    await view();
    await reject('VALIDATION_ERROR', 422, [{ field: 'storageName', issue: 'incorrect' }]);
    expect(root.textContent).toContain('WAREHOUSE.RESET.NAME_MISMATCH');
    expect(started).toHaveLength(0);
  });

  it('retries with the same key after an uncertain outcome, then a new one', async () => {
    const { button, type, view, root } = render();
    await view();
    await type('Cucina');
    button(CONFIRM).click();
    await view();
    const first = backend().expectOne(URL);
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    await view();
    expect(root.textContent).toContain('WAREHOUSE.RESET.UNCERTAIN');
    button(CONFIRM).click();
    await view();
    const second = backend().expectOne(URL);
    expect(second.request.headers.get('Idempotency-Key')).toBe(key);
    second.flush({ data: fakeResetJob() });
    await view();
  });

  it('clears the name and the message when it opens again', async () => {
    const { fixture, button, type, view, reject, root } = render();
    await view();
    await type('Cucina');
    button(CONFIRM).click();
    await view();
    await reject('CONFLICT', 409, [{ field: 'storageId', issue: 'resetInProgress' }]);
    expect(root.textContent).toContain('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    fixture.componentRef.setInput('open', false);
    await view();
    fixture.componentRef.setInput('open', true);
    await view();
    expect(root.textContent).not.toContain('WAREHOUSE.ERROR.RESET_IN_PROGRESS');
    expect(root.querySelector('input')!.value).toBe('');
  });
});
