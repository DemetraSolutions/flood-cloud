import { Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';

/**
 * The reorder proposals of the warehouse (`doc/Tasks.md` step MG9b). The page needs `warehouse:read` and the `warehouse`
 * feature of the group; making a supplier order from it needs `documents:write` too, which the page checks itself.
 */
export const reorderRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/reorder',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.REORDER.PAGE_TITLE',
    loadComponent: () => import('./reorder-page').then((m) => m.ReorderPage),
  },
];
