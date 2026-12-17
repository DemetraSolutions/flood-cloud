import { TestBed } from '@angular/core/testing';
import { apiError, cleanUpEditor, renderEditor } from '../../../testing/catalog-editor';
import { provideApiTesting } from '../../../testing/api';
import { fakeIntegrator } from '../../../testing/integrators';
import { ApiError } from '../../core/api/api-error';
import { IntegratorForm } from './integrator-form';

const F = 'INTEGRATORS.FORM';
const NAME = `${F}.NAME`;
const LEGAL = `${F}.LEGAL_NAME`;
const CONTACT = `${F}.SECURITY_CONTACT`;
const TERMS = `${F}.TERMS_VERSION`;
const ADDRESSES = `${F}.ADDRESSES`;
const PER_MINUTE = `${F}.PER_MINUTE`;
const PER_DAY = `${F}.PER_DAY`;
const PASSWORD = `${F}.PASSWORD`;
const BILLS_READ = 'INTEGRATORS.PERMISSION.TABLEBILLS_READ.LABEL';
const PAYMENTS_READ = 'INTEGRATORS.PERMISSION.TABLEPAYMENTS_READ.LABEL';
const PAYMENTS_WRITE = 'INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.LABEL';

async function render(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  const rendered = await renderEditor<Record<string, unknown>, IntegratorForm>(
    IntegratorForm,
    inputs,
  );
  const controlOrNull = (label: string) =>
    [...rendered.root.querySelectorAll('label')].some((l) => l.textContent?.trim() === label)
      ? rendered.control(label)
      : null;
  const permissionsError = () =>
    rendered.root.querySelector('fieldset > div.error[id]')?.textContent?.trim() ?? '';
  const limitsError = () => rendered.root.querySelector('p.error[role=alert]')?.textContent?.trim() ?? '';
  /** Fills a valid new integrator, the password included. */
  const fillNew = async () => {
    await rendered.type(NAME, ' Qodeup ');
    await rendered.type(LEGAL, 'Qodeup S.r.l.');
    await rendered.type(CONTACT, 'sec@example.com');
    await rendered.type(TERMS, '2026-12');
    await rendered.check(BILLS_READ, true);
    await rendered.type(PASSWORD, 'Secret-1234');
  };
  return { ...rendered, controlOrNull, permissionsError, limitsError, fillNew };
}

afterEach(cleanUpEditor);

