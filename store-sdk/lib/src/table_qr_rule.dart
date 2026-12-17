/// The rule of the QR codes of the tables, byte for byte
/// (`doc/Store-API.md` §4.19, `doc/Tasks.md` §9-quattuorvicies.3-quinquies).
///
/// Internal: the public face is `StoreTableQrKey`.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'sha256.dart';

/// First byte of the payload of a code.
const tableQrVersionByte = 0x01;

/// Bytes of the public key identifier.
const tableQrKidBytes = 8;

/// Bytes of the secret `K` of the place and of the dynamic key `K_dyn`.
const tableQrKeyBytes = 32;

/// Bytes of a tag (the HMAC cut at 128 bits).
const tableQrTagBytes = 16;

/// Characters of a code.
const tableQrCodeLength = 34;

/// Most bytes of a field: its length is a 16-bit number.
const tableQrMaxFieldBytes = 0xffff;

const _domain = 'flood-table-qr';
const _ruleVersion = '1';

/// Thrown when a field is longer than [tableQrMaxFieldBytes] bytes of UTF-8.
final class TableQrFieldTooLong implements Exception {
  /// Creates the exception.
  const TableQrFieldTooLong();

  @override
  String toString() => 'TableQrFieldTooLong';
}

/// `enc(f1..fn)`: for each field `u16be(length of its UTF-8) || UTF-8`.
Uint8List tableQrEnc(List<String> fields) {
  final out = BytesBuilder(copy: false);
  for (final field in fields) {
    final bytes = utf8.encode(field);
    if (bytes.length > tableQrMaxFieldBytes) throw const TableQrFieldTooLong();
    out
      ..addByte(bytes.length >> 8)
      ..addByte(bytes.length & 0xff)
      ..add(bytes);
  }
  return out.takeBytes();
}

/// `base64url` of [bytes] without padding.
String base64UrlNoPad(List<int> bytes) =>
    base64Url.encode(bytes).replaceAll('=', '');

/// The key of the **variable** codes, `K_dyn = HMAC-SHA256(K, enc("flood-table-qr-dynamic-key", "1"))`
/// (32 bytes). The server of the point of sale never gets `K`, only this key:
/// it is derived by the cloud, so the till never calls this function. It is
/// here so that the shared rule is checked against the vectors.
Uint8List tableQrDynamicKey(List<int> secret) =>
    hmacSha256(secret, tableQrEnc(['flood-table-qr-dynamic-key', '1']));

/// The code of [mode] (`secret` is `K` for `static`, `K_dyn` for `dynamic`) (`dynamic` or `static`): `tableId` and [last] (the bill
/// id, or the generation as text) are the last two fields of the message.
String tableQrCode({
  required List<int> secret,
  required List<int> kid,
  required String mode,
  required String tableId,
  required String last,
}) {
  final message = tableQrEnc([
    _domain,
    _ruleVersion,
    mode,
    base64UrlNoPad(kid),
    tableId,
    last,
  ]);
  final tag = hmacSha256(secret, message).sublist(0, tableQrTagBytes);
  return base64UrlNoPad([tableQrVersionByte, ...kid, ...tag]);
}
