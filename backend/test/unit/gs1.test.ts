import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GS, MAX_GS1_INPUT, gs1CheckDigit, gtinCandidates, hasValidCheckDigit, isGs1Failure, parseGs1 } from '../../src/shared/gs1/gs1.ts';

const NOW = new Date('2026-12-17T10:00:00.000Z');
const GTIN = '09501101530003';
const SSCC = '106141411234567897';
const parse = (input: string, now = NOW) => parseGs1(input, now);
const failure = (input: string) => {
  const result = parse(input);
  assert.ok(result !== null && isGs1Failure(result), `not a failure: ${JSON.stringify(result)}`);
  return result.error;
};

describe('gs1: check digit', () => {
  it('computes and verifies the GS1 check digit', () => {
    assert.equal(gs1CheckDigit('0950110153000'), 3);
    assert.equal(gs1CheckDigit('10614141123456789'), 7);
    assert.equal(gs1CheckDigit('0501234567890'), 0);
    assert.equal(hasValidCheckDigit(GTIN), true);
    assert.equal(hasValidCheckDigit('09501101530004'), false);
    assert.equal(hasValidCheckDigit('0950110153000x'), false);
    assert.equal(hasValidCheckDigit('0'), false);
  });
});

describe('gs1: candidates', () => {
  it('drops leading zeros to the GTIN-13, GTIN-12 and GTIN-8 forms', () => {
    assert.deepEqual(gtinCandidates(GTIN), [GTIN, '9501101530003']);
    assert.deepEqual(gtinCandidates('00012345678905'), ['00012345678905', '0012345678905', '012345678905']);
    assert.deepEqual(gtinCandidates('00000012345670'), ['00000012345670', '0000012345670', '000012345670', '12345670']);
    assert.deepEqual(gtinCandidates('19501101530000'), ['19501101530000']);
  });
});

describe('gs1: forms', () => {
  it('reads the human readable form with parentheses', () => {
    assert.deepEqual(parse(`(01)${GTIN}(17)271200(10)AB-12`), { gtin: GTIN, expiry: '2027-12-31', lot: 'AB-12' });
  });

  it('reads the raw form, with GS after a variable element and none after a fixed one', () => {
    assert.deepEqual(parse(`01${GTIN}10LOT1${GS}17271231`), { gtin: GTIN, lot: 'LOT1', expiry: '2027-12-31' });
    assert.deepEqual(parse(`01${GTIN}17271231`), { gtin: GTIN, expiry: '2027-12-31' });
    assert.deepEqual(parse(`01${GTIN}10LOT1`), { gtin: GTIN, lot: 'LOT1' });
    // A GS at the end, a doubled one and one after a fixed element are tolerated.
    assert.deepEqual(parse(`01${GTIN}10LOT1${GS}`), { gtin: GTIN, lot: 'LOT1' });
    assert.deepEqual(parse(`01${GTIN}${GS}${GS}21S1`), { gtin: GTIN, serial: 'S1' });
    assert.deepEqual(parse(`${GS}01${GTIN}`), { gtin: GTIN });
  });

  it('reads every symbology identifier and refuses the other ones as not GS1', () => {
    for (const prefix of [']C1', ']e0', ']d2', ']Q3']) {
      assert.deepEqual(parse(`${prefix}01${GTIN}10A`), { gtin: GTIN, lot: 'A' });
      assert.deepEqual(parse(`${prefix}(01)${GTIN}`), { gtin: GTIN });
    }
    for (const prefix of [']E0', ']C0', ']d1', ']A0', ']', ']zz']) {
      assert.equal(parse(`${prefix}01${GTIN}`), null);
    }
    assert.deepEqual(failure(']C1'), { code: 'gs1Malformed' });
  });

  it('answers null for a plain barcode and for a raw string that is no GS1', () => {
    assert.equal(parse(''), null);
    assert.equal(parse('8000000000001'), null);
    assert.equal(parse('0123456789012'), null);
    assert.equal(parse('3760123456789'), null);
    assert.equal(parse('1012345678905'), null);
    assert.equal(parse('2112345678901'), null);
    assert.equal(parse('ABC-123'), null);
    assert.equal(parse('01'), null);
    // A raw string with a valid GTIN and nothing else is GS1; one with only a lot or a serial is not.
    assert.deepEqual(parse(`01${GTIN}`), { gtin: GTIN });
    assert.deepEqual(parse(`00${SSCC}`), { sscc: SSCC });
  });

  it('respects the limit of 256 characters', () => {
    const lot = 'A'.repeat(MAX_GS1_INPUT - 4);
    assert.equal(parse(`${GS}10${lot}`.padEnd(MAX_GS1_INPUT + 1, 'A')), null);
    assert.equal(MAX_GS1_INPUT, 256);
    // At the limit the string is read (and a lot of 20 characters is the longest).
    assert.deepEqual(failure(`(10)${'A'.repeat(MAX_GS1_INPUT - 4)}`), { code: 'gs1Length', ai: '10' });
  });
});

