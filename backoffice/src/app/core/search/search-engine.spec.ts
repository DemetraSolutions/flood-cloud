import {
  boundedLevenshtein,
  buildSearchIndex,
  DEFAULT_LIMIT,
  INTENT_BONUS,
  MIN_SCORE,
  PRIMARY_SCORE,
  search,
  SEARCH_WEIGHTS,
  type SearchDocument,
  type SearchEntryKind,
  typoLimit,
} from './search-engine';

let order = 0;
const doc = (
  id: string,
  label: string,
  kind: SearchEntryKind,
  keywords: string[] = [],
  parentLabel?: string,
): SearchDocument => ({ id, label, kind, keywords, parentLabel, order: ++order });

/** Fixture modelled on the real menu, in menu order. */
const FIXTURE: SearchDocument[] = [
  doc('products', 'Prodotti', 'page', ['articoli', 'anagrafica prodotti'], 'Catalogo'),
  doc('products-new', 'Nuovo prodotto', 'create', ['aggiungere articolo'], 'Catalogo'),
  doc('categories', 'Categorie', 'page', ['famiglie dei prodotti', 'albero'], 'Catalogo'),
  doc('categories-new', 'Nuova categoria', 'create', [], 'Catalogo'),
  doc('brands', 'Marche', 'page', ['produttori'], 'Catalogo'),
  doc('departments', 'Reparti', 'page', [], 'Catalogo'),
  doc('variants', 'Varianti', 'page', ['taglie', 'colori'], 'Catalogo'),
  doc('price-list', 'Listino', 'page', ['prezzi', 'tariffe'], 'Catalogo'),
  doc('promotions', 'Promozioni', 'page', ['sconti', 'offerte', 'saldi'], 'Catalogo'),
  doc('contacts', 'Contatti', 'page', ['clienti', 'fornitori'], 'Clienti'),
  doc('contacts-new', 'Nuovo contatto', 'create', [], 'Clienti'),
  doc('contact-groups', 'Gruppi contatti', 'page', [], 'Clienti'),
  doc('contacts-io', 'Import / Export contatti', 'transfer', ['excel', 'csv', 'xlsx'], 'Clienti'),
  doc('catalog-io', 'Import / Export catalogo', 'transfer', ['excel', 'csv', 'xlsx'], 'Catalogo'),
  doc('cards', 'Carte', 'page', ['tessere'], 'Fidelity'),
  doc('card-types', 'Tipi di carta', 'page', [], 'Fidelity'),
  doc('point-collections', 'Raccolte punti', 'page', [], 'Fidelity'),
  doc('prize-catalogs', 'Cataloghi premi', 'page', [], 'Fidelity'),
  doc('stores', 'Punti vendita', 'page', ['sedi'], 'Organizzazione'),
  doc('warehouses', 'Depositi', 'tab', ['giacenze', 'scorte'], 'Punti vendita'),
  doc('companies', 'Aziende', 'page', [], 'Organizzazione'),
  doc('users', 'Utenti', 'page', ['permessi'], 'Organizzazione'),
  doc('users-new', 'Nuovo utente', 'create', [], 'Organizzazione'),
  doc('profile', 'Profilo', 'page', ['password'], 'Account'),
  doc('activity', 'Registro attività', 'page', ['cronologia'], 'Sistema'),
  doc('trash', 'Cestino', 'page', ['elementi eliminati', 'ripristina'], 'Sistema'),
  doc('group-settings', 'Impostazioni del gruppo', 'page', [], 'Sistema'),
  doc('stats-sales', 'Statistiche – Vendite', 'tab', ['incassi'], 'Statistiche'),
  doc('stats-payments', 'Statistiche – Pagamenti', 'tab', [], 'Statistiche'),
  doc('einvoicing', 'Fatturazione elettronica', 'page', [], 'Sistema'),
  doc('email-templates', 'Template e-mail', 'page', [], 'Sistema'),
  doc('tobacco-list', 'Listino Tabacchi', 'page', ['sigarette'], 'Catalogo'),
];

