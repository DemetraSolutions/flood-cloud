import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { emulateNativeDialog } from '../../../testing/dialog';
import { ALL_PERMISSIONS, GROUP_ID, searchWorld, WorldOptions } from '../../../testing/search';
import { resolveDataLink } from './data-search-links';
import { DATA_DEBOUNCE_MS, DataSearchService } from './data-search.service';
import { GlobalSearch } from './global-search';
import { SearchLauncher } from './search-launcher';
import { DataSearchFamily, DataSearchType } from './data-search.types';

/**
 * The sample searches of the data with the name of a tab ("bar centrale depositi"): what the
 * typed text is split into, and where a record found with it leads for a given user. They protect
 * the phrases of the tabs and the rule of the tab bars of the record pages from regressions.
 */
const ID = '665f1c2e9b1d4a0012ab34f1';

type Tabs = Readonly<Record<string, string>>;

/** Text typed, the record text searched, and the tab each type names (`null`: no split). */
const SPLITS: readonly (readonly [text: string, remainder: string | null, tabs?: Tabs])[] = [
  // Places
  ['bar centrale depositi', 'bar centrale', { places: 'storages' }],
  ['depositi bar centrale', 'bar centrale', { places: 'storages' }],
  ['Bar Centrale DEPOSITO', 'Bar Centrale', { places: 'storages' }],
  ['bar centrale magazzino', 'bar centrale', { places: 'storages' }],
  ['bar centrale orari', 'bar centrale', { places: 'openingHours' }],
  ['bar centrale orari di apertura', 'bar centrale', { places: 'openingHours' }],
  ['bar centrale dispositivi', 'bar centrale', { places: 'devices' }],
  ['bar centrale casse', 'bar centrale', { places: 'devices' }],
  ['bar centrale sale', 'bar centrale', { places: 'rooms' }],
  ['bar centrale tavoli', 'bar centrale', { places: 'rooms' }],
  ['bar centrale integrazioni', 'bar centrale', { places: 'integrations' }],
  ['bar centrale impostazioni', 'bar centrale', { places: 'settings' }],
  // A phrase that names the tab of more than one type
  [
    'bar centrale media',
    'bar centrale',
    { places: 'media', companies: 'media', products: 'media' },
  ],
  ['bar centrale logo', 'bar centrale', { places: 'media', companies: 'media' }],
  [
    'bar centrale postazioni comanda',
    'bar centrale',
    { places: 'printStations', products: 'stations' },
  ],
  ['rossi codice destinatario', 'rossi', { companies: 'eInvoicing', contacts: 'company' }],
  // Companies
  ['rossi srl fattura elettronica', 'rossi srl', { companies: 'eInvoicing' }],
  ['rossi srl iban', 'rossi srl', { companies: 'bankAccounts' }],
  ['rossi srl buoni pasto', 'rossi srl', { companies: 'mealVoucherIssuers' }],
  ['rossi srl numerazione fatture', 'rossi srl', { companies: 'invoiceNumbering' }],
  // Contacts
  ['rossi mario carte fedeltà', 'rossi mario', { contacts: 'fidelity' }],
  ['rossi mario acquisti', 'rossi mario', { contacts: 'purchases' }],
  ['rossi mario dati personali', 'rossi mario', { contacts: 'person' }],
  ['rossi mario servizi', 'rossi mario', { contacts: 'services' }],
  // Products
  ['caffè prezzi', 'caffè', { products: 'prices' }],
  ['caffè giacenza', 'caffè', { products: 'stock' }],
  ['caffè barcode', 'caffè', { products: 'barcodes' }],
  ['caffè allergeni', 'caffè', { products: 'attributes' }],
  ['caffè fornitori', 'caffè', { products: 'suppliers' }],
  ['caffè varianti', 'caffè', { products: 'variants' }],
  // Users
  ['mario rossi permessi', 'mario rossi', { users: 'permissions' }],
  ['mario rossi turni', 'mario rossi', { users: 'shifts' }],
  ['mario rossi accesso', 'mario rossi', { users: 'access' }],
  // Stop words next to the phrase leave with it
  ['bar centrale di depositi', 'bar centrale', { places: 'storages' }],
  ['depositi del bar centrale', 'bar centrale', { places: 'storages' }],
  // No split: a tab name alone, a phrase in the middle, a remainder too short, no phrase
  ['depositi', null],
  ['Orari di apertura', null],
  ['carte fedeltà', null],
  ['b depositi', null],
  ['bar depositi centrale', null],
  ['bar centrale', null],
  // A remainder of two characters is searched
  ['ba depositi', 'ba', { places: 'storages' }],
];

