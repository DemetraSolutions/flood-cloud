import { IconName } from '../../shared/ui/icon/icons';
import { ACTIVATION_TABS } from '../../features/activations/activations.types';
import { COMPANY_SECTIONS, COMPANY_TAB_RULES } from '../../features/companies/company.types';
import {
  CONTACT_KINDS,
  CONTACT_SECTIONS,
  CONTACT_TAB_RULES,
} from '../../features/contacts/contact.types';
import { GROUP_SECTIONS } from '../../features/groups/group.types';
import { PLACE_TAB_RULES, PLACE_TABS, SETTINGS_ENTRIES } from '../../features/places/place-nav';
import {
  CATEGORY_SECTIONS,
  CATEGORY_TAB_RULES,
} from '../../features/product-categories/category.types';
import {
  FAMILIES,
  PRODUCT_SECTIONS,
  PRODUCT_TAB_RULES,
} from '../../features/products/product.types';
import { CATEGORIES_TABS } from '../../features/stats/categories/categories-views';
import { CHANNELS_TABS } from '../../features/stats/channels/channels-views';
import { CUSTOMERS_TABS } from '../../features/stats/customers/customers-views';
import { DASHBOARD_TABS } from '../../features/stats/dashboard/dashboard-views';
import { OPERATORS_TABS } from '../../features/stats/operators/operators-views';
import { PAYMENTS_TABS } from '../../features/stats/payments/payments-views';
import { SALES_TABS } from '../../features/stats/sales/sales-views';
import { TGM_TABS } from '../../features/stats/tgm/tgm-views';
import { TIME_SLOTS_TABS } from '../../features/stats/time-slots/time-slots-views';
import {
  DELETE_PERMISSION,
  GroupTrashKind,
  READ_PERMISSION,
  RESTORE_PERMISSION,
  TRASH_KINDS,
  TrashKind,
} from '../../features/trash/trash.types';
import { USER_SECTIONS, USER_TAB_RULES } from '../../features/users/user.types';
import { TabRule } from '../groups/tab-rule';
import { AccessConditions, MENU, MenuItem } from '../layout/menu';
import { SearchEntryKind } from './search-engine';

/** Where an entry leads: the fields that decide its router link (see `menuLink`). */
export interface EntryLink {
  /** Router link of the entry (the fallback of a group page while no group is selected). */
  readonly route: string;
  /** Page of the working group (`/groups/{id}/<groupPath>`). */
  readonly groupPath?: string;
  /** Cross-group page a PSA or dealer with no working group goes to instead of the chooser. */
  readonly allRoute?: string;
  /** Query parameters of the link (the tab or the kind to open). */
  readonly queryParams?: Readonly<Record<string, string>>;
}

/**
 * An entry of the search: a page, a tab, an action. Visibility uses the same conditions as the
 * menu (`isAllowed`), and they are checked against the route guards by a test.
 */
export interface SearchEntry extends AccessConditions, EntryLink {
  /** Stable identifier (a menu id for the entries derived from the menu). */
  readonly id: string;
  /** Dictionary key of the label. */
  readonly labelKey: string;
  /** Dictionary key(s) of the parent label (menu group, page): the path to the entry. */
  readonly parentLabelKey?: string | readonly string[];
  /** Curated Italian keywords and phrases: what the user may type for this entry only. */
  readonly keywords: readonly string[];
  readonly kind: SearchEntryKind;
  /**
   * Curated words (or synonym phrases) for which the entry is THE main destination of the search
   * (see `SearchDocument.primaryFor`): each word belongs to at most one entry.
   */
  readonly primaryFor?: readonly string[];
  readonly icon: IconName;
  /**
   * Dictionary key of a note for entries that cannot open the exact place (a dialog opened by a
   * button, a tab of a record): where the function is.
   */
  readonly hintKey?: string;
  /**
   * What the guards of the route the entry opens check, when that is narrower than the entry's
   * own conditions (the permission of the button of a dialog, the condition of a tab of a
   * record). The route-coherence test checks the guards against these.
   */
  readonly opens?: AccessConditions;
  /**
   * Whether the entry is a condition of the user manual only: it decides which sections of the
   * manual a user reads (the steps to change something are hidden from who can only read it), and
   * it never reaches the search. `SearchIndexService` keeps it out of the index, of the results
   * and of `resolve`, so an `entry:` link to it is drawn as plain text.
   */
  readonly manualOnly?: true;
}

/**
 * Keywords of the menu entries, by menu id. Every leaf of the menu needs its own (a test checks
 * both directions), so a new menu entry cannot be forgotten by the search.
 */