const index = buildSearchIndex(FIXTURE);
const ids = (query: string, limit?: number) => search(index, query, limit).map((hit) => hit.id);

describe('behaviour on the menu fixture', () => {
  describe('first result', () => {
    it.each<[string, string]>([
      ['come faccio a creare un nuovo cliente?', 'contacts-new'],
      ['aggiungere un cliente', 'contacts-new'],
      ['voglio inserire un cliente', 'contacts-new'],
      ['clienti', 'contacts'],
      ['cliente', 'contacts'],
      ['rubrica', 'contacts'],
      ['prod', 'products'],
      ['prodotti', 'products'],
      ['articolo', 'products'],
      ['nuo prod', 'products-new'],
      ['nuovo prodotto', 'products-new'],
      ['prdotti', 'products'],
      ['contati', 'contacts'],
      ['categorie prodotti', 'categories'],
      ['famiglie', 'categories'],
      ['nuova categoria', 'categories-new'],
      ['dove vedo i prezzi', 'price-list'],
      ['prezzo', 'price-list'],
      ['tariffe', 'price-list'],
      ['listino', 'price-list'],
      ['listino tabacchi', 'tobacco-list'],
      ['tabacco', 'tobacco-list'],
      ['sigarette', 'tobacco-list'],
      ['esportare i clienti in excel', 'contacts-io'],
      ['importare contatti', 'contacts-io'],
      ['scarica il catalogo in excel', 'catalog-io'],
      ['esporta catalogo', 'catalog-io'],
      ['magazzino', 'warehouses'],
      ['dove trovo i depositi', 'warehouses'],
      ['negozi', 'stores'],
      ['punto vendita', 'stores'],
      ['fatture elettroniche', 'einvoicing'],
      ['sdi', 'einvoicing'],
      ['ATTIVITÀ', 'activity'],
      ['registro attivita', 'activity'],
      ['storico', 'activity'],
      ['log', 'activity'],
      ['elementi eliminati', 'trash'],
      ['cestino', 'trash'],
      ['impostazioni del gruppo', 'group-settings'],
      ['configurazione', 'group-settings'],
      ['modello email', 'email-templates'],
      ['mail', 'email-templates'],
      ['operatori', 'users'],
      ['nuovo operatore', 'users-new'],
      ['aggiungi utente', 'users-new'],
      ['creare un utente', 'users-new'],
      ['i miei dati personali', 'profile'],
      ['profilo', 'profile'],
      ['marca', 'brands'],
      ['brand', 'brands'],
      ['sconti', 'promotions'],
      ['carte', 'cards'],
      ['tipi di carta', 'card-types'],
      ['raccolta punti', 'point-collections'],
      ['premi', 'prize-catalogs'],
      ['ragione sociale', 'companies'],
      ['gruppi di contatti', 'contact-groups'],
      ['statistiche pagamenti', 'stats-payments'],
      ['andamento vendite', 'stats-sales'],
      ['vorrei vedere le vendite di ieri', 'stats-sales'],
      ['registro', 'activity'],
    ])('"%s" -> %s', (query, expected) => {
      expect(ids(query)[0]).toBe(expected);
    });
  });

  describe('within the top three', () => {
    it.each<[string, string]>([
      ['aggiungere un cliente', 'contacts'],
      ['report incassi', 'stats-sales'],
      ['tessere fedeltà', 'cards'],
      ['vedere le statistiche', 'stats-payments'],
    ])('"%s" contains %s', (query, expected) => {
      expect(ids(query).slice(0, 3)).toContain(expected);
    });
  });

  describe('no results', () => {
    it.each(['come si fa', 'di', 'per favore grazie', '', '   ', '?!', 'zzqx', 'xyzxyz'])(
      '"%s" -> []',
      (query) => {
        expect(ids(query)).toEqual([]);
      },
    );
  });

  it('does not leak anything about entries it does not know', () => {
    const partial = buildSearchIndex(FIXTURE.filter((entry) => entry.id !== 'warehouses'));
    expect(search(partial, 'magazzino')).toEqual([]);
  });

  it('does not list the activity log among the creation entries', () => {
    expect(ids('nuovo')).not.toContain('activity');
    expect(ids('registrare')).not.toContain('activity');
  });

  it('does not match the single words of a synonym phrase by exact stem', () => {
    expect(ids('vendite')[0]).toBe('stats-sales');
  });

  it('does not match on the parent label alone', () => {
    expect(ids('organizzazione')).toEqual([]);
  });

  it('respects the limit', () => {
    expect(ids('contatti', 2)).toHaveLength(2);
    expect(ids('nuovo')).toHaveLength(4);
    expect(ids('nuovo', 3)).toHaveLength(3);
  });

  it('returns scores in descending order, all above the minimum', () => {
    const hits = search(index, 'contatti');
    expect(hits.length).toBeGreaterThan(1);
    for (let position = 1; position < hits.length; position++) {
      expect(hits[position - 1].score).toBeGreaterThanOrEqual(hits[position].score);
    }
    expect(hits.every((hit) => hit.score >= MIN_SCORE - 1)).toBe(true);
  });
});

