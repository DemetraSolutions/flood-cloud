import { ApiError } from '../../core/api/api-error';
import { fakeFliteAccount } from '../../../testing/flite';
import {
  createBody,
  emptyModel,
  expirationIso,
  FLITE_SECTORS,
  FliteModel,
  formFieldOf,
  isDealerFilter,
  isPasswordUnavailable,
  isSortKey,
  oneOf,
  passwordIssue,
  patchBody,
  textIssue,
  toFormErrors,
  toModel,
} from './flite.types';

const FULL = toModel(fakeFliteAccount());
const filled = (): FliteModel => ({
  ...emptyModel(),
  name: ' Mario ',
  surname: 'Rossi',
  email: ' Mario@Example.TEST ',
  emailRepeat: 'mario@example.test',
  password: 'Aa1!xxxxxxxx',
  companyName: 'Rossi Srl',
  vatNumber: '12345678901',
  fiscalCode: 'rssmra80a01h501u',
  companyAddress: 'Via Roma 1',
  companyZip: '00100',
  companyCity: 'Roma',
  companyProvince: 'RM',
  storeName: 'Negozio',
  storeAddress: 'Via Milano 2',
  storeZip: '20100',
  storeCity: 'Milano',
  storeProvince: 'MI',
  sectors: ['Retail'],
});

describe('filters', () => {
  it('recognizes sort keys, the allowed values and the dealer filter', () => {
    expect(isSortKey('surname')).toBe(true);
    expect(isSortKey('name')).toBe(false);
    expect(oneOf(['a', 'b'], 'a')).toBe(true);
    expect(oneOf(['a', 'b'], 'c')).toBe(false);
    expect(isDealerFilter('none')).toBe(true);
    expect(isDealerFilter('665f1c2e9b1d4a0012ab34d1')).toBe(true);
    expect(isDealerFilter('x')).toBe(false);
    expect(isDealerFilter(undefined)).toBe(false);
  });
});

describe('models', () => {
  it('starts a new account empty, active and with no sector', () => {
    expect(toModel(null)).toEqual(emptyModel());
    expect(emptyModel()).toMatchObject({ active: true, demo: false, sectors: [], password: '' });
  });

  it('copies a stored account, turning missing values into empty strings', () => {
    expect(FULL).toMatchObject({
      active: true,
      expiration: '2026-12-31',
      dealerId: '665f1c2e9b1d4a0012ab34d1',
      companyName: 'Rossi Srl',
      companyProvince: 'RM',
      storeName: 'Negozio Centro',
      storeEmail: '',
      sectors: ['Retail', 'Servizi'],
      name: 'Mario',
      password: '',
    });
    const sparse = toModel(
      fakeFliteAccount({
        email: null,
        name: null,
        surname: null,
        subscriptionExpiration: null,
        dealer: null,
        company: null,
        store: null,
      }),
    );
    expect(sparse).toEqual({ ...emptyModel(), active: true });
    const contacts = toModel(
      fakeFliteAccount({
        store: { ...fakeFliteAccount().store!, email: 'n@example.test', phone: '06 123' },
      }),
    );
    expect(contacts).toMatchObject({ storeEmail: 'n@example.test', storePhone: '06 123' });
  });
});

describe('issues', () => {
  it('checks the password policy', () => {
    expect(passwordIssue('')).toBeUndefined();
    expect(passwordIssue('Aa1!')).toBe('tooShort');
    expect(passwordIssue(`Aa1!${'x'.repeat(125)}`)).toBe('tooLong');
    expect(passwordIssue('aaaaaaa1!')).toBe('pattern');
    expect(passwordIssue('AAAAAAA1!')).toBe('pattern');
    expect(passwordIssue('Aaaaaaaa!')).toBe('pattern');
    expect(passwordIssue('Aaaaaaaa1')).toBe('pattern');
    expect(passwordIssue('Aa1!xxxxxxxx')).toBeUndefined();
  });

  it('checks the format and the length of the text fields, and ignores empty ones', () => {
    expect(textIssue('vatNumber', ' ')).toBeUndefined();
    expect(textIssue('vatNumber', '12345678901')).toBeUndefined();
    expect(textIssue('vatNumber', '1234')).toBe('pattern');
    expect(textIssue('fiscalCode', 'RSSMRA80A01H501U')).toBeUndefined();
    expect(textIssue('fiscalCode', 'RSS MRA')).toBe('pattern');
    expect(textIssue('fiscalCode', 'RSSMRA80A01H501UX')).toBe('maxLength');
    expect(textIssue('companyZip', '00100')).toBeUndefined();
    expect(textIssue('storeZip', '1!')).toBe('pattern');
    expect(textIssue('storePhone', '+39 06 (1234)')).toBeUndefined();
    expect(textIssue('storePhone', 'abc')).toBe('pattern');
    expect(textIssue('email', 'a@b.it')).toBeUndefined();
    expect(textIssue('storeEmail', 'no')).toBe('format');
    expect(textIssue('password', 'Aa1!')).toBe('tooShort');
    expect(textIssue('name', 'x'.repeat(101))).toBe('maxLength');
    expect(textIssue('name', 'Mario')).toBeUndefined();
  });
});

