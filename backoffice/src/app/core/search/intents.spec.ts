import { detectIntents, INTENT_WORDS, intentOfStem } from './intents';
import { tokenize } from './normalize';
import { stemItalian } from './stemmer';

const stemsOf = (text: string) => tokenize(text).map(stemItalian);

describe('INTENT_WORDS', () => {
  it('lists the words of every intent', () => {
    expect(Object.keys(INTENT_WORDS).sort()).toEqual(['create', 'list', 'transfer']);
  });

  it('has no stem shared by two intents', () => {
    const intentsByStem = new Map<string, Set<string>>();
    for (const [intent, words] of Object.entries(INTENT_WORDS)) {
      for (const word of words) {
        const stem = stemItalian(word);
        intentsByStem.set(stem, (intentsByStem.get(stem) ?? new Set()).add(intent));
      }
    }
    for (const intents of intentsByStem.values()) {
      expect(intents.size).toBe(1);
    }
  });
});

describe('intentOfStem', () => {
  it.each([
    ['nuovo', 'create'],
    ['crea', 'create'],
    ['vedo', 'list'],
    ['elenchi', 'list'],
    ['esporto', 'transfer'],
    ['xlsx', 'transfer'],
  ])('%s -> %s', (word, intent) => {
    expect(intentOfStem(stemItalian(word))).toBe(intent);
  });

  it('is undefined for ordinary words', () => {
    expect(intentOfStem(stemItalian('prodotto'))).toBeUndefined();
  });
});

describe('detectIntents', () => {
  it('detects the intents present in the query stems', () => {
    expect(detectIntents(stemsOf('aggiungere un cliente'))).toEqual(['create']);
    expect(detectIntents(stemsOf('esportare elenco clienti'))).toEqual(['transfer', 'list']);
  });

  it('returns each intent once', () => {
    expect(detectIntents(stemsOf('nuovo nuova creare'))).toEqual(['create']);
  });

  it('returns [] when there is none', () => {
    expect(detectIntents(stemsOf('prodotti'))).toEqual([]);
    expect(detectIntents([])).toEqual([]);
  });
});
