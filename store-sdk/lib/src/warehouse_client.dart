part of 'client.dart';

/// The warehouse calls of the store (`doc/Store-API.md` §4.15), reached as
/// `client.warehouse`. **Read only**, on purpose.
///
/// The library reads the stock and the movements of the **point of sale of the
/// key** (never a parameter). It does not write movements, adjustments or
/// transfers, although the store API has them: the stock is moved by the cloud
/// itself when it records the sales, refunds, cancellations and credit notes
/// the till sends, and manual movements are made from the back office.
///
/// Every call needs the **Warehouse module** of the group: without it the cloud
/// answers `403 FEATURE_DISABLED`, reads included, which is a
/// [StoreForbiddenException] with [StoreForbiddenException.isFeatureDisabled].
/// A movement of another point of sale or group is [StoreNotFoundException].
///
/// Reads are never retried by the library. **Privacy:** a movement has a note
/// and the ids of the operator; the library puts no value of the movements in
/// an error message or `toString`, and an invalid argument throws an
/// [ArgumentError] that names the parameter, never its value.
final class StoreWarehouse {
  StoreWarehouse._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'warehouse'];

  /// Most rows of a page.
  static const _maxLimit = 200;

  /// The `type` filter of the movements (§4.15).
  static const _types = {'L', 'D', 'LT', 'DT', 'DC', 'LC', 'LP', 'DP'};

  /// The `origin` filter of the movements.
  static const _origins = {'sale', 'document', 'manual', 'legacy'};

  /// One page of the stock of the point of sale (§4.15), by product id.
  ///
  /// Only products with warehouse management and a stock in the storages of
  /// the point of sale are listed. [limit] is 1 to 200; [cursor] comes from
  /// the previous page; [storageId] must be a storage of the point of sale
  /// (the cloud answers `422` otherwise, the same for an unknown one) and
  /// [productId] narrows to one product. There is no "changed since": read
  /// everything again with [stock].
  Future<StorePage<StoreStockItem>> stockPage({
    int limit = 100,
    String? cursor,
    String? storageId,
    String? productId,
  }) async => _list(
    ['stock'],
    _stockQuery(limit, cursor, storageId, productId),
    StoreStockItem.fromJson,
  );

  /// Every row of the stock, page after page (see [stockPage]). A cursor the
  /// cloud repeats ends the stream with [StoreUnexpectedResponseException].
  Stream<StoreStockItem> stock({
    int limit = 100,
    String? storageId,
    String? productId,
  }) {
    final query = _stockQuery(limit, null, storageId, productId);
    return _client._allPages(
      (cursor) => _list(
        ['stock'],
        {...query, 'cursor': ?cursor},
        StoreStockItem.fromJson,
      ),
    );
  }

  /// One page of the movements of the point of sale, most recent first (§4.15),
  /// without lines and without the customer.
  ///
  /// [limit] is 1 to 200 (default 50). Filters: [dateFrom] (included) and
  /// [dateTo] (excluded, after [dateFrom]), sent in UTC at the millisecond;
  /// [type] one of `L`, `D`, `LT`, `DT`, `DC`, `LC`, `LP`,
  /// `DP` (production); [storageId]; [productId];
  /// [origin] one of `sale`, `document`, `manual`, `legacy`. A value that
  /// does not have this shape throws [ArgumentError] and nothing is sent.
  Future<StorePage<StoreWarehouseMovement>> movementsPage({
    int limit = 50,
    String? cursor,
    DateTime? dateFrom,
    DateTime? dateTo,
    String? type,
    String? storageId,
    String? productId,
    String? origin,
  }) async => _list(
    ['movements'],
    _movementsQuery(
      limit,
      cursor,
      dateFrom,
      dateTo,
      type,
      storageId,
      productId,
      origin,
    ),
    StoreWarehouseMovement.fromJson,
  );

  /// Every movement that matches, page after page (see [movementsPage]).
  Stream<StoreWarehouseMovement> movements({
    int limit = 50,
    DateTime? dateFrom,
    DateTime? dateTo,
    String? type,
    String? storageId,
    String? productId,
    String? origin,
  }) {
    final query = _movementsQuery(
      limit,
      null,
      dateFrom,
      dateTo,
      type,
      storageId,
      productId,
      origin,
    );
    return _client._allPages(
      (cursor) => _list(
        ['movements'],
        {...query, 'cursor': ?cursor},
        StoreWarehouseMovement.fromJson,
      ),
    );
  }

  /// One movement with its lines (§4.15): product, barcode, quantity and value
  /// of each line (never prices, discounts or supplier data), the author by
  /// id and, for an operation such as a transfer, the sibling movements.
  ///
  /// [StoreNotFoundException] when it is unknown or of another point of sale
  /// or group. A response for another movement throws
  /// [StoreUnexpectedResponseException].
  Future<StoreWarehouseMovementDetail> getMovement(String movementId) async {
    final id = StoreCatalog._id(movementId, 'movementId');
    final response = await _client._get([..._path, 'movements', id]);
    final movement = _client._data(
      response,
      StoreWarehouseMovementDetail.fromJson,
    );
    if (movement.id.toLowerCase() != id.toLowerCase()) {
      throw StoreUnexpectedResponseException(
        message: 'The response is not for the movement asked',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    return movement;
  }

  // --------------------------------------------------------------- internals

  Future<StorePage<T>> _list<T>(
    List<String> segments,
    Map<String, String> query,
    T Function(Json item) build,
  ) async => _client._page(
    await _client._get([..._path, ...segments], query: query),
    build,
  );

  static Map<String, String> _stockQuery(
    int limit,
    String? cursor,
    String? storageId,
    String? productId,
  ) => {
    ..._limitQuery(limit, cursor),
    'storageId': ?_optionalId(storageId, 'storageId'),
    'productId': ?_optionalId(productId, 'productId'),
  };

  static Map<String, String> _movementsQuery(
    int limit,
    String? cursor,
    DateTime? dateFrom,
    DateTime? dateTo,
    String? type,
    String? storageId,
    String? productId,
    String? origin,
  ) {
    final query = {
      ..._limitQuery(limit, cursor),
      'dateFrom': ?isoMillisOrNull(dateFrom),
      'dateTo': ?isoMillisOrNull(dateTo),
      'type': ?_oneOf(type, _types, 'type'),
      'storageId': ?_optionalId(storageId, 'storageId'),
      'productId': ?_optionalId(productId, 'productId'),
      'origin': ?_oneOf(origin, _origins, 'origin'),
    };
    if (dateFrom != null &&
        dateTo != null &&
        dateTo.millisecondsSinceEpoch <= dateFrom.millisecondsSinceEpoch) {
      throw ArgumentError.value('dateTo', 'dateTo', 'must be after dateFrom');
    }
    return query;
  }

  static Map<String, String> _limitQuery(int limit, String? cursor) {
    if (limit < 1 || limit > _maxLimit) {
      throw ArgumentError.value(limit, 'limit', 'must be 1 to $_maxLimit');
    }
    return {'limit': limit.toString(), 'cursor': ?cursor};
  }

  static String? _optionalId(String? value, String name) =>
      value == null ? null : StoreCatalog._id(value, name);

  static String? _oneOf(String? value, Set<String> allowed, String name) {
    if (value == null) return null;
    if (!allowed.contains(value)) {
      throw ArgumentError.value(
        name,
        name,
        'must be one of ${allowed.join(', ')}',
      );
    }
    return value;
  }
}
