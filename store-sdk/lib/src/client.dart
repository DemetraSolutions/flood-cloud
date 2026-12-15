/// HTTP client of the store API (`doc/Store-API.md` §4).
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'errors.dart';
import 'events_stream.dart';
import 'json.dart';
import 'models.dart';
import 'orders.dart';
import 'reservations.dart';
import 'scheduler.dart';
import 'transport.dart';

/// Supplies the store key for each request.
///
/// The library never stores the key: keep it in the secure store of the
/// operating system and read it here.
typedef StoreKeyProvider = Future<String> Function();

/// Creates the `HttpClient` used for calls and streams (inject a fake in
/// tests, or configure certificates and proxies).
typedef HttpClientFactory = HttpClient Function();

/// Version of the library, sent in `User-Agent`.
const storeSdkVersion = '0.1.0';

/// Client of the `/v1` calls that the point-of-sale server makes with its
/// store key.
///
/// - Every call has a time limit ([timeout]); there are **no automatic
///   retries**: the caller (or `StoreEventConsumer`) decides.
/// - Errors are [StoreApiException]s; the key is never in their text.
/// - Call [close] when done.
final class StoreClient {
  /// Creates a client for the host at [baseUri] (for example
  /// `https://cloud.example.com`; the `/v1` prefix is added by the calls).
  ///
  /// Only HTTPS is accepted, except for loopback addresses (`localhost`,
  /// `127.0.0.1`, `::1`): the key must not travel in clear. A base with user
  /// information, query or fragment is refused.
  StoreClient({
    required Uri baseUri,
    required StoreKeyProvider keyProvider,
    HttpClientFactory? httpClientFactory,
    Duration timeout = const Duration(seconds: 30),
    Duration streamIdleTimeout = const Duration(seconds: 45),
    StoreScheduler scheduler = const SystemStoreScheduler(),
  }) : this._(
         baseUri: baseUri,
         keyProvider: keyProvider,
         httpClientFactory: httpClientFactory,
         timeout: timeout,
         streamIdleTimeout: streamIdleTimeout,
         scheduler: scheduler,
       );

  StoreClient._({
    required Uri baseUri,
    required this._keyProvider,
    required HttpClientFactory? httpClientFactory,
    required this._timeout,
    required Duration streamIdleTimeout,
    required this._scheduler,
  }) : _baseUri = _checkBase(baseUri),
       _factory = httpClientFactory ?? HttpClient.new,
       _idleTimeout = streamIdleTimeout;

  /// Exchanges the activation [code] typed by the installer for the store key
  /// (§4.1). It is the only call without credentials.
  ///
  /// **Never retry it automatically**: the code is consumed by the first
  /// successful exchange. If the response is lost ([StoreNetworkException] or
  /// a `5xx`) a new code is needed. Save `key` in the secure store before
  /// doing anything else.
  ///
  /// Throws [StoreUnauthenticatedException] (`401`) for a code that is wrong,
  /// expired or already used, [StoreValidationException] for a malformed body
  /// and [StoreRateLimitedException] over 10 requests a minute.
  static Future<StoreActivation> activate({
    required Uri baseUri,
    required String code,
    StoreInstallation? installation,
    HttpClientFactory? httpClientFactory,
    Duration timeout = const Duration(seconds: 30),
  }) async {
    final client = StoreClient._(
      baseUri: baseUri,
      keyProvider: null,
      httpClientFactory: httpClientFactory,
      timeout: timeout,
      streamIdleTimeout: const Duration(seconds: 45),
      scheduler: const SystemStoreScheduler(),
    );
    try {
      final response = await client._send(
        'POST',
        client._url(['store-activations']),
        body: {'activationCode': code, 'installation': ?installation?.toJson()},
        authenticated: false,
      );
      return client._data(response, StoreActivation.fromJson);
    } finally {
      client.close();
    }
  }

  final Uri _baseUri;
  final StoreKeyProvider? _keyProvider;
  final HttpClientFactory _factory;
  final Duration _timeout;
  final Duration _idleTimeout;
  final StoreScheduler _scheduler;
  HttpClient? _http;

  static Uri _checkBase(Uri base) {
    final loopback =
        base.host == 'localhost' ||
        base.host == '127.0.0.1' ||
        base.host == '::1' ||
        base.host == '[::1]';
    if (!base.hasAuthority || base.host.isEmpty) {
      throw ArgumentError.value(
        'baseUri',
        'baseUri',
        'must be an absolute URL',
      );
    }
    if (base.userInfo.isNotEmpty || base.hasQuery || base.hasFragment) {
      throw ArgumentError.value(
        'baseUri',
        'baseUri',
        'must not have user information, query or fragment',
      );
    }
    if (base.scheme != 'https' && !(base.scheme == 'http' && loopback)) {
      throw ArgumentError.value(
        'baseUri',
        'baseUri',
        'must use https (http only for loopback)',
      );
    }
    return base;
  }

