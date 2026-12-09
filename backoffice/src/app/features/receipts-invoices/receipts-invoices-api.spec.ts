import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { ReceiptsInvoicesApi } from './receipts-invoices-api';

afterEach(() => backend().verify());

describe('ReceiptsInvoicesApi', () => {
  it('downloads the workbook of the month with the filters', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(ReceiptsInvoicesApi).workbook('g 1', { month: '2026-11', placeId: 'p1' });
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/receipts-invoices.xlsx`);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('month')).toBe('2026-11');
    expect(request.request.params.get('placeId')).toBe('p1');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="receipts-invoices_2026-11.xlsx"' } });
    const file = await done;
    expect(file.fileName).toBe('receipts-invoices_2026-11.xlsx');
    expect(file.blob.size).toBe(1);
  });
});
