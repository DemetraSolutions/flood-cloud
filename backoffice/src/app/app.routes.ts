import { DOCUMENT_KINDS } from './features/documents/documents.types';
import { warehouseRoutes } from './features/warehouse/warehouse-routes';
import { consentEntry } from './features/oauth-consent/consent-entry';
import { CanMatchFn, Routes } from '@angular/router';
import {
  anonymousOnly,
  anyPermission,
  authenticated,
  feature,
  groupLanding,
  passwordChangeAllowed,
  permission,
  role,
  companiesLanding,
  placesLanding,
  trashLanding,
  usersLanding,
} from './core/auth/guards';
import { Shell } from './core/layout/shell';
import { POS_KINDS } from './features/pos-records/pos-records.types';
import { RECEIPT_KINDS } from './features/sales/receipts/receipts-query';
import { FAMILIES, FAMILY_ORDER, ProductFamily } from './features/products/product.types';
import { confirmLeaveGuard } from './shared/util/leave-confirmation';

/**
 * Creation and detail of users under a path prefix (the group area and the platform area; the
 * one list of users is a separate route). Each route carries its full path so that the route
 * parameters reach the pages as inputs without depending on parameter inheritance.
 */
function userRoutes(prefix: string, canMatch: CanMatchFn[]): Routes {
  return [
    {
      path: `${prefix}/new`,
      canMatch: [...canMatch, permission('users:create')],
      title: 'USERS.FORM.NEW_TITLE',
      loadComponent: () => import('./features/users/user-form').then((m) => m.UserForm),
    },
    {
      path: `${prefix}/:userId`,
      canMatch,
      title: 'USERS.FORM.EDIT_TITLE',
      loadComponent: () => import('./features/users/user-form').then((m) => m.UserForm),
    },
  ];
}

/** List, creation and detail of dealers (PSA only). */
const dealerRoutes: Routes = [
  {
    path: 'dealers',
    canMatch: [role('PSA'), permission('dealers:read')],
    title: 'DEALERS.TITLE',
    loadComponent: () => import('./features/dealers/dealers-list').then((m) => m.DealersList),
  },
  {
    path: 'dealers/new',
    canMatch: [
      role('PSA'),
      permission('dealers:read'),
      permission('dealers:create'),
      permission('users:create'),
    ],
    title: 'DEALERS.FORM.NEW_TITLE',
    loadComponent: () => import('./features/dealers/dealer-form').then((m) => m.DealerForm),
  },
  {
    path: 'dealers/:dealerId',
    canMatch: [role('PSA'), permission('dealers:read')],
    title: 'DEALERS.FORM.EDIT_TITLE',
    loadComponent: () => import('./features/dealers/dealer-form').then((m) => m.DealerForm),
  },
];

/** The catalog pages of the group record, lazy-loaded one by one. */
const catalogRoutes: Routes = [
  {
    path: 'price-lists',
    title: 'GROUP_SETTINGS.SECTION.PRICE_LISTS',
    loadComponent: () =>
      import('./features/groups/catalogs/price-lists-page').then((m) => m.PriceListsPage),
  },
  {
    path: 'taxes',
    title: 'GROUP_SETTINGS.SECTION.TAXES',
    loadComponent: () => import('./features/groups/catalogs/taxes-page').then((m) => m.TaxesPage),
  },
  {
    path: 'currencies',
    title: 'GROUP_SETTINGS.SECTION.CURRENCIES',
    loadComponent: () =>
      import('./features/groups/catalogs/currencies-page').then((m) => m.CurrenciesPage),
  },
  {
    path: 'measure-units',
    title: 'GROUP_SETTINGS.SECTION.MEASURE_UNITS',
    loadComponent: () =>
      import('./features/groups/catalogs/measure-units-page').then((m) => m.MeasureUnitsPage),
  },
  {
    path: 'warehouse-rules',
    title: 'GROUP_SETTINGS.SECTION.WAREHOUSE_RULES',
    loadComponent: () =>
      import('./features/groups/catalogs/warehouse-rules-page').then((m) => m.WarehouseRulesPage),
  },
  {
    path: 'fidelity-card-rules',
    title: 'GROUP_SETTINGS.SECTION.FIDELITY_CARD_RULES',
    loadComponent: () =>
      import('./features/groups/catalogs/fidelity-card-rules-page').then(
        (m) => m.FidelityCardRulesPage,
      ),
  },
];

/**
 * Fidelity, product favorites and promotions of the group (`groups/:groupId/…`, outside the
 * record of the group: company and store administrators reach them too). Fidelity needs
 * `fidelity:read`, favorites and promotions `products:read`; the server checks the group against
 * the perimeter of the user. Each route carries its full path so that the group reaches the page
 * as an input.
 */
const groupCatalogRoutes: Routes = [
  {
    path: 'groups/:groupId/fidelity/cards',
    canMatch: [permission('fidelity:read')],
    title: 'FIDELITY_CARDS.TITLE',
    loadComponent: () =>
      import('./features/fidelity-cards/fidelity-card-list').then((m) => m.FidelityCardList),
  },
  {
    path: 'groups/:groupId/fidelity/cards/new',
    canMatch: [permission('fidelity:update')],
    canDeactivate: [confirmLeaveGuard],
    title: 'FIDELITY_CARDS.FORM.NEW_TITLE',
    loadComponent: () =>
      import('./features/fidelity-cards/fidelity-card-page').then((m) => m.FidelityCardPage),
  },
  {
    path: 'groups/:groupId/fidelity/cards/:cardId',
    canMatch: [permission('fidelity:read')],
    canDeactivate: [confirmLeaveGuard],
    title: 'FIDELITY_CARDS.FORM.EDIT_TITLE',
    loadComponent: () =>
      import('./features/fidelity-cards/fidelity-card-page').then((m) => m.FidelityCardPage),
  },
  {
    path: 'groups/:groupId/fidelity/card-types',
    canMatch: [permission('fidelity:read')],
    title: 'CATALOG.CARD_TYPES.TITLE',
    loadComponent: () =>
      import('./features/groups/catalogs/card-types-page').then((m) => m.CardTypesPage),
  },
  {
    path: 'groups/:groupId/fidelity/points-collections',
    canMatch: [permission('fidelity:read')],
    title: 'CATALOG.POINTS_COLLECTIONS.TITLE',
    loadComponent: () =>
      import('./features/groups/catalogs/points-collections-page').then(
        (m) => m.PointsCollectionsPage,
      ),
  },
  {
    path: 'groups/:groupId/fidelity/prize-catalogues',
    canMatch: [permission('fidelity:read')],
    title: 'CATALOG.PRIZE_CATALOGUES.TITLE',
    loadComponent: () =>
      import('./features/groups/catalogs/prize-catalogues-page').then((m) => m.PrizeCataloguesPage),
  },
  {
    path: 'groups/:groupId/product-favorites',
    canMatch: [permission('products:read')],
    title: 'CATALOG.PRODUCT_FAVORITES.TITLE',
    loadComponent: () =>
      import('./features/groups/catalogs/product-favorites-page').then(
        (m) => m.ProductFavoritesPage,
      ),
  },
  {
    path: 'groups/:groupId/promotions',
    canMatch: [permission('products:read')],
    title: 'CATALOG.PROMOTIONS.TITLE',
    loadComponent: () =>
      import('./features/groups/catalogs/promotions-page').then((m) => m.PromotionsPage),
  },
];

