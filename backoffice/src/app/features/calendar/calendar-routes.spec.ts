import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, Router, UrlSegment, UrlTree } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { GroupFeatures } from '../../core/groups/group-features';
import { CalendarPage } from './calendar-page';
import { CalendarPrint } from './calendar-print';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const PAGE = 'groups/:groupId/calendar';
const PRINT = 'groups/:groupId/calendar/print/:eventId';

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

describe('calendar routes', () => {
  it('are titled and load their pages lazily', async () => {
    expect(route(PAGE).title).toBe('CALENDAR.TITLE');
    expect(route(PRINT).title).toBe('CALENDAR.PRINT.TITLE');
    expect(await route(PAGE).loadComponent?.()).toBe(CalendarPage);
    expect(await route(PRINT).loadComponent?.()).toBe(CalendarPrint);
  });

  it.each([PAGE, PRINT])('%s needs calendar:read and the appointments feature', async (path) => {
    const segments = ['groups', GROUP].map((p) => new UrlSegment(p, {}));
    const guards = route(path).canMatch as CanMatchFn[];
    expect(guards).toHaveLength(2);
    const asked: string[] = [];
    const run = async (permissions: string[], appointments: boolean) => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          ...provideApiTesting(),
          provideRouter([]),
          {
            provide: GroupFeatures,
            useValue: {
              isEnabledFor: async (_group: string, feature: string) => {
                asked.push(feature);
                return appointments;
              },
            },
          },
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
    expect(await run(['calendar:read'], true)).toEqual([true, true]);
    expect((await run(['calendar:write'], true))[0]).toBe(false);
    const off = await run(['calendar:read'], false);
    expect(off).toEqual([true, false]);
    expect(new Set(asked)).toEqual(new Set(['appointments']));
    expect(TestBed.inject(Router).createUrlTree(['/feature-disabled'])).toBeInstanceOf(UrlTree);
  });
});
