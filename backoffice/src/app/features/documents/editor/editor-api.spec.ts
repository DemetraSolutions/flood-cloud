import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../../testing/api';
import { fakeDocument } from '../../../../testing/documents';
import { signIn } from '../../../../testing/session';
import { DocumentEditorApi, PRODUCT_SEARCH_LIMIT } from './editor-api';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const DOC = '665f1c2e9b1d4a0012ab3401';
const BASE = `${API}/v1/groups/${GROUP}/documents`;

describe('DocumentEditorApi', () => {
  let api: DocumentEditorApi;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    signIn({ role: 'SA', permissions: ['documents:read', 'documents:write'] });
    api = TestBed.inject(DocumentEditorApi);
  });

  afterEach(() => backend().verify());

  it('gives the address of the preview of a group', () => {
    expect(api.previewUrl(GROUP)).toBe(`/v1/groups/${GROUP}/documents/preview`);
  });

  it('issues a document with the key of the submission', async () => {
    const done = api.create(GROUP, { type: 'invoice' }, 'key-1');
    await settle();
    const req = backend().expectOne(BASE);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('Idempotency-Key')).toBe('key-1');
    expect(req.request.body).toEqual({ type: 'invoice' });
    req.flush({ data: fakeDocument() });
    expect((await done).id).toBe(DOC);
  });

  it('replaces a document with the version it was read at', async () => {
    const done = api.update(GROUP, DOC, { type: 'invoice' }, '"v3"');
    await settle();
    const req = backend().expectOne(`${BASE}/${DOC}`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.headers.get('If-Match')).toBe('"v3"');
    req.flush({ data: fakeDocument() });
    expect((await done).id).toBe(DOC);
  });

  it('replaces a document without a version header when none was read', async () => {
    const done = api.update(GROUP, 'a/b', {}, null);
    await settle();
    const req = backend().expectOne(`${BASE}/a%2Fb`);
    expect(req.request.headers.has('If-Match')).toBe(false);
    req.flush({ data: fakeDocument() });
    await done;
  });

  it('searches the products by text, or lists the first ones when there is none', async () => {
    const found = api.products(GROUP, 'caf');
    await settle();
    const first = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/products`);
    expect(first.request.params.get('q')).toBe('caf');
    expect(first.request.params.get('limit')).toBe(String(PRODUCT_SEARCH_LIMIT));
    expect(first.request.params.get('sort')).toBe('name');
    first.flush({ data: [{ id: 'p1', code: 'CAF', name: 'Caffe', type: null, generic: false }], page: { limit: 15, next: null } });
    expect(await found).toHaveLength(1);

    const all = api.products(GROUP, '');
    await settle();
    const second = backend().expectOne((r) => r.url === `${API}/v1/groups/${GROUP}/products`);
    expect(second.request.params.has('q')).toBe(false);
    second.flush({ data: [], page: { limit: 15, next: null } });
    expect(await all).toEqual([]);
  });

  it('reads the ratio of conversion of a product, or none', async () => {
    for (const [stored, expected] of [[4, 4], [0, null], [null, null], [undefined, null]] as const) {
      const done = api.conversionRatio(GROUP, 'p/1');
      await settle();
      backend().expectOne(`${API}/v1/groups/${GROUP}/products/p%2F1`).flush({ data: stored === undefined ? {} : { conversionRatio: stored } });
      expect(await done).toBe(expected);
    }
  });

  it('reads how a product is tracked, with its lots when it has them', async () => {
    const product = `${API}/v1/groups/${GROUP}/products/p1`;
    const lots = api.tracking(GROUP, 'p1');
    await settle();
    backend().expectOne(product).flush({ data: { tracking: 'lotExpiry' } });
    await settle();
    backend().expectOne(`${product}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: '2027-01-31', supplierId: null, barcode: null }] });
    expect(await lots).toEqual({ tracking: 'lotExpiry', lots: [{ id: 'l1', code: 'A', expiry: '2027-01-31' }] });

    for (const stored of ['serial', 'none', 'garbage', undefined]) {
      const other = api.tracking(GROUP, 'p1');
      await settle();
      backend().expectOne(product).flush({ data: stored === undefined ? {} : { tracking: stored } });
      expect(await other).toEqual({ tracking: stored === 'serial' ? 'serial' : 'none', lots: [] });
    }
  });
});