/** The tabs of the company page, as child routes (the general tab is the default one). */
const companyTabs: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'COMPANIES.SECTION.GENERAL',
    loadComponent: () =>
      import('./features/companies/company-general').then((m) => m.CompanyGeneral),
  },
  {
    path: 'e-invoicing',
    title: 'COMPANIES.SECTION.E_INVOICING',
    loadComponent: () =>
      import('./features/companies/company-e-invoicing').then((m) => m.CompanyEInvoicing),
  },
  {
    path: 'invoice-numbering',
    title: 'COMPANIES.SECTION.INVOICE_NUMBERING',
    loadComponent: () =>
      import('./features/companies/company-numbering').then((m) => m.CompanyNumbering),
  },
  {
    path: 'bank-accounts',
    title: 'COMPANIES.SECTION.BANK_ACCOUNTS',
    loadComponent: () => import('./features/companies/company-banks').then((m) => m.CompanyBanks),
  },
  {
    path: 'meal-vouchers',
    title: 'COMPANIES.SECTION.MEAL_VOUCHERS',
    loadComponent: () =>
      import('./features/companies/company-meal-vouchers').then((m) => m.CompanyMealVouchers),
  },
  {
    path: 'customer-app',
    title: 'COMPANIES.SECTION.CUSTOMER_APP',
    loadComponent: () =>
      import('./features/companies/company-customer-app').then((m) => m.CompanyCustomerApp),
  },
  {
    path: 'media',
    title: 'COMPANIES.SECTION.MEDIA',
    loadComponent: () => import('./features/companies/company-media').then((m) => m.CompanyMedia),
  },
];

/**
 * Companies of a group: the list, the page of a new company (general tab only) and the page of
 * a company with its tabs as child routes. Leaving a page with unsaved changes asks for
 * confirmation. Each route carries its full path so that the parameters reach the pages as
 * inputs; the server checks the group and the company against the perimeter of the user.
 */
const companyRoutes: Routes = [
  // The companies of every group in the scope of a PSA or dealer (no working group).
  {
    path: 'companies',
    canMatch: [role('PSA', 'D'), permission('companies:read'), companiesLanding],
    title: 'COMPANIES.TITLE',
    data: { scope: 'all' },
    loadComponent: () => import('./features/companies/companies-list').then((m) => m.CompaniesList),
  },
  {
    path: 'groups/:groupId/companies',
    canMatch: [permission('companies:read')],
    title: 'COMPANIES.TITLE',
    loadComponent: () => import('./features/companies/companies-list').then((m) => m.CompaniesList),
  },
  {
    path: 'groups/:groupId/companies/new',
    canMatch: [permission('companies:read'), permission('companies:create')],
    canDeactivate: [confirmLeaveGuard],
    loadComponent: () => import('./features/companies/company-page').then((m) => m.CompanyPage),
    children: [companyTabs[0]],
  },
  {
    path: 'groups/:groupId/companies/:companyId',
    canMatch: [permission('companies:read')],
    canDeactivate: [confirmLeaveGuard],
    loadComponent: () => import('./features/companies/company-page').then((m) => m.CompanyPage),
    children: companyTabs,
  },
];

/**
 * E-mail templates of a group (`doc/Tasks.md` step T2): list, page of a new template and page of
 * one. They need `places:read` (changing, `places:update`, is checked by the page and the server)
 * and the `email` feature of the group (the module that is off lands on the "feature disabled"
 * page). Leaving a page with unsaved changes asks for confirmation.
 */
const emailTemplateRoutes: Routes = [
  {
    path: 'groups/:groupId/email-templates',
    canMatch: [permission('places:read'), feature('email')],
    title: 'EMAIL_TEMPLATES.TITLE',
    loadComponent: () =>
      import('./features/email-templates/email-templates-list').then((m) => m.EmailTemplatesList),
  },
  {
    path: 'groups/:groupId/email-templates/new',
    canMatch: [permission('places:update'), feature('email')],
    canDeactivate: [confirmLeaveGuard],
    title: 'EMAIL_TEMPLATES.FORM.NEW_TITLE',
    loadComponent: () =>
      import('./features/email-templates/email-template-page').then((m) => m.EmailTemplatePage),
  },
  {
    path: 'groups/:groupId/email-templates/:templateId',
    canMatch: [permission('places:read'), feature('email')],
    canDeactivate: [confirmLeaveGuard],
    title: 'EMAIL_TEMPLATES.FORM.EDIT_TITLE',
    loadComponent: () =>
      import('./features/email-templates/email-template-page').then((m) => m.EmailTemplatePage),
  },
];

/**
 * The media library of a group: the grid of the images and the page of one. Both need
 * `products:read` or `companies:read` (changing, `products:update` or `companies:update`, and
 * deleting for good, `media:delete`, are checked by the pages and the server).
 */
const mediaRoutes: Routes = [
  {
    path: 'groups/:groupId/media',
    canMatch: [anyPermission('products:read', 'companies:read')],
    title: 'MEDIA.TITLE',
    loadComponent: () => import('./features/media/media-page').then((m) => m.MediaPage),
  },
  {
    path: 'groups/:groupId/media/:imageId',
    canMatch: [anyPermission('products:read', 'companies:read')],
    title: 'MEDIA.DETAIL.TITLE',
    loadComponent: () => import('./features/media/media-detail').then((m) => m.MediaDetail),
  },
];

/**
 * Departments, brands and attribute groups of the products of a group (`doc/Tasks.md` step C1).
 * Reading needs `products:read`, writing (`products:update`) is checked by the pages and the
 * server; the departments also need the `cash` feature of the group. The departments and the
 * brands share the list and the page (the kind is route data). Leaving a page with unsaved
 * changes asks for confirmation.
 */
function catalogItemRoutes(
  kind: 'departments' | 'brands',
  segment: string,
  text: string,
  guards: CanMatchFn[],
): Routes {
  const data = { kind };
  const page = () =>
    import('./features/product-catalog/catalog-item-page').then((m) => m.CatalogItemPage);
  return [
    {
      path: `groups/:groupId/${segment}`,
      canMatch: [permission('products:read'), ...guards],
      title: `PRODUCT_CATALOG.${text}.TITLE`,
      data,
      loadComponent: () =>
        import('./features/product-catalog/catalog-list').then((m) => m.CatalogList),
    },
    {
      path: `groups/:groupId/${segment}/new`,
      canMatch: [permission('products:update'), ...guards],
      canDeactivate: [confirmLeaveGuard],
      title: `PRODUCT_CATALOG.${text}.FORM.NEW_TITLE`,
      data,
      loadComponent: page,
    },
    {
      path: `groups/:groupId/${segment}/:itemId`,
      canMatch: [permission('products:read'), ...guards],
      canDeactivate: [confirmLeaveGuard],
      title: `PRODUCT_CATALOG.${text}.FORM.EDIT_TITLE`,
      data,
      loadComponent: page,
    },
  ];
}