describe('sample searches of the data: the split', () => {
  it('has at least 25 sample searches', () => {
    expect(SPLITS.length).toBeGreaterThanOrEqual(25);
  });

  for (const [text, remainder, tabs] of SPLITS) {
    it(`«${text}» searches ${JSON.stringify(remainder)}`, () => {
      searchWorld();
      const service = TestBed.inject(DataSearchService);
      service.setText(text);
      TestBed.tick();
      if (remainder === null) {
        expect(service.tabSplit()).toBeNull();
        expect(service.requestText()).toBe(text.trim());
      } else {
        expect(service.tabSplit()).toEqual({ remainder, tabs });
        expect(service.requestText()).toBe(remainder);
      }
    });
  }
});

/** Text typed, type and family of the record found, who the user is, and where it leads. */
const LINKS: readonly (readonly [
  text: string,
  type: DataSearchType,
  options: WorldOptions & { family?: DataSearchFamily },
  expected: { link: string; queryParams: Record<string, string>; tabKey?: string },
])[] = [
  [
    'bar centrale depositi',
    'places',
    {},
    {
      link: `/groups/${GROUP_ID}/places/${ID}/storages`,
      queryParams: {},
      tabKey: 'PLACES.SECTION.STORAGES',
    },
  ],
  [
    'bar centrale orari di apertura',
    'places',
    { role: 'PA', features: [] },
    {
      link: `/groups/${GROUP_ID}/places/${ID}/hours`,
      queryParams: {},
      tabKey: 'PLACES.SECTION.OPENING_HOURS',
    },
  ],
  // The module of the tab is off: the record, as if no tab had been typed
  [
    'bar centrale sale',
    'places',
    { role: 'SA', features: [] },
    { link: `/groups/${GROUP_ID}/places/${ID}`, queryParams: {} },
  ],
  [
    'bar centrale sale',
    'places',
    { role: 'SA', features: ['rooms'] },
    {
      link: `/groups/${GROUP_ID}/places/${ID}/rooms`,
      queryParams: {},
      tabKey: 'PLACES.SECTION.ROOMS',
    },
  ],
  // A platform administrator sees the tabs of a module the group does not have
  [
    'bar centrale dispositivi',
    'places',
    { role: 'PSA', features: [] },
    {
      link: `/groups/${GROUP_ID}/places/${ID}/devices`,
      queryParams: {},
      tabKey: 'PLACES.SECTION.DEVICES',
    },
  ],
  [
    'bar centrale dispositivi',
    'places',
    { role: 'SA', features: [] },
    { link: `/groups/${GROUP_ID}/places/${ID}`, queryParams: {} },
  ],
  [
    'rossi srl iban',
    'companies',
    { role: 'CA' },
    {
      link: `/groups/${GROUP_ID}/companies/${ID}/bank-accounts`,
      queryParams: {},
      tabKey: 'COMPANIES.SECTION.BANK_ACCOUNTS',
    },
  ],
  [
    'rossi srl logo',
    'companies',
    { role: 'SA', features: [] },
    { link: `/groups/${GROUP_ID}/companies/${ID}`, queryParams: {} },
  ],
  [
    'rossi mario carte fedeltà',
    'contacts',
    { role: 'SA' },
    {
      link: `/groups/${GROUP_ID}/contacts/${ID}`,
      queryParams: { tab: 'fidelity' },
      tabKey: 'CONTACTS.SECTION.FIDELITY',
    },
  ],
  [
    'rossi mario acquisti',
    'contacts',
    { role: 'SA', permissions: ['contacts:read'] },
    { link: `/groups/${GROUP_ID}/contacts/${ID}`, queryParams: {} },
  ],
  [
    'rossi mario servizi',
    'contacts',
    { role: 'SA', features: [] },
    { link: `/groups/${GROUP_ID}/contacts/${ID}`, queryParams: {} },
  ],
  [
    'caffè giacenza',
    'products',
    { role: 'SA', family: 'products' },
    {
      link: `/groups/${GROUP_ID}/products/${ID}`,
      queryParams: { tab: 'stock', view: 'full' },
      tabKey: 'PRODUCTS.SECTION.STOCK',
    },
  ],
  [
    'caffè giacenza',
    'products',
    { role: 'SA', family: 'products', features: [] },
    { link: `/groups/${GROUP_ID}/products/${ID}`, queryParams: {} },
  ],
  // A service has no stock, a modifier has no variants: the tab is not on their page
  [
    'consulenza giacenza',
    'products',
    { role: 'SA', family: 'services' },
    { link: `/groups/${GROUP_ID}/services/${ID}`, queryParams: {} },
  ],
  [
    'extra varianti',
    'products',
    { role: 'SA', family: 'modifiers' },
    { link: `/groups/${GROUP_ID}/product-modifiers/${ID}`, queryParams: {} },
  ],
  [
    'marlboro prezzi',
    'products',
    { role: 'SA', family: 'tgm' },
    {
      link: `/groups/${GROUP_ID}/tobacco-products/${ID}`,
      queryParams: { tab: 'prices', view: 'full' },
      tabKey: 'PRODUCTS.SECTION.PRICES',
    },
  ],
  [
    'mario rossi permessi',
    'users',
    { role: 'SA' },
    {
      link: `/groups/${GROUP_ID}/users/${ID}`,
      queryParams: { tab: 'permissions' },
      tabKey: 'USERS.SECTION.PERMISSIONS',
    },
  ],
  [
    'mario rossi permessi app',
    'users',
    { role: 'SA', features: [] },
    { link: `/groups/${GROUP_ID}/users/${ID}`, queryParams: {} },
  ],
  // A type without tabs keeps its record link
  [
    'bar centrale depositi',
    'fidelityCards',
    { role: 'SA' },
    { link: `/groups/${GROUP_ID}/fidelity/cards/${ID}`, queryParams: {} },
  ],
];

