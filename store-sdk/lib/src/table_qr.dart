/// Models and rule of the QR codes of the tables (`doc/Store-API.md` §4.19).
library;

import 'dart:convert';
import 'dart:typed_data';

import 'json.dart';
import 'models.dart';
import 'sha256.dart';
import 'table_qr_rule.dart';

/// `^[A-Za-z0-9_-]{1,64}$`: what a table id or a bill id must be to have a QR.
final RegExp _qrId = RegExp(r'^[A-Za-z0-9_-]{1,64}$');

/// A table id that ends like the id of a sub-table (`<tableId>-<n>`).
final RegExp _subTable = RegExp(r'-[0-9]{1,3}$');

final RegExp _base64Url = RegExp(r'^[A-Za-z0-9_-]+$');

/// Decodes canonical base64url without padding, or a [FormatException] that
/// never quotes [text] (it may be a secret).
Uint8List _decode(String text, int length, String what) {
  if (!_base64Url.hasMatch(text)) {
    throw FormatException('"$what" is not base64url');
  }
  final Uint8List bytes;
  try {
    bytes = base64Url.decode(base64Url.normalize(text));
  } on FormatException {
    throw FormatException('"$what" is not base64url');
  }
  if (bytes.length != length || base64UrlNoPad(bytes) != text) {
    throw FormatException('"$what" is not $length bytes of base64url');
  }
  return bytes;
}

/// What is wrong with the ids given to compute a code.
enum StoreTableQrProblem {
  /// The table id is not `^[A-Za-z0-9_-]{1,64}$`: the cloud does not make
  /// codes for it, so the table has no QR.
  tableIdInvalid,

  /// The table id is the one of a sub-table (`<tableId>-<n>`, a dash and 1 to 3
  /// digits at the end): a QR belongs to the table, never to a part of it.
  subTable,

  /// The bill id is not the canonical `^[A-Za-z0-9_-]{1,64}$`: **a bill
  /// without a canonical id has no QR**, show none.
  billIdInvalid,
}

/// The ids given to compute a code cannot have one. Show **no** code. It never
/// quotes the ids.
final class StoreTableQrInputException implements Exception {
  /// Creates the exception.
  const StoreTableQrInputException(this.problem);

  /// What is wrong.
  final StoreTableQrProblem problem;

  @override
  String toString() => 'StoreTableQrInputException(${problem.name})';
}

/// The key of the QR codes of the point of sale: the material to compute the
/// codes of the **variable** mode (`dynamic`) offline.
///
/// The key holds the **dynamic key** `K_dyn` the cloud gives the till (the
/// `secret` of `GET /store-context/table-qr`), never the key `K` of the place:
/// with it the till can make the variable codes and nothing else (no fixed
/// codes, no bill references). It is used directly, with no derivation.
///
/// **The secret is a credential.** It lives only in memory, in this object: the
/// library does not save it, log it or put it in any `toString` or error. The
/// application keeps it in the secure storage of the operating system (never in
/// a file, a database or a backup, never in logs or crash reports) and deletes
/// it when the store key is revoked (`401`) or the place leaves the `dynamic`
/// mode. Call [wipe] when the key is dropped.
final class StoreTableQrKey {
  StoreTableQrKey._(this.kid, this._kidBytes, this._secret, this.baseUrl);

