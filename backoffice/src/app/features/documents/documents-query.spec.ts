import { addDays, dayOf, isDay, periodOf, requestFilters, validFilters } from './documents-query';
import { kindOfType } from './documents.types';

const OID = '665f1c2e9b1d4a0012ab34a1';
const invoice = kindOfType('invoice')!;
const order = kindOfType('order')!;
const delivery = kindOfType('delivery')!;
const customerOrder = kindOfType('customer-order')!;

describe('documents query', () => {
  it('recognizes calendar days that exist', () => {
    expect(isDay('2026-12-04')).toBe(true);
    expect(isDay('2024-02-29')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('2026-13-01')).toBe(false);
    expect(isDay('04/12/2026')).toBe(false);
  });

  it('moves a day by some days in the calendar', () => {
    expect(addDays('2026-12-04', 1)).toBe('2026-12-05');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-12-04', -29)).toBe('2026-11-05');
  });

  it('tells today from the clock of the server', () => {
    const noon = new Date(2026, 11, 4, 12, 0, 0).getTime() / 1000;
    expect(dayOf(noon)).toBe('2026-12-04');
    expect(dayOf(new Date(2026, 0, 5, 12).getTime() / 1000)).toBe('2026-01-05');
  });

  describe('validFilters', () => {
    it('keeps the valid values of the filters the type allows, trimmed', () => {
      expect(
        validFilters(invoice, {
          companyId: OID,
          placeId: OID,
          contactId: OID,
          q: ' rossi ',
          prefixSuffix: 'A/',
          number: '12',
          totalMin: '10.5',
          totalMax: '-3',
          from: '2026-01-01',
          to: '2026-01-31',
          documentType: 'TD01',
          sendStatus: 'sent',
          hasCreditNote: 'true',
        }),
      ).toEqual({
        companyId: OID,
        placeId: OID,
        contactId: OID,
        q: 'rossi',
        prefixSuffix: 'A/',
        number: '12',
        totalMin: '10.5',
        totalMax: '-3',
        from: '2026-01-01',
        to: '2026-01-31',
        documentType: 'TD01',
        sendStatus: 'sent',
        hasCreditNote: 'true',
      });
    });

    it('drops the invalid values and the filters of another type', () => {
      expect(
        validFilters(order, {
          companyId: 'x',
          placeId: 'y',
          contactId: 'z',
          q: '',
          prefixSuffix: 'x'.repeat(21),
          number: '1234567890',
          totalMin: '1.234',
          totalMax: 'abc',
          from: '2026-02-30',
          to: 'garbage',
          documentType: 'TD01',
          sendStatus: 'sent',
          hasCreditNote: 'true',
          invoiced: 'true',
          orderStatus: '3',
        }),
      ).toEqual({});
      expect(validFilters(invoice, { documentType: 'TD99', sendStatus: 'nope', hasCreditNote: 'false', q: 'x'.repeat(101) })).toEqual({});
    });

    it('validates the filters of the other types', () => {
      expect(validFilters(delivery, { invoiced: 'false' })).toEqual({ invoiced: 'false' });
      expect(validFilters(delivery, { invoiced: 'maybe' })).toEqual({});
      expect(validFilters(customerOrder, { orderStatus: '12' })).toEqual({ orderStatus: '12' });
      expect(validFilters(customerOrder, { orderStatus: '13' })).toEqual({});
      expect(validFilters(customerOrder, { orderStatus: '0' })).toEqual({});
    });
  });

  describe('periodOf', () => {
    it('defaults to the last 30 days up to today without a customer', () => {
      expect(periodOf({}, '2026-12-04')).toEqual({ from: '2026-11-05', to: '2026-12-04', problem: null });
    });

    it('keeps the days chosen', () => {
      expect(periodOf({ from: '2026-01-01', to: '2026-03-01' }, '2026-12-04')).toEqual({ from: '2026-01-01', to: '2026-03-01', problem: null });
    });

    it('leaves the period open with a customer', () => {
      expect(periodOf({ contactId: OID }, '2026-12-04')).toEqual({ from: null, to: null, problem: null });
      expect(periodOf({ contactId: OID, from: '2026-01-01' }, '2026-12-04')).toEqual({ from: '2026-01-01', to: null, problem: null });
      expect(periodOf({ contactId: OID, to: '2026-01-01' }, '2026-12-04')).toEqual({ from: null, to: '2026-01-01', problem: null });
    });

    it('reports a period in the wrong order, also with a customer', () => {
      expect(periodOf({ from: '2026-03-01', to: '2026-01-01' }, '2026-12-04').problem).toBe('DOCUMENTS.PERIOD.ORDER');
      expect(periodOf({ contactId: OID, from: '2026-03-01', to: '2026-01-01' }, '2026-12-04').problem).toBe('DOCUMENTS.PERIOD.ORDER');
    });

    it('reports a period over a year without a customer, and accepts it with one', () => {
      expect(periodOf({ from: '2025-01-01', to: '2025-12-31' }, '2026-12-04').problem).toBeNull();
      expect(periodOf({ from: '2025-01-01', to: '2026-01-01' }, '2026-12-04').problem).toBe('DOCUMENTS.PERIOD.TOO_LONG');
      expect(periodOf({ contactId: OID, from: '2020-01-01', to: '2026-01-01' }, '2026-12-04').problem).toBeNull();
    });
  });

  describe('requestFilters', () => {
    const period = { from: '2026-11-05', to: '2026-12-04', problem: null } as const;

    it('is null while the period has a problem', () => {
      expect(requestFilters(invoice, {}, { ...period, problem: 'DOCUMENTS.PERIOD.ORDER' }, false)).toBeNull();
    });

    it('asks for the type, the filters and the period with the last day made exclusive', () => {
      expect(requestFilters(invoice, { q: 'x', from: '2000-01-01', to: '2000-01-02' }, period, false)).toEqual({
        q: 'x',
        type: 'invoice',
        from: '2026-11-05',
        to: '2026-12-05',
      });
    });

    it('asks for no period when it is open', () => {
      expect(requestFilters(delivery, { from: '2026-01-01' }, { from: null, to: null, problem: null }, false)).toEqual({ type: 'delivery' });
    });

    it('adds the state of the errors only in the tab of a fiscal type', () => {
      expect(requestFilters(invoice, {}, period, true)?.['sendState']).toBe('error');
      expect(requestFilters(invoice, {}, period, false)?.['sendState']).toBeUndefined();
      expect(requestFilters(delivery, {}, period, true)?.['sendState']).toBeUndefined();
    });
  });
});