  static final RegExp _keyFormat = RegExp(r'^fc_sk_[A-Za-z0-9_-]{43}$');
  static final RegExp _orderIdFormat = RegExp(
    r'^(?!\.+$)[A-Za-z0-9_.:-]{1,64}$',
  );

  /// The key from the provider, checked against the format of a store key.
  /// The value is never put in an exception.
  Future<String> _key() async {
    final key = await _keyProvider!();
    if (!_keyFormat.hasMatch(key)) throw const StoreInvalidKeyException();
    return key;
  }

  /// An identifier used as a path segment: `1-64` characters of
  /// `A-Z a-z 0-9 _ . : -`, not made only of dots (`.` and `..` would change
  /// the route). Reservations and orders share the rule.
  static String _id(String value, String name) {
    if (!_orderIdFormat.hasMatch(value)) {
      throw ArgumentError.value(name, name, 'is not a valid identifier');
    }
    return value;
  }

  // ---------------------------------------------------------------- context

  /// What the key belongs to (§4.2). Use it at every start to verify the key
  /// and to read the current `companyId`.
  Future<StoreContext> context() async =>
      _data(await _get(['store-context']), StoreContext.fromJson);

  // ----------------------------------------------------------------- events

  /// Reads events after the last saved `seq` (§4.18).
  ///
  /// [after] is mandatory (0 on the first read), [limit] is 1 to 50.
  /// Throws [StoreConflictException] with `isEventsExpired` when the cursor
  /// cannot continue: realign (see `StoreEventConsumer`).
  Future<StoreEventsPage> listEvents({required int after, int? limit}) async {
    final response = await _get(
      ['store-context', 'events'],
      query: {'after': '$after', 'limit': ?limit?.toString()},
    );
    return _parse(response, (envelope) {
      final page = StorePageInfo.fromJson(asJson(envelope['page'], 'page'));
      final events = <StoreEvent>[];
      for (final item in _list(envelope)) {
        try {
          events.add(StoreEvent.fromJson(item));
        } on FormatException {
          throw StoreMalformedEventException(
            message: 'An event of the page does not have the documented shape',
            seq: optInt(item, 'seq'),
            statusCode: response.statusCode,
            requestId: response.requestId,
          );
        }
      }
      return StoreEventsPage(
        events: events,
        limit: page.limit,
        next: page.next,
      );
    });
  }

  /// Reads `last` and `acknowledged` of the store (§4.18).
  Future<StoreEventPosition> position() async => _data(
    await _get(['store-context', 'events', 'position']),
    StoreEventPosition.fromJson,
  );

  /// Confirms that every event up to [seq] is **saved** (§4.18). A value below
  /// the confirmed one changes nothing; above `last` it is a `422`. With no
  /// events the first confirmation is `0`.
  Future<void> acknowledge(int seq) async {
    await _send(
      'PUT',
      _url(['store-context', 'events', 'position']),
      body: {'acknowledged': seq},
    );
  }

  /// Opens the real-time stream (§4.18). See [StoreEventStream]; most
  /// applications use `StoreEventConsumer` instead.
  ///
  /// When [abortWhen] completes the opening in progress is abandoned.
  Future<StoreEventStream> openEventStream({Future<void>? abortWhen}) async {
    final key = await _key();
    final client = _newHttpClient();
    return StoreEventStream.open(
      url: _url(['store-context', 'events', 'stream']),
      key: key,
      client: client,
      timeout: _timeout,
      idleTimeout: _idleTimeout,
      scheduler: _scheduler,
      abortWhen: abortWhen,
    );
  }

  // ----------------------------------------------------- integration orders

  /// One page of integration orders of the store (§4.16), in `id` order.
  ///
  /// [origin] can only be `public`; [open] only `true` (public orders that are
  /// not final); [from] and [to] refer to the insertion date.
  Future<StorePage<IntegrationOrder>> listIntegrationOrders({
    int? limit,
    String? cursor,
    bool? received,
    bool? canceled,
    String? origin,
    bool? open,
    DateTime? from,
    DateTime? to,
  }) async {
    final response = await _get(
      ['store-context', 'integration-orders'],
      query: {
        'limit': ?limit?.toString(),
        'cursor': ?cursor,
        'received': ?received?.toString(),
        'canceled': ?canceled?.toString(),
        'origin': ?origin,
        'open': ?open?.toString(),
        'from': ?from?.toUtc().toIso8601String(),
        'to': ?to?.toUtc().toIso8601String(),
      },
    );
    return _page(response, IntegrationOrder.fromJson);
  }

