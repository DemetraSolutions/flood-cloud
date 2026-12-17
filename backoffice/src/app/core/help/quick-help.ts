/**
 * Registry of the quick helps ("?" buttons): short explanations of the complex functions of the
 * backoffice, shown in place and bound to the id of a search entry (`core/search/search-entries.ts`).
 *
 * The texts live in `public/i18n/it.json` under `HELP.<ENTRY_ID_UPPER_SNAKE>.TITLE` and
 * `HELP.<ENTRY_ID_UPPER_SNAKE>.P1..Pn` (short paragraphs: what it is, when to use it, what
 * happens, what to watch out for). This module has no Angular imports: the registry is plain data.
 * @module
 */

/** Chapter (and optionally section) of the user manual a quick help links to. */
export interface QuickHelpManualTarget {
  /** Id of the chapter. */
  readonly chapter: string;
  /** Id of a section of the chapter, when the link goes to one. */
  readonly section?: string;
}

/** A quick help. */
export interface QuickHelp {
  /** Dictionary key of the title (also the accessible name of the panel). */
  readonly titleKey: string;
  /** Dictionary keys of the short paragraphs, in reading order. */
  readonly bodyKeys: readonly string[];
  /** Where "Approfondisci nel manuale" leads; no link when absent. */
  readonly manual?: QuickHelpManualTarget;
}

/**
 * The dictionary prefix of the texts of a quick help.
 *
 * @param id Id of the search entry.
 * @returns For example `HELP.COMPANY_TAB_E_INVOICING`.
 * @example
 * helpKeyPrefix('company-tab-eInvoicing') // 'HELP.COMPANY_TAB_E_INVOICING'
 */
export function helpKeyPrefix(id: string): string {
  return `HELP.${id
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toUpperCase()}`;
}

/**
 * Builds a quick help with the conventional keys of its entry.
 *
 * @param id Id of the search entry.
 * @param paragraphs Number of paragraphs (`P1..Pn`).
 * @param manual Target of the link to the manual, when a chapter explains the function.
 * @returns The quick help, with `P1..Pn` as body keys.
 */
export function quickHelp(
  id: string,
  paragraphs: number,
  manual?: QuickHelpManualTarget,
): QuickHelp {
  const prefix = helpKeyPrefix(id);
  return {
    titleKey: `${prefix}.TITLE`,
    bodyKeys: Array.from({ length: paragraphs }, (_, index) => `${prefix}.P${index + 1}`),
    ...(manual === undefined ? {} : { manual }),
  };
}

/**
 * The quick helps, by search entry id. A key must be the id of an entry of the search (a test
 * checks it), and the "?" is only placed on pages and tabs the user is already on, so it needs
 * no visibility check of its own.
 */
