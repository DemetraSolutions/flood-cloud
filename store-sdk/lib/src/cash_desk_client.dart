part of 'client.dart';

/// The closures, cash shifts and work shifts calls of the store
/// (`doc/Store-API.md` §4.14), reached as `client.cashDesk`.
///
/// The till writes the **fiscal closure of the day**, the **cash shifts** (the
/// float, the count by denomination, the movements) and the **work shifts** of
/// its point of sale, in the shape of the old system (the back office and the
/// statistics read them like that). Nothing is read back: the consultation
/// pages belong to the back office. One space holds the three calls because
/// they share the key rule, the limit and the way conflicts are read. The
/// point of sale is always the one of the key: `groupId`, `companyId`,
/// `placeId`, `companyData` and `placeData` in a body are silently dropped by
/// the cloud.
///
/// **Idempotency is the natural key**, no `Idempotency-Key` and no
/// `X-Operator-Id` (the operator is `userId` in the body, and is saved only if
/// the store reads that user; otherwise the entry has no operator and the write
/// goes on).
///
/// - A **closure** is written once and never changes. The same request again
///   (even days later) is `200` (`existed`); the same `timestampId` with a
///   **different** body is [StoreConflictException.isTimestampIdReused].
/// - A **shift** or **work shift** is sent **while it is open** (as many times
///   as needed: the `PUT` replaces it) and at the end. A cash shift is closed
///   when `closed` is true, or when `closed` is absent and there is an `end`
///   (`closed: false` with an `end` stays open); a work shift is open while
///   `end` is `null`. Once closed the same body is still `200`, a different
///   one is [StoreConflictException.isRecordImmutable]: the entry is closed,
///   send nothing more. The cloud does **not** refuse concurrent writes of an
///   open entry (the last to arrive wins): keep **one request in flight per
///   key**, and after an uncertain outcome resend the **latest** body of that
///   key before anything else of it. The closing body is never overwritten.
///
/// **Never retried** by the library. At most 600 writes a minute per key,
/// shared with the sales ([StoreRateLimitedException]: wait `retryAfter` and
/// send the same request again).
///
/// **Bodies are plain [Json]**. Only what is cheap and certain is checked
/// before the request (see each call): an invalid value throws [ArgumentError]
/// naming the parameter, never its value, and nothing is sent. The rest is
/// judged by the cloud ([StoreValidationException] with the paths of the
/// fields, for example `end` / `incorrect` or `date` / `maximum`). A
/// [DateTime] at any depth of the body is sent in UTC at the millisecond; the
/// cloud takes ISO dates in UTC (`...Z`) or without a time, not with an offset.
///
/// **Personal data.** The operator and the cash counts are not quoted by any
/// error message or `toString`; the message names the route as
/// `/store-context/shifts/{id}`.
final class StoreCashDesk {
  StoreCashDesk._(this._client);

  final StoreClient _client;

  /// Largest JSON body the cloud takes for these writes (256 KiB).
  static const _maxBodyBytes = 262144;

  /// Writes the fiscal closure of a day (§4.14).
  ///
  /// [closure] is the body of the old system. Checked here: `timestampId` (the
  /// key of the request: 1 to 64 characters of `A-Z a-z 0-9 . _ : -`, not only
  /// dots, **chosen once for each closure and kept with its body**), `date`
  /// (a [DateTime] or text), `userId` (24 hexadecimal characters) and `amount`
  /// (a finite number), plus the common checks (JSON values only, at most
  /// 262,144 bytes). The cloud judges the rest, a `date` more than 24 hours
  /// ahead included.
  ///
  /// Returns [StoreClosureResult]: `created` for `201`, `existed` for `200`.
  /// **Repeat it with the same body after any lost answer** (network error,
  /// timeout, `5xx`, `429`, a `201` with an unreadable body). The same
  /// `timestampId` with another body is [StoreConflictException]
  /// ([StoreConflictException.isTimestampIdReused]): park it and alert, never
  /// change the key.
  Future<StoreClosureResult> createClosure(Json closure) async {
    final body = _body(closure);
    _key(body['timestampId'], 'timestampId');
    _requireDate(body, 'date');
    _requireOperator(body);
    final amount = body['amount'];
    if (amount is! num) {
      throw ArgumentError.value('amount', 'body', 'must be a number');
    }
    final response = await _write(
      'POST',
      _client._url(['store-context', 'closures']),
      body,
    );
    return StoreClosureResult(
      created: response.statusCode == 201,
      closure: _client._data(response, StoreClosure.fromJson),
    );
  }

