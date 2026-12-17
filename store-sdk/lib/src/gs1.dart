/// Reader of GS1 element strings (GS1-128, GS1 DataBar, GS1 DataMatrix, GS1 QR)
/// for the scan of a product, a lot or a serial number (step LT6, D-42).
///
/// It is a port of the reader of the cloud (`backend/src/shared/gs1/gs1.ts`):
/// same application identifiers, same forms, same error codes and the same
/// vectors in the tests, so that the till can read a code offline and agree with
/// the cloud. It is pure: no I/O, and the clock is a parameter.
///
/// Supported application identifiers (AI): `00` SSCC, `01`/`02` GTIN, `10` lot,
/// `11` production date, `13` packaging date, `15`/`16` best before, `17`
/// expiry, `21` serial number, `30`/`37` count.
library;

import 'dart:math' as math;

/// The group separator (ASCII GS, what a scanner transmits for FNC1 after an
/// element of variable length).
const String gs1GroupSeparator = '\x1d';

/// Longest scanned string the reader accepts; a longer one is not read as GS1.
const int maxGs1Input = 256;

/// The codes of a malformed GS1 string (the `issue` of a `422` on `code`).
enum Gs1ErrorCode {
  /// The string looks like GS1 but is not made of elements.
  gs1Malformed,

  /// An application identifier that is not supported.
  gs1Unsupported,

  /// An application identifier (or one that gives the same field) twice.
  gs1Duplicate,

  /// A value of the wrong length.
  gs1Length,

  /// A character outside the GS1 character set (or a non digit in a number).
  gs1Charset,

  /// A GTIN or SSCC with a wrong check digit.
  gs1CheckDigit,

  /// A date that does not exist.
  gs1Date,
}

/// What [parseGs1] gives for a string that looks like GS1: the data
/// ([Gs1Data]) or a failure ([Gs1Failure]).
sealed class Gs1Result {
  const Gs1Result();
}

/// The data of a GS1 element string. Dates are ISO dates (`YYYY-MM-DD`).
final class Gs1Data extends Gs1Result {
  /// Creates the data.
  const Gs1Data({
    this.gtin,
    this.sscc,
    this.lot,
    this.expiry,
    this.bestBefore,
    this.productionDate,
    this.packagingDate,
    this.serial,
    this.count,
  });

  /// Reads the `gs1` object of a scan response; a missing field stays `null`
  /// and a field of the wrong type is ignored.
  factory Gs1Data.fromJson(Map<String, Object?> json) {
    String? text(String key) {
      final value = json[key];
      return value is String ? value : null;
    }

    final count = json['count'];
    return Gs1Data(
      gtin: text('gtin'),
      sscc: text('sscc'),
      lot: text('lot'),
      expiry: text('expiry'),
      bestBefore: text('bestBefore'),
      productionDate: text('productionDate'),
      packagingDate: text('packagingDate'),
      serial: text('serial'),
      count: count is int ? count : null,
    );
  }

  /// AI `01` or `02`: the GTIN-14.
  final String? gtin;

  /// AI `00`: the SSCC (18 digits).
  final String? sscc;

  /// AI `10`: the lot or batch code.
  final String? lot;

  /// AI `17`: the expiry date.
  final String? expiry;

  /// AI `15` (best before) or `16` (sell by).
  final String? bestBefore;

  /// AI `11`: the production date.
  final String? productionDate;

  /// AI `13`: the packaging date.
  final String? packagingDate;

  /// AI `21`: the serial number.
  final String? serial;

  /// AI `30` or `37`: the count of items.
  final int? count;

  /// The fields that are present, with the names of the cloud (`gtin`, `lot`,
  /// `expiry`...), as in the `gs1` object of a scan response.
  Map<String, Object> toMap() => {
    'gtin': ?gtin,
    'sscc': ?sscc,
    'lot': ?lot,
    'expiry': ?expiry,
    'bestBefore': ?bestBefore,
    'productionDate': ?productionDate,
    'packagingDate': ?packagingDate,
    'serial': ?serial,
    'count': ?count,
  };

  @override
  String toString() => 'Gs1Data(${toMap().keys.join(', ')})';
}

/// A string that looks like GS1 but cannot be read: the code and, when known,
/// the AI it is about.
final class Gs1Failure extends Gs1Result {
  /// Creates a failure.
  const Gs1Failure(this.code, [this.ai]);

  /// What is wrong.
  final Gs1ErrorCode code;

  /// The application identifier, for `gs1Unsupported` and the element checks.
  final String? ai;

  @override
  String toString() => 'Gs1Failure(${code.name}${ai == null ? '' : ', $ai'})';
}

