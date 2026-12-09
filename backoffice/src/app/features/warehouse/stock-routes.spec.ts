import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { fakeFeatureFlags } from '../../../testing/groups';
import { signIn } from '../../../testing/session';
import { MovementsPrint } from './movements-print';
import { StockAtDatePage } from './stock-at-date-page';
import { StockPage } from './stock-page';
import { stockRoutes } from './stock-routes';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const STOCK = 'groups/:groupId/warehouse/stock';
const AT_DATE = 'groups/:groupId/warehouse/stock-at-date';
const PRINT = 'groups/:groupId/warehouse/movements-print';

const byPath = (path: string): Route => stockRoutes.find((route) => route.path === path)!;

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

describe('stock routes', () => {
  it('declares the three reports', () => {
    expect(stockRoutes.map((route) => route.path)).toEqual([STOCK, AT_DATE, PRINT]);
  });

  it('has a title for each page', () => {
    expect(byPath(STOCK).title).toBe('WAREHOUSE.STOCK.PAGE_TITLE');
    expect(byPath(AT_DATE).title).toBe('WAREHOUSE.AT_DATE.PAGE_TITLE');
    expect(byPath(PRINT).title).toBe('WAREHOUSE.PRINT.PAGE_TITLE');
  });

  it.each([STOCK, AT_DATE, PRINT])('opens %s to who reads the warehouse of a group that has it', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:read'], true)).toBe(true);
  });

  it.each([STOCK, AT_DATE, PRINT])('closes %s without warehouse:read', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:write'], true)).toBe(false);
  });

  it.each([STOCK, AT_DATE, PRINT])('closes %s when the group has not the warehouse', async (path) => {
    expect(await allowed(byPath(path), ['warehouse:read'], false)).toBe(false);
  });

  it('loads each page lazily', async () => {
    const load = async (path: string) => (await (byPath(path).loadComponent as () => Promise<unknown>)()) as unknown;
    expect(await load(STOCK)).toBe(StockPage);
    expect(await load(AT_DATE)).toBe(StockAtDatePage);
    expect(await load(PRINT)).toBe(MovementsPrint);
  });
});
