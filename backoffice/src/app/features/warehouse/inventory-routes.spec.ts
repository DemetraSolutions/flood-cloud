import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { InventoryCount } from './inventory-count';
import { InventoryList } from './inventory-list';
import { InventoryNew } from './inventory-new';
import { inventoryRoutes } from './inventory-routes';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const LIST = 'groups/:groupId/warehouse/inventories';
const NEW = 'groups/:groupId/warehouse/inventories/new';
const DETAIL = 'groups/:groupId/warehouse/inventories/:inventoryId';

const byPath = (path: string): Route => inventoryRoutes.find((route) => route.path === path)!;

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

describe('inventory routes', () => {
  it('declares the list, the opening before the count, with a title each', () => {
    expect(inventoryRoutes.map((route) => route.path)).toEqual([LIST, NEW, DETAIL]);
    expect(inventoryRoutes.map((route) => route.title)).toEqual(['WAREHOUSE.INVENTORY.TITLE', 'WAREHOUSE.INVENTORY.NEW.PAGE_TITLE', 'WAREHOUSE.INVENTORY.PAGE_TITLE']);
  });

  it.each([LIST, DETAIL])('opens %s to who reads the warehouse of a group that has it', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:read'], true)).toBe(true);
  });

  it.each([LIST, NEW, DETAIL])('closes %s without warehouse:read, and when the group has not the warehouse', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:write'], true)).toBe(false);
    expect(await allowed(byPath(path), ['warehouse:read', 'warehouse:write'], false)).toBe(false);
  });

  it('opens a session only with warehouse:write too, and asks before leaving the form', async () => {
    expect(await allowed(byPath(NEW), ['warehouse:read'], true)).toBe(false);
    expect(await allowed(byPath(NEW), ['warehouse:read', 'warehouse:write'], true)).toBe(true);
    expect(byPath(NEW).canDeactivate).toEqual([confirmLeaveGuard]);
  });

  it('loads the pages lazily', async () => {
    expect(await (byPath(LIST).loadComponent as () => Promise<unknown>)()).toBe(InventoryList);
    expect(await (byPath(NEW).loadComponent as () => Promise<unknown>)()).toBe(InventoryNew);
    expect(await (byPath(DETAIL).loadComponent as () => Promise<unknown>)()).toBe(InventoryCount);
  });
});
