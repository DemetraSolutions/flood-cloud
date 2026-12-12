import { Provider } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { emulateNativeDialog } from '../../../testing/dialog';
import { fakeDealer } from '../../../testing/dealers';
import { errorOf, findControl } from '../../../testing/forms';
import { fakeFliteAccount } from '../../../testing/flite';
import { signIn } from '../../../testing/session';
import { AppConfig } from '../../core/config/app-config';
import { I18nService } from '../../core/i18n/i18n.service';
import { Profile } from '../../core/session/session.types';
import { ActionOutcome } from '../../shared/ui/action-bar/action-outcome';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';
import { FliteForm } from './flite-form';
import { FliteAccount } from './flite.types';

const ID = '665f1c2e9b1d4a0012ab34f1';
const DEALER_1 = '665f1c2e9b1d4a0012ab34d1';
const DEALER_2 = '665f1c2e9b1d4a0012ab34d2';
const LIST = `${API}/v1/flite/accounts`;
const ITEM = `${LIST}/${ID}`;
const COUNTRIES = `${API}/v1/countries`;
const DEALERS = `${API}/v1/dealers`;
const PSA = ['flite:read', 'flite:write', 'dealers:read', 'profile:read'];
const DEALER = ['flite:read', 'flite:write', 'profile:read'];
const READ_ONLY = ['flite:read', 'dealers:read', 'profile:read'];

const AREAS = [
  { code: 'MI', name: 'Milano' },
  { code: 'RM', name: 'Roma' },
  { code: 'LT', name: 'Latina' },
];
const DEALER_LIST = [
  fakeDealer({ id: DEALER_1, businessName: 'Dealer Nord Srl' }),
  fakeDealer({ id: DEALER_2, businessName: 'Dealer Sud Srl' }),
];

const L = {
  active: 'FLITE.FIELD.ACTIVE',
  demo: 'FLITE.FIELD.DEMO',
  expiration: 'FLITE.FIELD.EXPIRATION',
  dealer: 'FLITE.FIELD.DEALER',
  companyName: 'FLITE.FIELD.COMPANY_NAME',
  vat: 'FLITE.FIELD.VAT',
  fiscalCode: 'FLITE.FIELD.FISCAL_CODE',
  companyAddress: 'FLITE.FIELD.COMPANY_ADDRESS',
  companyZip: 'FLITE.FIELD.COMPANY_ZIP',
  companyCity: 'FLITE.FIELD.COMPANY_CITY',
  companyProvince: 'FLITE.FIELD.COMPANY_PROVINCE',
  storeName: 'FLITE.FIELD.STORE_NAME',
  storeAddress: 'FLITE.FIELD.STORE_ADDRESS',
  storeZip: 'FLITE.FIELD.STORE_ZIP',
  storeCity: 'FLITE.FIELD.STORE_CITY',
  storeProvince: 'FLITE.FIELD.STORE_PROVINCE',
  phone: 'FLITE.FIELD.PHONE',
  storeEmail: 'FLITE.FIELD.STORE_EMAIL',
  name: 'FLITE.FIELD.NAME',
  surname: 'FLITE.FIELD.SURNAME',
  email: 'FLITE.FIELD.EMAIL',
  repeat: 'FLITE.FIELD.EMAIL_REPEAT',
  password: 'FLITE.FIELD.PASSWORD',
  newPassword: 'FLITE.FIELD.NEW_PASSWORD',
};

interface Reads {
  /** The account the page reads; `'skip'` leaves the request pending. */
  item?: FliteAccount | 'skip';
  etag?: string;
  /** The page shows an existing account whatever the URL it was opened with (after a creation). */
  edit?: boolean;
}

const fail = (code: string, status = 500, details?: { field: string; issue: string }[]) =>
  [errorBody(code, details), { status, statusText: 'x' }] as const;

