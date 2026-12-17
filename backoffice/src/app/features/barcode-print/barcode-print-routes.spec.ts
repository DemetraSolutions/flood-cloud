import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { GroupFeatures } from '../../core/groups/group-features';
import { routes } from '../../app.routes';
import { BarcodePrint } from './barcode-print';

const GROUP = '665f1c2e9b1d4a0012ab34a1';

const PRODUCT_CODE = 'groups/:groupId/print/product-code';
const PRODUCT_LABEL = 'groups/:groupId/print/product-label/:productId';
const LOT_CODE = 'groups/:groupId/print/lot-code/:productId/:lotId';
const LOT_GS1 = 'groups/:groupId/print/lot-gs1/:productId/:lotId';
const USER_CODE = 'groups/:groupId/print/user-code/:userId';
const PLATFORM_USER_CODE = 'platform/print/user-code/:userId';

function route(path: string): Route {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === path) {
        return item;
      }
      const found = find(item.children ?? []);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  };
  return find(routes) as Route;
}

async function matches(
  path: string,
  role: 'SA' | 'PSA',
  permissions: string[],
  stockTracking = true,
): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      ...provideApiTesting(),
      provideRouter([]),
      { provide: GroupFeatures, useValue: { isEnabledFor: async () => stockTracking } },
    ],
  });
  signIn({ role, groupId: role === 'SA' ? GROUP : null, permissions });
  const found = route(path);
  const segments = path
    .replace(':groupId', GROUP)
    .split('/')
    .map((part) => new UrlSegment(part, {}));
  for (const guard of found.canMatch as CanMatchFn[]) {
    const result = await TestBed.runInInjectionContext(() => guard(found, segments, {} as never));
    if (result instanceof UrlTree || result !== true) {
      return false;
    }
  }
  return true;
}

describe('barcode print routes', () => {
  it.each([
    [PRODUCT_CODE, 'BARCODE_PRINT.TITLE.PRODUCT_CODE', 'product-code'],
    [PRODUCT_LABEL, 'BARCODE_PRINT.TITLE.PRODUCT_LABEL', 'product-label'],
    [LOT_CODE, 'BARCODE_PRINT.TITLE.LOT_CODE', 'lot-code'],
    [LOT_GS1, 'BARCODE_PRINT.TITLE.LOT_GS1', 'lot-gs1'],
    [USER_CODE, 'BARCODE_PRINT.TITLE.USER_CODE', 'user-code'],
    [PLATFORM_USER_CODE, 'BARCODE_PRINT.TITLE.USER_CODE', 'user-code'],
  ])('%s is titled, carries its kind and loads the page lazily', async (path, title, kind) => {
    expect(route(path).title).toBe(title);
    expect(route(path).data).toEqual({ kind });
    expect(await route(path).loadComponent?.()).toBe(BarcodePrint);
  });

  it.each([PRODUCT_CODE, PRODUCT_LABEL, LOT_CODE, LOT_GS1])('%s needs products:read, not users:read', async (path) => {
    expect(await matches(path, 'SA', ['products:read'])).toBe(true);
    expect(await matches(path, 'SA', ['users:read', 'products:update'])).toBe(false);
  });

  it.each([LOT_CODE, LOT_GS1])('%s needs the stockTracking feature of the group', async (path) => {
    expect(await matches(path, 'SA', ['products:read'], false)).toBe(false);
  });

  it('prints the code of a user with users:read, not with products:read', async () => {
    expect(await matches(USER_CODE, 'SA', ['users:read'])).toBe(true);
    expect(await matches(USER_CODE, 'SA', ['products:read'])).toBe(false);
  });

  it('prints the code of a platform user only for the PSA with users:read', async () => {
    expect(await matches(PLATFORM_USER_CODE, 'PSA', ['users:read'])).toBe(true);
    expect(await matches(PLATFORM_USER_CODE, 'PSA', ['products:read'])).toBe(false);
    expect(await matches(PLATFORM_USER_CODE, 'SA', ['users:read'])).toBe(false);
  });
});