  /// Every integration order that matches, page after page (see
  /// [listIntegrationOrders] for the filters). Pages are read on demand.
  Stream<IntegrationOrder> integrationOrders({
    int? limit,
    bool? received,
    bool? canceled,
    String? origin,
    bool? open,
    DateTime? from,
    DateTime? to,
  }) => _allPages(
    (cursor) => listIntegrationOrders(
      limit: limit,
      cursor: cursor,
      received: received,
      canceled: canceled,
      origin: origin,
      open: open,
      from: from,
      to: to,
    ),
  );

  /// One order of the store; [StoreNotFoundException] if there is none.
  Future<IntegrationOrder> getIntegrationOrder(String orderId) async => _data(
    await _get([
      'store-context',
      'integration-orders',
      _id(orderId, 'orderId'),
    ]),
    IntegrationOrder.fromJson,
  );

  /// Creates or replaces an order written by the store (§4.16). Idempotent:
  /// safe to send again. Public orders answer `409` (`publicOrder`).
  Future<StorePutResult<IntegrationOrder>> putIntegrationOrder(
    String orderId,
    IntegrationOrderInput order,
  ) async {
    final response = await _send(
      'PUT',
      _url(['store-context', 'integration-orders', _id(orderId, 'orderId')]),
      body: order.toJson(),
    );
    return StorePutResult(
      value: _data(response, IntegrationOrder.fromJson),
      created: response.statusCode == HttpStatus.created,
    );
  }

  /// Marks an order as received (§4.16). Idempotent. [outcome] is one of
  /// [OrderOutcomes]; [reason] is a single-line text of at most 200
  /// characters. Not for public orders (`409`): use
  /// [updateIntegrationOrderStatus].
  Future<void> markIntegrationOrderReceived(
    String orderId, {
    String? outcome,
    String? reason,
  }) async {
    final body = withoutNulls({'outcome': outcome, 'reason': reason});
    await _send(
      'PUT',
      _url([
        'store-context',
        'integration-orders',
        _id(orderId, 'orderId'),
        'receipt',
      ]),
      body: body.isEmpty ? null : body,
    );
  }

  /// Sets the status of a public order (§4.16). [status] is one of
  /// [OrderStatuses]; [reason] is mandatory for `rejected`; [eta] must be in
  /// the future. Idempotent. Throws [StoreConflictException] with `status` /
  /// `canceled` when the order was canceled meanwhile (stop preparing it) and
  /// with `status` / `invalidTransition` for a passage not allowed.
  Future<void> updateIntegrationOrderStatus(
    String orderId,
    String status, {
    String? reason,
    DateTime? eta,
  }) async {
    await _send(
      'PUT',
      _url([
        'store-context',
        'integration-orders',
        _id(orderId, 'orderId'),
        'status',
      ]),
      body: withoutNulls({
        'status': status,
        'reason': reason,
        'eta': eta?.toUtc().toIso8601String(),
      }),
    );
  }

  /// Deletes an order of the store (a public order is canceled instead).
  /// Succeeds even if the order does not exist.
  Future<void> deleteIntegrationOrder(String orderId) async {
    await _send(
      'DELETE',
      _url(['store-context', 'integration-orders', _id(orderId, 'orderId')]),
    );
  }

  // ------------------------------------------------------ table reservations

  /// One page of the table reservations of the store (§4.17), in `id` order.
  /// [from] and [to] (inclusive) refer to `dateFrom`.
  Future<StorePage<TableReservation>> listTableReservations({
    int? limit,
    String? cursor,
    DateTime? from,
    DateTime? to,
  }) async {
    final response = await _get(
      ['store-context', 'table-reservations'],
      query: {
        'limit': ?limit?.toString(),
        'cursor': ?cursor,
        'from': ?from?.toUtc().toIso8601String(),
        'to': ?to?.toUtc().toIso8601String(),
      },
    );
    return _page(response, TableReservation.fromJson);
  }

  /// Every reservation that matches, page after page. For a full restore read
  /// them **all** before replacing local data.
  Stream<TableReservation> tableReservations({
    int? limit,
    DateTime? from,
    DateTime? to,
  }) => _allPages(
    (cursor) =>
        listTableReservations(limit: limit, cursor: cursor, from: from, to: to),
  );