export const MENU_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  home: ['pagina iniziale', 'home page', 'inizio', 'benvenuto'],
  profile: [
    'il mio profilo',
    'dati personali',
    'cambiare password',
    'cambio password',
    'modificare password',
    'pin personale',
    'tema scuro',
    'lingua',
  ],
  users: ['utenti', 'operatori', 'collaboratori', 'dipendenti', 'elenco utenti', 'personale'],
  dealers: ['rivenditori', 'partner', 'agenzie', 'distributori'],
  groups: ['elenco gruppi', 'gruppi cliente', 'tenant', 'gestione gruppi', 'sospendere un gruppo', 'selezione multipla', 'in blocco', 'mettere più gruppi nel cestino', 'piano del gruppo', 'scadenza del gruppo', 'data di inserimento del gruppo'],
  'account-group': ['il mio gruppo', 'impostazioni del gruppo', 'dati del gruppo', 'moduli attivi'],
  'account-companies': [
    'ragione sociale',
    'partita iva',
    'società',
    'dati fiscali',
    'intestatario',
  ],
  'account-places': ['negozi', 'locali', 'sedi', 'sede', 'ristoranti', 'bar', 'esercizi'],
  companies: ['ragione sociale', 'partita iva', 'società', 'dati fiscali', 'intestatario', 'selezione multipla', 'in blocco', 'mettere più aziende nel cestino', 'scadenza della licenza'],
  places: ['negozi', 'locali', 'sedi', 'sede', 'ristoranti', 'bar', 'esercizi', 'selezione multipla', 'in blocco', 'mettere più punti vendita nel cestino'],
  'fidelity-cards': [
    'carte fedeltà',
    'tessere',
    'tessere cliente',
    'saldo punti',
    'carte prepagate',
  ],
  'card-types': ['tipologie di carta', 'tipi di tessera', 'modelli di carta'],
  'points-collections': ['raccolta punti', 'accumulo punti', 'campagne punti', 'punti fedeltà'],
  'prize-catalogues': ['premi', 'catalogo premi', 'omaggi', 'riscatto punti'],
  'product-favorites': [
    'preferiti',
    'prodotti preferiti',
    'pulsanti rapidi',
    'tasti rapidi della cassa',
  ],
  'products-list': [
    'articoli',
    'anagrafica articoli',
    'catalogo prodotti',
    'codici a barre',
    'elenco prodotti',
  ],
  'services-list': ['servizi', 'prestazioni', 'trattamenti', 'appuntamenti'],
  'modifiers-list': ['varianti', 'aggiunte', 'extra', 'opzioni del prodotto', 'senza'],
  'tobacco-products-list': [
    'tabacchi',
    'sigarette',
    'giochi',
    'monopolio',
    'lotto',
    'gratta e vinci',
  ],
  'product-categories': ['categorie', 'famiglie', 'gruppi di prodotti', 'albero delle categorie', 'selezione multipla', 'in blocco', 'elimina più categorie'],
  'product-departments': ['reparti', 'settori', 'reparti della cassa', 'iva del reparto', 'selezione multipla', 'in blocco', 'elimina più reparti'],
  'product-brands': ['marche', 'marchi', 'produttori', 'brand', 'selezione multipla', 'in blocco', 'elimina più marche'],
  media: [
    'media',
    'immagini',
    'foto',
    'fotografie',
    'libreria delle immagini',
    'libreria media',
    'galleria',
    'loghi',
    'caricare un immagine',
    'caricare una foto',
    'testo alternativo',
    'immagini nel cestino',
    'eliminare un immagine',
  ],
  'product-attribute-groups': ['attributi', 'caratteristiche', 'allergeni', 'gruppi di attributi'],
  'contacts-list': ['clienti', 'fornitori', 'rubrica', 'clienti e fornitori', 'lista clienti'],
  'contact-groups': [
    'gruppi di clienti',
    'categorie dei clienti',
    'gruppi di contatti',
    'liste di contatti',
  ],
  'documents-invoices': [
    'fatture',
    'fatture emesse',
    'fatture elettroniche',
    'fatture di vendita',
    'documenti fiscali',
    'invio allo sdi',
    'xml della fattura',
    'esportare le fatture in excel',
    'csv delle fatture',
  ],
  'documents-credit-notes': ['note di credito', 'note credito', 'storno fattura', 'resi fatturati'],
  'documents-delivery-notes': ['ddt', 'documenti di trasporto', 'bolle', 'bolle di consegna', 'documento di trasporto', 'selezione multipla', 'in blocco', 'elimina più documenti'],
  'documents-estimates': ['preventivi', 'preventivo', 'preventivi ai clienti', 'offerte', 'offerte ai clienti', 'offerta al cliente', 'selezione multipla', 'in blocco', 'elimina più preventivi'],
  'documents-proforma': ['proforma', 'fatture proforma', 'fattura pro forma', 'pro forma', 'selezione multipla', 'in blocco', 'elimina più proforma'],
  'documents-customer-orders': ['ordini cliente', 'ordini dei clienti', 'ordini ricevuti', 'ordini da evadere', 'selezione multipla', 'in blocco', 'elimina più ordini'],
  'documents-supplier-orders': ['ordini fornitore', 'ordini ai fornitori', 'ordini di acquisto', 'riordino', 'file per Logista', 'esportare ordine per Logista', 'caricare ordine a magazzino', 'carico merce da ordine', 'lotto del carico da ordine', 'matricole del carico da ordine', 'selezione multipla', 'in blocco', 'elimina più ordini'],
  'documents-passive-invoices': [
    'fatture passive',
    'fatture di acquisto',
    'fatture ricevute',
    'fatture dei fornitori',
    'carico da fattura',
    'caricare una fattura xml',
  ],
  'documents-receipts': [
    'scontrini',
    'scontrini emessi',
    'elenco degli scontrini',
    'scontrini fiscali',
    'incassi per scontrino',
    'esportare gli scontrini',
    'csv degli scontrini',
    'matricole rese',
    'rendere una matricola',
    'lotto della vendita',
    'excel degli scontrini',
    'azzerare fatturato',
    'scontrini non fatturati',
    'fattura riepilogativa degli scontrini',
    'fattura differita da scontrini',
    'selezione multipla',
    'in blocco',
    'azzera stato',
    'azzerare lo stato fatturato',
    'crea fatture dagli scontrini',
    'fattura riepilogativa da scontrini',
  ],
  'documents-charges': [
    'addebiti',
    'addebiti in camera',
    'addebiti alle camere',
    'conto in camera',
    'camere d albergo',
    'hotel',
    'addebiti non fatturati',
    'fattura riepilogativa degli addebiti',
    'selezione multipla',
    'in blocco',
    'azzera stato',
    'crea fatture dagli addebiti',
  ],
  'warehouse-movements': [
    'magazzino',
    'movimenti di magazzino',
    'carico di magazzino',
    'scarico di magazzino',
    'rettifica di inventario',
    'trasferimento tra depositi',
    'produzione',
    'annullare un movimento',
    'movimenti generati da un inventario',
    'selezione multipla',
    'in blocco',
    'annulla movimenti',
    'annullare più movimenti',
  ],
  'warehouse-stock': [
    'giacenze',
    'giacenza attuale',
    'scorta',
    'scorte',
    'stock',
    'quanta merce ho',
    'merce in deposito',
    'valore del magazzino',
    'valorizzazione del magazzino',
    'sottoscorta',
    'giacenze negative',
    'esportare le giacenze',
    'excel delle giacenze',
    'scaricare le giacenze',
  ],
  'warehouse-stock-at-date': [
    'inventario a data',
    'giacenza a una data',
    'giacenza alla data',
    'magazzino a una certa data',
    'valore del magazzino a fine anno',
    'inventario di fine anno',
    'esportare inventario',
    'excel della giacenza alla data',
  ],
  'warehouse-movements-print': [
    'stampa dei movimenti',
    'stampare i movimenti di magazzino',
    'registro dei movimenti',
    'movimenti per prodotto',
    'esportare i movimenti',
    'csv dei movimenti',
    'excel dei movimenti',
  ],
  'warehouse-inventories': [
    'inventari',
    'inventario',
    'conta',
    'contare la merce',
    'conta del magazzino',
    'conta cieca',
    'differenze di inventario',
    'confermare un inventario',
    'rettifica da inventario',
    'inventario per lotto',
    'contare per lotto',
    'contare le matricole',
    'inventario delle matricole',
  ],
  'warehouse-lots-stock': [
    'giacenza per lotto',
    'giacenze per lotto',
    'lotti in magazzino',
    'quanti pezzi per lotto',
    'merce per lotto',
    'lotti scaduti',
    'esportare i lotti',
    'excel dei lotti',
  ],
  'warehouse-lots-expiring': [
    'lotti in scadenza',
    'scadenze',
    'scadenze della merce',
    'merce in scadenza',
    'prodotti in scadenza',
    'merce scaduta',
    'cosa scade',
    'data di scadenza',
  ],
  'warehouse-serials': [
    'matricole',
    'matricole in magazzino',
    'numeri di serie',
    'seriali in giacenza',
    'dove si trova una matricola',
    'cercare una matricola',
    'numero di serie',
  ],
  'warehouse-traceability': [
    'tracciabilita',
    'tracciabilità',
    'rintracciare un lotto',
    'rintracciare matricola',
    'storia di un lotto',
    'storia di una matricola',
    'dove e finito un lotto',
    'richiamo prodotto',
    'a chi ho venduto il lotto',
  ],
  'warehouse-reorder': [
    'riordino',
    'riordino merce',
    'sottoscorta',
    'prodotti sotto scorta',
    'ordine al fornitore',
    'ordine fornitore dal magazzino',
    'merce da ordinare',
  ],
  'warehouse-tools': [
    'azzerare il magazzino',
    'azzera deposito',
    'azzeramento del deposito',
    'cancellare i movimenti',
    'ripartire da zero',
    'reset del magazzino',
    'strumenti del magazzino',
  ],
  'documents-closures': [
    'chiusure',
    'chiusure di cassa',
    'chiusure fiscali',
    'chiusura giornaliera',
    'scontrini della giornata',
    'importo della stampante',
    'iva per aliquota',
    'esportare le chiusure',
    'csv delle chiusure',
    'excel delle chiusure',
  ],
  'documents-shifts': [
    'turni',
    'turni di cassa',
    'fondo cassa',
    'cassetto',
    'entrate e uscite di cassa',
    'conteggio del contante',
    'tagli del contante',
    'movimenti di cassa',
    'esportare le distinte dei turni',
    'distinte di cassa in excel',
    'movimenti di cassa in csv',
  ],
  'documents-workshifts': [
    'turni di lavoro',
    'ore lavorate',
    'durata del turno',
    'presenze degli operatori',
    'turni aperti',
  ],
  'documents-tickets': [
    'ticket',
    'buoni pasto',
    'ticket restaurant',
    'buoni pasto per fornitore',
    'tagli dei buoni',
    'vendite pagate con buoni',
    'riepilogo dei ticket',
  ],
  'documents-receipts-invoices': [
    'corrispettivi',
    'corrispettivi e fatture',
    'registro dei corrispettivi',
    'registro corrispettivi',
    'chiusure giornaliere fiscali',
    'corrispettivi giornalieri',
    'corrispettivi del mese',
    'incassi e fatture del mese',
    'totali giornalieri',
    'riepilogo mensile',
    'iva dei corrispettivi',
    'liquidazione iva',
    'scontrini fatturati',
    'scontrini poi fatturati',
    'fatture per tipo',
    'td24 da scontrini',
    'numerazione delle fatture',
    'buchi nella numerazione',
    'anomalie delle chiusure',
    'esportare i corrispettivi in excel',
  ],
  'stats-dashboard': ['dashboard', 'cruscotto', 'andamento', 'riepilogo', 'incassi di oggi'],
  'stats-sales': ['vendite', 'incassi', 'fatturato', 'scontrini', 'venduto'],
  'stats-payments': ['pagamenti', 'metodi di pagamento', 'contanti', 'carte di credito', 'pos'],
  'stats-devices': ['dispositivi', 'casse', 'terminali', 'vendite per cassa'],
  'stats-channels': ['canali di vendita', 'ordini online', 'consegna', 'asporto', 'self ordering'],
  'stats-time-slots': [
    'fasce orarie',
    'ore di punta',
    'orari di punta',
    'affluenza',
    'pranzo e cena',
  ],
  'stats-categories': [
    'prodotti più venduti',
    'classifica prodotti',
    'top prodotti',
    'margini',
    'categorie e prodotti',
  ],
  'stats-operators': ['camerieri', 'cassieri', 'mance', 'incassi per operatore', 'chi ha venduto'],
  'stats-customers': [
    'clienti migliori',
    'spesa per cliente',
    'top clienti',
    'statistiche clienti',
    'riassunto del crm',
    'quota incasso clienti identificati',
    'vendite con cliente identificato',
  ],
  'stats-advanced': [
    'report avanzato',
    'report personalizzato',
    'estrazione dati',
    'report dettagliato',
    'chiusure',
  ],
  'stats-compare': [
    'confrontare periodi',
    'anno su anno',
    'mese su mese',
    'differenze tra periodi',
  ],
  'stats-tgm': [
    'tabacchi giochi monopolio',
    'vincite',
    'giochi',
    'lotto',
    'statistiche tabaccheria',
  ],
  'table-states': [
    'stato tavoli',
    'tavoli',
    'conti aperti',
    'conti dei tavoli',
    'sale',
    'coperti',
    'preconto',
    'ristorazione',
    'comande',
    'tavoli occupati',
    'tavoli aperti',
    'conto del tavolo',
    'conti fermi',
  ],
  'rooms-log': [
    'registro sale',
    'log sale',
    'registro eventi',
    'log tavoli',
    'cancellazioni tavoli',
    'tavoli cancellati',
    'prodotti eliminati',
    'prodotti cancellati',
    'cambio prezzo',
    'cambio quantità',
    'sconto sul totale',
    'richieste di preconto',
    'spostamento prodotti',
    'attività operatori',
    'azioni dei camerieri',
    'storico sala',
  ],
  'integration-orders': [
    'ordini delle integrazioni',
    'ordini',
    'ordine',
    'delivery',
    'asporto',
    'consegne',
    'consegna a domicilio',
    'self-ordering',
    'ordini dal tavolo',
    'yellgo',
    'leggimenu',
    'integrazioni',
    'ordini arrivati',
    'ordini ricevuti',
    'ordini annullati',
    'provider degli ordini',
    'ordini online',
    'ordini api',
    'ordini delle api pubbliche',
    'ordini dal sito',
    'in ritardo',
    'ordini in ritardo',
    'consegnato al negozio',
    'ordini non consegnati',
    'stato dell\'ordine',
    'ordini in preparazione',
    'ordini in consegna',
  ],
  'table-reservations': [
    'prenotazioni tavoli',
    'prenotazioni ristorante',
    'coperti prenotati',
    'da confermare',
    'tavoli prenotati',
    'prenotare un tavolo',
    'lista di attesa',
    'ristorazione',
    'prenotazioni online',
    'prenotazioni api',
    'prenotazioni dalle api pubbliche',
    'prenotazioni dal sito',
    'prenotazioni annullate',
  ],
  calendar: [
    'calendario',
    'agenda',
    'appuntamenti',
    'prenotazioni',
    'prenotare un appuntamento',
    'nuova prenotazione',
    'disponibilità',
    'orari liberi',
    'operatori',
    'turni degli operatori',
    'festività',
    'festivi',
    'spostare un appuntamento',
    'stampare un appuntamento',
    'parrucchiere',
    'estetista',
  ],
  crm: [
    'crm',
    'fidelizzazione',
    'tag clienti',
    'segmenti clienti',
    'analisi clienti',
    'compleanni',
    'marketing',
  ],
  promotions: [
    'promozioni',
    'saldi',
    'campagne di sconto',
    'prezzi speciali',
    'happy hour',
    'coupon',
  ],
  flite: [
    'fLite',
    'flite',
    'f-lite',
    'account lite',
    'account fLite',
    'clienti fLite',
    'licenze fLite',
    'abbonamenti fLite',
    'app fLite',
  ],
  activations: [
    'attivazioni',
    'licenze',
    'fatture dei rivenditori',
    'estratto conto dealer',
    'esportare le attivazioni',
    'excel del prospetto dealer',
    'canoni',
    'abbonamenti',
  ],
  'activations-stats': [
    'statistiche delle attivazioni',
    'ricavi dei canoni',
    'proiezione annua',
    'punti vendita per piano',
    'andamento delle attivazioni',
    'grafici dei canoni',
    'ricavi per rivenditore',
  ],
  'new-customer': [
    'tenant',
    'onboarding',
    'nuova installazione',
    'attivare un nuovo gruppo',
    'procedura guidata',
    'configurazione iniziale',
  ],
  diagnostics: [
    'diagnostica',
    'controllo',
    'stato dei punti vendita',
    'dispositivi offline',
    'problemi',
    'verifica connessione',
    'esportare la diagnostica',
    'excel dei dispositivi',
  ],
  'error-documents': [
    'documenti in errore',
    'documenti falliti',
    'fatture rifiutate',
    'scontrini non inviati',
    'errori di invio',
    'esportare i documenti in errore',
    'excel dei documenti in errore',
  ],
  tobaccos: ['listino tabacchi', 'prezzi sigarette', 'monopoli', 'listino dei monopoli'],
  'e-invoicing': [
    'sdi',
    'account aruba',
    'provider fattura elettronica',
    'invio fatture',
    'credenziali sdi',
  ],
  integrators: [
    'integratori di piattaforma',
    'integratori',
    'flood pay',
    'qodeup',
    'api partner',
    'partner di piattaforma',
    'pagamenti al tavolo',
    'chiavi pubbliche degli integratori',
    'sospendere un integratore',
    'revocare un integratore',
    'terze parti',
  ],
  'catalog-import-export': [
    'importare prodotti',
    'esportare prodotti',
    'excel prodotti',
    'aggiornamento massivo prodotti',
    'esportare il catalogo',
  ],
  'contacts-import-export': [
    'importare contatti',
    'esportare contatti',
    'excel clienti',
    'caricare clienti',
    'esportare i clienti',
  ],
  'cards-import-export': [
    'importare carte',
    'esportare carte',
    'excel tessere',
    'caricare carte fedeltà',
  ],
  'deferred-invoices': [
    'fatture differite',
    'fattura differita',
    'fatture riepilogative',
    'fattura riepilogativa',
    'fatturare i ddt',
    'fatturare gli scontrini non riscossi',
    'scontrini non riscossi',
    'addebiti non riscossi',
    'fatturare gli addebiti',
    'td24',
    'fatturazione di fine mese',
    'fatture di fine mese',
    'esportare le fatture differite',
    'excel delle differite',
    'fatturare più scontrini in una fattura',
    'documenti di trasporto da fatturare',
    'ddt da fatturare',
    'ddt non fatturati',
  ],
  'tobacco-sync': [
    'sincronizzare tabacchi',
    'aggiornare il listino tabacchi',
    'allineare i tabacchi',
    'monopoli sincronizzazione',
  ],
  'email-templates': [
    'modelli di email',
    'messaggi automatici',
    'testo della mail',
    'email ai clienti',
    'newsletter',
    'comunicazioni',
  ],
  'price-list': [
    'listino servizi',
    'prezzi dei servizi',
    'tariffe della piattaforma',
    'costi dei servizi',
    'canone',
  ],
  countries: ['paesi', 'stati', 'nazioni', 'province', 'codici paese'],
  security: [
    'criteri di sicurezza',
    'politica delle password',
    'scadenza password',
    'blocco account',
    'autenticazione',
    'interruttore degli integratori',
    'spegnere le api degli integratori',
    'kill switch',
  ],
  releases: ['release', 'novità', 'aggiornamenti', 'versioni', 'note di rilascio'],
  trash: ['elementi eliminati', 'ripristinare', 'recuperare', 'recupero dati', 'eliminazioni'],
  'activity-log': [
    'chi ha fatto cosa',
    'chi ha modificato un prodotto',
    'chi ha modificato un cliente',
    'chi ha eliminato',
    'audit',
    'cronologia delle modifiche',
    'modifiche',
    'tracciamento',
    'segnalazioni di sicurezza',
  ],
  manual: [
    'manuale utente',
    'guida',
    'guida in linea',
    'aiuto',
    'help',
    'istruzioni',
    'documentazione',
    'come si fa',
    'tutorial',
    'assistenza',
  ],
};

/** Menu entries that are transfers (import and export). */
const TRANSFER_MENU_IDS: ReadonlySet<string> = new Set([
  'catalog-import-export',
  'contacts-import-export',
  'cards-import-export',
]);

/** Menu entries that create something. */
const CREATE_MENU_IDS: ReadonlySet<string> = new Set(['new-customer']);

/**
 * Labels the search shows instead of the menu's, where the menu label would collide with another
 * entry ("Nuovo cliente" is a contact for the user, a group for the platform).
 */
const MENU_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  'new-customer': 'SEARCH.NEW_CUSTOMER',
};

const KIND_ICON: Readonly<Record<SearchEntryKind, IconName>> = {
  page: 'list',
  tab: 'layers',
  create: 'plus',
  transfer: 'refresh',
};

/**
 * Conditions a leaf of the menu inherits from the group it is in (a leaf is visible only when
 * its group is): the roles narrow down, the excluded roles and the permissions add up, and the
 * group flags apply to the whole group. The groups of the menu use only these (a test checks it).
 *
 * @param parent The group of the menu.
 * @param child The leaf.
 * @returns The conditions of the leaf plus the ones of its group.
 */
