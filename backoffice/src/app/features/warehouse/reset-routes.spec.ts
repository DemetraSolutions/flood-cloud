import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { ResetPage } from './reset-page';
import { resetRoutes } from './reset-routes';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const route = resetRoutes[0];

async function allowed(permissions: string[], enabled: boolean): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', groupId: GROUP, permissions, groupFeatures: fakeFeatureFlags(false, { warehouse: enabled }) });
  const segments = ['groups', GROUP, 'warehouse', 'tools', 'reset'].map((part) => new UrlSegment(part, {}));
  for (const guard of route.canMatch as CanMatchFn[]) {
    if ((await TestBed.runInInjectionContext(() => guard(route, segments, {} as never))) !== true) {
      return false;
    }
  }
  return true;
}

describe('reset routes', () => {
  it('declares the page with its title', () => {
    expect(resetRoutes.map((r) => r.path)).toEqual(['groups/:groupId/warehouse/tools/reset']);
    expect(route.title).toBe('WAREHOUSE.RESET.PAGE_TITLE');
  });

  it('needs the permission to reset, the one to read and the feature', async () => {
    expect(await allowed(['warehouse:reset', 'warehouse:read'], true)).toBe(true);
    expect(await allowed(['warehouse:read'], true)).toBe(false);
    expect(await allowed(['warehouse:reset'], true)).toBe(false);
    expect(await allowed(['warehouse:reset', 'warehouse:read'], false)).toBe(false);
  });

  it('loads the page lazily', async () => {
    expect(await (route.loadComponent as () => Promise<unknown>)()).toBe(ResetPage);
  });
});