  /// Creates or replaces the reservation [timestampId] (§4.17); send the
  /// whole reservation. Idempotent, but send the calls of a store **one at a
  /// time and in order**: the cloud keeps no tombstones.
  Future<StorePutResult<TableReservation>> putTableReservation(
    String timestampId,
    TableReservationInput reservation,
  ) async {
    final response = await _send(
      'PUT',
      _url([
        'store-context',
        'table-reservations',
        _id(timestampId, 'timestampId'),
      ]),
      body: reservation.toJson(),
    );
    return StorePutResult(
      value: _data(response, TableReservation.fromJson),
      created: response.statusCode == HttpStatus.created,
    );
  }

  /// Deletes every reservation of the store with that [timestampId] (a public
  /// one is only marked `deleted`, with `canceledBy: store`). Succeeds even if
  /// there is none; it does not check `version`.
  Future<void> deleteTableReservation(String timestampId) async {
    await _send(
      'DELETE',
      _url([
        'store-context',
        'table-reservations',
        _id(timestampId, 'timestampId'),
      ]),
    );
  }

  // --------------------------------------------------------------- lifecycle

  /// Closes the connections of the client. Streams already opened are closed
  /// by their own `close`.
  void close() {
    _http?.close(force: true);
    _http = null;
  }

  // --------------------------------------------------------------- internals

  HttpClient _newHttpClient() => _factory()
    ..connectionTimeout = _timeout
    ..autoUncompress = false
    ..userAgent = 'flood_store_sdk/$storeSdkVersion';

  Uri _url(List<String> segments, {Map<String, String>? query}) =>
      _baseUri.replace(
        pathSegments: [
          ..._baseUri.pathSegments.where((s) => s.isNotEmpty),
          'v1',
          ...segments,
        ],
        queryParameters: query == null || query.isEmpty ? null : query,
      );

  Future<StoreResponse> _get(
    List<String> segments, {
    Map<String, String>? query,
  }) => _send('GET', _url(segments, query: query));

  Future<StoreResponse> _send(
    String method,
    Uri url, {
    Json? body,
    bool authenticated = true,
  }) async {
    final key = authenticated ? await _key() : null;
    final client = _http ??= _newHttpClient();
    HttpClientRequest? request;
    try {
      return await (() async {
        request = await client.openUrl(method, url);
        final open = request!;
        open.followRedirects = false;
        open.headers
          ..set(HttpHeaders.acceptHeader, 'application/json')
          ..set(HttpHeaders.acceptEncodingHeader, 'identity');
        if (key != null) {
          open.headers.set(HttpHeaders.authorizationHeader, 'Bearer $key');
        }
        if (body != null) {
          final bytes = utf8.encode(jsonEncode(body));
          open.headers
            ..contentType = ContentType.json
            ..contentLength = bytes.length;
          open.add(bytes);
        }
        return readResponse(await open.close());
      })().timeout(_timeout);
    } on TimeoutException catch (e) {
      request?.abort();
      throw StoreNetworkException(
        message: '$method ${url.path} timed out',
        isTimeout: true,
        cause: e,
      );
    } on IOException catch (e) {
      throw StoreNetworkException(
        message: '$method ${url.path} failed: ${e.runtimeType}',
        cause: e,
      );
    } on FormatException {
      // Never the text of the exception: while a request is built it could
      // quote what is being sent.
      throw const StoreUnexpectedResponseException(
        message: 'The request or the response text is not valid',
      );
    }
  }

  /// Decodes the envelope and builds the value from its `data` object.
  T _data<T>(StoreResponse response, T Function(Json data) build) =>
      _parse(response, (envelope) => build(asJson(envelope['data'], 'data')));

  StorePage<T> _page<T>(StoreResponse response, T Function(Json item) build) =>
      _parse(
        response,
        (envelope) => StorePage(
          items: [for (final item in _list(envelope)) build(item)],
          info: StorePageInfo.fromJson(asJson(envelope['page'], 'page')),
        ),
      );

  static List<Json> _list(Json envelope) {
    final data = envelope['data'];
    if (data is! List<Object?>) {
      throw const FormatException('"data" is not a list');
    }
    return [for (final item in data) asJson(item, 'list element')];
  }

  T _parse<T>(StoreResponse response, T Function(Json envelope) build) {
    final Object? decoded;
    try {
      decoded = jsonDecode(response.body);
    } on FormatException {
      // The text of this exception quotes the body: it is not repeated.
      throw StoreUnexpectedResponseException(
        message: 'The body of the response is not JSON',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    try {
      return build(asJson(decoded, 'response'));
    } on FormatException catch (e) {
      throw StoreUnexpectedResponseException(
        message: 'Unexpected response body: ${e.message}',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
  }

  Stream<T> _allPages<T>(
    Future<StorePage<T>> Function(String? cursor) read,
  ) async* {
    String? cursor;
    do {
      final page = await read(cursor);
      yield* Stream.fromIterable(page.items);
      cursor = page.next;
    } while (cursor != null);
  }
}
