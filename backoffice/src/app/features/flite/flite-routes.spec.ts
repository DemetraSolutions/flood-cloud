import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';
import { FliteForm } from './flite-form';
import { FliteList } from './flite-list';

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

function matches(path: string, role: 'PSA' | 'D' | 'SA', permissions: string[]): boolean {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
  signIn({ role, permissions });
  const found = route(path);
  return (found.canMatch as CanMatchFn[]).every(
    (guard) => TestBed.runInInjectionContext(() => guard(found, [], {} as never)) === true,
  );
}

describe('fLite routes', () => {
  it.each([
    ['flite', 'FLITE.TITLE', FliteList],
    ['flite/new', 'FLITE.FORM.NEW_TITLE', FliteForm],
    ['flite/:accountId', 'FLITE.FORM.EDIT_TITLE', FliteForm],
  ])('%s is titled and lazy', async (path, title, component) => {
    const found = route(path);
    expect(found.title).toBe(title);
    expect(await found.loadComponent?.()).toBe(component);
  });

  it('asks before leaving the forms with unsaved changes, and not the list', () => {
    expect(route('flite/new').canDeactivate).toEqual([confirmLeaveGuard]);
    expect(route('flite/:accountId').canDeactivate).toEqual([confirmLeaveGuard]);
    expect(route('flite').canDeactivate).toBeUndefined();
  });

  it.each(['flite', 'flite/:accountId'])('%s is for PSA and dealers that read the accounts', (path) => {
    expect(matches(path, 'PSA', ['flite:read'])).toBe(true);
    expect(matches(path, 'D', ['flite:read'])).toBe(true);
    expect(matches(path, 'PSA', ['dealers:read'])).toBe(false);
    expect(matches(path, 'SA', ['flite:read'])).toBe(false);
  });

  it('opens the creation only with the permission to write', () => {
    expect(matches('flite/new', 'PSA', ['flite:read', 'flite:write'])).toBe(true);
    expect(matches('flite/new', 'D', ['flite:read', 'flite:write'])).toBe(true);
    expect(matches('flite/new', 'D', ['flite:read'])).toBe(false);
    expect(matches('flite/new', 'SA', ['flite:read', 'flite:write'])).toBe(false);
  });
});
