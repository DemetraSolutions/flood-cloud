import { HttpHeaders } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { StockApi } from './stock-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

describe('StockApi', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', groupId: GROUP, permissions: ['warehouse:read'] });
  });

  afterEach(() => backend().verify());

  it('names the paths of the reports', () => {
    const api = TestBed.inject(StockApi);
    expect(api.url('g/1', 'stock')).toBe('/v1/groups/g%2F1/warehouse/stock');
    expect(api.url(GROUP, 'stock/summary')).toBe(`/v1/groups/${GROUP}/warehouse/stock/summary`);
  });

  it('reads a page of the movements with their lines', async () => {
    const read = TestBed.inject(StockApi).lines(GROUP, { dateFrom: 'a', limit: '50' });
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/movements/lines`);
    expect(request.request.params.get('dateFrom')).toBe('a');
    request.flush({ data: [], page: { limit: 50, next: null } });
    expect((await read).page.next).toBeNull();
  });

  it('downloads a CSV with the name the server proposes', async () => {
    const read = TestBed.inject(StockApi).file(GROUP, 'stock-at-date', { date: '2026-12-01' }, 'csv');
    const request = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/stock-at-date.csv`);
    expect(request.request.responseType).toBe('blob');
    request.flush(new Blob(['a']), { headers: new HttpHeaders({ 'Content-Disposition': 'attachment; filename="warehouse_stock_at_date_2026-12-01.csv"' }) });
    expect((await read).fileName).toBe('warehouse_stock_at_date_2026-12-01.csv');
  });

  it('has no name when the server proposes none', async () => {
    const read = TestBed.inject(StockApi).file(GROUP, 'stock', {}, 'csv');
    backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/stock.csv`).flush(new Blob(['a']));
    expect((await read).fileName).toBeNull();
  });

  it.each([
    ['stock', 'stock.xlsx'],
    ['stock-at-date', 'stock-at-date.xlsx'],
    ['movements/lines', 'movements/lines.xlsx'],
  ] as const)('downloads the Excel of the report %s from %s', async (report, path) => {
    const read = TestBed.inject(StockApi).file(GROUP, report, { date: '2026-12-01' }, 'xlsx');
    backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/warehouse/${path}`).flush(new Blob(['a']));
    expect((await read).fileName).toBeNull();
  });
});
