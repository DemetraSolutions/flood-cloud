import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { I18nService } from '../../../core/i18n/i18n.service';
import { ReferenceStore } from '../../../core/reference/reference-store';
import { StatsFilters } from '../stats-filters';
import { CompareFilters } from './compare-filters';
import { CompareSide } from './compare-side';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const P1 = '665f1c2e9b1d4a0012ab3421';
const P2 = '665f1c2e9b1d4a0012ab3422';
const BASE = `/groups/${GROUP}/stats/compare`;

@Component({
  imports: [CompareSide],
  providers: [StatsFilters, CompareFilters],
  template:
    '<fc-stats-compare-side side="a" [operators]="[]" operatorsState="ready" (retry)="retried = retried + 1" />',
})
class Host {
  readonly filters = inject(CompareFilters);
  retried = 0;
}

async function render(
  url = BASE,
  places: () => Promise<unknown> = async () => LIST,
  pending = false,
) {
  TestBed.configureTestingModule({
    providers: [
      { provide: ReferenceStore, useValue: { page: vi.fn(places) } },
      provideRouter([{ path: 'groups/:groupId/stats/compare', component: Host }]),
    ],
  });
  vi.spyOn(TestBed.inject(I18nService), 't').mockImplementation((key) => key);
  const harness = await RouterTestingHarness.create();
  const host = await harness.navigateByUrl(url, Host);
  if (pending) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  } else {
    await harness.fixture.whenStable();
  }
  harness.fixture.detectChanges();
  const root = harness.fixture.nativeElement as HTMLElement;
  return {
    harness,
    host,
    root,
    query: () => TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams,
  };
}

const LIST = {
  data: [
    { id: P1, name: 'Bar Roma' },
    { id: P2, name: 'Bar Milano' },
  ],
  page: { limit: 100, next: null },
};

describe('CompareSide', () => {
  it('lists the stores, and chooses and releases them in the URL', async () => {
    const { harness, root, query } = await render(`${BASE}?aPlaces=${P1}`);
    const boxes = () => root.querySelectorAll<HTMLInputElement>('.places-panel input');
    expect([...boxes()].map((box) => box.checked)).toEqual([true, false]);
    boxes()[1]!.click();
    await harness.fixture.whenStable();
    expect(query()['aPlaces']).toBe(`${P1},${P2}`);
    boxes()[0]!.click();
    await harness.fixture.whenStable();
    expect(query()['aPlaces']).toBe(P2);
  });

  it('says it is reading the stores while they arrive', async () => {
    const { harness, root } = await render(BASE, () => new Promise(() => undefined), true);
    const side = harness.fixture.debugElement.query(
      (node) => node.name === 'fc-stats-compare-side',
    );
    expect(side.componentInstance.placeItems()).toEqual([]);
    expect(root.querySelector('.places-panel [role=status]')!.textContent).toContain(
      'COMMON.LOADING',
    );
    expect(root.querySelectorAll('.places-panel input')).toHaveLength(0);
  });

  it('says when the stores cannot be read, and reads them again', async () => {
    let fail = true;
    const { harness, root } = await render(BASE, async () => {
      if (fail) {
        throw new Error('down');
      }
      return LIST;
    });
    expect(root.querySelector('.places-panel [role=alert]')!.textContent).toContain(
      'STATS.FILTER.PLACES_ERROR',
    );
    fail = false;
    root.querySelector<HTMLElement>('.places-panel button')!.click();
    await harness.fixture.whenStable();
    harness.fixture.detectChanges();
    expect(root.querySelectorAll('.places-panel input')).toHaveLength(2);
  });

  it('passes on the request to read the operators again', async () => {
    const { harness, host, root } = await render();
    const side = harness.fixture.debugElement.query(
      (node) => node.name === 'fc-stats-compare-side',
    );
    side.componentInstance.retry.emit();
    expect(host.retried).toBe(1);
    expect(root.querySelector('fc-stats-operator-filter')).not.toBeNull();
  });
});
