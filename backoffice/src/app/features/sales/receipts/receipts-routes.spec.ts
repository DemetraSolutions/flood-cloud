import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../../testing/api';
import { signIn } from '../../../../testing/session';
import { routes } from '../../../app.routes';
import { ReceiptsList } from './receipts-list';
import { RECEIPT_KINDS } from './receipts-query';

const GROUP = '665f1c2e9b1d4a0012ab34a2';

function route(path: string): Route | undefined {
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
  return find(routes);
}

async function matches(path: string, permissions: string[]): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', permissions });
  const found = route(path) as Route;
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

describe('the routes of the receipts and the charges', () => {
  it.each(Object.entries(RECEIPT_KINDS))('reads %s with sales:read, lazily, with the kind as route data', async (kind, rules) => {
    const path = `groups/:groupId/documents/${rules.slug}`;
    expect(route(path)?.data).toEqual({ kind });
    expect(route(path)?.title).toBe(rules.titleKey);
    expect(await route(path)?.loadComponent?.()).toBe(ReceiptsList);
    expect(await matches(path, ['sales:read'])).toBe(true);
    expect(await matches(path, ['documents:read', 'documents:write'])).toBe(false);
  });
});