export function inheritedConditions(parent: MenuItem, child: MenuItem): AccessConditions {
  const conditions: { -readonly [K in keyof AccessConditions]: AccessConditions[K] } = {
    ...conditionsOf(child),
  };
  if (parent.roles !== undefined) {
    const own = child.roles;
    conditions.roles =
      own === undefined ? parent.roles : own.filter((r) => parent.roles?.includes(r));
  }
  if (parent.exceptRoles !== undefined) {
    conditions.exceptRoles = [...new Set([...parent.exceptRoles, ...(child.exceptRoles ?? [])])];
  }
  if (parent.permissions !== undefined) {
    conditions.permissions = [...new Set([...parent.permissions, ...(child.permissions ?? [])])];
  }
  if (parent.requiresGroup !== undefined) {
    conditions.requiresGroup = parent.requiresGroup;
  }
  if (parent.withoutGroup !== undefined) {
    conditions.withoutGroup = parent.withoutGroup;
  }
  return conditions;
}

/** The access conditions of a menu item: everything but its identity, texts and link. */
function conditionsOf(item: MenuItem): AccessConditions {
  const {
    id: _id,
    labelKey: _labelKey,
    icon: _icon,
    route: _route,
    groupPath: _groupPath,
    allRoute: _allRoute,
    alsoActiveFor: _alsoActiveFor,
    carriesQuery: _carriesQuery,
    badge: _badge,
    children: _children,
    ...conditions
  } = item;
  return conditions;
}

/** The entries of the menu leaves, in menu order: the menu is the single source of pages. */
function menuEntries(items: readonly MenuItem[]): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const visit = (list: readonly MenuItem[], parent: MenuItem | null): void => {
    for (const item of list) {
      if (item.children !== undefined) {
        visit(item.children, item);
        continue;
      }
      const kind: SearchEntryKind = TRANSFER_MENU_IDS.has(item.id)
        ? 'transfer'
        : CREATE_MENU_IDS.has(item.id)
          ? 'create'
          : 'page';
      entries.push({
        ...(parent === null ? conditionsOf(item) : inheritedConditions(parent, item)),
        id: item.id,
        labelKey: MENU_LABEL_OVERRIDES[item.id] ?? item.labelKey,
        parentLabelKey: parent?.labelKey,
        keywords: MENU_KEYWORDS[item.id],
        kind,
        icon: item.icon,
        route: item.route,
        groupPath: item.groupPath,
        allRoute: item.allRoute,
      });
    }
  };
  visit(items, null);
  return entries;
}

/** Page of the working group. */
const group = (groupPath: string, queryParams?: Record<string, string>): EntryLink => ({
  route: '/groups',
  groupPath,
  ...(queryParams === undefined ? {} : { queryParams }),
});

/** An access condition for a page of the working group. */
const inGroup = (permission: string, more: AccessConditions = {}): AccessConditions => ({
  requiresGroup: true,
  permission,
  ...more,
});

/** Adds the write permission of a button to the conditions of the page that holds it. */
function withWrite(page: AccessConditions, ...write: string[]): AccessConditions {
  return { ...page, permissions: [...(page.permissions ?? []), ...write] };
}

interface Extra {
  readonly parent?: string | readonly string[];
  readonly icon?: IconName;
  readonly hint?: string;
  readonly opens?: AccessConditions;
}

function make(
  id: string,
  labelKey: string,
  kind: SearchEntryKind,
  link: EntryLink,
  access: AccessConditions,
  keywords: readonly string[],
  extra: Extra = {},
): SearchEntry {
  return {
    id,
    labelKey,
    parentLabelKey: extra.parent,
    keywords,
    kind,
    icon: extra.icon ?? KIND_ICON[kind],
    ...link,
    ...access,
    hintKey: extra.hint,
    opens: extra.opens,
  };
}

const NEW_BUTTON = 'SEARCH.HINT.NEW_BUTTON';

/** A routed page that creates something (`.../new`). */
function create(
  id: string,
  labelKey: string,
  link: EntryLink,
  access: AccessConditions,
  keywords: readonly string[],
  parent?: string | readonly string[],
): SearchEntry {
  return make(id, labelKey, 'create', link, access, keywords, { parent });
}

/** A creation done with a dialog opened from a page: the entry opens the page and says which button. */
function dialog(
  id: string,
  labelKey: string,
  groupPath: string,
  page: AccessConditions,
  write: string,
  keywords: readonly string[],
  parent?: string | readonly string[],
): SearchEntry {
  return make(id, labelKey, 'create', group(groupPath), withWrite(page, write), keywords, {
    parent,
    hint: NEW_BUTTON,
    opens: page,
  });
}

/** A tab of a page of an area, addressed by the URL. */
function tab(
  id: string,
  labelKey: string,
  link: EntryLink,
  access: AccessConditions,
  keywords: readonly string[],
  parent: string | readonly string[],
): SearchEntry {
  return make(id, labelKey, 'tab', link, access, keywords, { parent });
}

/** A tab of a record page: the entry opens the list and says where the function is. */
function recordTab(
  id: string,
  labelKey: string,
  link: EntryLink,
  list: AccessConditions,
  own: AccessConditions,
  keywords: readonly string[],
  parent: string | readonly string[],
  hint: string,
): SearchEntry {
  const access: AccessConditions = {
    ...list,
    ...own,
    permissions: [...(list.permissions ?? []), ...(own.permissions ?? [])],
  };
  return make(id, labelKey, 'tab', link, access, keywords, { parent, hint, opens: list });
}

const PRIVILEGED = ['PSA', 'D'] as const;

/**
 * The conditions of a tab of a record from the rule table its page uses (module, privileged roles
 * that skip it, extra permission), so that the page and the search share one definition.
 */
export function tabConditions(
  rules: Readonly<Record<string, TabRule | undefined>>,
  id: string,
): AccessConditions {
  const rule = rules[id];
  return {
    ...(rule?.feature === undefined ? {} : { feature: rule.feature }),
    ...(rule?.privilegedSkipsFeature === true ? { featureUnlessRoles: PRIVILEGED } : {}),
    ...(rule?.permission === undefined ? {} : { permissions: [rule.permission] }),
  };
}

// ---- Pages that are not in the menu ----------------------------------------------------------

const PROFILE_PAGES: SearchEntry[] = [
  make(
    'profile-sessions',
    'PROFILE.SESSIONS',
    'page',
    { route: '/profile/sessions' },
    { permission: 'profile:read' },
    [
      'dispositivi collegati',
      'sessioni aperte',
      'uscire da tutti i dispositivi',
      'chiudere sessione',
      'accessi recenti',
    ],
    { parent: 'MENU.PROFILE', icon: 'shield' },
  ),
  make(
    'profile-mcp-tokens',
    'PROFILE.MCP_TOKENS',
    'page',
    { route: '/profile/mcp-tokens' },
    { permission: 'profile:read', roles: ['SA'] },
    [
      'token mcp',
      'token personale',
      'chiave per assistente ai',
      'claude',
      'codex',
      'antigravity',
      'tendenze dei clienti',
    ],
    { parent: 'MENU.PROFILE', icon: 'shield' },
  ),
  make(
    'profile-mcp-guide',
    'PROFILE.MCP_GUIDE',
    'page',
    { route: '/profile/mcp-guide' },
    { permission: 'profile:read', roles: ['SA'] },
    [
      'guida mcp',
      'collegare claude',
      'collegare chatgpt',
      'intelligenza artificiale',
      'server mcp',
      'assistente ai',
      'tendenze dei clienti',
    ],
    { parent: 'MENU.PROFILE', icon: 'share' },
  ),
  make(
    'profile-mcp-grants',
    'PROFILE.MCP_GRANTS',
    'page',
    { route: '/profile/mcp-grants' },
    { permission: 'profile:read' },
    ['app autorizzate', 'revocare app', 'autorizzazioni', 'applicazioni collegate'],
    { parent: 'MENU.PROFILE', icon: 'share' },
  ),
];

const GROUP_SETTINGS_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  '': [
    'dati del gruppo',
    'nome del gruppo',
    'sospendere gruppo',
    'stato del gruppo',
    'impostazioni generali del gruppo',
  ],
  features: [
    'moduli',
    'funzionalità',
    'attivare un modulo',
    'abilitare funzioni',
    'moduli del gruppo',
    'attivare i lotti',
    'attivare la tracciabilità',
    'lotti e matricole',
    'tracciabilità di lotti e matricole',
    'abilitare le scadenze',
  ],
  integrations: [
    'provider',
    'collegamenti esterni',
    'satispay',
    'dojo',
    'aruba',
    'chiavi dei provider',
    'chiave integrazione',
    'mostra chiave',
    'rigenerare chiave',
    'copiare la chiave',
  ],
  'public-api': [
    'api key',
    'chiave api',
    'api pubbliche',
    'integratori',
    'token api',
    'sviluppatori',
    'permessi della chiave',
    'chiave per ordini e prenotazioni',
  ],
  'integrator-grants': [
    'integrazioni di piattaforma',
    'autorizzare un integratore',
    'consenso agli integratori',
    'flood pay',
    'qodeup',
    'pagamenti al tavolo',
    'integratori autorizzati',
    'revocare un integratore',
    'presa visione',
    'per conto del cliente',
  ],
  'price-lists': ['listini', 'listini prezzi', 'prezzi diversi', 'listino clienti'],
  taxes: ['aliquote iva', 'iva', 'imposte', 'natura iva', 'tasse'],
  currencies: ['valute', 'cambio', 'moneta', 'euro'],
  'measure-units': ['unità di misura', 'chili', 'litri', 'pezzi', 'kg'],
  'warehouse-rules': [
    'regole di magazzino',
    'scarico magazzino',
    'carico merce',
    'movimenti di magazzino',
  ],
  'fidelity-card-rules': ['regole fedeltà', 'regole delle carte', 'punti per euro', 'regole punti'],
};

const GROUP_SETTINGS_PAGES: SearchEntry[] = GROUP_SECTIONS.map((section) => {
  const page: AccessConditions = {
    requiresGroup: true,
    permission: 'groups:read',
    ...('permission' in section ? { permissions: [section.permission] } : {}),
  };
  return make(
    `group-settings-${section.path === '' ? 'general' : section.path}`,
    `GROUP_SETTINGS.SECTION.${section.key}`,
    'page',
    group(section.path === '' ? 'settings' : `settings/${section.path}`),
    page,
    GROUP_SETTINGS_KEYWORDS[section.path],
    { parent: 'SEARCH.PARENT.GROUP_SETTINGS', icon: 'settings' },
  );
});

const CRM_ACCESS = inGroup('crm:read');
const CRM_PAGES: SearchEntry[] = [
  make(
    'crm-overview',
    'CRM.OVERVIEW.TITLE',
    'page',
    group('crm'),
    CRM_ACCESS,
    [
      'panoramica crm',
      'clienti attivi',
      'clienti dormienti',
      'nuovi clienti',
      'fedeltà dei clienti',
    ],
    { parent: 'MENU.CRM', icon: 'users' },
  ),
  make(
    'crm-customers',
    'CRM.CUSTOMERS.TITLE',
    'page',
    group('crm/customers'),
    CRM_ACCESS,
    ['elenco clienti crm', 'clienti per spesa', 'visite', 'scheda cliente', 'clienti persi', 'rfm'],
    { parent: 'MENU.CRM', icon: 'users' },
  ),
  make(
    'crm-tags',
    'CRM.TAGS.TITLE',
    'page',
    group('crm/tags'),
    CRM_ACCESS,
    ['etichette clienti', 'tag automatici', 'tag manuali', 'etichettare clienti'],
    { parent: 'MENU.CRM', icon: 'tag' },
  ),
  make(
    'crm-segments',
    'CRM.SEGMENTS.TITLE',
    'page',
    group('crm/segments'),
    CRM_ACCESS,
    ['segmenti salvati', 'gruppi dinamici di clienti', 'filtri salvati', 'target marketing'],
    { parent: 'MENU.CRM', icon: 'users' },
  ),
  make(
    'crm-birthdays',
    'CRM.BIRTHDAYS.TITLE',
    'page',
    group('crm/birthdays'),
    withWrite(CRM_ACCESS, 'contacts:read'),
    ['compleanni dei clienti', 'auguri', 'chi compie gli anni', 'date di nascita'],
    { parent: 'MENU.CRM', icon: 'gift' },
  ),
];

// ---- Routed creation pages ----------------------------------------------------------------------

const CATALOG = 'MENU.CATALOG';
const WRITE_PRODUCTS = inGroup('products:update');

