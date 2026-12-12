import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { ApiError } from '../../core/api/api-error';
import { BulkApi, inBlocks } from './bulk-api';

const URL = '/v1/groups/g/things/bulk-trash';

describe('inBlocks', () => {
  it('splits a list in blocks of at most the size, keeping the order', () => {
    expect(inBlocks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it('gives no block for an empty list', () => {
    expect(inBlocks([], 3)).toEqual([]);
  });
});

describe('BulkApi', () => {
  afterEach(() => backend().verify());

  it('posts the ids once and returns the results', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const run = TestBed.inject(BulkApi).run(URL, ['a', 'b'], 10);
    const request = backend().expectOne(`${API}${URL}`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ ids: ['a', 'b'] });
    request.flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'skipped', issue: 'forbidden' }] } });
    expect(await run).toEqual({
      results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'skipped', issue: 'forbidden' }],
      error: null,
    });
  });

  it('drops the repeated ids and sends the rest in blocks, one after the other', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const run = TestBed.inject(BulkApi).run(URL, ['a', 'b', 'a', 'c'], 2);
    const first = backend().expectOne(`${API}${URL}`);
    expect(first.request.body).toEqual({ ids: ['a', 'b'] });
    first.flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'trashed' }] } });
    await settle();
    const second = backend().expectOne(`${API}${URL}`);
    expect(second.request.body).toEqual({ ids: ['c'] });
    second.flush({ data: { results: [{ id: 'c', outcome: 'trashed' }] } });
    const done = await run;
    expect(done.results.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(done.error).toBeNull();
  });

  it('does not call the server for no ids', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    expect(await TestBed.inject(BulkApi).run(URL, [], 5)).toEqual({ results: [], error: null });
  });

  it('stops at a failed block and returns what the earlier blocks did with the error, without throwing', async () => {
    TestBed.configureTestingModule({ providers: provideApiTesting() });
    const run = TestBed.inject(BulkApi).run(URL, ['a', 'b', 'c'], 2);
    backend()
      .expectOne(`${API}${URL}`)
      .flush({ data: { results: [{ id: 'a', outcome: 'trashed' }, { id: 'b', outcome: 'trashed' }] } });
    await settle();
    backend()
      .expectOne(`${API}${URL}`)
      .flush(errorBody('SERVICE_UNAVAILABLE'), { status: 503, statusText: 'x' });
    const done = await run;
    expect(done.results.map((r) => r.id)).toEqual(['a', 'b']);
    expect(done.error).toBeInstanceOf(ApiError);
  });
});
