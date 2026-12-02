import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouterOutlet } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  API,
  backend,
  failRequest,
  provideApiTesting,
  settle as tick,
} from '../../../../testing/api';
import { StatsFilters } from '../stats-filters';
import { StatsCatalog } from './stats-catalog';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

@Component({ template: '' })
class Leaf {}

@Component({
  imports: [RouterOutlet],
  providers: [StatsFilters, StatsCatalog],
  template: '<router-outlet />',
})
class Host {
  readonly catalog = inject(StatsCatalog);
}

async function open() {
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([
        {
          path: 'groups/:groupId/stats',
          component: Host,
          children: [{ path: '', component: Leaf }],
        },
      ]),
    ],
  });
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(`/groups/${GROUP}/stats`, Host);
  const settle = async () => {
    TestBed.tick();
    await tick();
    TestBed.tick();
  };
  await settle();
  return { catalog: host.catalog, settle };
}

const NODE = {
  id: 'c1',
  name: 'Bibite',
  parentId: null,
  position: null,
  enabled: true,
  children: [],
};

describe('StatsCatalog', () => {
  afterEach(() => {
    backend().verify();
  });

  it('reads the tree of the categories and the settings of the group', async () => {
    const { catalog, settle } = await open();
    expect(catalog.nodes()).toBeNull();
    expect(catalog.loading()).toBe(true);
    expect(catalog.compress()).toBe(false);
    backend()
      .expectOne(`${API}/v1/groups/${GROUP}/product-categories/tree`)
      .flush({ data: [NODE] });
    backend()
      .expectOne(`${API}/v1/groups/${GROUP}`)
      .flush({ data: { statsSettings: { compressProductsCategories: true } } });
    await settle();
    expect(catalog.nodes()).toEqual([NODE]);
    expect(catalog.loading()).toBe(false);
    expect(catalog.compress()).toBe(true);
  });

  it('has no tree and keeps the categories open when the user cannot read them', async () => {
    const { catalog, settle } = await open();
    failRequest(backend(), `/v1/groups/${GROUP}/product-categories/tree`, 'FORBIDDEN');
    failRequest(backend(), `/v1/groups/${GROUP}`, 'FORBIDDEN');
    await settle();
    expect(catalog.nodes()).toBeNull();
    expect(catalog.loading()).toBe(false);
    expect(catalog.compress()).toBe(false);
  });
});
