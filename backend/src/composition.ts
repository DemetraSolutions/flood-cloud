import { createPrivateKey, randomBytes } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Config } from './config.ts';
import { createIntegrations } from './integrations/index.ts';
import type { IntegrationsConfig, IntegrationsDeps } from './integrations/index.ts';
import type { MediaStorage } from './infrastructure/gcs/index.ts';
import type { Databases } from './db/databases.ts';
import type { GroupAccess } from './shared/security/scope/group-access.ts';
import type { ScopeHolder } from './shared/security/scope/principal.ts';
import { createPendingWork } from './shared/jobs/pending-work.ts';
import type { PendingWork } from './shared/jobs/pending-work.ts';
import type { AuthPrincipal } from './shared/security/scope/principal.ts';
import type { ActivityLog } from './shared/activity-log/activity-log.ts';
import type { RouteDefinition } from './shared/http/routes.ts';
import type { Logger } from './shared/logging/logger.ts';
import type { RateLimiter } from './shared/security/rate-limit/rate-limiter.ts';
import type { PublicApiLimits } from './shared/security/public-api-limits.ts';
import { createRateLimitRules } from './shared/security/rate-limit/rules.ts';
import { createCompanyPlacesRepository } from './shared/security/scope/company-places.repository.ts';
import { createDealerGroupsRepository } from './shared/security/scope/dealer-groups.repository.ts';
import { createGroupsRepository } from './shared/security/scope/groups.repository.ts';
import type { KeyIndexGuard } from './shared/security/scope/key-index-guard.ts';
import type { GroupsRepository } from './shared/security/scope/groups.repository.ts';
import { createActivityLogController } from './modules/activity-log/activity-log.controller.ts';
import { createActivityLogRepository } from './modules/activity-log/activity-log.repository.ts';
import { createActivityLogRoutes } from './modules/activity-log/activity-log.routes.ts';
import { createActivityLogService } from './modules/activity-log/activity-log.service.ts';
import { createApiKeysController } from './modules/api-keys/api-keys.controller.ts';
import { createApiKeysRepository } from './modules/api-keys/api-keys.repository.ts';
import { createApiKeysRoutes } from './modules/api-keys/api-keys.routes.ts';
import { createApiKeysService } from './modules/api-keys/api-keys.service.ts';
import { createAuthenticateApiKey } from './modules/api-keys/authenticate-api-key.ts';
import { createGroupJobRunner, createJobPointers } from './shared/jobs/group-jobs.ts';
import type { GroupJobRunner, JobRef } from './shared/jobs/group-jobs.ts';
import { createUsageMeter } from './modules/api-keys/usage-meter.ts';
import type { UsageMeter } from './modules/api-keys/usage-meter.ts';
import { createApiKeyCallers } from './modules/public-catalog/public-catalog.caller.ts';
import { createPublicCatalogController } from './modules/public-catalog/public-catalog.controller.ts';
import { createPublicCatalogRoutes } from './modules/public-catalog/public-catalog.routes.ts';
import { createPublicCatalogService } from './modules/public-catalog/public-catalog.service.ts';
import { createOrderingCatalogRepository } from './modules/public-orders/public-orders.catalog.ts';
import { createPublicOrdersController } from './modules/public-orders/public-orders.controller.ts';
import { createPublicOrdersIndexGuard } from './modules/public-orders/public-orders.indexes.ts';
import { createPublicOrdersRepository } from './modules/public-orders/public-orders.repository.ts';
import { createPublicOrdersRoutes } from './modules/public-orders/public-orders.routes.ts';
import { createPublicOrdersService } from './modules/public-orders/public-orders.service.ts';
import { createPublicReservationsController } from './modules/public-reservations/public-reservations.controller.ts';
import { createPublicReservationsIndexGuard } from './modules/public-reservations/public-reservations.indexes.ts';
import { createPublicReservationsRepository, createReservationPlaceReader } from './modules/public-reservations/public-reservations.repository.ts';
import { createPublicReservationsRoutes } from './modules/public-reservations/public-reservations.routes.ts';
import { createPublicReservationsService } from './modules/public-reservations/public-reservations.service.ts';
import { createPublicContactsController } from './modules/public-contacts/public-contacts.controller.ts';
import { createPublicContactsRoutes } from './modules/public-contacts/public-contacts.routes.ts';
import { createPublicContactsService } from './modules/public-contacts/public-contacts.service.ts';
import { createPublicSalesController } from './modules/public-sales/public-sales.controller.ts';
import { createPublicSalesRepository } from './modules/public-sales/public-sales.repository.ts';
import { createPublicSalesRoutes } from './modules/public-sales/public-sales.routes.ts';
import { createPublicSalesService } from './modules/public-sales/public-sales.service.ts';
import { createPublicFidelityCardsController } from './modules/public-fidelity-cards/public-fidelity-cards.controller.ts';
import { createPublicFidelityCardsRoutes } from './modules/public-fidelity-cards/public-fidelity-cards.routes.ts';
import { createPublicFidelityCardsService } from './modules/public-fidelity-cards/public-fidelity-cards.service.ts';
import { createPublicController } from './modules/public-api/public.controller.ts';
import { createPublicRepository } from './modules/public-api/public.repository.ts';
import { createPublicRoutes } from './modules/public-api/public.routes.ts';
import { createPublicService } from './modules/public-api/public.service.ts';
import { createDpopRejectedAudit } from './shared/security/dpop-audit.ts';
import { createNonBrowserGuard } from './shared/security/non-browser-signal.ts';
import type { NonBrowserGuard } from './shared/security/non-browser-signal.ts';
import type { SecurityPolicyProvider } from './shared/security/security-policy.ts';
import { createSecurityPolicyProvider, securityPolicyOf } from './shared/security/security-policy.ts';
import { createAuthController } from './modules/auth/auth.controller.ts';
import { createAuthRoutes } from './modules/auth/auth.routes.ts';
import { createAuthService } from './modules/auth/auth.service.ts';
import { createAuthenticate } from './modules/auth/authenticate.ts';
import { createLookupController } from './modules/group-lookup/lookup.controller.ts';
import { createLookupRepository } from './modules/group-lookup/lookup.repository.ts';
import { createLookupRoutes } from './modules/group-lookup/lookup.routes.ts';
import { createLookupService } from './modules/group-lookup/lookup.service.ts';
import { createDiagnosticsController } from './modules/diagnostics/diagnostics.controller.ts';
import { createDiagnosticsRepository } from './modules/diagnostics/diagnostics.repository.ts';
import { createDiagnosticsRoutes } from './modules/diagnostics/diagnostics.routes.ts';
import { createDiagnosticsService } from './modules/diagnostics/diagnostics.service.ts';
import { createDocumentsController } from './modules/documents/documents.controller.ts';
import { createDocumentsIndexGuard } from './modules/documents/documents.indexes.ts';
import { createDocumentsQueue } from './modules/documents/documents.queue.ts';
import { createDocumentPreparer } from './modules/documents/documents.prepare.ts';
import { createDocumentsCreditService } from './modules/documents/documents.credit.service.ts';
import { createDocumentsOrderController } from './modules/documents/documents.order.controller.ts';
import { createDocumentsOrderRoutes } from './modules/documents/documents.order.routes.ts';
import { createDocumentsOrderService } from './modules/documents/documents.order.service.ts';
import { createDocumentsPassiveController } from './modules/documents/documents.passive.controller.ts';
import { createDocumentsPassiveRoutes } from './modules/documents/documents.passive.routes.ts';
import { createDocumentsPassiveService } from './modules/documents/documents.passive.service.ts';
import { createDocumentsPreviewController } from './modules/documents/documents.preview.controller.ts';
import { createDocumentsPreviewRoutes } from './modules/documents/documents.preview.routes.ts';
import { createDocumentsPreviewService } from './modules/documents/documents.preview.service.ts';
import { createDocumentsRepository } from './modules/documents/documents.repository.ts';
import { createDocumentsRoutes } from './modules/documents/documents.routes.ts';
import { createDocumentsService } from './modules/documents/documents.service.ts';
import { createDocumentsInvoiceService } from './modules/documents/documents.invoice.service.ts';
import { createDocumentsSendController } from './modules/documents/documents.send.controller.ts';
import { createDocumentsSendRoutes } from './modules/documents/documents.send.routes.ts';
import { createDocumentsSendService } from './modules/documents/documents.send.service.ts';
import { createDeferredInvoicesController } from './modules/deferred-invoices/deferred-invoices.controller.ts';
import { createDeferredInvoicesRepository } from './modules/deferred-invoices/deferred-invoices.repository.ts';
import { createDeferredInvoicesRoutes } from './modules/deferred-invoices/deferred-invoices.routes.ts';
import { createDeferredInvoicesService } from './modules/deferred-invoices/deferred-invoices.service.ts';
import { createDocumentsWriteController } from './modules/documents/documents.write.controller.ts';
import { createDocumentsWriteRoutes } from './modules/documents/documents.write.routes.ts';
import { createDocumentsWriteService } from './modules/documents/documents.write.service.ts';
import { createDocumentsSourceRepository } from './modules/documents/documents.source.repository.ts';
import { createDocumentsSources } from './modules/documents/documents.sources.service.ts';
import { createErrorDocumentsController } from './modules/error-documents/error-documents.controller.ts';
import { createErrorDocumentsRepository } from './modules/error-documents/error-documents.repository.ts';
import { createErrorDocumentsRoutes } from './modules/error-documents/error-documents.routes.ts';
import { createErrorDocumentsService } from './modules/error-documents/error-documents.service.ts';
import { createCountriesController } from './modules/countries/countries.controller.ts';
import { createCountriesRepository } from './modules/countries/countries.repository.ts';
import { createCountriesRoutes } from './modules/countries/countries.routes.ts';
import { createCountriesService } from './modules/countries/countries.service.ts';
import { createCatalogXlsxController } from './modules/catalog-xlsx/catalog-xlsx.controller.ts';
import { createCatalogXlsxRoutes, createWorkbookRoutes } from './modules/catalog-xlsx/catalog-xlsx.routes.ts';
import { createCatalogXlsxService } from './modules/catalog-xlsx/catalog-xlsx.service.ts';
import { CONTACTS_EXPORT_SEGMENT, CONTACTS_IMPORT_SEGMENT } from './modules/contacts-xlsx/contacts-xlsx.columns.ts';
import { createContactsXlsxService } from './modules/contacts-xlsx/contacts-xlsx.service.ts';
import { CARDS_EXPORT_SEGMENT, CARDS_IMPORT_SEGMENT } from './modules/fidelity-cards-xlsx/fidelity-cards-xlsx.columns.ts';
import { createCardsXlsxService } from './modules/fidelity-cards-xlsx/fidelity-cards-xlsx.service.ts';
import { createTobaccoSyncController } from './modules/tobacco-sync/tobacco-sync.controller.ts';
import { createTobaccoSyncRoutes } from './modules/tobacco-sync/tobacco-sync.routes.ts';
import { createTobaccoSyncService } from './modules/tobacco-sync/tobacco-sync.service.ts';
import { createTobaccosController } from './modules/tobaccos/tobaccos.controller.ts';
import { createTobaccosRepository } from './modules/tobaccos/tobaccos.repository.ts';
import { createTobaccosRoutes } from './modules/tobaccos/tobaccos.routes.ts';
import { createTobaccosService } from './modules/tobaccos/tobaccos.service.ts';
import { createEmailTemplatesController } from './modules/email-templates/email-templates.controller.ts';
import { createEmailTemplatesRepository } from './modules/email-templates/email-templates.repository.ts';
import { createEmailTemplatesRoutes } from './modules/email-templates/email-templates.routes.ts';
import { createEmailTemplatesService } from './modules/email-templates/email-templates.service.ts';
import { createGroupServicesController } from './modules/group-services/services.controller.ts';
import { createServicesRepository } from './modules/group-services/services.repository.ts';
import { createGroupServicesRoutes } from './modules/group-services/services.routes.ts';
import { createGroupServicesService } from './modules/group-services/services.service.ts';
import { createClientErrorsController } from './modules/client-errors/client-errors.controller.ts';
import { createClientErrorsRoutes } from './modules/client-errors/client-errors.routes.ts';
import { createClientErrorsService } from './modules/client-errors/client-errors.service.ts';
import { createActivationsController } from './modules/activations/activations.controller.ts';
import { createActivationsRepository } from './modules/activations/activations.repository.ts';
import { createActivationsRoutes } from './modules/activations/activations.routes.ts';
import { createActivationsService } from './modules/activations/activations.service.ts';
import { createFliteController } from './modules/flite/flite.controller.ts';
import { createProvinceReader } from './modules/flite/flite.provinces.ts';
import { createFliteRepository } from './modules/flite/flite.repository.ts';
import { createFliteRoutes } from './modules/flite/flite.routes.ts';
import { createFliteService } from './modules/flite/flite.service.ts';
import { createSettingsController } from './modules/settings/settings.controller.ts';
import { createSettingsRepository } from './modules/settings/settings.repository.ts';
import { createSettingsRoutes } from './modules/settings/settings.routes.ts';
import { createContactsSearchRepository } from './modules/contacts/contacts.search.ts';
import { createDealersSearchRepository } from './modules/dealers/dealers.search.ts';
import { createCardsSearchRepository } from './modules/fidelity-cards/fidelity-cards.search.ts';
import { createProductsSearchRepository } from './modules/products/products.search.ts';
import { createGroupsSearchRepository } from './modules/reference/reference.search.ts';
import { createSearchController } from './modules/search/search.controller.ts';
import { createSearchRoutes } from './modules/search/search.routes.ts';
import { createSearchService } from './modules/search/search.service.ts';
import { createUsersSearchRepository } from './modules/users/users.search.ts';
import { createSettingsService } from './modules/settings/settings.service.ts';
import { createDealersController } from './modules/dealers/dealers.controller.ts';
import { createDealersRepository } from './modules/dealers/dealers.repository.ts';
import { createDealersRoutes } from './modules/dealers/dealers.routes.ts';
import { createEInvoicingAccountsController } from './modules/einvoicing-accounts/einvoicing-accounts.controller.ts';
import { createEInvoicingAccountsRepository } from './modules/einvoicing-accounts/einvoicing-accounts.repository.ts';
import { createEInvoicingAccountsRoutes } from './modules/einvoicing-accounts/einvoicing-accounts.routes.ts';
import { createEInvoicingAccountsService } from './modules/einvoicing-accounts/einvoicing-accounts.service.ts';
import { createDealersService } from './modules/dealers/dealers.service.ts';
import { CATALOGS } from './modules/groups/catalogs/registry.ts';
import { createCatalogsRepository } from './modules/groups/catalogs/catalogs.repository.ts';
import { createCatalogRoutes } from './modules/groups/catalogs/catalogs.routes.ts';
import { createCatalogsService } from './modules/groups/catalogs/catalogs.service.ts';
import { newElementId } from './modules/groups/catalogs/kit.ts';
import { createReferencesRepository } from './modules/groups/catalogs/references.repository.ts';
import { createPlaceCounter, withSoleLocation } from './modules/product-catalog/availability.ts';
import { createEntityController } from './modules/product-catalog/entity.controller.ts';
import { createGroupLanguages } from './modules/product-catalog/group-languages.ts';
import { createProductReferences } from './modules/product-catalog/product-references.ts';
import { createAttributeGroupsRepository } from './modules/product-attribute-groups/product-attribute-groups.repository.ts';
import { createProductAttributeGroupsRoutes } from './modules/product-attribute-groups/product-attribute-groups.routes.ts';
import type { AttributeGroupsService } from './modules/product-attribute-groups/product-attribute-groups.service.ts';
import type { BrandsService } from './modules/product-brands/product-brands.service.ts';
import type { DepartmentsService } from './modules/product-departments/product-departments.service.ts';
import type { CategoriesService } from './modules/product-categories/categories.service.ts';
import type { ProductsService } from './modules/products/products.service.ts';
import { createAttributeGroupsService } from './modules/product-attribute-groups/product-attribute-groups.service.ts';
import { createBrandsRepository } from './modules/product-brands/product-brands.repository.ts';
import { createProductBrandsRoutes } from './modules/product-brands/product-brands.routes.ts';
import { createBrandsService } from './modules/product-brands/product-brands.service.ts';
import { createDepartmentsRepository, createTaxDepartments } from './modules/product-departments/product-departments.repository.ts';
import { createProductDepartmentsRoutes } from './modules/product-departments/product-departments.routes.ts';
import { createDepartmentsService } from './modules/product-departments/product-departments.service.ts';
import { createCategoriesController } from './modules/product-categories/categories.controller.ts';
import { createCategoryPlaces } from './modules/product-categories/categories.places.ts';
import { createCategoriesRepository } from './modules/product-categories/categories.repository.ts';
import { createProductCategoriesRoutes } from './modules/product-categories/categories.routes.ts';
import { createCategoriesService } from './modules/product-categories/categories.service.ts';
import { createCardsController } from './modules/fidelity-cards/fidelity-cards.controller.ts';
import { createCardsRepository } from './modules/fidelity-cards/fidelity-cards.repository.ts';
import { createCardsRoutes } from './modules/fidelity-cards/fidelity-cards.routes.ts';
import { createCardIndexGuard } from './modules/fidelity-cards/fidelity-cards.indexes.ts';
import { createCardsService } from './modules/fidelity-cards/fidelity-cards.service.ts';
import type { CardsService } from './modules/fidelity-cards/fidelity-cards.service.ts';
import { createContactGroupsController } from './modules/contact-groups/contact-groups.controller.ts';
import { createContactGroupsRepository } from './modules/contact-groups/contact-groups.repository.ts';
import { createContactGroupsRoutes } from './modules/contact-groups/contact-groups.routes.ts';
import { createContactGroupsService } from './modules/contact-groups/contact-groups.service.ts';
import type { ContactGroupsService } from './modules/contact-groups/contact-groups.service.ts';
import { createSalesAdminController } from './modules/sales/sales.admin.controller.ts';
import { createSalesAdminRoutes } from './modules/sales/sales.admin.routes.ts';
import { createSalesAdminService } from './modules/sales/sales.admin.service.ts';
import { createSalesController } from './modules/sales/sales.controller.ts';
import { createSalesIndexGuard } from './modules/sales/sales.indexes.ts';
import { createSalesInvoicingController } from './modules/sales/sales.invoicing.controller.ts';
import { createSalesInvoicingRoutes } from './modules/sales/sales.invoicing.routes.ts';
import { createSalesInvoicingService } from './modules/sales/sales.invoicing.service.ts';
import { createSalesKeyIndexGuard } from './modules/sales/sales.key-index.ts';
import { createSalesWriteRepository } from './modules/sales/sales.write.repository.ts';
import { createSalesWriteService } from './modules/sales/sales.write.service.ts';
import { createNumberingIndexGuard } from './modules/document-numbering/numbering.indexes.ts';
import { createNumberingService } from './modules/document-numbering/numbering.service.ts';
import { createInvoiceGuard } from './modules/sales/sales.invoice.guard.ts';
import { createLoyaltyService } from './modules/loyalty/loyalty.service.ts';
import { createStockIndexGuard } from './modules/stock/stock.indexes.ts';
import { createInventoryController } from './modules/warehouse/warehouse-inventory.controller.ts';
import { createWarehouseInventoryIndexGuard } from './modules/warehouse/warehouse-inventory.indexes.ts';
import { DEFAULT_INVENTORY_JOB_OPTIONS, createInventoryJob } from './modules/warehouse/warehouse-inventory.job.ts';
import { createInventoryRepository } from './modules/warehouse/warehouse-inventory.repository.ts';
import { createInventoryRoutes } from './modules/warehouse/warehouse-inventory.routes.ts';
import { INVENTORY_JOB_KIND, createInventoryService } from './modules/warehouse/warehouse-inventory.service.ts';
import { createResetController } from './modules/warehouse/warehouse-reset.controller.ts';
import { createWarehouseResetIndexGuard } from './modules/warehouse/warehouse-reset.indexes.ts';
import { createResetJob } from './modules/warehouse/warehouse-reset.job.ts';
import { createResetRepository } from './modules/warehouse/warehouse-reset.repository.ts';
import { createResetRoutes } from './modules/warehouse/warehouse-reset.routes.ts';
import { RESET_JOB_KIND, createResetService } from './modules/warehouse/warehouse-reset.service.ts';
import { createLotReportsController } from './modules/warehouse/warehouse-lot-reports.controller.ts';
import { createLotReportsRepository } from './modules/warehouse/warehouse-lot-reports.repository.ts';
import { createLotReportsRoutes } from './modules/warehouse/warehouse-lot-reports.routes.ts';
import { createLotReportsService } from './modules/warehouse/warehouse-lot-reports.service.ts';
import { createWarehouseReportsController } from './modules/warehouse/warehouse-reports.controller.ts';
import { createWarehouseReportsRepository } from './modules/warehouse/warehouse-reports.repository.ts';
import { createWarehouseReportsRoutes } from './modules/warehouse/warehouse-reports.routes.ts';
import { createWarehouseReportsService } from './modules/warehouse/warehouse-reports.service.ts';
import { createWarehouseController } from './modules/warehouse/warehouse.controller.ts';
import { createWarehouseSetupController } from './modules/warehouse/warehouse-setup.controller.ts';
import { createWarehouseSetupRepository } from './modules/warehouse/warehouse-setup.repository.ts';
import { createWarehouseSetupRoutes } from './modules/warehouse/warehouse-setup.routes.ts';
import { createWarehouseSetupService } from './modules/warehouse/warehouse-setup.service.ts';
import { createWarehouseSupplyController } from './modules/warehouse/warehouse-supply.controller.ts';
import { createWarehouseSupplyRepository } from './modules/warehouse/warehouse-supply.repository.ts';
import { createWarehouseSupplyRoutes } from './modules/warehouse/warehouse-supply.routes.ts';
import { createWarehouseSupplyService } from './modules/warehouse/warehouse-supply.service.ts';
import { createStoreWarehouseController } from './modules/store-warehouse/store-warehouse.controller.ts';
import { createStoreWarehouseRepository } from './modules/store-warehouse/store-warehouse.repository.ts';
import { createStoreWarehouseRoutes } from './modules/store-warehouse/store-warehouse.routes.ts';
import { createStoreWarehouseService } from './modules/store-warehouse/store-warehouse.service.ts';
import { createWarehouseIndexGuard } from './modules/warehouse/warehouse.indexes.ts';
import { createWarehouseRepository } from './modules/warehouse/warehouse.repository.ts';
import { createWarehouseRoutes } from './modules/warehouse/warehouse.routes.ts';
import { createWarehouseService } from './modules/warehouse/warehouse.service.ts';
import type { WarehouseDeps } from './modules/warehouse/warehouse.service.ts';
import { createStockService } from './modules/stock/stock.service.ts';
import { createStoreTableStatesController } from './modules/store-table-states/store-table-states.controller.ts';
import { createTableStatesIndexGuard } from './modules/store-table-states/store-table-states.indexes.ts';
import { createIntegrationOrdersController } from './modules/integration-orders/integration-orders.controller.ts';
import { createIntegrationOrdersRepository } from './modules/integration-orders/integration-orders.repository.ts';
import { createIntegrationOrdersRoutes } from './modules/integration-orders/integration-orders.routes.ts';
import { createIntegrationOrdersService } from './modules/integration-orders/integration-orders.service.ts';
import { createStoreEventsMetrics, createStoreEventsMetricsReporter } from './modules/store-events/store-events.metrics.ts';
import type { StoreEventsMetricsReporter } from './modules/store-events/store-events.metrics.ts';
import { createStoreEventsController } from './modules/store-events/store-events.controller.ts';
import { createStoreStreamHub } from './modules/store-events/store-events.hub.ts';
import type { StoreStreamHub, StoreStreamTiming } from './modules/store-events/store-events.hub.ts';
import { createStoreEventsIndexGuard } from './modules/store-events/store-events.indexes.ts';
import { createStoreEventsRepository } from './modules/store-events/store-events.repository.ts';
import { createStoreEventsRoutes } from './modules/store-events/store-events.routes.ts';
import { createStoreEventsService } from './modules/store-events/store-events.service.ts';
import { createStoreIntegrationOrdersController } from './modules/store-integration-orders/store-integration-orders.controller.ts';
import { createIntegrationOrdersIndexGuard } from './modules/store-integration-orders/store-integration-orders.indexes.ts';
import { createStoreIntegrationOrdersRoutes } from './modules/store-integration-orders/store-integration-orders.routes.ts';
import { createStoreIntegrationOrdersService } from './modules/store-integration-orders/store-integration-orders.service.ts';
import { createStoreTableStatesRoutes } from './modules/store-table-states/store-table-states.routes.ts';
import { createStoreTableStatesService } from './modules/store-table-states/store-table-states.service.ts';
import { createStoreSalesController } from './modules/store-sales/store-sales.controller.ts';
import { createPosRecordsController } from './modules/pos-records/pos-records.controller.ts';
import { createPosRecordIndexGuard } from './modules/pos-records/pos-records.indexes.ts';
import { createPosRecordsRepository } from './modules/pos-records/pos-records.repository.ts';
import { createPosRecordsRoutes } from './modules/pos-records/pos-records.routes.ts';
import { createPosRecordsService } from './modules/pos-records/pos-records.service.ts';
import { createReceiptsInvoicesController } from './modules/receipts-invoices/receipts-invoices.controller.ts';
import { createReceiptsInvoicesRepository } from './modules/receipts-invoices/receipts-invoices.repository.ts';
import { createReceiptsInvoicesRoutes } from './modules/receipts-invoices/receipts-invoices.routes.ts';
import { createReceiptsInvoicesService } from './modules/receipts-invoices/receipts-invoices.service.ts';
import { createStorePosRecordsController } from './modules/store-pos-records/store-pos-records.controller.ts';
import { createStorePosRecordsRoutes } from './modules/store-pos-records/store-pos-records.routes.ts';
import { createStorePosRecordsService } from './modules/store-pos-records/store-pos-records.service.ts';
import { createTicketsController } from './modules/tickets/tickets.controller.ts';
import { createTicketsRepository } from './modules/tickets/tickets.repository.ts';
import { createTicketsRoutes } from './modules/tickets/tickets.routes.ts';
import { createTicketsService } from './modules/tickets/tickets.service.ts';
import { createStoreDocumentsController } from './modules/store-documents/store-documents.controller.ts';
import { createStoreDocumentsRoutes } from './modules/store-documents/store-documents.routes.ts';
import { createStoreDocumentsService } from './modules/store-documents/store-documents.service.ts';
import { createStoreSalesRoutes } from './modules/store-sales/store-sales.routes.ts';
import { createSalesRepository } from './modules/sales/sales.repository.ts';
import { createSalesRoutes } from './modules/sales/sales.routes.ts';
import { createSalesService } from './modules/sales/sales.service.ts';
import { createStatsClient } from './modules/stats/stats-client.ts';
import { createStatsTokenSigner } from './modules/stats/stats-token.ts';
import { createStatsUmController } from './modules/stats/stats-um.controller.ts';
import { createStatsUmService } from './modules/stats/stats-um.service.ts';
import { createCrmAssignmentsService } from './modules/crm/crm.assignments.service.ts';
import { createCrmController } from './modules/crm/crm.controller.ts';
import { createCrmDefinitionsController } from './modules/crm/crm.definitions.controller.ts';
import { createCrmDefinitionsRoutes } from './modules/crm/crm.definitions.routes.ts';
import { createCrmDefinitionsService } from './modules/crm/crm.definitions.service.ts';
import { createEarnedWriter } from './modules/crm/crm.earned.ts';
import { createCrmIndexGuard } from './modules/crm/crm.indexes.ts';
import { createCrmRepository } from './modules/crm/crm.repository.ts';
import { createCrmTagging } from './modules/crm/crm.tagging.ts';
import { createCustomerTrends } from './modules/crm/crm.trends.ts';
import { createCrmRoutes } from './modules/crm/crm.routes.ts';
import { createCrmService } from './modules/crm/crm.service.ts';
import { createStatsController } from './modules/stats/stats.controller.ts';
import { createStatsIndexGuard } from './modules/stats/stats.indexes.ts';
import { createStatsRoutes } from './modules/stats/stats.routes.ts';
import { createStatsService } from './modules/stats/stats.service.ts';
import { createStatsRevalidate } from './modules/stats/stats-revalidation.ts';
import { createMcpTokensRepository } from './modules/mcp-tokens/mcp-tokens.repository.ts';
import { createMcpTokensService } from './modules/mcp-tokens/mcp-tokens.service.ts';
import { createMcpTokensController } from './modules/mcp-tokens/mcp-tokens.controller.ts';
import { createMcpTokensRoutes } from './modules/mcp-tokens/mcp-tokens.routes.ts';
import { createIntegratorGrantsController } from './modules/integrators/integrator-grants.controller.ts';
import { createIntegratorGrantsRepository } from './modules/integrators/integrator-grants.repository.ts';
import { createIntegratorGrantsService } from './modules/integrators/integrator-grants.service.ts';
import { createGrantPlaces } from './modules/integrators/integrator-places.ts';
import { createIntegratorTokensRepository } from './modules/integrators/integrator-tokens.repository.ts';
import { createIntegratorsController } from './modules/integrators/integrators.controller.ts';
import { createTablePaymentsAccessHook } from './modules/table-payments/table-payments.hook.ts';
import { createPartnerTablePaymentsRoutes } from './modules/table-payments/table-payments.routes.ts';
import { createTablePaymentsController } from './modules/table-payments/table-payments.controller.ts';
import { createTablePaymentsService } from './modules/table-payments/table-payments.service.ts';
import { createHeldReleaser } from './modules/table-payments/table-payments.release.ts';
import { createTablePaymentRefsRepository, createTablePaymentsRepository } from './modules/table-payments/table-payments.repository.ts';
import { createTablePaymentsIndexGuard } from './modules/table-payments/table-payments.indexes.ts';
import { createIntegratorsRepository } from './modules/integrators/integrators.repository.ts';
import { createIntegratorGrantsRoutes, createIntegratorsRoutes } from './modules/integrators/integrators.routes.ts';
import { createIntegratorsService } from './modules/integrators/integrators.service.ts';
import { createAuthenticateIntegrator } from './modules/partner/authenticate-integrator.ts';
import { createPartnerMe } from './modules/partner/partner.me.ts';
import { createPartnerGroups } from './modules/partner/partner.repository.ts';
import type { PartnerModule } from './modules/partner/partner.router.ts';
import { createPartnerRoutes } from './modules/partner/partner.routes.ts';
import { createChannelReader } from './modules/public-orders/public-orders.channel.ts';
import { createTableBillsController } from './modules/table-bills/table-bills.controller.ts';
import { createTableBillReader } from './modules/table-bills/table-bills.repository.ts';
import { createPartnerTableBillsRoutes } from './modules/table-bills/table-bills.routes.ts';
import { createStoreReadiness, createTableBillsService } from './modules/table-bills/table-bills.service.ts';
import { readCompanyCurrency } from './shared/security/scope/group-mirror.ts';
import { createTableQrController, createTableQrResolutionController } from './modules/table-qr/table-qr.controller.ts';
import { createTableQrEvents } from './modules/table-qr/table-qr.events.ts';
import { createTableQrKeysRepository } from './modules/table-qr/table-qr.keys.repository.ts';
import { createTableQrPlaceReader } from './modules/table-qr/table-qr.places.ts';
import { createTableQrResolver } from './modules/table-qr/table-qr.resolver.ts';
import { createPartnerTableQrRoutes, createStoreTableQrRoutes, createTableQrRoutes } from './modules/table-qr/table-qr.routes.ts';
import { createTableQrService } from './modules/table-qr/table-qr.service.ts';
import { createGrantResolver } from './modules/partner/resolve-grant.ts';
import { createPartnerTokenEndpoint } from './modules/partner/partner.token.ts';
import { partnerTokenUrlOf } from './modules/partner/partner.urls.ts';
import { createPasswordRecheck } from './shared/security/password-recheck.ts';
import { createMcpCredentialsRevoker } from './modules/mcp-oauth/mcp-credentials.ts';
import { createOAuthClientsRepository } from './modules/mcp-oauth/oauth-clients.repository.ts';
import { createOAuthGrantsController } from './modules/mcp-oauth/oauth-grants.controller.ts';
import { createOAuthGrantsRepository } from './modules/mcp-oauth/oauth-grants.repository.ts';
import { createOAuthGrantsRoutes } from './modules/mcp-oauth/oauth-grants.routes.ts';
import { createOAuthGrantsService } from './modules/mcp-oauth/oauth-grants.service.ts';
import { createOAuthRequestsRepository } from './modules/mcp-oauth/oauth-requests.repository.ts';
import { createMcpOAuth } from './modules/mcp-oauth/oauth.module.ts';
import type { OAuthModule } from './modules/mcp-oauth/oauth.router.ts';
import { createAuthenticateMcp } from './modules/mcp/mcp.authenticate.ts';
import { createMcpHandler } from './modules/mcp/mcp.handler.ts';
import { mcpLanguageOf } from './modules/mcp/mcp.language.ts';
import { createMcpPlacesReader } from './modules/mcp/mcp.places.ts';
import { createMcpTools } from './modules/mcp/mcp.tools.ts';
import type { McpModule } from './modules/mcp/mcp.router.ts';
import { createRateLimitAudit } from './shared/activity-log/rate-limit-audit.ts';
import { createContactsController } from './modules/contacts/contacts.controller.ts';
import { createContactsRepository } from './modules/contacts/contacts.repository.ts';
import { createContactsRoutes } from './modules/contacts/contacts.routes.ts';
import { createContactsService } from './modules/contacts/contacts.service.ts';
import type { ContactsService } from './modules/contacts/contacts.service.ts';
import { createProductLotsController } from './modules/product-lots/product-lots.controller.ts';
import { createProductLotsRoutes } from './modules/product-lots/product-lots.routes.ts';
import { createProductLotsService } from './modules/product-lots/product-lots.service.ts';
import { createProductsController } from './modules/products/products.controller.ts';
import { createProductScanController } from './modules/products/products.scan.controller.ts';
import { createProductScanRepository } from './modules/products/products.scan.repository.ts';
import { createProductScanRoutes } from './modules/products/products.scan.routes.ts';
import { createProductScanService } from './modules/products/products.scan.service.ts';
import { createProductSearchIndexGuard, withGlobalSearchIndexes, withProductSearchIndexes, withScanSearchIndexes } from './modules/products/products.search-indexes.ts';
import { createStoreTrackingController } from './modules/store-tracking/store-tracking.controller.ts';
import { createStoreTrackingRoutes } from './modules/store-tracking/store-tracking.routes.ts';
import { createStoreTrackingService } from './modules/store-tracking/store-tracking.service.ts';
import { createProductLinks } from './modules/products/products.links.ts';
import { createProductsRepository } from './modules/products/products.repository.ts';
import { createProductsRoutes } from './modules/products/products.routes.ts';
import { createProductsService } from './modules/products/products.service.ts';
import { createGroupsController } from './modules/groups/groups.controller.ts';
import { createManagedGroupsRepository } from './modules/groups/groups.repository.ts';
import { createGroupsRoutes } from './modules/groups/groups.routes.ts';
import { createHomeController } from './modules/home/home.controller.ts';
import { createHomeRepository } from './modules/home/home.repository.ts';
import { createHomeRoutes } from './modules/home/home.routes.ts';
import { createHomeService } from './modules/home/home.service.ts';
import { createGroupsService } from './modules/groups/groups.service.ts';
import { createStockTrackingGuard } from './modules/groups/groups.stock-tracking.ts';
import { createProductTrackingIndexGuard } from './modules/products/products.indexes.ts';
import { createCompaniesController } from './modules/companies/companies.controller.ts';
import { createCompaniesRepository } from './modules/companies/companies.repository.ts';
import { createCompaniesRoutes } from './modules/companies/companies.routes.ts';
import { createCompaniesService } from './modules/companies/companies.service.ts';
import { createGroupSummaryRepository } from './modules/me/group-summary.repository.ts';
import { createMediaController } from './modules/media/media.controller.ts';
import { createMediaRepository } from './modules/media/media.repository.ts';
import { createMediaRoutes } from './modules/media/media.routes.ts';
import { createMediaService } from './modules/media/media.service.ts';
import { createMeController } from './modules/me/me.controller.ts';
import { createMeRoutes } from './modules/me/me.routes.ts';
import { createMeService } from './modules/me/me.service.ts';
import { newPaymentTypeId } from './modules/places/place-ids.ts';
import { createPlaceIntegrationsPort } from './modules/places/place-integrations.port.ts';
import { createPlacesController } from './modules/places/places.controller.ts';
import { createPlacesRepository } from './modules/places/places.repository.ts';
import { createPlacesRoutes } from './modules/places/places.routes.ts';
import { createPlacesService } from './modules/places/places.service.ts';
import { createIdempotencyStore, idempotencyBodyKey } from './shared/http/idempotency.ts';
import { createReferenceController } from './modules/reference/reference.controller.ts';
import { createReferenceRepository } from './modules/reference/reference.repository.ts';
import { createReferenceRoutes } from './modules/reference/reference.routes.ts';
import { createReferenceService } from './modules/reference/reference.service.ts';
import { createSessionsRepository } from './modules/sessions/sessions.repository.ts';
import { createAuthenticateStore } from './modules/store-keys/authenticate-store.ts';
import { createConfigurationReadAudit } from './modules/store-context/store-context.audit.ts';
import { createOperatorAudit } from './modules/store-catalog/store-catalog.audit.ts';
import { createStoreCatalogController } from './modules/store-catalog/store-catalog.controller.ts';
import { createRequireOperator } from './modules/store-catalog/store-catalog.operator.ts';
import { createStoreCatalogRoutes } from './modules/store-catalog/store-catalog.routes.ts';
import { createStoreCatalogService } from './modules/store-catalog/store-catalog.service.ts';
import { createStoreContactsAudit } from './modules/store-contacts/store-contacts.audit.ts';
import { createStoreContactsController } from './modules/store-contacts/store-contacts.controller.ts';
import { createStoreContactsRoutes } from './modules/store-contacts/store-contacts.routes.ts';
import { createStoreContactsService } from './modules/store-contacts/store-contacts.service.ts';
import { createStoreContextController } from './modules/store-context/store-context.controller.ts';
import { createStoreContextRepository } from './modules/store-context/store-context.repository.ts';
import { createStoreContextRoutes } from './modules/store-context/store-context.routes.ts';
import { createStoreContextService } from './modules/store-context/store-context.service.ts';
import { createStoreKeysController } from './modules/store-keys/store-keys.controller.ts';
import { createStoreKeysRepository } from './modules/store-keys/store-keys.repository.ts';
import { createStoreKeysRoutes } from './modules/store-keys/store-keys.routes.ts';
import { createRoomsLogController } from './modules/rooms-log/rooms-log.controller.ts';
import { createRoomsLogRepository } from './modules/rooms-log/rooms-log.repository.ts';
import { createRoomsLogRoutes } from './modules/rooms-log/rooms-log.routes.ts';
import { createRoomsLogService } from './modules/rooms-log/rooms-log.service.ts';
import { createStoreTablePaymentsController } from './modules/store-table-payments/store-table-payments.controller.ts';
import { createStoreTablePaymentsRoutes } from './modules/store-table-payments/store-table-payments.routes.ts';
import { createStoreTablePaymentsService } from './modules/store-table-payments/store-table-payments.service.ts';
import { createPlaceGateCloser } from './modules/table-payments/table-payments.gate.ts';
import { createSettler } from './modules/table-payments/table-payments.settle.ts';
import { createPaymentTransactions } from './modules/table-payments/table-payments.tx.ts';
import { createStoreTableReservationsController } from './modules/store-table-reservations/store-table-reservations.controller.ts';
import { createStoreTableReservationsRoutes } from './modules/store-table-reservations/store-table-reservations.routes.ts';
import { createStoreTableReservationsService } from './modules/store-table-reservations/store-table-reservations.service.ts';
import { createCalendarController } from './modules/calendar/calendar.controller.ts';
import { createCalendarIndexGuard } from './modules/calendar/calendar.indexes.ts';
import { createCalendarRepository } from './modules/calendar/calendar.repository.ts';
import { createCalendarRoutes } from './modules/calendar/calendar.routes.ts';
import { createCalendarService } from './modules/calendar/calendar.service.ts';
import { createTableReservationsController } from './modules/table-reservations/table-reservations.controller.ts';
import { createTableReservationsIndexGuard } from './modules/table-reservations/table-reservations.indexes.ts';
import { createTableReservationsRepository } from './modules/table-reservations/table-reservations.repository.ts';
import { createTableReservationsRoutes } from './modules/table-reservations/table-reservations.routes.ts';
import { createTableReservationsService } from './modules/table-reservations/table-reservations.service.ts';
import { createTableStatesController } from './modules/table-states/table-states.controller.ts';
import { createTableStatesRepository } from './modules/table-states/table-states.repository.ts';
import { createTableStatesRoutes } from './modules/table-states/table-states.routes.ts';
import { createTableStatesService } from './modules/table-states/table-states.service.ts';
import { createStoreKeysService } from './modules/store-keys/store-keys.service.ts';
import { createStoreStateReader } from './modules/store-keys/store-state.ts';
import { companiesPlacesReader, companiesPlacesWriter, groupCreationWriter } from './shared/legacy-write/companies-places.writer.ts';
import { issueGroupCreationAccess } from './shared/security/scope/group-access.ts';
import { createOnboardingController } from './modules/groups/onboarding.controller.ts';
import { createOnboardingRepository } from './modules/groups/onboarding.repository.ts';
import { createOnboardingRoutes } from './modules/groups/onboarding.routes.ts';
import { createOnboardingService } from './modules/groups/onboarding.service.ts';
import { createCredentialsRepository } from './modules/users/credentials.repository.ts';
import { createGroupDirectoryRepository } from './modules/users/group-directory.repository.ts';
import { createGroupOptionsReader } from './modules/users/group-options.ts';
import { createUsersController } from './modules/users/users.controller.ts';
import { createUsersRoutes } from './modules/users/users.routes.ts';
import { createCrossGroupAuditor } from './shared/activity-log/cross-group-audit.ts';
import { createTrashController } from './modules/trash/trash.controller.ts';
import { createTrashRoutes } from './modules/trash/trash.routes.ts';
import { createTrashService } from './modules/trash/trash.service.ts';
import { createUsersService } from './modules/users/users.service.ts';
import { createUsersRepository } from './modules/users/users.repository.ts';

