import { TestBed } from '@angular/core/testing';
import { echoTranslations } from '../../../testing/document-editor';
import { I18nService } from '../../core/i18n/i18n.service';
import { isLotTracked, isTracking, lotOptions, lotText, serialsIssue, serialsOf, trackingText } from './lot-serials';
import { MAX_SERIALS } from '../../shared/util/serials';

function i18n(): I18nService {
  TestBed.configureTestingModule({});
  echoTranslations();
  return TestBed.inject(I18nService);
}

describe('lot and serial helpers', () => {
  afterEach(() => vi.restoreAllMocks());

  it('knows the four trackings and which ones go by lot', () => {
    expect(['none', 'lot', 'lotExpiry', 'serial'].every(isTracking)).toBe(true);
    expect(isTracking('batch')).toBe(false);
    expect(isTracking(null)).toBe(false);
    expect(isLotTracked('lot')).toBe(true);
    expect(isLotTracked('lotExpiry')).toBe(true);
    expect(isLotTracked('serial')).toBe(false);
    expect(isLotTracked(undefined)).toBe(false);
  });

  it('keeps the serial numbers normalized (NFC, trimmed) and drops the empty ones', () => {
    expect(serialsOf([' A1 ', '', 'B2', '  '])).toEqual(['A1', 'B2']);
    expect(serialsOf(['e\u0301'])).toEqual(['\u00e9']);
    expect(serialsOf([])).toEqual([]);
  });

  it('finds what is wrong with the serial numbers entered', () => {
    expect(serialsIssue([])).toBeUndefined();
    expect(serialsIssue(['A', 'B'])).toBeUndefined();
    expect(serialsIssue(['A', ' A '])).toBe('incorrect');
    expect(serialsIssue(['x'.repeat(65)])).toBe('maxLength');
    expect(serialsIssue(['A\u0007'])).toBe('format');
    expect(serialsIssue(Array.from({ length: MAX_SERIALS + 1 }, (_, at) => `S${at}`))).toBe('tooMany');
  });

  it('writes a lot with its expiry only when it has one', () => {
    const t = i18n();
    expect(lotText(t, null)).toBe('');
    expect(lotText(t, { code: null, expiry: null })).toBe('');
    expect(lotText(t, { code: '', expiry: null })).toBe('');
    expect(lotText(t, { code: 'L1', expiry: null })).toBe('L1');
    expect(lotText(t, { code: 'L1', expiry: '2027-01-31' })).toContain('DOCUMENTS.LOTS.LOT_EXPIRY {"code":"L1"');
    expect(lotOptions(t, [{ id: 'a', code: 'L1', expiry: null }])).toEqual([{ value: 'a', label: 'L1' }]);
  });

  it('writes the lot and the first serial numbers of a line, with how many more there are', () => {
    const t = i18n();
    expect(trackingText(t, { lot: null, serials: [] })).toBe('');
    expect(trackingText(t, { lot: { code: 'L1', expiry: null }, serials: [] })).toBe('DOCUMENTS.LOTS.CELL_LOT {"lot":"L1"}');
    expect(trackingText(t, { lot: null, serials: ['A', 'B'] })).toBe('DOCUMENTS.LOTS.CELL_SERIALS {"serials":"A, B"}');
    const many = ['1', '2', '3', '4', '5', '6', '7'];
    expect(trackingText(t, { lot: { code: 'L1', expiry: null }, serials: many })).toBe(
      'DOCUMENTS.LOTS.CELL_LOT {"lot":"L1"} · DOCUMENTS.LOTS.CELL_SERIALS_MORE {"serials":"1, 2, 3, 4, 5","more":2}',
    );
  });
});
