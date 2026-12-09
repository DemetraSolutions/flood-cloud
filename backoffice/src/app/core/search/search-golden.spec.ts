import { TestBed } from '@angular/core/testing';
import { searchWorld } from '../../../testing/search';

/**
 * The sample searches of the index (golden queries): realistic phrases, spoken, with synonyms,
 * plurals and typos, against the real entries with full access (PSA with a working group, all
 * permissions, all features). Each one names the entry that must come first, or (a number as the
 * third element) within the first N results. They protect the index and the engine from
 * regressions: when one fails after a change, improve the keywords or the shared synonyms, not
 * the weights of the engine.
 */
type Golden = readonly [query: string, id: string, within?: number];

const GOLDEN: readonly Golden[] = [
  // Creating things
  ['come aggiungo un prodotto', 'products-new'],
  ['creare un nuovo articolo', 'products-new'],
  ['inserire un servizio', 'services-new'],
  ['nuova variante', 'modifiers-new'],
  ['aggiungere una categoria', 'product-categories-new'],
  ['nuovo reparto', 'product-departments-new'],
  ['aggiungere una marca', 'product-brands-new'],
  ['aggiungere un cliente', 'contacts-new'],
  ['come faccio a creare un nuovo cliente?', 'contacts-new'],
  ['nuovo fornitore', 'contacts-new', 3],
  ['nuovo gruppo di contatti', 'contact-groups-new'],
  ['emettere una carta fedeltà', 'fidelity-cards-new'],
  ['nuova tessera', 'fidelity-cards-new'],
  ['nuovo template email', 'email-templates-new'],
  ["aggiungere un'azienda", 'companies-new'],
  ['nuovo punto vendita', 'places-new'],
  ['aprire un nuovo negozio', 'places-new'],
  ['aggiungere un utente', 'users-new'],
  ['nuovo operatore', 'users-new'],
  ['nuovo dealer', 'dealers-new'],
  ['nuovo tag', 'crm-tags-new'],
  ['creare un segmento', 'crm-segments-new'],
  ['nuovo listino', 'price-lists-new'],
  ["aggiungere un'aliquota iva", 'taxes-new'],
  ['nuova valuta', 'currencies-new'],
  ['nuova unità di misura', 'measure-units-new'],
  ['nuova regola di magazzino', 'warehouse-rules-new'],
  ['nuovo tipo di carta', 'card-types-new'],
  ['nuova raccolta punti', 'points-collections-new'],
  ['nuovo catalogo premi', 'prize-catalogues-new'],
  ['nuovo gruppo preferiti', 'product-favorites-new'],
  ['nuova promozione', 'promotions-new'],
  ['nuovo gruppo di attributi', 'attribute-groups-new'],
  ['creare una chiave api', 'api-keys-new'],
  ['nuovo paese', 'countries-new'],
  ['nuovo tabacco', 'tobacco-products-new'],
  ['attivare un nuovo gruppo', 'new-customer', 3],
  ['nuovo utente della piattaforma', 'platform-users-new'],

  // Pages of the menu
  ['prodotti', 'products-list'],
  ['elenco articoli', 'products-list'],
  ['servizi', 'services-list'],
  ['varianti', 'modifiers-list'],
  ['sigarette', 'tobacco-products-list'],
  ['categorie', 'product-categories'],
  ['reparti', 'product-departments'],
  ['marche', 'product-brands'],
  ['attributi', 'product-attribute-groups', 3],
  ['allergeni', 'product-attribute-groups', 3],
  ['clienti', 'contacts-list'],
  ['cliente', 'contacts-list'],
  ['rubrica', 'contacts-list'],
  ['gruppi di clienti', 'contact-groups'],
  ['tessere', 'fidelity-cards'],
  ['carte fedeltà', 'fidelity-cards', 3],
  ['tipi di carta', 'card-types'],
  ['raccolte punti', 'points-collections'],
  ['premi', 'prize-catalogues'],
  ['pulsanti rapidi', 'product-favorites'],
  ['promozioni', 'promotions'],
  ['sconti', 'promotions', 3],
  ['utenti', 'users'],
  ['rivenditori', 'dealers', 3],
  ['dealer', 'dealers'],
  ['gruppi', 'groups'],
  ['aziende', 'companies'],
  ['punti vendita', 'places'],
  ['negozi', 'places'],
  ['profilo', 'profile'],
  ['cambiare password', 'profile', 3],
  ['home', 'home'],
  ['cestino', 'trash'],
  ['registro attività', 'activity-log'],
  ['chi ha fatto cosa', 'activity-log'],
  ['log', 'activity-log'],
  ['manuale', 'manual'],
  ['dove trovo il manuale', 'manual'],
  ['aiuto', 'manual'],
  ['guida in linea', 'manual'],
  ['istruzioni', 'manual', 3],
  ['crm', 'crm'],
  ['compleanni dei clienti', 'crm-birthdays'],
  ['segmenti', 'crm-segments'],
  ['tag', 'crm-tags'],
  ['attivazioni', 'activations'],
  ['fatturazione elettronica', 'e-invoicing'],
  ['listino tabacchi', 'tobaccos'],
  ['sincronizzare i tabacchi', 'tobacco-sync'],
  ['importare i prodotti da excel', 'catalog-import-export'],
  ['esportare i contatti', 'contacts-import-export'],
  ['excel clienti', 'contacts-import-export'],
  ['importare carte', 'cards-import-export'],
  ['template email', 'email-templates'],
  ['listino servizi', 'price-list'],
  ['gestione stati', 'countries'],
  ['criteri di sicurezza', 'security'],
  ['release', 'releases'],
  ['novità', 'releases'],
  ['diagnostica', 'diagnostics'],
  ['documenti in errore', 'error-documents'],

  // Settings of the group
  ['impostazioni del gruppo', 'group-settings-general', 3],
  ['moduli del gruppo', 'group-settings-features'],
  ['funzioni', 'group-settings-features'],
  ['integrazioni', 'group-settings-integrations', 3],
  ['api key', 'group-settings-public-api'],
  ['api pubbliche', 'group-settings-public-api'],
  ['aliquote iva', 'group-settings-taxes'],
  ['valute', 'group-settings-currencies'],
  ['unità di misura', 'group-settings-measure-units'],
  ['listini', 'group-settings-price-lists', 3],
  ['regole di magazzino', 'group-settings-warehouse-rules'],
  ['regole fedeltà', 'group-settings-fidelity-card-rules'],

  // Statistics
  ['statistiche di oggi', 'stats-dashboard-today'],
  ['statistiche di ieri', 'stats-dashboard-yesterday'],
  ['vendite di ieri', 'stats-dashboard-yesterday', 3],
  ['incassi del mese', 'stats-dashboard-thisMonth', 3],
  ["incassi dell'anno", 'stats-dashboard-thisYear', 3],
  ['mese scorso', 'stats-dashboard-previousMonth'],
  ['questa settimana', 'stats-dashboard-thisWeek'],
  ['incassi per punto vendita', 'stats-sales-places'],
  ['vendite giornaliere', 'stats-sales-daily'],
  ['sconti applicati', 'stats-sales-discounts'],
  ['stagionalità', 'stats-sales-seasonality'],
  ['coperti per sala', 'stats-sales-rooms'],
  ['giorni anomali', 'stats-sales-daily'],
  ['metodi di pagamento', 'stats-payments-methods'],
  ['pos', 'stats-payments-terminals', 3],
  ['mance', 'stats-operators-tips'],
  ['prodotti più venduti', 'stats-categories-products'],
  ['prezzo medio nel tempo', 'stats-categories-products'],
  ['prodotti per punto vendita', 'stats-categories-products'],
  ['categorie per fascia oraria', 'stats-categories-categories'],
  ['prodotti fermi', 'stats-categories-baskets'],
  ['cosa si compra insieme', 'stats-categories-baskets'],
  ['abbinamenti tra categorie', 'stats-categories-baskets'],
  ['margini', 'stats-categories-margins'],
  ['analisi abc', 'stats-categories-abc'],
  ['prodotti in calo', 'stats-categories-growth'],
  ['vendite per reparto', 'stats-categories-departments', 3],
  ['mappa di calore', 'stats-time-slots-heatmap'],
  ['ore di punta', 'stats-time-slots-hours', 3],
  ['fasce orarie', 'stats-time-slots'],
  ['vincite', 'stats-tgm-wins'],
  ['report avanzato', 'stats-advanced'],
  ['confronto tra periodi', 'stats-compare'],
  ['dispositivi', 'place-tab-devices', 3],
  ['canali di vendita', 'stats-channels'],
  ['clienti migliori', 'stats-customers-customers', 3],
  ['quota incasso clienti identificati', 'stats-customers', 3],
  ['incassi per operatore', 'stats-operators-takings', 3],
  ['operatori per ora', 'stats-operators-takings', 3],
  ['registri di modifica', 'stats-operators-attention', 3],
  ['non pagato', 'stats-payments-unpaid', 3],
  ['fatture differite td24', 'stats-payments-documents', 3],
  ['simulatore commissioni', 'stats-payments-terminals', 3],
  ['fattorini', 'stats-channels-delivery', 3],

  // Lists with a kind, the trash and the activations
  ['fornitori', 'contacts-kind-suppliers'],
  ['fornitore', 'contacts-kind-suppliers'],
  ['cassa', 'place-tab-devices'],
  ['casse', 'place-tab-devices'],
  ['magazzino', 'place-tab-storages'],
  ['impostazioni', 'group-settings-general'],
  ['email', 'email-templates'],
  ['e-mail', 'email-templates'],
  ['posta elettronica', 'email-templates'],
  ['logo', 'place-tab-media', 3],
  ['sala', 'place-tab-rooms', 3],
  ['elenco fornitori', 'contacts-kind-suppliers'],
  ['contatti generici', 'contacts-kind-others'],
  ['aziende eliminate', 'trash-companies'],
  // The deletion of a user and of a place (`users-delete`, `places-trash`) share the words.
  ['utenti eliminati', 'trash-users', 2],
  ['negozi cancellati', 'trash-places', 2],
  ['dettaglio delle attivazioni', 'activations-detail'],
  ['fatture del mese', 'activations-invoices'],

  // Tabs of a record
  ['barcode del prodotto', 'product-tab-barcodes'],
  ['giacenza del prodotto', 'product-tab-stock'],
  ['scorta minima', 'product-tab-stock'],
  ['distinta base', 'product-tab-composition'],
  ['foto del prodotto', 'product-tab-media'],
  ['fornitori del prodotto', 'product-tab-suppliers'],
  ['varianti del prodotto', 'product-tab-variants', 3],
  ['dove si stampa la comanda', 'product-tab-stations', 3],
  ['postazioni comanda del negozio', 'place-tab-printStations', 3],
  ['dove imposto i depositi', 'place-tab-storages'],
  ['orari del negozio', 'place-tab-openingHours'],
  ['quando apre il negozio', 'place-tab-openingHours'],
  ['tavoli e sale', 'place-tab-rooms'],
  ['iban', 'company-tab-bankAccounts'],
  ["fatture elettroniche dell'azienda", 'company-tab-eInvoicing', 3],
  ['numerazione delle fatture', 'company-tab-invoiceNumbering'],
  ['buoni pasto', 'company-tab-mealVoucherIssuers'],
  ['app clienti', 'company-tab-customerApp'],
  ['acquisti del cliente', 'contact-tab-purchases'],
  ['carte del cliente', 'contact-tab-fidelity', 3],
  ['permessi di un utente', 'user-tab-permissions'],
  ['turni di lavoro', 'user-tab-shifts'],
  ['permessi della cassa', 'user-tab-pos', 3],
  ['consegna a domicilio', 'place-settings-delivery'],
  ['prenotazioni', 'place-settings-reservations'],
  ['impostazioni pagamenti', 'place-settings-payments'],
  ['layout dello scontrino', 'place-settings-print'],
  ['display esterno', 'place-settings-external-display'],
  ['impostazioni rivenditore', 'place-settings-dealer'],
  ['self ordering', 'place-settings-self-ordering', 3],

  // Typos
  ['prdotti', 'products-list'],
  ['statistche di ieri', 'stats-dashboard-yesterday'],
  ['fatturazione elettroncia', 'e-invoicing'],
  ['depositti', 'place-tab-storages'],
  ['utnti', 'users'],
  ['cestno', 'trash'],
  ['promozoni', 'promotions'],
  ['aggiungi un cliete', 'contacts-new'],

  // Spoken phrases
  ['voglio vedere gli incassi di oggi', 'stats-dashboard-today', 3],
  ['come cambio il prezzo di un prodotto', 'product-tab-prices', 3],
  ['come cambio la password', 'profile', 3],
  ['come collego una nuova cassa', 'place-tab-devices', 3],
  ['devo esportare i clienti in excel', 'contacts-import-export'],
  ['caricare i clienti da excel', 'contacts-import-export'],
  ['mi serve la lista dei fornitori', 'contacts-kind-suppliers', 3],
  ['chi ha modificato un prodotto', 'activity-log', 3],
  ['ripristinare un utente cancellato', 'trash-users', 3],
  ['quali sono le novità', 'releases'],
  ["come creo un'etichetta per i clienti", 'crm-tags-new', 3],
  ['come aggiungo un negozio', 'places-new'],
  ['dove vedo i compleanni', 'crm-birthdays'],
  ['configurare le sale del ristorante', 'place-tab-rooms', 3],
  ['vedere le vendite per categoria', 'stats-categories-categories', 3],
  ['incassi per cameriere', 'stats-operators-takings', 3],
  ['a che ora vendo di più', 'stats-time-slots-hours', 3],
  ['sessioni attive', 'profile-sessions'],
  ['app collegate', 'profile-mcp-grants'],
  ['stato tavoli', 'table-states'],
  ['conti aperti', 'table-states'],
  ['tavoli aperti', 'table-states', 3],
  ['coperti dei tavoli', 'table-states', 3],
  ['preconto', 'table-states', 3],
  ['conti fermi', 'table-states', 3],
  ['pulire i conti dei tavoli', 'table-states-clear', 3],
  ['cancellare i conti aperti di un punto vendita', 'table-states-clear', 3],

  // Actions explained on their own by the manual
  ['eliminare definitivamente un utente', 'users-delete'],
  ['come cancello un utente per sempre', 'users-delete', 3],
  ['eliminare un punto vendita', 'places-trash'],
  ['cestinare un negozio', 'places-trash', 3],
  // Same page as the import and export entry, which wins the tie (menu first).
  ['importare il catalogo', 'catalog-import', 2],
  ['importare i prodotti da excel', 'catalog-import', 3],
  ['importare i contatti', 'contacts-import', 2],
  ['importare le carte fedeltà', 'cards-import', 2],
  ['creare tessere in blocco', 'cards-import', 3],
];

