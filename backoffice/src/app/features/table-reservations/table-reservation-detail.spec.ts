import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { TableReservationDetailPage } from './table-reservation-detail';
import { TableReservationDetail } from './table-reservation.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const ID = '665f1c2e9b1d4a0012ab3401';
const CONTACT = '665f1c2e9b1d4a0012ab34d1';
const URL = `${API}/v1/groups/${GROUP}/table-reservations/${ID}`;

function detail(overrides: Partial<TableReservationDetail> = {}): TableReservationDetail {
  return {
    id: ID,
    placeId: BAR,
    placeName: 'Bar Centrale',
    date: '2026-12-09T23:30:00.000Z',
    durationMinutes: 90,
    seats: 4,
    status: 'confirmed',
    provider: 'plateform',
    tables: [
      { id: 't1', name: 'T1', roomName: 'Sala' },
      { id: 't2', name: null, roomName: null },
    ],
    customerName: '<script>alert(1)</script> Rossi',
    phone: '+39 333 1234567',
    notes: 'Allergia <b>noci</b>\nsecondo rigo',
    firstName: 'Mario',
    lastName: 'Rossi',
    email: 'mario@example.test',
    customerId: CONTACT,
    preferences: ['Vicino alla finestra', '<i>Senza glutine</i>'],
    reference: 'REF-1',
    received: true,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-02T10:00:00.000Z',
    placeTimeZone: 'Europe/Rome',
    origin: null,
    delivered: null,
    canceledBy: null,
    ...overrides,
  };
}

async function render(permissions = ['tableReservations:read', 'contacts:read']) {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          {
            path: 'groups/:groupId/table-reservations/:reservationId',
            component: TableReservationDetailPage,
          },
          { path: '**', children: [] },
        ],
        withComponentInputBinding(),
      ),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
    params === undefined ? key : `${key} ${JSON.stringify(params)}`,
  );
  signIn({ role: 'SA', groupId: GROUP, permissions });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/table-reservations/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === URL);
  const flush = async (body: TableReservationDetail) => {
    read().flush({ data: body });
    await view();
  };
  const dd = (label: string) => {
    const term = [...root.querySelectorAll('dt')].find((t) => t.textContent?.trim() === label);
    return term?.nextElementSibling as HTMLElement;
  };
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    )!;
  return { root, view, read, flush, dd, button };
}

