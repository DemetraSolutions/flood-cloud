import { Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';
import { confirmLeaveGuard } from '../../shared/util/leave-confirmation';

/**
 * The inventory sessions of the warehouse (`doc/Tasks.md` step MG9b): the list, the opening of a session and the count.
 * Everything needs `warehouse:read` and the `warehouse` feature of the group; opening a session needs `warehouse:write`
 * too (the count page is readable without it, and then it only reads). Leaving the opening form with what was typed asks
 * the user to confirm.
 */
export const inventoryRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/inventories',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.INVENTORY.TITLE',
    loadComponent: () => import('./inventory-list').then((m) => m.InventoryList),
  },
  {
    path: 'groups/:groupId/warehouse/inventories/new',
    canMatch: [permission('warehouse:read'), permission('warehouse:write'), feature('warehouse')],
    canDeactivate: [confirmLeaveGuard],
    title: 'WAREHOUSE.INVENTORY.NEW.PAGE_TITLE',
    loadComponent: () => import('./inventory-new').then((m) => m.InventoryNew),
  },
  {
    path: 'groups/:groupId/warehouse/inventories/:inventoryId',
    canMatch: [permission('warehouse:read'), feature('warehouse')],
    title: 'WAREHOUSE.INVENTORY.PAGE_TITLE',
    loadComponent: () => import('./inventory-count').then((m) => m.InventoryCount),
  },
];
