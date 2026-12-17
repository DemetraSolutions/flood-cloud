part of 'client.dart';

/// The payments of the tables (`doc/Store-API.md` §4.20), reached as
/// `client.tablePayments`.
///
/// An integrator holds and collects; the cloud records it; **the till applies
/// it** to the bill and reports the outcome. The contract rules are in the
/// README; the essential ones: declare the capability only if you can apply
/// payments; apply with `cloudPaymentId` = the payment id; never apply the same
/// payment twice; **rewrite the table state first, send `applied` after**;
/// never reject because "the table is busy".
///
/// No `X-Operator-Id`, no `Idempotency-Key`. Never retried by the library.
/// Writes (capability and outcome together) are limited to 120 a minute per
/// key (`429`: wait `retryAfter`, send the same call again).
final class StoreTablePayments {
  StoreTablePayments._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'table-payments'];
  static final _idFormat = RegExp(r'^[0-9a-f]{24}$');

  /// Most payments a page of [pending] gives (and the default).
  static const pageLimit = 100;

  /// Most pages [allPending] reads: a point of sale has a handful of pending
  /// payments; this only stops a cloud that never ends.
  static const maxPages = 50;

  static String _paymentId(String id) {
    if (!_idFormat.hasMatch(id)) {
      throw ArgumentError.value('paymentId', 'paymentId', 'is not a valid id');
    }
    return id;
  }

  /// Whether this key declared the capability `tablePayments` (`GET`).
  Future<bool> capability() async =>
      _enabled(await _client._get([..._path, 'capability']));

  /// Declares ([enabled] `true`) or withdraws the capability (`PUT`,
  /// idempotent). Declare it **after every activation** (the cloud clears it at
  /// every activation) and only if the till can apply payments. Withdrawing it
  /// **releases the live holds** of the place at once (each gives a
  /// `tablePayment.released` event); confirmed payments stay and wait for their
  /// outcome. After a `503` the capability is withdrawn anyway: repeat the call.
  /// Returns the state the cloud recorded.
  Future<bool> setCapability(bool enabled) async => _enabled(
    await _client._send(
      'PUT',
      _client._url([..._path, 'capability']),
      body: {'enabled': enabled},
    ),
  );

  bool _enabled(StoreResponse response) => _client._data(response, (data) {
    final value = data['enabled'];
    if (value is! bool) {
      throw const FormatException('"enabled" is not a boolean');
    }
    return value;
  });

  /// Reads one payment by [paymentId] (`GET`). A hold whose time is up reads
  /// `expired`. The **first** read of a confirmed payment is its delivery to the
  /// integrator. `404` (also for a payment of another store) is
  /// [StoreNotFoundException].
  Future<StoreTablePayment> get(String paymentId) async => _client._data(
    await _client._get([..._path, _paymentId(paymentId)]),
    StoreTablePayment.fromJson,
  );

  /// One page of the **pending** payments (`GET ?pending=true`): live holds and
  /// confirmed payments without an outcome, in `id` order. [limit] is 1 to
  /// [pageLimit]; [cursor] is the `next` of the previous page. Read it at every
  /// start, **after** the events, to resume after a restart or a loss of events.
  Future<StorePage<StoreTablePayment>> pending({
    int limit = pageLimit,
    String? cursor,
  }) async {
    if (limit < 1 || limit > pageLimit) {
      throw ArgumentError.value(
        limit,
        'limit',
        'must be between 1 and $pageLimit',
      );
    }
    return _client._page(
      await _client._get(
        _path,
        query: {
          'pending': 'true',
          'limit': limit.toString(),
          'cursor': ?cursor,
        },
      ),
      StoreTablePayment.fromJson,
    );
  }

  /// **Every** pending payment, page after page until `next` is `null`. It
  /// returns only if every page was read (a failure is thrown, nothing is
  /// returned). At most [maxPages] pages; a repeated cursor or more pages are a
  /// [StoreUnexpectedResponseException].
  Future<List<StoreTablePayment>> allPending() async {
    final payments = <StoreTablePayment>[];
    String? cursor;
    for (var pages = 1; ; pages++) {
      final page = await pending(cursor: cursor);
      payments.addAll(page.items);
      final next = page.next;
      if (next == null) return List.unmodifiable(payments);
      if (next == cursor || pages >= maxPages) {
        throw StoreUnexpectedResponseException(
          message: next == cursor
              ? 'The cloud answered with the cursor it was given'
              : 'The pending payments have more than $maxPages pages',
          statusCode: 200,
        );
      }
      cursor = next;
    }
  }

  /// Tells the cloud the payment was **applied** to the bill (`PUT outcome`):
  /// send it only **after** the table state with the payment (`cloudPaymentId`)
  /// was rewritten. Repeating it is safe (`200`, no effect). Throws
  /// [StoreConflictException]: `isNotConfirmed` (it was never collected) or
  /// `isOutcomeAlreadySet` (a different outcome was given: it does not change,
  /// read the payment and align the till).
  Future<StoreTablePayment> reportApplied(String paymentId) =>
      _outcome(paymentId, {'status': 'applied'});

  /// Tells the cloud the payment **cannot** be applied (`PUT outcome`, with
  /// [reason]): the integrator will refund the customer, so use it only when
  /// applying is impossible, **never** because the table is busy or the amount
  /// exceeds what is left (apply it and warn the operator). Same errors as
  /// [reportApplied].
  Future<StoreTablePayment> reportRejected(
    String paymentId,
    StoreTablePaymentRejection reason,
  ) => _outcome(paymentId, {'status': 'rejected', 'reason': reason.name});

  Future<StoreTablePayment> _outcome(String paymentId, Json body) async =>
      _client._data(
        await _client._send(
          'PUT',
          _client._url([..._path, _paymentId(paymentId), 'outcome']),
          body: body,
        ),
        StoreTablePayment.fromJson,
      );
}
