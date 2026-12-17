import { IT } from '../../../testing/search';
import {
  buildTabCatalog,
  MAX_PHRASE_TOKENS,
  MAX_PHRASE_WORDS,
  PRODUCT_TABS_OFF,
  splitTabPhrase,
  TAB_DEFINITIONS,
  TABBED_TYPES,
} from './data-search-tabs';
import { tokenize } from './normalize';
import { stemItalian } from './stemmer';
import { ITALIAN_STOPWORDS } from './stopwords';

const label = (key: string) => IT.get(key)!;
const catalog = buildTabCatalog(label);
const split = (text: string) => splitTabPhrase(text, catalog, 2);

describe('TAB_DEFINITIONS', () => {
  it('has the tabs of the five record pages, the general one left out', () => {
    expect(TABBED_TYPES.map((type) => TAB_DEFINITIONS[type].length)).toEqual([8, 6, 6, 14, 5]);
    for (const type of TABBED_TYPES) {
      expect(TAB_DEFINITIONS[type].map((tab) => tab.id)).not.toContain('general');
      expect(TAB_DEFINITIONS[type].map((tab) => tab.id)).not.toContain('profile');
    }
  });

  it('gives a route path to the tabs of places and companies only', () => {
    expect(TAB_DEFINITIONS.places.find((tab) => tab.id === 'openingHours')!.path).toBe('hours');
    expect(TAB_DEFINITIONS.companies.find((tab) => tab.id === 'eInvoicing')!.path).toBe(
      'e-invoicing',
    );
    for (const type of ['contacts', 'products', 'users'] as const) {
      expect(TAB_DEFINITIONS[type].every((tab) => tab.path === undefined)).toBe(true);
    }
  });

  it('takes the conditions of the tab from the rule table of its page', () => {
    const tab = (type: keyof typeof TAB_DEFINITIONS, id: string) =>
      TAB_DEFINITIONS[type].find((candidate) => candidate.id === id)!.conditions;
    expect(tab('places', 'rooms')).toEqual({ feature: 'rooms', featureUnlessRoles: ['PSA', 'D'] });
    expect(tab('places', 'storages')).toEqual({});
    expect(tab('contacts', 'purchases')).toEqual({ permissions: ['sales:read'] });
    expect(tab('products', 'stock')).toEqual({ feature: 'warehouse' });
    expect(tab('users', 'pos')).toEqual({ feature: 'cash' });
  });

  it('knows what the families do not have', () => {
    expect(PRODUCT_TABS_OFF.products).toEqual([]);
    expect(PRODUCT_TABS_OFF.services).toContain('stock');
    expect(PRODUCT_TABS_OFF.services).toContain('tracking');
    expect(PRODUCT_TABS_OFF.modifiers).toEqual(['variants', 'stations']);
  });
});

describe('buildTabCatalog', () => {
  it('names every tab of every type by its label', () => {
    for (const type of TABBED_TYPES) {
      for (const tab of TAB_DEFINITIONS[type]) {
        const result = split(`caffè ${label(tab.labelKey)}`);
        expect(result, `${type}.${tab.id}`).not.toBeNull();
        expect(result!.remainder).toBe('caffè');
        expect(result!.tabs[type], `${type}.${tab.id}`).toBe(tab.id);
      }
    }
  });

  it('names every tab by each of its short keywords and by none of the long ones', () => {
    for (const type of TABBED_TYPES) {
      for (const tab of TAB_DEFINITIONS[type]) {
        for (const keyword of tab.keywords) {
          const words = tokenize(keyword);
          const short =
            words.length <= MAX_PHRASE_TOKENS &&
            words.filter((word) => !ITALIAN_STOPWORDS.has(word)).length <= MAX_PHRASE_WORDS;
          const key = words.map(stemItalian).join(' ');
          const hits = catalog.phrases.get(key) ?? [];
          expect(
            hits.some((hit) => hit.type === type && hit.id === tab.id),
            `${type}.${tab.id}: ${keyword}`,
          ).toBe(short);
        }
      }
    }
  });

  it('never names two tabs of one type by the same phrase', () => {
    for (const [phrase, hits] of catalog.phrases) {
      for (const type of TABBED_TYPES) {
        const ids = new Set(hits.filter((hit) => hit.type === type).map((hit) => hit.id));
        expect(ids.size, phrase).toBeLessThanOrEqual(1);
      }
    }
  });

  it('does not use the questions as phrases, only the tab name in them', () => {
    expect(catalog.phrases.has('dove impost i depos')).toBe(false);
    expect(split('caffè dove imposto i depositi')).toEqual({
      remainder: 'caffè dove imposto',
      tabs: { places: 'storages' },
    });
  });

  it('follows the language of the dictionary', () => {
    const english = buildTabCatalog((key) =>
      key === 'PLACES.SECTION.STORAGES' ? 'Warehouses' : label(key),
    );
    expect(splitTabPhrase('bar warehouses', english, 2)?.tabs).toEqual({ places: 'storages' });
  });
});

