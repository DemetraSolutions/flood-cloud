import { defaultExpiringBefore, LOT_REPORT_PATHS, LOT_REPORTS, lotReportRequest, validLotReportFilters } from './lot-reports.types';

const ID = '665f1c2e9b1d4a0012ab34a1';
const OTHER = '665f1c2e9b1d4a0012ab34a2';
const TODAY = '2026-12-09';

describe('lot reports types', () => {
  it('maps every report to the path of its server route', () => {
    expect(LOT_REPORTS.map((report) => LOT_REPORT_PATHS[report])).toEqual(['lots/stock', 'lots/expiring', 'serials', 'traceability']);
  });

  describe('validLotReportFilters', () => {
    it('keeps the valid values of the filters of the report', () => {
      expect(
        validLotReportFilters('lots-stock', { placeId: ID, storageId: OTHER, productId: ID, categoryId: ID, expiringBefore: '2027-01-31', expired: 'false', includeZero: 'true' }),
      ).toEqual({ placeId: ID, storageId: OTHER, productId: ID, categoryId: ID, expiringBefore: '2027-01-31', expired: 'false', includeZero: 'true' });
    });

    it('drops the invalid values and the unknown names', () => {
      expect(
        validLotReportFilters('lots-stock', { placeId: 'zz', storageId: ID.toUpperCase(), productId: undefined, expiringBefore: '2027-02-30', expired: 'maybe', includeZero: 'false', number: 'x' }),
      ).toEqual({});
    });

    it('takes the day of the expiring lots, and drops an impossible one', () => {
      expect(validLotReportFilters('lots-expiring', { before: '2027-03-01', categoryId: ID })).toEqual({ before: '2027-03-01', categoryId: ID });
      expect(validLotReportFilters('lots-expiring', { before: '2027-13-01' })).toEqual({});
    });

    it('takes a text of up to 64 characters without spaces around it', () => {
      expect(validLotReportFilters('serials', { number: 'SN-1' })).toEqual({ number: 'SN-1' });
      expect(validLotReportFilters('serials', { number: 'a'.repeat(64) })).toEqual({ number: 'a'.repeat(64) });
      expect(validLotReportFilters('serials', { number: 'a'.repeat(65) })).toEqual({});
      expect(validLotReportFilters('serials', { number: '' })).toEqual({});
      expect(validLotReportFilters('serials', { number: ' SN-1' })).toEqual({});
      expect(validLotReportFilters('serials', { number: 'SN-1 ' })).toEqual({});
    });

    it('takes the filters of the traceability', () => {
      expect(validLotReportFilters('traceability', { productId: ID, lotId: OTHER, lotCode: 'L1', serial: 'S1', placeId: ID })).toEqual({ productId: ID, lotId: OTHER, lotCode: 'L1', serial: 'S1' });
      expect(validLotReportFilters('traceability', { lotId: 'x', lotCode: ' L1', serial: '' })).toEqual({});
    });
  });

  describe('defaultExpiringBefore', () => {
    it('is a month from today', () => {
      expect(defaultExpiringBefore(TODAY)).toBe('2027-01-08');
    });
  });

  describe('lotReportRequest', () => {
    it('sends the filters of the stock by lot and of the serials as they are', () => {
      expect(lotReportRequest('lots-stock', { productId: ID, expired: 'true' }, TODAY)).toEqual({ productId: ID, expired: 'true' });
      expect(lotReportRequest('serials', { number: 'S1' }, TODAY)).toEqual({ number: 'S1' });
    });

    it('drops the storage when there is no point of sale', () => {
      expect(lotReportRequest('lots-stock', { storageId: ID }, TODAY)).toEqual({});
      expect(lotReportRequest('lots-stock', { placeId: OTHER, storageId: ID }, TODAY)).toEqual({ placeId: OTHER, storageId: ID });
    });

    it('looks a month ahead for the expiring lots unless a day is chosen', () => {
      expect(lotReportRequest('lots-expiring', {}, TODAY)).toEqual({ before: '2027-01-08' });
      expect(lotReportRequest('lots-expiring', { before: '2027-03-01' }, TODAY)).toEqual({ before: '2027-03-01' });
    });

    it('asks the traceability of a product with a lot id or a lot code', () => {
      expect(lotReportRequest('traceability', { productId: ID, lotId: OTHER }, TODAY)).toEqual({ productId: ID, lotId: OTHER });
      expect(lotReportRequest('traceability', { productId: ID, lotCode: 'L1' }, TODAY)).toEqual({ productId: ID, lotCode: 'L1' });
    });

    it('asks the traceability of a serial number, with or without the product', () => {
      expect(lotReportRequest('traceability', { serial: 'S1' }, TODAY)).toEqual({ serial: 'S1' });
      expect(lotReportRequest('traceability', { serial: 'S1', productId: ID }, TODAY)).toEqual({ serial: 'S1', productId: ID });
    });

    it('asks nothing while the way is not exactly one', () => {
      expect(lotReportRequest('traceability', {}, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { productId: ID }, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { lotCode: 'L1' }, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { productId: ID, lotId: OTHER, lotCode: 'L1' }, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { productId: ID, lotId: OTHER, serial: 'S1' }, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { productId: ID, lotCode: 'L1', serial: 'S1' }, TODAY)).toBeNull();
      expect(lotReportRequest('traceability', { lotId: OTHER, serial: 'S1' }, TODAY)).toBeNull();
    });
  });
});