const CREATE_PAGES: SearchEntry[] = [
  create(
    'products-new',
    'PRODUCTS.FAMILY.PRODUCTS.NEW',
    group(`${FAMILIES.products.segment}/new`),
    WRITE_PRODUCTS,
    [
      'aggiungere un prodotto',
      'inserire articolo',
      'creare un articolo',
      'nuovo articolo',
      'caricare un prodotto',
    ],
    CATALOG,
  ),
  create(
    'services-new',
    'PRODUCTS.FAMILY.SERVICES.NEW',
    group(`${FAMILIES.services.segment}/new`),
    inGroup('products:update', { feature: 'services' }),
    ['aggiungere un servizio', 'nuova prestazione', 'inserire un servizio'],
    CATALOG,
  ),
  create(
    'modifiers-new',
    'PRODUCTS.FAMILY.MODIFIERS.NEW',
    group(`${FAMILIES.modifiers.segment}/new`),
    inGroup('products:update', { feature: 'productsVariants' }),
    ['aggiungere una variante', 'nuovo modificatore', 'nuova aggiunta', 'creare una opzione'],
    CATALOG,
  ),
  create(
    'tobacco-products-new',
    'PRODUCTS.FAMILY.TOBACCOS.NEW_TITLE',
    group(`${FAMILIES.tgm.segment}/new`),
    inGroup('products:update', { feature: 'tobaccosGamesMonopoly' }),
    ['aggiungere un tabacco', 'nuovo gioco', 'nuova sigaretta', 'nuovo monopolio'],
    CATALOG,
  ),
  create(
    'product-categories-new',
    'PRODUCT_CATEGORIES.NEW',
    group('product-categories/new'),
    WRITE_PRODUCTS,
    ['aggiungere una categoria', 'nuova famiglia', 'creare categoria'],
    CATALOG,
  ),
  create(
    'product-departments-new',
    'PRODUCT_CATALOG.DEPARTMENTS.NEW',
    group('product-departments/new'),
    inGroup('products:update', { feature: 'cash' }),
    ['aggiungere un reparto', 'nuovo settore', 'creare reparto'],
    CATALOG,
  ),
  create(
    'product-brands-new',
    'PRODUCT_CATALOG.BRANDS.NEW',
    group('product-brands/new'),
    WRITE_PRODUCTS,
    ['aggiungere una marca', 'nuovo brand', 'nuovo marchio'],
    CATALOG,
  ),
  create(
    'warehouse-movements-new',
    'WAREHOUSE.NEW.ACTION',
    group('warehouse/movements/new'),
    withWrite(inGroup('warehouse:read', { feature: 'warehouse' }), 'warehouse:write'),
    ['nuovo movimento di magazzino', 'registrare un carico', 'fare uno scarico', 'rettifica di giacenza', 'trasferire merce', 'registrare una produzione', 'valore totale iva inclusa', 'giacenza e costi del prodotto nel movimento'],
    'MENU.WAREHOUSE',
  ),
  make(
    'warehouse-load-xml',
    'WAREHOUSE.LOAD_XML.TITLE',
    'create',
    group('warehouse/movements/new'),
    withWrite(inGroup('warehouse:read', { feature: 'warehouse' }), 'warehouse:write'),
    ['carico da fattura xml', 'caricare il magazzino da fattura', 'importare una fattura del fornitore', 'carico da xml', 'fattura elettronica del fornitore', 'carico merce da fattura'],
    {
      parent: 'MENU.WAREHOUSE',
      hint: 'SEARCH.HINT.WAREHOUSE_LOAD_XML',
      opens: withWrite(inGroup('warehouse:read', { feature: 'warehouse' }), 'warehouse:write'),
    },
  ),
  create(
    'warehouse-inventories-new',
    'WAREHOUSE.INVENTORY.NEW.TITLE',
    group('warehouse/inventories/new'),
    withWrite(inGroup('warehouse:read', { feature: 'warehouse' }), 'warehouse:write'),
    ['nuovo inventario', 'aprire un inventario', 'iniziare la conta', 'nuova conta di magazzino', 'fare l inventario'],
    'MENU.WAREHOUSE',
  ),
  create(
    'contacts-new',
    'CONTACTS.NEW',
    group('contacts/new'),
    inGroup('contacts:write'),
    [
      'aggiungere un cliente',
      'nuovo cliente',
      'nuovo fornitore',
      'inserire anagrafica',
      'registrare un cliente',
    ],
    'MENU.CONTACTS',
  ),
  create(
    'contact-groups-new',
    'CONTACT_GROUPS.NEW',
    group('contact-groups/new'),
    inGroup('contacts:write'),
    ['nuovo gruppo di clienti', 'creare lista contatti', 'aggiungere gruppo clienti'],
    'MENU.CONTACTS',
  ),
  create(
    'fidelity-cards-new',
    'FIDELITY_CARDS.NEW',
    group('fidelity/cards/new'),
    inGroup('fidelity:update'),
    ['nuova tessera', 'emettere una carta', 'creare carta fedeltà', 'assegnare una carta'],
    'MENU.FIDELITY',
  ),
  create(
    'email-templates-new',
    'EMAIL_TEMPLATES.NEW',
    group('email-templates/new'),
    inGroup('places:update', { feature: 'email' }),
    ['nuovo modello di email', 'scrivere una email', 'creare un messaggio'],
    'MENU.TOOLS',
  ),
  create(
    'companies-new',
    'COMPANIES.NEW',
    group('companies/new'),
    withWrite(inGroup('companies:read'), 'companies:create'),
    ['aggiungere un azienda', 'nuova società', 'creare ragione sociale', 'nuova partita iva'],
    'MENU.COMPANIES',
  ),
  create(
    'places-new',
    'PLACES.NEW',
    group('places/new'),
    withWrite(inGroup('places:read'), 'places:create'),
    [
      'aggiungere un negozio',
      'nuovo locale',
      'creare un punto vendita',
      'nuova sede',
      'nuovo ristorante',
    ],
    'MENU.PLACES',
  ),
  create(
    'users-new',
    'USERS.NEW',
    group('users/new'),
    withWrite(inGroup('users:read'), 'users:create'),
    [
      'aggiungere un utente',
      'nuovo operatore',
      'creare un account',
      'nuovo collaboratore',
      'dare accesso a una persona',
    ],
    'MENU.USERS',
  ),
  create(
    'platform-users-new',
    'SEARCH.CREATE.PLATFORM_USER',
    { route: '/platform/users/new' },
    withWrite({ roles: ['PSA'], permission: 'users:read' }, 'users:create'),
    [
      'nuovo utente della piattaforma',
      'nuovo amministratore',
      'utente senza gruppo',
      'nuovo utente psa',
    ],
    'MENU.USERS',
  ),
  create(
    'dealers-new',
    'DEALERS.NEW',
    { route: '/dealers/new' },
    withWrite({ roles: ['PSA'], permission: 'dealers:read' }, 'dealers:create', 'users:create'),
    ['aggiungere un rivenditore', 'nuovo partner', 'creare dealer'],
    'MENU.DEALERS',
  ),
  create(
    'flite-new',
    'FLITE.NEW',
    { route: '/flite/new' },
    withWrite({ roles: ['PSA', 'D'], permission: 'flite:read' }, 'flite:write'),
    [
      'nuovo account fLite',
      'creare un account fLite',
      'nuovo cliente fLite',
      'aggiungere un cliente fLite',
      'nuova licenza fLite',
      'nuova licenza f-lite',
      'nuovo account f-lite',
      'creazione cliente fLite',
      'wizard fLite',
      'new customer fLite',
    ],
    'MENU.FLITE',
  ),
  create(
    'crm-tags-new',
    'CRM.TAGS.NEW',
    group('crm/tags/new'),
    withWrite(CRM_ACCESS, 'crm:manage'),
    ['nuova etichetta', 'creare un tag', 'tag automatico', 'tag per i clienti'],
    'MENU.CRM',
  ),
  create(
    'crm-segments-new',
    'CRM.SEGMENTS.NEW',
    group('crm/segments/new'),
    withWrite(CRM_ACCESS, 'crm:manage'),
    ['creare un segmento', 'nuovo target', 'nuovo gruppo dinamico', 'salvare filtri clienti'],
    'MENU.CRM',
  ),
];

// ---- Creations done with a dialog ---------------------------------------------------------------

const GROUP_READ = inGroup('groups:read');
const FIDELITY_READ = inGroup('fidelity:read');
const PRODUCTS_READ = inGroup('products:read');

