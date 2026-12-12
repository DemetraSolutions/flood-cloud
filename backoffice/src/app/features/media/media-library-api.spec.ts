import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting } from '../../../testing/api';
import { fakeImage, GROUP } from '../../../testing/companies';
import { MediaLibraryApi } from './media-library-api';

const URL = `${API}/v1/groups/${GROUP}/media/images/i1`;

function api(): MediaLibraryApi {
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  return TestBed.inject(MediaLibraryApi);
}

afterEach(() => backend().verify());

describe('MediaLibraryApi', () => {
  it('reads an image with its version, and a response without one', async () => {
    const service = api();
    const read = service.read(GROUP, 'i1');
    const req = backend().expectOne(URL);
    expect(req.request.method).toBe('GET');
    req.flush({ data: fakeImage() }, { headers: { ETag: '"v1"' } });
    expect(await read).toEqual({ image: fakeImage(), etag: '"v1"' });
    const again = service.read(GROUP, 'i1');
    backend().expectOne(URL).flush({ data: fakeImage() });
    expect((await again).etag).toBeNull();
  });

  it('modifies with If-Match, or without one when there is no version', async () => {
    const service = api();
    const update = service.update(GROUP, 'i1', { name: 'N', companyId: null }, '"v1"');
    const req = backend().expectOne(URL);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.headers.get('If-Match')).toBe('"v1"');
    expect(req.request.body).toEqual({ name: 'N', companyId: null });
    req.flush({ data: fakeImage() }, { headers: { ETag: '"v2"' } });
    expect((await update).etag).toBe('"v2"');
    const bare = service.update(GROUP, 'i1', { alt: '' }, null);
    const second = backend().expectOne(URL);
    expect(second.request.headers.has('If-Match')).toBe(false);
    second.flush({ data: fakeImage() });
    await bare;
  });

  it.each(['trash', 'restore'] as const)('posts %s with If-Match', async (action) => {
    const service = api();
    const done = service[action](GROUP, 'i1', '"v1"');
    const req = backend().expectOne(`${URL}/${action}`);
    expect(req.request.method).toBe('POST');
    expect(req.request.headers.get('If-Match')).toBe('"v1"');
    req.flush({ data: fakeImage({ trashed: action === 'trash' }) }, { headers: { ETag: '"v2"' } });
    expect((await done).image.trashed).toBe(action === 'trash');
  });

  it('trashes many images with no version', async () => {
    const done = api().trashMany(GROUP, ['a', 'b']);
    const req = backend().expectOne(`${API}/v1/groups/${GROUP}/media/images/trash`);
    expect(req.request.body).toEqual({ ids: ['a', 'b'] });
    req.flush({ data: { results: [{ id: 'a', outcome: 'trashed' }] } });
    expect(await done).toEqual({ results: [{ id: 'a', outcome: 'trashed' }] });
  });

  it('deletes with If-Match', async () => {
    const done = api().remove(GROUP, 'i1', '"v2"');
    const req = backend().expectOne(URL);
    expect(req.request.method).toBe('DELETE');
    expect(req.request.headers.get('If-Match')).toBe('"v2"');
    req.flush(null, { status: 204, statusText: 'No Content' });
    await done;
  });
});