describe('splitTabPhrase', () => {
  it.each([
    ['bar centrale depositi', 'bar centrale', 'storages'],
    ['bar centrale deposito', 'bar centrale', 'storages'],
    ['Bar Centrale DEPOSITO', 'Bar Centrale', 'storages'],
    ['depositi bar centrale', 'bar centrale', 'storages'],
    ['Depositi  del   bar centrale', 'bar centrale', 'storages'],
    ['bar centrale di depositi', 'bar centrale', 'storages'],
    ['bar centrale orari di apertura', 'bar centrale', 'openingHours'],
    ['  bar centrale   orari ', 'bar centrale', 'openingHours'],
    ['caffè depositi', 'caffè', 'storages'],
  ])('splits "%s" into "%s" and the tab %s of the places', (text, remainder, tab) => {
    expect(split(text)).toEqual({ remainder, tabs: { places: tab } });
  });

  it('keeps the characters of the record text as they were typed', () => {
    expect(split("Pasticceria L'Ànima depositi")!.remainder).toBe("Pasticceria L'Ànima");
  });

  it('prefers the longest phrase', () => {
    // "orari di apertura" (3 words) beats "apertura"-like shorter phrases at the same side.
    expect(split('bar centrale orari di apertura')!.remainder).toBe('bar centrale');
    // "carte fedeltà" (2 words) as a whole, not only its last word.
    expect(split('rossi mario carte fedeltà')).toEqual({
      remainder: 'rossi mario',
      tabs: { contacts: 'fidelity' },
    });
  });

  it('prefers the end of the text when both ends have a phrase of the same length', () => {
    expect(split('depositi bar centrale orari')).toEqual({
      remainder: 'depositi bar centrale',
      tabs: { places: 'openingHours' },
    });
  });

  it('falls back to the start when the end has no phrase', () => {
    expect(split('orari bar centrale')!.remainder).toBe('bar centrale');
  });

  it('keeps the tabs of every type the phrase names', () => {
    expect(split('rossi media')).toEqual({
      remainder: 'rossi',
      tabs: { places: 'media', companies: 'media', products: 'media' },
    });
    expect(split('rossi codice destinatario')!.tabs).toEqual({
      companies: 'eInvoicing',
      contacts: 'company',
    });
  });

  it.each([
    ['depositi'],
    ['Depositi '],
    ['orari di apertura'],
    ['carte fedeltà'],
    ['b depositi'],
    ['depositi b'],
    ['bar depositi centrale'],
    ['bar centrale'],
    ['bar centrale di'],
    ['depositi del'],
    [''],
    ['   '],
    ['- depositi'],
  ])('does not split "%s"', (text) => {
    expect(split(text)).toBeNull();
  });

  it('needs a remainder of the length the search accepts', () => {
    expect(split('ba depositi')!.remainder).toBe('ba');
    expect(splitTabPhrase('ba depositi', catalog, 3)).toBeNull();
  });

  it('looks for a shorter phrase when the longest leaves too little', () => {
    // "carte fedeltà" leaves "x", too short, and the single word "fedeltà" is not a phrase.
    expect(split('x carte fedeltà')).toBeNull();
    // The whole "orari di apertura" leaves "x"; the word "orari" leaves "apertura x" ("di" leaves with it).
    expect(split('orari di apertura x')!.remainder).toBe('apertura x');
  });

  it('ignores the words that are only punctuation', () => {
    expect(split('bar centrale - depositi')!.remainder).toBe('bar centrale');
  });

  it('handles the accented words', () => {
    expect(split('bar centrale ecommerce')!.tabs).toEqual({ companies: 'customerApp' });
    expect(split('rossi carte fedelta')!.tabs).toEqual({ contacts: 'fidelity' });
  });
});
