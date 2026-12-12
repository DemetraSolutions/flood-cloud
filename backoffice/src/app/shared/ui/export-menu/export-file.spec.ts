import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { formatChoices, getFile } from './export-file';

function setup() {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  return { http: TestBed.inject(HttpClient), controller: TestBed.inject(HttpTestingController) };
}

describe('getFile', () => {
  it('reads the file and the name of the server, with the filters', async () => {
    const { http, controller } = setup();
    const result = getFile(http, '/v1/x.csv', { a: '1' });
    const request = controller.expectOne('/v1/x.csv?a=1');
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="x_2026.csv"' } });
    expect((await result).fileName).toBe('x_2026.csv');
    controller.verify();
  });

  it('works without filters and without a name', async () => {
    const { http, controller } = setup();
    const result = getFile(http, '/v1/x.xlsx');
    controller.expectOne('/v1/x.xlsx').flush(new Blob(['x']));
    expect((await result).fileName).toBeNull();
  });
});

describe('formatChoices', () => {
  it('offers CSV then Excel, each asking for its own format', async () => {
    const request = vi.fn(() => Promise.resolve({ blob: new Blob([]), fileName: null }));
    const [csv, xlsx] = formatChoices(request, 'sales');
    expect([csv.id, xlsx.id]).toEqual(['csv', 'xlsx']);
    expect([csv.fallbackName, xlsx.fallbackName]).toEqual(['sales.csv', 'sales.xlsx']);
    await csv.request();
    await xlsx.request();
    expect(request.mock.calls).toEqual([['csv'], ['xlsx']]);
  });
});
