import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, Router, Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';
import { inventoryRoutes } from './inventory-routes';
import { lotReportRoutes } from './lot-reports-routes';
import { reorderRoutes } from './reorder-routes';
import { resetRoutes } from './reset-routes';
import { stockRoutes } from './stock-routes';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';

/** Sends who reads the warehouse but cannot write from the new movement back to the list (never to a "not found"). */
export const backToMovements: CanActivateFn = (route: ActivatedRouteSnapshot) =>
  inject(Router).createUrlTree(['/groups', route.paramMap.get('groupId') ?? '', 'warehouse', 'movements']);

/**
 * The warehouse of a group (`doc/Tasks.md` step MG9a): the movements, their detail and the new movement.
 * Everything needs `warehouse:read` and the `warehouse` feature of the group (the server answers
 * `403 FEATURE_DISABLED` otherwise); writing a movement needs `warehouse:write` too (without it the new movement goes back to the list). The pages of the
 * stock and the inventories join this list as siblings under `groups/:groupId/warehouse/`.
 */
export const warehouseRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/movements',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.MOVEMENTS.TITLE',
    loadComponent: () => import('./movements-list').then((m) => m.MovementsList),
  },
  {
    path: 'groups/:groupId/warehouse/movements/new',
    canMatch: [permission('warehouse:read'), permission('warehouse:write'), feature('warehouse')],
    title: 'WAREHOUSE.NEW.PAGE_TITLE',
    canDeactivate: [confirmLeaveGuard],
    loadComponent: () => import('./movement-new').then((m) => m.MovementNew),
  },
  {
    // Who reads the warehouse but cannot write is sent back to the list, never to a "not found".
    path: 'groups/:groupId/warehouse/movements/new',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    canActivate: [backToMovements],
    loadComponent: () => import('./movements-list').then((m) => m.MovementsList),
  },
  {
    path: 'groups/:groupId/warehouse/movements/:movementId',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.DETAIL.PAGE_TITLE',
    loadComponent: () => import('./movement-detail').then((m) => m.MovementDetailPage),
  },
  ...stockRoutes,
  ...lotReportRoutes,
  ...inventoryRoutes,
  ...reorderRoutes,
  ...resetRoutes,
];
