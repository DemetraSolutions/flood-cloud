part of 'client.dart';

/// The QR codes of the tables (`doc/Store-API.md` §4.19), reached as
/// `client.tableQr`.
///
/// In `dynamic` mode the till computes the code of each open bill offline with
/// [StoreTableQrKey.dynamicCode]; this client only gets the key. Answers carry
/// the **secret**: the library never logs it or keeps it beyond the returned
/// object. Neither call is retried; neither has `X-Operator-Id` or
/// `Idempotency-Key`.
final class StoreTableQr {
  StoreTableQr._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'table-qr'];

  /// Reads the state of the QR codes (`GET`). Call it at **every start** and at
  /// every `tableQrKey.rotated` event (the old `K` stops working and the codes
  /// of the open bills must be computed again with the new one).
  ///
  /// Returns [StoreTableQrOff], [StoreTableQrDynamic] (with the key),
  /// [StoreTableQrKeyMissing] or [StoreTableQrStatic] (one page; [roomId],
  /// [limit] 1 to 200 and [cursor] only matter for `static`).
  Future<StoreTableQrState> read({
    String? roomId,
    int? limit,
    String? cursor,
  }) async {
    if (limit != null && (limit < 1 || limit > 200)) {
      throw ArgumentError.value(limit, 'limit', 'must be between 1 and 200');
    }
    final response = await _client._get(
      _path,
      query: {
        'roomId': ?roomId,
        'limit': ?limit?.toString(),
        'cursor': ?cursor,
      },
    );
    return _client._parse(
      response,
      (envelope) => StoreTableQrState.fromJson(
        asJson(envelope['data'], 'data'),
        page: optJson(envelope, 'page'),
      ),
    );
  }

  /// Makes the key of the place if it has none (`POST`, idempotent) and returns
  /// it. Only for a place in `dynamic` mode with Flood Pay and the payment by QR
  /// code on: otherwise [StoreConflictException] (`mode` / `incorrect`). Keep
  /// the result as the class [StoreTableQrKey] says. The key is never replaced
  /// from here.
  Future<StoreTableQrKeyResult> createKey() async {
    final response = await _client._send(
      'POST',
      _client._url([..._path, 'key']),
    );
    final key = _client._data(response, (data) {
      final state = StoreTableQrState.fromJson(data);
      if (state is! StoreTableQrDynamic) {
        throw const FormatException('the answer holds no key');
      }
      return state.key;
    });
    return StoreTableQrKeyResult(
      key: key,
      created: response.statusCode == HttpStatus.created,
    );
  }
}
