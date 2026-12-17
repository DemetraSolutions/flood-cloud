import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { LotReportPage } from './lot-report-page';
import { lotReportRoutes } from './lot-reports-routes';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PATHS = ['lots-stock', 'lots-expiring', 'serials', 'traceability'];
const full = (segment: string) => `groups/:groupId/warehouse/${segment}`;
const byPath = (segment: string): Route => lotReportRoutes.find((route) => route.path === full(segment))!;

async function allowed(route: Route, permissions: string[], features: { warehouse?: boolean; stockTracking?: boolean }): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', groupId: GROUP, permissions, groupFeatures: fakeFeatureFlags(false, features) });
  for (const guard of route.canMatch as CanMatchFn[]) {
    const result = await TestBed.runInInjectionContext(() => guard(route, [new UrlSegment('groups', {})], {} as never));
    if (result !== true) {
      return false;
    }
  }
  return true;
}

describe('lot report routes', () => {
  it('declares the four reports', () => {
    expect(lotReportRoutes.map((route) => route.path)).toEqual(PATHS.map(full));
  });

  it.each(PATHS)('tells %s which report it is, and titles it', (segment) => {
    expect(byPath(segment).data).toEqual({ report: segment });
    expect(byPath(segment).title).toMatch(/^WAREHOUSE\.LOTS\.REPORT\.[A-Z_]+\.PAGE_TITLE$/);
  });

  it.each(PATHS)('opens %s to who reads the warehouse of a group that tracks the stock', async (segment) => {
    expect(await allowed(byPath(segment), ['warehouse:read'], { warehouse: true, stockTracking: true })).toBe(true);
  });

  it.each(PATHS)('closes %s without warehouse:read', async (segment) => {
    expect(await allowed(byPath(segment), ['warehouse:write'], { warehouse: true, stockTracking: true })).toBe(false);
  });

  it.each(PATHS)('closes %s when the group does not track the stock', async (segment) => {
    expect(await allowed(byPath(segment), ['warehouse:read'], { warehouse: true, stockTracking: false })).toBe(false);
  });

  it('loads one component for all of them', async () => {
    for (const route of lotReportRoutes) {
      expect(await (route.loadComponent as () => Promise<unknown>)()).toBe(LotReportPage);
    }
  });
});