const DIALOG_CREATES: SearchEntry[] = [
  dialog(
    'price-lists-new',
    'CATALOG.PRICE_LISTS.NEW_TITLE',
    'settings/price-lists',
    GROUP_READ,
    'groups:update',
    ['aggiungere un listino', 'nuovo listino prezzi', 'creare listino'],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'taxes-new',
    'CATALOG.TAXES.NEW_TITLE',
    'settings/taxes',
    GROUP_READ,
    'groups:update',
    ['aggiungere un aliquota', 'nuova iva', 'creare aliquota'],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'currencies-new',
    'CATALOG.CURRENCIES.NEW_TITLE',
    'settings/currencies',
    GROUP_READ,
    'groups:update',
    ['aggiungere una valuta', 'nuova moneta', 'creare valuta'],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'measure-units-new',
    'CATALOG.MEASURE_UNITS.NEW_TITLE',
    'settings/measure-units',
    GROUP_READ,
    'groups:update',
    ['aggiungere unità di misura', 'nuova unità', 'creare unità'],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'warehouse-rules-new',
    'CATALOG.WAREHOUSE_RULES.NEW_TITLE',
    'settings/warehouse-rules',
    GROUP_READ,
    'groups:update',
    ['aggiungere una regola di magazzino', 'nuova regola di scarico', 'creare regola'],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'card-types-new',
    'CATALOG.CARD_TYPES.NEW',
    'fidelity/card-types',
    FIDELITY_READ,
    'fidelity:update',
    ['aggiungere un tipo di carta', 'nuova tipologia di tessera', 'creare tipo carta'],
    'MENU.FIDELITY',
  ),
  dialog(
    'points-collections-new',
    'CATALOG.POINTS_COLLECTIONS.NEW',
    'fidelity/points-collections',
    FIDELITY_READ,
    'fidelity:update',
    ['aggiungere una raccolta punti', 'nuova campagna punti', 'creare raccolta'],
    'MENU.FIDELITY',
  ),
  dialog(
    'prize-catalogues-new',
    'CATALOG.PRIZE_CATALOGUES.NEW',
    'fidelity/prize-catalogues',
    FIDELITY_READ,
    'fidelity:update',
    ['aggiungere un catalogo premi', 'nuovi premi', 'creare catalogo di premi'],
    'MENU.FIDELITY',
  ),
  dialog(
    'product-favorites-new',
    'CATALOG.PRODUCT_FAVORITES.NEW',
    'product-favorites',
    PRODUCTS_READ,
    'products:update',
    ['aggiungere un gruppo di preferiti', 'nuovi preferiti', 'creare pulsanti rapidi'],
    CATALOG,
  ),
  dialog(
    'promotions-new',
    'CATALOG.PROMOTIONS.NEW',
    'promotions',
    PRODUCTS_READ,
    'products:update',
    ['aggiungere una promozione', 'nuovo sconto', 'creare un offerta', 'nuova campagna'],
    'MENU.PROMOTIONS',
  ),
  {
    ...dialog(
      'attribute-groups-new',
      'PRODUCT_CATALOG.ATTRIBUTES.NEW',
      'product-attribute-groups',
      PRODUCTS_READ,
      'products:update',
      ['aggiungere un attributo', 'nuove caratteristiche', 'creare gruppo di attributi'],
      CATALOG,
    ),
    // The page writes the attribute groups for these roles only (`attribute-groups-page.ts`).
    roles: ['PSA', 'D', 'SA'],
  },
  dialog(
    'api-keys-new',
    'PUBLIC_API.KEY.NEW_TITLE',
    'settings/public-api',
    withWrite(GROUP_READ, 'apiKeys:read'),
    'apiKeys:manage',
    [
      'creare una api key',
      'generare chiave api',
      'nuovo token api',
      'nuova credenziale per integratori',
    ],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  dialog(
    'integrator-grants-new',
    'INTEGRATOR_GRANTS.NEW',
    'settings/integrator-grants',
    withWrite(GROUP_READ, 'integratorGrants:read'),
    'integratorGrants:manage',
    [
      'autorizzare un integratore',
      'dare il consenso a flood pay',
      'nuova integrazione di piattaforma',
      'collegare un integratore al gruppo',
    ],
    'SEARCH.PARENT.GROUP_SETTINGS',
  ),
  make(
    'integrators-new',
    'INTEGRATORS.NEW',
    'create',
    { route: '/tools/integrators' },
    withWrite({ roles: ['PSA'], permission: 'integrators:read' }, 'integrators:manage'),
    [
      'registrare un integratore',
      'nuovo integratore di piattaforma',
      'aggiungere un partner di pagamento',
      'creare un integratore',
    ],
    {
      parent: 'MENU.TOOLS',
      hint: NEW_BUTTON,
      opens: { roles: ['PSA'], permission: 'integrators:read' },
    },
  ),
  make(
    'countries-new',
    'COUNTRIES.NEW',
    'create',
    { route: '/settings/countries' },
    withWrite({ roles: ['PSA'], permission: 'countries:manage' }, 'countries:manage'),
    ['aggiungere un paese', 'nuovo stato', 'nuova nazione'],
    {
      parent: 'MENU.SETTINGS',
      hint: NEW_BUTTON,
      opens: { roles: ['PSA'], permission: 'countries:manage' },
    },
  ),
];

// ---- Tabs of the pages of an area, addressed by the URL ------------------------------------------

const STATS = 'MENU.STATS';
const STATS_READ = inGroup('stats:read');

const DASHBOARD_LABELS: Readonly<Record<(typeof DASHBOARD_TABS)[number], string>> = {
  today: 'STATS.PERIOD.TODAY',
  yesterday: 'STATS.PERIOD.YESTERDAY',
  thisWeek: 'STATS.PERIOD.THISWEEK',
  thisMonth: 'STATS.PERIOD.THISMONTH',
  previousMonth: 'STATS.PERIOD.PREVIOUSMONTH',
  thisYear: 'STATS.PERIOD.THISYEAR',
};

const DASHBOARD_KEYWORDS: Readonly<Record<(typeof DASHBOARD_TABS)[number], readonly string[]>> = {
  today: [
    'incassi di oggi',
    'vendite di oggi',
    'com è andata oggi',
    'giornata',
    'proiezione di fine giornata',
    'fine giornata stimata',
    'media delle ultime 4 settimane',
    'giornata tipica',
  ],
  yesterday: ['incassi di ieri', 'vendite di ieri', 'com è andata ieri', 'giorno prima'],
  thisWeek: ['incassi della settimana', 'vendite settimanali', 'ultimi sette giorni'],
  thisMonth: ['incassi del mese', 'vendite mensili', 'mese in corso'],
  previousMonth: ['incassi del mese scorso', 'vendite del mese passato', 'mese precedente'],
  thisYear: ['incassi dell anno', 'vendite annuali', 'anno in corso', 'da gennaio'],
};

const DASHBOARD_TAB_ENTRIES = DASHBOARD_TABS.map((id) =>
  tab(
    `stats-dashboard-${id}`,
    DASHBOARD_LABELS[id],
    group('stats', { tab: id }),
    STATS_READ,
    DASHBOARD_KEYWORDS[id],
    [STATS, 'STATS.DASHBOARD.TITLE'],
  ),
);

/** A statistics page that has tabs: one entry for each, with the keywords of the tab. */
function statsTabs(
  page: string,
  path: string,
  titleKey: string,
  ids: readonly string[],
  labelPrefix: string,
  keywords: Readonly<Record<string, readonly string[]>>,
  access: AccessConditions = STATS_READ,
): SearchEntry[] {
  return ids.map((id) =>
    tab(
      `stats-${page}-${id}`,
      `${labelPrefix}${id}`,
      group(`stats/${path}`, { tab: id }),
      access,
      keywords[id],
      [STATS, titleKey],
    ),
  );
}

const STATS_TAB_ENTRIES: SearchEntry[] = [
  ...DASHBOARD_TAB_ENTRIES,
  ...statsTabs('sales', 'sales', 'STATS.SALES.TITLE', SALES_TABS, 'STATS.SALES.TAB.', {
    places: [
      'incassi per punto vendita',
      'vendite per negozio',
      'confronto negozi',
      'classifica punti vendita',
      'note di credito',
    ],
    daily: [
      'vendite giornaliere',
      'incassi per giorno',
      'calendario degli incassi',
      'giorno per giorno',
      'andamento giornaliero',
      'giorno medio della settimana',
      'giorni anomali',
    ],
    types: [
      'scontrini e fatture',
      'ricevute fiscali',
      'incassi per tipo di documento',
      'fatture emesse',
    ],
    payments: ['incassi per metodo di pagamento', 'contanti e carte', 'vendite per pagamento'],
    discounts: [
      'sconti applicati',
      'quanto ho scontato',
      'riduzioni',
      'sconti concessi',
      'promozioni usate',
    ],
    seasonality: [
      'stagionalità',
      'andamento dei mesi',
      'confronto con l anno prima',
      'ultimi 12 mesi',
      'mesi forti e mesi deboli',
    ],
    rooms: [
      'incassi per sala',
      'coperti per sala',
      'coperti per fascia oraria',
      'vendite delle sale',
      'sala interna e dehors',
    ],
  }),
  ...statsTabs(
    'payments',
    'payments',
    'STATS.PAYMENTS.TITLE',
    PAYMENTS_TABS,
    'STATS.PAYMENTS.TAB.',
    {
      methods: ['contanti', 'carta di credito', 'bancomat', 'buoni pasto', 'incassi per metodo'],
      invoices: ['pagamento delle fatture', 'fatture pagate', 'bonifici', 'fatture incassate'],
      terminals: [
        'pos',
        'terminali di pagamento',
        'incassi per pos',
        'pagamenti elettronici',
        'simulatore commissioni',
        'commissioni dei pos',
        'quanto costano le commissioni',
      ],
      unpaid: [
        'non pagato',
        'conti da pagare',
        'anomalie di pagamento',
        'pagamenti che non quadrano',
        'quota non pagata',
      ],
      documents: [
        'note di credito emesse',
        'fatture differite td24',
        'differite',
        'documenti fiscali emessi nel tempo',
      ],
    },
  ),
  ...statsTabs(
    'channels',
    'channels',
    'STATS.CHANNELS.TITLE',
    CHANNELS_TABS,
    'STATS.CHANNELS.TAB.',
    {
      mix: ['come arrivano gli ordini', 'banco tavoli e prenotazioni', 'ordini nel tempo'],
      delivery: ['fattorini', 'tipo d ordine per ora', 'ordini per ora', 'ritiri e consegne'],
    },
  ),
  ...statsTabs(
    'customers',
    'customers',
    'STATS.CUSTOMERS.TITLE',
    CUSTOMERS_TABS,
    'STATS.CUSTOMERS.TAB.',
    {
      customers: [
        'clienti migliori',
        'quanto spende ogni cliente',
        'classifica clienti',
        'top clienti',
      ],
      places: ['clienti per negozio', 'dove comprano i clienti', 'clienti per punto vendita'],
    },
  ),
  ...statsTabs(
    'operators',
    'operators',
    'STATS.OPERATORS.TITLE',
    OPERATORS_TABS,
    'STATS.OPERATORS.TAB.',
    {
      takings: [
        'incassi per operatore',
        'chi ha incassato di più',
        'vendite per cassiere',
        'incassi dei camerieri',
        'operatori per ora',
        'vendite per ora di ogni operatore',
      ],
      sent: ['comande inviate', 'inviato in cucina', 'ordini inviati per operatore'],
      sentProducts: [
        'prodotti inviati per operatore',
        'cosa ha venduto ogni operatore',
        'prodotti per cameriere',
      ],
      sentCategories: ['categorie inviate per operatore', 'categorie vendute da ogni operatore'],
      tips: [
        'mance',
        'tip',
        'mance per operatore',
        'mance dei camerieri',
        'mance nel tempo',
        'andamento delle mance',
      ],
      attention: [
        'anomalie',
        'storni e annullamenti',
        'operatori da controllare',
        'annullamenti sospetti',
        'controlli',
        'registri di modifica',
        'modifiche e cancellazioni',
        'cancellazioni nel tempo',
      ],
    },
  ),
  ...statsTabs(
    'categories',
    'categories',
    'STATS.CATEGORIES.TITLE',
    CATEGORIES_TABS,
    'STATS.CATEGORIES.TAB.',
    {
      categories: [
        'vendite per categoria',
        'categorie più vendute',
        'incassi per categoria',
        'categorie per fascia oraria',
        'categorie a pranzo e a cena',
      ],
      products: [
        'prodotti più venduti',
        'classifica prodotti',
        'top prodotti',
        'best seller',
        'cosa vendo di più',
        'prodotti per punto vendita',
        'prezzo medio nel tempo',
        'prezzi dei prodotti',
        'variazione dei prezzi',
      ],
      abc: ['analisi abc', 'classificazione abc', 'pareto', 'prodotti importanti'],
      margins: ['margini', 'guadagno', 'marginalità', 'ricarico', 'quanto guadagno'],
      growth: [
        'crescita dei prodotti',
        'prodotti in calo',
        'prodotti in crescita',
        'trend prodotti',
        'cosa vende meno',
      ],
      kind: ['vendite per tipo di prodotto', 'prodotti e servizi', 'tipologia'],
      departments: ['vendite per reparto', 'incassi per reparto', 'reparti più venduti'],
      baskets: [
        'prodotti fermi',
        'prodotti che non vendono più',
        'prodotti invenduti',
        'prodotti venduti insieme',
        'cosa si compra insieme',
        'analisi del carrello',
        'abbinamenti tra categorie',
        'vendite abbinate',
      ],
    },
  ),
  ...statsTabs(
    'time-slots',
    'time-slots',
    'STATS.TIME_SLOTS.TITLE',
    TIME_SLOTS_TABS,
    'STATS.TIME_SLOTS.TAB.',
    {
      hours: ['vendite per ora', 'incassi orari', 'ora per ora', 'a che ora si vende di più'],
      slots: ['fasce orarie', 'mattina pomeriggio sera', 'pranzo e cena', 'turni'],
      heatmap: [
        'mappa di calore',
        'giorni e ore di punta',
        'quando c è più gente',
        'giorni della settimana',
        'heatmap',
      ],
    },
  ),
  ...statsTabs(
    'tgm',
    'tgm',
    'STATS.TGM.TITLE',
    TGM_TABS,
    'STATS.TGM.TAB.',
    {
      categories: ['categorie dei tabacchi', 'vendite tabacchi per categoria'],
      products: ['sigarette più vendute', 'prodotti tabacchi', 'classifica sigarette'],
      wins: ['vincite', 'giochi vinti', 'premi pagati', 'lotto e superenalotto', 'gratta e vinci'],
      trend: ['andamento tabacchi', 'trend giochi', 'saldo dei giochi', 'andamento mensile'],
    },
    inGroup('stats:read', { feature: 'tobaccosGamesMonopoly' }),
  ),
];

const TRASH_KEYWORDS: Readonly<Record<TrashKind, readonly string[]>> = {
  companies: ['aziende eliminate', 'ripristinare un azienda', 'società cancellate'],
  places: ['negozi eliminati', 'ripristinare un punto vendita', 'locali cancellati'],
  users: ['utenti eliminati', 'ripristinare un utente', 'operatori cancellati'],
  products: ['prodotti eliminati', 'ripristinare un articolo', 'articoli cancellati'],
  contacts: ['clienti eliminati', 'ripristinare un contatto', 'contatti cancellati'],
  images: [
    'immagini eliminate',
    'foto cancellate',
    'ripristinare un immagine',
    'media eliminati',
    'loghi eliminati',
    'cestino immagini',
  ],
  groups: ['gruppi eliminati', 'ripristinare un gruppo', 'gruppi cancellati'],
};

/** Where the tab of a kind of the trash is and who sees it. */
function trashTab(kind: TrashKind): {
  readonly link: EntryLink;
  readonly access: AccessConditions;
} {
  const query = { tab: kind };
  const permissions = READ_PERMISSION[kind];
  const permission = permissions[0];
  if (kind === 'groups') {
    // Only the cross-group trash (no working group) has the deleted groups.
    return {
      link: { route: '/trash', queryParams: query },
      access: { withoutGroup: true, roles: PRIVILEGED, permission },
    };
  }
  const link: EntryLink = {
    route: '/groups',
    groupPath: 'trash',
    allRoute: '/trash',
    queryParams: query,
  };
  if (kind === 'images') {
    // The images of the library are read with the products or the companies permission, and are
    // managed by group: the cross-group trash has no tab for them.
    return { link, access: { requiresGroup: true, anyPermission: permissions } };
  }
  if (kind === 'products' || kind === 'contacts') {
    // The products and the contacts are managed by group: the cross-group trash has no tab for them.
    return { link, access: { requiresGroup: true, permission } };
  }
  return { link, access: { permission, allRouteConditions: { roles: PRIVILEGED, permission } } };
}

const TRASH_ENTRIES: SearchEntry[] = TRASH_KINDS.map((kind) => {
  const { link, access } = trashTab(kind);
  return tab(
    `trash-${kind}`,
    `TRASH.KIND.${kind.toUpperCase()}`,
    link,
    access,
    TRASH_KEYWORDS[kind],
    'MENU.TRASH',
  );
});

const ACTIVATIONS_ACCESS: AccessConditions = { permission: 'activations:read', roles: PRIVILEGED };
const ACTIVATION_ENTRIES: SearchEntry[] = ACTIVATION_TABS.map((id) =>
  tab(
    `activations-${id}`,
    `ACTIVATIONS.TAB.${id.toUpperCase()}`,
    { route: '/activations', queryParams: { tab: id } },
    ACTIVATIONS_ACCESS,
    id === 'invoices'
      ? [
          'fatture ai rivenditori',
          'fatturazione mensile',
          'riepilogo per rivenditore',
          'fatture del mese',
        ]
      : [
          'dettaglio delle attivazioni',
          'attivazioni per punto vendita',
          'cosa è stato attivato',
          'licenze attive',
        ],
    'MENU.ACTIVATIONS',
  ),
);

const CONTACT_KIND_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  customers: ['elenco clienti', 'lista dei clienti', 'i miei clienti'],
  suppliers: ['elenco fornitori', 'lista dei fornitori', 'fornitori di merce', 'chi mi fornisce'],
  others: ['contatti generici', 'altri contatti', 'contatti senza tipo'],
};
const CONTACT_KIND_ENTRIES: SearchEntry[] = CONTACT_KINDS.filter(
  (kind) => kind in CONTACT_KIND_KEYWORDS,
).map((kind) =>
  tab(
    `contacts-kind-${kind}`,
    `CONTACTS.KIND.${kind.toUpperCase()}`,
    group('contacts', { kind }),
    inGroup('contacts:read'),
    CONTACT_KIND_KEYWORDS[kind],
    'MENU.CONTACTS_LIST',
  ),
);