async function render(
  url: string,
  profile: Partial<Profile> = {},
  reads: Reads | null = {},
  extra: Provider[] = [],
) {
  emulateNativeDialog();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      ...extra,
      provideRouter(
        [
          { path: 'flite/new', component: FliteForm, canDeactivate: [confirmLeaveGuard] },
          { path: 'flite/:accountId', component: FliteForm, canDeactivate: [confirmLeaveGuard] },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'PSA', permissions: PSA, ...profile });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(url);
  const scope = {
    get nativeElement() {
      return harness.routeNativeElement;
    },
  } as unknown as ComponentFixture<unknown>;
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  /** Answers the reads the page makes when it opens. */
  const answer = async (o: Reads = {}) => {
    await settle();
    harness.detectChanges();
    await settle();
    for (const request of backend().match(COUNTRIES)) {
      request.flush({ data: [{ code: 'IT', name: 'Italia', areas: AREAS }], page: { limit: 100, next: null } });
    }
    for (const request of backend().match((r) => r.url === DEALERS)) {
      request.flush({ data: DEALER_LIST, page: { limit: 100, next: null } });
    }
    if ((o.edit ?? !url.endsWith('/new')) && o.item !== 'skip') {
      backend()
        .expectOne(ITEM)
        .flush({ data: o.item ?? fakeFliteAccount() }, { headers: { ETag: o.etag ?? '"v1"' } });
    }
    await view();
  };
  if (reads !== null) {
    await answer(reads);
  }
  const el = () => harness.routeNativeElement as HTMLElement;
  const page = () => harness.routeDebugElement!.componentInstance as FliteForm;
  const type = async (label: string, value: string) => {
    const control = findControl(scope, label);
    control.value = value;
    control.dispatchEvent(new Event(control instanceof HTMLSelectElement ? 'change' : 'input'));
    await view();
  };
  const blur = async (label: string) => {
    findControl(scope, label).dispatchEvent(new Event('blur'));
    await view();
  };
  const check = async (label: string, checked: boolean) => {
    const control = findControl(scope, label) as HTMLInputElement;
    control.checked = checked;
    control.dispatchEvent(new Event('change'));
    await view();
  };
  const submit = async () => {
    el().querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await view();
  };
  const save = () => el().querySelector<HTMLButtonElement>('button[type=submit]');
  const formError = () => el().querySelector('fc-form-error')?.textContent?.trim() ?? null;
  const button = (text: string) =>
    [...el().querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    );
  const options = (label: string) =>
    [...(findControl(scope, label) as HTMLSelectElement).options].map((o) => o.value);
  const value = (label: string) => findControl(scope, label).value;
  return {
    el,
    page,
    view,
    answer,
    type,
    blur,
    check,
    submit,
    save,
    formError,
    button,
    options,
    value,
    router: TestBed.inject(Router),
    control: (label: string) => findControl(scope, label),
    error: (label: string) => errorOf(scope, label),
  };
}

type Page = Awaited<ReturnType<typeof render>>;

/** Fills a whole new account (the sector first). */
async function fillNew(p: Page, over: Record<string, string> = {}) {
  await p.check('Retail', true);
  const values: Record<string, string> = {
    [L.companyName]: 'Rossi Srl',
    [L.vat]: '12345678901',
    [L.fiscalCode]: 'rssmra80a01h501u',
    [L.companyAddress]: 'Via Roma 1',
    [L.companyZip]: '00100',
    [L.companyCity]: 'Roma',
    [L.companyProvince]: 'RM',
    [L.storeName]: 'Negozio',
    [L.storeAddress]: 'Via Milano 2',
    [L.storeZip]: '20100',
    [L.storeCity]: 'Milano',
    [L.storeProvince]: 'MI',
    [L.name]: 'Mario',
    [L.surname]: 'Rossi',
    [L.email]: 'Mario@Example.test',
    [L.repeat]: 'mario@example.test',
    [L.password]: 'Aa1!xxxxxxxx',
    ...over,
  };
  for (const [label, text] of Object.entries(values)) {
    await p.type(label, text);
  }
}

const NEW_BODY = {
  name: 'Mario',
  surname: 'Rossi',
  email: 'mario@example.test',
  password: 'Aa1!xxxxxxxx',
  company: {
    companyName: 'Rossi Srl',
    vatNumber: '12345678901',
    fiscalCode: 'RSSMRA80A01H501U',
    address: 'Via Roma 1',
    zipCode: '00100',
    city: 'Roma',
    province: 'RM',
  },
  store: {
    name: 'Negozio',
    address: 'Via Milano 2',
    zipCode: '20100',
    city: 'Milano',
    province: 'MI',
    sectors: ['Retail'],
  },
};

