import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { PosRecordsApi } from './pos-records-api';

afterEach(() => backend().verify());

describe('PosRecordsApi', () => {
  it('downloads the CSV of the closures with the filters', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(PosRecordsApi).closuresCsv('g 1', { from: '2026-11-01T00:00:00.000Z' });
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/closures.csv`);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('from')).toBe('2026-11-01T00:00:00.000Z');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="closures_2026-12-04.csv"' } });
    const file = await done;
    expect(file.fileName).toBe('closures_2026-12-04.csv');
    expect(file.blob.size).toBe(1);
  });
});