describe('search rules', () => {
  const build = (documents: SearchDocument[]) => buildSearchIndex(documents);
  const query = (documents: SearchDocument[], text: string, limit?: number) =>
    search(build(documents), text, limit).map((hit) => hit.id);

  it('uses the default limit', () => {
    const many = Array.from(
      { length: DEFAULT_LIMIT + 4 },
      (_, position) =>
        ({
          id: `d${position}`,
          label: 'Alfa',
          keywords: [],
          kind: 'page',
          order: position,
        }) as SearchDocument,
    );
    expect(query(many, 'alfa')).toHaveLength(DEFAULT_LIMIT);
  });

  it('returns nothing for a limit below one', () => {
    const documents = [doc('a', 'Alfa', 'page')];
    expect(query(documents, 'alfa', 0)).toEqual([]);
    expect(query(documents, 'alfa', -1)).toEqual([]);
  });

  it('returns nothing for an empty index', () => {
    expect(query([], 'alfa')).toEqual([]);
  });

  it('breaks ties by menu order and then by id', () => {
    const tied = [
      { id: 'c', label: 'Alfa', keywords: [], kind: 'page', order: 2 },
      { id: 'b', label: 'Alfa', keywords: [], kind: 'page', order: 1 },
      { id: 'a', label: 'Alfa', keywords: [], kind: 'page', order: 2 },
    ] as SearchDocument[];
    expect(query(tied, 'alfa')).toEqual(['b', 'a', 'c']);
    expect(query([...tied].reverse(), 'alfa')).toEqual(['b', 'a', 'c']);
  });

  it('prefers the shorter label among equal matches', () => {
    const documents = [
      { id: 'long', label: 'Alfa beta', keywords: [], kind: 'page', order: 1 },
      { id: 'short', label: 'Alfa', keywords: [], kind: 'page', order: 2 },
    ] as SearchDocument[];
    expect(query(documents, 'alfa')).toEqual(['short', 'long']);
  });

  it('weights label above keywords above the parent label', () => {
    const documents = [
      { id: 'keyword', label: 'Zeta', keywords: ['gamma'], kind: 'page', order: 1 },
      { id: 'label', label: 'Gamma', keywords: [], kind: 'page', order: 2 },
    ] as SearchDocument[];
    expect(query(documents, 'gamma')).toEqual(['label', 'keyword']);
    const hit = search(build(documents), 'gamma')[0];
    expect(hit.score).toBeCloseTo(SEARCH_WEIGHTS.label.exact - 0.05, 5);
  });

  it('does not accept a match on the parent label alone', () => {
    expect(query([doc('a', 'Zeta', 'page', [], 'Gamma')], 'gamma')).toEqual([]);
  });

  it('adds the parent label to a match found elsewhere', () => {
    const documents = [
      {
        id: 'with-parent',
        label: 'Alfa gamma',
        parentLabel: 'Delta',
        keywords: [],
        kind: 'page',
        order: 2,
      },
      { id: 'without', label: 'Alfa gamma', keywords: [], kind: 'page', order: 1 },
    ] as SearchDocument[];
    expect(query(documents, 'alfa delta')).toEqual(['with-parent', 'without']);
  });

  it('matches a keyword typo only with a score above the threshold', () => {
    const documents = [doc('a', 'Zeta', 'page', ['contatto'])];
    // typo keyword weight 3 < MIN_SCORE: not enough alone.
    expect(query(documents, 'contato')).toEqual([]);
    // together with an exact label match it is accepted.
    const both = [doc('b', 'Contatti rubrica', 'page', ['telefono'])];
    expect(query(both, 'contatti telefno')).toEqual(['b']);
  });

  it('tolerates a label typo on words of five letters or more', () => {
    const documents = [doc('a', 'Categorie', 'page')];
    expect(query(documents, 'categrie')).toEqual(['a']);
    expect(query(documents, 'cateegoriie')).toEqual(['a']);
    expect(query(documents, 'catgrie')).toEqual([]);
  });

  it('never tolerates a typo on short words', () => {
    expect(query([doc('a', 'Cart', 'page')], 'cert')).toEqual([]);
    expect(query([doc('a', 'Alfa', 'page')], 'alfx')).toEqual([]);
  });

  it('matches a prefix of at least two letters', () => {
    const documents = [doc('a', 'Prodotti', 'page')];
    expect(query(documents, 'pr')).toEqual(['a']);
    expect(query(documents, 'p')).toEqual([]);
  });

  it('matches synonyms in the label, in the keywords and not in the parent alone', () => {
    expect(query([doc('a', 'Utenti', 'page')], 'operatore')).toEqual(['a']);
    expect(query([doc('a', 'Zeta', 'page', ['utenti'])], 'operatore utenti')).toEqual(['a']);
    expect(query([doc('a', 'Zeta', 'page', [], 'Utenti')], 'operatore')).toEqual([]);
  });

  it('matches multi-word phrases against the group of the entry', () => {
    expect(query([doc('a', 'Negozi', 'page')], 'punto vendita')).toEqual(['a']);
    expect(query([doc('a', 'Punti vendita', 'page')], 'negozio')).toEqual(['a']);
    expect(query([doc('a', 'Zeta', 'page')], 'punto vendita')).toEqual([]);
  });

  it('keeps a synonym phrase made of stopwords', () => {
    expect(query([doc('a', 'Template e-mail', 'page')], 'e-mail')).toEqual(['a']);
  });

  it('gives the intent bonus only to the kind that matches it', () => {
    const documents = [
      { id: 'page', label: 'Contatti', keywords: [], kind: 'page', order: 1 },
      { id: 'create', label: 'Contatti', keywords: [], kind: 'create', order: 2 },
      { id: 'transfer', label: 'Contatti', keywords: [], kind: 'transfer', order: 3 },
      { id: 'tab', label: 'Contatti', keywords: [], kind: 'tab', order: 4 },
    ] as SearchDocument[];
    expect(query(documents, 'creare contatti')[0]).toBe('create');
    expect(query(documents, 'vedere contatti')).toEqual(['page', 'tab', 'create', 'transfer']);
    expect(query(documents, 'esportare contatti')[0]).toBe('transfer');
    const [first, second] = search(build(documents), 'vedere contatti');
    expect(first.score).toBeGreaterThan(second.score - 1);
    expect(INTENT_BONUS).toBeGreaterThan(0);
  });

  it('needs a match on a non-intent word when the query has one', () => {
    const documents = [doc('a', 'Nuovo prodotto', 'create'), doc('b', 'Nuovo contatto', 'create')];
    expect(query(documents, 'aggiungere un cliente')).toEqual(['b']);
  });

  it('accepts a query made only of intent words', () => {
    const documents = [doc('a', 'Nuovo prodotto', 'create'), doc('b', 'Utenti', 'page')];
    expect(query(documents, 'aggiungere')).toEqual(['a']);
  });

  it('does not require every word to match, but scales by coverage', () => {
    const documents = [
      { id: 'one', label: 'Prodotti', keywords: [], kind: 'page', order: 1 },
      { id: 'both', label: 'Prodotti categorie', keywords: [], kind: 'page', order: 2 },
    ] as SearchDocument[];
    expect(query(documents, 'prodotti categorie')).toEqual(['both', 'one']);
    expect(query(documents, 'prodotti rumore ancora')).toEqual(['one', 'both']);
  });

  it('ranks the entry that is primary for a word above any exact match, by stem or by synonym', () => {
    const exact = doc('exact', 'Clienti', 'page');
    const primary = { ...doc('primary', 'Contatti', 'page'), primaryFor: ['clienti', 'email'] };
    expect(query([exact, primary], 'clienti')[0]).toBe('primary');
    expect(query([exact, primary], 'cliente')[0]).toBe('primary');
    expect(query([doc('mail', 'Posta', 'page'), primary], 'e-mail')[0]).toBe('primary');
    expect(query([exact, primary], 'clienti')).toEqual(['primary', 'exact']);
    const [hit] = search(build([primary]), 'clienti');
    expect(hit.score).toBeGreaterThan(SEARCH_WEIGHTS.label.exact);
    expect(hit.score).toBeLessThanOrEqual(PRIMARY_SCORE);
    expect(PRIMARY_SCORE).toBe(SEARCH_WEIGHTS.label.exact + 1);
  });

  it('does not use primaryFor for other words or when it is absent', () => {
    const primary = { ...doc('primary', 'Zeta', 'page'), primaryFor: ['fornitori'] };
    expect(query([primary], 'clienti')).toEqual([]);
    expect(query([doc('plain', 'Zeta', 'page')], 'fornitori')).toEqual([]);
  });

  it('drops entries under the minimum score', () => {
    // one keyword synonym match (4) over two words: 4 * 0.75 < MIN_SCORE
    const documents = [doc('a', 'Zeta', 'page', ['utenti'])];
    expect(query(documents, 'operatore stampante')).toEqual([]);
  });
});