const productCatalogRoutes: Routes = [
  {
    path: 'groups/:groupId/tools/tobacco-sync',
    canMatch: [permission('tobaccos:sync'), feature('tobaccosGamesMonopoly')],
    title: 'TOBACCO_SYNC.TITLE',
    loadComponent: () =>
      import('./features/tobacco-sync/tobacco-sync-page').then((m) => m.TobaccoSyncPage),
  },
  {
    path: 'groups/:groupId/tools/catalog-import-export',
    canMatch: [permission('products:read')],
    title: 'CATALOG_XLSX.TITLE',
    loadComponent: () =>
      import('./features/catalog-xlsx/catalog-xlsx-page').then((m) => m.CatalogXlsxPage),
  },
  {
    // The same page as the catalog: the `tool` data (bound to its input) says which workbook (K3).
    path: 'groups/:groupId/tools/contacts-import-export',
    canMatch: [permission('contacts:export')],
    title: 'CONTACTS_XLSX.TITLE',
    data: { tool: 'contacts' },
    loadComponent: () =>
      import('./features/catalog-xlsx/catalog-xlsx-page').then((m) => m.CatalogXlsxPage),
  },
  {
    // The legacy "Strumenti > Fatture riepilogative": the sources to invoice, by company and customer (DOC12b).
    path: 'groups/:groupId/tools/deferred-invoices',
    canMatch: [permission('documents:read')],
    title: 'DEFERRED_INVOICES.TITLE',
    loadComponent: () =>
      import('./features/deferred-invoices/deferred-invoices-page').then((m) => m.DeferredInvoicesPage),
  },
  {
    path: 'groups/:groupId/tools/fidelity-cards-import-export',
    canMatch: [permission('fidelityCards:export')],
    title: 'CARDS_XLSX.TITLE',
    data: { tool: 'cards' },
    loadComponent: () =>
      import('./features/catalog-xlsx/catalog-xlsx-page').then((m) => m.CatalogXlsxPage),
  },
  {
    path: 'groups/:groupId/product-categories',
    canMatch: [permission('products:read')],
    title: 'PRODUCT_CATEGORIES.TITLE',
    loadComponent: () =>
      import('./features/product-categories/category-list').then((m) => m.CategoryList),
  },
  {
    path: 'groups/:groupId/product-categories/new',
    canMatch: [permission('products:update')],
    canDeactivate: [confirmLeaveGuard],
    title: 'PRODUCT_CATEGORIES.FORM.NEW_TITLE',
    loadComponent: () =>
      import('./features/product-categories/category-page').then((m) => m.CategoryPage),
  },
  {
    path: 'groups/:groupId/product-categories/:categoryId',
    canMatch: [permission('products:read')],
    canDeactivate: [confirmLeaveGuard],
    title: 'PRODUCT_CATEGORIES.FORM.EDIT_TITLE',
    loadComponent: () =>
      import('./features/product-categories/category-page').then((m) => m.CategoryPage),
  },
  ...catalogItemRoutes('departments', 'product-departments', 'DEPARTMENTS', [feature('cash')]),
  ...catalogItemRoutes('brands', 'product-brands', 'BRANDS', []),
  {
    path: 'groups/:groupId/product-attribute-groups',
    canMatch: [permission('products:read')],
    title: 'PRODUCT_CATALOG.ATTRIBUTES.TITLE',
    loadComponent: () =>
      import('./features/product-catalog/attribute-groups-page').then((m) => m.AttributeGroupsPage),
  },
];

/**
 * The products of a group, one section for each family (products, services, modifiers, tobacco,
 * games and monopoly): the list, the page of a new product and the page of a product share their
 * components and differ by the family (route data). Reading needs `products:read`, writing
 * (`products:update`) is checked by the pages and the server; a family that needs a feature of the
 * group (services, variants, tobacco) is guarded by it. Leaving a page with unsaved changes asks
 * for confirmation.
 */
function productFamilyRoutes(family: ProductFamily): Routes {
  const { segment, text, feature: required } = FAMILIES[family];
  const guards: CanMatchFn[] = required === null ? [] : [feature(required)];
  const data = { family };
  const page = () => import('./features/products/product-page').then((m) => m.ProductPage);
  return [
    {
      path: `groups/:groupId/${segment}`,
      canMatch: [permission('products:read'), ...guards],
      title: `PRODUCTS.FAMILY.${text}.TITLE`,
      data,
      loadComponent: () => import('./features/products/product-list').then((m) => m.ProductList),
    },
    {
      path: `groups/:groupId/${segment}/new`,
      canMatch: [permission('products:update'), ...guards],
      canDeactivate: [confirmLeaveGuard],
      title: `PRODUCTS.FAMILY.${text}.NEW_TITLE`,
      data,
      loadComponent: page,
    },
    {
      path: `groups/:groupId/${segment}/:productId`,
      canMatch: [permission('products:read'), ...guards],
      canDeactivate: [confirmLeaveGuard],
      title: `PRODUCTS.FAMILY.${text}.EDIT_TITLE`,
      data,
      loadComponent: page,
    },
  ];
}

const productRoutes: Routes = FAMILY_ORDER.flatMap((family) => productFamilyRoutes(family));

/**
 * The contacts of a group and their groups of contacts (`doc/Tasks.md` step K2): the list with its
 * tabs, the page of a new contact and the page of a contact, and the same three for the groups of
 * contacts. Reading needs `contacts:read`, creating `contacts:write`; the other writes are checked
 * by the pages and the server. Leaving a page with unsaved changes asks for confirmation.
 */
const contactRoutes: Routes = [
  {
    path: 'groups/:groupId/contacts',
    canMatch: [permission('contacts:read')],
    title: 'CONTACTS.TITLE',
    loadComponent: () => import('./features/contacts/contact-list').then((m) => m.ContactList),
  },
  {
    path: 'groups/:groupId/contacts/new',
    canMatch: [permission('contacts:write')],
    canDeactivate: [confirmLeaveGuard],
    title: 'CONTACTS.FORM.NEW_TITLE',
    loadComponent: () => import('./features/contacts/contact-page').then((m) => m.ContactPage),
  },
  {
    path: 'groups/:groupId/contacts/:contactId',
    canMatch: [permission('contacts:read')],
    canDeactivate: [confirmLeaveGuard],
    title: 'CONTACTS.FORM.EDIT_TITLE',
    loadComponent: () => import('./features/contacts/contact-page').then((m) => m.ContactPage),
  },
  {
    path: 'groups/:groupId/contact-groups',
    canMatch: [permission('contacts:read')],
    title: 'CONTACT_GROUPS.TITLE',
    loadComponent: () =>
      import('./features/contact-groups/contact-group-list').then((m) => m.ContactGroupList),
  },
  {
    path: 'groups/:groupId/contact-groups/new',
    canMatch: [permission('contacts:write')],
    canDeactivate: [confirmLeaveGuard],
    title: 'CONTACT_GROUPS.FORM.NEW_TITLE',
    loadComponent: () =>
      import('./features/contact-groups/contact-group-page').then((m) => m.ContactGroupPage),
  },
  {
    path: 'groups/:groupId/contact-groups/:contactGroupId',
    canMatch: [permission('contacts:read')],
    canDeactivate: [confirmLeaveGuard],
    title: 'CONTACT_GROUPS.FORM.EDIT_TITLE',
    loadComponent: () =>
      import('./features/contact-groups/contact-group-page').then((m) => m.ContactGroupPage),
  },
];

/**
 * The sales of a group, read only (`doc/Tasks.md` step V1): the page of one sale, opened from the
 * purchases tab of a contact. It needs `sales:read`; the server checks the group and the
 * perimeter (a sale out of it is a `404`).
 */
const saleRoutes: Routes = [
  {
    path: 'groups/:groupId/sales/:saleId',
    canMatch: [permission('sales:read')],
    title: 'SALES.PAGE_TITLE',
    loadComponent: () => import('./features/sales/sale-page').then((m) => m.SalePage),
  },
];

/**
 * The documents of a group (`doc/Tasks.md` step DOC7): one list and one detail page for each type
 * (invoices, credit notes, delivery notes, estimates, proforma invoices, customer and supplier
 * orders, passive invoices), all with `documents:read`; the writes are checked by the page (and by
 * the server) with `documents:write`. The type is route data, never a parameter of the URL.
 */