describe('TableReservationDetailPage', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('the reservation', () => {
    it('shows every field of the reservation', async () => {
      const { flush, root, dd } = await render();
      await flush(detail());
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('<script>alert(1)</script> Rossi');
      expect(root.querySelector('.page-header fc-status-badge')?.textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.STATUS.confirmed',
      );
      expect(dd('TABLE_RESERVATIONS.COLUMN.DATE').textContent).toContain('00:30');
      expect(dd('TABLE_RESERVATIONS.DETAIL.DURATION').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.DURATION.HOURS_MINUTES {"hours":1,"minutes":30}',
      );
      expect(dd('TABLE_RESERVATIONS.COLUMN.SEATS').textContent?.trim()).toBe('4');
      expect(dd('TABLE_RESERVATIONS.COLUMN.STATUS').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.STATUS.confirmed',
      );
      expect(dd('TABLE_RESERVATIONS.DETAIL.PROVIDER').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.PROVIDER.plateform',
      );
      expect(dd('TABLE_RESERVATIONS.COLUMN.PLACE').textContent?.trim()).toBe('Bar Centrale');
      expect(dd('TABLE_RESERVATIONS.DETAIL.REFERENCE').textContent?.trim()).toBe('REF-1');
      expect(dd('TABLE_RESERVATIONS.DETAIL.RECEIVED').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.DETAIL.YES',
      );
      expect(dd('TABLE_RESERVATIONS.DETAIL.CREATED_AT').textContent).toContain('2026');
      expect(dd('TABLE_RESERVATIONS.DETAIL.UPDATED_AT').textContent).toContain('2026');
      expect(dd('TABLE_RESERVATIONS.DETAIL.FIRST_NAME').textContent?.trim()).toBe('Mario');
      expect(dd('TABLE_RESERVATIONS.DETAIL.LAST_NAME').textContent?.trim()).toBe('Rossi');
      expect(dd('TABLE_RESERVATIONS.COLUMN.PHONE').textContent?.trim()).toBe('+39 333 1234567');
      expect(dd('TABLE_RESERVATIONS.DETAIL.EMAIL').textContent?.trim()).toBe('mario@example.test');
    });

    it('shows nothing of the public API for a reservation of another origin', async () => {
      const { flush, dd } = await render();
      await flush(detail());
      expect(dd('TABLE_RESERVATIONS.DETAIL.ORIGIN')).toBeUndefined();
      expect(dd('TABLE_RESERVATIONS.DETAIL.DELIVERED')).toBeUndefined();
      expect(dd('TABLE_RESERVATIONS.DETAIL.CANCELED_BY')).toBeUndefined();
    });

    it('shows the origin, the delivery to the point of sale and who canceled a public reservation', async () => {
      const { flush, dd } = await render();
      await flush(detail({ origin: 'public', delivered: false, canceledBy: 'integrator' }));
      expect(dd('TABLE_RESERVATIONS.DETAIL.ORIGIN').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.ORIGIN.public',
      );
      expect(dd('TABLE_RESERVATIONS.DETAIL.DELIVERED').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.DELIVERED.NO',
      );
      expect(dd('TABLE_RESERVATIONS.DETAIL.CANCELED_BY').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.CANCELED_BY.integrator',
      );
    });

    it('says a public reservation was confirmed by the point of sale', async () => {
      const { flush, dd } = await render();
      await flush(detail({ origin: 'public', delivered: true, canceledBy: 'store' }));
      expect(dd('TABLE_RESERVATIONS.DETAIL.DELIVERED').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.DELIVERED.YES',
      );
      expect(dd('TABLE_RESERVATIONS.DETAIL.CANCELED_BY').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.CANCELED_BY.store',
      );
    });

    it('lists the tables with their room, and the ones without a name', async () => {
      const { flush, dd } = await render();
      await flush(detail());
      const items = [...dd('TABLE_RESERVATIONS.COLUMN.TABLES').querySelectorAll('li')].map((li) =>
        li.textContent?.replace(/\s+/g, ' ').trim(),
      );
      expect(items).toEqual([
        'T1 TABLE_RESERVATIONS.DETAIL.IN_ROOM {"room":"Sala"}',
        'TABLE_RESERVATIONS.DETAIL.TABLE_NO_NAME',
      ]);
    });

    it('shows what the booking services wrote as plain text, never as markup', async () => {
      const { flush, root } = await render();
      await flush(detail());
      const notes = root.querySelector('p.text')!;
      expect(notes.textContent).toBe('Allergia <b>noci</b>\nsecondo rigo');
      expect(notes.querySelector('b')).toBeNull();
      const preferences = [...root.querySelectorAll('li.text')].map((li) => li.textContent);
      expect(preferences).toEqual(['Vicino alla finestra', '<i>Senza glutine</i>']);
      expect(root.querySelector('script')).toBeNull();
      expect(root.querySelector('i')).toBeNull();
      expect(root.querySelector('a[href^="mailto:"]')).toBeNull();
    });

    it('says the time is in the time zone of the place when the API gives it', async () => {
      const { flush, dd } = await render();
      await flush(detail());
      expect(dd('TABLE_RESERVATIONS.COLUMN.DATE').textContent).toContain(
        'TABLE_RESERVATIONS.DETAIL.ZONE_PLACE {"zone":"Europe/Rome"}',
      );
    });

    it.each([undefined, null, 'Not/AZone'])(
      'uses the time zone of the browser, and says so, when the place zone is %s',
      async (zone) => {
        const { flush, dd } = await render();
        await flush(detail({ placeTimeZone: zone }));
        expect(dd('TABLE_RESERVATIONS.COLUMN.DATE').textContent).toContain(
          'TABLE_RESERVATIONS.DETAIL.ZONE_BROWSER',
        );
      },
    );

    it('shows dashes, a missing state and an empty list of tables for the missing data', async () => {
      const { flush, root, dd } = await render();
      await flush(
        detail({
          customerName: null,
          placeName: null,
          date: null,
          durationMinutes: null,
          seats: null,
          status: null,
          provider: null,
          tables: [],
          phone: null,
          notes: null,
          firstName: null,
          lastName: null,
          email: null,
          customerId: null,
          preferences: [],
          reference: null,
          received: false,
          createdAt: null,
          updatedAt: null,
        }),
      );
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('TABLE_RESERVATIONS.DETAIL.TITLE');
      expect(dd('TABLE_RESERVATIONS.COLUMN.STATUS').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.STATUS_NONE',
      );
      for (const label of [
        'TABLE_RESERVATIONS.DETAIL.DURATION',
        'TABLE_RESERVATIONS.COLUMN.SEATS',
        'TABLE_RESERVATIONS.DETAIL.PROVIDER',
        'TABLE_RESERVATIONS.COLUMN.PLACE',
        'TABLE_RESERVATIONS.COLUMN.TABLES',
        'TABLE_RESERVATIONS.DETAIL.REFERENCE',
        'TABLE_RESERVATIONS.DETAIL.CREATED_AT',
        'TABLE_RESERVATIONS.DETAIL.UPDATED_AT',
        'TABLE_RESERVATIONS.DETAIL.FIRST_NAME',
        'TABLE_RESERVATIONS.DETAIL.LAST_NAME',
        'TABLE_RESERVATIONS.COLUMN.PHONE',
        'TABLE_RESERVATIONS.DETAIL.EMAIL',
      ]) {
        expect(dd(label).textContent?.trim(), label).toBe('—');
      }
      expect(dd('TABLE_RESERVATIONS.DETAIL.RECEIVED').textContent?.trim()).toBe(
        'TABLE_RESERVATIONS.DETAIL.NO',
      );
      expect(root.querySelector('p.text')).toBeNull();
      expect(root.querySelector('li.text')).toBeNull();
    });

    it('shows a status and a source it does not know, as they are', async () => {
      const { flush, dd } = await render();
      await flush(detail({ status: 'brand-new', provider: 'newbooking', notes: '' }));
      expect(dd('TABLE_RESERVATIONS.COLUMN.STATUS').textContent?.trim()).toBe('brand-new');
      expect(dd('TABLE_RESERVATIONS.DETAIL.PROVIDER').textContent?.trim()).toBe('newbooking');
    });
  });

  describe('the contact', () => {
    it('links to the card of the contact when the user may read contacts', async () => {
      const { flush, dd } = await render();
      await flush(detail());
      const link = dd('TABLE_RESERVATIONS.DETAIL.CONTACT').querySelector('a')!;
      expect(link.getAttribute('href')).toBe(`/groups/${GROUP}/contacts/${CONTACT}`);
    });

    it('does not link without contacts:read', async () => {
      const { flush, root, dd } = await render(['tableReservations:read']);
      await flush(detail());
      expect(dd('TABLE_RESERVATIONS.DETAIL.CONTACT')).toBeUndefined();
      expect(root.querySelector(`a[href*="/contacts/"]`)).toBeNull();
    });

    it('does not link a reservation that is bound to no contact', async () => {
      const { flush, dd } = await render();
      await flush(detail({ customerId: null }));
      expect(dd('TABLE_RESERVATIONS.DETAIL.CONTACT')).toBeUndefined();
    });
  });

  describe('navigation and refresh', () => {
    it('leads back to the list, and has no action on the reservation', async () => {
      const { flush, root } = await render();
      await flush(detail());
      expect(root.querySelector('a')!.getAttribute('href')).toBe(
        `/groups/${GROUP}/table-reservations`,
      );
      // The only button with a text is the refresh; the other one is the quick help ("?").
      const texts = [...root.querySelectorAll('button')].map((b) => b.textContent?.trim());
      expect(texts.filter((text) => text !== '')).toEqual(['TABLE_RESERVATIONS.REFRESH']);
    });

    it('reads the reservation again on request', async () => {
      const { flush, button, view, read, root } = await render();
      await flush(detail());
      button('TABLE_RESERVATIONS.REFRESH').click();
      await view();
      expect(button('TABLE_RESERVATIONS.REFRESH').getAttribute('aria-busy')).toBe('true');
      read().flush({ data: detail({ customerName: 'Anna' }) });
      await view();
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('Anna');
    });

    it('shows a loading message before the first answer', async () => {
      const { root, read } = await render();
      expect(root.querySelector('[role=status]')?.textContent).toContain('COMMON.LOADING');
      read().flush({ data: detail() });
    });
  });

  describe('errors', () => {
    it('says the reservation is not found, and leads back to the list', async () => {
      const { read, view, root, button } = await render();
      read().flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      await view();
      const gone = root.querySelector('.gone')!;
      expect(gone.getAttribute('role')).toBe('alert');
      expect(gone.textContent).toContain('TABLE_RESERVATIONS.DETAIL.GONE_TITLE');
      expect(gone.querySelector('a')!.getAttribute('href')).toBe(
        `/groups/${GROUP}/table-reservations`,
      );
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(button('TABLE_RESERVATIONS.REFRESH')).toBeUndefined();
    });

    it.each([
      [500, 'INTERNAL_ERROR', undefined, 'ERRORS.API.INTERNAL_ERROR'],
      [403, 'FEATURE_DISABLED', undefined, 'ERRORS.API.FEATURE_DISABLED'],
      [503, 'SERVICE_UNAVAILABLE', undefined, 'TABLE_RESERVATIONS.TOO_SLOW'],
      [429, 'RATE_LIMITED', '45', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s %s and retries', async (status, code, retryAfter, message) => {
      const { read, view, root, flush } = await render();
      read().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('TABLE_RESERVATIONS.DETAIL.LOAD_ERROR');
      expect(state.textContent).toContain(message);
      expect(root.querySelector('.gone')).toBeNull();
      state.querySelector('button')!.click();
      await view();
      await flush(detail());
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('<script>alert(1)</script> Rossi');
    });
  });
});