/// The 82 characters of the GS1 character set (no space, no `#`, `$`, `@`).
final RegExp _cset82 = RegExp('^[!"%&\'()*+,\\-./0-9:;<=>?A-Z_a-z]+\$');
final RegExp _digits = RegExp(r'^[0-9]+$');
final RegExp _twoDigits = RegExp(r'^[0-9]{2}$');
final RegExp _prefix = RegExp(r'^\](C1|e0|d2|Q3)');
final RegExp _mark = RegExp(r'\((\d{1,4})\)');

enum _Kind { text, check, date, count }

final class _Spec {
  const _Spec(this.length, this.fixed, this.numeric, this.field, this.kind);

  /// The length of a fixed element; the maximum length of a variable one.
  final int length;
  final bool fixed;
  final bool numeric;
  final String field;
  final _Kind kind;
}

const Map<String, _Spec> _ais = {
  '00': _Spec(18, true, true, 'sscc', _Kind.check),
  '01': _Spec(14, true, true, 'gtin', _Kind.check),
  '02': _Spec(14, true, true, 'gtin', _Kind.check),
  '10': _Spec(20, false, false, 'lot', _Kind.text),
  '11': _Spec(6, true, true, 'productionDate', _Kind.date),
  '13': _Spec(6, true, true, 'packagingDate', _Kind.date),
  '15': _Spec(6, true, true, 'bestBefore', _Kind.date),
  '16': _Spec(6, true, true, 'bestBefore', _Kind.date),
  '17': _Spec(6, true, true, 'expiry', _Kind.date),
  '21': _Spec(20, false, false, 'serial', _Kind.text),
  '30': _Spec(8, false, true, 'count', _Kind.count),
  '37': _Spec(8, false, true, 'count', _Kind.count),
};

