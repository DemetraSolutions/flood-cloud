// Port of backend/test/unit/gs1.test.ts: the same vectors, so that the reader of
// the till and the one of the cloud stay aligned.
import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

final now = DateTime.utc(2026, 12, 17, 10);
const gtin = '09501101530003';
const sscc = '106141411234567897';
const gs = gs1GroupSeparator;

Map<String, Object>? parse(String input, [DateTime? at]) {
  final result = parseGs1(input, at ?? now);
  return switch (result) {
    null => null,
    Gs1Data() => result.toMap(),
    Gs1Failure() => throw StateError('failure: $result'),
  };
}

Map<String, String?> failure(String input) {
  final result = parseGs1(input, now);
  expect(result, isA<Gs1Failure>(), reason: 'not a failure: $result');
  final f = result! as Gs1Failure;
  return {'code': f.code.name, 'ai': f.ai};
}

Map<String, String?> fail(String code, [String? ai]) => {
  'code': code,
  'ai': ai,
};

void main() {
  group('gs1: check digit', () {
    test('computes and verifies the GS1 check digit', () {
      expect(gs1CheckDigit('0950110153000'), 3);
      expect(gs1CheckDigit('10614141123456789'), 7);
      expect(gs1CheckDigit('0501234567890'), 0);
      expect(hasValidCheckDigit(gtin), isTrue);
      expect(hasValidCheckDigit('09501101530004'), isFalse);
      expect(hasValidCheckDigit('0950110153000x'), isFalse);
      expect(hasValidCheckDigit('0'), isFalse);
    });
  });

  group('gs1: candidates', () {
    test('drops leading zeros to the GTIN-13, GTIN-12 and GTIN-8 forms', () {
      expect(gtinCandidates(gtin), [gtin, '9501101530003']);
      expect(gtinCandidates('00012345678905'), [
        '00012345678905',
        '0012345678905',
        '012345678905',
      ]);
      expect(gtinCandidates('00000012345670'), [
        '00000012345670',
        '0000012345670',
        '000012345670',
        '12345670',
      ]);
      expect(gtinCandidates('19501101530000'), ['19501101530000']);
    });
  });

  group('gs1: forms', () {
    test('reads the human readable form with parentheses', () {
      expect(parse('(01)$gtin(17)271200(10)AB-12'), {
        'gtin': gtin,
        'expiry': '2027-12-31',
        'lot': 'AB-12',
      });
    });

    test('reads the raw form, with GS after a variable element', () {
      expect(parse('01${gtin}10LOT1${gs}17271231'), {
        'gtin': gtin,
        'lot': 'LOT1',
        'expiry': '2027-12-31',
      });
      expect(parse('01${gtin}17271231'), {
        'gtin': gtin,
        'expiry': '2027-12-31',
      });
      expect(parse('01${gtin}10LOT1'), {'gtin': gtin, 'lot': 'LOT1'});
      // A GS at the end, a doubled one and one after a fixed element.
      expect(parse('01${gtin}10LOT1$gs'), {'gtin': gtin, 'lot': 'LOT1'});
      expect(parse('01$gtin$gs${gs}21S1'), {'gtin': gtin, 'serial': 'S1'});
      expect(parse('${gs}01$gtin'), {'gtin': gtin});
    });

    test('reads every symbology identifier, refuses the others as not GS1', () {
      for (final prefix in [']C1', ']e0', ']d2', ']Q3']) {
        expect(parse('${prefix}01${gtin}10A'), {'gtin': gtin, 'lot': 'A'});
        expect(parse('$prefix(01)$gtin'), {'gtin': gtin});
      }
      for (final prefix in [']E0', ']C0', ']d1', ']A0', ']', ']zz']) {
        expect(parse('${prefix}01$gtin'), isNull);
      }
      expect(failure(']C1'), fail('gs1Malformed'));
    });

    test('answers null for a plain barcode and for a raw non GS1 string', () {
      expect(parse(''), isNull);
      expect(parse('8000000000001'), isNull);
      expect(parse('0123456789012'), isNull);
      expect(parse('3760123456789'), isNull);
      expect(parse('1012345678905'), isNull);
      expect(parse('2112345678901'), isNull);
      expect(parse('ABC-123'), isNull);
      expect(parse('01'), isNull);
      expect(parse('01$gtin'), {'gtin': gtin});
      expect(parse('00$sscc'), {'sscc': sscc});
    });

    test('respects the limit of 256 characters', () {
      final lot = 'A' * (maxGs1Input - 4);
      expect(parse('${gs}10$lot'.padRight(maxGs1Input + 1, 'A')), isNull);
      expect(maxGs1Input, 256);
      expect(failure('(10)$lot'), fail('gs1Length', '10'));
    });
  });

  group('gs1: application identifiers', () {
    test('reads each AI', () {
      expect(parse('(00)$sscc'), {'sscc': sscc});
      expect(parse('(01)$gtin'), {'gtin': gtin});
      expect(parse('(02)$gtin'), {'gtin': gtin});
      expect(parse('(10)A!"%&\'()*+,-./09'), {'lot': 'A!"%&\'()*+,-./09'});
      expect(parse('(10)Zz_:;<=>?'), {'lot': 'Zz_:;<=>?'});
      expect(parse('(11)261201'), {'productionDate': '2026-12-01'});
      expect(parse('(13)261202'), {'packagingDate': '2026-12-02'});
      expect(parse('(15)261203'), {'bestBefore': '2026-12-03'});
      expect(parse('(16)261204'), {'bestBefore': '2026-12-04'});
      expect(parse('(17)261205'), {'expiry': '2026-12-05'});
      expect(parse('(21)SN-0001'), {'serial': 'SN-0001'});
      expect(parse('(30)12'), {'count': 12});
      expect(parse('(37)00000012'), {'count': 12});
    });

    test('refuses an AI that is not supported, with the AI', () {
      expect(failure('(91)X'), fail('gs1Unsupported', '91'));
      expect(failure('(3103)000123'), fail('gs1Unsupported', '3103'));
      expect(failure('${gs}91ABC'), fail('gs1Unsupported', '91'));
      expect(failure('${gs}01${gtin}3103000123'), fail('gs1Unsupported', '31'));
    });

    test('refuses an AI twice, also when two AIs give the same field', () {
      expect(failure('(01)$gtin(01)$gtin'), fail('gs1Duplicate', '01'));
      expect(failure('(01)$gtin(02)$gtin'), fail('gs1Duplicate', '02'));
      expect(failure('(15)261203(16)261204'), fail('gs1Duplicate', '16'));
      expect(failure('01${gtin}10A${gs}10B'), fail('gs1Duplicate', '10'));
      expect(failure('(30)1(37)2'), fail('gs1Duplicate', '37'));
    });

    test('refuses a wrong length', () {
      expect(failure('(01)0950110153000'), fail('gs1Length', '01'));
      expect(failure('(01)${gtin}0'), fail('gs1Length', '01'));
      expect(failure('(00)${sscc.substring(1)}'), fail('gs1Length', '00'));
      expect(failure('(17)2712'), fail('gs1Length', '17'));
      expect(failure('(10)'), fail('gs1Length', '10'));
      expect(failure('(10)ABCDEFGHIJKLMNOPQRSTU'), fail('gs1Length', '10'));
      expect(failure('(21)ABCDEFGHIJKLMNOPQRSTU'), fail('gs1Length', '21'));
      expect(failure('(30)123456789'), fail('gs1Length', '30'));
      expect(
        failure('${gs}01${gtin.substring(0, 5)}'),
        fail('gs1Length', '01'),
      );
      expect(failure('${gs}10'), fail('gs1Length', '10'));
      expect(failure('10$gs'), fail('gs1Length', '10'));
      expect(failure('${gs}10ABCDEFGHIJKLMNOPQRSTU'), fail('gs1Length', '10'));
      expect(parse('10ABCDEFGHIJKLMNOPQRST$gs'), {
        'lot': 'ABCDEFGHIJKLMNOPQRST',
      });
    });

    test('refuses a character outside the set', () {
      expect(failure('(10)AB C'), fail('gs1Charset', '10'));
      expect(failure('(10)AB#C'), fail('gs1Charset', '10'));
      expect(failure('(10)ABè'), fail('gs1Charset', '10'));
      expect(failure('(21)A@'), fail('gs1Charset', '21'));
      expect(failure('(30)1x'), fail('gs1Charset', '30'));
      expect(failure('(17)27121A'), fail('gs1Charset', '17'));
      expect(failure('(01)0950110153000x'), fail('gs1Charset', '01'));
      expect(failure('${gs}10A\tB'), fail('gs1Charset', '10'));
    });

    test('refuses a wrong check digit', () {
      expect(failure('(01)09501101530004'), fail('gs1CheckDigit', '01'));
      expect(failure('(02)09501101530004'), fail('gs1CheckDigit', '02'));
      expect(failure('(00)106141411234567890'), fail('gs1CheckDigit', '00'));
    });

    test('refuses a malformed string that looks like GS1', () {
      expect(failure('(01'), fail('gs1Malformed'));
      expect(failure('(abc)12'), fail('gs1Malformed'));
      expect(failure('(($gtin'.replaceFirst('((', '(')), fail('gs1Malformed'));
      expect(failure('${gs}A1X'), fail('gs1Malformed'));
      expect(failure('${gs}1'), fail('gs1Malformed'));
      expect(failure(']C1AB'), fail('gs1Malformed'));
    });
  });

  group('gs1: dates', () {
    test('uses DD=00 for the last day of the month', () {
      expect(parse('(17)280200'), {'expiry': '2028-02-29'});
      expect(parse('(17)270200'), {'expiry': '2027-02-28'});
      expect(parse('(17)271200'), {'expiry': '2027-12-31'});
      expect(parse('(17)270400'), {'expiry': '2027-04-30'});
      expect(parse('(17)280229'), {'expiry': '2028-02-29'});
      expect(parse('(17)000200'), {'expiry': '2000-02-29'});
      expect(parse('(17)000229'), {'expiry': '2000-02-29'});
    });

    test('refuses impossible dates', () {
      for (final value in ['270229', '270431', '271301', '270001', '270132']) {
        expect(failure('(17)$value'), fail('gs1Date', '17'));
      }
      expect(failure('(11)271301'), fail('gs1Date', '11'));
    });

    test('chooses the century with the window of 49 back and 50 forward', () {
      expect(parse('(17)760101'), {'expiry': '2076-01-01'});
      expect(parse('(17)770101'), {'expiry': '1977-01-01'});
      expect(parse('(17)260101'), {'expiry': '2026-01-01'});
      expect(parse('(17)990101'), {'expiry': '1999-01-01'});
      expect(parse('(17)000101'), {'expiry': '2000-01-01'});
      final later = DateTime.utc(2050, 6);
      expect(parse('(17)990101', later), {'expiry': '2099-01-01'});
      expect(parse('(17)010101', later), {'expiry': '2001-01-01'});
      expect(parse('(17)000101', later), {'expiry': '2100-01-01'});
      expect(parse('(17)010101', DateTime.utc(2098)), {'expiry': '2101-01-01'});
    });
  });

  group('gs1: models', () {
    test('Gs1Data reads a scan object and tolerates the wrong types', () {
      final data = Gs1Data.fromJson({
        'gtin': gtin,
        'sscc': sscc,
        'lot': 'L',
        'expiry': '2027-01-01',
        'bestBefore': '2027-02-01',
        'productionDate': '2026-01-01',
        'packagingDate': '2026-01-02',
        'serial': 'S',
        'count': 3,
      });
      expect(data.toMap().keys, hasLength(9));
      expect(data.toString(), contains('gtin'));
      final odd = Gs1Data.fromJson({'gtin': 1, 'count': 'x'});
      expect(odd.toMap(), isEmpty);
    });

    test('Gs1Failure prints its code and AI', () {
      expect(
        const Gs1Failure(Gs1ErrorCode.gs1Date, '17').toString(),
        'Gs1Failure(gs1Date, 17)',
      );
      expect(
        const Gs1Failure(Gs1ErrorCode.gs1Malformed).toString(),
        'Gs1Failure(gs1Malformed)',
      );
    });
  });
}
