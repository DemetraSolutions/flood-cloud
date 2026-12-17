import { TestBed } from '@angular/core/testing';
import { provideApiTesting } from '../../../testing/api';
import { apiError, cleanUpEditor, renderEditor } from '../../../testing/catalog-editor';
import { ApiError } from '../../core/api/api-error';
import { IntegratorKeyForm } from './integrator-key-form';

const K = 'INTEGRATORS.KEY';
const JWK = `${K}.JWK`;
const EXPIRES = `${K}.EXPIRES`;
const PASSWORD = 'INTEGRATORS.FORM.PASSWORD';
const X = 'f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU';
const Y = 'x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0';
const PUBLIC = { kty: 'EC', crv: 'P-256', x: X, y: Y };

async function render() {
  // The form judges the day against the clock: fix it (12/16/2026, 10:00 UTC).
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T10:00:00.000Z'));
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  const rendered = await renderEditor<Record<string, unknown>, IntegratorKeyForm>(IntegratorKeyForm);
  const jwkMessage = () => rendered.error(JWK);
  const warning = () => rendered.root.querySelector('p.warning')?.textContent?.trim() ?? null;
  const fill = async (jwk: object | string = PUBLIC, day = '2027-01-31', password = 'Secret-1234') => {
    await rendered.type(JWK, typeof jwk === 'string' ? jwk : JSON.stringify(jwk));
    await rendered.type(EXPIRES, day);
    await rendered.type(PASSWORD, password);
  };
  return { ...rendered, jwkMessage, warning, fill };
}

afterEach(() => {
  vi.useRealTimers();
  cleanUpEditor();
});

