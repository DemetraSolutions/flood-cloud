import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, CanActivateFn, CanMatchFn, convertToParamMap, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { MovementDetailPage } from './movement-detail';
import { MovementNew } from './movement-new';
import { MovementsList } from './movements-list';
import { warehouseRoutes } from './warehouse-routes';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

const segments = (...parts: string[]) => parts.map((part) => new UrlSegment(part, {}));
const byPath = (path: string): Route => warehouseRoutes.find((route) => route.path === path)!;

async function allowed(route: Route, permissions: string[], enabled: boolean): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', groupId: GROUP, permissions, groupFeatures: fakeFeatureFlags(false, { warehouse: enabled }) });
  const guards = route.canMatch as CanMatchFn[];
  for (const guard of guards) {
    const result = await TestBed.runInInjectionContext(() => guard(route, segments('groups', GROUP, 'warehouse', 'movements'), {} as never));
    if (result !== true) {
      return false;
    }
  }
  return true;
}

describe('warehouse routes', () => {
  const LIST = 'groups/:groupId/warehouse/movements';
  const NEW = 'groups/:groupId/warehouse/movements/new';
  const DETAIL = 'groups/:groupId/warehouse/movements/:movementId';

  it('declares the three pages and the way back from the new one, all before the detail', () => {
    expect(warehouseRoutes.slice(0, 4).map((route) => route.path)).toEqual([LIST, NEW, NEW, DETAIL]);
  });

  it('has a title for each page', () => {
    expect(byPath(LIST).title).toBe('WAREHOUSE.MOVEMENTS.TITLE');
    expect(byPath(NEW).title).toBe('WAREHOUSE.NEW.PAGE_TITLE');
    expect(byPath(DETAIL).title).toBe('WAREHOUSE.DETAIL.PAGE_TITLE');
  });

  it.each([LIST, DETAIL])('opens %s to who reads the warehouse of a group that has it', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:read'], true)).toBe(true);
  });

  it.each([LIST, NEW, DETAIL])('closes %s without warehouse:read', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:write'], true)).toBe(false);
  });

  it.each([LIST, NEW, DETAIL])('closes %s when the group has not the warehouse', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:read', 'warehouse:write'], false)).toBe(false);
  });

  it('opens the new movement only with warehouse:write too', async () => {
    expect(await allowed(byPath(NEW), ['warehouse:read'], true)).toBe(false);
    expect(await allowed(byPath(NEW), ['warehouse:read', 'warehouse:write'], true)).toBe(true);
  });

  it('sends who reads but cannot write from the new movement back to the list', async () => {
    const redirect = warehouseRoutes.filter((route) => route.path === NEW)[1];
    expect(await allowed(redirect, ['warehouse:read'], true)).toBe(true);
    expect(await allowed(redirect, ['warehouse:write'], true)).toBe(false);
    expect(await allowed(redirect, ['warehouse:read'], false)).toBe(false);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const route = { paramMap: convertToParamMap({ groupId: GROUP }) } as ActivatedRouteSnapshot;
    const to = TestBed.runInInjectionContext(() => (redirect.canActivate![0] as CanActivateFn)(route, {} as never)) as UrlTree;
    expect(TestBed.inject(Router).serializeUrl(to)).toBe(`/groups/${GROUP}/warehouse/movements`);
    const blank = TestBed.runInInjectionContext(() => (redirect.canActivate![0] as CanActivateFn)({ paramMap: convertToParamMap({}) } as ActivatedRouteSnapshot, {} as never));
    expect(blank).toBeInstanceOf(UrlTree);
    expect(await (redirect.loadComponent as () => Promise<unknown>)()).toBe(MovementsList);
  });

  it('includes the four reports of the lots and serial numbers', () => {
    const paths = warehouseRoutes.map((route) => route.path);
    for (const report of ['lots-stock', 'lots-expiring', 'serials', 'traceability']) {
      expect(paths).toContain(`groups/:groupId/warehouse/${report}`);
    }
  });

  it('asks the new movement page before leaving it', () => {
    expect(byPath(NEW).canDeactivate).toHaveLength(1);
  });

  it('loads the component of each page', async () => {
    const load = async (path: string) => (await (byPath(path).loadComponent as () => Promise<unknown>)()) as unknown;
    expect(await load(LIST)).toBe(MovementsList);
    expect(await load(NEW)).toBe(MovementNew);
    expect(await load(DETAIL)).toBe(MovementDetailPage);
  });
});