const documentRoutes: Routes = DOCUMENT_KINDS.flatMap((kind) => [
  {
    path: `groups/:groupId/documents/${kind.slug}`,
    canMatch: [permission('documents:read')],
    title: `DOCUMENTS.KIND.${kind.key}.TITLE`,
    data: { kind: kind.slug },
    loadComponent: () => import('./features/documents/documents-list').then((m) => m.DocumentsList),
  },
  // The editor (step DOC8b): every type but the passive invoice, which is registered from an uploaded file.
  ...(kind.type === 'passive-invoice'
    ? []
    : [
        {
          path: `groups/:groupId/documents/${kind.slug}/new`,
          canMatch: [permission('documents:write')],
          canDeactivate: [confirmLeaveGuard],
          title: 'DOCUMENTS.EDITOR.NEW_PAGE_TITLE',
          data: { kind: kind.slug },
          loadComponent: () => import('./features/documents/editor/document-editor').then((m) => m.DocumentEditor),
        },
        {
          path: `groups/:groupId/documents/${kind.slug}/:documentId/edit`,
          canMatch: [permission('documents:write')],
          canDeactivate: [confirmLeaveGuard],
          title: 'DOCUMENTS.EDITOR.EDIT_PAGE_TITLE',
          data: { kind: kind.slug },
          loadComponent: () => import('./features/documents/editor/document-editor').then((m) => m.DocumentEditor),
        },
      ]),
  {
    path: `groups/:groupId/documents/${kind.slug}/:documentId`,
    canMatch: [permission('documents:read')],
    title: 'DOCUMENTS.DETAIL_PAGE_TITLE',
    data: { kind: kind.slug },
    loadComponent: () =>
      import('./features/documents/document-detail').then((m) => m.DocumentDetailPage),
  },
]);

/**
 * The receipts and the charges of a group (`doc/Tasks.md` step DOC9b), the two sales lists of the
 * Documents menu: they read the sales, so they need `sales:read` (the reset of "invoiced" and the
 * summary invoice are checked by the page, and by the server, with `documents:write`). The kind
 * of sale is route data, never a parameter of the URL.
 */
const receiptRoutes: Routes = (['receipt', 'charge'] as const).map((kind) => ({
  path: `groups/:groupId/documents/${RECEIPT_KINDS[kind].slug}`,
  canMatch: [permission('sales:read')],
  title: RECEIPT_KINDS[kind].titleKey,
  data: { kind },
  loadComponent: () => import('./features/sales/receipts/receipts-list').then((m) => m.ReceiptsList),
}));

/**
 * The closures, the cash shifts, the work shifts and the meal vouchers of a group
 * (`doc/Tasks.md` step DOC10b), read only: the points of sale write them. They are pages of the
 * Documents menu and need `documents:read`. The kind of list is route data, never a parameter of
 * the URL; the work shifts have no detail page.
 */
const posRecordRoutes: Routes = [
  ...(['closures', 'shifts', 'workshifts'] as const).map((kind) => ({
    path: `groups/:groupId/documents/${POS_KINDS[kind].slug}`,
    canMatch: [permission('documents:read')],
    title: POS_KINDS[kind].titleKey,
    data: { kind },
    loadComponent: () => import('./features/pos-records/pos-list').then((m) => m.PosList),
  })),
  {
    path: 'groups/:groupId/documents/closures/:recordId',
    canMatch: [permission('documents:read')],
    title: 'POS.CLOSURES.DETAIL_PAGE_TITLE',
    loadComponent: () => import('./features/pos-records/closure-detail').then((m) => m.ClosureDetailPage),
  },
  {
    path: 'groups/:groupId/documents/shifts/:recordId',
    canMatch: [permission('documents:read')],
    title: 'POS.SHIFTS.DETAIL_PAGE_TITLE',
    loadComponent: () => import('./features/pos-records/shift-detail').then((m) => m.ShiftDetailPage),
  },
  {
    path: 'groups/:groupId/documents/tickets',
    canMatch: [permission('documents:read')],
    title: 'POS.TICKETS.TITLE',
    loadComponent: () => import('./features/pos-records/tickets-page').then((m) => m.TicketsPage),
  },
  {
    path: 'groups/:groupId/documents/receipts-invoices',
    canMatch: [permission('documents:read')],
    title: 'RECEIPTS_INVOICES.TITLE',
    loadComponent: () => import('./features/receipts-invoices/receipts-invoices-page').then((m) => m.ReceiptsInvoicesPage),
  },
];

/**
 * The table reservations of a group (`doc/Tasks.md` step PT), read only: the list and the detail
 * of one reservation. They need `tableReservations:read` and the group's `rooms` feature (the
 * server checks the group, the perimeter of the user and the feature as well).
 */
const tableReservationRoutes: Routes = [
  {
    path: 'groups/:groupId/table-reservations',
    canMatch: [permission('tableReservations:read'), feature('rooms')],
    title: 'TABLE_RESERVATIONS.TITLE',
    loadComponent: () =>
      import('./features/table-reservations/table-reservations-list').then(
        (m) => m.TableReservationsList,
      ),
  },
  {
    path: 'groups/:groupId/table-reservations/:reservationId',
    canMatch: [permission('tableReservations:read'), feature('rooms')],
    title: 'TABLE_RESERVATIONS.DETAIL.TITLE',
    loadComponent: () =>
      import('./features/table-reservations/table-reservation-detail').then(
        (m) => m.TableReservationDetailPage,
      ),
  },
];

/**
 * The calendar and the appointments of a point of sale (`doc/Tasks.md` step CAL): the calendar
 * and the print sheet of an appointment. They need `calendar:read` and the group's `appointments`
 * feature (the server checks the group, the perimeter of the user, the feature and, for the
 * writes, `calendar:write` as well).
 */
const calendarRoutes: Routes = [
  {
    path: 'groups/:groupId/calendar',
    canMatch: [permission('calendar:read'), feature('appointments')],
    title: 'CALENDAR.TITLE',
    loadComponent: () => import('./features/calendar/calendar-page').then((m) => m.CalendarPage),
  },
  {
    path: 'groups/:groupId/calendar/print/:eventId',
    canMatch: [permission('calendar:read'), feature('appointments')],
    title: 'CALENDAR.PRINT.TITLE',
    loadComponent: () => import('./features/calendar/calendar-print').then((m) => m.CalendarPrint),
  },
];

/**
 * The prints of barcodes: the code and the price tag of a product (they need `products:read`), the
 * two labels of a lot (internal and GS1-128: they need `products:read` and the group's
 * `stockTracking` feature) and the code of a user, in a group or in the platform area (they need
 * `users:read`). Nothing is written: the pages only read what they print.
 */