// ---- Tabs of a record (the entry opens the list and says where the function is) -----------------

const PRODUCT_LIST = PRODUCTS_READ;
const PRODUCT_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  barcodes: ['codici a barre', 'ean', 'codice del prodotto', 'barcode'],
  prices: [
    'prezzo del prodotto',
    'prezzi di vendita',
    'cambiare il prezzo',
    'iva del prodotto',
    'listini del prodotto',
  ],
  categories: ['categoria del prodotto', 'a che categoria appartiene', 'spostare di categoria'],
  availability: [
    'disponibilità nei punti vendita',
    'dove si vende',
    'prodotto per negozio',
    'nascondere un prodotto',
  ],
  variants: [
    'varianti del prodotto',
    'aggiunte consentite',
    'modificatori obbligatori',
    'taglie e colori',
  ],
  stations: [
    'dove si stampa la comanda',
    'stampante cucina',
    'comanda del prodotto',
    'bar o cucina',
  ],
  stock: [
    'giacenza',
    'scorte',
    'quantità in magazzino',
    'disponibilità a magazzino',
    'scorta minima',
    'ultimo fornitore',
    'ultimo costo',
    'costo medio ponderato',
  ],
  tracking: [
    'lotti del prodotto',
    'lotto',
    'lotti',
    'scadenza del lotto',
    'scadenze',
    'matricola',
    'matricole',
    'numero di serie',
    'seriale',
    'tracciabilità',
    'tracciare un prodotto',
    'etichetta lotto',
    'etichetta del lotto',
    'etichetta GS1',
    'GS1-128',
    'barcode del lotto',
    'creare un lotto',
    'rintracciare la merce',
  ],
  attributes: ['allergeni', 'caratteristiche del prodotto', 'attributi del prodotto'],
  composition: ['distinta base', 'ingredienti', 'menu composto', 'componenti', 'ricetta'],
  media: ['foto del prodotto', 'immagine', 'galleria', 'caricare una foto'],
  margin: ['costo del prodotto', 'margine', 'quanto guadagno sul prodotto', 'prezzo di acquisto'],
  suppliers: ['fornitori del prodotto', 'da chi lo compro', 'codice fornitore', 'miglior fornitore', 'miglior costo', 'fornitore più economico'],
  shipping: ['dimensioni', 'peso', 'misure per la spedizione', 'ecommerce spedizione'],
};
const PRODUCT_TAB_ENTRIES: SearchEntry[] = PRODUCT_SECTIONS.filter((id) => id !== 'general').map(
  (id) =>
    recordTab(
      `product-tab-${id}`,
      `PRODUCTS.SECTION.${id.toUpperCase()}`,
      group(FAMILIES.products.segment),
      PRODUCT_LIST,
      tabConditions(PRODUCT_TAB_RULES, id),
      PRODUCT_TAB_KEYWORDS[id],
      'MENU.PRODUCTS_LIST',
      'SEARCH.HINT.IN_PRODUCT',
    ),
);

const CATEGORY_LIST = inGroup('products:read');
const CATEGORY_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  variants: ['varianti della categoria', 'aggiunte per categoria', 'modificatori di categoria'],
  stations: [
    'postazioni di stampa della categoria',
    'stampante della categoria',
    'comande della categoria',
  ],
  availability: [
    'categoria per punto vendita',
    'dove è visibile la categoria',
    'visibilità della categoria',
  ],
  media: ['immagine della categoria', 'icona della categoria', 'colore della categoria'],
};
const CATEGORY_TAB_ENTRIES: SearchEntry[] = CATEGORY_SECTIONS.filter((id) => id !== 'general').map(
  (id) =>
    recordTab(
      `category-tab-${id}`,
      `PRODUCT_CATEGORIES.SECTION.${id.toUpperCase()}`,
      group('product-categories'),
      CATEGORY_LIST,
      tabConditions(CATEGORY_TAB_RULES, id),
      CATEGORY_TAB_KEYWORDS[id],
      'MENU.PRODUCT_CATEGORIES',
      'SEARCH.HINT.IN_CATEGORY',
    ),
);

const CONTACT_LIST = inGroup('contacts:read');
const CONTACT_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  person: [
    'nome e cognome',
    'codice fiscale',
    'indirizzo del cliente',
    'telefono del cliente',
    'data di nascita',
  ],
  company: [
    'partita iva del fornitore',
    'ragione sociale del cliente',
    'dati fatturazione cliente',
    'pec',
    'codice destinatario',
  ],
  fidelity: ['carte del cliente', 'punti del cliente', 'saldo punti', 'tessera del cliente'],
  services: ['servizi del cliente', 'prestazioni del cliente', 'abbonamenti'],
  account: ['account del cliente', 'email del cliente', 'accesso all app clienti'],
  purchases: [
    'acquisti del cliente',
    'storico acquisti',
    'cosa ha comprato',
    'scontrini del cliente',
  ],
};
const CONTACT_TAB_ENTRIES: SearchEntry[] = CONTACT_SECTIONS.filter((id) => id !== 'general').map(
  (id) =>
    recordTab(
      `contact-tab-${id}`,
      `CONTACTS.SECTION.${id.toUpperCase()}`,
      group('contacts'),
      CONTACT_LIST,
      tabConditions(CONTACT_TAB_RULES, id),
      CONTACT_TAB_KEYWORDS[id],
      'MENU.CONTACTS_LIST',
      'SEARCH.HINT.IN_CONTACT',
    ),
);

const USER_LIST = inGroup('users:read');
const USER_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  access: [
    'password dell utente',
    'username',
    'bloccare un utente',
    'reimpostare la password',
    'ruolo',
  ],
  scope: ['perimetro', 'a quali negozi accede', 'aziende dell utente', 'limitare l accesso'],
  permissions: [
    'permessi di un utente',
    'cosa può fare un utente',
    'abilitazioni',
    'autorizzazioni',
    'ruoli e permessi',
  ],
  pos: [
    'permessi della cassa',
    'permessi dell app',
    'opzioni cassa dell operatore',
    'sconti consentiti',
    'annulli',
  ],
  shifts: ['turni di lavoro', 'orari dell operatore', 'fasce di accesso', 'giorni lavorativi'],
};
const USER_TAB_ENTRIES: SearchEntry[] = USER_SECTIONS.filter((id) => id !== 'profile').map((id) =>
  recordTab(
    `user-tab-${id}`,
    `USERS.SECTION.${id.toUpperCase()}`,
    group('users'),
    USER_LIST,
    tabConditions(USER_TAB_RULES, id),
    USER_TAB_KEYWORDS[id],
    'MENU.USERS',
    'SEARCH.HINT.IN_USER',
  ),
);

const COMPANY_LIST = inGroup('companies:read');
const COMPANY_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  eInvoicing: [
    'fatture elettroniche dell azienda',
    'sdi dell azienda',
    'regime fiscale',
    'codice destinatario',
    'canale di invio',
  ],
  invoiceNumbering: [
    'numerazione delle fatture',
    'numero progressivo fatture',
    'sezionale',
    'prefisso fatture',
    'ripartire da uno',
  ],
  bankAccounts: ['iban', 'conti correnti', 'banca dell azienda', 'coordinate bancarie'],
  mealVoucherIssuers: ['ticket restaurant', 'buoni pasto', 'emettitori buoni', 'edenred', 'day'],
  customerApp: ['app per i clienti', 'ecommerce', 'negozio online', 'ordini online', 'app clienti'],
  media: ['logo', 'logo dell azienda', 'immagini azienda', 'caricare il logo', 'file multimediali'],
};
const COMPANY_TAB_ENTRIES: SearchEntry[] = COMPANY_SECTIONS.filter(
  (section) => section.id !== 'general',
).map((section) =>
  recordTab(
    `company-tab-${section.id}`,
    `COMPANIES.SECTION.${section.key}`,
    group('companies'),
    COMPANY_LIST,
    tabConditions(COMPANY_TAB_RULES, section.id),
    COMPANY_TAB_KEYWORDS[section.id],
    'MENU.COMPANIES',
    'SEARCH.HINT.IN_COMPANY',
  ),
);

const PLACE_LIST = inGroup('places:read');
const PLACE_TAB_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  devices: [
    'casse',
    'dispositivi del negozio',
    'terminali',
    'collegare una cassa',
    'chiave di negozio',
    'tablet',
    'stampanti fiscali',
  ],
  printStations: [
    'postazioni comanda',
    'stampanti cucina',
    'dove stampare le comande',
    'stampante bar',
    'postazioni di stampa',
  ],
  rooms: [
    'sala',
    'sale e tavoli',
    'tavoli',
    'piantina',
    'sale del ristorante',
    'configurare i tavoli',
    'coperti',
  ],
  storages: [
    'depositi',
    'magazzini',
    'dove imposto i depositi',
    'magazzino del negozio',
    'giacenze del negozio',
  ],
  openingHours: [
    'orari di apertura',
    'orari del negozio',
    'quando apre',
    'giorni di chiusura',
    'orari',
    'ferie',
  ],
  media: ['logo', 'foto del negozio', 'immagini del punto vendita', 'logo del negozio', 'galleria'],
  settings: [
    'impostazioni della cassa',
    'configurazione del negozio',
    'opzioni del punto vendita',
    'preferenze',
  ],
  integrations: [
    'integrazioni del negozio',
    'collegamenti esterni',
    'provider di pagamento',
    'servizi collegati',
    'delivery',
    'satispay',
  ],
};
const PLACE_TAB_ENTRIES: SearchEntry[] = PLACE_TABS.filter((entry) => entry.id !== 'general').map(
  (entry) =>
    recordTab(
      `place-tab-${entry.id}`,
      `PLACES.SECTION.${entry.key}`,
      group('places'),
      PLACE_LIST,
      tabConditions(PLACE_TAB_RULES, entry.id),
      PLACE_TAB_KEYWORDS[entry.id],
      'MENU.PLACES',
      'SEARCH.HINT.IN_PLACE',
    ),
);

const PLACE_SETTINGS_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  dealer: [
    'impostazioni del rivenditore',
    'licenza del negozio',
    'piano e canone',
    'impostazioni riservate',
    'server in linea',
    'server non in linea',
    'server del punto vendita',
    'ultimo contatto del server',
    'il negozio riceve ordini',
  ],
  general: [
    'impostazioni della cassa',
    'opzioni cassa',
    'scontrino',
    'comportamento della cassa',
    'chiusura di cassa',
  ],
  'rooms-settings': ['impostazioni ristorazione', 'sala', 'coperto', 'servizio al tavolo', 'conto'],
  delivery: [
    'consegna a domicilio',
    'asporto',
    'delivery',
    'costi di consegna',
    'zone di consegna',
  ],
  reservations: ['prenotazioni', 'prenotare un tavolo', 'riservazioni', 'tavoli prenotati'],
  'self-ordering': [
    'ordinare dal tavolo',
    'qr code al tavolo',
    'ayce',
    'all you can eat',
    'menu digitale',
  ],
  'external-display': [
    'secondo schermo',
    'monitor cliente',
    'display per il cliente',
    'schermo esterno',
  ],
  kiosk: ['chiosco', 'totem', 'ordini self service', 'cassa automatica'],
  appointments: ['agenda', 'appuntamenti', 'calendario prenotazioni', 'slot'],
  fidelity: [
    'fedeltà nel negozio',
    'punti alla cassa',
    'raccolta punti del negozio',
    'tessere alla cassa',
  ],
  tobacco: [
    'impostazioni tabacchi',
    'giochi e lotterie',
    'sigarette alla cassa',
    'monopoli nel negozio',
  ],
  print: [
    'stampa e layout',
    'layout dello scontrino',
    'intestazione dello scontrino',
    'logo sullo scontrino',
    'stampante',
    'grandezza del carattere delle note della comanda',
  ],
  other: ['annullo scontrini', 'altre opzioni', 'annullamento ricevute'],
  payments: [
    'impostazioni pagamenti',
    'metodi di pagamento accettati',
    'pos del negozio',
    'satispay',
    'dojo',
    'pagamento specifico',
    'prepagata automatica',
  ],
};
const PLACE_SETTINGS_ENTRIES: SearchEntry[] = SETTINGS_ENTRIES.map((entry) =>
  recordTab(
    `place-settings-${entry.id}`,
    `PLACES.MENU.${entry.key}`,
    group('places'),
    PLACE_LIST,
    entry.privileged === true
      ? { roles: PRIVILEGED }
      : entry.needs === undefined
        ? {}
        : { feature: entry.needs, featureUnlessRoles: PRIVILEGED },
    PLACE_SETTINGS_KEYWORDS[entry.id],
    ['MENU.PLACES', 'PLACES.SECTION.SETTINGS'],
    'SEARCH.HINT.IN_PLACE_SETTINGS',
  ),
);

