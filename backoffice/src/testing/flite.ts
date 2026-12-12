import { FliteAccount, FliteListItem } from '../app/features/flite/flite.types';

/** A complete fLite account for tests; override what the test cares about. */
export function fakeFliteAccount(overrides: Partial<FliteAccount> = {}): FliteAccount {
  return {
    id: '665f1c2e9b1d4a0012ab34f1',
    email: 'mario@example.test',
    name: 'Mario',
    surname: 'Rossi',
    status: true,
    demo: false,
    expired: false,
    subscriptionExpiration: '2026-12-31T23:59:59.999Z',
    createdAt: '2026-05-10T10:00:00.000Z',
    updatedAt: null,
    dealer: { id: '665f1c2e9b1d4a0012ab34d1', name: 'Dealer Nord Srl' },
    company: {
      id: 'c1',
      companyName: 'Rossi Srl',
      vatNumber: '12345678901',
      fiscalCode: 'RSSMRA80A01H501U',
      address: 'Via Roma 1',
      zipCode: '00100',
      city: 'Roma',
      province: 'RM',
    },
    store: {
      id: 's1',
      name: 'Negozio Centro',
      address: 'Via Milano 2',
      zipCode: '20100',
      city: 'Milano',
      province: 'MI',
      email: null,
      phone: null,
      sectors: ['Retail', 'Servizi'],
    },
    ...overrides,
  };
}

/** A row of the list for tests. */
export function fakeFliteItem(overrides: Partial<FliteListItem> = {}): FliteListItem {
  return {
    id: '665f1c2e9b1d4a0012ab34f1',
    email: 'mario@example.test',
    name: 'Mario',
    surname: 'Rossi',
    companyName: 'Rossi Srl',
    vatNumber: '12345678901',
    storeName: 'Negozio Centro',
    subscriptionExpiration: '2026-12-31T23:59:59.999Z',
    status: true,
    demo: false,
    expired: false,
    dealer: { id: '665f1c2e9b1d4a0012ab34d1', name: 'Dealer Nord Srl' },
    createdAt: '2026-05-10T10:00:00.000Z',
    ...overrides,
  };
}
