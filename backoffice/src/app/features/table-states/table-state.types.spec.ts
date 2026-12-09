import { readFileSync } from 'node:fs';
import { flattenDictionary } from '../../core/i18n/dictionary';
import {
  DAY_MS,
  elapsedMs,
  isTableStateSort,
  isTableStatus,
  localizedName,
  STALE_AFTER_DAYS,
  staleDays,
  statusKey,
  statusTone,
  STATUS_TONES,
  TABLE_STATUSES,
} from './table-state.types';

const NOW = Date.parse('2026-12-04T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe('table state types', () => {
  it('knows the eleven states and gives each a tone', () => {
    expect(TABLE_STATUSES).toHaveLength(11);
    expect(Object.keys(STATUS_TONES).sort()).toEqual([...TABLE_STATUSES].sort());
    expect(statusTone('LOCKED_PRODUCTS')).toBe('danger');
    expect(statusTone('PAID')).toBe('success');
    expect(statusTone(null)).toBe('neutral');
  });

  it('recognizes the states and the orders of the API only', () => {
    expect(isTableStatus('BUSY')).toBe(true);
    expect(isTableStatus('busy')).toBe(false);
    expect(isTableStatus(undefined)).toBe(false);
    expect(isTableStateSort('-total')).toBe(true);
    expect(isTableStateSort('placeName')).toBe(false);
  });

  it('has a text in the dictionary for every state, send state and variant kind', () => {
    const keys = flattenDictionary(
      JSON.parse(readFileSync(`${process.cwd()}/public/i18n/it.json`, 'utf8')),
    );
    const expected = [
      ...[...TABLE_STATUSES, null].map((status) => statusKey(status)),
      ...['sent', 'notSent', 'locked'].map((state) => `TABLE_STATES.SEND.${state}`),
      ...['plus', 'minus', 'info'].map((kind) => `TABLE_STATES.VARIANT.${kind}`),
    ];
    expect(expected.filter((key) => !keys.has(key))).toEqual([]);
  });

  describe('elapsedMs', () => {
    it('counts from an instant to now, never below zero', () => {
      expect(elapsedMs(ago(5000), NOW)).toBe(5000);
      expect(elapsedMs(new Date(NOW + 60_000).toISOString(), NOW)).toBe(0);
    });

    it('is null for a missing or unreadable instant', () => {
      expect(elapsedMs(null, NOW)).toBeNull();
      expect(elapsedMs('garbage', NOW)).toBeNull();
    });
  });

  describe('staleDays', () => {
    it('flags a check not saved for more than the threshold, with the whole days', () => {
      expect(STALE_AFTER_DAYS).toBe(2);
      expect(staleDays(ago(2 * DAY_MS + 1), NOW)).toBe(2);
      expect(staleDays(ago(30 * DAY_MS + 5 * 3600_000), NOW)).toBe(30);
    });

    it('does not flag a recent check, up to the threshold included', () => {
      expect(staleDays(ago(1000), NOW)).toBeNull();
      expect(staleDays(ago(2 * DAY_MS), NOW)).toBeNull();
    });

    it('flags an unknown or unreadable last save with -1', () => {
      expect(staleDays(null, NOW)).toBe(-1);
      expect(staleDays('garbage', NOW)).toBe(-1);
    });
  });

  describe('localizedName', () => {
    it('takes a plain text as it is', () => {
      expect(localizedName('Acqua', 'it')).toBe('Acqua');
      expect(localizedName('', 'it')).toBeNull();
      expect(localizedName(null, 'it')).toBeNull();
    });

    it('prefers the language of the user, then Italian, then the first text', () => {
      const name = { en: 'Water', it: 'Acqua', de: 'Wasser' };
      expect(localizedName(name, 'en')).toBe('Water');
      expect(localizedName(name, 'fr')).toBe('Acqua');
      expect(localizedName(name, null)).toBe('Acqua');
      expect(localizedName({ de: 'Wasser', en: 'Water' }, 'fr')).toBe('Wasser');
    });

    it('ignores empty and non-text values, and gives null when nothing is left', () => {
      expect(localizedName({ it: '', en: 'Water' }, 'it')).toBe('Water');
      expect(localizedName({ it: 3 as unknown as string }, 'it')).toBeNull();
      expect(localizedName({}, 'it')).toBeNull();
    });
  });
});