export const QUICK_HELP: Readonly<Record<string, QuickHelp>> = {
  'global-search': quickHelp('global-search', 3, { chapter: 'ricerca' }),
  'group-settings-features': quickHelp('group-settings-features', 4, {
    chapter: 'impostazioni-gruppo',
    section: 'attivare-o-disattivare-le-funzioni-del-gruppo',
  }),
  'product-tab-tracking': quickHelp('product-tab-tracking', 4, {
    chapter: 'catalogo-lotti-seriali',
    section: 'scegliere-come-tracciare-un-prodotto',
  }),
  'company-tab-eInvoicing': quickHelp('company-tab-eInvoicing', 4, {
    chapter: 'aziende-schede',
    section: 'impostare-la-fattura-elettronica',
  }),
  'company-tab-invoiceNumbering': quickHelp('company-tab-invoiceNumbering', 4, {
    chapter: 'aziende-schede',
    section: 'numerare-le-fatture',
  }),
  'company-tab-mealVoucherIssuers': quickHelp('company-tab-mealVoucherIssuers', 3, {
    chapter: 'aziende-schede',
    section: 'configurare-gli-emettitori-di-buoni-pasto',
  }),
  'group-settings-public-api': quickHelp('group-settings-public-api', 4, {
    chapter: 'impostazioni-api-pubbliche',
    section: 'accendere-o-spegnere-le-api-pubbliche',
  }),
  'user-tab-permissions': quickHelp('user-tab-permissions', 4, {
    chapter: 'utenti',
    section: 'permessi-di-un-utente',
  }),
  'user-tab-pos': quickHelp('user-tab-pos', 4, {
    chapter: 'utenti',
    section: 'permessi-delle-app-di-vendita',
  }),
  'group-settings-warehouse-rules': quickHelp('group-settings-warehouse-rules', 3, {
    chapter: 'impostazioni-regole-magazzino',
    section: 'capire-le-regole-di-magazzino',
  }),
  'group-settings-fidelity-card-rules': quickHelp('group-settings-fidelity-card-rules', 3, {
    chapter: 'impostazioni-regole-fedelta',
    section: 'come-nascono-le-regole-fedelta',
  }),
  'group-settings-price-lists': quickHelp('group-settings-price-lists', 3, {
    chapter: 'impostazioni-cataloghi',
    section: 'gestire-i-listini-del-gruppo',
  }),
  'points-collections': quickHelp('points-collections', 4, {
    chapter: 'raccolte-punti',
    section: 'leggere-l-elenco-delle-raccolte-punti',
  }),
  promotions: quickHelp('promotions', 4, {
    chapter: 'promozioni',
    section: 'leggere-l-elenco-delle-promozioni',
  }),
  'warehouse-movements': quickHelp('warehouse-movements', 4, { chapter: 'magazzino', section: 'leggere-l-elenco-e-il-dettaglio-dei-movimenti' }),
  'warehouse-movements-new': quickHelp('warehouse-movements-new', 4, { chapter: 'magazzino', section: 'registrare-un-movimento' }),
  'warehouse-stock': quickHelp('warehouse-stock', 3, { chapter: 'magazzino', section: 'leggere-le-giacenze-attuali' }),
  'warehouse-stock-at-date': quickHelp('warehouse-stock-at-date', 3, { chapter: 'magazzino', section: 'la-giacenza-a-una-data' }),
  'warehouse-movements-print': quickHelp('warehouse-movements-print', 3, { chapter: 'magazzino', section: 'stampare-i-movimenti' }),
  'warehouse-inventories': quickHelp('warehouse-inventories', 4, { chapter: 'magazzino', section: 'gli-inventari' }),
  'warehouse-inventories-new': quickHelp('warehouse-inventories-new', 3, { chapter: 'magazzino', section: 'aprire-un-inventario' }),
  'warehouse-lots-stock': quickHelp('warehouse-lots-stock', 3, { chapter: 'magazzino-lotti-seriali', section: 'la-giacenza-per-lotto' }),
  'warehouse-lots-expiring': quickHelp('warehouse-lots-expiring', 3, { chapter: 'magazzino-lotti-seriali', section: 'i-lotti-in-scadenza' }),
  'warehouse-serials': quickHelp('warehouse-serials', 3, { chapter: 'magazzino-lotti-seriali', section: 'le-matricole-in-giacenza' }),
  'warehouse-traceability': quickHelp('warehouse-traceability', 4, { chapter: 'magazzino-lotti-seriali', section: 'la-tracciabilita' }),
  'warehouse-inventory-lots': quickHelp('warehouse-inventory-lots', 4),
  'warehouse-reorder': quickHelp('warehouse-reorder', 3, { chapter: 'magazzino', section: 'il-riordino' }),
  'warehouse-tools': quickHelp('warehouse-tools', 4, { chapter: 'magazzino', section: 'azzerare-un-deposito' }),
  'table-states': quickHelp('table-states', 4, { chapter: 'stato-tavoli' }),
  'documents-invoices': quickHelp('documents-invoices', 4, { chapter: 'documenti' }),
  'documents-invoices-new': quickHelp('documents-invoices-new', 4, { chapter: 'documenti', section: 'emettere-e-modificare-un-documento' }),
  'documents-credit-notes-new': quickHelp('documents-credit-notes-new', 4, { chapter: 'documenti', section: 'emettere-una-nota-di-credito' }),
  'documents-passive-invoices': quickHelp('documents-passive-invoices', 4, {
    chapter: 'documenti-fatture-passive',
  }),
  'documents-receipts': quickHelp('documents-receipts', 4, { chapter: 'documenti-scontrini-addebiti' }),
  'documents-charges': quickHelp('documents-charges', 4, { chapter: 'documenti-scontrini-addebiti' }),
  'documents-closures': quickHelp('documents-closures', 3, { chapter: 'documenti-chiusure-turni-ticket', section: 'le-chiusure' }),
  'documents-shifts': quickHelp('documents-shifts', 3, { chapter: 'documenti-chiusure-turni-ticket', section: 'i-turni-di-cassa' }),
  'documents-workshifts': quickHelp('documents-workshifts', 3, { chapter: 'documenti-chiusure-turni-ticket', section: 'i-turni-di-lavoro' }),
  'documents-tickets': quickHelp('documents-tickets', 3, { chapter: 'documenti-chiusure-turni-ticket', section: 'i-ticket-buoni-pasto' }),
  'documents-receipts-invoices': quickHelp('documents-receipts-invoices', 4, { chapter: 'documenti-corrispettivi' }),
  'rooms-log': quickHelp('rooms-log', 4, { chapter: 'registro-sale' }),
  'integration-orders': quickHelp('integration-orders', 4, { chapter: 'ordini-integrazioni' }),
  'table-reservations': quickHelp('table-reservations', 4, { chapter: 'prenotazioni-tavoli' }),
  calendar: quickHelp('calendar', 4, { chapter: 'calendario' }),
  'catalog-import-export': quickHelp('catalog-import-export', 4, {
    chapter: 'strumenti-importazione-esportazione',
    section: 'catalogo-prodotti',
  }),
  'contacts-import-export': quickHelp('contacts-import-export', 4, {
    chapter: 'strumenti-importazione-esportazione',
    section: 'contatti',
  }),
  'cards-import-export': quickHelp('cards-import-export', 4, {
    chapter: 'strumenti-importazione-esportazione',
    section: 'carte-fedelta',
  }),
  'deferred-invoices': quickHelp('deferred-invoices', 4, { chapter: 'strumenti-fatture-differite' }),
  'tobacco-sync': quickHelp('tobacco-sync', 4, {
    chapter: 'strumenti-tabacchi',
    section: 'sincronizzare-i-tabacchi-di-un-gruppo',
  }),
  trash: quickHelp('trash', 3, {
    chapter: 'cestino',
    section: 'aprire-il-cestino-e-cercare-un-elemento',
  }),
  media: quickHelp('media', 4, { chapter: 'media' }),
  'activations-stats': quickHelp('activations-stats', 4, {
    chapter: 'strumenti-attivazioni',
    section: 'statistiche-attivazioni',
  }),
  flite: quickHelp('flite', 3, { chapter: 'flite' }),
  integrators: quickHelp('integrators', 3, { chapter: 'strumenti-integratori' }),
  'group-settings-integrator-grants': quickHelp('group-settings-integrator-grants', 3, {
    chapter: 'impostazioni-integrazioni-piattaforma',
  }),
  'place-table-qr': quickHelp('place-table-qr', 4, { chapter: 'punti-vendita-qr-tavoli' }),
  'flite-new': quickHelp('flite-new', 3, {
    chapter: 'flite',
    section: 'creare-un-account-flite',
  }),
  'place-tab-devices': quickHelp('place-tab-devices', 3, {
    chapter: 'punti-vendita-schede',
    section: 'configurare-i-dispositivi',
  }),
  'place-tab-storages': quickHelp('place-tab-storages', 3, {
    chapter: 'punti-vendita-schede',
    section: 'gestire-i-depositi',
  }),  'products-print-barcode': quickHelp('products-print-barcode', 4, {
    chapter: 'catalogo-scheda-prodotto',
    section: 'stampare-i-codici-a-barre',
  }),
  'users-print-code': quickHelp('users-print-code', 3, {
    chapter: 'utenti',
    section: 'stampare-il-codice-a-barre-di-un-utente',
  }),
  'home-activations-overview': quickHelp('home-activations-overview', 4, {
    chapter: 'home',
    section: 'leggere-l-andamento-delle-attivazioni',
  }),
};