describe('gs1: application identifiers', () => {
  it('reads each AI', () => {
    assert.deepEqual(parse(`(00)${SSCC}`), { sscc: SSCC });
    assert.deepEqual(parse(`(01)${GTIN}`), { gtin: GTIN });
    assert.deepEqual(parse(`(02)${GTIN}`), { gtin: GTIN });
    assert.deepEqual(parse('(10)A!"%&\'()*+,-./09'), { lot: 'A!"%&\'()*+,-./09' });
    assert.deepEqual(parse('(10)Zz_:;<=>?'), { lot: 'Zz_:;<=>?' });
    assert.deepEqual(parse('(11)261201'), { productionDate: '2026-12-01' });
    assert.deepEqual(parse('(13)261202'), { packagingDate: '2026-12-02' });
    assert.deepEqual(parse('(15)261203'), { bestBefore: '2026-12-03' });
    assert.deepEqual(parse('(16)261204'), { bestBefore: '2026-12-04' });
    assert.deepEqual(parse('(17)261205'), { expiry: '2026-12-05' });
    assert.deepEqual(parse('(21)SN-0001'), { serial: 'SN-0001' });
    assert.deepEqual(parse('(30)12'), { count: 12 });
    assert.deepEqual(parse('(37)00000012'), { count: 12 });
  });

  it('refuses an AI that is not supported, with the AI', () => {
    assert.deepEqual(failure('(91)X'), { code: 'gs1Unsupported', ai: '91' });
    assert.deepEqual(failure('(3103)000123'), { code: 'gs1Unsupported', ai: '3103' });
    assert.deepEqual(failure(`${GS}91ABC`), { code: 'gs1Unsupported', ai: '91' });
    assert.deepEqual(failure(`${GS}01${GTIN}3103000123`), { code: 'gs1Unsupported', ai: '31' });
  });

  it('refuses an AI twice, also when two AIs give the same field', () => {
    assert.deepEqual(failure(`(01)${GTIN}(01)${GTIN}`), { code: 'gs1Duplicate', ai: '01' });
    assert.deepEqual(failure(`(01)${GTIN}(02)${GTIN}`), { code: 'gs1Duplicate', ai: '02' });
    assert.deepEqual(failure('(15)261203(16)261204'), { code: 'gs1Duplicate', ai: '16' });
    assert.deepEqual(failure(`01${GTIN}10A${GS}10B`), { code: 'gs1Duplicate', ai: '10' });
    assert.deepEqual(failure('(30)1(37)2'), { code: 'gs1Duplicate', ai: '37' });
  });

  it('refuses a wrong length', () => {
    assert.deepEqual(failure('(01)0950110153000'), { code: 'gs1Length', ai: '01' });
    assert.deepEqual(failure(`(01)${GTIN}0`), { code: 'gs1Length', ai: '01' });
    assert.deepEqual(failure(`(00)${SSCC.slice(1)}`), { code: 'gs1Length', ai: '00' });
    assert.deepEqual(failure('(17)2712'), { code: 'gs1Length', ai: '17' });
    assert.deepEqual(failure('(10)'), { code: 'gs1Length', ai: '10' });
    assert.deepEqual(failure('(10)ABCDEFGHIJKLMNOPQRSTU'), { code: 'gs1Length', ai: '10' });
    assert.deepEqual(failure('(21)ABCDEFGHIJKLMNOPQRSTU'), { code: 'gs1Length', ai: '21' });
    assert.deepEqual(failure('(30)123456789'), { code: 'gs1Length', ai: '30' });
    assert.deepEqual(failure(`${GS}01${GTIN.slice(0, 5)}`), { code: 'gs1Length', ai: '01' });
    assert.deepEqual(failure(`${GS}10`), { code: 'gs1Length', ai: '10' });
    assert.deepEqual(failure(`10${GS}`), { code: 'gs1Length', ai: '10' });
    assert.deepEqual(failure(`${GS}10ABCDEFGHIJKLMNOPQRSTU`), { code: 'gs1Length', ai: '10' });
    assert.deepEqual(parse(`10ABCDEFGHIJKLMNOPQRST${GS}`), { lot: 'ABCDEFGHIJKLMNOPQRST' });
  });

  it('refuses a character outside the set', () => {
    assert.deepEqual(failure('(10)AB C'), { code: 'gs1Charset', ai: '10' });
    assert.deepEqual(failure('(10)AB#C'), { code: 'gs1Charset', ai: '10' });
    assert.deepEqual(failure('(10)ABè'), { code: 'gs1Charset', ai: '10' });
    assert.deepEqual(failure('(21)A@'), { code: 'gs1Charset', ai: '21' });
    assert.deepEqual(failure('(30)1x'), { code: 'gs1Charset', ai: '30' });
    assert.deepEqual(failure('(17)27121A'), { code: 'gs1Charset', ai: '17' });
    assert.deepEqual(failure(`(01)0950110153000x`), { code: 'gs1Charset', ai: '01' });
    assert.deepEqual(failure(`${GS}10A\tB`), { code: 'gs1Charset', ai: '10' });
  });

  it('refuses a wrong check digit', () => {
    assert.deepEqual(failure('(01)09501101530004'), { code: 'gs1CheckDigit', ai: '01' });
    assert.deepEqual(failure('(02)09501101530004'), { code: 'gs1CheckDigit', ai: '02' });
    assert.deepEqual(failure('(00)106141411234567890'), { code: 'gs1CheckDigit', ai: '00' });
  });

  it('refuses a malformed string that looks like GS1', () => {
    assert.deepEqual(failure('(01'), { code: 'gs1Malformed' });
    assert.deepEqual(failure('(abc)12'), { code: 'gs1Malformed' });
    assert.deepEqual(failure(`x(01)${GTIN}`.replace('x', '(')), { code: 'gs1Malformed' });
    assert.deepEqual(failure(`${GS}A1X`), { code: 'gs1Malformed' });
    assert.deepEqual(failure(`${GS}1`), { code: 'gs1Malformed' });
    assert.deepEqual(failure(']C1AB'), { code: 'gs1Malformed' });
  });
});

