import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { API, backend, failRequest, provideApiTesting, settle as tick } from '../../../testing/api';
import { I18nService } from '../../core/i18n/i18n.service';
import { Language } from '../../core/i18n/language';
import { StatsFilters } from './stats-filters';
import {
  DERIVED_COLUMNS,
  formatStatsMoney,
  formatStatsPercent,
  formatStatsQuantity,
  HIDDEN_OPERATORS,
  MEASURE_OPTIONS,
  StatsFormat,
  UNALLOCATED_PRODUCT,
  UNREGISTERED_CUSTOMER,
} from './stats-format';
import { OTHERS } from './stats.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const URL = `/v1/groups/${GROUP}/lookup/currencies`;

/** Intl separates the amount and the symbol with a non-breaking space: compare with a plain one. */
const plain = (text: string) => text.replace(/[  ]/g, ' ');

@Component({ template: '' })
class Leaf {}

@Component({
  imports: [RouterOutlet],
  providers: [StatsFilters, StatsFormat],
  template: '<router-outlet />',
})
class Host {
  readonly format = inject(StatsFormat);
  readonly filters = inject(StatsFilters);
}

async function open(
  language: Language | null = 'it',
  path = 'groups/:groupId/stats',
  url = `/groups/${GROUP}/stats`,
) {
  const lang = signal<Language | null>(language);
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      {
        provide: I18nService,
        useValue: {
          language: lang.asReadonly(),
          locale: () => lang() ?? 'it',
          t: (key: string) => `[${key}]`,
        },
      },
      provideRouter([{ path, component: Host, children: [{ path: '', component: Leaf }] }]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  const settle = async () => {
    TestBed.tick();
    await tick();
    TestBed.tick();
  };
  await settle();
  return { format: host.format, filters: host.filters, settle };
}

describe('formatting functions', () => {
  it('formats euros, not cents', () => {
    expect(plain(formatStatsMoney(1830.5, 'EUR', 'it'))).toBe('1830,50 €');
    expect(plain(formatStatsMoney(18305.5, 'EUR', 'it'))).toBe('18.305,50 €');
  });

  it('formats quantities with at most three decimals', () => {
    expect(formatStatsQuantity(12, 'it')).toBe('12');
    expect(formatStatsQuantity(1234.56789, 'it')).toBe('1234,568');
  });

  it('formats ratios as percentages with at most one decimal', () => {
    expect(plain(formatStatsPercent(0.125, 'it'))).toBe('12,5%');
    expect(plain(formatStatsPercent(0.5, 'it'))).toBe('50%');
    expect(plain(formatStatsPercent(0.12345, 'it'))).toBe('12,3%');
  });
});

describe('StatsFormat', () => {
  afterEach(() => {
    backend().verify();
  });

  it('uses euros while the currency of the group is not known', async () => {
    const { format } = await open();
    expect(format.currency()).toBe('EUR');
    expect(plain(format.money(1830.5))).toBe('1830,50 €');
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: [{ code: 'EUR' }] });
  });

  it('uses the first currency of the group', async () => {
    const { format, settle } = await open();
    const request = backend().expectOne(`${API}${URL}`);
    expect(request.request.method).toBe('GET');
    request.flush({ data: [{ code: 'USD' }, { code: 'EUR' }] });
    await settle();
    expect(format.currency()).toBe('USD');
    expect(plain(format.money(10))).toBe('10,00 USD');
  });

  it('uses euros when the group has no currency', async () => {
    const { format, settle } = await open();
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
    await settle();
    expect(format.currency()).toBe('EUR');
  });

  it('uses euros when the currencies cannot be read', async () => {
    const { format, settle } = await open();
    failRequest(backend(), URL, 'FORBIDDEN');
    await settle();
    expect(format.currency()).toBe('EUR');
    expect(plain(format.money(2))).toBe('2,00 €');
  });

  it('formats money, quantities and percentages in the language of the user', async () => {
    const { format, settle } = await open('it');
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: [{ code: 'EUR' }] });
    await settle();
    expect(plain(format.money(1830.5))).toBe('1830,50 €');
    expect(format.quantity(1234.5)).toBe('1234,5');
    expect(plain(format.percent(0.125))).toBe('12,5%');
    expect(format.ratio(1.5)).toBe('1,50');
    expect(format.ratio(2)).toBe('2,00');
  });

  it('falls back to the default language while none is loaded', async () => {
    const { format } = await open(null);
    expect(format.quantity(1234.5)).toBe('1234,5');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('reads no currency when the route has no group', async () => {
    const { format } = await open('it', 'stats', '/stats');
    expect(format.currency()).toBe('EUR');
  });

  describe('label', () => {
    it('translates the row of the others', async () => {
      const { format } = await open();
      expect(format.label(OTHERS, 'ignored')).toBe('[STATS.OTHERS]');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('prefers the label of the server and falls back to the value', async () => {
      const { format } = await open();
      expect(format.label('p1', 'Bar Roma')).toBe('Bar Roma');
      expect(format.label('p1')).toBe('p1');
      expect(format.label('p1', null)).toBe('p1');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });

  describe('measure', () => {
    it('writes counts as quantities and the other measures as amounts', async () => {
      const { format } = await open();
      expect(format.measure('salesCount', 1234)).toBe('1234');
      expect(format.measure('discountedSales', 3)).toBe('3');
      expect(plain(format.measure('revenue', 12.5))).toBe('12,50 €');
      expect(plain(format.measure('averageDiscount', 1))).toBe('1,00 €');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });

  describe('code', () => {
    it('translates the codes it knows and leaves the others as they are', async () => {
      const { format } = await open();
      expect(format.code('documentType', 'receipt')).toBe('[STATS.CODE.documentType.receipt]');
      expect(format.code('paymentChannel', 'fidelityCredit')).toBe(
        '[STATS.CODE.paymentChannel.fidelityCredit]',
      );
      expect(format.code('documentType', 'hologram')).toBe('hologram');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });

  describe('dimension', () => {
    it('shows the names of the server, then the value, and the row of the others', async () => {
      const { format } = await open();
      expect(format.dimension('place', { place: 'p1', placeLabel: 'Bar Roma' })).toBe('Bar Roma');
      expect(format.dimension('place', { place: 'p1' })).toBe('p1');
      expect(format.dimension('place', { place: 'p1', placeLabel: null })).toBe('p1');
      expect(format.dimension('place', {})).toBe('');
      expect(format.dimension('place', { place: OTHERS })).toBe('[STATS.OTHERS]');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('translates the codes of the document types and of the payment methods', async () => {
      const { format } = await open();
      expect(format.dimension('documentType', { documentType: 'invoice' })).toBe(
        '[STATS.CODE.documentType.invoice]',
      );
      expect(format.dimension('paymentChannel', { paymentChannel: 'cash' })).toBe(
        '[STATS.CODE.paymentChannel.cash]',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('names a payment channel with the current name, as deleted without one, as none without an id', async () => {
      const { format } = await open();
      expect(
        format.dimension('paymentType', { paymentType: 'c1', paymentTypeLabel: 'Satispay' }),
      ).toBe('Satispay');
      expect(format.dimension('paymentType', { paymentType: 'c9' })).toBe(
        '[STATS.PAYMENT_TYPE.DELETED]',
      );
      expect(format.dimension('paymentType', { paymentType: null })).toBe(
        '[STATS.PAYMENT_TYPE.NONE]',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('translates the channels of the order, the weekdays and the invoice codes', async () => {
      const { format } = await open();
      expect(format.dimension('orderChannel', { orderChannel: 'eatHere' })).toBe(
        '[STATS.CODE.orderChannel.eatHere]',
      );
      expect(format.dimension('weekday', { weekday: 1 })).toBe('[STATS.CODE.weekday.1]');
      expect(format.dimension('invoiceType', { invoiceType: 'TD24' })).toBe(
        '[STATS.CODE.invoiceType.TD24]',
      );
      expect(format.dimension('invoiceType', { invoiceType: 'TD16' })).toBe('TD16');
      expect(format.dimension('invoicePaymentMethod', { invoicePaymentMethod: 'MP23' })).toBe(
        '[STATS.CODE.invoicePaymentMethod.MP23]',
      );
      expect(format.dimension('invoicePaymentMethod', { invoicePaymentMethod: null })).toBe(
        '[STATS.INVOICE_METHOD.NONE]',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes the time slots as the server names them and the sales outside them as such', async () => {
      const { format } = await open();
      expect(format.dimension('timeSlot', { timeSlot: '06:00-12:00' })).toBe('06:00-12:00');
      expect(format.dimension('timeSlot', { timeSlot: null })).toBe('[STATS.TIME_SLOT.OUTSIDE]');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('names a room by its current name, by its id without one, and says when a sale has none', async () => {
      const { format } = await open();
      expect(format.dimension('room', { room: 'r1', roomLabel: 'Sala' })).toBe('Sala');
      expect(format.dimension('room', { room: 'r1', roomLabel: null })).toBe('r1');
      expect(format.dimension('room', { room: null })).toBe('[STATS.ROOM.NONE]');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('names a device with the name copied in the sale, and none without a device', async () => {
      const { format } = await open();
      expect(format.dimension('device', { device: 'd1', deviceLabel: 'Cassa 1' })).toBe('Cassa 1');
      expect(format.dimension('device', { device: 'd2' })).toBe('d2');
      expect(format.dimension('device', { device: null })).toBe('[STATS.DEVICE.NONE]');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('names a POS terminal with its name, by its id without one, and none without a terminal', async () => {
      const { format } = await open();
      expect(
        format.dimension('posTerminal', { posTerminal: 't1', posTerminalLabel: 'Dojo banco' }),
      ).toBe('Dojo banco');
      expect(format.dimension('posTerminal', { posTerminal: 't2' })).toBe(
        '[STATS.POS_TERMINAL.UNNAMED]',
      );
      expect(format.dimension('posTerminal', { posTerminal: null })).toBe(
        '[STATS.POS_TERMINAL.NONE]',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('adds the translated type to a specific payment (cash, electronic), or the type itself', async () => {
      const { format } = await open();
      const row = (type: unknown) => ({
        specificPayment: 'Buono',
        specificPaymentType: type as string,
      });
      expect(format.dimension('specificPayment', row('cash'))).toBe(
        'Buono ([STATS.CODE.paymentChannel.cash])',
      );
      expect(format.dimension('specificPayment', row('electronic'))).toBe(
        'Buono ([STATS.CODE.paymentChannel.electronic])',
      );
      expect(format.dimension('specificPayment', row('voucher'))).toBe('Buono (voucher)');
      expect(format.dimension('specificPayment', row(''))).toBe('Buono');
      expect(format.dimension('specificPayment', row(null))).toBe('Buono');
      expect(format.dimension('specificPayment', { specificPayment: null })).toBe('');
      expect(format.dimension('specificPayment', { specificPayment: OTHERS })).toBe(
        '[STATS.OTHERS]',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes a week by its first day, the first of the period when that comes after its Monday', async () => {
      const { format, filters } = await open();
      vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key, params) =>
        params === undefined ? key : `${key} ${String(params['day'])}`,
      );
      expect(format.dimension('week', { week: '2026-11-23' })).toBe('STATS.WEEK.FROM 23/11');
      filters.showResolved({ from: '2026-11-25', to: '2026-12-06' });
      expect(format.dimension('week', { week: '2026-11-23' })).toBe('STATS.WEEK.FROM 25/11');
      expect(format.dimension('week', { week: '2026-11-30' })).toBe('STATS.WEEK.FROM 30/11');
      filters.showResolved({ from: '2026-11-01', to: '2026-12-06' });
      expect(format.dimension('week', { week: '2026-11-23' })).toBe('STATS.WEEK.FROM 23/11');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes a month with a capital, and the days and times a comparison names', async () => {
      const { format } = await open();
      expect(format.dimension('month', { month: '2026-11' })).toBe('Nov 2026');
      expect(format.dayMonth('2026-11-24')).toBe('24/11');
      expect(format.weekdayDay('2026-11-24')).toBe('mar 24/11');
      expect(format.range({ from: '2026-11-24', to: '2026-11-24' })).toBe('mar 24/11');
      expect(format.range({ from: '2026-11-01', to: '2026-11-24' })).toBe(
        '[STATS.COMPARISON.RANGE]',
      );
      const t = vi.spyOn(TestBed.inject(I18nService), 't');
      format.range({ from: '2026-11-01', to: '2026-11-24' });
      expect(t).toHaveBeenLastCalledWith('STATS.COMPARISON.RANGE', { from: '01/11', to: '24/11' });
      // A period over two years says them: the year before a year long period would read the same.
      format.range({ from: '2025-12-01', to: '2026-11-30' });
      expect(t).toHaveBeenLastCalledWith('STATS.COMPARISON.RANGE', {
        from: '01/12/2025',
        to: '30/11/2026',
      });
      t.mockRestore();
      expect(format.decimalSeparator()).toBe(',');
      expect(format.time('2026-11-24T14:02:00.000Z', 'Europe/Rome')).toBe('15:02');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes the hour with its minutes and the day as a date', async () => {
      const { format } = await open();
      expect(format.dimension('hour', { hour: 5 })).toBe('05:00');
      expect(format.dimension('hour', { hour: 17 })).toBe('17:00');
      expect(format.dimension('day', { day: '2026-11-18' })).toBe('18 nov 2026');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });
});

describe('StatsFormat, categories, products and operators', () => {
  afterEach(() => {
    backend().verify();
  });

  it('writes a category with its current name, as deleted without one, as none without an id', async () => {
    const { format } = await open();
    expect(format.dimension('category', { category: 'c1', categoryLabel: 'Bibite' })).toBe(
      'Bibite',
    );
    expect(format.dimension('rootCategory', { rootCategory: 'c2' })).toBe(
      '[STATS.CATEGORY.DELETED]',
    );
    expect(format.dimension('category', { category: null })).toBe('[STATS.CATEGORY.NONE]');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('writes a department by name, by id without one and none without a department', async () => {
    const { format } = await open();
    expect(format.dimension('department', { department: 'd1', departmentLabel: 'Bar' })).toBe(
      'Bar',
    );
    expect(format.dimension('department', { department: 'd2' })).toBe('d2');
    expect(format.dimension('department', { department: null })).toBe('[STATS.DEPARTMENT.NONE]');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('writes a product with the name copied in the line, then its label, then its value', async () => {
    const { format } = await open();
    expect(
      format.dimension('product', { product: 'p1', productName: 'Caffè', productLabel: 'x' }),
    ).toBe('Caffè');
    expect(
      format.dimension('product', { product: 'p1', productName: '', productLabel: 'Tè' }),
    ).toBe('Tè');
    expect(format.dimension('product', { product: 'p1' })).toBe('p1');
    expect(format.dimension('product', { product: null })).toBe('');
    expect(
      format.dimension('product', {
        product: UNALLOCATED_PRODUCT,
        productLabel: '000-unallocated',
      }),
    ).toBe('[STATS.PRODUCT.UNALLOCATED]');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('translates the kind of a product', async () => {
    const { format } = await open();
    expect(format.dimension('productKind', { productKind: 'food' })).toBe(
      '[STATS.CODE.productKind.food]',
    );
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('names an operator, as deleted without a name, as none without an id, and the hidden ones together', async () => {
    const { format } = await open();
    expect(format.dimension('operator', { operator: 'u1', operatorLabel: 'Rossi Mario' })).toBe(
      'Rossi Mario',
    );
    expect(format.dimension('sentBy', { sentBy: 'u2' })).toBe('[STATS.OPERATOR.DELETED]');
    expect(format.dimension('operator', { operator: null })).toBe('[STATS.OPERATOR.NONE]');
    expect(format.dimension('sentBy', { sentBy: HIDDEN_OPERATORS })).toBe(
      '[STATS.OPERATOR.HIDDEN]',
    );
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('names a customer with the name copied in the sale, and the three kinds of sale without a name', async () => {
    const { format } = await open();
    expect(format.dimension('customer', { customer: 'c1', customerLabel: 'Rossi' })).toBe('Rossi');
    expect(format.dimension('customer', { customer: 'c2' })).toBe('[STATS.CUSTOMER.UNNAMED]');
    expect(format.dimension('customer', { customer: null })).toBe('[STATS.CUSTOMER.NONE]');
    // The copies without an id are one row, whatever the name copied.
    expect(
      format.dimension('customer', { customer: UNREGISTERED_CUSTOMER, customerLabel: 'Mario' }),
    ).toBe('[STATS.CUSTOMER.UNREGISTERED]');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  it('names the type of a product (the others as such) and the game of a winning', async () => {
    const { format } = await open();
    expect(format.dimension('productType', { productType: 'games' })).toBe(
      '[STATS.CODE.productType.games]',
    );
    expect(format.dimension('productType', { productType: 'exempt' })).toBe(
      '[STATS.CODE.productType.exempt]',
    );
    expect(format.dimension('productType', { productType: null })).toBe(
      '[STATS.PRODUCT_TYPE.OTHER]',
    );
    expect(format.dimension('winProduct', { winProduct: 'g1', winProductLabel: 'Lotto' })).toBe(
      'Lotto',
    );
    expect(format.dimension('winProduct', { winProduct: 'g2' })).toBe(
      '[STATS.WIN_PRODUCT.DELETED]',
    );
    expect(format.dimension('winProduct', { winProduct: null })).toBe('[STATS.WIN_PRODUCT.NONE]');
    expect(format.measure('winsCount', 2)).toBe('2');
    expect(format.measure('customersCount', 3)).toBe('3');
    expect(plain(format.measure('winsAmount', 2))).toBe('2,00 €');
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: [{ code: 'EUR' }] });
  });

  it('counts the tips as a quantity', async () => {
    const { format } = await open();
    expect(format.measure('tipsCount', 3)).toBe('3');
    backend().expectOne(`${API}${URL}`).flush({ data: [] });
  });

  describe('derived', () => {
    const reading = (values: Record<string, number>) => (measure: string) => values[measure] ?? 0;

    it('divides an amount by a quantity and shows a dash without one', async () => {
      const { format } = await open();
      expect(plain(format.derived('averagePrice', reading({ lineRevenue: 30, quantity: 4 })))).toBe(
        '7,50 €',
      );
      expect(format.derived('averagePrice', reading({ lineRevenue: 30 }))).toBe('–');
      expect(plain(format.derived('averageTip', reading({ tips: 9, tipsCount: 3 })))).toBe(
        '3,00 €',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('divides what a terminal took by its sales, with a dash for none', async () => {
      const { format } = await open();
      expect(
        plain(format.derived('averageElectronic', reading({ electronic: 30, salesCount: 4 }))),
      ).toBe('7,50 €');
      expect(format.derived('averageElectronic', reading({ electronic: 30 }))).toBe('–');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('divides a discount by what was sold before it (the sold plus the discount)', async () => {
      const { format } = await open();
      expect(plain(format.derived('discountRate', reading({ discount: 10, revenue: 90 })))).toBe(
        '10%',
      );
      expect(plain(format.derived('discountRate', reading({ discount: 5 })))).toBe('100%');
      expect(format.derived('discountRate', reading({}))).toBe('–');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes the effective commission as a percentage', async () => {
      const { format } = await open();
      expect(plain(format.derived('commissionRate', reading({ commission: 5, lineNet: 50 })))).toBe(
        '10%',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });

    it('writes a margin as a percentage of its cost base, and a dash without one', async () => {
      const { format } = await open();
      expect(
        plain(
          format.derived(
            'marginAveragePct',
            reading({ marginAverage: 10, lineNetWithAverageCost: 50, lineNet: 100 }),
          ),
        ),
      ).toBe('20%');
      expect(format.derived('marginSimplePct', reading({ lineNet: 100 }))).toBe('–');
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });

  describe('measureWith', () => {
    const reading = (values: Record<string, number>) => (measure: string) => values[measure] ?? 0;

    it('has a dash when no line has the cost, the amount when all do, and marks it partial otherwise', async () => {
      const { format } = await open();
      const options = MEASURE_OPTIONS['marginAverage']!;
      expect(format.measureWith('marginAverage', options, reading({ lineNet: 100 }))).toBe('–');
      const full = reading({ marginAverage: 20, lineNetWithAverageCost: 100, lineNet: 100 });
      expect(plain(format.measureWith('marginAverage', options, full))).toBe('20,00 €');
      // A hundredth of difference is the rounding of the cents, not a missing cost.
      const rounded = reading({ marginAverage: 20, lineNetWithAverageCost: 99.996, lineNet: 100 });
      expect(plain(format.measureWith('marginAverage', options, rounded))).toBe('20,00 €');
      const partial = reading({ marginAverage: 10, lineNetWithAverageCost: 50, lineNet: 100 });
      expect(plain(format.measureWith('marginAverage', options, partial))).toBe(
        '10,00 € ([STATS.PARTIAL])',
      );
      backend().expectOne(`${API}${URL}`).flush({ data: [] });
    });
  });
});

describe('DERIVED_COLUMNS', () => {
  // Copied from `stats-service/src/catalog/derived.ts`, the only definition the catalog publishes: the service
  // and the backoffice must keep the same computed columns (the discount rate stays computed here).
  const CATALOG = [
    { id: 'averagePrice', of: 'lineRevenue', per: 'quantity', kind: 'money' },
    { id: 'averageTip', of: 'tips', per: 'tipsCount', kind: 'money' },
    { id: 'commissionRate', of: 'commission', per: 'lineNet', kind: 'percent' },
    { id: 'marginAveragePct', of: 'marginAverage', per: 'lineNetWithAverageCost', kind: 'percent' },
    { id: 'marginSimplePct', of: 'marginSimple', per: 'lineNetWithSimpleCost', kind: 'percent' },
    { id: 'averageElectronic', of: 'electronic', per: 'salesCount', kind: 'money' },
    { id: 'unpaidShare', of: 'unpaid', per: 'revenue', kind: 'percent' },
    { id: 'anomalyShare', of: 'paymentAnomalies', per: 'salesCount', kind: 'percent' },
    { id: 'discountRate', of: 'discount', per: 'revenue', plus: 'discount', kind: 'percent' },
  ];

  it('is the list of computed columns of the catalog of the service, in the same order', () => {
    expect(Object.entries(DERIVED_COLUMNS).map(([id, column]) => ({ id, ...column }))).toEqual(
      CATALOG,
    );
  });
});