const barcodePrintRoutes: Routes = [
  {
    path: 'groups/:groupId/print/product-code',
    canMatch: [permission('products:read')],
    title: 'BARCODE_PRINT.TITLE.PRODUCT_CODE',
    data: { kind: 'product-code' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
  {
    path: 'groups/:groupId/print/product-label/:productId',
    canMatch: [permission('products:read')],
    title: 'BARCODE_PRINT.TITLE.PRODUCT_LABEL',
    data: { kind: 'product-label' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
  {
    path: 'groups/:groupId/print/lot-code/:productId/:lotId',
    canMatch: [permission('products:read'), feature('stockTracking')],
    title: 'BARCODE_PRINT.TITLE.LOT_CODE',
    data: { kind: 'lot-code' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
  {
    path: 'groups/:groupId/print/lot-gs1/:productId/:lotId',
    canMatch: [permission('products:read'), feature('stockTracking')],
    title: 'BARCODE_PRINT.TITLE.LOT_GS1',
    data: { kind: 'lot-gs1' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
  {
    path: 'groups/:groupId/print/user-code/:userId',
    canMatch: [permission('users:read')],
    title: 'BARCODE_PRINT.TITLE.USER_CODE',
    data: { kind: 'user-code' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
  {
    path: 'platform/print/user-code/:userId',
    canMatch: [role('PSA'), permission('users:read')],
    title: 'BARCODE_PRINT.TITLE.USER_CODE',
    data: { kind: 'user-code' },
    loadComponent: () => import('./features/barcode-print/barcode-print').then((m) => m.BarcodePrint),
  },
];

/**
 * The open checks of the tables of a group (`doc/Tasks.md` step TV4), read only: the list and the
 * detail of one check. They need `tableStates:read` and the group's `rooms` feature (the server
 * checks the group, the perimeter of the user and the feature as well).
 */
const tableStateRoutes: Routes = [
  {
    path: 'groups/:groupId/table-states',
    canMatch: [permission('tableStates:read'), feature('rooms')],
    title: 'TABLE_STATES.TITLE',
    loadComponent: () =>
      import('./features/table-states/table-states-list').then((m) => m.TableStatesList),
  },
  {
    path: 'groups/:groupId/table-states/:tableStateId',
    canMatch: [permission('tableStates:read'), feature('rooms')],
    title: 'TABLE_STATES.DETAIL.TITLE',
    loadComponent: () =>
      import('./features/table-states/table-state-detail').then((m) => m.TableStateDetailPage),
  },
];

/**
 * The rooms log of a group, read only (what the operators did at the tables): the list and its
 * CSV export. It needs `roomsLog:read` and the group's `rooms` feature (the server checks the
 * group, the perimeter of the user and the feature as well).
 */
const roomsLogRoutes: Routes = [
  {
    path: 'groups/:groupId/rooms-log',
    canMatch: [permission('roomsLog:read'), feature('rooms')],
    title: 'ROOMS_LOG.TITLE',
    loadComponent: () => import('./features/rooms-log/rooms-log-list').then((m) => m.RoomsLogList),
  },
];

/**
 * The orders the integrations sent to the points of sale of a group (`doc/Tasks.md` step OI),
 * read only: the list and the detail of one order. They need `integrationOrders:read` and no
 * feature of the group (the server checks the group and the perimeter of the user as well).
 */
const integrationOrderRoutes: Routes = [
  {
    path: 'groups/:groupId/integration-orders',
    canMatch: [permission('integrationOrders:read')],
    title: 'INTEGRATION_ORDERS.TITLE',
    loadComponent: () =>
      import('./features/integration-orders/integration-orders-list').then(
        (m) => m.IntegrationOrdersList,
      ),
  },
  {
    path: 'groups/:groupId/integration-orders/:orderId',
    canMatch: [permission('integrationOrders:read')],
    title: 'INTEGRATION_ORDERS.DETAIL.TITLE',
    loadComponent: () =>
      import('./features/integration-orders/integration-order-detail').then(
        (m) => m.IntegrationOrderDetailPage,
      ),
  },
];

/**
 * The CRM of a group (`doc/Tasks.md` step ST13b): a shell with the shared filters (period and
 * stores) and an outlet for the pages: the overview (the first one), the directory of the
 * customers with the card of one customer, the tags and the saved segments (their forms need
 * `crm:manage`), and the upcoming birthdays. It needs `crm:read`; the birthdays also need
 * `contacts:read` (the server answers `403` otherwise). The server checks the
 * group and the perimeter of the user.
 */
const crmRoutes: Routes = [
  {
    path: 'groups/:groupId/crm',
    canMatch: [permission('crm:read')],
    loadComponent: () => import('./features/crm/crm-shell').then((m) => m.CrmShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'CRM.OVERVIEW.TITLE',
        loadComponent: () => import('./features/crm/crm-overview').then((m) => m.CrmOverview),
      },
      {
        path: 'customers',
        pathMatch: 'full',
        title: 'CRM.CUSTOMERS.TITLE',
        loadComponent: () => import('./features/crm/crm-customers').then((m) => m.CrmCustomers),
      },
      {
        path: 'customers/:customerId',
        title: 'CRM.CARD.TITLE',
        loadComponent: () => import('./features/crm/crm-card').then((m) => m.CrmCard),
      },
      {
        path: 'tags',
        pathMatch: 'full',
        title: 'CRM.TAGS.TITLE',
        loadComponent: () => import('./features/crm/crm-tags').then((m) => m.CrmTags),
      },
      {
        path: 'tags/new',
        canMatch: [permission('crm:manage')],
        title: 'CRM.TAGS.NEW',
        loadComponent: () => import('./features/crm/crm-tag-form').then((m) => m.CrmTagForm),
      },
      {
        path: 'tags/:tagId',
        canMatch: [permission('crm:manage')],
        title: 'CRM.TAGS.EDIT',
        loadComponent: () => import('./features/crm/crm-tag-form').then((m) => m.CrmTagForm),
      },
      {
        path: 'segments',
        pathMatch: 'full',
        title: 'CRM.SEGMENTS.TITLE',
        loadComponent: () => import('./features/crm/crm-segments').then((m) => m.CrmSegments),
      },
      {
        path: 'segments/new',
        canMatch: [permission('crm:manage')],
        title: 'CRM.SEGMENTS.NEW',
        loadComponent: () =>
          import('./features/crm/crm-segment-form').then((m) => m.CrmSegmentForm),
      },
      {
        path: 'segments/:segmentId',
        canMatch: [permission('crm:manage')],
        title: 'CRM.SEGMENTS.EDIT',
        loadComponent: () =>
          import('./features/crm/crm-segment-form').then((m) => m.CrmSegmentForm),
      },
      {
        path: 'birthdays',
        canMatch: [permission('contacts:read')],
        title: 'CRM.BIRTHDAYS.TITLE',
        loadComponent: () => import('./features/crm/crm-birthdays').then((m) => m.CrmBirthdays),
      },
    ],
  },
];

/**
 * The statistics of a group (`doc/Tasks.md` steps ST5a and ST6): a shell with the shared filters
 * and an outlet for the pages: the dashboard (the first one, and the home of group administrators),
 * the sales, the payments, the devices, the channels, the time slots, the categories and products, the operators, the customers, the advanced report, the comparison of two perimeters and (with the tobaccos, games and monopoly module) that module's page. It needs `stats:read`; the server checks the group and the perimeter of the user.
 */
const statsRoutes: Routes = [
  {
    path: 'groups/:groupId/stats',
    canMatch: [permission('stats:read')],
    loadComponent: () => import('./features/stats/stats-shell').then((m) => m.StatsShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'STATS.DASHBOARD.TITLE',
        loadComponent: () =>
          import('./features/stats/dashboard/dashboard').then((m) => m.Dashboard),
      },
      {
        path: 'sales',
        title: 'STATS.SALES.TITLE',
        loadComponent: () => import('./features/stats/sales/sales').then((m) => m.Sales),
      },
      {
        path: 'payments',
        title: 'STATS.PAYMENTS.TITLE',
        loadComponent: () => import('./features/stats/payments/payments').then((m) => m.Payments),
      },
      {
        path: 'devices',
        title: 'STATS.DEVICES.TITLE',
        loadComponent: () => import('./features/stats/devices/devices').then((m) => m.Devices),
      },
      {
        path: 'channels',
        title: 'STATS.CHANNELS.TITLE',
        loadComponent: () => import('./features/stats/channels/channels').then((m) => m.Channels),
      },
      {
        path: 'time-slots',
        title: 'STATS.TIME_SLOTS.TITLE',
        loadComponent: () =>
          import('./features/stats/time-slots/time-slots').then((m) => m.TimeSlots),
      },
      {
        path: 'categories',
        title: 'STATS.CATEGORIES.TITLE',
        loadComponent: () =>
          import('./features/stats/categories/categories').then((m) => m.Categories),
      },
      {
        path: 'operators',
        title: 'STATS.OPERATORS.TITLE',
        loadComponent: () =>
          import('./features/stats/operators/operators').then((m) => m.Operators),
      },
      {
        path: 'customers',
        title: 'STATS.CUSTOMERS.TITLE',
        loadComponent: () =>
          import('./features/stats/customers/customers').then((m) => m.Customers),
      },
      {
        path: 'advanced-report',
        title: 'STATS.ADVANCED.TITLE',
        loadComponent: () =>
          import('./features/stats/advanced-report/advanced-report').then((m) => m.AdvancedReport),
      },
      {
        path: 'compare',
        title: 'STATS.COMPARE.TITLE',
        loadComponent: () => import('./features/stats/compare/compare').then((m) => m.Compare),
      },
      {
        // Only for the groups with the module: the others land on "feature disabled".
        path: 'tgm',
        canMatch: [feature('tobaccosGamesMonopoly')],
        title: 'STATS.TGM.TITLE',
        loadComponent: () => import('./features/stats/tgm/tgm').then((m) => m.Tgm),
      },
    ],
  },
];

/**
 * Trash of a group (`groups/:groupId/trash`): one page with a tab per kind of item. It needs the
 * read permission of at least one of companies, places, users, products and contacts (the images
 * of the library are read with the products or the companies permission); the cross-group `/trash`
 * needs companies, places, users or `groups:trash`. The page shows only the tabs the user may read,
 * and the server checks the group against the perimeter of the user.
 */
const trashRoutes: Routes = [
  // The trash of every group in the scope of a PSA or dealer (no working group).
  {
    path: 'trash',
    canMatch: [
      role('PSA', 'D'),
      anyPermission('companies:read', 'places:read', 'users:read', 'groups:trash'),
      trashLanding,
    ],
    title: 'TRASH.TITLE',
    data: { scope: 'all' },
    loadComponent: () => import('./features/trash/trash-page').then((m) => m.TrashPage),
  },
  {
    path: 'groups/:groupId/trash',
    canMatch: [
      anyPermission(
        'companies:read',
        'places:read',
        'users:read',
        'products:read',
        'contacts:read',
      ),
    ],
    title: 'TRASH.TITLE',
    loadComponent: () => import('./features/trash/trash-page').then((m) => m.TrashPage),
  },
];

/** An entry of the settings of the place that only shows the keys of a settings block. */
function placeScalarTab(path: string, section: string, key: string): Routes[number] {
  return {
    path,
    title: `PLACES.MENU.${key}`,
    data: { section },
    loadComponent: () => import('./features/places/place-scalar-tab').then((m) => m.PlaceScalarTab),
  };
}

/** The entries of the side menu of the settings tab, as child routes (the general settings are the default one). */
const placeSettings: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'general' },
  {
    path: 'dealer',
    title: 'PLACES.MENU.DEALER',
    loadComponent: () => import('./features/places/place-dealer').then((m) => m.PlaceDealer),
  },
  {
    path: 'general',
    title: 'PLACES.MENU.GENERAL',
    loadComponent: () => import('./features/places/place-cash').then((m) => m.PlaceCash),
  },
  {
    path: 'rooms-settings',
    title: 'PLACES.MENU.ROOMS',
    loadComponent: () => import('./features/places/place-tables').then((m) => m.PlaceTables),
  },
  {
    path: 'delivery',
    title: 'PLACES.MENU.DELIVERY',
    loadComponent: () => import('./features/places/place-delivery').then((m) => m.PlaceDelivery),
  },
  {
    path: 'reservations',
    title: 'PLACES.MENU.RESERVATIONS',
    loadComponent: () =>
      import('./features/places/place-reservations').then((m) => m.PlaceReservations),
  },
  {
    path: 'self-ordering',
    title: 'PLACES.MENU.SELF_ORDERING',
    loadComponent: () =>
      import('./features/places/place-self-ordering').then((m) => m.PlaceSelfOrdering),
  },
  placeScalarTab('external-display', 'externalDisplay', 'EXTERNAL_DISPLAY'),
  {
    path: 'kiosk',
    title: 'PLACES.MENU.KIOSK',
    loadComponent: () => import('./features/places/place-kiosk').then((m) => m.PlaceKiosk),
  },
  placeScalarTab('appointments', 'appointments', 'APPOINTMENTS'),
  placeScalarTab('fidelity', 'fidelity', 'FIDELITY'),
  placeScalarTab('tobacco', 'tobacco', 'TOBACCO'),
  {
    path: 'print',
    title: 'PLACES.MENU.PRINT',
    loadComponent: () => import('./features/places/place-printing').then((m) => m.PlacePrinting),
  },
  {
    path: 'other',
    title: 'PLACES.MENU.OTHER',
    loadComponent: () => import('./features/places/place-other').then((m) => m.PlaceOther),
  },
  {
    path: 'payments',
    title: 'PLACES.MENU.PAYMENTS',
    loadComponent: () => import('./features/places/place-payments').then((m) => m.PlacePayments),
  },
];

/** The tabs of the place page, as child routes (the general tab is the default one), in the order of the legacy backoffice. */
const placeTabs: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'PLACES.SECTION.GENERAL',
    loadComponent: () => import('./features/places/place-general').then((m) => m.PlaceGeneral),
  },
  {
    path: 'devices',
    title: 'PLACES.SECTION.DEVICES',
    loadComponent: () => import('./features/places/place-devices').then((m) => m.PlaceDevices),
  },
  {
    path: 'print-stations',
    title: 'PLACES.SECTION.PRINT_STATIONS',
    loadComponent: () =>
      import('./features/places/place-print-stations').then((m) => m.PlacePrintStations),
  },
  {
    path: 'rooms',
    title: 'PLACES.SECTION.ROOMS',
    loadComponent: () => import('./features/places/place-rooms').then((m) => m.PlaceRooms),
  },
  {
    path: 'storages',
    title: 'PLACES.SECTION.STORAGES',
    loadComponent: () => import('./features/places/place-storages').then((m) => m.PlaceStorages),
  },
  {
    path: 'hours',
    title: 'PLACES.SECTION.OPENING_HOURS',
    loadComponent: () => import('./features/places/place-hours').then((m) => m.PlaceHours),
  },
  {
    path: 'media',
    title: 'PLACES.SECTION.MEDIA',
    loadComponent: () => import('./features/places/place-media').then((m) => m.PlaceMedia),
  },
  {
    path: 'settings',
    title: 'PLACES.SECTION.SETTINGS',
    loadComponent: () => import('./features/places/place-settings').then((m) => m.PlaceSettings),
    children: placeSettings,
  },
  {
    path: 'integrations',
    title: 'PLACES.SECTION.INTEGRATIONS',
    loadComponent: () =>
      import('./features/places/place-integrations').then((m) => m.PlaceIntegrations),
  },
];

/**
 * Places of a group: the list, the page of a new place (general tab only) and the page of a place
 * with its tabs as child routes. Leaving a page with unsaved changes asks for confirmation. Each
 * route carries its full path so that the parameters reach the pages as inputs; the server checks
 * the group and the place against the perimeter of the user, and does not refuse a write because a
 * tab is hidden by the features of the group (the interface does).
 */
const placeRoutes: Routes = [
  // The places of every group in the scope of a PSA or dealer (no working group).
  {
    path: 'places',
    canMatch: [role('PSA', 'D'), permission('places:read'), placesLanding],
    title: 'PLACES.TITLE',
    data: { scope: 'all' },
    loadComponent: () => import('./features/places/places-list').then((m) => m.PlacesList),
  },
  {
    path: 'groups/:groupId/places',
    canMatch: [permission('places:read')],
    title: 'PLACES.TITLE',
    loadComponent: () => import('./features/places/places-list').then((m) => m.PlacesList),
  },
  {
    path: 'groups/:groupId/places/new',
    canMatch: [permission('places:read'), permission('places:create')],
    canDeactivate: [confirmLeaveGuard],
    loadComponent: () => import('./features/places/place-page').then((m) => m.PlacePage),
    children: [placeTabs[0]],
  },
  {
    path: 'groups/:groupId/places/:placeId',
    canMatch: [permission('places:read')],
    canDeactivate: [confirmLeaveGuard],
    loadComponent: () => import('./features/places/place-page').then((m) => m.PlacePage),
    children: placeTabs,
  },
];

/**
 * Record of a group: general data, features, integrations and the six catalogs, as child routes
 * of one layout page (`groups:read`; the server checks the group against the user's perimeter).
 */
const groupSettingsRoutes: Routes = [
  {
    path: 'groups/:groupId/settings',
    canMatch: [permission('groups:read')],
    loadComponent: () => import('./features/groups/group-settings').then((m) => m.GroupSettings),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'GROUP_SETTINGS.SECTION.GENERAL',
        loadComponent: () => import('./features/groups/group-general').then((m) => m.GroupGeneral),
      },
      {
        path: 'features',
        title: 'GROUP_SETTINGS.SECTION.FEATURES',
        loadComponent: () =>
          import('./features/groups/group-features-page').then((m) => m.GroupFeaturesPage),
      },
      {
        path: 'integrations',
        title: 'GROUP_SETTINGS.SECTION.INTEGRATIONS',
        loadComponent: () =>
          import('./features/groups/group-integrations').then((m) => m.GroupIntegrations),
      },
      {
        path: 'public-api',
        canMatch: [permission('apiKeys:read')],
        title: 'GROUP_SETTINGS.SECTION.PUBLIC_API',
        loadComponent: () =>
          import('./features/groups/public-api/group-public-api').then((m) => m.GroupPublicApi),
      },
      {
        path: 'integrator-grants',
        canMatch: [permission('integratorGrants:read')],
        title: 'GROUP_SETTINGS.SECTION.INTEGRATOR_GRANTS',
        loadComponent: () =>
          import('./features/groups/integrator-grants/group-integrator-grants').then(
            (m) => m.GroupIntegratorGrants,
          ),
      },
      ...catalogRoutes,
    ],
  },
];

/**
 * Routes of the application; pages are lazy-loaded and `title` is a dictionary key (translated
 * by `PageTitleStrategy`).
 *
 * - `/login` is outside the shell and only for anonymous visitors.
 * - Everything else lives inside the {@link Shell} behind `authenticated`: an anonymous visitor
 *   is sent to the login with a `returnUrl`.
 * - While a temporary password is pending (`passwordChangeAllowed`) only `/change-password`
 *   is reachable (it is declared before the guarded group).
 * - Routes are protected with `permission(...)`, not only hidden from the menu.
 */
export const routes: Routes = [
  {
    path: 'login',
    canMatch: [anonymousOnly],
    title: 'AUTH.LOGIN.TITLE',
    loadComponent: () => import('./features/auth/login').then((m) => m.Login),
  },
  {
    path: 'oauth/consent',
    canMatch: [consentEntry],
    children: [],
  },
  {
    path: '',
    component: Shell,
    canMatch: [authenticated],
    children: [
      {
        path: 'change-password',
        title: 'AUTH.CHANGE_PASSWORD.TITLE',
        loadComponent: () =>
          import('./features/auth/change-password').then((m) => m.ChangePassword),
      },
      {
        path: '',
        canMatch: [passwordChangeAllowed],
        children: [
          {
            path: '',
            pathMatch: 'full',
            title: 'HOME.TITLE',
            loadComponent: () => import('./features/home/home').then((m) => m.Home),
          },
          {
            path: 'oauth/consent',
            title: 'OAUTH_CONSENT.TITLE',
            loadComponent: () =>
              import('./features/oauth-consent/oauth-consent').then((m) => m.OAuthConsent),
          },
          {
            path: 'profile',
            canMatch: [permission('profile:read')],
            children: [
              {
                path: '',
                pathMatch: 'full',
                title: 'PROFILE.TITLE',
                loadComponent: () =>
                  import('./features/profile/profile').then((m) => m.ProfilePage),
              },
              {
                path: 'sessions',
                title: 'SESSIONS.TITLE',
                loadComponent: () => import('./features/profile/sessions').then((m) => m.Sessions),
              },
              {
                path: 'mcp-tokens',
                canMatch: [role('SA')],
                title: 'MCP_TOKENS.TITLE',
                loadComponent: () =>
                  import('./features/profile/mcp-tokens').then((m) => m.McpTokens),
              },
              {
                path: 'mcp-guide',
                canMatch: [role('SA')],
                title: 'MCP_GUIDE.TITLE',
                loadComponent: () => import('./features/profile/mcp-guide').then((m) => m.McpGuide),
              },
              {
                path: 'mcp-grants',
                title: 'MCP_GRANTS.TITLE',
                loadComponent: () =>
                  import('./features/profile/mcp-grants').then((m) => m.McpGrants),
              },
            ],
          },
          {
            path: 'groups',
            pathMatch: 'full',
            canMatch: [permission('users:read'), groupLanding],
            title: 'GROUP_CHOOSER.TITLE',
            loadComponent: () =>
              import('./features/groups/group-chooser').then((m) => m.GroupChooser),
          },
          {
            path: 'groups/list',
            canMatch: [role('PSA', 'D'), permission('groups:read')],
            title: 'GROUPS.TITLE',
            loadComponent: () => import('./features/groups/groups-list').then((m) => m.GroupsList),
          },
          ...groupSettingsRoutes,
          ...groupCatalogRoutes,
          ...productCatalogRoutes,
          ...productRoutes,
          ...contactRoutes,
          ...saleRoutes,
          ...statsRoutes,
          ...crmRoutes,
          ...tableStateRoutes,
          ...documentRoutes,
          ...warehouseRoutes,
          ...receiptRoutes,
          ...posRecordRoutes,
          ...roomsLogRoutes,
          ...integrationOrderRoutes,
          ...tableReservationRoutes,
          ...calendarRoutes,
          ...barcodePrintRoutes,
          ...companyRoutes,
          ...placeRoutes,
          ...trashRoutes,
          ...emailTemplateRoutes,
          ...mediaRoutes,
          // The one list of users: `/users` (cross-group, PSA and dealers, while no group is
          // chosen) or the list of a group; both load the same page.
          {
            path: 'users',
            canMatch: [role('PSA', 'D'), permission('users:read'), usersLanding],
            title: 'USERS.TITLE',
            data: { scope: 'all' },
            loadComponent: () => import('./features/users/users-list').then((m) => m.UsersList),
          },
          {
            path: 'groups/:groupId/users',
            canMatch: [permission('users:read')],
            title: 'USERS.TITLE',
            loadComponent: () => import('./features/users/users-list').then((m) => m.UsersList),
          },
          ...userRoutes('groups/:groupId/users', [permission('users:read')]),
          // Old address of the platform list: bookmarks land on the one list.
          { path: 'platform/users', pathMatch: 'full', redirectTo: 'users' },
          ...userRoutes('platform/users', [role('PSA'), permission('users:read')]),
          ...dealerRoutes,
          {
            path: 'tools/new-customer',
            canMatch: [role('PSA', 'D'), permission('groups:create')],
            title: 'NEW_CUSTOMER.TITLE',
            loadComponent: () =>
              import('./features/new-customer/new-customer').then((m) => m.NewCustomer),
          },
          {
            path: 'tools/diagnostics',
            canMatch: [permission('places:read')],
            title: 'DIAGNOSTICS.TITLE',
            loadComponent: () =>
              import('./features/diagnostics/diagnostics-page').then((m) => m.DiagnosticsPage),
          },
          {
            path: 'tools/error-documents',
            canMatch: [permission('errorDocuments:read')],
            title: 'ERROR_DOCUMENTS.TITLE',
            loadComponent: () =>
              import('./features/error-documents/error-documents-page').then(
                (m) => m.ErrorDocumentsPage,
              ),
          },
          { path: 'tools/price-list', pathMatch: 'full', redirectTo: 'settings/price-list' },
          {
            path: 'flite',
            canMatch: [role('PSA', 'D'), permission('flite:read')],
            title: 'FLITE.TITLE',
            loadComponent: () => import('./features/flite/flite-list').then((m) => m.FliteList),
          },
          {
            // Before `flite/:accountId`, or "new" would be taken for an account.
            path: 'flite/new',
            canMatch: [role('PSA', 'D'), permission('flite:read'), permission('flite:write')],
            canDeactivate: [confirmLeaveGuard],
            title: 'FLITE.FORM.NEW_TITLE',
            loadComponent: () => import('./features/flite/flite-form').then((m) => m.FliteForm),
          },
          {
            path: 'flite/:accountId',
            canMatch: [role('PSA', 'D'), permission('flite:read')],
            canDeactivate: [confirmLeaveGuard],
            title: 'FLITE.FORM.EDIT_TITLE',
            loadComponent: () => import('./features/flite/flite-form').then((m) => m.FliteForm),
          },
          // Old addresses of the activations (bookmarks); the query parameters are kept.
          { path: 'tools/activations', pathMatch: 'full', redirectTo: 'activations' },
          {
            path: 'tools/activations/:dealerId',
            pathMatch: 'full',
            redirectTo: 'activations/:dealerId',
          },
          {
            path: 'activations',
            canMatch: [permission('activations:read')],
            title: 'ACTIVATIONS.TITLE',
            loadComponent: () =>
              import('./features/activations/activations-page').then((m) => m.ActivationsPage),
          },
          {
            // Before `activations/:dealerId`, or "stats" would be taken for a dealer.
            path: 'activations/stats',
            canMatch: [permission('activations:read')],
            title: 'ACTIVATIONS.STATS.TITLE',
            loadComponent: () =>
              import('./features/activations/activations-stats-page').then(
                (m) => m.ActivationsStatsPage,
              ),
          },
          {
            path: 'activations/:dealerId',
            canMatch: [permission('activations:read')],
            title: 'ACTIVATIONS.STATEMENT.PAGE_TITLE',
            loadComponent: () =>
              import('./features/activations/statement-page').then((m) => m.StatementPage),
          },
          {
            path: 'settings/price-list',
            canMatch: [role('PSA'), permission('activations:manage')],
            title: 'PRICE_LIST.TITLE',
            loadComponent: () =>
              import('./features/price-list/price-list-page').then((m) => m.PriceListPage),
          },
          {
            path: 'tools/tobaccos',
            canMatch: [role('PSA'), permission('tobaccos:read')],
            title: 'TOBACCOS.TITLE',
            loadComponent: () =>
              import('./features/tobaccos/tobaccos-page').then((m) => m.TobaccosPage),
          },
          {
            path: 'settings/countries',
            canMatch: [role('PSA'), permission('countries:manage')],
            title: 'COUNTRIES.TITLE',
            loadComponent: () =>
              import('./features/countries/countries-page').then((m) => m.CountriesPage),
          },
          {
            path: 'settings/countries/:countryCode',
            canMatch: [role('PSA'), permission('countries:manage')],
            title: 'COUNTRIES.DETAIL_TITLE',
            loadComponent: () =>
              import('./features/countries/country-page').then((m) => m.CountryPage),
          },
          {
            path: 'tools/e-invoicing',
            canMatch: [role('PSA'), permission('eInvoicingAccounts:manage')],
            title: 'EINVOICING.TITLE',
            loadComponent: () =>
              import('./features/einvoicing-accounts/einvoicing-page').then(
                (m) => m.EInvoicingPage,
              ),
          },
          {
            path: 'tools/integrators',
            canMatch: [role('PSA'), permission('integrators:read')],
            title: 'INTEGRATORS.TITLE',
            loadComponent: () =>
              import('./features/integrators/integrators-list').then((m) => m.IntegratorsList),
          },
          {
            path: 'tools/integrators/:integratorId',
            canMatch: [role('PSA'), permission('integrators:read')],
            title: 'INTEGRATORS.RECORD_TITLE',
            loadComponent: () =>
              import('./features/integrators/integrator-page').then((m) => m.IntegratorPage),
          },
          {
            path: 'settings/security',
            canMatch: [role('PSA'), permission('securityPolicy:manage')],
            title: 'SECURITY_POLICY.TITLE',
            loadComponent: () =>
              import('./features/security-policy/security-policy-page').then(
                (m) => m.SecurityPolicyPage,
              ),
          },
          {
            path: 'releases',
            canMatch: [role('PSA', 'D')],
            title: 'RELEASES.TITLE',
            loadComponent: () =>
              import('./features/releases/releases-page').then((m) => m.ReleasesPage),
          },
          {
            path: 'activity-log',
            canMatch: [permission('activityLog:read')],
            title: 'ACTIVITY.TITLE',
            loadComponent: () =>
              import('./features/activity-log/activity-log').then((m) => m.ActivityLogPage),
          },
          {
            // The user manual: for every signed-in user; what it shows follows the permissions.
            path: 'manual',
            title: 'MANUAL.TITLE',
            loadComponent: () => import('./features/manual/manual-page').then((m) => m.ManualPage),
          },
          {
            path: 'manual/:chapterId',
            title: 'MANUAL.TITLE',
            loadComponent: () => import('./features/manual/manual-page').then((m) => m.ManualPage),
          },
          {
            path: 'forbidden',
            title: 'ERRORS.FORBIDDEN.TITLE',
            data: { kind: 'FORBIDDEN' },
            loadComponent: () => import('./features/errors/error-page').then((m) => m.ErrorPage),
          },
          {
            path: 'feature-disabled',
            title: 'ERRORS.FEATURE_DISABLED.TITLE',
            data: { kind: 'FEATURE_DISABLED' },
            loadComponent: () => import('./features/errors/error-page').then((m) => m.ErrorPage),
          },
          {
            path: 'error',
            title: 'ERRORS.GENERIC.TITLE',
            data: { kind: 'GENERIC' },
            loadComponent: () => import('./features/errors/error-page').then((m) => m.ErrorPage),
          },
          {
            path: '**',
            title: 'ERRORS.NOT_FOUND.TITLE',
            data: { kind: 'NOT_FOUND' },
            loadComponent: () => import('./features/errors/error-page').then((m) => m.ErrorPage),
          },
        ],
      },
    ],
  },
];
