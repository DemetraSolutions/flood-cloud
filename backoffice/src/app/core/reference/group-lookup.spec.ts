import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting } from '../../../testing/api';
import { groupLookup } from './group-lookup';
import { ReferenceStore } from './reference-store';

const G1 = '665f1c2e9b1d4a0012ab34a1';
const G2 = '665f1c2e9b1d4a0012ab34a2';
const urlOf = (groupId: string) => `${API}/v1/groups/${groupId}/lookup/currencies`;

/** Lets the resources start their reads and take the answers in. */
async function settle(): Promise<void> {
  TestBed.tick();
  await TestBed.inject(ApplicationRef).whenStable();
}

const currencies = (groupId: () => string | null | undefined) =>
  TestBed.runInInjectionContext(() => groupLookup<{ code: string }>('currencies', groupId));

describe('groupLookup', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideApiTesting() }));
  afterEach(() => backend().verify());

  it('reads nothing while there is no group, then the list of the group', async () => {
    const groupId = signal<string | null | undefined>(null);
    const list = currencies(groupId);
    await settle();
    expect(list.hasValue()).toBe(false);
    groupId.set(undefined);
    await settle();
    expect(list.hasValue()).toBe(false);

    groupId.set(G1);
    TestBed.tick();
    backend()
      .expectOne(urlOf(G1))
      .flush({ data: [{ code: 'USD' }] }, { headers: { ETag: 'W/"1"' } });
    await settle();
    expect(list.value()).toEqual({ data: [{ code: 'USD' }] });
  });

  it('shares one read of a group between the pages, and reads again after an invalidation', async () => {
    const first = currencies(() => G1);
    TestBed.tick();
    backend()
      .expectOne(urlOf(G1))
      .flush({ data: [{ code: 'USD' }] }, { headers: { ETag: 'W/"1"' } });
    await settle();
    expect(first.value()?.data).toEqual([{ code: 'USD' }]);

    const second = currencies(() => G1);
    await settle();
    expect(second.value()?.data).toEqual([{ code: 'USD' }]);

    TestBed.inject(ReferenceStore).invalidate(G1, 'currencies');
    const third = currencies(() => G1);
    TestBed.tick();
    const request = backend().expectOne(urlOf(G1));
    expect(request.request.headers.get('If-None-Match')).toBe('W/"1"');
    request.flush({ data: [{ code: 'CHF' }] }, { headers: { ETag: 'W/"2"' } });
    await settle();
    expect(third.value()?.data).toEqual([{ code: 'CHF' }]);
  });

  it('reads the list of another group when the group changes', async () => {
    const groupId = signal(G1);
    const list = currencies(groupId);
    TestBed.tick();
    backend()
      .expectOne(urlOf(G1))
      .flush({ data: [{ code: 'USD' }] });
    await settle();
    groupId.set(G2);
    TestBed.tick();
    backend().expectOne(urlOf(G2)).flush({ data: [] });
    await settle();
    expect(list.value()?.data).toEqual([]);
  });

  it('is in error, without a value, when the read is refused', async () => {
    const list = currencies(() => G1);
    TestBed.tick();
    backend()
      .expectOne(urlOf(G1))
      .flush(errorBody('FORBIDDEN'), { status: 403, statusText: 'Forbidden' });
    await settle();
    expect(list.hasValue()).toBe(false);
    expect(list.error()).toBeDefined();
  });
});
