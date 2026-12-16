import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { emulateNativeDialog } from '../../../../testing/dialog';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PasswordDialog } from './password-dialog';

@Component({
  imports: [PasswordDialog],
  template: `<fc-password-dialog
    heading="Sospendi"
    message="Sospendere Flood Pay?"
    confirmLabel="Sospendi"
    [danger]="danger()"
    [busy]="busy()"
    [passwordRequired]="passwordRequired()"
    [error]="error()"
    [failure]="failure()"
    [(open)]="open"
    (confirmed)="confirmed.push($event)"
  >
    <p class="extra">Dettaglio</p>
  </fc-password-dialog>`,
})
class Host {
  readonly open = signal(true);
  readonly danger = signal(false);
  readonly busy = signal(false);
  readonly passwordRequired = signal(true);
  readonly error = signal<string | null>(null);
  readonly failure = signal<string | null>(null);
  readonly confirmed: string[] = [];
}

async function render() {
  emulateNativeDialog();
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const fixture = TestBed.createComponent(Host);
  document.body.appendChild(fixture.nativeElement);
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const input = () => root.querySelector<HTMLInputElement>('input[type=password]');
  const footer = () => [...root.querySelectorAll<HTMLButtonElement>('footer button')];
  const type = async (value: string) => {
    const field = input()!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  };
  const submit = async () => {
    const event = new Event('submit', { cancelable: true, bubbles: true });
    root.querySelector('form')!.dispatchEvent(event);
    await fixture.whenStable();
    return event;
  };
  const message = () => root.querySelector('fc-text-field .error, fc-text-field [id$=-error]')?.textContent?.trim() ?? '';
  return { fixture, host: fixture.componentInstance, root, input, footer, type, submit, message };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('PasswordDialog', () => {
  it('shows the heading, the message, the projected content and the password field', async () => {
    const { root, input, footer } = await render();
    expect(root.querySelector('h2')?.textContent).toBe('Sospendi');
    expect(root.querySelector('form p')?.textContent).toBe('Sospendere Flood Pay?');
    expect(root.querySelector('.extra')?.textContent).toBe('Dettaglio');
    expect(input()).not.toBeNull();
    expect(root.querySelector('label')?.textContent?.trim()).toBe('PASSWORD_DIALOG.PASSWORD');
    expect(footer().map((b) => b.textContent?.trim())).toEqual(['COMMON.CANCEL', 'Sospendi']);
    expect(footer()[1].getAttribute('data-variant')).toBe('primary');
    expect(footer()[1].getAttribute('form')).toBe(root.querySelector('form')!.id);
  });

  it('uses the danger variant on request', async () => {
    const { fixture, host, footer } = await render();
    host.danger.set(true);
    await fixture.whenStable();
    expect(footer()[1].getAttribute('data-variant')).toBe('danger');
  });

  it('asks for the password when submitted empty, without emitting', async () => {
    const { host, submit, message } = await render();
    expect(message()).toBe('');
    await submit();
    expect(host.confirmed).toEqual([]);
    expect(message()).toBe('FORM.ISSUE.REQUIRED');
  });

  it('emits the password typed, and stops the submission from reaching an outer form', async () => {
    const { host, type, submit } = await render();
    await type('Secret-1234');
    const event = await submit();
    expect(host.confirmed).toEqual(['Secret-1234']);
    expect(event.defaultPrevented).toBe(true);
    // The dialog stays open until the caller closes it.
    expect(host.open()).toBe(true);
  });

  it('does not let the submission bubble to the form around it', async () => {
    const { root, type } = await render();
    const outer = vi.fn();
    root.addEventListener('submit', outer);
    await type('x');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    expect(outer).not.toHaveBeenCalled();
  });

  it('emits an empty text and shows no field when the password is not asked', async () => {
    const { fixture, host, input, submit } = await render();
    host.passwordRequired.set(false);
    await fixture.whenStable();
    expect(input()).toBeNull();
    await submit();
    expect(host.confirmed).toEqual(['']);
  });

  it('shows the error under the password, ahead of the required message', async () => {
    const { fixture, host, submit, message } = await render();
    host.error.set('Password errata');
    await fixture.whenStable();
    expect(message()).toBe('Password errata');
    await submit();
    expect(message()).toBe('Password errata');
  });

  it('shows the failure for the whole dialog', async () => {
    const { fixture, host, root } = await render();
    expect(root.querySelector('fc-form-error')).toBeNull();
    host.failure.set('Stato non valido');
    await fixture.whenStable();
    expect(root.querySelector('fc-form-error')?.textContent).toContain('Stato non valido');
  });

  it('locks the dialog while busy', async () => {
    const { fixture, host, footer, root } = await render();
    host.busy.set(true);
    await fixture.whenStable();
    expect(footer()[0].disabled).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('header button')!.disabled).toBe(true);
  });

  it('closes with Cancel', async () => {
    const { fixture, host, footer } = await render();
    footer()[0].click();
    await fixture.whenStable();
    expect(host.open()).toBe(false);
  });

  it('follows the native dialog when the user dismisses it', async () => {
    const { fixture, host, root } = await render();
    root.querySelector('dialog')!.dispatchEvent(new Event('close'));
    await fixture.whenStable();
    expect(host.open()).toBe(false);
  });

  it('forgets the password and the required message when it closes', async () => {
    const { fixture, host, input, type, submit, message } = await render();
    await type('Secret-1234');
    host.open.set(false);
    await fixture.whenStable();
    expect(input()).toBeNull();
    host.open.set(true);
    await fixture.whenStable();
    expect(input()!.value).toBe('');
    await submit();
    expect(host.confirmed).toEqual([]);
    host.open.set(false);
    await fixture.whenStable();
    host.open.set(true);
    await fixture.whenStable();
    expect(message()).toBe('');
  });
});
