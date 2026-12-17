import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { API, backend, errorBody, provideApiTesting, settle } from '../../../testing/api';
import { trackedProductsRead, TrackingTarget } from './line-stock.read';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const product = (id: string) => `${API}/v1/groups/${GROUP}/products/${id}`;

@Component({ selector: 'fc-read-host', template: '' })
class Host {
  readonly target = signal<TrackingTarget | undefined>(undefined);
  readonly read = trackedProductsRead(() => this.target());
}

function start() {
  TestBed.configureTestingModule({ providers: provideApiTesting() });
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  return fixture.componentInstance;
}

describe('trackedProductsRead', () => {
  afterEach(() => backend().verify());

  it('reads nothing without a target, and each product once', async () => {
    const host = start();
    await settle();
    expect(host.read.hasValue()).toBe(false);
    host.target.set({ groupId: GROUP, ids: 'p1,p2' });
    TestBed.tick();
    await settle();
    backend().expectOne(product('p1')).flush({ data: { tracking: 'lot' } });
    backend().expectOne(product('p2')).flush({ data: { tracking: 'none' } });
    await settle();
    backend().expectOne(`${product('p1')}/lots`).flush({ data: [{ id: 'l1', code: 'A', expiry: null }] });
    await settle();
    expect([...host.read.value()!.keys()]).toEqual(['p1', 'p2']);
    // A second read of p1 and a new product: only the new one is asked.
    host.target.set({ groupId: GROUP, ids: 'p1,p3' });
    TestBed.tick();
    await settle();
    backend().expectOne(product('p3')).flush({ data: {} });
    await settle();
    expect(host.read.value()!.get('p3')).toEqual({ tracking: 'none', lots: [] });
    expect(host.read.value()!.get('p1')?.lots).toHaveLength(1);
  });

  it('fails when a product cannot be read, and asks again for it next time', async () => {
    const host = start();
    host.target.set({ groupId: GROUP, ids: 'p1' });
    TestBed.tick();
    await settle();
    backend().expectOne(product('p1')).flush(errorBody('INTERNAL', undefined), { status: 500, statusText: 'x' });
    await settle();
    expect(host.read.error()).toBeDefined();
    host.target.set({ groupId: GROUP, ids: 'p1,p2' });
    TestBed.tick();
    await settle();
    backend().expectOne(product('p1')).flush({ data: { tracking: 'none' } });
    backend().expectOne(product('p2')).flush({ data: { tracking: 'none' } });
    await settle();
    expect(host.read.hasValue()).toBe(true);
  });
});