/// The GS1 check digit of a number without it (GTIN-8/12/13/14, SSCC): weights
/// 3 and 1 from the rightmost digit of [body].
int gs1CheckDigit(String body) {
  var sum = 0;
  for (var index = 0; index < body.length; index += 1) {
    final digit = body.codeUnitAt(body.length - 1 - index) - 48;
    sum += index.isEven ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/// Whether [code], a string of digits, ends with the right GS1 check digit.
bool hasValidCheckDigit(String code) =>
    _digits.hasMatch(code) &&
    code.length >= 2 &&
    gs1CheckDigit(code.substring(0, code.length - 1)) ==
        code.codeUnitAt(code.length - 1) - 48;

/// The forms of a GTIN-14 to match against the barcodes of a product: the
/// GTIN-14 itself and, when it starts with zeros, the GTIN-13 (EAN-13),
/// GTIN-12 (UPC-A) and GTIN-8 (EAN-8) got by dropping them. Longest first;
/// only the lengths 14, 13, 12 and 8.
///
/// ```dart
/// gtinCandidates('00012345678905');
/// // ['00012345678905', '0012345678905', '012345678905']
/// ```
List<String> gtinCandidates(String gtin14) {
  final zeros = gtin14.length - gtin14.replaceFirst(RegExp('^0+'), '').length;
  return [
    gtin14,
    for (final length in const [13, 12, 8])
      if (zeros >= gtin14.length - length)
        gtin14.substring(gtin14.length - length),
  ];
}

/// The year of a two digit year by the GS1 rule: the year in the window from 49
/// years before to 50 years after the current one.
int _fullYear(int yy, int currentYear) {
  final candidate = currentYear ~/ 100 * 100 + yy;
  if (candidate - currentYear > 50) return candidate - 100;
  return candidate - currentYear < -49 ? candidate + 100 : candidate;
}

String _pad(int value, int width) => value.toString().padLeft(width, '0');

/// The ISO date of a `YYMMDD`, `null` when it does not exist; `DD=00` is the
/// last day of the month.
String? _isoDateOf(String value, DateTime now) {
  final year = _fullYear(int.parse(value.substring(0, 2)), now.toUtc().year);
  final month = int.parse(value.substring(2, 4));
  final day = int.parse(value.substring(4, 6));
  if (month < 1 || month > 12) return null;
  final last = DateTime.utc(year, month + 1, 0).day;
  if (day > last) return null;
  return '${_pad(year, 4)}-${_pad(month, 2)}-${_pad(day == 0 ? last : day, 2)}';
}

/// Accumulates the elements of one string, checking each.
final class _Collector {
  _Collector(this._now);

  final DateTime _now;
  final Map<String, Object> _found = {};

  Gs1Failure? add(String ai, String value) {
    final entry = _ais[ai];
    if (entry == null) return Gs1Failure(Gs1ErrorCode.gs1Unsupported, ai);
    if (_found.containsKey(entry.field)) {
      return Gs1Failure(Gs1ErrorCode.gs1Duplicate, ai);
    }
    if (value.isEmpty ||
        value.length > entry.length ||
        (entry.fixed && value.length != entry.length)) {
      return Gs1Failure(Gs1ErrorCode.gs1Length, ai);
    }
    if (!(entry.numeric ? _digits : _cset82).hasMatch(value)) {
      return Gs1Failure(Gs1ErrorCode.gs1Charset, ai);
    }
    switch (entry.kind) {
      case _Kind.check:
        if (!hasValidCheckDigit(value)) {
          return Gs1Failure(Gs1ErrorCode.gs1CheckDigit, ai);
        }
        _found[entry.field] = value;
      case _Kind.date:
        final date = _isoDateOf(value, _now);
        if (date == null) return Gs1Failure(Gs1ErrorCode.gs1Date, ai);
        _found[entry.field] = date;
      case _Kind.count:
        _found[entry.field] = int.parse(value);
      case _Kind.text:
        _found[entry.field] = value;
    }
    return null;
  }

  Gs1Data data() => Gs1Data(
    gtin: _found['gtin'] as String?,
    sscc: _found['sscc'] as String?,
    lot: _found['lot'] as String?,
    expiry: _found['expiry'] as String?,
    bestBefore: _found['bestBefore'] as String?,
    productionDate: _found['productionDate'] as String?,
    packagingDate: _found['packagingDate'] as String?,
    serial: _found['serial'] as String?,
    count: _found['count'] as int?,
  );
}

/// Reads the raw element string: fixed length elements by their length,
/// variable ones up to the next GS or the end; a GS where an AI is expected is
/// skipped.
Gs1Result _readRaw(String text, DateTime now) {
  final items = _Collector(now);
  var position = 0;
  while (position < text.length) {
    if (text[position] == gs1GroupSeparator) {
      position += 1;
      continue;
    }
    final ai = text.substring(position, math.min(position + 2, text.length));
    if (!_twoDigits.hasMatch(ai)) {
      return const Gs1Failure(Gs1ErrorCode.gs1Malformed);
    }
    final entry = _ais[ai];
    if (entry == null) return Gs1Failure(Gs1ErrorCode.gs1Unsupported, ai);
    position += 2;
    final int end;
    if (entry.fixed) {
      end = math.min(position + entry.length, text.length);
    } else {
      final separator = text.indexOf(gs1GroupSeparator, position);
      end = separator == -1 ? text.length : separator;
    }
    final failure = items.add(ai, text.substring(position, end));
    if (failure != null) return failure;
    position = end;
  }
  return items.data();
}

/// Reads the human readable form `(01)05012345678900(17)271231(10)ABC`.
Gs1Result _readParentheses(String text, DateTime now) {
  final items = _Collector(now);
  final marks = _mark.allMatches(text).toList();
  if (marks.isEmpty || marks.first.start != 0) {
    return const Gs1Failure(Gs1ErrorCode.gs1Malformed);
  }
  for (var index = 0; index < marks.length; index += 1) {
    final mark = marks[index];
    final end = index + 1 < marks.length ? marks[index + 1].start : text.length;
    final failure = items.add(mark.group(1)!, text.substring(mark.end, end));
    if (failure != null) return failure;
  }
  return items.data();
}

/// Reads a scanned string as GS1. Three forms are read: the element string with
/// an AIM symbology identifier (`]C1` GS1-128, `]e0` GS1 DataBar, `]d2` GS1
/// DataMatrix, `]Q3` GS1 QR), the raw element string (FNC1 as GS after the
/// variable length elements) and the human readable form with the AIs in
/// parentheses.
///
/// A string with an identifier, a GS or parentheses that cannot be read is a
/// [Gs1Failure]; a raw string with none of them is read as GS1 only when it is
/// a valid element string that carries a GTIN or an SSCC (so an EAN-13 that
/// happens to start with an AI is a plain barcode), else the answer is `null`
/// and the caller treats the text as a plain barcode.
///
/// [now] is the clock, for the year of the two digit dates (sliding window of
/// 49 years back and 50 forward).
///
/// ```dart
/// parseGs1('(01)05012345678900(17)271231(10)ABC', DateTime.now());
/// // Gs1Data: gtin 05012345678900, expiry 2027-12-31, lot ABC
/// ```
Gs1Result? parseGs1(String input, DateTime now) {
  if (input.isEmpty || input.length > maxGs1Input) return null;
  var text = input;
  var marked = false;
  if (text.startsWith(']')) {
    if (!_prefix.hasMatch(text)) return null;
    text = text.substring(3);
    marked = true;
  }
  if (text.startsWith('(')) return _readParentheses(text, now);
  if (text.isEmpty) return const Gs1Failure(Gs1ErrorCode.gs1Malformed);
  marked = marked || text.contains(gs1GroupSeparator);
  final result = _readRaw(text, now);
  if (marked) return result;
  return result is Gs1Data && (result.gtin != null || result.sscc != null)
      ? result
      : null;
}
