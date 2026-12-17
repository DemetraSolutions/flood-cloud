import { Routes } from '@angular/router';
import { feature, permission } from '../../core/auth/guards';

/**
 * The four reports of the lots and serial numbers (`doc/Tasks.md` step LT7, D-42): the stock by lot, the lots about to
 * expire, the serial numbers in stock and the traceability of a lot or a serial number. All of them need `warehouse:read`
 * and the `stockTracking` feature of the group (which needs the `warehouse` one; the server answers `403 FEATURE_DISABLED`
 * otherwise); none of them writes. One component serves all four (`data.report` says which).
 */
export const lotReportRoutes: Routes = [
  {
    path: 'groups/:groupId/warehouse/lots-stock',
    canMatch: [permission('warehouse:read'), feature('stockTracking')],
    title: 'WAREHOUSE.LOTS.REPORT.LOTS_STOCK.PAGE_TITLE',
    data: { report: 'lots-stock' },
    loadComponent: () => import('./lot-report-page').then((m) => m.LotReportPage),
  },
  {
    path: 'groups/:groupId/warehouse/lots-expiring',
    canMatch: [permission('warehouse:read'), feature('stockTracking')],
    title: 'WAREHOUSE.LOTS.REPORT.LOTS_EXPIRING.PAGE_TITLE',
    data: { report: 'lots-expiring' },
    loadComponent: () => import('./lot-report-page').then((m) => m.LotReportPage),
  },
  {
    path: 'groups/:groupId/warehouse/serials',
    canMatch: [permission('warehouse:read'), feature('stockTracking')],
    title: 'WAREHOUSE.LOTS.REPORT.SERIALS.PAGE_TITLE',
    data: { report: 'serials' },
    loadComponent: () => import('./lot-report-page').then((m) => m.LotReportPage),
  },
  {
    path: 'groups/:groupId/warehouse/traceability',
    canMatch: [permission('warehouse:read'), feature('stockTracking')],
    title: 'WAREHOUSE.LOTS.REPORT.TRACEABILITY.PAGE_TITLE',
    data: { report: 'traceability' },
    loadComponent: () => import('./lot-report-page').then((m) => m.LotReportPage),
  },
];
