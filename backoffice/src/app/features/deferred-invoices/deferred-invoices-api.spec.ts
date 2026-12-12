import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { DeferredInvoicesApi } from './deferred-invoices-api';
import { BatchResult, DeferredInvoicesBody, FromSalesBody, FromSalesResult } from './deferred-invoices.types';

afterEach(() => backend().verify());

const body: DeferredInvoicesBody = { source: 'receipts', groups: [{ companyId: 'c', contactId: 'k', ids: ['s1'] }] };
const result: BatchResult = { source: 'receipts', results: [], summary: { requested: 1, created: 0, existing: 0, failed: 0 } };

describe('DeferredInvoicesApi', () => {
  it('posts the groups with the idempotency key and returns the outcome', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(DeferredInvoicesApi).create('g 1', body, 'key-1');
    const request = backend().expectOne(`${API}/v1/groups/g%201/deferred-invoices`);
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(request.request.body).toEqual(body);
    request.flush({ data: result });
    expect(await done).toEqual(result);
  });

  it('rejects with the error of a request refused as a whole', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(DeferredInvoicesApi).create('g', body, 'k');
    backend().expectOne(`${API}/v1/groups/g/deferred-invoices`).flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'x' });
    await expect(done).rejects.toBeInstanceOf(ApiError);
  });

  it.each([
    ['csv', 'candidates.csv'],
    ['xlsx', 'candidates.xlsx'],
  ] as const)('downloads the candidates as %s with the query of the list', async (format, path) => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(DeferredInvoicesApi).file('g 1', { source: 'receipts', from: '2026-11-01', to: '2026-12-01' }, format);
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/deferred-invoices/${path}`);
    expect(request.request.method).toBe('GET');
    expect(request.request.responseType).toBe('blob');
    expect(request.request.params.keys().sort()).toEqual(['from', 'source', 'to']);
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': `attachment; filename="fatture-differite-receipts_2026-11-01_2026-11-30.${format}"` } });
    expect((await done).fileName).toBe(`fatture-differite-receipts_2026-11-01_2026-11-30.${format}`);
  });

  describe('fromSales', () => {
    const fromBody: FromSalesBody = { ids: ['s1', 's2'], placeId: 'p1', date: '2026-12-01' };
    const fromResult: FromSalesResult = {
      results: [{ id: 's1', outcome: 'invoiced', invoiceId: 'i1' }, { id: 's2', outcome: 'skipped', issue: 'invoiced' }],
      groups: [],
      summary: { requested: 2, invoiced: 1, skipped: 1, invoices: 1 },
    };

    it('posts the sales with the idempotency key and returns the outcome', async () => {
      TestBed.configureTestingModule({ providers: provideApiTesting() });
      const done = TestBed.inject(DeferredInvoicesApi).fromSales('g 1', fromBody, 'key-2');
      const request = backend().expectOne(`${API}/v1/groups/g%201/deferred-invoices/from-sales`);
      expect(request.request.method).toBe('POST');
      expect(request.request.headers.get('Idempotency-Key')).toBe('key-2');
      expect(request.request.body).toEqual(fromBody);
      request.flush({ data: fromResult });
      expect(await done).toEqual(fromResult);
    });

    it('rejects with the error of a request refused as a whole', async () => {
      TestBed.configureTestingModule({ providers: provideApiTesting() });
      const done = TestBed.inject(DeferredInvoicesApi).fromSales('g', fromBody, 'k');
      backend().expectOne(`${API}/v1/groups/g/deferred-invoices/from-sales`).flush(errorBody('RATE_LIMITED'), { status: 429, statusText: 'x' });
      await expect(done).rejects.toBeInstanceOf(ApiError);
    });
  });
});