/** Searches that need a store administrator (the MCP pages are for SA only). */
const GOLDEN_SA: readonly Golden[] = [
  ['token mcp', 'profile-mcp-tokens'],
  ['dove collego claude', 'profile-mcp-guide', 3],
  ['guida mcp', 'profile-mcp-guide'],
  ['impostazioni del gruppo', 'account-group', 3],
];

function misses(golden: readonly Golden[], ranked: (query: string) => string[]): string[] {
  return golden.flatMap(([query, id, within = 1]) => {
    const found = ranked(query).slice(0, within);
    return found.includes(id)
      ? []
      : [`"${query}" -> ${id} not in [${ranked(query).slice(0, 4).join(', ')}]`];
  });
}

describe('golden searches', () => {
  it('has at least 150 sample searches', () => {
    expect(GOLDEN.length + GOLDEN_SA.length).toBeGreaterThanOrEqual(150);
  });

  it('finds every expected entry with full access (PSA with a working group)', () => {
    const { service } = searchWorld();
    expect(misses(GOLDEN, (query) => service.search(query).map((result) => result.id))).toEqual([]);
  });

  it('finds the pages only a store administrator has', () => {
    const { service } = searchWorld({ role: 'SA' });
    expect(misses(GOLDEN_SA, (query) => service.search(query).map((result) => result.id))).toEqual(
      [],
    );
  });

  afterEach(() => TestBed.resetTestingModule());
});