describe('createBody', () => {
  it('sends everything, trimmed, with the e-mail in lower case and the dealer only for a PSA', () => {
    const body = createBody({ ...filled(), dealerId: '665f1c2e9b1d4a0012ab34d1' }, true);
    expect(body).toEqual({
      name: 'Mario',
      surname: 'Rossi',
      email: 'mario@example.test',
      password: 'Aa1!xxxxxxxx',
      dealerId: '665f1c2e9b1d4a0012ab34d1',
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
    });
    expect(createBody({ ...filled(), dealerId: '665f1c2e9b1d4a0012ab34d1' }, false)).not.toHaveProperty(
      'dealerId',
    );
    expect(createBody(filled(), true)).not.toHaveProperty('dealerId');
  });

  it('sends the contacts of the store only when written', () => {
    const body = createBody({ ...filled(), storeEmail: 'N@Example.test', storePhone: ' 06 123 ' }, false);
    expect(body['store']).toMatchObject({ email: 'n@example.test', phone: '06 123' });
  });
});

describe('patchBody', () => {
  it('sends nothing when nothing changed', () => {
    expect(patchBody(FULL, FULL, true)).toEqual({});
  });

  it('sends only what changed, field by field', () => {
    const model: FliteModel = {
      ...FULL,
      active: false,
      demo: true,
      dealerId: '',
      expiration: '2027-06-30',
      name: ' Luigi ',
      surname: 'Bianchi',
      email: 'LUIGI@example.test',
      password: 'Aa1!xxxxxxxx',
      companyName: 'Bianchi Srl',
      vatNumber: '10987654321',
      fiscalCode: 'bnchlg80a01h501u',
      companyAddress: 'Via Nuova 3',
      companyZip: '00200',
      companyCity: 'Latina',
      companyProvince: 'LT',
      storeName: 'Altro',
      storeAddress: 'Via 4',
      storeZip: '20200',
      storeCity: 'Como',
      storeProvince: 'CO',
      storePhone: '06 1',
      storeEmail: 'N@Example.test',
      sectors: ['Altro'],
    };
    expect(patchBody(model, FULL, true)).toEqual({
      status: false,
      demo: true,
      dealerId: null,
      subscriptionExpiration: '2027-06-30T23:59:59.999Z',
      name: 'Luigi',
      surname: 'Bianchi',
      email: 'luigi@example.test',
      password: 'Aa1!xxxxxxxx',
      company: {
        companyName: 'Bianchi Srl',
        vatNumber: '10987654321',
        fiscalCode: 'BNCHLG80A01H501U',
        address: 'Via Nuova 3',
        zipCode: '00200',
        city: 'Latina',
        province: 'LT',
      },
      store: {
        name: 'Altro',
        address: 'Via 4',
        zipCode: '20200',
        city: 'Como',
        province: 'CO',
        phone: '06 1',
        email: 'n@example.test',
        sectors: ['Altro'],
      },
    });
  });

  it('assigns another dealer, and removes the contacts of the store with null', () => {
    const base = toModel(
      fakeFliteAccount({
        store: { ...fakeFliteAccount().store!, email: 'n@example.test', phone: '06 1' },
      }),
    );
    expect(
      patchBody({ ...base, dealerId: '665f1c2e9b1d4a0012ab34d2', storeEmail: ' ', storePhone: '' }, base, true),
    ).toEqual({
      dealerId: '665f1c2e9b1d4a0012ab34d2',
      store: { email: null, phone: null },
    });
  });

  it('leaves the PSA fields to the PSA, ignores a reordered sector list and an emptied date', () => {
    const model = { ...FULL, demo: true, dealerId: '', sectors: ['Servizi', 'Retail'], expiration: '' };
    expect(patchBody(model, FULL, false)).toEqual({});
    expect(patchBody({ ...FULL, sectors: ['Retail'] }, FULL, false)).toEqual({
      store: { sectors: ['Retail'] },
    });
  });
});

describe('server errors', () => {
  it('formats the end of a subscription as the end of the day, UTC', () => {
    expect(expirationIso('2027-01-31')).toBe('2027-01-31T23:59:59.999Z');
  });

  it('knows the form field of every backend field', () => {
    expect(formFieldOf('email')).toBe('email');
    expect(formFieldOf('company.vatNumber')).toBe('vatNumber');
    expect(formFieldOf('company')).toBe('companyName');
    expect(formFieldOf('store.sectors')).toBe('sectors');
    expect(formFieldOf('subscriptionExpiration')).toBe('expiration');
    expect(formFieldOf('status')).toBe('active');
    expect(formFieldOf('nothing')).toBeUndefined();
    expect(formFieldOf('toString')).toBeUndefined();
    expect(FLITE_SECTORS).toHaveLength(5);
  });

  it('renames the details of an error to the fields of the form and keeps unknown names', () => {
    const error = new ApiError({
      status: 409,
      code: 'CONFLICT',
      message: 'x',
      requestId: 'r1',
      details: [
        { field: 'company.vatNumber', issue: 'taken' },
        { field: 'other', issue: 'x' },
      ],
    });
    const renamed = toFormErrors(error);
    expect(renamed.details).toEqual([
      { field: 'vatNumber', issue: 'taken' },
      { field: 'other', issue: 'x' },
    ]);
    expect(renamed).toMatchObject({ status: 409, code: 'CONFLICT', requestId: 'r1' });
  });

  it('recognizes the server with no way to store passwords', () => {
    const make = (status: number, code: 'FLITE_PASSWORD_UNAVAILABLE' | 'SERVICE_UNAVAILABLE') =>
      new ApiError({ status, code, message: 'x' });
    expect(isPasswordUnavailable(make(503, 'FLITE_PASSWORD_UNAVAILABLE'))).toBe(true);
    expect(isPasswordUnavailable(make(503, 'SERVICE_UNAVAILABLE'))).toBe(false);
    expect(isPasswordUnavailable(make(500, 'FLITE_PASSWORD_UNAVAILABLE'))).toBe(false);
    expect(isPasswordUnavailable(new Error('x'))).toBe(false);
  });
});