/** The defaults of the public API of the platform, from the configuration. */
const publicApiLimitsOf = (config: Config): PublicApiLimits => ({
  rateLimitPerMinute: config.publicApiDefaultRateLimitPerMinute,
  dailyQuota: config.publicApiDefaultDailyQuota,
  groupRateLimitPerMinute: config.publicApiDefaultGroupRateLimitPerMinute,
  groupDailyQuota: config.publicApiDefaultGroupDailyQuota,
});

/** Everything the application needs from the backoffice modules, wired over real repositories. */
export interface BackofficeModules {
  /** Routes to mount on `/v1`. */
  readonly routes: readonly RouteDefinition[];
  /** DPoP authentication of the users of `/v1`. */
  readonly authenticate: RequestHandler;
  /** Authentication of the store keys of `/v1` (`fc_sk_…`): the app mounts it next to `authenticate`, which dispatches by the prefix of the secret. */
  readonly authenticateStore: RequestHandler;
  /** Group lookup for the routes declaring `group: true`. */
  readonly groups: GroupsRepository;
  /** The guard of the requests of a user that do not look like a browser's; absent when `REQUEST_ORIGIN_SIGNAL` is `off`. */
  readonly nonBrowserGuard: NonBrowserGuard | undefined;
  /** The security policy in memory, shared by the guard, the limits and the settings service of this instance. */
  readonly securityPolicy: SecurityPolicyProvider;
  /** Reads the description of the semantic layer of the statistics into memory (non-blocking for the caller, which does not wait for it: a failure is only logged); a no-op without a statistics service. The server calls it once at start. */
  readonly warmUp: () => Promise<void>;
  /** The MCP server of the statistics (`/mcp`): authentication by personal token and the JSON-RPC handler; `app.ts` builds its router. */
  readonly mcp: McpModule;
  /** The OAuth 2.1 server of the MCP surface (`/oauth` and the discovery documents): its endpoints, for `app.ts` to build their routers; absent (`undefined`) when `BACKOFFICE_PUBLIC_URL` is not configured. */
  readonly oauth: OAuthModule | undefined;
  /** The services of the product catalog (already wrapped by the rule of the single place), which the public API uses as it is. */
  readonly catalog: CatalogServices;
  /** The services of the contacts, their groups and the advanced loyalty cards, which the public API uses as they are. */
  readonly crm: CrmServices;
  /** The executor of the background jobs of the groups (the reset of a storage, the confirmation of an inventory): the server starts it with the process and stops it before the database is closed. */
  readonly jobs: GroupJobRunner;
  /** The events streams of the servers of the points of sale held by this instance: the server drains it at the first signal of the shutdown and stops it before the databases are closed. */
  readonly storeStream: StoreStreamHub;
  /** The reporter that logs the metrics of the streams every `STORE_METRICS_INTERVAL_MS`: the server starts it after the port is open and stops it (last line included) at the shutdown. */
  readonly storeMetrics: StoreEventsMetricsReporter;
  /** The creations of the indexes of the group databases the requests started without waiting for them: the server waits for `idle` before the database is closed, and a test before it drops its databases. */
  readonly indexWork: Pick<PendingWork, 'idle'>;
}