  /// Builds the key from the texts of the cloud (`kid`: 8 bytes, `secret`: 32
  /// bytes, both canonical base64url) or from what the application saved.
  /// [baseUrl] is the `https` URL the codes lead to (no query, fragment or user
  /// info); trailing slashes are
  /// dropped. A [FormatException] (never quoting a value) when something is
  /// malformed.
  factory StoreTableQrKey.fromEncoded({
    required String kid,
    required String secret,
    required String baseUrl,
  }) {
    final kidBytes = _decode(kid, tableQrKidBytes, 'kid');
    final secretBytes = _decode(secret, tableQrKeyBytes, 'secret');
    final uri = Uri.tryParse(baseUrl);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.hasQuery ||
        uri.hasFragment ||
        uri.userInfo.isNotEmpty) {
      throw const FormatException(
        '"baseUrl" is not an https URL without query, fragment or user info',
      );
    }
    return StoreTableQrKey._(
      kid,
      kidBytes,
      secretBytes,
      baseUrl.replaceFirst(RegExp(r'/+$'), ''),
    );
  }

  /// Public identifier of the key (base64url, 8 bytes).
  final String kid;

  /// The URL the codes lead to, without a trailing slash.
  final String baseUrl;

  final Uint8List _kidBytes;
  final Uint8List _secret;
  bool _wiped = false;

  /// Whether [wipe] was called: the key can no longer compute codes.
  bool get isWiped => _wiped;

  /// The dynamic key as base64url (43 characters), **only to save it in the
  /// secure storage** of the operating system. Never log it. Every call makes
  /// a new string that [wipe] cannot erase: call it once.
  String exportSecret() {
    _ensureUsable();
    return base64UrlNoPad(_secret);
  }

  /// Erases the library's copy of the dynamic key. The key is unusable afterwards
  /// (a [StateError]).
  ///
  /// **It clears only that copy**, not the strings that already exist: the
  /// response body, the decoded JSON, the input of [StoreTableQrKey.fromEncoded]
  /// and every result of [exportSecret]. So call [exportSecret] **once** and
  /// hand the text straight to the secure storage.
  void wipe() {
    _secret.fillRange(0, _secret.length, 0);
    _wiped = true;
  }

  void _ensureUsable() {
    if (_wiped) throw StateError('The table QR key was wiped');
  }

  String _code(String tableId, String billId) {
    _ensureUsable();
    if (!_qrId.hasMatch(tableId)) {
      throw const StoreTableQrInputException(
        StoreTableQrProblem.tableIdInvalid,
      );
    }
    if (_subTable.hasMatch(tableId)) {
      throw const StoreTableQrInputException(StoreTableQrProblem.subTable);
    }
    if (!_qrId.hasMatch(billId)) {
      throw const StoreTableQrInputException(StoreTableQrProblem.billIdInvalid);
    }
    return tableQrCode(
      secret: _secret,
      kid: _kidBytes,
      mode: 'dynamic',
      tableId: tableId,
      last: billId,
    );
  }

  /// The code of the open bill [billId] of the table [tableId]: 34 characters,
  /// `base64url(0x01 || kid || tag)`. Pure and offline.
  ///
  /// [tableId] is the id of the table in the room configuration
  /// (`table.originalTable.id` of the bill) and [billId] its `timestampId`, as
  /// `client.tableStates.save` writes it; both must be the canonical
  /// `^[A-Za-z0-9_-]{1,64}$`. A [StoreTableQrInputException] means **show no
  /// code**: a non canonical id, or a sub-table (`<tableId>-<n>`). The code is not a secret, but it
  /// is valid only while the same bill stays open, and only after the `PUT` of
  /// the bill was saved.
  String dynamicCode({required String tableId, required String billId}) =>
      _code(tableId, billId);

  /// The URL to put in the QR of the bill: `<baseUrl>/<code>`.
  String dynamicUrl({required String tableId, required String billId}) =>
      '$baseUrl/${_code(tableId, billId)}';

  /// Whether [code] is the code of this bill, compared in constant time.
  bool verifyDynamicCode({
    required String code,
    required String tableId,
    required String billId,
  }) => constantTimeEquals(
    utf8.encode(code),
    utf8.encode(_code(tableId, billId)),
  );

  /// Only the public identifier: the secret is never printed.
  @override
  String toString() => 'StoreTableQrKey(kid: $kid, secret: <hidden>)';
}

/// The answer of the cloud on the QR codes of the point of sale (`GET`).
sealed class StoreTableQrState {
  const StoreTableQrState();