describe('gs1: dates', () => {
  it('uses DD=00 for the last day of the month, in leap and non-leap Februaries', () => {
    assert.deepEqual(parse('(17)280200'), { expiry: '2028-02-29' });
    assert.deepEqual(parse('(17)270200'), { expiry: '2027-02-28' });
    assert.deepEqual(parse('(17)271200'), { expiry: '2027-12-31' });
    assert.deepEqual(parse('(17)270400'), { expiry: '2027-04-30' });
    assert.deepEqual(parse('(17)280229'), { expiry: '2028-02-29' });
    assert.deepEqual(parse('(17)000200'), { expiry: '2000-02-29' });
    assert.deepEqual(parse('(17)000229'), { expiry: '2000-02-29' });
  });

  it('refuses impossible dates', () => {
    for (const value of ['270229', '270431', '271301', '270001', '270132']) {
      assert.deepEqual(failure(`(17)${value}`), { code: 'gs1Date', ai: '17' });
    }
    assert.deepEqual(failure('(11)271301'), { code: 'gs1Date', ai: '11' });
  });

  it('chooses the century with the sliding window of 49 years back and 50 forward', () => {
    // 2026: 2076 is the farthest year forward, 1977 the farthest one back.
    assert.deepEqual(parse('(17)760101'), { expiry: '2076-01-01' });
    assert.deepEqual(parse('(17)770101'), { expiry: '1977-01-01' });
    assert.deepEqual(parse('(17)260101'), { expiry: '2026-01-01' });
    assert.deepEqual(parse('(17)990101'), { expiry: '1999-01-01' });
    assert.deepEqual(parse('(17)000101'), { expiry: '2000-01-01' });
    // The clock moves the window.
    const later = new Date('2050-06-01T00:00:00.000Z');
    assert.deepEqual(parse('(17)990101', later), { expiry: '2099-01-01' });
    assert.deepEqual(parse('(17)010101', later), { expiry: '2001-01-01' });
    assert.deepEqual(parse('(17)000101', later), { expiry: '2100-01-01' });
    assert.deepEqual(parse('(17)010101', new Date('2098-01-01T00:00:00.000Z')), { expiry: '2101-01-01' });
  });
});
