/// HTTP client of the store API (`doc/Store-API.md` §4).
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'cash_desk.dart';
import 'catalog.dart';
import 'configuration.dart';
import 'credit_notes.dart';
import 'customers.dart';
import 'errors.dart';
import 'events_stream.dart';
import 'gs1.dart';
import 'json.dart';
import 'models.dart';
import 'orders.dart';
import 'reservations.dart';
import 'sales.dart';
import 'scheduler.dart';
import 'table_payments.dart';
import 'table_qr.dart';
import 'table_states.dart';
import 'tracking.dart';
import 'transport.dart';
import 'warehouse.dart';

part 'cash_desk_client.dart';
part 'catalog_client.dart';
part 'credit_notes_client.dart';
part 'customers_client.dart';
part 'sales_client.dart';
part 'table_payments_client.dart';
part 'table_qr_client.dart';
part 'table_states_client.dart';
part 'warehouse_client.dart';

/// Supplies the store key for each request.
///
/// The library never stores the key: keep it in the secure store of the
/// operating system and read it here.
typedef StoreKeyProvider = Future<String> Function();

/// Creates the `HttpClient` used for calls and streams (inject a fake in
/// tests, or configure certificates and proxies).
typedef HttpClientFactory = HttpClient Function();

/// Version of the library, sent in `User-Agent`.
const storeSdkVersion = '0.11.0';

