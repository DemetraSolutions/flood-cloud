/**
 * The paths of the CRM routes of the service, in a module of their own with no dependency but the
 * route prefix: the backend's contract test reads them without loading the service (and its
 * MongoDB driver), which the backend's pipeline does not install.
 *
 * @module
 */
import { CRM_ROUTE_PREFIX } from '../auth/internal-token.ts';

/** The paths of the CRM routes. */
export const CRM_PATHS = Object.freeze({
  customers: `${CRM_ROUTE_PREFIX}customers`,
  customersStream: `${CRM_ROUTE_PREFIX}customers/stream`,
  customersExport: `${CRM_ROUTE_PREFIX}customers/export`,
  customersExportStream: `${CRM_ROUTE_PREFIX}customers/export/stream`,
  customer: `${CRM_ROUTE_PREFIX}customer`,
  customerStream: `${CRM_ROUTE_PREFIX}customer/stream`,
  overview: `${CRM_ROUTE_PREFIX}overview`,
  overviewStream: `${CRM_ROUTE_PREFIX}overview/stream`,
  overviewExport: `${CRM_ROUTE_PREFIX}overview/export`,
  overviewExportStream: `${CRM_ROUTE_PREFIX}overview/export/stream`,
  birthdays: `${CRM_ROUTE_PREFIX}birthdays`,
  birthdaysStream: `${CRM_ROUTE_PREFIX}birthdays/stream`,
  birthdaysExport: `${CRM_ROUTE_PREFIX}birthdays/export`,
  birthdaysExportStream: `${CRM_ROUTE_PREFIX}birthdays/export/stream`,
  eligibility: `${CRM_ROUTE_PREFIX}eligibility`,
  tagsPreview: `${CRM_ROUTE_PREFIX}tags/preview`,
  tagsPreviewStream: `${CRM_ROUTE_PREFIX}tags/preview/stream`,
  segmentsPreview: `${CRM_ROUTE_PREFIX}segments/preview`,
  segmentsPreviewStream: `${CRM_ROUTE_PREFIX}segments/preview/stream`,
  trends: `${CRM_ROUTE_PREFIX}trends`,
  trendsStream: `${CRM_ROUTE_PREFIX}trends/stream`,
});
