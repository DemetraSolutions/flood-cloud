import { HttpRequest } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { ApiError } from '../../core/api/api-error';
import { DocumentsApi, fileNameOf, skippedLinesOf } from './documents-api';
import { PassivePreview } from './passive.types';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}/documents`;

function request(url: string): ReturnType<ReturnType<typeof backend>['expectOne']> {
  return backend().expectOne((r: HttpRequest<unknown>) => r.url === url);
}

describe('fileNameOf', () => {
  it('reads the name of a Content-Disposition header', () => {
    expect(fileNameOf('attachment; filename="IT01.xml"')).toBe('IT01.xml');
    expect(fileNameOf('attachment; filename="a b.zip"')).toBe('a b.zip');
  });

  it('gives null without a usable name', () => {
    expect(fileNameOf(null)).toBeNull();
    expect(fileNameOf('attachment')).toBeNull();
    expect(fileNameOf('attachment; filename=""')).toBeNull();
    expect(fileNameOf('attachment; filename="../etc/passwd"')).toBeNull();
    expect(fileNameOf(`attachment; filename="${'a'.repeat(201)}"`)).toBeNull();
  });
});

describe('skippedLinesOf', () => {
  it('reads the positions of the header', () => {
    expect(skippedLinesOf('1, 3,12')).toEqual([1, 3, 12]);
  });

  it('ignores what is not a position, and an absent header', () => {
    expect(skippedLinesOf('0,-2,x,1.5,,4')).toEqual([4]);
    expect(skippedLinesOf('')).toEqual([]);
    expect(skippedLinesOf(null)).toEqual([]);
  });
});

describe('DocumentsApi', () => {
  let api: DocumentsApi;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['documents:read', 'documents:write'] });
    api = TestBed.inject(DocumentsApi);
  });

  afterEach(() => backend().verify());

  it('builds the path of the documents of a group, encoding the id', () => {
    expect(api.baseUrl(GROUP)).toBe(`/v1/groups/${GROUP}/documents`);
    expect(api.baseUrl('a/b')).toBe('/v1/groups/a%2Fb/documents');
  });

  describe('downloads', () => {
    it('reads the XML of a document with the name the server proposes', async () => {
      const done = api.xml(GROUP, DOC);
      await settle();
      const req = request(`${BASE}/${DOC}/xml`);
      expect(req.request.method).toBe('GET');
      expect(req.request.responseType).toBe('blob');
      req.flush(new Blob(['<xml/>']), { headers: { 'Content-Disposition': 'attachment; filename="IT01.xml"' } });
      const file = await done;
      expect(file.fileName).toBe('IT01.xml');
      expect(file.blob.size).toBe(6);
    });

    it('reads the original file of a passive invoice, without a name when none is sent', async () => {
      const done = api.file(GROUP, DOC);
      await settle();
      const req = request(`${BASE}/${DOC}/file`);
      expect(req.request.method).toBe('GET');
      req.flush(new Blob(['x']));
      expect((await done).fileName).toBeNull();
    });

    it('reads the zip of the ids chosen', async () => {
      const done = api.zip(GROUP, ['a', 'b']);
      await settle();
      const req = request(`${BASE}.zip`);
      expect(req.request.params.get('ids')).toBe('a,b');
      req.flush(new Blob(['z']), { headers: { 'Content-Disposition': 'attachment; filename="documenti.zip"' } });
      expect((await done).fileName).toBe('documenti.zip');
    });

    it('reads the CSV and the Excel with the filters of the list', async () => {
      const xlsx = api.listFile(GROUP, { type: 'invoice' }, 'xlsx');
      await settle();
      request(`${BASE}.xlsx`).flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="documents_2026-12-04.xlsx"' } });
      expect((await xlsx).fileName).toBe('documents_2026-12-04.xlsx');
      const done = api.listFile(GROUP, { type: 'invoice', q: 'x' }, 'csv');
      await settle();
      const req = request(`${BASE}.csv`);
      expect(req.request.params.get('type')).toBe('invoice');
      expect(req.request.params.get('q')).toBe('x');
      req.flush(new Blob(['c']));
      await done;
    });

    it('fails with the error of the backend', async () => {
      const done = api.zip(GROUP, ['a']);
      await settle();
      request(`${BASE}.zip`).flush(new Blob([JSON.stringify(errorBody('PAYLOAD_TOO_LARGE'))], { type: 'application/json' }), { status: 413, statusText: 'x' });
      const error = (await done.catch((e: unknown) => e)) as ApiError;
      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(413);
    });
  });

  describe('supplier order', () => {
    it('exports the Logista file with a POST and no body, and reads the lines left out', async () => {
      const done = api.logistaExport(GROUP, DOC);
      await settle();
      const req = request(`${BASE}/${DOC}/logista-export`);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toBeNull();
      req.flush(new Blob(['x']), { headers: { 'Content-Disposition': 'attachment; filename="order_7.xlsx"', 'X-Skipped-Lines': '2,5' } });
      const file = await done;
      expect(file.fileName).toBe('order_7.xlsx');
      expect(file.skipped).toEqual([2, 5]);
    });

    it('reads a file without a name and without lines left out', async () => {
      const done = api.logistaExport(GROUP, DOC);
      await settle();
      request(`${BASE}/${DOC}/logista-export`).flush(new Blob(['x']));
      const file = await done;
      expect(file.fileName).toBeNull();
      expect(file.skipped).toEqual([]);
    });

    it('loads the stock with the version, the key and the body', async () => {
      const done = api.stockLoad(GROUP, DOC, '"v1"', { storageId: 's1' }, 'key-1');
      await settle();
      const req = request(`${BASE}/${DOC}/stock-load`);
      expect(req.request.method).toBe('POST');
      expect(req.request.headers.get('If-Match')).toBe('"v1"');
      expect(req.request.headers.get('Idempotency-Key')).toBe('key-1');
      expect(req.request.body).toEqual({ storageId: 's1' });
      req.flush({ data: {} });
      await expect(done).resolves.toBeUndefined();
    });

    it('loads the stock without a version', async () => {
      const done = api.stockLoad(GROUP, DOC, null, {}, 'key-2');
      await settle();
      const req = request(`${BASE}/${DOC}/stock-load`);
      expect(req.request.headers.has('If-Match')).toBe(false);
      req.flush({ data: {} });
      await done;
    });
  });

  describe('writes', () => {
    it.each([
      ['resend', 'resend', (etag: string | null) => api.resend(GROUP, DOC, etag)],
      ['manual', 'manual', (etag: string | null) => api.manual(GROUP, DOC, etag)],
      ['reset', 'invoicing-reset', (etag: string | null) => api.reset(GROUP, DOC, etag)],
    ])('sends %s with the version of the document', async (_name, path, call) => {
      const done = call('"v1"');
      await settle();
      const req = request(`${BASE}/${DOC}/${path}`);
      expect(req.request.method).toBe('POST');
      expect(req.request.headers.get('If-Match')).toBe('"v1"');
      expect(req.request.body).toBeNull();
      req.flush(null, { status: 204, statusText: 'No Content' });
      await expect(done).resolves.toBeUndefined();
    });

    it('sends no If-Match without a version', async () => {
      const done = api.resend(GROUP, DOC, null);
      await settle();
      const req = request(`${BASE}/${DOC}/resend`);
      expect(req.request.headers.has('If-Match')).toBe(false);
      req.flush(null, { status: 204, statusText: 'No Content' });
      await done;
    });

    it('fails with the error of the backend on a stale version', async () => {
      const done = api.manual(GROUP, DOC, '"old"');
      await settle();
      request(`${BASE}/${DOC}/manual`).flush(errorBody('PRECONDITION_FAILED'), { status: 412, statusText: 'x' });
      expect(((await done.catch((e: unknown) => e)) as ApiError).status).toBe(412);
    });

    it('deletes a document with its version, a passive invoice with its own route', async () => {
      const first = api.remove(GROUP, DOC, '"v1"', false);
      await settle();
      const one = request(`${BASE}/${DOC}`);
      expect(one.request.method).toBe('DELETE');
      expect(one.request.headers.get('If-Match')).toBe('"v1"');
      one.flush(null, { status: 204, statusText: 'No Content' });
      await first;

      const second = api.remove(GROUP, DOC, null, true);
      await settle();
      const two = request(`${BASE}/passive/${DOC}`);
      expect(two.request.method).toBe('DELETE');
      expect(two.request.headers.has('If-Match')).toBe(false);
      two.flush(null, { status: 204, statusText: 'No Content' });
      await second;
    });
  });

  describe('passive invoices', () => {
    const file = new File(['<xml/>'], 'IT01.xml', { type: 'text/xml' });

    it('sends the file to preview as multipart and returns what would be registered', async () => {
      const preview = { duplicate: null } as unknown as PassivePreview;
      const done = api.previewPassive(GROUP, file);
      await settle();
      const req = request(`${BASE}/passive/preview`);
      expect(req.request.method).toBe('POST');
      const body = req.request.body as FormData;
      expect((body.get('file') as File).name).toBe('IT01.xml');
      req.flush({ data: preview });
      await expect(done).resolves.toEqual(preview);
    });

    it('registers the invoice with the data as JSON and the Idempotency-Key', async () => {
      const done = api.createPassive(GROUP, file, { placeId: 'p1', matches: [{ line: 0, productId: null }] }, 'key-1');
      await settle();
      const req = request(`${BASE}/passive`);
      expect(req.request.method).toBe('POST');
      expect(req.request.headers.get('Idempotency-Key')).toBe('key-1');
      const body = req.request.body as FormData;
      expect(JSON.parse(body.get('data') as string)).toEqual({ placeId: 'p1', matches: [{ line: 0, productId: null }] });
      expect((body.get('file') as File).name).toBe('IT01.xml');
      req.flush({ data: { id: DOC } }, { status: 201, statusText: 'Created' });
      await expect(done).resolves.toEqual({ id: DOC });
    });

    it('changes the matches with the version of the document', async () => {
      const done = api.updatePassive(GROUP, DOC, '"v2"', { matches: [], loadStock: false });
      await settle();
      const req = request(`${BASE}/passive/${DOC}`);
      expect(req.request.method).toBe('PUT');
      expect(req.request.headers.get('If-Match')).toBe('"v2"');
      expect(req.request.body).toEqual({ matches: [], loadStock: false });
      req.flush(null, { status: 204, statusText: 'No Content' });
      await done;
    });
  });
});