  /// Reads `data` (and the `page` of the envelope, when there is one).
  factory StoreTableQrState.fromJson(Json data, {Json? page}) {
    final mode = reqString(data, 'mode');
    switch (mode) {
      case 'off':
        return const StoreTableQrOff();
      case 'dynamic':
        final baseUrl = reqString(data, 'baseUrl');
        if (data['keyMissing'] == true) {
          return StoreTableQrKeyMissing(baseUrl);
        }
        return StoreTableQrDynamic(
          StoreTableQrKey.fromEncoded(
            kid: reqString(data, 'kid'),
            secret: reqString(data, 'secret'),
            baseUrl: baseUrl,
          ),
        );
      case 'static':
        return StoreTableQrStatic(
          keyMissing: optBool(data, 'keyMissing'),
          baseUrl: reqString(data, 'baseUrl'),
          tables: [
            for (final item in jsonList(data, 'tables'))
              StoreTableQrTable.fromJson(item),
          ],
          page: StorePageInfo.fromJson(asJson(page, 'page')),
        );
      default:
        throw const FormatException('"mode" is not off, dynamic or static');
    }
  }
}

/// Flood Pay or the payment by QR code is off for the place: no code is made
/// or shown.
final class StoreTableQrOff extends StoreTableQrState {
  /// Creates the state.
  const StoreTableQrOff();

  @override
  String toString() => 'StoreTableQrOff()';
}

/// `dynamic` mode with a key: the till computes the codes with [key].
final class StoreTableQrDynamic extends StoreTableQrState {
  /// Creates the state.
  const StoreTableQrDynamic(this.key);

  /// The key (holds the secret: keep it as the class says).
  final StoreTableQrKey key;

  @override
  String toString() => 'StoreTableQrDynamic($key)';
}

/// `dynamic` mode, no key yet: a read never makes one. Call
/// `client.tableQr.createKey()` once (idempotent) and keep the result.
final class StoreTableQrKeyMissing extends StoreTableQrState {
  /// Creates the state.
  const StoreTableQrKeyMissing(this.baseUrl);

  /// The URL the codes will lead to.
  final String baseUrl;

  @override
  String toString() => 'StoreTableQrKeyMissing()';
}

/// A table of the `static` mode with the URL of its fixed QR, computed by the
/// cloud (the till does not compute these, and never gets the secret).
final class StoreTableQrTable {
  /// Creates a table.
  const StoreTableQrTable({
    required this.roomId,
    required this.roomName,
    required this.tableId,
    required this.tableName,
    this.url,
  });

  /// Reads one element of `tables`.
  factory StoreTableQrTable.fromJson(Json json) => StoreTableQrTable(
    roomId: reqString(json, 'roomId'),
    roomName: reqString(json, 'roomName'),
    tableId: reqString(json, 'tableId'),
    tableName: reqString(json, 'tableName'),
    url: optString(json, 'url'),
  );

  /// The room.
  final String roomId;

  /// Name of the room.
  final String roomName;

  /// The table.
  final String tableId;

  /// Name of the table.
  final String tableName;

  /// The URL for the QR; `null` while the place has no key.
  final String? url;
}

/// `static` mode: one page of the URLs of the fixed QR codes.
final class StoreTableQrStatic extends StoreTableQrState {
  /// Creates the state.
  StoreTableQrStatic({
    required this.keyMissing,
    required this.baseUrl,
    required Iterable<StoreTableQrTable> tables,
    required this.page,
  }) : tables = List.unmodifiable(tables);

  /// The place has no key yet (it is made from the backoffice in this mode):
  /// the `url` of the tables is `null`.
  final bool keyMissing;

  /// The URL the codes lead to.
  final String baseUrl;

  /// The tables of the page.
  final List<StoreTableQrTable> tables;

  /// The paging data; `page.next` is the `cursor` of the next page.
  final StorePageInfo page;

  @override
  String toString() => 'StoreTableQrStatic(tables: ${tables.length})';
}

/// The answer of `POST /store-context/table-qr/key`.
final class StoreTableQrKeyResult {
  /// Creates the result.
  const StoreTableQrKeyResult({required this.key, required this.created});

  /// The key of the place (the same on every call).
  final StoreTableQrKey key;

  /// `true` when this call made the key (`201`), `false` when it was there.
  final bool created;

  @override
  String toString() => 'StoreTableQrKeyResult(created: $created, $key)';
}
