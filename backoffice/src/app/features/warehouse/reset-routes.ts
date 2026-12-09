import { Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';

/**
 * The tool that resets a storage of the warehouse (`doc/Tasks.md` step MG9b): only for who holds `warehouse:reset` (and can
 * read the warehouse, for the history), in a group with the `warehouse` feature on.
 */
export const resetRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/tools/reset',
    canMatch: [permission('warehouse:reset'), permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.RESET.PAGE_TITLE',
    loadComponent: () => import('./reset-page').then((m) => m.ResetPage),
  },
];
