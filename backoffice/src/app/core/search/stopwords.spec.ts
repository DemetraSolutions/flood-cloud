import { INTENT_WORDS } from './intents';
import { normalizeText } from './normalize';
import { ITALIAN_STOPWORDS } from './stopwords';

describe('ITALIAN_STOPWORDS', () => {
  it.each(['il', 'dell', 'nella', 'e', 'puo', 'faccio', 'come', 'grazie', 'nuovamente', 'un'])(
    'contains "%s"',
    (word) => {
      expect(ITALIAN_STOPWORDS.has(word)).toBe(true);
    },
  );

  it('is stored in normalized form', () => {
    for (const word of ITALIAN_STOPWORDS) {
      expect(normalizeText(word)).toBe(word);
    }
  });

  it('never contains an intent word', () => {
    for (const word of Object.values(INTENT_WORDS).flat()) {
      expect(ITALIAN_STOPWORDS.has(normalizeText(word))).toBe(false);
    }
  });

  it.each([
    'nuovo',
    'nuova',
    'crea',
    'creare',
    'aggiungi',
    'aggiungere',
    'inserisci',
    'vedere',
    'vedo',
    'elenco',
    'lista',
    'cerca',
    'importa',
    'esporta',
    'scarica',
    'impostazioni',
    'modifica',
    'stato',
  ])('does not contain the domain word "%s"', (word) => {
    expect(ITALIAN_STOPWORDS.has(word)).toBe(false);
  });
});
