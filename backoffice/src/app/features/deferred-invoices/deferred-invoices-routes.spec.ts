import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { DeferredInvoicesPage } from './deferred-invoices-page';

const GROUP = '665f1c2e9b1d4a0012ab34a2';
const PATH = 'groups/:groupId/tools/deferred-invoices';

function route(): Route {
  const find = (list: readonly Route[]): Route | undefined => {
    for (const item of list) {
      if (item.path === PATH) {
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

async function matches(permissions: string[]): Promise<boolean> {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role: 'SA', permissions });
  const found = route();
  const segments = PATH.replace(':groupId', GROUP)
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

describe('the route of the deferred invoices', () => {
  it('opens the page lazily with documents:read only', async () => {
    expect(route().title).toBe('DEFERRED_INVOICES.TITLE');
    expect(await route().loadComponent?.()).toBe(DeferredInvoicesPage);
    expect(await matches(['documents:read'])).toBe(true);
    expect(await matches(['sales:read', 'documents:write', 'sales:write'])).toBe(false);
  });
});
