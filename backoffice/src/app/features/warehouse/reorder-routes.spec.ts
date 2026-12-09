import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { ReorderPage } from './reorder-page';
import { reorderRoutes } from './reorder-routes';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PATH = 'groups/:groupId/warehouse/reorder';
const route = reorderRoutes[0];

async function allowed(route: Route, permissions: string[], enabled: boolean): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', groupId: GROUP, permissions, groupFeatures: fakeFeatureFlags(false, { warehouse: enabled }) });
  for (const guard of route.canMatch as CanMatchFn[]) {
    const result = await TestBed.runInInjectionContext(() => guard(route, [new UrlSegment('groups', {})], {} as never));
    if (result !== true) {
      return false;
    }
  }
  return true;
}

describe('reorder routes', () => {
  it('declares the page with a title', () => {
    expect(reorderRoutes.map((r) => r.path)).toEqual([PATH]);
    expect(route.title).toBe('WAREHOUSE.REORDER.PAGE_TITLE');
  });

  it('opens to who reads the warehouse of a group that has it', async () => {
    expect(await allowed(route, ['warehouse:read'], true)).toBe(true);
  });

  it('closes without warehouse:read, and when the group has not the warehouse', async () => {
    expect(await allowed(route, ['documents:write'], true)).toBe(false);
    expect(await allowed(route, ['warehouse:read'], false)).toBe(false);
  });

  it('loads the page lazily', async () => {
    expect(await (route.loadComponent as () => Promise<unknown>)()).toBe(ReorderPage);
  });
});