  /// Writes a cash shift (§4.14): created the first time, **replaced** while it
  /// is open, never changed once it is closed.
  ///
  /// [shiftId] is the key of the request (1 to 64 characters of
  /// `A-Z a-z 0-9 . _ : -`, not only dots): the same value for the whole life
  /// of the shift. [shift] is the body of the old system. Checked here: `start`
  /// (a [DateTime] or text), `userId` (24 hexadecimal characters), `id` (if
  /// present it is the [shiftId]) and the common checks. The cloud judges the
  /// rest: `end` before `start`, `closed: true` without `end`, dates more than
  /// 24 hours ahead, the denominations of `cashDetails` (only the fifteen of
  /// the euro are kept).
  ///
  /// `created` for `201`, `existed` for `200` (updated or identical). Send it
  /// again with the same body after any lost answer: it is safe at every step.
  /// A closed shift with another body is
  /// [StoreConflictException.isRecordImmutable]: park it and alert.
  Future<StoreShiftResult> saveShift(String shiftId, Json shift) async {
    final id = _key(shiftId, 'shiftId');
    final body = _body(shift);
    _requireDate(body, 'start');
    _requireOperator(body);
    _sameId(body, id);
    final response = await _write(
      'PUT',
      _client._url(['store-context', 'shifts', id]),
      body,
    );
    return StoreShiftResult(
      created: response.statusCode == 201,
      shift: _client._data(response, StoreShift.fromJson),
    );
  }

  /// Writes a work shift (§4.14): created the first time, **replaced** while it
  /// is open (`end` is `null`), never changed once it has an `end`.
  ///
  /// [workshiftId] is the key of the request (same format as the `shiftId` of
  /// [saveShift]). [workshift] is the body of the old system. Checked here:
  /// `start` (a [DateTime] or text), `id` (if present it is the
  /// [workshiftId]) and the common checks. The cloud judges the rest.
  ///
  /// `created` for `201`, `existed` for `200`. A work shift that has ended with
  /// another body is [StoreConflictException.isRecordImmutable].
  Future<StoreWorkshiftResult> saveWorkshift(
    String workshiftId,
    Json workshift,
  ) async {
    final id = _key(workshiftId, 'workshiftId');
    final body = _body(workshift);
    _requireDate(body, 'start');
    _sameId(body, id);
    final response = await _write(
      'PUT',
      _client._url(['store-context', 'workshifts', id]),
      body,
    );
    return StoreWorkshiftResult(
      created: response.statusCode == 201,
      workshift: _client._data(response, StoreWorkshift.fromJson),
    );
  }

  // --------------------------------------------------------------- internals

  Future<StoreResponse> _write(String method, Uri url, Json body) async {
    final response = await _client._send(method, url, body: body);
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw StoreUnexpectedResponseException(
        message: 'Unexpected status ${response.statusCode}',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    return response;
  }

  /// A deep copy of [source] made of JSON values only, with every [DateTime]
  /// at any depth written at the millisecond in UTC: what is validated is
  /// exactly what is sent, whatever the caller does to its own map meanwhile.
  static Json _body(Json source) {
    final String text;
    try {
      text = jsonEncode(
        source,
        toEncodable: (object) => object is DateTime
            ? isoMillis(object)
            : throw JsonUnsupportedObjectError(object),
      );
    } on JsonUnsupportedObjectError {
      throw ArgumentError.value(
        'body',
        'body',
        'must contain only JSON values (maps with text keys, lists, text, '
            'finite numbers, booleans, null, DateTime)',
      );
    }
    if (utf8.encode(text).length > _maxBodyBytes) {
      throw ArgumentError.value(
        'body',
        'body',
        'must not exceed $_maxBodyBytes bytes of JSON',
      );
    }
    return jsonDecode(text) as Json;
  }

  static String _key(Object? value, String name) {
    if (value is! String || !StoreSales._validKey(value)) {
      throw ArgumentError.value(
        name,
        name,
        'must have 1 to 64 characters of A-Z a-z 0-9 . _ : -, not only dots',
      );
    }
    return value;
  }

  static void _requireDate(Json body, String name) {
    final date = body[name];
    if (date is! String || date.isEmpty) {
      throw ArgumentError.value(
        name,
        'body',
        'must be a DateTime or an ISO 8601 text',
      );
    }
  }

  static void _requireOperator(Json body) {
    final user = body['userId'];
    if (user is! String || !StoreCatalog._objectId.hasMatch(user)) {
      throw ArgumentError.value(
        'userId',
        'body',
        'must be 24 hexadecimal characters',
      );
    }
  }

  /// A body `id`, when there is one, is the one of the path (the cloud says
  /// `422` otherwise).
  static void _sameId(Json body, String id) {
    final inBody = body['id'];
    if (inBody != null && inBody != id) {
      throw ArgumentError.value(
        'id',
        'body',
        'must be the same as the identifier of the path',
      );
    }
  }
}