describe('IntegratorKeyForm', () => {
  it('starts empty and explains what to paste', async () => {
    const { control, jwkMessage, warning, root } = await render();
    expect((control(JWK) as HTMLInputElement).value).toBe('');
    expect((control(EXPIRES) as HTMLInputElement).value).toBe('');
    expect((control(PASSWORD) as HTMLInputElement).value).toBe('');
    expect(jwkMessage()).toBe('');
    expect(warning()).toBeNull();
    expect(root.textContent).toContain('INTEGRATORS.KEY.INTRO');
  });

  it('sends only the public members, the last second of the day and the password', async () => {
    const { fill, submit, saved } = await render();
    await fill({ ...PUBLIC, kid: 'mine', use: 'sig', alg: 'ES256' });
    await submit();
    expect(saved).toEqual([
      {
        jwk: PUBLIC,
        expiresAt: '2027-01-31T23:59:59.000Z',
        password: 'Secret-1234',
      },
    ]);
    expect(Object.keys((saved[0]['jwk'] as object))).toEqual(['kty', 'crv', 'x', 'y']);
  });

  it('shows what is missing and sends nothing when submitted empty', async () => {
    const { submit, saved, error, jwkMessage } = await render();
    await submit();
    expect(saved).toEqual([]);
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.EMPTY');
    expect(error(EXPIRES)).toBe('FORM.ISSUE.REQUIRED');
    expect(error(PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
  });

  it.each([
    ['private', { ...PUBLIC, d: 'AAAA' }],
    ['not an object', '[1,2]'],
    ['not JSON', '{nope'],
    ['not EC', { ...PUBLIC, kty: 'RSA' }],
    ['incomplete', { kty: 'EC', crv: 'P-256', x: X }],
  ])('refuses a %s key and never emits it', async (_name, jwk) => {
    const { fill, submit, saved } = await render();
    await fill(jwk);
    await submit();
    expect(saved).toEqual([]);
  });

  it('says why each kind of paste is refused', async () => {
    const { type, blurAll, jwkMessage } = await render();
    await type(JWK, '{nope');
    await blurAll();
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.NOTJSON');
    await type(JWK, JSON.stringify({ ...PUBLIC, crv: 'P-384' }));
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.NOTEC');
    await type(JWK, JSON.stringify({ kty: 'EC', crv: 'P-256', x: 'a b', y: Y }));
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.INCOMPLETE');
    await type(JWK, JSON.stringify(PUBLIC));
    expect(jwkMessage()).toBe('');
  });

  it('warns loudly when a private key is pasted, and takes the warning back when it is removed', async () => {
    const { type, submit, saved, jwkMessage, warning } = await render();
    await type(JWK, JSON.stringify({ ...PUBLIC, d: 'SECRET' }));
    expect(warning()).toContain('INTEGRATORS.KEY.PRIVATE_WARNING');
    await submit();
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.EMPTY');
    expect(saved).toEqual([]);
    await type(JWK, JSON.stringify(PUBLIC));
    expect(warning()).toBeNull();
  });

  it('wipes a private key from the field as soon as it is pasted, keeping the warning', async () => {
    const { type, control, warning, root, fixture } = await render();
    await type(JWK, JSON.stringify({ ...PUBLIC, d: 'SECRET' }));
    for (let i = 0; i < 3; i++) {
      fixture.detectChanges();
      await fixture.whenStable();
    }
    expect((control(JWK) as unknown as HTMLTextAreaElement).value).toBe('');
    expect(root.textContent).not.toContain('SECRET');
    expect(warning()).toContain('INTEGRATORS.KEY.PRIVATE_WARNING');
  });

  it('sets the field of the key against autofill, spell checking and capitals', async () => {
    const { control } = await render();
    const field = control(JWK);
    expect(field.getAttribute('spellcheck')).toBe('false');
    expect(field.getAttribute('autocomplete')).toBe('off');
    expect(field.getAttribute('autocapitalize')).toBe('off');
  });

  it('never emits a key with a private member, with every other field valid', async () => {
    const { fill, submit, saved, root } = await render();
    for (const member of ['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']) {
      await fill({ ...PUBLIC, [member]: 'SECRET' });
      await submit();
      expect(root.querySelector('p.warning')).not.toBeNull();
    }
    expect(saved).toEqual([]);
  });

  it('accepts the first and the last day', async () => {
    const { fill, submit, saved, type } = await render();
    await fill(PUBLIC, '2026-12-17');
    await submit();
    expect(saved[0]['expiresAt']).toBe('2026-12-17T23:59:59.000Z');
    await type(EXPIRES, '2028-12-14');
    await submit();
    expect(saved[1]['expiresAt']).toBe('2028-12-14T23:59:59.000Z');
  });

  it('refuses a day that is too soon or too far', async () => {
    const { fill, submit, saved, type, error } = await render();
    await fill(PUBLIC, '2026-12-16');
    await submit();
    expect(error(EXPIRES)).toBe('FORM.ISSUE.MINIMUM');
    await type(EXPIRES, '2028-12-15');
    await submit();
    expect(error(EXPIRES)).toBe('FORM.ISSUE.MAXIMUM');
    expect(saved).toEqual([]);
  });

  it('asks the password', async () => {
    const { fill, submit, saved, error } = await render();
    await fill(PUBLIC, '2027-01-31', '');
    await submit();
    expect(saved).toEqual([]);
    expect(error(PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
  });

  it('shows the validation of the fields once they lose the focus', async () => {
    const { blurAll, error } = await render();
    await blurAll();
    expect(error(EXPIRES)).toBe('FORM.ISSUE.REQUIRED');
    expect(error(PASSWORD)).toBe('FORM.ISSUE.REQUIRED');
  });

  it('prevents the submission from reaching a form around it', async () => {
    const { fixture } = await render();
    const outer = vi.fn();
    const root = fixture.nativeElement as HTMLElement;
    root.addEventListener('submit', outer);
    const event = new Event('submit', { cancelable: true, bubbles: true });
    root.querySelector('form')!.dispatchEvent(event);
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

describe('IntegratorKeyForm: refusals of the server', () => {
  it.each([
    ['taken', 'INTEGRATORS.KEY.ERROR.TAKEN'],
    ['tooMany', 'INTEGRATORS.KEY.ERROR.TOO_MANY'],
    ['incorrect', 'INTEGRATORS.KEY.ERROR.INCORRECT'],
    ['enum', 'FORM.ISSUE.ENUM'],
  ])('shows the issue %s of the key under it', async (issue, message) => {
    const { set, jwkMessage, formError } = await render();
    await set({ error: apiError('VALIDATION_ERROR', [{ field: 'jwk', issue }]) });
    expect(jwkMessage()).toBe(message);
    expect(formError()).toBeNull();
  });

  it('keeps the message of the paste ahead of the one of the server', async () => {
    const { set, type, blurAll, jwkMessage } = await render();
    await type(JWK, '{nope');
    await blurAll();
    await set({ error: apiError('VALIDATION_ERROR', [{ field: 'jwk', issue: 'taken' }]) });
    expect(jwkMessage()).toBe('INTEGRATORS.KEY.JWK_ERROR.NOTJSON');
  });

  it('shows the issue of the key on the key of the day of expiry', async () => {
    const { set, error } = await render();
    await set({ error: apiError('VALIDATION_ERROR', [{ field: 'expiresAt', issue: 'maximum' }]) });
    expect(error(EXPIRES)).toBe('FORM.ISSUE.MAXIMUM');
  });

  it('shows a wrong password under the password', async () => {
    const { set, error, formError, type, control } = await render();
    await type(PASSWORD, 'Secret-1234');
    await set({ error: new ApiError({ status: 403, code: 'FORBIDDEN', message: 'x' }) });
    expect(error(PASSWORD)).toBe('INTEGRATORS.ERROR.FORBIDDEN');
    expect((control(PASSWORD) as HTMLInputElement).value).toBe('');
    expect(formError()).toBeNull();
  });

  it('shows any other refusal for the whole form', async () => {
    const { set, formError } = await render();
    await set({ error: new ApiError({ status: 409, code: 'CONFLICT', message: 'x' }) });
    expect(formError()).toBe('INTEGRATORS.ERROR.CONFLICT');
  });
});
