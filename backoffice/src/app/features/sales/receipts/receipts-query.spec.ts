import { periodOf } from '../../documents/documents-query';
import { amountProblem, receiptFiltersOf, receiptRequest, validReceiptFilters } from './receipts-query';

const ID = '665f1c2e9b1d4a0012ab34a1';

describe('receiptFiltersOf', () => {
  it('has the room only for the charges', () => {
    expect(receiptFiltersOf('receipt')).not.toContain('room');
    expect(receiptFiltersOf('charge')).toContain('room');
  });
});

describe('validReceiptFilters', () => {
  it('keeps the valid values, trimmed, and drops the invalid ones and the unknown names', () => {
    expect(
      validReceiptFilters('charge', {
        companyId: ID,
        placeId: 'nope',
        userId: ID,
        from: '2026-11-01',
        to: '2026-02-30',
        payment: 'cash',
        reportNumber: '12',
        receiptNumber: '1234567890',
        totalMin: '12.5',
        totalMax: '12.555',
        table: ' T1 ',
        room: '101',
        invoiced: 'true',
        invoiceable: 'false',
        other: 'x',
      }),
    ).toEqual({ companyId: ID, userId: ID, from: '2026-11-01', payment: 'cash', reportNumber: '12', totalMin: '12.5', table: 'T1', room: '101', invoiced: 'true' });
  });

  it('drops the room of a list that has none, empty texts and texts too long', () => {
    expect(validReceiptFilters('receipt', { room: '101', table: '', invoiceable: 'true' })).toEqual({ invoiceable: 'true' });
    expect(validReceiptFilters('receipt', { table: 'x'.repeat(101), payment: 'bitcoin' })).toEqual({});
  });
});

describe('amountProblem', () => {
  it('flags the largest below the smallest only', () => {
    expect(amountProblem({ totalMin: '10', totalMax: '5' })).toBe('SALES.RECEIPTS.AMOUNT_ORDER');
    expect(amountProblem({ totalMin: '5', totalMax: '5' })).toBeNull();
    expect(amountProblem({ totalMin: '5' })).toBeNull();
    expect(amountProblem({})).toBeNull();
  });
});

describe('receiptRequest', () => {
  const today = '2026-12-04';

  it('asks for the kind, the filters and the period as the instants of the local days', () => {
    const filters = { placeId: ID, from: '2026-11-01', to: '2026-11-30' };
    const query = receiptRequest('receipt', filters, periodOf(filters, today)) as Record<string, string>;
    expect(query['receiptType']).toBe('receipt');
    expect(query['placeId']).toBe(ID);
    expect(query['from']).toBe(new Date(2026, 10, 1).toISOString());
    expect(query['to']).toBe(new Date(2026, 11, 1).toISOString());
  });

  it('uses the last 30 days when the period is not chosen', () => {
    const query = receiptRequest('charge', {}, periodOf({}, today)) as Record<string, string>;
    expect(query['from']).toBe(new Date(2026, 10, 5).toISOString());
    expect(query['to']).toBe(new Date(2026, 11, 5).toISOString());
  });

  it('asks nothing while the period or the amounts are wrong', () => {
    const wrong = { from: '2026-12-01', to: '2026-11-01' };
    expect(receiptRequest('receipt', wrong, periodOf(wrong, today))).toBeNull();
    const amounts = { totalMin: '9', totalMax: '1' };
    expect(receiptRequest('receipt', amounts, periodOf(amounts, today))).toBeNull();
  });
});