/**
 * The QR codes of the tables, a section of the "Impostazioni ristorazione" entry of the settings of a
 * place. It needs the rooms module for every role (the server refuses without it) and the permission
 * to read the codes.
 */
const PLACE_TABLE_QR_ENTRY: SearchEntry = recordTab(
  'place-table-qr',
  'PLACES.TABLE_QR.TITLE',
  group('places'),
  PLACE_LIST,
  { feature: 'rooms', permissions: ['tableCodes:read'] },
  [
    'qr tavoli',
    'qr dei tavoli',
    'qr code tavolo',
    'qr code del tavolo',
    'flood pay qr',
    'stampa qr',
    'stampare i qr dei tavoli',
    'qr fisso',
    'qr variabile',
    'ruotare la chiave dei qr',
    'rigenerare il qr di un tavolo',
    'pagare al tavolo con il qr',
    'pagamento al tavolo',
    'ristampare i qr',
    'chiave dei qr',
  ],
  ['MENU.PLACES', 'PLACES.SECTION.SETTINGS', 'PLACES.MENU.ROOMS'],
  'SEARCH.HINT.IN_PLACE_SETTINGS',
);

// ---- Open checks of the tables ---------------------------------------------------------------

const TABLE_STATES_READ = inGroup('tableStates:read', { feature: 'rooms' });
const TABLE_STATE_ENTRIES: SearchEntry[] = [
  // The clean-up is a button of the list: the entry opens the list and says where it is.
  make(
    'table-states-clear',
    'TABLE_STATES.CLEAR.ACTION',
    'page',
    group('table-states'),
    withWrite(TABLE_STATES_READ, 'tableStates:clear'),
    [
      'pulire i tavoli',
      'cancellare i conti aperti',
      'svuotare i tavoli',
      'eliminare i conti dei tavoli',
      'azzerare lo stato dei tavoli',
      'pulizia conti',
    ],
    {
      parent: 'MENU.TABLE_STATES',
      icon: 'trash',
      hint: 'SEARCH.HINT.TABLE_STATES_CLEAR',
      opens: TABLE_STATES_READ,
    },
  ),
];

// ---- Documents -------------------------------------------------------------------------------