afterEach(() => {
  backend().verify();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe('FliteForm: a new account', () => {
  it('starts empty with the sector first, no status section and a repeated e-mail', async () => {
    const { el, control, save, submit, error } = await render('/flite/new');
    expect(el().querySelector('h1')?.textContent).toContain('FLITE.FORM.NEW_TITLE');
    expect(el().querySelector('h2')?.textContent).toContain('FLITE.FORM.SECTORS_SECTION');
    expect(el().textContent).not.toContain('FLITE.FORM.STATUS_SECTION');
    expect(el().textContent).not.toContain('FLITE.FIELD.EXPIRATION');
    expect(el().querySelector('fc-quick-help')).not.toBeNull();
    expect((control(L.companyName) as HTMLInputElement).value).toBe('');
    expect(control(L.repeat)).not.toBeNull();
    expect(save()!.textContent).toContain('FLITE.FORM.CREATE');
    expect(save()!.disabled).toBe(true);
    await submit();
    expect(error(L.companyName)).toBe('FORM.ISSUE.REQUIRED');
    expect(error(L.vat)).toBe('FORM.ISSUE.REQUIRED');
    expect(error(L.password)).toBe('FORM.ISSUE.REQUIRED');
    expect(el().querySelector('#flite-sectors-error')?.textContent).toContain('FORM.ISSUE.REQUIRED');
    backend().expectNone(LIST);
  });

  it('offers the provinces and the dealers (platform administrator only)', async () => {
    const { options } = await render('/flite/new');
    expect(options(L.companyProvince)).toEqual(['', 'MI', 'RM', 'LT']);
    expect(options(L.storeProvince)).toEqual(['', 'MI', 'RM', 'LT']);
    expect(options(L.dealer)).toEqual(['', DEALER_1, DEALER_2]);
  });

  it('checks the formats and the policy of the password', async () => {
    const p = await render('/flite/new');
    await p.type(L.vat, '12');
    await p.blur(L.vat);
    expect(p.error(L.vat)).toBe('FORM.ISSUE.PATTERN');
    await p.type(L.companyZip, '!');
    await p.blur(L.companyZip);
    expect(p.error(L.companyZip)).toBe('FORM.ISSUE.PATTERN');
    await p.type(L.email, 'nope');
    await p.blur(L.email);
    expect(p.error(L.email)).toBe('FORM.ISSUE.FORMAT');
    await p.type(L.password, 'Aa1!');
    await p.blur(L.password);
    expect(p.error(L.password)).toBe('FORM.ISSUE.TOO_SHORT');
    await p.type(L.password, 'aaaaaaaaa');
    expect(p.error(L.password)).toBe('FORM.ISSUE.PATTERN');
    await p.type(L.password, 'Aa1!xxxxxxxx');
    expect(p.error(L.password)).toBe('');
  });

  it('asks the two e-mails to match, with its own text', async () => {
    const p = await render('/flite/new');
    await p.type(L.email, 'a@example.test');
    await p.type(L.repeat, 'b@example.test');
    expect(p.el().textContent).not.toContain('FLITE.FORM.EMAIL_MISMATCH');
    await p.blur(L.repeat);
    expect(p.el().textContent).toContain('FLITE.FORM.EMAIL_MISMATCH');
    await p.type(L.repeat, 'A@example.test');
    expect(p.el().textContent).not.toContain('FLITE.FORM.EMAIL_MISMATCH');
  });

  it('copies the data of the company into the store', async () => {
    const p = await render('/flite/new');
    await p.type(L.companyName, 'Rossi Srl');
    await p.type(L.companyAddress, 'Via Roma 1');
    await p.type(L.companyZip, '00100');
    await p.type(L.companyCity, 'Roma');
    await p.type(L.companyProvince, 'RM');
    p.button('FLITE.FORM.COPY_FROM_COMPANY')!.click();
    await p.view();
    expect(p.value(L.storeName)).toBe('Rossi Srl');
    expect(p.value(L.storeAddress)).toBe('Via Roma 1');
    expect(p.value(L.storeZip)).toBe('00100');
    expect(p.value(L.storeCity)).toBe('Roma');
    expect(p.value(L.storeProvince)).toBe('RM');
  });

  it('creates the account with an Idempotency-Key, says so and opens it', async () => {
    const p = await render('/flite/new');
    await fillNew(p, { [L.dealer]: DEALER_2, [L.phone]: '06 123', [L.storeEmail]: 'N@Example.test' });
    expect(p.save()!.disabled).toBe(false);
    await p.submit();
    const req = backend().expectOne(LIST);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(req.request.body).toEqual({
      ...NEW_BODY,
      dealerId: DEALER_2,
      store: { ...NEW_BODY.store, phone: '06 123', email: 'n@example.test' },
    });
    req.flush(
      { data: fakeFliteAccount() },
      { status: 201, statusText: 'Created', headers: { ETag: '"v1"' } },
    );
    await p.view();
    expect(TestBed.inject(ActionOutcome).message()).toBe('FLITE.FORM.CREATED');
    expect(p.router.url).toBe(`/flite/${ID}`);
    await p.answer({ edit: true });
    expect(p.el().textContent).toContain('FLITE.FORM.STATUS_SECTION');
  });

  it('does not send a dealer for a dealer user, which has no dealer field', async () => {
    const p = await render('/flite/new', { role: 'D', permissions: DEALER });
    expect(p.el().textContent).not.toContain('FLITE.FORM.DEALER_SECTION');
    await fillNew(p);
    await p.submit();
    const req = backend().expectOne(LIST);
    expect(req.request.body).toEqual(NEW_BODY);
    req.flush(...fail('INTERNAL_ERROR'));
    await p.view();
  });

  it('sends no dealer when the platform administrator chooses none', async () => {
    const p = await render('/flite/new');
    await fillNew(p);
    await p.submit();
    const req = backend().expectOne(LIST);
    expect(req.request.body).not.toHaveProperty('dealerId');
    req.flush(...fail('INTERNAL_ERROR'));
    await p.view();
  });

  it('reuses the key when the same request is retried and takes a new one when it changes', async () => {
    const p = await render('/flite/new');
    await fillNew(p);
    await p.submit();
    const first = backend().expectOne(LIST);
    const key = first.request.headers.get('Idempotency-Key');
    first.flush(...fail('INTERNAL_ERROR'));
    await p.view();
    expect(p.formError()).toBe('ERRORS.API.INTERNAL_ERROR');
    await p.submit();
    const retry = backend().expectOne(LIST);
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush(...fail('INTERNAL_ERROR'));
    await p.view();
    await p.type(L.surname, 'Bianchi');
    await p.submit();
    const changed = backend().expectOne(LIST);
    expect(changed.request.headers.get('Idempotency-Key')).not.toBe(key);
    changed.flush(...fail('INTERNAL_ERROR'));
    await p.view();
  });

  it('shows a 409 on the e-mail and on the VAT number', async () => {
    const p = await render('/flite/new');
    await fillNew(p);
    await p.submit();
    backend()
      .expectOne(LIST)
      .flush(
        ...fail('CONFLICT', 409, [
          { field: 'email', issue: 'taken' },
          { field: 'company.vatNumber', issue: 'taken' },
        ]),
      );
    await p.view();
    expect(p.error(L.email)).toBe('FORM.ISSUE.TAKEN');
    expect(p.error(L.vat)).toBe('FORM.ISSUE.TAKEN');
    expect(p.formError()).toBeNull();
  });

  it('maps a 422 onto the fields, and the unknown or missing details to the message of the form', async () => {
    const p = await render('/flite/new');
    await fillNew(p);
    await p.submit();
    backend()
      .expectOne(LIST)
      .flush(
        ...fail('VALIDATION_ERROR', 422, [
          { field: 'store.province', issue: 'incorrect' },
          { field: 'store.sectors', issue: 'required' },
          { field: 'other', issue: 'x' },
        ]),
      );
    await p.view();
    expect(p.error(L.storeProvince)).toBe('FORM.ISSUE.INCORRECT');
    expect(p.formError()).toBe('ERRORS.API.VALIDATION_ERROR');
    await p.type(L.storeProvince, 'RM');
    await p.check('Retail', false);
    await p.check('Retail', true);
    await p.submit();
    backend().expectOne(LIST).flush(...fail('VALIDATION_ERROR', 422));
    await p.view();
    expect(p.formError()).toBe('ERRORS.API.VALIDATION_ERROR');
  });

  it('says that the server cannot store passwords, and keeps what was typed', async () => {
    const p = await render('/flite/new');
    await fillNew(p);
    await p.submit();
    backend().expectOne(LIST).flush(...fail('FLITE_PASSWORD_UNAVAILABLE', 503));
    await p.view();
    expect(p.formError()).toBe('FLITE.FORM.PASSWORD_UNAVAILABLE_NEW');
    expect(p.value(L.companyName)).toBe('Rossi Srl');
    expect(p.value(L.password)).toBe('');
  });

  it('toggles the sectors', async () => {
    const p = await render('/flite/new');
    await p.check('Retail', true);
    await p.check('Servizi', true);
    expect(p.page()['model']().sectors).toEqual(['Retail', 'Servizi']);
    await p.check('Retail', false);
    expect(p.page()['model']().sectors).toEqual(['Servizi']);
  });

  it('asks before leaving with a filled form, and leaves freely with an empty one', async () => {
    const p = await render('/flite/new');
    expect(p.page().confirmLeave()).toBe(true);
    await p.type(L.name, 'Mario');
    const answer = p.page().confirmLeave() as Promise<boolean>;
    await p.view();
    expect(p.el().querySelector('dialog[open]')).not.toBeNull();
    [...p.el().querySelectorAll<HTMLButtonElement>('dialog[open] button')]
      .find((b) => b.textContent?.trim() === 'FLITE.LEAVE.CONFIRM')!
      .click();
    await p.view();
    expect(await answer).toBe(true);
  });
});

describe('FliteForm: the fields', () => {
  it('clears the outcome of a save when the form is edited again', async () => {
    const { el } = await render('/flite/new');
    const outcome = TestBed.inject(ActionOutcome);
    for (const type of ['input', 'change']) {
      outcome.success('Salvato');
      el().querySelector('form')?.dispatchEvent(new Event(type, { bubbles: true }));
      expect(outcome.message()).toBeNull();
    }
  });

  it('marks every field as touched when it loses the focus', async () => {
    const p = await render('/flite/new');
    for (const label of Object.values(L)) {
      const control = [...p.el().querySelectorAll('label')].some((l) => l.textContent?.trim() === label);
      if (control) {
        await p.blur(label);
      }
    }
    expect(p.error(L.companyName)).toBe('FORM.ISSUE.REQUIRED');
    expect(p.error(L.storeName)).toBe('FORM.ISSUE.REQUIRED');
    expect(p.error(L.repeat)).toBe('');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const edit = await render(`/flite/${ID}`);
    for (const label of Object.values(L)) {
      const present = [...edit.el().querySelectorAll('label')].some((l) => l.textContent?.trim() === label);
      if (present) {
        await edit.blur(label);
      }
    }
    expect(edit.error(L.expiration)).toBe('');
  });
});

describe('FliteForm: an existing account', () => {
  it('shows the saved account in its sections', async () => {
    const p = await render(`/flite/${ID}`);
    expect(p.el().querySelector('h1')?.textContent).toContain('FLITE.FORM.EDIT_TITLE');
    expect(p.el().textContent).toContain('FLITE.STATUS.ACTIVE');
    expect(p.el().textContent).toContain('FLITE.FORM.STATUS_SECTION');
    expect(p.el().textContent).not.toContain('FLITE.FORM.SECTORS_SECTION');
    expect(p.control(L.active)).toBeInstanceOf(HTMLInputElement);
    expect((p.control(L.active) as HTMLInputElement).checked).toBe(true);
    expect((p.control(L.demo) as HTMLInputElement).checked).toBe(false);
    expect(p.value(L.expiration)).toBe('2026-12-31');
    expect(p.value(L.dealer)).toBe(DEALER_1);
    expect(p.value(L.companyName)).toBe('Rossi Srl');
    expect(p.value(L.vat)).toBe('12345678901');
    expect(p.value(L.companyProvince)).toBe('RM');
    expect(p.value(L.storeName)).toBe('Negozio Centro');
    expect(p.value(L.storeProvince)).toBe('MI');
    expect(p.value(L.name)).toBe('Mario');
    expect(p.value(L.email)).toBe('mario@example.test');
    expect(p.value(L.newPassword)).toBe('');
    expect((p.control('Retail') as HTMLInputElement).checked).toBe(true);
    expect((p.control('Altro') as HTMLInputElement).checked).toBe(false);
    expect(p.el().textContent).not.toContain('FLITE.FIELD.EMAIL_REPEAT');
    expect(p.save()!.textContent).toContain('COMMON.SAVE');
    expect(p.save()!.disabled).toBe(true);
    // Never modified: only the creation is said.
    expect(p.el().querySelector('.note')?.textContent).toContain('FLITE.FORM.META_CREATED');
  });

  it('says the last modification when the account has one', async () => {
    const p = await render(`/flite/${ID}`, {}, { item: fakeFliteAccount({ updatedAt: '2026-05-02T10:00:00.000Z' }) });
    const note = p.el().querySelector('.note')!.textContent!;
    expect(note).toContain('FLITE.FORM.META');
    expect(note).not.toContain('FLITE.FORM.META_CREATED');
    expect(note).toContain('"updated":"');
    expect(note).not.toContain('"updated":""');
  });

  it('shows the badges of a demo, disabled and expired account, and reads missing dates', async () => {
    const p = await render(`/flite/${ID}`, {}, {
      item: fakeFliteAccount({ demo: true, status: false, expired: true, createdAt: null }),
    });
    const header = p.el().querySelector('fc-page-header')!.textContent!;
    expect(header).toContain('FLITE.DEMO');
    expect(header).toContain('FLITE.STATUS.DISABLED');
    expect(header).toContain('FLITE.EXPIRED');
    expect(p.el().querySelector('.note')?.textContent).toContain('"created":""');
  });

  it('hides the demo flag and the dealer from a dealer user', async () => {
    const p = await render(`/flite/${ID}`, { role: 'D', permissions: DEALER });
    expect(p.el().textContent).not.toContain('FLITE.FIELD.DEMO');
    expect(p.el().textContent).not.toContain('FLITE.FORM.DEALER_SECTION');
    await p.type(L.surname, 'Bianchi');
    await p.submit();
    const req = backend().expectOne(ITEM);
    expect(req.request.body).toEqual({ surname: 'Bianchi' });
    req.flush({ data: fakeFliteAccount({ surname: 'Bianchi' }) }, { headers: { ETag: '"v2"' } });
    await p.view();
  });

  it('sends only what changed with the version read, then shows the saved account', async () => {
    const p = await render(`/flite/${ID}`, {}, { etag: '"v7"' });
    await p.check(L.active, false);
    await p.check(L.demo, true);
    await p.type(L.expiration, '2027-06-30');
    await p.type(L.dealer, DEALER_2);
    await p.type(L.companyCity, 'Latina');
    await p.type(L.storeEmail, 'N@Example.test');
    await p.check('Altro', true);
    await p.type(L.newPassword, 'Aa1!xxxxxxxx');
    expect(p.save()!.disabled).toBe(false);
    await p.submit();
    const req = backend().expectOne(ITEM);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.headers.get('If-Match')).toBe('"v7"');
    expect(req.request.body).toEqual({
      status: false,
      demo: true,
      dealerId: DEALER_2,
      subscriptionExpiration: '2027-06-30T23:59:59.999Z',
      password: 'Aa1!xxxxxxxx',
      company: { city: 'Latina' },
      store: { email: 'n@example.test', sectors: ['Retail', 'Servizi', 'Altro'] },
    });
    req.flush(
      {
        data: fakeFliteAccount({
          status: false,
          demo: true,
          dealer: { id: DEALER_2, name: 'Dealer Sud Srl' },
        }),
      },
      { headers: { ETag: '"v8"' } },
    );
    await p.view();
    expect(TestBed.inject(ActionOutcome).message()).toBe('FLITE.FORM.SAVED');
    expect(p.value(L.newPassword)).toBe('');
    expect(p.save()!.disabled).toBe(true);
    expect((p.control(L.active) as HTMLInputElement).checked).toBe(false);
    await p.type(L.name, 'Luigi');
    await p.submit();
    expect(backend().expectOne(ITEM).request.headers.get('If-Match')).toBe('"v8"');
  });

  it('removes the dealer with null', async () => {
    const p = await render(`/flite/${ID}`);
    await p.type(L.dealer, '');
    await p.submit();
    const req = backend().expectOne(ITEM);
    expect(req.request.body).toEqual({ dealerId: null });
    req.flush(...fail('INTERNAL_ERROR'));
    await p.view();
  });

  it('asks the expiration, and the fields the account has, but not the ones it lacks', async () => {
    const p = await render(`/flite/${ID}`, {}, {
      item: fakeFliteAccount({
        store: null,
        company: { ...fakeFliteAccount().company!, fiscalCode: null },
      }),
    });
    await p.type(L.expiration, '');
    await p.blur(L.expiration);
    expect(p.error(L.expiration)).toBe('FORM.ISSUE.REQUIRED');
    await p.type(L.name, ' ');
    await p.blur(L.name);
    expect(p.error(L.name)).toBe('FORM.ISSUE.REQUIRED');
    await p.type(L.companyName, '');
    await p.blur(L.companyName);
    expect(p.error(L.companyName)).toBe('FORM.ISSUE.REQUIRED');
    await p.blur(L.fiscalCode);
    expect(p.error(L.fiscalCode)).toBe('');
    await p.blur(L.storeName);
    expect(p.error(L.storeName)).toBe('');
    await p.type(L.newPassword, 'weak');
    await p.blur(L.newPassword);
    expect(p.error(L.newPassword)).toBe('FORM.ISSUE.TOO_SHORT');
    await p.submit();
    backend().expectNone(ITEM);
  });

  it('asks a sector only while the account has one', async () => {
    const p = await render(`/flite/${ID}`);
    await p.check('Retail', false);
    expect(p.el().querySelector('#flite-sectors-error')).toBeNull();
    await p.check('Servizi', false);
    expect(p.el().querySelector('#flite-sectors-error')?.textContent).toContain('FORM.ISSUE.REQUIRED');
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const bare = await render(`/flite/${ID}`, {}, {
      item: fakeFliteAccount({ store: { ...fakeFliteAccount().store!, sectors: [] } }),
    });
    await bare.type(L.storeName, 'Altro');
    await bare.submit();
    expect(bare.el().querySelector('#flite-sectors-error')).toBeNull();
    backend().expectOne(ITEM).flush(...fail('INTERNAL_ERROR'));
    await bare.view();
  });

  it('keeps a dealer or a province the lists do not have among the options', async () => {
    const p = await render(`/flite/${ID}`, {}, {
      item: fakeFliteAccount({
        dealer: { id: '665f1c2e9b1d4a0012ab34ff', name: 'Gone Srl' },
        company: { ...fakeFliteAccount().company!, province: 'ZZ' },
        store: { ...fakeFliteAccount().store!, province: 'YY' },
      }),
    });
    expect(p.options(L.storeProvince)).toContain('YY');
    expect(p.options(L.dealer)).toContain('665f1c2e9b1d4a0012ab34ff');
    expect(p.options(L.companyProvince)).toContain('ZZ');
    expect(p.value(L.dealer)).toBe('665f1c2e9b1d4a0012ab34ff');
  });

  it('asks to read the account again after a 412, and reads it', async () => {
    const p = await render(`/flite/${ID}`);
    await p.type(L.name, 'Luigi');
    await p.submit();
    backend().expectOne(ITEM).flush(...fail('PRECONDITION_FAILED', 412));
    await p.view();
    expect(p.formError()).toBe('FLITE.FORM.STALE');
    p.button('FLITE.FORM.RELOAD')!.click();
    await p.view();
    backend()
      .expectOne(ITEM)
      .flush({ data: fakeFliteAccount({ name: 'Anna' }) }, { headers: { ETag: '"v9"' } });
    await p.view();
    expect(p.formError()).toBeNull();
    expect(p.value(L.name)).toBe('Anna');
  });

  it('shows a 409 on the e-mail and on the VAT number of a change', async () => {
    const p = await render(`/flite/${ID}`);
    await p.type(L.email, 'other@example.test');
    await p.type(L.vat, '10987654321');
    await p.submit();
    backend()
      .expectOne(ITEM)
      .flush(
        ...fail('CONFLICT', 409, [
          { field: 'email', issue: 'taken' },
          { field: 'company.vatNumber', issue: 'taken' },
        ]),
      );
    await p.view();
    expect(p.error(L.email)).toBe('FORM.ISSUE.TAKEN');
    expect(p.error(L.vat)).toBe('FORM.ISSUE.TAKEN');
  });

  it('says that the password cannot be changed here, empties it and keeps the other fields', async () => {
    const p = await render(`/flite/${ID}`);
    await p.type(L.name, 'Luigi');
    await p.type(L.newPassword, 'Aa1!xxxxxxxx');
    await p.submit();
    backend().expectOne(ITEM).flush(...fail('FLITE_PASSWORD_UNAVAILABLE', 503));
    await p.view();
    expect(p.formError()).toBe('FLITE.FORM.PASSWORD_UNAVAILABLE');
    expect(p.value(L.name)).toBe('Luigi');
    expect(p.value(L.newPassword)).toBe('');
    await p.submit();
    const retry = backend().expectOne(ITEM);
    expect(retry.request.body).toEqual({ name: 'Luigi' });
    retry.flush({ data: fakeFliteAccount({ name: 'Luigi' }) });
    await p.view();
    expect(p.formError()).toBeNull();
  });

  it('reports any other failure with the central message, and a non-API error generically', async () => {
    const p = await render(`/flite/${ID}`);
    await p.type(L.name, 'Luigi');
    await p.submit();
    backend().expectOne(ITEM).flush(...fail('FORBIDDEN', 403));
    await p.view();
    expect(p.formError()).toBe('ERRORS.API.FORBIDDEN');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(p.page()['api'], 'update').mockRejectedValueOnce(new Error('boom'));
    await p.submit();
    expect(p.formError()).toBe('ERRORS.GENERIC.MESSAGE');
    expect(log).toHaveBeenCalled();
  });

  it('is read only without flite:write', async () => {
    const p = await render(`/flite/${ID}`, { permissions: READ_ONLY });
    expect(p.el().textContent).toContain('FLITE.FORM.READ_ONLY');
    expect(p.save()).toBeNull();
    expect(p.button('FLITE.FORM.COPY_FROM_COMPANY')).toBeUndefined();
    expect((p.control(L.name) as HTMLInputElement).disabled).toBe(true);
    expect((p.control('Retail') as HTMLInputElement).disabled).toBe(true);
    expect(p.page().confirmLeave()).toBe(true);
  });

  it('asks before leaving with unsaved changes only', async () => {
    const p = await render(`/flite/${ID}`);
    expect(p.page().confirmLeave()).toBe(true);
    await p.type(L.name, 'Luigi');
    const stay = p.page().confirmLeave() as Promise<boolean>;
    await p.view();
    p.el().querySelector<HTMLButtonElement>('dialog[open] button')!.click();
    await p.view();
    expect(await stay).toBe(false);
  });

  it('shows the error state when the account cannot be read, and retries', async () => {
    const p = await render(`/flite/${ID}`, {}, { item: 'skip' });
    backend().expectOne(ITEM).flush(...fail('NOT_FOUND', 404));
    await p.view();
    const state = p.el().querySelector('fc-error-state')!;
    expect(state.textContent).toContain('ERRORS.API.NOT_FOUND');
    expect(p.el().querySelector('form')).toBeNull();
    state.querySelector('button')!.click();
    await p.view();
    backend().expectOne(ITEM).flush({ data: fakeFliteAccount() });
    await p.view();
    expect(p.el().querySelector('fc-error-state')).toBeNull();
    expect(p.el().querySelector('form')).not.toBeNull();
  });

  it('shows the loading state while the account is read, and a generic error for an unexpected failure', async () => {
    const loading = await render(`/flite/${ID}`, {}, { item: 'skip' });
    expect(loading.el().textContent).toContain('COMMON.LOADING');
    backend().expectOne(ITEM).flush({ data: fakeFliteAccount() });
    await loading.view();
    document.body.replaceChildren();
    TestBed.resetTestingModule();
    const broken = await render(`/flite/${ID}`, {}, null, [
      { provide: AppConfig, useValue: { apiBaseUrl: () => null } },
    ]);
    await broken.view();
    expect(broken.el().querySelector('fc-error-state')?.textContent).toContain(
      'ERRORS.GENERIC.MESSAGE',
    );
  });
});