/**
 * The helps whose id is not a search entry: the global search box is the search itself, it is not
 * a page one reaches through it, and the count of a product by lot or serial number is a dialog of the
 * inventory, not a page. They are shown in a place of their own, never through a search result.
 */
export const HELPS_WITHOUT_ENTRY: ReadonlySet<string> = new Set(['global-search', 'warehouse-inventory-lots']);

/**
 * Golden rule (`GEMINI.md` §17): the functions complex enough to need a quick help. A test checks
 * that each one has it, with texts in the dictionary. Adding a function of this kind means adding
 * its id here and its help above, in the same step.
 */
export const REQUIRES_QUICK_HELP: ReadonlySet<string> = new Set([
  'company-tab-eInvoicing',
  'company-tab-invoiceNumbering',
  'company-tab-mealVoucherIssuers',
  'group-settings-public-api',
  'user-tab-permissions',
  'user-tab-pos',
  'group-settings-warehouse-rules',
  'group-settings-fidelity-card-rules',
  'group-settings-price-lists',
  'points-collections',
  'promotions',
  'catalog-import-export',
  'contacts-import-export',
  'cards-import-export',
  'deferred-invoices',
  'tobacco-sync',
  'trash',
  'media',
  'activations-stats',
  'flite',
  'flite-new',
  'integrators',
  'group-settings-integrator-grants',
  'calendar',
  'place-tab-devices',
  'place-tab-storages',
  'warehouse-inventories',
  'warehouse-reorder',
  'warehouse-lots-stock',
  'warehouse-lots-expiring',
  'warehouse-serials',
  'warehouse-traceability',
  'warehouse-tools',
  'products-print-barcode',
  'users-print-code',
  'home-activations-overview',
  'place-table-qr',
  'group-settings-features',
  'product-tab-tracking',
]);