/** The services of the contacts, of their groups and of the advanced loyalty cards of a group, shared by the backoffice and the public API. */
export interface CrmServices {
  readonly contacts: ContactsService;
  readonly contactGroups: ContactGroupsService;
  readonly cards: CardsService;
}

/** The services of the product catalog of a group, shared by the backoffice, the server of a point of sale and the public API. */
export interface CatalogServices {
  readonly products: ProductsService;
  readonly categories: CategoriesService;
  readonly brands: BrandsService;
  readonly attributeGroups: AttributeGroupsService;
  readonly departments: DepartmentsService;
}

/** Collaborators of {@link createBackofficeModules}. */
export interface BackofficeDeps {
  readonly config: Config;
  readonly databases: Databases;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** The rate limit counters (the store keys use them to record a revoked key in use, and a failed exchange, once an hour). */
  readonly rateLimiter: RateLimiter;
  /** The media storage built at start-up (`createMediaStorage`); `null` or absent when it is disabled (the upload answers `503`). */
  readonly mediaStorage?: MediaStorage | null;
  /** The `fetch`, the timeout and the size limit of the calls to each provider of the integrations module (Cerved, Dojo, Satispay, TS Hospitality, the geocoding); only a test sets them (the base URLs and the keys come from the configuration). */
  readonly integrationsHttp?: IntegrationsDeps['http'];
  /** The times and the random numbers of the events streams of the servers of the points of sale; only a test sets them. */
  readonly storeStream?: { readonly timing?: Partial<StoreStreamTiming>; readonly random?: () => number };
  /** Clock in epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
}

/**
 * Composition root of the backoffice (`/v1`) modules: builds the repositories over the databases and
 * the services, controllers and routes of login and sessions, the profile, the user management, the dealer registry, the reference lists, the countries and their provinces, the settings (the price list) and the activations (the billing of the dealers), the companies, the places, the store keys of the points of sale, the media (images), the groups, the activity log monitor, the integrations module (company lookup on Cerved and the availability of the providers) and the browser error reports. The only place that
 * knows how the layers are connected.
 *
 * @param deps Configuration, databases, activity log, logger and clock.
 * @returns Routes, authentication middleware and group lookup, ready for `createApp`.
 */
export function createBackofficeModules(deps: BackofficeDeps): BackofficeModules {
  const { config, databases, activityLog, logger, rateLimiter } = deps;
  const now = deps.now ?? Date.now;
  // Several requests start the creation of the indexes of their group and do not wait for it: every guard is wrapped so that the shutdown (and a test, before it drops its databases) can wait for what is still running.
  const indexWork = createPendingWork();
  const tracked = <G extends { ensure(principal: ScopeHolder, access: GroupAccess): Promise<unknown> }>(guard: G): G => ({ ...guard, ensure: (principal: ScopeHolder, access: GroupAccess) => indexWork.track(guard.ensure(principal, access)) });
  const versionKey = Buffer.from(config.versionHmacKey.reveal(), 'base64');
  const users = createUsersRepository(databases);
  const credentials = createCredentialsRepository(databases);
  const sessions = createSessionsRepository(databases);
  // The personal tokens and the OAuth grants of the MCP surface: everything that ends the sessions of a user takes `mcpCredentials` (the one revoker of both), never one of the repositories (`test/unit/mcp-credentials-call-sites.test.ts` checks it).
  const mcpTokensRepository = createMcpTokensRepository(databases);
  const oauthGrants = createOAuthGrantsRepository(databases);
  const mcpCredentials = createMcpCredentialsRevoker(mcpTokensRepository, oauthGrants);
  const groups = createGroupsRepository(databases);
  // The access of the platform integrators ends in four ways (suspension, revocation, narrowing of the grant, partner API off): each one releases their payment holds, so no table stays blocked (step PG4). The bell is the one of the store events, created below.
  const integratorAccessHook = createTablePaymentsAccessHook({
    refs: createTablePaymentRefsRepository(databases),
    release: createHeldReleaser({ databases, groups, payments: createTablePaymentsRepository(databases), announcer: { announce: (groupId, placeId, seq) => storeEvents.announce(groupId, placeId, seq) }, eventIndexes: tracked(createStoreEventsIndexGuard(databases, logger, now)), now }),
    logger,
    now,
  });
  const dealers = createDealersRepository(databases);
  const rules = createRateLimitRules(config);

  const dpopAudit = createDpopRejectedAudit({ activityLog, rateLimiter, logger });
  const authenticate = createAuthenticate({
    sessions,
    users,
    credentials,
    groups,
    scope: { ...createDealerGroupsRepository(databases), ...createCompanyPlacesRepository(databases) },
    activityLog,
    logger,
    dpopAudit,
    apiPublicBaseUrl: config.apiPublicBaseUrl,
    now,
  });
  const settingsRepository = createSettingsRepository(databases);
  // The security policy lives in memory (30 s) so the guard costs nothing per request; the instance that serves a write updates its copy at once. `REQUEST_ORIGIN_SIGNAL=off` turns the guard (and the block) off whatever the database says.
  const securityPolicy = createSecurityPolicyProvider({ read: () => settingsRepository.readSecurityPolicy(), sustainedDefault: config.rateLimitApiSustainedMode, forceReport: config.securityPolicyForceReport === 'on', logger, now });
  const nonBrowserGuard = config.requestOriginSignal === 'on' ? createNonBrowserGuard({ activityLog, rateLimiter, logger, allowedOrigins: config.corsAllowedOrigins, policy: securityPolicy }) : undefined;
  const auth = createAuthController(
    createAuthService({ config, users, credentials, sessions, mcpTokens: mcpCredentials, groups, activityLog, dpopAudit, now }),
    { apiPublicBaseUrl: config.apiPublicBaseUrl, now },
    nonBrowserGuard,
  );
  const catalogsRepository = createCatalogsRepository(databases);
  const groupOptions = createGroupOptionsReader(catalogsRepository);
  const services = createServicesRepository(databases);
  const me = createMeController(
    createMeService({ config, users, credentials, sessions, mcpTokens: mcpCredentials, groups: createGroupSummaryRepository(databases), groupOptions, dealers, activityLog, now }),
  );
  const usersService = createUsersService({
    config,
    users,
    credentials,
    sessions,
    mcpTokens: mcpCredentials,
    directory: createGroupDirectoryRepository(databases),
    dealers,
    services,
    groupOptions,
    activityLog,
    transaction: (work) => databases.transaction(work),
    now,
  });
  const usersController = createUsersController(usersService);
  const settingsService = createSettingsService({ repository: settingsRepository, activityLog, versionKey, securityPolicy, sustainedDefault: config.rateLimitApiSustainedMode, forceReport: config.securityPolicyForceReport === 'on', partnerHook: integratorAccessHook, limits: { perMinute: config.rateLimitApiPerUser, perHour: config.rateLimitApiPerUserHour, perDay: config.rateLimitApiPerUserDay }, now });
  const dealersController = createDealersController(createDealersService({ dealers, users, usersService, priceLists: settingsService, versionKey, activityLog, now }));
  const eInvoicingAccounts = createEInvoicingAccountsController(
    createEInvoicingAccountsService({
      repository: createEInvoicingAccountsRepository(databases),
      activityLog,
      versionKey,
      credentialsRecipient: config.credentialsPublicKey === null ? null : { key: config.credentialsPublicKey, id: config.credentialsPublicKeyId! },
      now,
    }),
  );
  const managedGroups = createManagedGroupsRepository(databases, publicApiLimitsOf(config));
  // The store keys are read before the group is changed: the stock tracking is switched on only when every place has one (D-42).
  const storeKeysRepository = createStoreKeysRepository(databases);
  const productsRepository = createProductsRepository(databases);
  // The indexes of the tracked products (lots and serial numbers): created when the feature is switched on and before the reports that read them; one guard for both.
  const productTrackingIndexes = tracked(createProductTrackingIndexGuard(databases, logger, now));
  // The plain indexes on the code and the barcode of the products of every group (step LT6): started, never awaited, by the scans, the searches, the list with a search text and the creation and modification of a product.
  const productSearchIndexes = tracked(createProductSearchIndexGuard(databases, logger, now));
  const groupsService = createGroupsService({ groups: managedGroups, users, sessions, mcpTokens: mcpCredentials, activityLog, logger, stockTracking: createStockTrackingGuard({ databases, storeKeys: storeKeysRepository, products: productsRepository, indexes: productTrackingIndexes }), transaction: (work) => databases.transaction(work), now });
  const groupsController = createGroupsController(groupsService);
  const groupServices = createGroupServicesController(createGroupServicesService({ services, users }));
  const referencesRepository = createReferencesRepository(databases);
  const cardsRepository = createCardsRepository(databases);
  const companiesRepository = createCompaniesRepository(databases, catalogsRepository);
  const mediaService = createMediaService({
    repository: createMediaRepository(databases),
    storage: deps.mediaStorage ?? null,
    logger,
    activityLog,
    versionKey,
    now,
    // The company of an image: one of the group, inside the caller's perimeter, not in the trash (read from the copies, scoped like every company read).
    companyUsable: async (principal, access, companyId) =>
      (await companiesRepository.list(principal, access, { _id: companyId, trash: { $ne: true } }, { limit: 1, sort: 'name', q: null, cursor: null })).items.length === 1,
  });
  const catalogsService = createCatalogsService({
    catalogs: catalogsRepository,
    references: referencesRepository,
    activityLog,
    logger,
    newId: newElementId,
    now,
    taxDepartments: createTaxDepartments(databases),
    fidelityCards: cardsRepository,
    images: mediaService,
  });
  const lookup = createLookupController(createLookupService({ lookup: createLookupRepository(databases), users, catalogs: catalogsService }));
  const referenceService = createReferenceService(createReferenceRepository(databases));
  const reference = createReferenceController(referenceService);
  const media = createMediaController(mediaService);
  const companiesService = createCompaniesService({
    repository: companiesRepository,
    writerFor: (principal, access) => companiesPlacesWriter(principal, access, databases, { now: () => new Date(now()), versionKey }),
    images: mediaService,
    activityLog,
    newId: () => randomBytes(12).toString('hex'),
  });
  const companies = createCompaniesController(companiesService);
  const idempotency = createIdempotencyStore(databases, idempotencyBodyKey(versionKey), now);
  const onboarding = createOnboardingController(
    createOnboardingService({
      repository: createOnboardingRepository(databases, logger),
      users: usersService,
      directory: companiesRepository,
      newAccess: (principal) => issueGroupCreationAccess(principal, databases),
      writerFor: (principal, access) => groupCreationWriter(principal, access, databases, { now: () => new Date(now()), versionKey }),
      activityLog,
      transaction: (work) => databases.transaction(work),
      filesHost: config.groupFilesHost,
      now,
    }),
  );
  const storeKeysState = createStoreStateReader({ groups, databases });
  // The registry of events of the stores (step OP1) and the streams that tell their servers to read it (step OP2): the revocation of a key closes the streams of its place on every instance.
  const storeMetrics = createStoreEventsMetrics({ now });
  const storeEvents = createStoreEventsService({ databases, logger, now, metrics: storeMetrics, paymentIndexes: tracked(createTablePaymentsIndexGuard(databases, logger, now)) });
  const storeStream = createStoreStreamHub({
    repository: createStoreEventsRepository(databases),
    keys: storeKeysRepository,
    state: storeKeysState,
    rateLimiter,
    activityLog,
    logger,
    maxConnections: config.storeStreamMaxPerInstance,
    now,
    metrics: storeMetrics,
    ...deps.storeStream,
  });
  const storeMetricsReporter = createStoreEventsMetricsReporter({ metrics: storeMetrics, connections: storeStream.connections, logger, intervalMs: config.storeMetricsIntervalMs });
  // The payments of the tables of a place whose store key ends (step PG5): the gate of the holds is closed and the holds released; also what the payments of the store use.
  const storeTablePaymentsEventIndexes = tracked(createStoreEventsIndexGuard(databases, logger, now));
  const storeTablePaymentsRepository = createTablePaymentsRepository(databases);
  const storeTablePaymentsTransactions = createPaymentTransactions(databases, storeEvents);
  const storeTablePaymentsRelease = createHeldReleaser({ databases, groups, payments: storeTablePaymentsRepository, announcer: storeEvents, eventIndexes: storeTablePaymentsEventIndexes, now, transactions: storeTablePaymentsTransactions });
  const storeKeysService = createStoreKeysService({
    repository: storeKeysRepository,
    ended: createPlaceGateCloser({ groups, payments: storeTablePaymentsRepository, release: storeTablePaymentsRelease, logger, now }),
    state: storeKeysState,
    activityLog,
    channels: storeEvents,
    events: createStoreEventsRepository(databases),
    rateLimiter,
    transaction: (work) => databases.transaction(work),
    failureRule: rules.unauthenticatedPerIp,
    activationCodeTtlMinutes: config.storeActivationCodeTtlMinutes,
    now,
  });
  const authenticateStore = createAuthenticateStore({ repository: storeKeysRepository, state: storeKeysState, activityLog, channels: storeEvents, rateLimiter, logger, apiRule: rules.apiPerStore, now });
  const storeKeys = createStoreKeysController(storeKeysService, now);
  const storeContextService = createStoreContextService({
    groups: managedGroups,
    repository: createStoreContextRepository(databases),
    users,
    catalogs: catalogsService,
    readerFor: (store, access) => companiesPlacesReader(store, access, databases, { versionKey }),
    logger,
  });
  const storeContext = createStoreContextController(
    storeContextService,
    versionKey,
    createConfigurationReadAudit({ activityLog, rateLimiter, logger }),
    referenceService,
  );
  // The write service of the places of a group: the one the place service and the place port of the integrations share.
  const placeWriterFor = (principal: AuthPrincipal, access: GroupAccess) => companiesPlacesWriter(principal, access, databases, { now: () => new Date(now()), versionKey });
  const placesRepository = createPlacesRepository(databases, companiesRepository);
  const placesService = createPlacesService({
    repository: placesRepository,
    writerFor: placeWriterFor,
    readerFor: (principal, access) => companiesPlacesReader(principal, access, databases, { versionKey }),
    logger,
    activityLog,
    references: createReferencesRepository(databases),
    images: mediaService,
    storeKeys: storeKeysService,
    newId: () => newPaymentTypeId(now),
  });
  const places = createPlacesController(placesService);
  // The integrations module (Cerved, the status of the providers): the one place the core plugs it in. What it needs of the places goes through the port, which redoes the perimeter and the permission.
  const integrations = createIntegrations({
    config: integrationsConfigOf(config),
    activityLog,
    logger,
    rules,
    places: createPlaceIntegrationsPort({ groups, writerFor: placeWriterFor, activityLog }),
    idempotency,
    rateLimiter,
    ...(deps.integrationsHttp === undefined ? {} : { http: deps.integrationsHttp }),
  });
  // The product catalog of a group (steps C1, C2 and C3): what the departments, the brands, the groups of attributes, the categories and the products share.
  const productReferences = createProductReferences(databases);
  const groupLanguages = createGroupLanguages(databases);
  const catalogDeps = { references: referencesRepository, images: mediaService, languages: groupLanguages, users, activityLog, logger, versionKey, now };
  const categoryPlaces = createCategoryPlaces(databases);
  // The rule of the single place (`withSoleLocation`): the services of the departments, the brands, the categories and the products are the ones every caller uses, the server of a store included.
  const placeCounter = createPlaceCounter(databases);
  const productLinks = createProductLinks(databases);
  const productsService = withProductSearchIndexes(withSoleLocation(createProductsService({
    repository: productsRepository,
    links: productLinks,
    places: categoryPlaces,
    references: referencesRepository,
    catalogs: catalogsService,
    images: mediaService,
    languages: groupLanguages,
    users,
    activityLog,
    logger,
    versionKey,
    now,
  }), placeCounter, logger), productSearchIndexes);
  // The scan of a code (step LT5), shared by the backoffice and the server of a point of sale (step LT6).
  const productScanService = createProductScanService({ repository: withScanSearchIndexes(createProductScanRepository(databases), productSearchIndexes), directory: createGroupDirectoryRepository(databases), users, languages: groupLanguages, now });
  // The lots of a product (step LT1): the same repository and checks of the products, for the user alone, with the rule of the single place.
  const productLotsService = withSoleLocation(createProductLotsService({ repository: productsRepository, directory: createGroupDirectoryRepository(databases), links: productLinks, activityLog, versionKey, now }), placeCounter, logger);
  // The contacts of the group and their groups (step K1): shared by every place, so they take no rule of the single place.
  const contactsRepository = createContactsRepository(databases, logger);
  const contactsService = createContactsService({ repository: contactsRepository, catalogs: catalogsService, findCountry: (code) => companiesRepository.findCountry(code), activityLog, rateLimiter, deleteRule: rules.contactDeletePerUser, versionKey, now });
  const cardIndexes = tracked(createCardIndexGuard(databases, logger));
  const cardsService = createCardsService({ repository: cardsRepository, contacts: contactsRepository, catalogs: catalogsService, activityLog, databases, indexes: cardIndexes, versionKey, now });
  const contactGroupsService = createContactGroupsService({ repository: createContactGroupsRepository(databases), catalogs: catalogsService, activityLog, versionKey, now });
  // The trash page: bulk operations that call the single-item operations of the domains above.
  const trash = createTrashController(
    createTrashService({ companies: companiesService, places: placesService, users: usersService, groups: groupsService, products: productsService, contacts: contactsService, images: mediaService, activityLog }),
  );
  const activity = createActivityLogController(createActivityLogService(createActivityLogRepository(databases), now));
  const diagnostics = createDiagnosticsController(createDiagnosticsService({ repository: createDiagnosticsRepository(databases), storeKeys: storeKeysRepository }), now);
  const errorDocuments = createErrorDocumentsController(createErrorDocumentsService({ repository: createErrorDocumentsRepository(databases), dealerGroups: createDealerGroupsRepository(databases) }), now);
  const emailTemplates = createEmailTemplatesController(createEmailTemplatesService({ repository: createEmailTemplatesRepository(databases), activityLog, versionKey, now }));
  const departmentsService = withSoleLocation(createDepartmentsService({ ...catalogDeps, repository: createDepartmentsRepository(databases), catalogs: catalogsService, products: productReferences }), placeCounter, logger);
  const productDepartments = createEntityController(departmentsService);
  const brandsService = withSoleLocation(createBrandsService({ ...catalogDeps, repository: createBrandsRepository(databases), products: productReferences }), placeCounter, logger);
  const productBrands = createEntityController(brandsService);
  const categoriesService = withSoleLocation(createCategoriesService({ repository: createCategoriesRepository(databases), places: categoryPlaces, catalogs: catalogsService, products: productReferences, ...catalogDeps }), placeCounter, logger);
  const productCategories = createCategoriesController(categoriesService);
  const attributeGroupsService = createAttributeGroupsService({ repository: createAttributeGroupsRepository(databases), products: productReferences, languages: groupLanguages, users, activityLog, versionKey, now, newAttributeId: newElementId });
  // The catalog of the server of a point of sale: the same services, for a caller limited to the place of its key, and the check of the operator of its writes.
  // The lots, the serial numbers and the scan for the server of a point of sale (step LT6): the products of its catalog, the stock and the serial numbers of its own point of sale.
  const storeTracking = createStoreTrackingController(createStoreTrackingService({ repository: productsRepository, scanner: productScanService, now }));
  const storeCatalog = createStoreCatalogController(createStoreCatalogService({ products: productsService, categories: categoriesService, departments: departmentsService, brands: brandsService, attributeGroups: attributeGroupsService }));
  const operatorDeps = { context: storeContextService, audit: createOperatorAudit({ activityLog, rateLimiter, logger }) };
  const requireOperator = createRequireOperator(operatorDeps);
  // The contacts, their groups and the advanced loyalty cards of the server of a point of sale (step K5): the same services, for the group, and the operator who holds the permission `contacts`.
  const storeContactsAudit = createStoreContactsAudit({ activityLog, rateLimiter, logger, now, limits: { perOperation: config.storeCreditAlertPerOperation, perDay: config.storeCreditAlertPerDay } });
  const storeContacts = createStoreContactsController(createStoreContactsService({ contacts: contactsService, contactGroups: contactGroupsService, cards: cardsService, logger, audit: storeContactsAudit }));
  const requireContactsOperator = createRequireOperator(operatorDeps, 'contacts');
  // The sales of the server of a point of sale (step VS4a): one transaction of the group for the sale, the warehouse and the loyalty cards (the stock and the loyalty services join it); the operator is in the body, so no check of one runs before it.
  const stockIndexes = tracked(createStockIndexGuard(databases, logger));
  // The numbering of the invoices of the sales (step VS5): the same guard of the indexes for the service that holds no transaction and for the one that joins the transaction of the sale.
  const numberingIndexes = tracked(createNumberingIndexGuard(databases, logger));
  // The stock and the numbering services are stateless: one of each for every module that holds no transaction, and one builder of each for the modules that make them join their own (`nested`).
  const stockService = createStockService({ databases, indexes: stockIndexes, now });
  const stockServiceOver = (joined: Databases) => createStockService({ databases: joined, nested: true, indexes: stockIndexes, now });
  const numberingService = createNumberingService({ databases, indexes: numberingIndexes, now });
  const numberingServiceOver = (joined: Databases) => createNumberingService({ databases: joined, nested: true, indexes: numberingIndexes, now });
  // The one guard of the indexes of the `warehouse` collection, shared by the list, the reports, the inventory, the reset, the reset job and the writes of the sales and of the documents that read the movements of the legacy; no request waits for it.
  const warehouseIndexes = tracked(createWarehouseIndexGuard(databases, logger, now));
  const salesWrite = createSalesWriteService({
    databases,
    keyIndex: tracked(createSalesKeyIndexGuard(databases, logger)),
    stock: stockService,
    stockOver: stockServiceOver,
    warehouseIndexes,
    loyaltyOver: (joined) => createLoyaltyService({ databases: joined, nested: true }),
    invoiceGuard: createInvoiceGuard({ rateLimiter, activityLog, logger, limits: { perMinute: config.rateLimitStoreInvoicesPerStore, perDay: config.storeInvoiceAlertPerDay } }),
    numbering: numberingService,
    numberingOver: numberingServiceOver,
    activityLog,
    audit: storeContactsAudit,
    storeUsers: storeContextService,
    logger,
    now,
  });
  const storeSales = createStoreSalesController(salesWrite);
  // The reset of the "invoiced" state of the receipts and of the charges (step DOC9a).
  const salesInvoicing = createSalesInvoicingController(createSalesInvoicingService({ repository: createSalesRepository(databases), writer: createSalesWriteRepository(databases), activityLog, logger, now }));
  // The writes of the sales from the backoffice (step VS4b): the same service, with the user as the operator and the perimeter of his role.
  const salesAdmin = createSalesAdminController(createSalesAdminService({ writer: salesWrite, repository: createSalesRepository(databases), directory: createGroupDirectoryRepository(databases) }), now);
  // The documents written by hand (steps DOC3a and DOC3b): the preview and the writes share one preparer, so a document is judged and calculated the same way whether it is shown or saved; the writes are one transaction of the group for the number, the document and the warehouse.
  const documentsService = createDocumentsService({ repository: createDocumentsRepository(databases), queue: createDocumentsQueue(databases), operators: createSalesRepository(databases), users, indexes: tracked(createDocumentsIndexGuard(databases, logger, now)), now });
  const documentPreparer = createDocumentPreparer({
    source: createDocumentsSourceRepository(databases),
    directory: createGroupDirectoryRepository(databases),
    catalogs: catalogsService,
    numbering: numberingService,
    stock: stockService,
    users,
    now,
  });
  // What an invoice is made from (step DOC4b): the estimate it converts, the delivery notes or the sales it gathers, read in the perimeter of the user and shared by the preview and the creation.
  const documentSources = createDocumentsSources({ repository: createDocumentsRepository(databases) });
  // Sending a fiscal document again, changing an invoice and handling it by hand (step DOC4c): the document, its sale and the record of the send queue. The change of an invoice (`PUT`) goes through the same service as the resend.
  const documentsSendService = createDocumentsSendService({
    databases,
    reader: documentsService,
    sales: createDocumentsRepository(databases),
    numbering: numberingService,
    numberingOver: numberingServiceOver,
    preparer: documentPreparer,
    salesWrite,
    activityLog,
    logger,
    now,
  });
  const documentsSend = createDocumentsSendController(documentsSendService);
  // The credit notes (step DOC5), of an invoice or free: documents only, never a sale. The backoffice and the server of a point of sale (with its store key) share this service.
  const documentsCreditService = createDocumentsCreditService({
    databases,
    preparer: documentPreparer,
    repository: createDocumentsRepository(databases),
    users,
    numbering: numberingService,
    numberingOver: numberingServiceOver,
    stock: stockService,
    stockOver: stockServiceOver,
    activityLog,
    logger,
    now,
  });
  const documentsWriteService = createDocumentsWriteService({
    databases,
    preparer: documentPreparer,
    sources: documentSources,
    reader: documentsService,
    send: documentsSendService,
    credit: documentsCreditService,
    // The invoice made by hand (step DOC4a) is written by the service of the sales: it is a sale and a document.
    invoices: createDocumentsInvoiceService({ sales: salesWrite, now }),
    numbering: numberingService,
    numberingOver: numberingServiceOver,
    stock: stockService,
    stockOver: stockServiceOver,
    warehouseIndexes,
    activityLog,
    logger,
    now,
  });
  const documentsWrite = createDocumentsWriteController(documentsWriteService);
  // The tool of the deferred and summary invoices (step DOC12a): the candidates and the bulk creation, which makes each invoice through the creation of the documents.
  const deferredInvoices = createDeferredInvoicesController(
    createDeferredInvoicesService({ repository: createDeferredInvoicesRepository(databases), sales: createSalesRepository(databases), documents: documentsWriteService, logger, now }),
  );
  // The passive invoices (step DOC6): electronic invoices of the suppliers loaded by hand from the file. The supplier that is missing is created through the contacts service joined to the transaction, with its validation and its events.
  const documentsPassiveService = createDocumentsPassiveService({
    databases,
    reader: documentsService,
    contactsOver: (joined) => createContactsService({ repository: createContactsRepository(joined, logger), catalogs: catalogsService, findCountry: (code) => companiesRepository.findCountry(code), activityLog, rateLimiter, deleteRule: rules.contactDeletePerUser, versionKey, now }),
    findCountry: (code) => companiesRepository.findCountry(code),
    stock: stockService,
    stockOver: stockServiceOver,
    activityLog,
    logger,
    now,
  });
  const documentsPassive = createDocumentsPassiveController(documentsPassiveService);
  // The actions of a supplier order (step DOC8a): the export for the supplier and the load into the warehouse.
  const documentsOrder = createDocumentsOrderController(
    createDocumentsOrderService({
      databases,
      reader: documentsService,
      source: createDocumentsSourceRepository(databases),
      stock: stockService,
      stockOver: stockServiceOver,
      warehouseIndexes,
      activityLog,
      logger,
      now,
    }),
  );
  // The movements of the warehouse (step MG1): the list and the detail of every origin, the manual loads and unloads (through the stock service) and their cancellation.
  const warehouseSetupRepository = createWarehouseSetupRepository(databases);
  const warehouseDeps: WarehouseDeps = {
      databases,
      repository: createWarehouseRepository(databases),
      repositoryOver: createWarehouseRepository,
      directory: createGroupDirectoryRepository(databases),
      source: createDocumentsSourceRepository(databases),
      stock: stockService,
      stockOver: stockServiceOver,
      indexes: warehouseIndexes,
      authors: warehouseSetupRepository,
      activityLog,
      logger,
      now,
  };
  const warehouseService = createWarehouseService(warehouseDeps);
  const warehouse = createWarehouseController(warehouseService);
  // What the form of a movement needs (the rules, the points of sale of the perimeter with their storages), for whoever reads the warehouse.
  const warehouseSetup = createWarehouseSetupController(createWarehouseSetupService({ repository: warehouseSetupRepository, stock: stockService }));
  // The supply side of the warehouse (step MG7): the load prefilled from the invoice of a supplier (the preview of the passive invoices does the reading) and the proposal of what to reorder, whose order is made by the service of the documents.
  const warehouseSupply = createWarehouseSupplyController(
    createWarehouseSupplyService({
      passive: documentsPassiveService,
      documents: documentsWriteService,
      stock: stockService,
      repository: createWarehouseSupplyRepository(databases),
      directory: createGroupDirectoryRepository(databases),
      source: createDocumentsSourceRepository(databases),
      users,
      now,
    }),
  );
  // The warehouse of the server of a point of sale (step MG8): the stock and the movements of its own point of sale and the manual movements, by the same service of the movements, with the key and its operator as the caller.
  const storeWarehouse = createStoreWarehouseController(
    createStoreWarehouseService({ warehouse: warehouseService, repository: createStoreWarehouseRepository(databases), source: createDocumentsSourceRepository(databases), now }),
  );
  const requireWarehouseOperator = createRequireOperator(operatorDeps, 'warehouse');
  // The inventory sessions (step MG5) and the reset of a storage (step MG6): the two jobs that run in the background (the confirmation in blocks, the reset in blocks with a pause), taken with a lease by the executor of the process, which resumes them after a restart.
  const inventoryRepository = createInventoryRepository(databases);
  const resetRepository = createResetRepository(databases);
  const jobPointers = createJobPointers(databases, now);
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const leaseMs = config.groupJobsLeaseSeconds * 1000;
  const inventoryJob = createInventoryJob({ databases, repository: inventoryRepository, repositoryOver: createInventoryRepository, warehouse: warehouseDeps, groups, activityLog, logger, options: { ...DEFAULT_INVENTORY_JOB_OPTIONS, leaseMs, pauseMs: config.warehouseResetPauseMs, maxAttempts: config.warehouseInventoryMaxAttempts }, sleep });
  const resetJob = createResetJob({
    repository: resetRepository,
    stock: stockService,
    groups,
    inventoryActive: (principal, access, storage) => inventoryRepository.hasActive(principal, access, storage),
    warehouseIndexes,
    activityLog,
    logger,
    options: { batchSize: config.warehouseResetBatchSize, stockBatchSize: config.warehouseResetStockBatchSize, pauseMs: config.warehouseResetPauseMs, leaseMs, maxAttempts: config.warehouseInventoryMaxAttempts, cutoffMarginMs: 5000 },
    now,
    sleep,
  });
  const groupJobs = createGroupJobRunner({ pointers: jobPointers, logger, handlers: { [RESET_JOB_KIND]: resetJob, [INVENTORY_JOB_KIND]: inventoryJob.handler }, pollMs: config.groupJobsPollSeconds * 1000, maxParallel: 4, quarantineAfter: config.groupJobsQuarantineAfter, quarantineMs: config.groupJobsQuarantineSeconds * 1000, now });
  const jobControl = { add: jobPointers.add, remove: jobPointers.remove, kick: (ref: JobRef) => groupJobs.kick(ref) };
  const warehouseInventories = createInventoryController(
    createInventoryService({
      databases,
      repository: inventoryRepository,
      repositoryOver: createInventoryRepository,
      directory: createGroupDirectoryRepository(databases),
      source: createDocumentsSourceRepository(databases),
      indexes: tracked(createWarehouseInventoryIndexGuard(databases, logger, now)),
      warehouseIndexes,
      stockTracking: async (principal, access) => (await stockService.setup(principal, access)).stockTracking === true,
      resetActive: async (principal, access, storage) => (await resetRepository.findActive(principal, access, storage)) !== null,
      jobs: jobControl,
      runInline: inventoryJob.run,
      activityLog,
      logger,
      now,
    }),
  );
  const warehouseResets = createResetController(
    createResetService({
      repository: resetRepository,
      directory: createGroupDirectoryRepository(databases),
      source: createDocumentsSourceRepository(databases),
      indexes: tracked(createWarehouseResetIndexGuard(databases, logger, now)),
      warehouseIndexes,
      authors: warehouseSetupRepository,
      inventoryActive: (principal, access, storage) => inventoryRepository.hasActive(principal, access, storage),
      jobs: jobControl,
      activityLog,
      now,
    }),
  );
  // The reports of the warehouse (step MG4): the current stock with its totals, the stock at a date and the movements with their lines for printing, with their CSV exports; reads only.
  const warehouseReports = createWarehouseReportsController(
    createWarehouseReportsService({
      repository: createWarehouseReportsRepository(databases),
      directory: createGroupDirectoryRepository(databases),
      source: createDocumentsSourceRepository(databases),
      users,
      lastReset: (principal, access, storage) => resetRepository.lastCompletedAt(principal, access, storage),
      indexes: warehouseIndexes,
    }),
    now,
  );
  // The reports by lot and by serial number (step LT4): the stock by lot, the lots that expire, the serial numbers in stock and the traceability, with their CSV and XLSX; reads only.
  const lotReports = createLotReportsController(
    createLotReportsService({
      repository: createLotReportsRepository(databases),
      directory: createGroupDirectoryRepository(databases),
      users,
      names: createWarehouseReportsRepository(databases),
      indexes: warehouseIndexes,
      productIndexes: productTrackingIndexes,
      now,
    }),
    now,
  );
  // The credit notes of the server of a point of sale (step DOC5): the credit note of an invoice of its own point of sale, by the same service; the operator holds the write flag of the documents.
  const posRecordIndexes = tracked(createPosRecordIndexGuard(databases, logger, now));
  // One guard of the indexes of the table reservations for the reads of the backoffice and the writes of the stores: a group is checked once per process, not once per module.
  const tableReservationsIndexes = tracked(createTableReservationsIndexGuard(databases, logger, now));
  // The payments of the tables for the server of a point of sale (step PG5): its capability, the pending payments and the outcome it reports; the lazy expiry and the release of the holds are the ones of the partner surface.
  const storeTablePayments = createStoreTablePaymentsService({
    payments: storeTablePaymentsRepository,
    events: createStoreEventsRepository(databases),
    settler: createSettler({ payments: storeTablePaymentsRepository, transactions: storeTablePaymentsTransactions, eventIndexes: storeTablePaymentsEventIndexes, logger, now }),
    transactions: storeTablePaymentsTransactions,
    release: storeTablePaymentsRelease,
    eventIndexes: storeTablePaymentsEventIndexes,
    paymentIndexes: tracked(createTablePaymentsIndexGuard(databases, logger, now)),
    logger,
    now,
  });
  // The calendar and the appointments (the calendar module): the indexes of the events by place and start, of the operators and the expiry of the locks, created in the background once per group and process.
  const calendarIndexes = tracked(createCalendarIndexGuard(databases, logger, now));
  const storeDocuments = createStoreDocumentsController(createStoreDocumentsService({ credit: documentsCreditService, now }));
  const requireDocumentsOperator = createRequireOperator(operatorDeps, 'documents');
  const productAttributeGroups = createEntityController(attributeGroupsService);
  const countries = createCountriesController(createCountriesService({ repository: createCountriesRepository(databases, logger), activityLog, versionKey, now }));
  const tobaccos = createTobaccosController(createTobaccosService({ repository: createTobaccosRepository(databases), activityLog, now }));
  const settings = createSettingsController(settingsService);
  const home = createHomeController(createHomeService(createHomeRepository(databases)));
  const activationsRepository = createActivationsRepository(databases);
  const activations = createActivationsController(createActivationsService({ repository: activationsRepository, priceLists: settingsService, activityLog, now }));
  // The accounts of the fLite app (the fLite module): the documents of the legacy fLite server's database; the dealers' names are read as the billing reads them; the provinces are the areas of the country of the platform.
  const flite = createFliteController(
    createFliteService({
      repository: createFliteRepository(databases),
      dealers: activationsRepository,
      provinces: createProvinceReader((code) => createCountriesRepository(databases, logger).findByCode(code)),
      pepper: config.flitePasswordPepper,
      activityLog,
      versionKey,
      now,
    }),
  );
  const apiKeys = createApiKeysController(createApiKeysService({ repository: createApiKeysRepository(databases, publicApiLimitsOf(config)), groups: managedGroups, activityLog, now }));
  // The workbook of the catalog (step C6): the import builds the services of the catalog again over its transaction, so it takes the collaborators, not the instances.
  const catalogXlsx = createCatalogXlsxController(createCatalogXlsxService({ databases, catalogs: catalogsService, images: mediaService, users, activityLog, logger, versionKey, now }));
  // The workbooks of the contacts and of the advanced loyalty cards (step K3): they write through the services of the contacts and of the cards, built again over the transaction of the import.
  const contactsXlsx = createCatalogXlsxController(createContactsXlsxService({ databases, catalogs: catalogsService, findCountry: (code) => companiesRepository.findCountry(code), rateLimiter, deleteRule: rules.contactDeletePerUser, versionKey, activityLog, logger, now }));
  const cardsXlsx = createCatalogXlsxController(createCardsXlsxService({ databases, catalogs: catalogsService, indexes: cardIndexes, versionKey, activityLog, logger, now }));
  // The synchronization of the national tobacco price list into the products of a group (step C7).
  const tobaccoSync = createTobaccoSyncController(createTobaccoSyncService({ databases, catalogs: catalogsService, activityLog, logger, now }));
  const clientErrors = createClientErrorsController(createClientErrorsService({ activityLog, logger, now }));
  // The statistics service is reached only when it is configured (the URL, the signing key and its id come together: see `loadConfig`); without it the statistics routes answer `503`.
  const statsClient =
    config.statsServiceUrl === null
      ? null
      : createStatsClient({
          baseUrl: config.statsServiceUrl,
          timeoutMs: config.statsRequestTimeoutMs,
          signer: createStatsTokenSigner({ privateKey: createPrivateKey(config.statsTokenPrivateKey!.reveal()), keyId: config.statsTokenKeyId!, now }),
          logger,
        });
  const scopeDeps = { ...createDealerGroupsRepository(databases), ...createCompanyPlacesRepository(databases) };
  // The same service answers the sessions of `/v1` and the tokens of `/mcp`: the perimeter, the limits and the slots are one.
  const crmRepository = createCrmRepository(databases);
  const crmIndexes = tracked(createCrmIndexGuard(databases, logger));
  const statsService = createStatsService({ client: statsClient, users, indexes: tracked(createStatsIndexGuard(databases, logger)), revalidate: createStatsRevalidate({ sessions, mcpTokens: mcpTokensRepository, oauthGrants, policy: securityPolicy, users, credentials, groups, managedGroups, scope: scopeDeps, now }), now });
  const mcpTokensController = createMcpTokensController(createMcpTokensService({ config, tokens: mcpTokensRepository, sessions, users, credentials, policy: securityPolicy, activityLog, now }));
  // The OAuth 2.1 server of the MCP surface (step ST13): only when `BACKOFFICE_PUBLIC_URL` is configured; otherwise `/oauth` and the discovery documents answer 404 and `/mcp` takes the personal tokens alone.
  const oauthClients = createOAuthClientsRepository(databases);
  const mcpOAuth =
    config.mcpOAuth === null
      ? null
      : createMcpOAuth({ config: { ...config, mcpOAuth: config.mcpOAuth }, clients: oauthClients, requests: createOAuthRequestsRepository(databases), grants: oauthGrants, sessions, revoker: mcpCredentials, users, credentials, groups, scope: scopeDeps, policy: securityPolicy, activityLog, rateLimiter, rules, logger, now });
  const oauthGrantsController = createOAuthGrantsController(createOAuthGrantsService({ grants: oauthGrants, activityLog, now }));
  const mcpPlaces = createMcpPlacesReader(databases);
  const mcp: McpModule = {
    authenticate: createAuthenticateMcp({ tokens: mcpTokensRepository, revoker: mcpCredentials, users, credentials, groups, scope: scopeDeps, policy: securityPolicy, activityLog, rateLimiter, logger, now, ...(mcpOAuth === null ? {} : { oauth: mcpOAuth.authenticate }) }),
    handle: createMcpHandler({
      tools: createMcpTools({ stats: statsService, places: mcpPlaces, groups, trends: createCustomerTrends({ stats: statsService, groups: managedGroups, repository: crmRepository, places: mcpPlaces, logger }), logger }),
      logger,
      rateLimiter,
      statsRule: rules.statsPerUser,
      trendsRules: [rules.mcpTrendsPerUser, rules.mcpTrendsPerUserDaily],
      onExceeded: createRateLimitAudit(activityLog),
      languageOf: async (userId) => mcpLanguageOf((await users.findById(userId))?.user.language),
      timeoutMs: config.statsRequestTimeoutMs,
      now,
      ...(mcpOAuth === null ? {} : { challenge: mcpOAuth.challenge }),
    }),
  };
  // The platform integrators (step PG1): the repositories are the ones the partner surface reads (`createPartnerModule`), the hook is the one the payment holds of the next step will release with.
  const integratorsRepository = createIntegratorsRepository(databases);
  const integratorTokens = createIntegratorTokensRepository(databases);
  const integratorGrants = createIntegratorGrantsRepository(databases);
  const passwordRecheck = createPasswordRecheck({ users, credentials, activityLog, pepper: config.legacyPasswordPepper });
  const integratorsService = createIntegratorsService({ repository: integratorsRepository, tokens: integratorTokens, passwordRecheck, hook: integratorAccessHook, activityLog, now });
  const integratorGrantsService = createIntegratorGrantsService({ grants: integratorGrants, integrators: integratorsRepository, places: createGrantPlaces(databases, now), passwordRecheck, hook: integratorAccessHook, activityLog, now });
  // The QR codes of the tables (step PG2): the key of a place, the fixed codes, the reprint of a table and what the till reads; the events of the registry tell the till when they change.
  const tableQrService = createTableQrService({
    config: config.tableQr,
    keys: createTableQrKeysRepository(databases),
    places: createTableQrPlaceReader(databases),
    events: createTableQrEvents({ databases, indexes: tracked(createStoreEventsIndexGuard(databases, logger, now)), announcer: storeEvents, logger, now }),
    passwordRecheck,
    activityLog,
    logger,
    now,
  });
  const tableQr = createTableQrController(tableQrService);
  return {
    routes: [...createAuthRoutes(auth, rules), ...createMcpTokensRoutes(mcpTokensController, rules), ...createOAuthGrantsRoutes(oauthGrantsController), ...(mcpOAuth === null ? [] : mcpOAuth.routes), ...createMeRoutes(me, rules), ...createUsersRoutes(usersController, rules), ...createDealersRoutes(dealersController, rules), ...createReferenceRoutes(reference), ...createCompaniesRoutes(companies, idempotency, rules), ...createPlacesRoutes(places, idempotency, rules), ...createStoreKeysRoutes(storeKeys, rules), ...createStoreContextRoutes(storeContext), ...createApiKeysRoutes(apiKeys, rules), ...createMediaRoutes(media, rules, () => mediaService.available), ...createGroupsRoutes(groupsController, rules), ...createOnboardingRoutes(onboarding, idempotency, rules),
      ...createCatalogRoutes(catalogsService, CATALOGS),
      ...createGroupServicesRoutes(groupServices),
      ...createLookupRoutes(lookup),
      // The search of the data of the search box (step RD1): the data of one group and what is held across groups, each type by the permissions of the caller, with the rules of its own list.
      ...createSearchRoutes(
        createSearchController(
          createSearchService({
            products: withGlobalSearchIndexes(createProductsSearchRepository(databases), productSearchIndexes),
            contacts: createContactsSearchRepository(databases),
            cards: createCardsSearchRepository(databases),
            holders: contactsRepository,
            companies: companiesRepository,
            places: placesRepository,
            users: createUsersSearchRepository(databases),
            userReader: users,
            groups: createGroupsSearchRepository(databases),
            dealers: createDealersSearchRepository(databases),
          }),
        ),
        rules,
      ),
      ...createActivityLogRoutes(activity),
      ...createDiagnosticsRoutes(diagnostics, rules),
      ...createDocumentsRoutes(createDocumentsController(documentsService, now), rules),
      ...createDocumentsPreviewRoutes(createDocumentsPreviewController(createDocumentsPreviewService({ preparer: documentPreparer, credit: documentsCreditService, sources: documentSources, numbering: numberingService, now })), rules),
      ...createDocumentsWriteRoutes(documentsWrite, idempotency, rules),
      ...createDeferredInvoicesRoutes(deferredInvoices, idempotency, rules),
      ...createDocumentsPassiveRoutes(documentsPassive, idempotency),
      ...createDocumentsOrderRoutes(documentsOrder, idempotency),
      ...createWarehouseReportsRoutes(warehouseReports, rules),
      ...createLotReportsRoutes(lotReports, rules),
      ...createWarehouseRoutes(warehouse, idempotency, rules),
      ...createWarehouseSetupRoutes(warehouseSetup),
      ...createWarehouseSupplyRoutes(warehouseSupply, idempotency, rules),
      ...createInventoryRoutes(warehouseInventories, idempotency, rules),
      ...createResetRoutes(warehouseResets, idempotency),
      ...createDocumentsSendRoutes(documentsSend),
      ...createErrorDocumentsRoutes(errorDocuments, rules),
      ...createEmailTemplatesRoutes(emailTemplates, idempotency),
      ...createProductDepartmentsRoutes(productDepartments, idempotency, rules),
      ...createProductBrandsRoutes(productBrands, idempotency, rules),
      ...createProductCategoriesRoutes(productCategories, idempotency, rules),
      // The scan of a code, before the products' own routes (`/products/scan` is not a product id).
      ...createProductScanRoutes(createProductScanController(productScanService)),
      ...createProductsRoutes(createProductsController(productsService), idempotency),
      ...createProductLotsRoutes(createProductLotsController(productLotsService), idempotency),
      ...createContactsRoutes(createContactsController(contactsService), idempotency),
      ...createCardsRoutes(createCardsController(cardsService), idempotency),
      // The sales of the group, read only (step V1): the legacy point of sale writes them.
      ...createSalesRoutes(createSalesController(createSalesService({ repository: createSalesRepository(databases), users, indexes: tracked(createSalesIndexGuard(databases, logger)) }), now), now, rules),
      ...createSalesAdminRoutes(salesAdmin, idempotency, now),
      ...createSalesInvoicingRoutes(salesInvoicing, rules),
      // The state of the tables (step TV2): the open bills of the point of sale, read only, and the cleaning of the bills of one place.
      ...createTableStatesRoutes(createTableStatesController(createTableStatesService({ repository: createTableStatesRepository(databases), activityLog })), rules),
      // The rooms log (read only): the legacy log of the operations on the tables, its list and its CSV export.
      ...createRoomsLogRoutes(createRoomsLogController(createRoomsLogService({ repository: createRoomsLogRepository(databases) }), now), rules),
      // The orders of the integrations (step OI), read only.
      ...createIntegrationOrdersRoutes(createIntegrationOrdersController(createIntegrationOrdersService({ repository: createIntegrationOrdersRepository(databases), users, events: createStoreEventsRepository(databases), now }))),
      // The calendar and the appointments of the places: events, bookings, the options of a place and the free slots; the bookings are checked again in a transaction.
      ...createCalendarRoutes(createCalendarController(createCalendarService({ databases, repository: createCalendarRepository(databases), bind: createCalendarRepository, users, indexes: calendarIndexes, activityLog, versionKey, now })), rules, idempotency),
      // The table reservations (step PT): the reservations of the point of sale and of the booking providers, read only.
      ...createTableReservationsRoutes(createTableReservationsController(createTableReservationsService({ repository: createTableReservationsRepository(databases), indexes: tableReservationsIndexes, events: createStoreEventsRepository(databases) }))),
      // The statistics (step ST4): the proxy to the statistics service and the UM elevation of the session.
      ...createStatsRoutes(
        createStatsController(statsService, logger),
        createStatsUmController(createStatsUmService({ users, sessions, activityLog, rateLimiter, failureRule: rules.statsUmFailuresPerUserDaily, ttlMinutes: config.statsUmTtlMinutes, now })),
        rules,
      ),
      // The CRM (step ST13b): the customers of a group, computed on demand by the statistics service through the same guard, slots and caps as the statistics.
      ...createCrmRoutes(createCrmController(createCrmService({ stats: statsService, groups: managedGroups, tagging: createCrmTagging(crmRepository), earned: createEarnedWriter({ repository: crmRepository, indexes: crmIndexes, logger, now }), activityLog, logger }), logger), rules),
      // The tags, the saved segments and the manual tagging of the CRM (step ST13c).
      ...createCrmDefinitionsRoutes(
        createCrmDefinitionsController(
          createCrmDefinitionsService({ repository: crmRepository, indexes: crmIndexes, stats: statsService, groups: managedGroups, activityLog, logger, versionKey, now }),
          createCrmAssignmentsService({ repository: crmRepository, indexes: crmIndexes, stats: statsService, groups: managedGroups, activityLog, logger, now }),
          logger,
        ),
        rules,
        idempotency,
      ),
      ...createContactGroupsRoutes(createContactGroupsController(contactGroupsService), idempotency),
      ...createProductAttributeGroupsRoutes(productAttributeGroups, idempotency),
      ...createStoreCatalogRoutes(storeCatalog, idempotency, requireOperator, rules.storeCatalogWritePerStore),
      ...createStoreTrackingRoutes(storeTracking),
      ...createStoreContactsRoutes(storeContacts, idempotency, requireContactsOperator, rules.storeCatalogWritePerStore),
      ...createStoreSalesRoutes(storeSales, rules.storeSalesWritePerStore),
      ...createStoreDocumentsRoutes(storeDocuments, requireDocumentsOperator, rules.storeSalesWritePerStore),
      ...createStoreWarehouseRoutes(storeWarehouse, idempotency, requireWarehouseOperator, rules.storeWarehouseWritePerStore),
      // The state of the tables of the server of a point of sale (step TV3): the bill of a table, its recovery and its deletion; the operator is passed through (no `X-Operator-Id`), and the group needs no feature.
      ...createStoreTableStatesRoutes(createStoreTableStatesController(createStoreTableStatesService({ databases, indexes: tracked(createTableStatesIndexGuard(databases, logger, now)), now, logger })), rules.storeTableStatesWritePerStore),
      // The closures, cash shifts and work shifts of the points of sale and the report of the meal vouchers (step DOC10a): read only for the backoffice, and written by the server of a point of sale with its key, which creates the unique indexes of the keys of its requests.
      ...createPosRecordsRoutes(createPosRecordsController(createPosRecordsService({ repository: createPosRecordsRepository(databases), indexes: posRecordIndexes }), now), rules),
      ...createTicketsRoutes(createTicketsController(createTicketsService(createTicketsRepository(databases)))),
      // The report "receipts and invoices" of a month (step DOC11a), calculated by the server from the closures, the receipts and the documents; read only.
      ...createReceiptsInvoicesRoutes(createReceiptsInvoicesController(createReceiptsInvoicesService({ repository: createReceiptsInvoicesRepository(databases) })), rules),
      ...createStorePosRecordsRoutes(createStorePosRecordsController(createStorePosRecordsService({ databases, indexes: posRecordIndexes, activityLog, logger, storeUsers: storeContextService, now })), rules.storeSalesWritePerStore),
      // The orders of the integrations of the server of a point of sale (step OI): read, create or replace, take in charge and delete the orders of its place.
      ...createStoreIntegrationOrdersRoutes(createStoreIntegrationOrdersController(createStoreIntegrationOrdersService({ databases, indexes: tracked(createIntegrationOrdersIndexGuard(databases, logger, now)), now })), rules.storeIntegrationOrdersWritePerStore),
      // The table reservations of the server of a point of sale (step PT2): write, read and delete by `timestampId`; no operator, no feature, a write budget of its own.
      ...createStoreTableReservationsRoutes(createStoreTableReservationsController(createStoreTableReservationsService({ databases, indexes: tableReservationsIndexes, now })), rules.storeTableReservationsWritePerStore),
      // The payments of the tables for the server of a point of sale (step PG5): capability, pending payments, one payment and its outcome; no operator, no feature, a write budget of its own.
      ...createStoreTablePaymentsRoutes(createStoreTablePaymentsController(storeTablePayments), rules.storeTablePaymentsWritePerStore),
      // The registry of events of the server of a point of sale (step OP1): read the numbered events with the current state of their resources, and read and confirm the position; no budget of its own. The stream that tells it when to read (step OP2) has one per key.
      ...createStoreEventsRoutes(createStoreEventsController(storeEvents, storeStream), rules.storeStreamPerStore),
      ...createTobaccosRoutes(tobaccos, rules, idempotency),
      ...createCatalogXlsxRoutes(catalogXlsx, idempotency),
      ...createWorkbookRoutes({ exportSegment: CONTACTS_EXPORT_SEGMENT, importSegment: CONTACTS_IMPORT_SEGMENT, bucket: 'contacts', read: 'contacts:export', write: 'contacts:import', exportsPerHour: 5 }, contactsXlsx, idempotency),
      ...createWorkbookRoutes({ exportSegment: CARDS_EXPORT_SEGMENT, importSegment: CARDS_IMPORT_SEGMENT, bucket: 'fidelity-cards', read: 'fidelityCards:export', write: 'fidelityCards:import' }, cardsXlsx, idempotency),
      ...createTobaccoSyncRoutes(tobaccoSync, idempotency),
      ...createCountriesRoutes(countries, rules),
      ...createSettingsRoutes(settings, rules),
      ...createEInvoicingAccountsRoutes(eInvoicingAccounts, rules),
      ...createActivationsRoutes(activations, rules),
      // The counters of the home page: the size of the perimeter of the PSA and the dealers, and of one group.
      ...createHomeRoutes(home, rules),
      // The accounts of the fLite app: list, count, detail, creation and modification, for the PSA and the dealers.
      ...createFliteRoutes(flite, rules, idempotency),
      ...createTrashRoutes(trash, rules, groups, createCrossGroupAuditor({ activityLog, now })),
      ...integrations.routes,
      // The platform integrators of the partner API (step PG1): the registry of the PSA and the grants of a group.
      ...createIntegratorsRoutes(createIntegratorsController(integratorsService), rules),
      ...createIntegratorGrantsRoutes(createIntegratorGrantsController(integratorGrantsService), rules),
      ...createTableQrRoutes(tableQr, rules),
      ...createStoreTableQrRoutes(tableQr),
      ...createClientErrorsRoutes(clientErrors, rules),
    ],
    authenticate,
    authenticateStore,
    groups,
    nonBrowserGuard,
    securityPolicy,
    warmUp: async () => {
      if (statsClient !== null) {
        await statsService.warmCatalog().catch((error: unknown) => logger.warn('the semantic layer and the guides of the statistics could not be read at start', { errorName: String((error as { name?: unknown }).name) }));
      }
    },
    mcp,
    oauth: mcpOAuth === null ? undefined : mcpOAuth.oauth,
    catalog: { products: productsService, categories: categoriesService, brands: brandsService, attributeGroups: attributeGroupsService, departments: departmentsService },
    crm: { contacts: contactsService, contactGroups: contactGroupsService, cards: cardsService },
    jobs: groupJobs,
    storeStream,
    storeMetrics: storeMetricsReporter,
    indexWork,
  };
}

/** Everything the partner API (`/partner/v1`) needs. */
export interface PartnerApiDeps {
  readonly config: Config;
  readonly databases: Databases;
  readonly activityLog: ActivityLog;
  readonly rateLimiter: RateLimiter;
  /** The application logger. */
  readonly logger: Logger;
  /** Clock in epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
}

/**
 * Wires the partner API for the platform integrators (`/partner/v1`): the token endpoint, the authentication, `GET /me`. The repositories are the ones of the registry on `/v1`, read again by every request.
 *
 * @param deps Configuration, databases, activity log, rate limiter and clock.
 * @returns The module `createApp` mounts.
 */
export function createPartnerModule(deps: PartnerApiDeps): PartnerModule {
  const { config, databases, activityLog, rateLimiter, logger } = deps;
  const now = deps.now ?? Date.now;
  const rules = createRateLimitRules(config);
  const integrators = createIntegratorsRepository(databases);
  const tokens = createIntegratorTokensRepository(databases);
  const grants = createIntegratorGrantsRepository(databases);
  const groups = createPartnerGroups(databases);
  const places = createGrantPlaces(databases, now);
  // The resolution of the codes of the tables (step PG2): the grant is read again on every request, the key and the place too.
  const tableQrResolver = createTableQrResolver({
    config: config.tableQr,
    keys: createTableQrKeysRepository(databases),
    places: createTableQrPlaceReader(databases),
    grant: createGrantResolver({ integrators, grants, groups, places, rateLimiter, perGroupPerMinute: config.rateLimitPartnerGroupPerMinute }),
    groups: createGroupsRepository(databases),
    rateLimiter,
    logger,
    missesPerIntegrator: config.rateLimitPartnerCodeMissPerIntegrator,
    missesPerKid: config.rateLimitPartnerCodeMissPerKid,
  });
  const tableQrResolution = createTableQrResolutionController(tableQrResolver);
  // The read of the bill of a table (step PG3): the very resolver above, the store presence the orders of the public API use, the currency of the company of the bill.
  const channelFor = createChannelReader({ state: createStoreStateReader({ groups: createGroupsRepository(databases), databases }), keys: createStoreKeysRepository(databases), events: createStoreEventsRepository(databases), now });
  const store = createStoreReadiness(channelFor);
  const tableBillReader = createTableBillReader(databases);
  const paymentsRepository = createTablePaymentsRepository(databases);
  const partnerGrant = createGrantResolver({ integrators, grants, groups, places, rateLimiter, perGroupPerMinute: config.rateLimitPartnerGroupPerMinute });
  const settingsRepository = createSettingsRepository(databases);
  const tablePayments = createTablePaymentsService({
    databases,
    resolver: tableQrResolver,
    reader: tableBillReader,
    grant: partnerGrant,
    groups: createGroupsRepository(databases),
    integrators,
    payments: paymentsRepository,
    refs: createTablePaymentRefsRepository(databases),
    store,
    announcer: createStoreEventsService({ databases, logger, now }),
    paymentIndexes: createTablePaymentsIndexGuard(databases, logger, now),
    eventIndexes: createStoreEventsIndexGuard(databases, logger, now),
    limiter: rateLimiter,
    integratorPlaceBudget: { bucket: rules.tablePaymentsPerIntegratorPlace.bucket, limit: config.rateLimitTablePaymentsPerIntegratorPlace },
    placeBudget: { bucket: rules.tablePaymentsPerPlace.bucket, limit: config.rateLimitTablePaymentsPerPlace },
    maxAmountCents: config.tablePaymentsMaxAmountCents,
    // The kill switch is read from the database, never from the copy in memory (up to 30 s old on another instance): a hold or a confirmation is born only while the switch is on, at the moment it is decided.
    partnerApiEnabled: async () => securityPolicyOf(await settingsRepository.readSecurityPolicy(), config.rateLimitApiSustainedMode, config.securityPolicyForceReport === 'on').partnerApi === 'enabled',
    logger,
    now,
  });
  const tableBills = createTableBillsController(createTableBillsService({ resolver: tableQrResolver, reader: tableBillReader, currency: (holder, access, companyId) => readCompanyCurrency(holder, access, databases, companyId), store, ledger: tablePayments.ledgerFacts }));
  const tablePaymentsRoutes = createPartnerTablePaymentsRoutes(createTablePaymentsController(tablePayments), createIdempotencyStore(databases, idempotencyBodyKey(Buffer.from(config.versionHmacKey.reveal(), 'base64')), now), rules.tablePaymentsWritePerIntegrator, rules.tablePaymentsReadPerIntegrator);
  return {
    token: createPartnerTokenEndpoint({ integrators, tokens, rateLimiter, perIntegrator: rules.partnerTokenPerIntegrator, tokenUrl: partnerTokenUrlOf(config.apiPublicBaseUrl), activityLog, apiPublicBaseUrl: config.apiPublicBaseUrl, now }),
    routes: createPartnerRoutes(createPartnerMe({ integrators, grants, groups, places }), [...createPartnerTableQrRoutes(tableQrResolution, rules.tablePaymentsReadPerIntegrator), ...createPartnerTableBillsRoutes(tableBills, rules.tablePaymentsReadPerIntegrator), ...tablePaymentsRoutes]),
    authenticate: createAuthenticateIntegrator({ integrators, tokens, rateLimiter, activityLog, apiPublicBaseUrl: config.apiPublicBaseUrl, defaults: { perMinute: config.partnerApiDefaultRateLimitPerMinute, perDay: config.partnerApiDefaultDailyQuota }, now }),
  };
}

/** Everything the public API (`/public/v1`) needs, wired over real repositories. */
export interface PublicApiModules {
  /** Routes to mount on `/public/v1`. */
  readonly routes: readonly RouteDefinition[];
  /** `X-Api-Key` authentication of the public surface, with the per-key rate limit and the daily quota. */
  readonly authenticate: RequestHandler;
  /** The usage meter: the server starts it with the process and stops it (which writes what is left) before the database is closed. */
  readonly meter: UsageMeter;
  /** The creation of the indexes the orders of the public API depend on, which may still be running: the server waits for it before it closes the database. */
  readonly indexWork: Pick<PendingWork, 'idle'>;
}

/** Collaborators of {@link createPublicApiModules}. */
export interface PublicApiDeps {
  readonly config: Config;
  readonly databases: Databases;
  readonly activityLog: ActivityLog;
  readonly logger: Logger;
  /** The rate limit counters (the per-key limit and the daily quota use them). */
  readonly rateLimiter: RateLimiter;
  /** The services of the product catalog, from {@link createBackofficeModules}: the public API goes through the same rules as the backoffice. */
  readonly catalog: CatalogServices;
  /** The services of the contacts, their groups and the advanced cards, from {@link createBackofficeModules}: the public API goes through the same rules as the backoffice. */
  readonly crm: CrmServices;
  /** Clock in epoch milliseconds; defaults to `Date.now`. */
  readonly now?: () => number;
}

/**
 * Composition root of the public API: the API key authentication (with the usage meter), the reads of places, companies and the group catalogs, the product catalog (reads and writes), the contacts with their groups and the advanced loyalty cards (reads and writes), and their routes.
 *
 * @param deps Configuration, databases, activity log, logger, counters and clock.
 * @returns Routes, authentication and meter, ready for `createApp` and the server.
 */
export function createPublicApiModules(deps: PublicApiDeps): PublicApiModules {
  const { config, databases, activityLog, logger, rateLimiter } = deps;
  const now = deps.now ?? Date.now;
  const keys = createApiKeysRepository(databases, publicApiLimitsOf(config));
  const meter = createUsageMeter({ repository: keys, logger, flushIntervalMs: config.publicApiUsageFlushSeconds * 1000 });
  const groups = createManagedGroupsRepository(databases, publicApiLimitsOf(config));
  const controller = createPublicController(createPublicService({ repository: createPublicRepository(databases), groups, rateLimiter }));
  const catalog = createPublicCatalogController(createPublicCatalogService({ ...deps.catalog, callers: createApiKeyCallers(databases) }));
  const publicContacts = createPublicContactsController(createPublicContactsService({ contacts: deps.crm.contacts, contactGroups: deps.crm.contactGroups }));
  const publicCards = createPublicFidelityCardsController(createPublicFidelityCardsService({ cards: deps.crm.cards }));
  const publicSales = createPublicSalesController(createPublicSalesService({ repository: createPublicSalesRepository(databases), callers: createApiKeyCallers(databases) }));
  const rules = createRateLimitRules(config);
  const indexWork = createPendingWork();
  const tracked = (guard: KeyIndexGuard): KeyIndexGuard => ({ ensure: (principal, access) => indexWork.track(guard.ensure(principal, access)) });
  const storeEvents = createStoreEventsService({ databases, logger, now });
  const publicOrders = createPublicOrdersController(
    createPublicOrdersService({
      databases,
      callers: createApiKeyCallers(databases),
      catalog: createOrderingCatalogRepository(databases),
      orders: createPublicOrdersRepository(databases),
      state: createStoreStateReader({ groups: createGroupsRepository(databases), databases }),
      keys: createStoreKeysRepository(databases),
      events: createStoreEventsRepository(databases),
      announcer: storeEvents,
      orderIndexes: tracked(createPublicOrdersIndexGuard(databases, logger, now)),
      eventIndexes: tracked(createStoreEventsIndexGuard(databases, logger, now)),
      limiter: rateLimiter,
      placeBudget: rules.publicOrdersPerPlace,
      keyPlaceBudget: rules.publicOrdersPerKeyPlace,
      now,
    }),
  );
  const publicReservations = createPublicReservationsController(
    createPublicReservationsService({
      databases,
      callers: createApiKeyCallers(databases),
      places: createReservationPlaceReader(databases),
      reservations: createPublicReservationsRepository(databases),
      state: createStoreStateReader({ groups: createGroupsRepository(databases), databases }),
      keys: createStoreKeysRepository(databases),
      events: createStoreEventsRepository(databases),
      announcer: storeEvents,
      reservationIndexes: tracked(createPublicReservationsIndexGuard(databases, logger, now)),
      eventIndexes: tracked(createStoreEventsIndexGuard(databases, logger, now)),
      limiter: rateLimiter,
      placeBudget: rules.publicReservationsPerPlace,
      keyPlaceBudget: rules.publicReservationsPerKeyPlace,
      now,
    }),
  );
  const idempotency = createIdempotencyStore(databases, idempotencyBodyKey(Buffer.from(config.versionHmacKey.reveal(), 'base64')), now);
  // One budget of writes per key for the whole public API: the catalog, the contacts and the cards share it.
  const writeLimit = rules.publicCatalogWritePerKey;
  return { routes: [...createPublicRoutes(controller), ...createPublicCatalogRoutes(catalog, idempotency, writeLimit), ...createPublicContactsRoutes(publicContacts, idempotency, writeLimit), ...createPublicOrdersRoutes(publicOrders, idempotency, rules.publicOrdersWritePerKey), ...createPublicReservationsRoutes(publicReservations, idempotency, rules.publicReservationsWritePerKey), ...createPublicFidelityCardsRoutes(publicCards, idempotency, writeLimit), ...createPublicSalesRoutes(publicSales)], authenticate: createAuthenticateApiKey({ repository: keys, rateLimiter, activityLog, logger, meter, now }), meter, indexWork };
}

/**
 * Picks the settings of the integrations module out of the platform configuration, one field at a time, so the module never receives the rest of it (database URIs, HMAC keys).
 *
 * @param config The configuration of the platform.
 * @returns A new object with exactly the fields of {@link IntegrationsConfig}.
 */
export function integrationsConfigOf(config: Config): IntegrationsConfig {
  return {
    cervedApiKey: config.cervedApiKey,
    cervedBaseUrl: config.cervedBaseUrl,
    dojoBaseUrl: config.dojoBaseUrl,
    dojoResellerId: config.dojoResellerId,
    dojoSoftwareHouseId: config.dojoSoftwareHouseId,
    dojoApiVersion: config.dojoApiVersion,
    satispayAuthBaseUrl: config.satispayAuthBaseUrl,
    satispayPublicKey: config.satispayPublicKey,
    tshAuthBaseUrl: config.tshAuthBaseUrl,
    tshApiBaseUrl: config.tshApiBaseUrl,
    tshTestAuthBaseUrl: config.tshTestAuthBaseUrl,
    tshTestApiBaseUrl: config.tshTestApiBaseUrl,
    googleMapsApiKey: config.googleMapsApiKey,
    geocodingBaseUrl: config.geocodingBaseUrl,
    geocodingDailyLimit: config.geocodingDailyLimit,
  };
}
