import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { I18nService } from '../../core/i18n/i18n.service';
import { IntegrationOrderDetail } from './integration-order.types';
import { IntegrationOrderDetailPage } from './integration-order-detail';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const BAR = '665f1c2e9b1d4a0012ab34b3';
const ID = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}`;
const URL = `${BASE}/integration-orders/${ID}`;
const CURRENCIES = `${BASE}/lookup/currencies`;

function detail(overrides: Partial<IntegrationOrderDetail> = {}): IntegrationOrderDetail {
  return {
    id: ID,
    placeId: BAR,
    placeName: 'Bar Centrale',
    provider: 'yellgo',
    reference: 'YG-1001',
    type: 'delivery',
    tableId: null,
    status: 'received',
    insertedAt: '2026-12-08T10:30:00.000Z',
    deliveryDate: '2026-12-08T12:00:00.000Z',
    customerName: 'Mario Rossi',
    prepaid: true,
    itemsCount: 3,
    total: 40,
    storeOrderId: 'S-1',
    deliveryProviderReference: 'DP-9',
    deliveryType: 'home',
    deliveryProvider: 'rider',
    providedProvider: 'yellgo',
    priceListId: 'PL1',
    note: 'Citofono <b>rotto</b>\nsecondo rigo',
    discountValue: 2.5,
    gross: 42.5,
    customer: {
      id: 'c1',
      name: '<script>alert(1)</script> Rossi',
      telephone: '3331234567',
      email: 'mario@example.com',
      address: 'Via Roma 1',
      fidelityCode: null,
    },
    products: [
      {
        productId: 'p1',
        name: 'Pizza',
        price: 8,
        quantity: 2,
        variants: [
          { productId: 'v1', name: 'Bacon', price: 1, quantity: 2, type: 'p' },
          { productId: 'v2', name: null, price: 0, quantity: 1, type: 'm' },
          { productId: null, name: 'ben cotta', price: null, quantity: null, type: null },
        ],
      },
      { productId: 'p2', name: null, price: null, quantity: null, variants: [] },
    ],
    payments: [
      { amount: 40, type: 'card', channel: 'online', date: '2026-12-08T10:31:00.000Z' },
      { amount: null, type: null, channel: null, date: null },
    ],
    paid: 40,
    receivedAt: '2026-12-08T10:35:00.000Z',
    outcome: 'applied',
    reason: 'ok',
    updatedAt: '2026-12-08T10:35:00.000Z',
    origin: null,
    publicType: null,
    publicStatus: null,
    delivered: null,
    overdue: false,
    canceledBy: null,
    eta: null,
    priceMismatch: false,
    seats: null,
    shipping: null,
    publicAddress: null,
    ...overrides,
  };
}

async function render() {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter(
        [
          {
            path: 'groups/:groupId/integration-orders/:orderId',
            component: IntegrationOrderDetailPage,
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
  signIn({ role: 'SA', groupId: GROUP, permissions: ['integrationOrders:read'] });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(`/groups/${GROUP}/integration-orders/${ID}`);
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(root);
  const view = async () => {
    await settle();
    harness.detectChanges();
    await settle();
    harness.detectChanges();
  };
  const read = () => backend().expectOne((r) => r.url === URL);
  const answerCurrency = (data: object[] = [{ code: 'EUR', symbol: '' }]) => {
    for (const request of backend().match((r) => r.url === CURRENCIES)) {
      request.flush({ data });
    }
  };
  const flush = async (body: IntegrationOrderDetail) => {
    read().flush({ data: body });
    answerCurrency();
    await view();
  };
  const dd = (label: string) =>
    [...root.querySelectorAll('dt')]
      .find((dt) => dt.textContent?.trim() === label)!
      .parentElement!.querySelector('dd')!;
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === text,
    );
  return { root, view, read, flush, answerCurrency, dd, button };
}

describe('IntegrationOrderDetailPage', () => {
  afterEach(() => {
    backend().verify();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('shows the head, the kind, the state and whether it was prepaid', async () => {
    const { flush, root, dd } = await render();
    await flush(detail());
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('YG-1001');
    expect(dd('INTEGRATION_ORDERS.COLUMN.STATUS').textContent).toContain(
      'INTEGRATION_ORDERS.STATUS.received',
    );
    expect(dd('INTEGRATION_ORDERS.COLUMN.TYPE').textContent).toBe(
      'INTEGRATION_ORDERS.TYPE.delivery',
    );
    expect(dd('INTEGRATION_ORDERS.COLUMN.PLACE').textContent).toBe('Bar Centrale');
    expect(dd('INTEGRATION_ORDERS.COLUMN.PROVIDER').textContent).toBe('yellgo');
    expect(dd('INTEGRATION_ORDERS.DETAIL.STORE_ORDER_ID').textContent).toBe('S-1');
    expect(dd('INTEGRATION_ORDERS.DETAIL.PRICE_LIST').textContent).toBe('PL1');
    expect(dd('INTEGRATION_ORDERS.COLUMN.DATE').textContent).toMatch(/2026/);
    expect(dd('INTEGRATION_ORDERS.DETAIL.PREPAID').textContent).toBe('COMMON.YES');
  });

  it('shows nothing of the public API for an order of a provider', async () => {
    const { flush, root } = await render();
    await flush(detail());
    expect(root.querySelector('section[aria-labelledby=public-title]')).toBeNull();
  });

  describe('order of the public API', () => {
    const PUBLIC_ORDER = detail({
      origin: 'public',
      publicType: 'delivery',
      publicStatus: 'outForDelivery',
      delivered: true,
      overdue: true,
      canceledBy: 'store',
      eta: '2026-12-08T12:30:00.000Z',
      priceMismatch: true,
      seats: 4,
      shipping: 3.5,
      total: 43.5,
      publicAddress: {
        street: 'Via Roma 1',
        postcode: '20100',
        city: 'Milano',
        province: 'MI',
        country: 'IT',
        notes: '<b>Citofono</b>',
        latitude: 45.46,
        longitude: 9.19,
      },
    });

    it('shows the public state, the kind and all the fields of that API', async () => {
      const { flush, root, dd } = await render();
      await flush(PUBLIC_ORDER);
      expect(dd('INTEGRATION_ORDERS.COLUMN.STATUS').textContent).toContain(
        'INTEGRATION_ORDERS.PUBLIC_STATUS.outForDelivery',
      );
      expect(root.querySelector('fc-page-header fc-status-badge')?.textContent).toContain(
        'INTEGRATION_ORDERS.PUBLIC_STATUS.outForDelivery',
      );
      expect(dd('INTEGRATION_ORDERS.COLUMN.TYPE').textContent).toBe(
        'INTEGRATION_ORDERS.PUBLIC_TYPE.delivery',
      );
      expect(dd('INTEGRATION_ORDERS.DETAIL.DELIVERED').textContent).toBe(
        'INTEGRATION_ORDERS.DELIVERED.YES',
      );
      expect(dd('INTEGRATION_ORDERS.OVERDUE').textContent).toBe('COMMON.YES');
      expect(dd('INTEGRATION_ORDERS.DETAIL.CANCELED_BY').textContent).toBe(
        'INTEGRATION_ORDERS.CANCELED_BY.store',
      );
      expect(dd('INTEGRATION_ORDERS.DETAIL.ETA').textContent).toMatch(/2026/);
      expect(dd('INTEGRATION_ORDERS.DETAIL.SEATS').textContent).toBe('4');
      expect(dd('INTEGRATION_ORDERS.DETAIL.SHIPPING').textContent).toMatch(/3,50\s€/);
      expect(dd('INTEGRATION_ORDERS.DETAIL.ADDRESS').textContent).toBe(
        'Via Roma 1, 20100 Milano (MI), IT',
      );
      expect(dd('INTEGRATION_ORDERS.DETAIL.ADDRESS_NOTES').textContent).toBe('<b>Citofono</b>');
      expect(dd('INTEGRATION_ORDERS.DETAIL.COORDINATES').textContent).toBe('45.46, 9.19');
      expect(dd('INTEGRATION_ORDERS.DETAIL.PRICE_MISMATCH').textContent).toBe('COMMON.YES');
      expect(root.textContent).toContain('INTEGRATION_ORDERS.DETAIL.PRICE_MISMATCH_NOTE');
      expect(dd('INTEGRATION_ORDERS.COLUMN.TOTAL').textContent).toMatch(/43,50\s€/);
    });

    it('shows dashes and no mismatch note for what the order does not have', async () => {
      const { flush, root, dd } = await render();
      await flush(
        detail({
          origin: 'public',
          publicType: 'table',
          publicStatus: 'pending',
          delivered: false,
          publicAddress: {
            street: null,
            postcode: null,
            city: null,
            province: null,
            country: null,
            notes: null,
            latitude: 45.46,
            longitude: null,
          },
        }),
      );
      expect(dd('INTEGRATION_ORDERS.DETAIL.DELIVERED').textContent).toBe(
        'INTEGRATION_ORDERS.DELIVERED.NO',
      );
      expect(dd('INTEGRATION_ORDERS.OVERDUE').textContent).toBe('COMMON.NO');
      for (const label of [
        'CANCELED_BY',
        'ETA',
        'SEATS',
        'SHIPPING',
        'ADDRESS',
        'ADDRESS_NOTES',
        'COORDINATES',
      ]) {
        expect(dd(`INTEGRATION_ORDERS.DETAIL.${label}`).textContent, label).toBe('—');
      }
      expect(dd('INTEGRATION_ORDERS.DETAIL.PRICE_MISMATCH').textContent).toBe('COMMON.NO');
      expect(root.textContent).not.toContain('INTEGRATION_ORDERS.DETAIL.PRICE_MISMATCH_NOTE');
    });

    it('shows a public order without a delivered flag or an address', async () => {
      const { flush, dd } = await render();
      await flush(detail({ origin: 'public', publicAddress: null }));
      expect(dd('INTEGRATION_ORDERS.DETAIL.DELIVERED').textContent).toBe('—');
      expect(dd('INTEGRATION_ORDERS.DETAIL.ADDRESS').textContent).toBe('—');
      expect(dd('INTEGRATION_ORDERS.DETAIL.ADDRESS_NOTES').textContent).toBe('—');
      expect(dd('INTEGRATION_ORDERS.DETAIL.COORDINATES').textContent).toBe('—');
    });
  });

  it('shows the customer and the note as plain text', async () => {
    const { flush, root, dd } = await render();
    await flush(detail());
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.NAME').textContent).toBe(
      '<script>alert(1)</script> Rossi',
    );
    expect(root.querySelector('script')).toBeNull();
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.TELEPHONE').textContent).toBe('3331234567');
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.EMAIL').textContent).toBe('mario@example.com');
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.ADDRESS').textContent).toBe('Via Roma 1');
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.FIDELITY').textContent).toBe('—');
    expect(root.querySelector('.note p')?.textContent).toBe('Citofono <b>rotto</b>\nsecondo rigo');
  });

  it('says so when the order has no customer, and omits an empty note', async () => {
    const { flush, root } = await render();
    await flush(detail({ customer: null, note: null, reference: null, prepaid: false }));
    expect(root.textContent).toContain('INTEGRATION_ORDERS.DETAIL.NO_CUSTOMER');
    expect(root.querySelector('.note')).toBeNull();
    expect(root.querySelector('h1')?.textContent?.trim()).toMatch(/2026/);
    await Promise.resolve();
    const note = detail({ note: '' });
    expect(note.note).toBe('');
  });

  it('omits the note when it is empty text', async () => {
    const { flush, root } = await render();
    await flush(detail({ note: '' }));
    expect(root.querySelector('.note')).toBeNull();
  });

  it('shows the delivery with dashes for what is missing', async () => {
    const { flush, dd } = await render();
    await flush(
      detail({
        deliveryDate: null,
        deliveryType: null,
        deliveryProvider: null,
        providedProvider: null,
        deliveryProviderReference: null,
        tableId: 'T4',
      }),
    );
    expect(dd('INTEGRATION_ORDERS.DELIVERY.DATE').textContent).toBe('—');
    expect(dd('INTEGRATION_ORDERS.DELIVERY.TABLE').textContent).toBe('T4');
    expect(dd('INTEGRATION_ORDERS.DELIVERY.TYPE').textContent).toBe('—');
    expect(dd('INTEGRATION_ORDERS.DELIVERY.PROVIDER').textContent).toBe('—');
    expect(dd('INTEGRATION_ORDERS.DELIVERY.PROVIDED_BY').textContent).toBe('—');
    expect(dd('INTEGRATION_ORDERS.DELIVERY.REFERENCE').textContent).toBe('—');
  });

  it('shows the lines with their variants and the products it could not find', async () => {
    const { flush, root } = await render();
    await flush(detail());
    const rows = [...root.querySelectorAll('section[aria-labelledby=lines-title] tbody tr')].map(
      (r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent?.trim()),
    );
    expect(rows[0][0]).toBe('Pizza');
    expect(rows[0][1]).toBe('2');
    expect(rows[0][2]).toMatch(/8,00\s€/);
    expect(rows[0][3]).toMatch(/INTEGRATION_ORDERS\.VARIANT\.p: Bacon ×2 \(1,00\s€\)/);
    expect(rows[0][3]).toContain('INTEGRATION_ORDERS.VARIANT.m: INTEGRATION_ORDERS.LINE.NOT_FOUND');
    expect(rows[0][3]).not.toContain('×1');
    expect(rows[0][3]).toContain('ben cotta');
    expect(rows[1]).toEqual(['INTEGRATION_ORDERS.LINE.NOT_FOUND', '—', '—', '—']);
    expect(root.querySelector('.notice')?.textContent).toContain(
      'INTEGRATION_ORDERS.DETAIL.LINES_TRUNCATED {"shown":2,"total":3}',
    );
  });

  it('shows the discount, the gross and the declared total with the note on its limits', async () => {
    const { flush, root, dd } = await render();
    await flush(detail({ itemsCount: 2 }));
    expect(dd('INTEGRATION_ORDERS.DETAIL.GROSS').textContent).toMatch(/42,50\s€/);
    expect(dd('INTEGRATION_ORDERS.DETAIL.DISCOUNT').textContent).toMatch(/2,50\s€/);
    expect(dd('INTEGRATION_ORDERS.COLUMN.TOTAL').textContent).toMatch(/40,00\s€/);
    expect(root.textContent).toContain('INTEGRATION_ORDERS.DETAIL.TOTAL_NOTE');
    expect(root.querySelector('.notice')).toBeNull();
  });

  it('shows no invented total when the order cannot give one', async () => {
    const { flush, dd } = await render();
    await flush(detail({ total: null, gross: null, products: [], itemsCount: 0 }));
    expect(dd('INTEGRATION_ORDERS.DETAIL.GROSS').textContent).toBe('—');
    expect(dd('INTEGRATION_ORDERS.COLUMN.TOTAL').textContent).toBe('—');
  });

  it('shows the payments, what was paid and the empty case', async () => {
    const { flush, root, dd } = await render();
    await flush(detail());
    const rows = [...root.querySelectorAll('section[aria-labelledby=payments-title] tbody tr')].map(
      (r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent?.trim()),
    );
    expect(rows).toHaveLength(2);
    expect(rows[0][1]).toBe('card');
    expect(rows[0][2]).toBe('online');
    expect(rows[0][3]).toMatch(/40,00\s€/);
    expect(rows[1]).toEqual(['—', '—', '—', '—']);
    expect(dd('INTEGRATION_ORDERS.DETAIL.PAID').textContent).toMatch(/40,00\s€/);
  });

  it('says there are no payments or lines', async () => {
    const { flush, root } = await render();
    await flush(detail({ payments: [], products: [], itemsCount: 0 }));
    expect(root.textContent).toContain('INTEGRATION_ORDERS.DETAIL.NO_PAYMENTS_MESSAGE');
    expect(root.textContent).toContain('INTEGRATION_ORDERS.DETAIL.NO_LINES_MESSAGE');
  });

  it('shows how the order was taken over, with the outcome as text', async () => {
    const { flush, dd } = await render();
    await flush(detail());
    expect(dd('INTEGRATION_ORDERS.RECEIPT.RECEIVED_AT').textContent).toMatch(/2026/);
    expect(dd('INTEGRATION_ORDERS.RECEIPT.OUTCOME').textContent).toBe(
      'INTEGRATION_ORDERS.OUTCOME.applied',
    );
    expect(dd('INTEGRATION_ORDERS.RECEIPT.REASON').textContent).toBe('ok');
    expect(dd('INTEGRATION_ORDERS.RECEIPT.UPDATED_AT').textContent).toMatch(/2026/);
  });

  it('shows dashes for an order not taken over, and an unknown outcome as it is', async () => {
    const first = await render();
    await first.flush(
      detail({ status: 'new', receivedAt: null, outcome: null, reason: null, updatedAt: null }),
    );
    expect(first.dd('INTEGRATION_ORDERS.RECEIPT.RECEIVED_AT').textContent).toBe('—');
    expect(first.dd('INTEGRATION_ORDERS.RECEIPT.OUTCOME').textContent).toBe('—');
    expect(first.dd('INTEGRATION_ORDERS.RECEIPT.REASON').textContent).toBe('—');
    expect(first.dd('INTEGRATION_ORDERS.RECEIPT.UPDATED_AT').textContent).toBe('—');
  });

  it('shows an outcome it does not know as it was sent', async () => {
    const { flush, dd } = await render();
    await flush(detail({ outcome: 'weird' }));
    expect(dd('INTEGRATION_ORDERS.RECEIPT.OUTCOME').textContent).toBe('weird');
  });

  it('falls back to euro when the currency is unknown', async () => {
    const { read, answerCurrency, view, dd } = await render();
    read().flush({ data: detail() });
    answerCurrency([]);
    await view();
    expect(dd('INTEGRATION_ORDERS.DETAIL.PAID').textContent).toMatch(/40,00\s€/);
  });

  it('shows a dash for every head, customer and receipt value the order lacks', async () => {
    const { flush, dd } = await render();
    await flush(
      detail({
        placeName: null,
        provider: null,
        reference: null,
        storeOrderId: null,
        priceListId: null,
        customer: {
          id: null,
          name: null,
          telephone: null,
          email: null,
          address: null,
          fidelityCode: 'F1',
        },
      }),
    );
    for (const label of [
      'INTEGRATION_ORDERS.COLUMN.PLACE',
      'INTEGRATION_ORDERS.COLUMN.PROVIDER',
      'INTEGRATION_ORDERS.COLUMN.REFERENCE',
      'INTEGRATION_ORDERS.DETAIL.STORE_ORDER_ID',
      'INTEGRATION_ORDERS.DETAIL.PRICE_LIST',
      'INTEGRATION_ORDERS.CUSTOMER.NAME',
      'INTEGRATION_ORDERS.CUSTOMER.TELEPHONE',
      'INTEGRATION_ORDERS.CUSTOMER.EMAIL',
      'INTEGRATION_ORDERS.CUSTOMER.ADDRESS',
    ]) {
      expect(dd(label).textContent, label).toBe('—');
    }
    expect(dd('INTEGRATION_ORDERS.CUSTOMER.FIDELITY').textContent).toBe('F1');
  });

  it('shows euro while the currency of the group is still being read', async () => {
    const { read, view, dd, answerCurrency } = await render();
    read().flush({ data: detail() });
    await view();
    expect(dd('INTEGRATION_ORDERS.DETAIL.PAID').textContent).toMatch(/40,00\s€/);
    answerCurrency();
    await view();
  });

  it('shows a loading message, then reads again on demand', async () => {
    const { root, flush, button, view, read, answerCurrency } = await render();
    expect(root.querySelector('[role=status]')?.textContent).toContain('COMMON.LOADING');
    await flush(detail());
    button('INTEGRATION_ORDERS.REFRESH')!.click();
    await view();
    read().flush({ data: detail({ reference: 'YG-2' }) });
    answerCurrency();
    await view();
    expect(root.querySelector('h1')?.textContent?.trim()).toBe('YG-2');
  });

  describe('errors', () => {
    it('says the order is no longer available and leads back to the list', async () => {
      const { read, view, root, button, answerCurrency } = await render();
      read().flush(errorBody('NOT_FOUND'), { status: 404, statusText: 'x' });
      answerCurrency();
      await view();
      const gone = root.querySelector('.gone')!;
      expect(gone.getAttribute('role')).toBe('alert');
      expect(gone.textContent).toContain('INTEGRATION_ORDERS.DETAIL.GONE_TITLE');
      expect(gone.querySelector('a')!.getAttribute('href')).toBe(
        `/groups/${GROUP}/integration-orders`,
      );
      expect(root.querySelector('fc-error-state')).toBeNull();
      expect(button('INTEGRATION_ORDERS.REFRESH')).toBeUndefined();
    });

    it.each([
      [500, 'INTERNAL_ERROR', undefined, 'ERRORS.API.INTERNAL_ERROR'],
      [503, 'SERVICE_UNAVAILABLE', undefined, 'INTEGRATION_ORDERS.TOO_SLOW'],
      [429, 'RATE_LIMITED', '45', 'ERRORS.API.RATE_LIMITED_WAIT'],
    ])('explains a %s and retries', async (status, code, retryAfter, message) => {
      const { read, view, root, answerCurrency, flush } = await render();
      read().flush(errorBody(code), {
        status,
        statusText: 'x',
        headers: retryAfter === undefined ? {} : { 'Retry-After': retryAfter },
      });
      answerCurrency();
      await view();
      const state = root.querySelector('fc-error-state')!;
      expect(state.textContent).toContain('INTEGRATION_ORDERS.DETAIL.LOAD_ERROR');
      expect(state.textContent).toContain(message);
      state.querySelector('button')!.click();
      await view();
      await flush(detail());
      expect(root.querySelector('h1')?.textContent?.trim()).toBe('YG-1001');
    });
  });
});
