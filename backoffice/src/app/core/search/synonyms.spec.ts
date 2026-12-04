import { tokenize } from './normalize';
import {
  buildSynonymLookup,
  MAX_PHRASE_WORDS,
  SYNONYM_GROUPS,
  SYNONYM_LOOKUP,
  segmentWords,
} from './synonyms';

describe('SYNONYM_GROUPS', () => {
  it('has no word in two groups (after normalization and stemming)', () => {
    expect(() => buildSynonymLookup(SYNONYM_GROUPS)).not.toThrow();
  });

  it('has groups of at least two members, each of at most three words', () => {
    for (const group of SYNONYM_GROUPS) {
      expect(group.length).toBeGreaterThanOrEqual(2);
      for (const member of group) {
        const words = tokenize(member).length;
        expect(words).toBeGreaterThanOrEqual(1);
        expect(words).toBeLessThanOrEqual(MAX_PHRASE_WORDS);
      }
    }
  });
});

describe('buildSynonymLookup', () => {
  it('maps every stemmed member to its group', () => {
    const lookup = buildSynonymLookup([
      ['cliente', 'contatto'],
      ['punto vendita', 'negozio'],
    ]);
    expect(lookup.get('client')).toBe(0);
    expect(lookup.get('contatt')).toBe(0);
    expect(lookup.get('punt vend')).toBe(1);
  });

  it('accepts the same stem twice inside one group', () => {
    const lookup = buildSynonymLookup([['fattura', 'fatturazione']]);
    expect(lookup.size).toBe(1);
  });

  it('rejects a stem shared by two groups', () => {
    expect(() => buildSynonymLookup([['vendita'], ['vendite']])).toThrow(/two groups/);
  });

  it.each([[''], ['uno due tre quattro']])('rejects the invalid member "%s"', (member) => {
    expect(() => buildSynonymLookup([[member]])).toThrow(/Invalid synonym/);
  });
});

describe('segmentWords', () => {
  it('returns [] for no words', () => {
    expect(segmentWords([])).toEqual([]);
  });

  it('recognizes the longest phrase first', () => {
    const segments = segmentWords(tokenize('fattura elettronica'));
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ text: 'fattura elettronica', size: 2 });
    expect(segments[0].group).toBe(SYNONYM_LOOKUP.get('fattur elettronic'));
  });

  it('recognizes three-word phrases', () => {
    const [segment] = segmentWords(['foglio', 'di', 'calcolo']);
    expect(segment.size).toBe(3);
    expect(segment.group).toBe(SYNONYM_LOOKUP.get('excel'));
  });

  it('falls back to single words and keeps words without a group', () => {
    const segments = segmentWords(tokenize('nuovo zzqx punto vendita'));
    expect(segments.map((segment) => segment.text)).toEqual(['nuovo', 'zzqx', 'punto vendita']);
    expect(segments.map((segment) => segment.group >= 0)).toEqual([true, false, true]);
    expect(segments[1].group).toBe(-1);
  });

  it('does not overlap phrases', () => {
    const segments = segmentWords(tokenize('punto vendita vendita'));
    expect(segments.map((segment) => segment.size)).toEqual([2, 1]);
  });

  it('accepts a custom lookup', () => {
    const lookup = buildSynonymLookup([['alfa', 'beta']]);
    expect(segmentWords(['alfa'], lookup)[0].group).toBe(0);
    expect(segmentWords(['cliente'], lookup)[0].group).toBe(-1);
  });
});
