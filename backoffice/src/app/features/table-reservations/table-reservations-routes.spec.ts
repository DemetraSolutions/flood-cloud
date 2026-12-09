import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { GroupFeatures } from '../../core/groups/group-features';
import { TableReservationDetailPage } from './table-reservation-detail';
import { TableReservationsList } from './table-reservations-list';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const LIST = 'groups/:groupId/table-reservations';
const DETAIL = 'groups/:groupId/table-reservations/:reservationId';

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

describe('table reservations routes', () => {
  it('are titled and load their pages lazily', async () => {
    expect(route(LIST).title).toBe('TABLE_RESERVATIONS.TITLE');
    expect(route(DETAIL).title).toBe('TABLE_RESERVATIONS.DETAIL.TITLE');
    expect(await route(LIST).loadComponent?.()).toBe(TableReservationsList);
    expect(await route(DETAIL).loadComponent?.()).toBe(TableReservationDetailPage);
  });

  it.each([LIST, DETAIL])('%s needs tableReservations:read and the rooms feature', async (path) => {
    const segments = ['groups', GROUP].map((p) => new UrlSegment(p, {}));
    const guards = route(path).canMatch as CanMatchFn[];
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
          TestBed.runInInjectionContext(() => guard(route(path), segments, {} as never)),
        ),
      );
      return results.map((result) => result === true);
    };
    expect(await run(['tableReservations:read'], true)).toEqual([true, true]);
    expect((await run(['tableStates:read'], true))[0]).toBe(false);
    const off = await run(['tableReservations:read'], false);
    expect(off).toEqual([true, false]);
    expect(TestBed.inject(Router).createUrlTree(['/feature-disabled'])).toBeInstanceOf(UrlTree);
  });
});
