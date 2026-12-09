import { TestBed } from '@angular/core/testing';
import { CanMatchFn, provideRouter, Route, UrlSegment } from '@angular/router';
import { provideApiTesting } from '../../../testing/api';
import { signIn } from '../../../testing/session';
import { routes } from '../../app.routes';
import { IntegrationOrderDetailPage } from './integration-order-detail';
import { IntegrationOrdersList } from './integration-orders-list';

const GROUP = '665f1c2e9b1d4a0012ab34a1';
const LIST = 'groups/:groupId/integration-orders';
const DETAIL = 'groups/:groupId/integration-orders/:orderId';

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

describe('integration orders routes', () => {
  it('are titled and load their pages lazily', async () => {
    expect(route(LIST).title).toBe('INTEGRATION_ORDERS.TITLE');
    expect(route(DETAIL).title).toBe('INTEGRATION_ORDERS.DETAIL.TITLE');
    expect(await route(LIST).loadComponent?.()).toBe(IntegrationOrdersList);
    expect(await route(DETAIL).loadComponent?.()).toBe(IntegrationOrderDetailPage);
  });

  it.each([LIST, DETAIL])(
    '%s needs integrationOrders:read and no feature of the group',
    async (path) => {
      const segments = ['groups', GROUP].map((p) => new UrlSegment(p, {}));
      const guards = route(path).canMatch as CanMatchFn[];
      expect(guards).toHaveLength(1);
      const run = async (permissions: string[]) => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({ providers: [...provideApiTesting(), provideRouter([])] });
        signIn({ role: 'SA', groupId: GROUP, permissions });
        return TestBed.runInInjectionContext(() => guards[0](route(path), segments, {} as never));
      };
      expect(await run(['integrationOrders:read'])).toBe(true);
      expect(await run(['profile:read'])).not.toBe(true);
    },
  );
});
