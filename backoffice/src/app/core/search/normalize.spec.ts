import { normalizeText, tokenize } from './normalize';

describe('normalizeText', () => {
  it.each([
    ['Unità', 'unita'],
    ["dell'utente", 'dell utente'],
    ['  Nuovo   PRODOTTO!  ', 'nuovo prodotto'],
    ['Statistiche – Vendite', 'statistiche vendite'],
    ['e-mail', 'e mail'],
    ['Più 2024', 'piu 2024'],
    ['', ''],
    ['?!', ''],
  ])('"%s" -> "%s"', (input, expected) => {
    expect(normalizeText(input)).toBe(expected);
  });
});

describe('tokenize', () => {
  it('splits into normalized words', () => {
    expect(tokenize("Dov'è il Listino?")).toEqual(['dov', 'e', 'il', 'listino']);
  });

  it.each(['', '   ', '...'])('returns [] for "%s"', (input) => {
    expect(tokenize(input)).toEqual([]);
  });
});