/// Client of the `/v1` calls that the point-of-sale server makes with its
/// store key.
///
/// - Every call has a time limit ([timeout]); there are **no automatic
///   retries**: the caller (or `StoreEventConsumer`) decides.
/// - A successful body larger than `maxBodyBytes` (8 MiB by default, 64 MiB at
///   most) is refused with [StoreUnexpectedResponseException].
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
    int maxBodyBytes = maxResponseBytes,
    StoreScheduler scheduler = const SystemStoreScheduler(),
  }) : this._(
         baseUri: baseUri,
         keyProvider: keyProvider,
         httpClientFactory: httpClientFactory,
         timeout: timeout,
         streamIdleTimeout: streamIdleTimeout,
         maxBodyBytes: maxBodyBytes,
         scheduler: scheduler,
       );

  StoreClient._({
    required Uri baseUri,
    required this._keyProvider,
    required HttpClientFactory? httpClientFactory,
    required this._timeout,
    required Duration streamIdleTimeout,
    required int maxBodyBytes,
    required this._scheduler,
  }) : _baseUri = _checkBase(baseUri),
       _maxBodyBytes = _checkMaxBody(maxBodyBytes),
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
      maxBodyBytes: maxResponseBytes,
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
  final int _maxBodyBytes;
  final StoreScheduler _scheduler;
  HttpClient? _http;

  /// The catalog calls (§4.9): see [StoreCatalog].
  late final StoreCatalog catalog = StoreCatalog._(this);

  /// The contact, contact group and loyalty card calls (§4.10): see
  /// [StoreCustomers].
  late final StoreCustomers customers = StoreCustomers._(this);

  /// The sales calls (§4.11): see [StoreSales].
  late final StoreSales sales = StoreSales._(this);

  /// The credit notes calls (§4.13): see [StoreCreditNotes].
  late final StoreCreditNotes creditNotes = StoreCreditNotes._(this);

  /// The closures, cash shifts and work shifts calls (§4.14): see
  /// [StoreCashDesk].
  late final StoreCashDesk cashDesk = StoreCashDesk._(this);

  /// The state of the tables calls (§4.12): see [StoreTableStates].
  late final StoreTableStates tableStates = StoreTableStates._(this);

  /// The payments of the tables calls (§4.20): see [StoreTablePayments].
  late final StoreTablePayments tablePayments = StoreTablePayments._(this);

  /// The QR codes of the tables calls (§4.19): see [StoreTableQr].
  late final StoreTableQr tableQr = StoreTableQr._(this);

  /// The warehouse reads (§4.15, read only): see [StoreWarehouse].
  late final StoreWarehouse warehouse = StoreWarehouse._(this);

  static int _checkMaxBody(int bytes) {
    if (bytes < 1024 || bytes > maxResponseBytesLimit) {
      throw ArgumentError.value(
        bytes,
        'maxBodyBytes',
        'must be between 1024 and $maxResponseBytesLimit',
      );
    }
    return bytes;
  }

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
        'from': ?isoMillisOrNull(from),
        'to': ?isoMillisOrNull(to),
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
        'eta': isoMillisOrNull(eta),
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
        'from': ?isoMillisOrNull(from),
        'to': ?isoMillisOrNull(to),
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

  // ---------------------------------------------------------- configuration

  /// Configuration of the group of the store (§4.3), credentials in clear.
  ///
  /// Pass the `etag` of the last [StoreModified] as [ifNoneMatch]: a `304`
  /// gives [StoreNotModified]. Never log the result or the tag (§2).
  Future<StoreConditional<StoreGroupConfig>> group({String? ifNoneMatch}) =>
      _conditional(
        ['store-context', 'group'],
        ifNoneMatch,
        (response) => _data(response, StoreGroupConfig.fromJson),
      );

  /// Configuration of the current company of the store (§4.4). See [group] for [ifNoneMatch].
  Future<StoreConditional<StoreCompanyConfig>> company({String? ifNoneMatch}) =>
      _conditional(
        ['store-context', 'company'],
        ifNoneMatch,
        (response) => _data(response, StoreCompanyConfig.fromJson),
      );

  /// Configuration of the store itself (§4.5), with the credentials of
  /// integrations and devices in clear. See [group] for [ifNoneMatch].
  Future<StoreConditional<StorePlaceConfig>> place({String? ifNoneMatch}) =>
      _conditional(
        ['store-context', 'place'],
        ifNoneMatch,
        (response) => _data(response, StorePlaceConfig.fromJson),
      );

  /// Countries with their areas, the same for the whole platform (§4.6).
  /// Everything arrives in one response. See [group] for [ifNoneMatch].
  Future<StoreConditional<List<StoreCountry>>> countries({
    String? ifNoneMatch,
  }) => _conditional(
    ['store-context', 'countries'],
    ifNoneMatch,
    (response) => _page(response, StoreCountry.fromJson).items,
  );

  /// One page of the users of the store, with their PIN in clear (§4.7).
  ///
  /// [limit] is 1 to 200 (`ArgumentError` otherwise); [cursor] is the `next`
  /// of the previous page, passed as it is. The tag belongs to **one page**:
  /// to know if something changed every page must be checked again. See
  /// [group] for [ifNoneMatch].
  Future<StoreConditional<StorePage<StoreUser>>> listUsers({
    int? limit,
    String? cursor,
    String? ifNoneMatch,
  }) async => _conditional(
    ['store-context', 'users'],
    ifNoneMatch,
    (response) => _page(response, StoreUser.fromJson),
    query: _usersQuery(limit, cursor),
  );

  /// Every user of the store, page after page (see [listUsers]). Pages are
  /// read on demand; a [limit] outside 1 to 200 throws `ArgumentError` at
  /// once.
  Stream<StoreUser> users({int? limit}) {
    final query = _usersQuery(limit, null);
    return _allPages(
      (cursor) async => _page(
        await _get(
          ['store-context', 'users'],
          query: {...query, 'cursor': ?cursor},
        ),
        StoreUser.fromJson,
      ),
    );
  }

  static Map<String, String> _usersQuery(int? limit, String? cursor) {
    if (limit != null && (limit < 1 || limit > 200)) {
      throw ArgumentError.value(limit, 'limit', 'must be between 1 and 200');
    }
    return {'limit': ?limit?.toString(), 'cursor': ?cursor};
  }

  /// A read that can be answered `304` when [ifNoneMatch] is sent as it is.
  Future<StoreConditional<T>> _conditional<T>(
    List<String> segments,
    String? ifNoneMatch,
    T Function(StoreResponse response) build, {
    Map<String, String>? query,
  }) async {
    if (ifNoneMatch != null && !entityTagFormat.hasMatch(ifNoneMatch)) {
      throw ArgumentError.value(
        'ifNoneMatch',
        'ifNoneMatch',
        'is not a valid entity tag',
      );
    }
    final response = await _send(
      'GET',
      _url(segments, query: query),
      headers: {'if-none-match': ?ifNoneMatch},
      allowNotModified: ifNoneMatch != null,
    );
    if (response.statusCode == HttpStatus.notModified) {
      return StoreNotModified<T>();
    }
    return StoreModified<T>(build(response), response.etag);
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
    Map<String, String>? headers,
    bool allowNotModified = false,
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
        headers?.forEach(open.headers.set);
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
        return readResponse(
          await open.close(),
          allowNotModified: allowNotModified,
          maxBytes: _maxBodyBytes,
        );
      })().timeout(_timeout);
    } on TimeoutException catch (e) {
      request?.abort();
      throw StoreNetworkException(
        message: '$method ${_routeLabel(url)} timed out',
        isTimeout: true,
        causeType: e.runtimeType.toString(),
      );
    } on IOException catch (e) {
      throw StoreNetworkException(
        message: '$method ${_routeLabel(url)} failed: ${e.runtimeType}',
        causeType: e.runtimeType.toString(),
      );
    } on FormatException {
      // Never the text of the exception: while a request is built it could
      // quote what is being sent.
      throw const StoreUnexpectedResponseException(
        message: 'The request or the response text is not valid',
      );
    }
  }

  /// Segments that name a collection: the one after them is an identifier.
  static const _collections = {
    'contacts',
    'fidelity-cards',
    'products',
    'categories',
    'brands',
    'attribute-groups',
    'integration-orders',
    'table-reservations',
    'sales',
    'shifts',
    'workshifts',
    'table-states',
    'table-payments',
    'invoices',
  };

  /// The fixed segments of the routes the library calls.
  static const _fixedSegments = {
    'v1',
    'store-context',
    'store-activations',
    'catalog',
    'departments',
    'contact-groups',
    'users',
    'group',
    'company',
    'place',
    'countries',
    'events',
    'position',
    'stream',
    'tree',
    'trash',
    'restore',
    'duplicate',
    'movements',
    'adjustments',
    'points-adjustments',
    'status',
    'received',
    'refunds',
    'cancellation',
    'credit-notes',
    'closures',
    'warehouse',
    'stock',
    'table-qr',
    'capability',
    'outcome',
    'key',
  };

  /// A route template for error messages: every segment that is not a known
  /// fixed one (an identifier, a card code) becomes `{id}`, and the query is
  /// never included, so no personal data reaches a message or a log.
  static String _routeLabel(Uri url) {
    final out = <String>[];
    var afterCollection = false;
    for (final segment in url.pathSegments) {
      if (afterCollection && !_fixedSegments.contains(segment)) {
        out.add('{id}');
        afterCollection = false;
      } else if (_collections.contains(segment)) {
        out.add(segment);
        afterCollection = true;
      } else {
        out.add(_fixedSegments.contains(segment) ? segment : '{id}');
      }
    }
    return '/${out.join('/')}';
  }

  /// Decodes the envelope and builds the value from its `data` object.
  T _data<T>(StoreResponse response, T Function(Json data) build) =>
      _parse(response, (envelope) => build(asJson(envelope['data'], 'data')));

  StorePage<T> _page<T>(StoreResponse response, T Function(Json item) build) =>
      _parse(
        response,
        (envelope) => StorePage(
          items: List.unmodifiable([
            for (final item in _list(envelope)) build(item),
          ]),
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
      return build(asJson(deepFreeze(decoded), 'response'));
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
      final next = page.next;
      if (next != null && next == cursor) {
        throw const StoreUnexpectedResponseException(
          message: 'The cloud answered with the cursor it was given',
        );
      }
      cursor = next;
    } while (cursor != null);
  }
}
