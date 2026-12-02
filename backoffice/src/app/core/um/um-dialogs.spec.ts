import { TestBed } from '@angular/core/testing';
import { API, backend, failRequest, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { errorOf, findControl, typeInto } from '../../../testing/forms';
import { signIn } from '../../../testing/session';
import { activateUm } from '../../../testing/um';
import { ToastService } from '../../shared/ui/toast/toast.service';
import { I18nService } from '../i18n/i18n.service';
import { UmDialogs } from './um-dialogs';
import { UmMode } from './um-mode';

const PIN = 'PIN.LABEL';
const TEST_PIN = '4821'; // gitleaks:allow (fake test value)

async function render() {
  emulateNativeDialog();
  TestBed.configureTestingModule({ providers: [...provideApiTesting()] });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  signIn({ permissions: ['stats:read'] });
  const um = TestBed.inject(UmMode);
  const fixture = TestBed.createComponent(UmDialogs);
  document.body.appendChild(fixture.nativeElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const view = async () => {
    await settle();
    await fixture.whenStable();
  };
  const openPin = async () => {
    um.pinOpen.set(true);
    await view();
  };
  const submit = async (pin: string) => {
    await typeInto(fixture, PIN, pin);
    root
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await view();
  };
  const isOpen = (index: number) => root.querySelectorAll('dialog')[index].hasAttribute('open');
  return { fixture, root, um, view, openPin, submit, isOpen };
}

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('UmDialogs', () => {
  it('asks for the PIN in a dialog with a neutral title and a numeric password field', async () => {
    const { root, openPin, isOpen } = await render();
    expect(isOpen(0)).toBe(false);
    await openPin();
    expect(isOpen(0)).toBe(true);
    expect(root.querySelector('dialog h2')?.textContent).toContain('UM.PIN.TITLE');
    const field = root.querySelector<HTMLInputElement>('form input')!;
    expect(field.type).toBe('password');
    expect(field.inputMode).toBe('numeric');
  });

  it('turns the mode on with the right PIN and closes', async () => {
    const { um, openPin, submit, isOpen } = await render();
    await openPin();
    const done = submit(TEST_PIN);
    await settle();
    const request = backend().expectOne(`${API}/v1/me/stats-um`);
    expect(request.request.body).toEqual({ pin: TEST_PIN });
    request.flush({ data: { expiresAt: new Date(Date.now() + 60_000).toISOString() } });
    await done;
    expect(um.active()).toBe(true);
    expect(isOpen(0)).toBe(false);
  });

  it('does not send a PIN that is not 3 to 6 digits, and says so on the field', async () => {
    const { fixture, openPin, submit, isOpen } = await render();
    await openPin();
    await submit('12');
    expect(errorOf(fixture, PIN)).toBe('FORM.ISSUE.PATTERN');
    expect(isOpen(0)).toBe(true);
  });

  it('answers a wrong PIN in the dialog and empties the field', async () => {
    const { root, fixture, openPin, submit, um } = await render();
    await openPin();
    const done = submit(TEST_PIN);
    await settle();
    failRequest(backend(), '/v1/me/stats-um', 'UM_PIN_INVALID');
    await done;
    expect(root.querySelector('fc-form-error')?.textContent).toContain('UM.PIN.INVALID');
    expect((findControl(fixture, PIN) as HTMLInputElement).value).toBe('');
    expect(um.active()).toBe(false);
  });

  it('says until what time the attempts are blocked', async () => {
    const { root, openPin, submit } = await render();
    await openPin();
    const done = submit(TEST_PIN);
    await settle();
    failRequest(backend(), '/v1/me/stats-um', 'RATE_LIMITED', {
      headers: { 'Retry-After': '3600' },
    });
    await done;
    expect(root.querySelector('fc-form-error')?.textContent).toContain('UM.PIN.LOCKED {"time"');
  });

  it('uses the generic message for any other failure', async () => {
    const { root, openPin, submit } = await render();
    await openPin();
    const done = submit(TEST_PIN);
    await settle();
    failRequest(backend(), '/v1/me/stats-um', 'INTERNAL_ERROR');
    await done;
    expect(root.querySelector('fc-form-error')?.textContent).toContain('ERRORS.API.INTERNAL_ERROR');
  });

  it('forgets what was typed and the message when the dialog closes', async () => {
    const { root, fixture, um, openPin, submit, view } = await render();
    await openPin();
    const done = submit(TEST_PIN);
    await settle();
    failRequest(backend(), '/v1/me/stats-um', 'UM_PIN_INVALID');
    await done;
    um.pinOpen.set(false);
    await view();
    await openPin();
    expect(root.querySelector('fc-form-error')).toBeNull();
    expect((findControl(fixture, PIN) as HTMLInputElement).value).toBe('');
  });

  describe('turning the mode off', () => {
    it('confirms, asks the server and closes', async () => {
      const { root, um, view, isOpen } = await render();
      activateUm();
      um.offOpen.set(true);
      await view();
      expect(isOpen(1)).toBe(true);
      const confirm = [...root.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
        button.textContent?.includes('UM.OFF.CONFIRM'),
      )!;
      confirm.click();
      await settle();
      backend()
        .expectOne(`${API}/v1/me/stats-um`)
        .flush(null, { status: 204, statusText: 'No Content' });
      await view();
      expect(um.active()).toBe(false);
      expect(isOpen(1)).toBe(false);
    });

    it('tells the user when the server fails, and keeps the mode on', async () => {
      const { root, um, view } = await render();
      activateUm();
      um.offOpen.set(true);
      await view();
      [...root.querySelectorAll<HTMLButtonElement>('button')]
        .find((b) => b.textContent?.includes('UM.OFF.CONFIRM'))!
        .click();
      await settle();
      failRequest(backend(), '/v1/me/stats-um', 'INTERNAL_ERROR');
      await view();
      expect(um.active()).toBe(true);
      expect(TestBed.inject(ToastService).toasts().length).toBe(1);
      expect(um.offOpen()).toBe(false);
    });
  });

  it('shows the error of the field once it was touched, and closes with the cancel button', async () => {
    const { root, fixture, um, openPin, view } = await render();
    await openPin();
    const field = findControl(fixture, PIN);
    field.value = '1';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    await view();
    expect(errorOf(fixture, PIN)).toBe('FORM.ISSUE.PATTERN');
    root.querySelector<HTMLButtonElement>('dialog button[aria-label="COMMON.CLOSE"]')!.click();
    await view();
    expect(um.pinOpen()).toBe(false);
  });

  it('closes the confirmation of turning the mode off with its close button', async () => {
    const { root, um, view } = await render();
    activateUm();
    um.offOpen.set(true);
    await view();
    root
      .querySelectorAll<HTMLButtonElement>('dialog button[aria-label="COMMON.CLOSE"]')[1]!
      .click();
    await view();
    expect(um.offOpen()).toBe(false);
  });

  it('closes the PIN dialog with the cancel button', async () => {
    const { root, um, openPin, view } = await render();
    await openPin();
    [...root.querySelectorAll<HTMLButtonElement>('dialog button')]
      .find((button) => button.textContent?.includes('COMMON.CANCEL'))!
      .click();
    await view();
    expect(um.pinOpen()).toBe(false);
  });
});
