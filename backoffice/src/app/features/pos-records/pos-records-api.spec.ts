import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { PosRecordsApi } from './pos-records-api';

afterEach(() => backend().verify());

describe('PosRecordsApi', () => {
  it('downloads the CSV of the closures with the filters', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(PosRecordsApi).closuresFile('g 1', { from: '2026-11-01T00:00:00.000Z' }, 'csv');
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/closures.csv`);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('from')).toBe('2026-11-01T00:00:00.000Z');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="closures_2026-12-04.csv"' } });
    const file = await done;
    expect(file.fileName).toBe('closures_2026-12-04.csv');
    expect(file.blob.size).toBe(1);
  });
  it('downloads the Excel of the closures', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(PosRecordsApi).closuresFile('g 1', { from: 'a' }, 'xlsx');
    backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/closures.xlsx`).flush(new Blob(['x']));
    expect((await done).fileName).toBeNull();
  });

  it.each([
    ['sheets', 'shifts.csv'],
    ['movements', 'shifts/movements.csv'],
    ['workbook', 'shifts.xlsx'],
  ] as const)('downloads the %s of the cash shifts from %s with the filters', async (file, path) => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const done = TestBed.inject(PosRecordsApi).shiftsFile('g 1', { from: '2026-11-01T00:00:00.000Z', closed: 'true' }, file);
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/g%201/${path}`);
    expect(request.request.method).toBe('GET');
    expect(request.request.params.get('closed')).toBe('true');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="distinte-turni.csv"' } });
    expect((await done).fileName).toBe('distinte-turni.csv');
  });
});
