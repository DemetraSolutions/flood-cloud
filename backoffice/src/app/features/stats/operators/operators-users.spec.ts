import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { API, backend, provideApiTesting, settle } from '../../../../testing/api';
import { loadOperators, MAX_OPERATOR_PAGES, operatorLabel } from './operators-users';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

const user = (id: string, extra: object = {}) => ({
  id,
  username: `user-${id}`,
  firstName: null,
  lastName: null,
  hiddenInStats: false,
  ...extra,
});

describe('operatorLabel', () => {
  it('writes surname and name, whichever of them there is, or the username', () => {
    expect(operatorLabel({ username: 'm.rossi', lastName: 'Rossi', firstName: 'Mario' })).toBe(
      'Rossi Mario',
    );
    expect(operatorLabel({ username: 'm.rossi', lastName: 'Rossi', firstName: null })).toBe(
      'Rossi',
    );
    expect(operatorLabel({ username: 'm.rossi', lastName: null, firstName: 'Mario' })).toBe(
      'Mario',
    );
    expect(operatorLabel({ username: 'm.rossi', lastName: '', firstName: '' })).toBe('m.rossi');
  });
});

describe('loadOperators', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
  afterEach(() => backend().verify());

  const page = (data: object[], next: string | null) => ({ data, page: { limit: 100, next } });

  it('reads the users of the group page by page, leaving out those hidden from the statistics', async () => {
    const result = loadOperators(TestBed.inject(HttpClient), GROUP);
    await settle();
    const first = backend().expectOne(
      (request) => request.url === `${API}/v1/groups/${GROUP}/users`,
    );
    expect(first.request.params.get('limit')).toBe('100');
    expect(first.request.params.get('sort')).toBe('username');
    expect(first.request.params.has('cursor')).toBe(false);
    first.flush(
      page([user('u1', { lastName: 'Rossi' }), user('u2', { hiddenInStats: true })], 'c2'),
    );
    await settle();
    const second = backend().expectOne(
      (request) => request.url === `${API}/v1/groups/${GROUP}/users`,
    );
    expect(second.request.params.get('cursor')).toBe('c2');
    second.flush(page([user('u3')], null));
    expect(await result).toEqual([
      { id: 'u1', label: 'Rossi' },
      { id: 'u3', label: 'user-u3' },
    ]);
  });

  it('keeps the users hidden from the statistics when asked to', async () => {
    const result = loadOperators(TestBed.inject(HttpClient), GROUP, true);
    await settle();
    backend()
      .expectOne((request) => request.url === `${API}/v1/groups/${GROUP}/users`)
      .flush(page([user('u1', { lastName: 'Rossi' }), user('u2', { hiddenInStats: true })], null));
    expect(await result).toEqual([
      { id: 'u1', label: 'Rossi' },
      { id: 'u2', label: 'user-u2' },
    ]);
  });

  it('stops after the most pages it reads', async () => {
    const result = loadOperators(TestBed.inject(HttpClient), GROUP);
    for (let index = 0; index < MAX_OPERATOR_PAGES; index++) {
      await settle();
      backend()
        .expectOne((request) => request.url === `${API}/v1/groups/${GROUP}/users`)
        .flush(page([user(`u${index}`)], 'more'));
    }
    expect(await result).toHaveLength(MAX_OPERATOR_PAGES);
  });
});