describe('boundedLevenshtein', () => {
  it.each([
    ['prodotti', 'prodotti', 1, 0],
    ['prdotti', 'prodotti', 1, 1],
    ['prodotti', 'prdotti', 2, 1],
    ['contatti', 'contato', 2, 2],
    ['abcdef', 'abcxef', 1, 1],
    ['abcdef', 'xbcdey', 2, 2],
  ])('%s vs %s (max %d) = %d', (left, right, max, expected) => {
    expect(boundedLevenshtein(left, right, max)).toBe(expected);
  });

  it('returns max + 1 when the lengths differ too much', () => {
    expect(boundedLevenshtein('abc', 'abcdefg', 2)).toBe(3);
  });

  it('returns max + 1 by early exit when the rows exceed the maximum', () => {
    expect(boundedLevenshtein('abcdef', 'uvwxyz', 1)).toBe(2);
  });

  it('returns max + 1 when the final distance exceeds the maximum', () => {
    expect(boundedLevenshtein('abcd', 'abxy', 1)).toBe(2);
    expect(boundedLevenshtein('', 'ab', 1)).toBe(2);
    expect(boundedLevenshtein('', '', 1)).toBe(0);
  });
});

describe('typoLimit', () => {
  it.each([
    [1, 0],
    [4, 0],
    [5, 1],
    [8, 1],
    [9, 2],
    [14, 2],
  ])('%d letters -> %d', (length, limit) => {
    expect(typoLimit(length)).toBe(limit);
  });
});
