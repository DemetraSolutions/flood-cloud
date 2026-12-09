import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { DeferredInvoicesApi } from './deferred-invoices-api';
import { BatchResult, DeferredInvoicesBody } from './deferred-invoices.types';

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
});
