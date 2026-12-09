import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { GroupFeatures } from '../../core/groups/group-features';
import { RoomsLogList } from './rooms-log-list';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const LIST = 'groups/:groupId/rooms-log';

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

describe('rooms log route', () => {
  it('is titled and loads its page lazily', async () => {
    expect(route(LIST).title).toBe('ROOMS_LOG.TITLE');
    expect(await route(LIST).loadComponent?.()).toBe(RoomsLogList);
  });

  it('needs roomsLog:read and the rooms feature', async () => {
    const segments = ['groups', GROUP].map((p) => new UrlSegment(p, {}));
    const guards = route(LIST).canMatch as CanMatchFn[];
    expect(guards).toHaveLength(2);
    const run = async (permissions: string[], rooms: boolean) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          ...provideApiTesting(),
          provideRouter([]),
          { provide: GroupFeatures, useValue: { isEnabledFor: async () => rooms } },
        ],
      });
      signIn({ role: 'SA', groupId: GROUP, permissions });
      const results = await Promise.all(
        guards.map((guard) =>
          TestBed.runInInjectionContext(() => guard(route(LIST), segments, {} as never)),
        ),
      );
      return results.map((result) => result === true);
    };
    expect(await run(['roomsLog:read'], true)).toEqual([true, true]);
    expect((await run(['tableStates:read'], true))[0]).toBe(false);
    expect(await run(['roomsLog:read'], false)).toEqual([true, false]);
    expect(TestBed.inject(Router).createUrlTree(['/feature-disabled'])).toBeInstanceOf(UrlTree);
  });
});
