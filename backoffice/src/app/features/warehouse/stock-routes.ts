import { Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';

/**
 * The reports of the warehouse (`doc/Tasks.md` step MG9b): the current stock, the stock at a date and the printout of the
 * movements. All of them need `warehouse:read` and the `warehouse` feature of the group (the server answers
 * `403 FEATURE_DISABLED` otherwise); none of them writes.
 */
export const stockRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/stock',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.STOCK.PAGE_TITLE',
    loadComponent: () => import('./stock-page').then((m) => m.StockPage),
  },
  {
    path: 'groups/:groupId/warehouse/stock-at-date',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.AT_DATE.PAGE_TITLE',
    loadComponent: () => import('./stock-at-date-page').then((m) => m.StockAtDatePage),
  },
  {
    path: 'groups/:groupId/warehouse/movements-print',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.PRINT.PAGE_TITLE',
    loadComponent: () => import('./movements-print').then((m) => m.MovementsPrint),
  },
];