describe('IntegratorForm: creation', () => {
  it('starts empty, asks the password and can always be saved', async () => {
    const { control, save, controlOrNull } = await render();
    for (const label of [NAME, LEGAL, CONTACT, TERMS, ADDRESSES, PER_MINUTE, PER_DAY]) {
      expect((control(label) as HTMLInputElement).value).toBe('');
    }
    for (const label of [BILLS_READ, PAYMENTS_READ, PAYMENTS_WRITE]) {
      expect((control(label) as HTMLInputElement).checked).toBe(false);
    }
    expect(controlOrNull(PASSWORD)).not.toBeNull();
    expect(save().disabled).toBe(false);
  });

  it('lists the permissions with their description', async () => {
    const { root } = await render();
    expect(root.textContent).toContain('INTEGRATORS.PERMISSION.TABLEBILLS_READ.HINT');
    expect(root.textContent).toContain('INTEGRATORS.PERMISSION.TABLEPAYMENTS_WRITE.HINT');
  });

  it('shows what is missing and sends nothing when submitted empty', async () => {
    const { submit, saved, error, permissionsError, root } = await render();
    await submit();
    expect(saved).toEqual([]);
    for (const label of [NAME, LEGAL, CONTACT, TERMS, PASSWORD]) {
      expect(error(label)).toBe('FORM.ISSUE.REQUIRED');
    }
    expect(permissionsError()).toBe('FORM.ISSUE.REQUIRED');
    expect(root.querySelector('fieldset')?.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('sends the body with the password', async () => {
    const { fillNew, submit, saved } = await render();
    await fillNew();
    await submit();
    expect(saved).toEqual([
      {
        name: 'Qodeup',
        legalName: 'Qodeup S.r.l.',
        securityContact: 'sec@example.com',
        termsVersion: '2026-12',
        maxPermissions: ['tableBills:read'],
        password: 'Secret-1234',
      },
    ]);
  });

  it('sends the allowlist and the limits when given', async () => {
    const { fillNew, type, submit, saved } = await render();
    await fillNew();
    await type(ADDRESSES, '1.1.1.1\n2.2.2.2, 3.3.3.3');
    await type(PER_MINUTE, '60');
    await type(PER_DAY, '1000');
    await submit();
    expect(saved[0]['ipAllowlist']).toEqual(['1.1.1.1', '2.2.2.2', '3.3.3.3']);
    expect(saved[0]['limits']).toEqual({ perMinute: 60, perDay: 1000 });
  });

  it('refuses a wrong e-mail and a version of the terms with other characters', async () => {
    const { fillNew, type, submit, saved, error } = await render();
    await fillNew();
    await type(CONTACT, 'not-an-email');
    await type(TERMS, 'versione 1');
    await type(NAME, 'x'.repeat(101));
    await submit();
    expect(saved).toEqual([]);
    expect(error(CONTACT)).not.toBe('');
    expect(error(TERMS)).not.toBe('');
    expect(error(NAME)).not.toBe('');
  });

  it('refuses more than twenty addresses', async () => {
    const { fillNew, type, submit, saved, error } = await render();
    await fillNew();
    await type(ADDRESSES, Array.from({ length: 21 }, (_, i) => `10.0.0.${i}`).join('\n'));
    await submit();
    expect(saved).toEqual([]);
    expect(error(ADDRESSES)).toBe('FORM.ISSUE.TOO_MANY');
  });

  it('asks both limits or none, and within range', async () => {
    const { fillNew, type, submit, saved, error } = await render();
    await fillNew();
    await type(PER_MINUTE, '10');
    await submit();
    expect(saved).toEqual([]);
    expect(error(PER_DAY)).toBe('FORM.ISSUE.REQUIRED');
    await type(PER_DAY, '10000001');
    await type(PER_MINUTE, '0');
    expect(error(PER_DAY)).toBe('FORM.ISSUE.MAXIMUM');
    expect(error(PER_MINUTE)).toBe('FORM.ISSUE.MINIMUM');
    await type(PER_MINUTE, '6000');
    await type(PER_DAY, '10000000');
    await submit();
    expect(saved).toHaveLength(1);
    expect(saved[0]['limits']).toEqual({ perMinute: 6000, perDay: 10_000_000 });
  });

  it('reminds that the maximum includes the payments', async () => {
    const { check, root } = await render();
    expect(root.querySelector('.warning')).toBeNull();
    await check(PAYMENTS_WRITE, true);
    expect(root.querySelector('.warning')?.textContent).toContain('INTEGRATORS.FORM.PAYMENTS_WARNING');
    await check(PAYMENTS_WRITE, false);
    expect(root.querySelector('.warning')).toBeNull();
  });

  it('shows the validation of the fields once they lose the focus', async () => {
    const { blurAll, error, permissionsError } = await render();
    await blurAll();
    expect(error(NAME)).toBe('FORM.ISSUE.REQUIRED');
    expect(error(PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
    expect(permissionsError()).toBe('FORM.ISSUE.REQUIRED');
  });

  it('prevents the submission from reaching a form around it', async () => {
    const { fixture } = await render();
    const event = new Event('submit', { cancelable: true, bubbles: true });
    const outer = vi.fn();
    (fixture.nativeElement as HTMLElement).addEventListener('submit', outer);
    (fixture.nativeElement as HTMLElement).querySelector('form')!.dispatchEvent(event);
    await fixture.whenStable();
    expect(event.defaultPrevented).toBe(true);
    expect(outer).not.toHaveBeenCalled();
  });

  it('gives up with Cancel, which is locked while saving', async () => {
    const { cancel, cancelled, set } = await render();
    cancel().click();
    expect(cancelled()).toBe(1);
    await set({ busy: true });
    expect((cancel() as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('IntegratorForm: modification', () => {
  const item = fakeIntegrator();

  it('shows the integrator, asks no password and cannot be saved without changes', async () => {
    const { control, save, controlOrNull, root } = await render({ item });
    expect((control(NAME) as HTMLInputElement).value).toBe('Flood Pay');
    expect((control(LEGAL) as HTMLInputElement).value).toBe('Flood S.r.l.');
    expect((control(CONTACT) as HTMLInputElement).value).toBe('sicurezza@example.com');
    expect((control(TERMS) as HTMLInputElement).value).toBe('2026-12');
    expect((control(ADDRESSES) as HTMLInputElement).value).toBe('203.0.113.0/24');
    expect((control(PER_MINUTE) as HTMLInputElement).value).toBe('120');
    expect((control(PER_DAY) as HTMLInputElement).value).toBe('50000');
    expect((control(BILLS_READ) as HTMLInputElement).checked).toBe(true);
    expect((control(PAYMENTS_READ) as HTMLInputElement).checked).toBe(true);
    expect((control(PAYMENTS_WRITE) as HTMLInputElement).checked).toBe(false);
    expect(controlOrNull(PASSWORD)).toBeNull();
    expect(save().disabled).toBe(true);
    expect(root.querySelector('.warning')).toBeNull();
  });

  it('sends only what changed, without the password', async () => {
    const { type, submit, saved, save } = await render({ item });
    await type(NAME, 'Flood Pay 2');
    expect(save().disabled).toBe(false);
    await submit();
    expect(saved).toEqual([{ name: 'Flood Pay 2' }]);
  });

  it('asks the password when the maximum permissions change', async () => {
    const { check, submit, saved, error, type, controlOrNull } = await render({ item });
    await check(PAYMENTS_WRITE, true);
    expect(controlOrNull(PASSWORD)).not.toBeNull();
    await submit();
    expect(saved).toEqual([]);
    expect(error(PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
    await type(PASSWORD, 'Secret-1234');
    await submit();
    expect(saved).toEqual([
      {
        maxPermissions: ['tableBills:read', 'tablePayments:read', 'tablePayments:write'],
        password: 'Secret-1234',
      },
    ]);
  });

  it('asks the password when the allowlist changes, and not when it goes back', async () => {
    const { type, controlOrNull, submit, saved } = await render({ item });
    await type(ADDRESSES, '');
    expect(controlOrNull(PASSWORD)).not.toBeNull();
    await type(PASSWORD, 'Secret-1234');
    await submit();
    expect(saved).toEqual([{ ipAllowlist: null, password: 'Secret-1234' }]);
    await type(ADDRESSES, '203.0.113.0/24');
    expect(controlOrNull(PASSWORD)).toBeNull();
  });

  it('sends null to go back to the default limits, with no password', async () => {
    const { type, submit, saved } = await render({ item });
    await type(PER_MINUTE, '');
    await type(PER_DAY, '');
    await submit();
    expect(saved).toEqual([{ limits: null }]);
  });

  it('cannot remove the permissions all', async () => {
    const { check, type, submit, saved, permissionsError } = await render({ item });
    await check(BILLS_READ, false);
    await check(PAYMENTS_READ, false);
    await type(PASSWORD, 'Secret-1234');
    await submit();
    expect(saved).toEqual([]);
    expect(permissionsError()).toBe('FORM.ISSUE.REQUIRED');
  });
});

describe('IntegratorForm: refusals of the server', () => {
  const item = fakeIntegrator();

  it('shows a name already taken under the name', async () => {
    const { set, error, formError } = await render({ item });
    await set({ error: apiError('CONFLICT', [{ field: 'name', issue: 'taken' }]) });
    expect(error(NAME)).toBe('INTEGRATORS.FORM.NAME_TAKEN');
    expect(formError()).toBeNull();
  });

  it('puts the details of a 422 on their fields', async () => {
    const { set, error, permissionsError, formError, limitsError } = await render({ item });
    await set({
      error: apiError('VALIDATION_ERROR', [
        { field: 'securityContact', issue: 'email' },
        { field: 'maxPermissions.1', issue: 'notAllowed' },
        { field: 'ipAllowlist.0', issue: 'invalid' },
        { field: 'limits', issue: 'incorrect' },
        { field: 'termsVersion', issue: 'pattern' },
      ]),
    });
    expect(error(CONTACT)).toBe('FORM.ISSUE.FORMAT');
    expect(permissionsError()).toBe('FORM.ISSUE.NOT_ALLOWED');
    expect(error(ADDRESSES)).not.toBe('');
    expect(limitsError()).not.toBe('');
    expect(error(PER_MINUTE)).not.toBe('');
    expect(error(PER_DAY)).not.toBe('');
    expect(error(TERMS)).not.toBe('');
    expect(formError()).toBeNull();
  });

  it('shows a wrong password under the password', async () => {
    const { check, set, error, formError, type, control } = await render({ item });
    await check(PAYMENTS_WRITE, true);
    await type(PASSWORD, 'Secret-1234');
    await set({ error: new ApiError({ status: 403, code: 'FORBIDDEN', message: 'x' }) });
    expect(error(PASSWORD)).toBe('INTEGRATORS.ERROR.FORBIDDEN');
    expect((control(PASSWORD) as HTMLInputElement).value).toBe('');
    expect(formError()).toBeNull();
  });

  it('shows any other refusal for the whole form', async () => {
    const { set, formError } = await render({ item });
    await set({ error: new ApiError({ status: 409, code: 'CONFLICT', message: 'x' }) });
    expect(formError()).toBe('INTEGRATORS.ERROR.CONFLICT');
    await set({ error: new ApiError({ status: 429, code: 'RATE_LIMITED', message: 'x' }) });
    expect(formError()).toBe('ERRORS.API.RATE_LIMITED');
  });
});
