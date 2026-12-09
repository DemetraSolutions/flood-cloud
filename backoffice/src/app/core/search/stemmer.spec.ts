import { stemItalian } from './stemmer';

describe('stemItalian', () => {
  it.each([
    ['prodotto', 'prodotti'],
    ['fattura', 'fatture', 'fatturare'],
    ['creare', 'creato', 'creata'],
    ['negozio', 'negozi'],
    ['categoria', 'categorie'],
    ['listino', 'listini'],
    ['utente', 'utenti'],
    ['contatto', 'contatti'],
    ['impostazione', 'impostazioni'],
    ['aggiungere', 'aggiungo', 'aggiungi'],
    ['esportare', 'esporto', 'esportazione'],
    ['importare', 'importazione'],
    ['scontrino', 'scontrini'],
    ['vendita', 'vendite'],
    ['azienda', 'aziende'],
    ['deposito', 'depositi'],
    ['magazzino', 'magazzini'],
    ['variante', 'varianti'],
    ['tabacco', 'tabacchi'],
    ['elenco', 'elenchi'],
    ['statistica', 'statistiche'],
    ['inserire', 'inserisco', 'inserisci', 'inserito'],
    ['fatturando', 'fatturato'],
    ['eliminare', 'eliminati', 'eliminata'],
  ])('%s collapse onto one stem', (...words) => {
    const stems = new Set(words.map(stemItalian));
    expect(stems.size).toBe(1);
  });

  it.each([
    ['carta', 'cartella'],
    ['promozione', 'prodotto'],
    ['prodotto', 'categoria'],
    ['punto', 'premio'],
  ])('%s and %s keep different stems', (left, right) => {
    expect(stemItalian(left)).not.toBe(stemItalian(right));
  });

  it('collapses carta and carte', () => {
    expect(stemItalian('carta')).toBe(stemItalian('carte'));
  });

  it('returns known stems', () => {
    expect(stemItalian('prodotti')).toBe('prodott');
    expect(stemItalian('creare')).toBe('cre');
    expect(stemItalian('fatturazione')).toBe('fattur');
  });

  it.each(['uno', 'la', 'sdi', 'a', ''])('leaves the short word "%s" unchanged', (word) => {
    expect(stemItalian(word)).toBe(word);
  });

  it.each(['mod123', '2024', 'iva22'])('leaves the word with digits "%s" unchanged', (word) => {
    expect(stemItalian(word)).toBe(word);
  });

  it('never leaves a stem shorter than three characters', () => {
    // "opzioni": stripping "zioni" would leave "op", so the next suffix applies.
    expect(stemItalian('opzioni')).toBe('opzion');
    // "liste": stripping "e" still leaves four characters.
    expect(stemItalian('liste')).toBe('list');
  });

  it.each(['logo', 'sala', 'sale', 'dati', 'sedi', 'crea', 'data', 'post'])(
    'leaves the word of four characters or fewer "%s" unchanged',
    (word) => {
      expect(stemItalian(word)).toBe(word);
    },
  );

  it('does not mix "logo" with "log"', () => {
    expect(stemItalian('logo')).not.toBe(stemItalian('log'));
    expect(stemItalian('sala')).not.toBe(stemItalian('sale'));
  });

  it('returns the word when no suffix applies', () => {
    expect(stemItalian('export')).toBe('export');
    expect(stemItalian('excel')).toBe('excel');
  });
});