const DOCUMENTS_READ = inGroup('documents:read');
const DOCUMENTS_WRITE = inGroup('documents:write');
const DOCUMENT_ENTRIES: SearchEntry[] = [
  // The failed invoices are a tab of the list of the invoices (`?tab=errors`).
  tab(
    'documents-invoices-errors',
    'DOCUMENTS.TAB.ERRORS',
    group('documents/invoices', { tab: 'errors' }),
    DOCUMENTS_READ,
    ['fatture in errore', 'fatture rifiutate', 'invio fallito', 'errori sdi', 'fatture scartate', 'reinviare una fattura'],
    ['MENU.DOCUMENTS', 'MENU.DOCUMENTS_INVOICES'],
  ),
  // The editor of each type is a routed page (`documents/<type>/new`, `documents:write`).
  create(
    'documents-invoices-new',
    'DOCUMENTS.KIND.INVOICE.NEW',
    group('documents/invoices/new'),
    DOCUMENTS_WRITE,
    ['emettere una fattura', 'fare una fattura', 'creare una fattura', 'fattura riepilogativa', 'fattura differita', 'listino della fattura', 'fattura a privato o azienda', 'lotto della riga', 'numeri di serie della riga', 'matricole in fattura'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-credit-notes-new',
    'DOCUMENTS.KIND.CREDIT_NOTE.NEW',
    group('documents/credit-notes/new'),
    DOCUMENTS_WRITE,
    ['emettere una nota di credito', 'fare una nota di credito', 'stornare una fattura', 'nota di credito libera', 'rendere le matricole', 'matricole della nota di credito'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-delivery-notes-new',
    'DOCUMENTS.KIND.DELIVERY.NEW',
    group('documents/delivery-notes/new'),
    DOCUMENTS_WRITE,
    ['emettere un ddt', 'fare un ddt', 'creare una bolla', 'documento di trasporto nuovo', 'vettore del ddt', 'indirizzo di resa', 'data di ritiro della merce', 'codice eori', 'unità di misura del peso', 'lotto nel ddt', 'matricole nel ddt', 'scaricare un lotto con il ddt'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-estimates-new',
    'DOCUMENTS.KIND.ESTIMATE.NEW',
    group('documents/estimates/new'),
    DOCUMENTS_WRITE,
    ['fare un preventivo', 'creare un preventivo', 'preparare un offerta'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-proforma-new',
    'DOCUMENTS.KIND.PROFORMA.NEW',
    group('documents/proforma-invoices/new'),
    DOCUMENTS_WRITE,
    ['fare una proforma', 'creare una fattura proforma', 'emettere una proforma'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-customer-orders-new',
    'DOCUMENTS.KIND.CUSTOMER_ORDER.NEW',
    group('documents/customer-orders/new'),
    DOCUMENTS_WRITE,
    ['registrare un ordine ricevuto', 'inserire un ordine ricevuto'],
    'MENU.DOCUMENTS',
  ),
  create(
    'documents-supplier-orders-new',
    'DOCUMENTS.KIND.ORDER.NEW',
    group('documents/supplier-orders/new'),
    DOCUMENTS_WRITE,
    ['ordinare a un fornitore', 'fare un ordine al fornitore', 'creare un ordine fornitore', 'riordinare merce'],
    'MENU.DOCUMENTS',
  ),
  // The upload is a button of the list of the passive invoices: the entry opens the list.
  make(
    'documents-passive-upload',
    'DOCUMENTS.PASSIVE.UPLOAD',
    'create',
    group('documents/passive-invoices'),
    withWrite(DOCUMENTS_READ, 'documents:write'),
    [
      'caricare una fattura passiva',
      'registrare una fattura di acquisto',
      'importare un xml fornitore',
      'xml del fornitore',
      'abbinare i prodotti alla fattura',
      'lotto della merce in fattura passiva',
      'matricole in fattura passiva',
    ],
    {
      parent: ['MENU.DOCUMENTS', 'MENU.DOCUMENTS_PASSIVE_INVOICES'],
      hint: 'SEARCH.HINT.DOCUMENTS_PASSIVE_UPLOAD',
      opens: DOCUMENTS_READ,
    },
  ),
];

// ---- Rooms log ---------------------------------------------------------------------------------

const ROOMS_LOG_READ = inGroup('roomsLog:read', { feature: 'rooms' });
const ROOMS_LOG_ENTRIES: SearchEntry[] = [
  // The export is a button of the page: the entry opens the page and says where it is.
  make(
    'rooms-log-export',
    'ROOMS_LOG.EXPORT_ACTION',
    'page',
    group('rooms-log'),
    ROOMS_LOG_READ,
    [
      'esportare il registro sale',
      'scaricare il log delle sale',
      'csv registro sale',
    'excel registro sale',
      'esportare i log dei tavoli',
    ],
    {
      parent: 'MENU.ROOMS_LOG',
      icon: 'list',
      hint: 'SEARCH.HINT.ROOMS_LOG_EXPORT',
      opens: ROOMS_LOG_READ,
    },
  ),
];

// ---- Boxes of the Home -------------------------------------------------------------------------
// The boxes of the Home page: the entry opens the Home and says where the box is. The page itself
// is open to every user and each box checks what the user may read, so the route has no guard of
// its own (`ENFORCED_BY_THE_PAGE` in the route-coherence test).

const HOME_COUNTERS_ACCESS: AccessConditions = {
  anyPermission: [
    'groups:read',
    'companies:read',
    'places:read',
    'users:read',
    'products:read',
    'contacts:read',
  ],
};
const HOME_ACTIVATIONS_ACCESS: AccessConditions = ACTIVATIONS_ACCESS;
const HOME_ACTIVITY_ACCESS: AccessConditions = { permission: 'activityLog:read' };

const HOME_ENTRIES: SearchEntry[] = [
  make(
    'home-counters',
    'HOME.COUNTERS.TITLE',
    'page',
    { route: '/' },
    HOME_COUNTERS_ACCESS,
    [
      'contatori',
      'quanti gruppi ho',
      'quante aziende ho',
      'quanti punti vendita ho',
      'quanti utenti ho',
      'numeri della piattaforma',
      'totali del gruppo',
    ],
    { parent: 'MENU.HOME', icon: 'chart', hint: 'SEARCH.HINT.HOME_BOX', opens: HOME_COUNTERS_ACCESS },
  ),
  make(
    'home-activations-overview',
    'HOME.ACTIVATIONS.TITLE',
    'page',
    { route: '/' },
    HOME_ACTIVATIONS_ACCESS,
    [
      'andamento delle attivazioni',
      'nuove attivazioni del mese',
      'attivazioni di questo anno',
      'confronto con il mese scorso',
      'ultime attivazioni',
      'canone attivato',
      'grafico delle attivazioni',
    ],
    {
      parent: 'MENU.HOME',
      icon: 'chart',
      hint: 'SEARCH.HINT.HOME_BOX',
      opens: HOME_ACTIVATIONS_ACCESS,
    },
  ),
  make(
    'home-recent-activity',
    'HOME.RECENT.TITLE',
    'page',
    { route: '/' },
    HOME_ACTIVITY_ACCESS,
    [
      'attività recenti',
      'ultime attività',
      'ultime operazioni',
      'cosa è successo di recente',
      'chi ha fatto cosa',
    ],
    { parent: 'MENU.HOME', icon: 'log', hint: 'SEARCH.HINT.HOME_BOX', opens: HOME_ACTIVITY_ACCESS },
  ),
];

// ---- Actions of a page that the manual explains on their own ---------------------------------
// The manual marks the explanation of these actions with them, so that it is shown only to who
// can do them (`GEMINI.md` §17): each one has the conditions of the button or of the part of the
// page it stands for, and opens the page that holds it.

/** The import part of the XLSX tools (`xlsx-tools.ts`, `importPermission`) on the page of the tool. */
function importPart(
  id: string,
  labelKey: string,
  groupPath: string,
  page: AccessConditions,
  write: string,
  keywords: readonly string[],
  pageLabelKey: string,
): SearchEntry {
  return make(id, labelKey, 'transfer', group(groupPath), withWrite(page, write), keywords, {
    parent: ['MENU.TOOLS', pageLabelKey],
    hint: 'SEARCH.HINT.IMPORT_PART',
    opens: page,
  });
}

const ACTION_ENTRIES: SearchEntry[] = [
  // The permanent deletion is in the actions of a user in the trash (`users-list.html`, `user-form.html`).
  make(
    'users-delete',
    'SEARCH.ACTION.USERS_DELETE',
    'page',
    group('users'),
    withWrite(USER_LIST, 'users:delete'),
    [
      'eliminare un utente',
      'cancellare un utente per sempre',
      'eliminazione definitiva di un utente',
      'rimuovere un account',
    ],
    { parent: 'MENU.USERS', icon: 'trash', hint: 'SEARCH.HINT.USERS_DELETE', opens: USER_LIST },
  ),
  // Trash, restore and delete are in the actions of a place (`places-list.ts`, `canAct`).
  make(
    'places-trash',
    'SEARCH.ACTION.PLACES_TRASH',
    'page',
    group('places'),
    { ...PLACE_LIST, anyPermission: ['places:trash', 'places:delete'] },
    [
      'eliminare un punto vendita',
      'cestinare un negozio',
      'cancellare un locale',
      'togliere un punto vendita',
    ],
    { parent: 'MENU.PLACES', icon: 'trash', hint: 'SEARCH.HINT.PLACES_TRASH', opens: PLACE_LIST },
  ),
  importPart(
    'catalog-import',
    'SEARCH.ACTION.CATALOG_IMPORT',
    'tools/catalog-import-export',
    inGroup('products:read'),
    'products:update',
    [
      'importare il catalogo',
      'caricare prodotti da file',
      'aggiornare i prodotti in blocco',
      'importazione prodotti',
    ],
    'MENU.CATALOG_IMPORT_EXPORT',
  ),
  importPart(
    'contacts-import',
    'SEARCH.ACTION.CONTACTS_IMPORT',
    'tools/contacts-import-export',
    inGroup('contacts:export'),
    'contacts:import',
    [
      'importare i contatti',
      'importazione contatti',
      'aggiornare i contatti in blocco',
      'caricare rubrica da file',
    ],
    'MENU.CONTACTS_IMPORT_EXPORT',
  ),
  importPart(
    'cards-import',
    'SEARCH.ACTION.CARDS_IMPORT',
    'tools/fidelity-cards-import-export',
    inGroup('fidelityCards:export'),
    'fidelityCards:import',
    [
      'importare le carte',
      'importazione tessere',
      'creare carte in blocco',
      'caricare tessere da file',
    ],
    'MENU.CARDS_IMPORT_EXPORT',
  ),
  // The prints of the barcodes are in the rows of the Barcode tab of a product
  // (`product-barcodes.html`) and in the page of a user (`user-form.html`).
  make(
    'products-print-barcode',
    'SEARCH.ACTION.PRODUCTS_PRINT_BARCODE',
    'page',
    group(FAMILIES.products.segment),
    PRODUCT_LIST,
    [
      'stampare il codice a barre',
      'stampa barcode',
      'stampare un barcode',
      'stampa etichetta',
      'etichetta del prodotto',
      'stampare il cartellino',
      'cartellino prezzo',
      'stampare etichetta con il prezzo',
      'codice a barre con il prezzo',
    ],
    {
      parent: 'MENU.PRODUCTS_LIST',
      hint: 'SEARCH.HINT.PRODUCTS_PRINT_BARCODE',
      opens: PRODUCT_LIST,
    },
  ),
  // Duplicate (the creation form opens pre-filled) and the transfer of the permissions of a user,
  // in `users-list.html` and `user-form.html`.
  make(
    'users-duplicate',
    'SEARCH.ACTION.USERS_DUPLICATE',
    'page',
    group('users'),
    withWrite(USER_LIST, 'users:create'),
    [
      'duplicare un utente',
      'copiare un utente',
      'clonare un operatore',
      'nuovo utente uguale a un altro',
      'utente con gli stessi permessi',
    ],
    { parent: 'MENU.USERS', hint: 'SEARCH.HINT.USERS_DUPLICATE', opens: USER_LIST },
  ),
  make(
    'users-permissions-transfer',
    'SEARCH.ACTION.USERS_PERMISSIONS_TRANSFER',
    'page',
    group('users'),
    { ...withWrite(USER_LIST, 'users:update'), roles: ['PSA', 'D', 'SA'] },
    [
      'esportare i permessi',
      'importare i permessi',
      'trasferire i permessi tra due profili',
      'permessi da file',
      'salvare i permessi in un file json',
      'copiare permessi tra gruppi',
    ],
    { parent: 'MENU.USERS', hint: 'SEARCH.HINT.USERS_PERMISSIONS_TRANSFER', opens: USER_LIST },
  ),
  // Duplicate in the actions of a row of the catalogs of the fidelity and of the favorites
  // (`catalog-manager.html`), and the import of the favorites in the form of a list.
  make(
    'card-types-duplicate',
    'SEARCH.ACTION.CARD_TYPES_DUPLICATE',
    'page',
    group('fidelity/card-types'),
    withWrite(FIDELITY_READ, 'fidelity:update'),
    ['duplicare un tipo di carta', 'copiare una tipologia di tessera', 'clonare tipo carta'],
    { parent: 'MENU.FIDELITY', hint: 'SEARCH.HINT.CATALOG_DUPLICATE', opens: FIDELITY_READ },
  ),
  make(
    'points-collections-duplicate',
    'SEARCH.ACTION.POINTS_COLLECTIONS_DUPLICATE',
    'page',
    group('fidelity/points-collections'),
    withWrite(FIDELITY_READ, 'fidelity:update'),
    ['duplicare una raccolta punti', 'copiare una campagna punti', 'clonare raccolta'],
    { parent: 'MENU.FIDELITY', hint: 'SEARCH.HINT.CATALOG_DUPLICATE', opens: FIDELITY_READ },
  ),
  make(
    'prize-catalogues-duplicate',
    'SEARCH.ACTION.PRIZE_CATALOGUES_DUPLICATE',
    'page',
    group('fidelity/prize-catalogues'),
    withWrite(FIDELITY_READ, 'fidelity:update'),
    ['duplicare un catalogo premi', 'copiare i premi', 'clonare catalogo di premi'],
    { parent: 'MENU.FIDELITY', hint: 'SEARCH.HINT.CATALOG_DUPLICATE', opens: FIDELITY_READ },
  ),
  make(
    'product-favorites-duplicate',
    'SEARCH.ACTION.PRODUCT_FAVORITES_DUPLICATE',
    'page',
    group('product-favorites'),
    withWrite(PRODUCTS_READ, 'products:update'),
    ['duplicare un elenco di preferiti', 'copiare i preferiti', 'clonare pulsanti rapidi'],
    { parent: CATALOG, hint: 'SEARCH.HINT.CATALOG_DUPLICATE', opens: PRODUCTS_READ },
  ),
  make(
    'product-favorites-import',
    'SEARCH.ACTION.PRODUCT_FAVORITES_IMPORT',
    'page',
    group('product-favorites'),
    withWrite(PRODUCTS_READ, 'products:update'),
    [
      'importare i preferiti',
      'importare preferiti palmare',
      'riempire i preferiti con i prodotti preferiti',
      'aggiungere i prodotti preferiti a un gruppo',
    ],
    { parent: CATALOG, hint: 'SEARCH.HINT.PRODUCT_FAVORITES_IMPORT', opens: PRODUCTS_READ },
  ),
  make(
    'users-print-code',
    'SEARCH.ACTION.USERS_PRINT_CODE',
    'page',
    group('users'),
    USER_LIST,
    [
      'stampare il codice a barre di un utente',
      'badge operatore',
      'tessera operatore',
      'barcode utente',
      'codice a barre operatore',
      'etichetta utente',
    ],
    { parent: 'MENU.USERS', hint: 'SEARCH.HINT.USERS_PRINT_CODE', opens: USER_LIST },
  ),
];

// ---- Conditions of the manual only -----------------------------------------------------------
// The steps to change something are hidden from who can only read it (decision of the user of
// 2026-12-04): these entries carry the write conditions of the pages and mark those steps in the
// manual. They are never searched (`manualOnly`): no keywords, the label of the page they stand
// for, and they open that page (`opens`), so the route-coherence test checks them too.

/** A condition of the manual only: the conditions of a function of a page that changes data. */
function manualCondition(
  id: string,
  labelKey: string,
  link: EntryLink,
  access: AccessConditions,
  page: AccessConditions,
): SearchEntry {
  return { ...make(id, labelKey, 'page', link, access, [], { opens: page }), manualOnly: true };
}

/**
 * A write action of a tab of the trash (`trash-tab.ts`, `canRestore` and `canDelete`): the
 * conditions of the tab plus the permission of the action, with a working group and without.
 */
function trashAction(kind: GroupTrashKind, action: 'restore' | 'delete'): SearchEntry {
  const { link, access } = trashTab(kind);
  const permissions = (action === 'restore' ? RESTORE_PERMISSION : DELETE_PERMISSION)[kind];
  // The action needs the permission together with the tab's; the images have two alternatives
  // (products or companies), both granted with the module of the role: the first one stands for them.
  const give = (page: AccessConditions): AccessConditions => withWrite(page, permissions[0]);
  const write: AccessConditions = {
    ...give(access),
    ...(access.allRouteConditions === undefined
      ? {}
      : { allRouteConditions: give(access.allRouteConditions) }),
  };
  return manualCondition(
    `trash-${action}-${kind}`,
    `TRASH.KIND.${kind.toUpperCase()}`,
    link,
    write,
    access,
  );
}

/** The library of the media is read with the products or the companies permission (`media-page.ts`). */
const MEDIA_READ: AccessConditions = {
  requiresGroup: true,
  anyPermission: ['products:read', 'companies:read'],
};

const MANUAL_CONDITIONS: SearchEntry[] = [
  // Upload, edit, trash and restore an image (`media-page.ts` and `media-detail.ts`, `canWrite`).
  manualCondition(
    'media-write',
    'MENU.MEDIA',
    group('media'),
    // Both permissions come with the module of the role; the entry asks for the products one.
    { ...MEDIA_READ, permissions: ['products:update'] },
    MEDIA_READ,
  ),
  // Delete an image from the trash for good (`media-detail.ts`, `canDelete`).
  manualCondition(
    'media-delete',
    'MENU.MEDIA',
    group('media'),
    { ...MEDIA_READ, permissions: ['media:delete'] },
    MEDIA_READ,
  ),
  // Resend, mark as handled, reset the invoicing, delete and the matches of a passive invoice
  // (`document-detail.ts`, `actions`, `canEditMatches`).
  manualCondition(
    'documents-write',
    'MENU.DOCUMENTS',
    group('documents/invoices'),
    withWrite(DOCUMENTS_READ, 'documents:write'),
    DOCUMENTS_READ,
  ),
  // The reset of "invoiced" and the summary invoice of the receipts and charges lists
  // (`receipts-list.ts`, `canWrite`): reading the sales plus writing the documents.
  manualCondition(
    'receipts-write',
    'MENU.DOCUMENTS_RECEIPTS',
    group('documents/receipts'),
    withWrite(inGroup('sales:read'), 'documents:write'),
    inGroup('sales:read'),
  ),
  // The form of a company is writable with companies:update (`company-state.ts`, `canWrite`).
  manualCondition(
    'companies-update',
    'MENU.COMPANIES',
    group('companies'),
    withWrite(COMPANY_LIST, 'companies:update'),
    COMPANY_LIST,
  ),
  // The form of a place is writable with places:update (`place-state.ts`, `canWrite`).
  manualCondition(
    'places-update',
    'MENU.PLACES',
    group('places'),
    withWrite(PLACE_LIST, 'places:update'),
    PLACE_LIST,
  ),
  // The form of a user, the PIN, the password and the status (`user-form-state.ts`, `canWrite`;
  // the actions with users:update of `users-list.html` and `user-form.html`).
  manualCondition(
    'users-update',
    'MENU.USERS',
    group('users'),
    withWrite(USER_LIST, 'users:update'),
    USER_LIST,
  ),
  // Trash and restore of a user, one or many (`users-list.html`, `user-form.html`).
  manualCondition(
    'users-trash',
    'MENU.USERS',
    group('users'),
    withWrite(USER_LIST, 'users:trash'),
    USER_LIST,
  ),
  // The permission matrix and the permissions of the sales apps are writable by who also manages
  // permissions (`user-form-state.ts`, `matrixEditable` and `posGrantsEditable`).
  manualCondition(
    'users-permissions',
    'MENU.USERS',
    group('users'),
    { ...withWrite(USER_LIST, 'users:update'), managesPermissions: true },
    USER_LIST,
  ),
  ...TRASH_KINDS.filter((kind): kind is GroupTrashKind => kind !== 'groups').flatMap((kind) => [
    trashAction(kind, 'restore'),
    trashAction(kind, 'delete'),
  ]),
];

const ENTRIES: readonly SearchEntry[] = [
  ...menuEntries(MENU),
  ...PROFILE_PAGES,
  ...GROUP_SETTINGS_PAGES,
  ...CRM_PAGES,
  ...TABLE_STATE_ENTRIES,
  ...DOCUMENT_ENTRIES,
  ...ROOMS_LOG_ENTRIES,
  ...HOME_ENTRIES,
  ...CREATE_PAGES,
  ...DIALOG_CREATES,
  ...STATS_TAB_ENTRIES,
  ...TRASH_ENTRIES,
  ...ACTIVATION_ENTRIES,
  ...CONTACT_KIND_ENTRIES,
  ...PRODUCT_TAB_ENTRIES,
  ...CATEGORY_TAB_ENTRIES,
  ...CONTACT_TAB_ENTRIES,
  ...USER_TAB_ENTRIES,
  ...COMPANY_TAB_ENTRIES,
  ...PLACE_TAB_ENTRIES,
  ...PLACE_SETTINGS_ENTRIES,
  PLACE_TABLE_QR_ENTRY,
  ...ACTION_ENTRIES,
  ...MANUAL_CONDITIONS,
];

/**
 * The words for which an entry is THE main destination, by entry id (each word is the
 * `primaryFor` of at most one entry, a test checks it). Reserved for common words with one clear
 * destination, because a primary match beats an exact match in the label of any other entry:
 * - "clienti" go to the contacts, not to the statistics or the CRM that share the word;
 * - "fornitori", "email", "cassa" (the devices of the store), "magazzino" (the storages);
 * - "impostazioni" go to the settings of the group, the one page both PSA and SA reach.
 */
export const PRIMARY_FOR: Readonly<Record<string, readonly string[]>> = {
  'contacts-list': ['clienti'],
  'contacts-kind-suppliers': ['fornitori'],
  'place-tab-devices': ['cassa'],
  'email-templates': ['email'],
  'group-settings-general': ['impostazioni'],
  'place-tab-storages': ['magazzino'],
};

/**
 * Every entry of the search, in the order of the results' tie-break: the menu first, then the
 * pages that are not in the menu, the actions and the tabs. Visibility and links come from the
 * same definitions as the menu and the route guards; `search-entries.spec.ts` keeps them aligned.
 */
export const SEARCH_ENTRIES: readonly SearchEntry[] = ENTRIES.map((entry) =>
  entry.id in PRIMARY_FOR ? { ...entry, primaryFor: PRIMARY_FOR[entry.id] } : entry,
);