describe('sample searches of the data: the link of the record found', () => {
  for (const [text, type, { family, ...options }, expected] of LINKS) {
    it(`«${text}» (${type}, ${JSON.stringify(options)}, ${family ?? 'no family'})`, () => {
      searchWorld({ permissions: ALL_PERMISSIONS, ...options });
      const service = TestBed.inject(DataSearchService);
      service.setText(text);
      TestBed.tick();
      const item = { id: ID, title: 'Record', subtitle: null, match: 'name' as const, family };
      const tabs: Tabs = service.tabSplit()?.tabs ?? {};
      const link = resolveDataLink(type, item, service.linkContext(), tabs[type]);
      expect(link).toEqual(expected);
    });
  }
});

@Component({ imports: [GlobalSearch], template: '<fc-global-search />' })
class Host {}

describe('sample searches of the data: Enter on the record and its tab', () => {
  beforeAll(() => emulateNativeDialog());

  it.each([
    ['bin caffe carte fedeltà', 'contacts', 'bin caffe', { tab: 'fidelity' }],
    ['bin caffe acquisti', 'contacts', 'bin caffe', { tab: 'purchases' }],
  ] as const)(
    'Enter on «%s» opens the tab of the record, not the function',
    (text, type, q, queryParams) => {
      vi.useFakeTimers();
      searchWorld();
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      Element.prototype.scrollIntoView = vi.fn();
      const http = TestBed.inject(HttpTestingController);
      const fixture = TestBed.createComponent(Host);
      const root = fixture.nativeElement as HTMLElement;
      document.body.appendChild(root);
      const flush = () => {
        fixture.detectChanges();
        TestBed.tick();
        fixture.detectChanges();
      };
      TestBed.inject(SearchLauncher).open();
      flush();
      const input = root.querySelector('input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      flush();
      vi.advanceTimersByTime(DATA_DEBOUNCE_MS);
      flush();
      http
        .expectOne((r) => r.params.get('q') === q)
        .flush({
          data: {
            sections: [
              {
                type,
                more: false,
                items: [{ id: ID, title: 'Bin Caffè', subtitle: null, match: 'name' }],
              },
            ],
            partial: [],
          },
        });
      flush();
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }),
      );
      expect(navigate).toHaveBeenCalledWith([`/groups/${GROUP_ID}/contacts/${ID}`], {
        queryParams,
      });
      root.remove();
      vi.useRealTimers();
    },
  );
});
