part of 'client.dart';

/// The catalog calls of the store (`doc/Store-API.md` §4.9), reached as
/// `client.catalog`.
///
/// **Reads** need only the store key. **Writes** also need the operator who
/// stands at the till (`operatorId`, sent as `X-Operator-Id`): the cloud checks
/// that he is an active user of the store with the write permission on
/// products, and answers [StoreOperatorNotAllowedException] otherwise. The
/// operator is declared by the store, not authenticated by the cloud: **verify
/// his PIN before you send a write**.
///
/// Writes are **never retried** by the library. A creation is safe to repeat
/// with the same [newIdempotencyKey]; an update is guarded by `ifMatch`
/// (a [StorePreconditionFailedException] says to read the item again and apply
/// the change again). At most 120 writes a minute per key are accepted
/// ([StoreRateLimitedException] with `retryAfter`).
///
/// **A write whose response is unusable may still be stored.** When the answer
/// lacks a valid strong `ETag` (or, for a creation, a valid `Location`) the
/// call throws [StoreUnexpectedResponseException] but the cloud may have
/// applied it. After a creation (or a lost response) repeat it with the **same**
/// `idempotencyKey`; after an update, trash or restore read the item again: a
/// repeat with the old `ifMatch` would answer [StorePreconditionFailedException].
///
/// Prices are **decimal currency units** (see `catalog.dart`), not cents.
final class StoreCatalog {
  StoreCatalog._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'catalog'];

  static final RegExp _objectId = RegExp(r'^[0-9a-fA-F]{24}$');

  static final RegExp _uuid = RegExp(
    r'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-'
    r'[0-9a-fA-F]{12}$',
  );

  /// A strong tag as the cloud sends it: `"..."` without `W/`.
  static final RegExp _strongTag = RegExp(r'^"[\x21\x23-\x7e]{1,250}"$');

  static const _productForbidden = {
    'simpleCost',
    'suppliers',
    'image',
    'gallery',
  };
  static const _categoryForbidden = {'image', 'icon'};
  static const _brandForbidden = {'image'};

  // ---------------------------------------------------------------- products

  /// One page of products (§4.9), from the least to the most recently changed.
  ///
  /// [limit] is 1 to 50 (default 25 in the cloud); [family] one of
  /// [StoreProductFamilies]; [updatedSince] returns the items **changed from
  /// that instant on (included)**, disabled and trashed ones too, so that the
  /// store can remove them. Without it trashed products are not listed.
  /// Invalid arguments throw [ArgumentError] and nothing is sent.
  Future<StorePage<StoreProduct>> listProducts({
    int? limit,
    String? cursor,
    String? family,
    DateTime? updatedSince,
  }) async => _list(
    ['products'],
    _productsQuery(limit, family, updatedSince, cursor),
    StoreProduct.fromJson,
  );

  /// Every product that matches, page after page, read on demand (see
  /// [listProducts]). Invalid arguments throw [ArgumentError] at once. If the
  /// cloud answers with the cursor it was given the stream ends with
  /// [StoreUnexpectedResponseException].
  Stream<StoreProduct> products({
    int? limit,
    String? family,
    DateTime? updatedSince,
  }) {
    final query = _productsQuery(limit, family, updatedSince, null);
    return _client._allPages(
      (cursor) => _list(
        ['products'],
        {...query, 'cursor': ?cursor},
        StoreProduct.fromJson,
      ),
    );
  }

  /// One product with the `ETag` to use as `ifMatch` of the next write.
  /// [StoreNotFoundException] if it is not visible to the store.
  Future<StoreVersioned<StoreProduct>> getProduct(String productId) async =>
      _getOne(['products', _id(productId, 'productId')], StoreProduct.fromJson);

  /// Creates a product (§4.9). [product] is the body of the backoffice creation
  /// without `simpleCost`, `suppliers`, `image` and `gallery` (an
  /// [ArgumentError] if one is present). Returns the product, its `ETag` and
  /// the id of `Location`. See [newIdempotencyKey].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreCreated<StoreProduct>> createProduct(
    Json product, {
    required String operatorId,
    required String idempotencyKey,
  }) async => _create(
    ['products'],
    product,
    _productForbidden,
    operatorId,
    idempotencyKey,
    StoreProduct.fromJson,
  );

  /// Changes a product with a JSON Merge Patch (§4.9): [patch] holds only the
  /// fields to change, built by the application (the library adds nothing).
  /// [ifMatch] is the `etag` read last; [StorePreconditionFailedException] if
  /// the product changed meanwhile. A price change is a patch of `prices`.
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreVersioned<StoreProduct>> updateProduct(
    String productId,
    Json patch, {
    required String operatorId,
    required String ifMatch,
  }) async => _update(
    ['products', _id(productId, 'productId')],
    patch,
    _productForbidden,
    operatorId,
    ifMatch,
    StoreProduct.fromJson,
  );

  /// Duplicates a product (§4.9): the copy keeps the costs and suppliers of the
  /// original without showing them. Returns the copy with its `ETag` and the id
  /// of `Location`.
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreCreated<StoreProduct>> duplicateProduct(
    String productId, {
    required String operatorId,
    required String idempotencyKey,
  }) async => _create(
    ['products', _id(productId, 'productId'), 'duplicate'],
    null,
    const {},
    operatorId,
    idempotencyKey,
    StoreProduct.fromJson,
  );

  /// Moves a product to the trash (§4.9). [ifMatch] as in [updateProduct].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreVersioned<StoreProduct>> trashProduct(
    String productId, {
    required String operatorId,
    required String ifMatch,
  }) async => _action(
    ['products', _id(productId, 'productId'), 'trash'],
    operatorId,
    ifMatch,
    StoreProduct.fromJson,
  );

  /// Restores a product from the trash (§4.9). [ifMatch] as in
  /// [updateProduct].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreVersioned<StoreProduct>> restoreProduct(
    String productId, {
    required String operatorId,
    required String ifMatch,
  }) async => _action(
    ['products', _id(productId, 'productId'), 'restore'],
    operatorId,
    ifMatch,
    StoreProduct.fromJson,
  );

  static Map<String, String> _productsQuery(
    int? limit,
    String? family,
    DateTime? updatedSince,
    String? cursor,
  ) {
    if (family != null && !StoreProductFamilies.all.contains(family)) {
      throw ArgumentError.value(
        'family',
        'family',
        'must be one of ${StoreProductFamilies.all.join(', ')}',
      );
    }
    return {..._pageQuery(limit, 50, updatedSince, cursor), 'family': ?family};
  }

  // -------------------------------------------------------------- categories

  /// One page of categories (§4.9); [limit] is 1 to 100 (default 50).
  /// [updatedSince] as in [listProducts]. A deleted category never appears:
  /// see the full re-read in the README.
  Future<StorePage<StoreCategory>> listCategories({
    int? limit,
    String? cursor,
    DateTime? updatedSince,
  }) async => _list(
    ['categories'],
    _pageQuery(limit, 100, updatedSince, cursor),
    StoreCategory.fromJson,
  );

  /// Every category that matches, page after page (see [listCategories]).
  Stream<StoreCategory> categories({int? limit, DateTime? updatedSince}) {
    final query = _pageQuery(limit, 100, updatedSince, null);
    return _client._allPages(
      (cursor) => _list(
        ['categories'],
        {...query, 'cursor': ?cursor},
        StoreCategory.fromJson,
      ),
    );
  }

  /// The compact category tree (§4.9). Pass the `etag` of the last
  /// [StoreModified] as [ifNoneMatch]: a `304` gives [StoreNotModified].
  /// A group with too many categories answers [StoreConflictException]
  /// (`categories` / `tooMany`): read [listCategories] instead.
  Future<StoreConditional<List<StoreCategoryNode>>> categoryTree({
    String? ifNoneMatch,
  }) => _client._conditional(
    [..._path, 'categories', 'tree'],
    ifNoneMatch,
    (response) => _client._parse(
      response,
      (envelope) => List.unmodifiable([
        for (final node in StoreClient._list(envelope))
          StoreCategoryNode.fromJson(node),
      ]),
    ),
  );

  /// One category with the `ETag` to use as `ifMatch`.
  Future<StoreVersioned<StoreCategory>> getCategory(String categoryId) async =>
      _getOne([
        'categories',
        _id(categoryId, 'categoryId'),
      ], StoreCategory.fromJson);

  /// Creates a category (§4.9). [category] must not hold `image` or `icon`
  /// ([ArgumentError]). See [createProduct].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreCreated<StoreCategory>> createCategory(
    Json category, {
    required String operatorId,
    required String idempotencyKey,
  }) async => _create(
    ['categories'],
    category,
    _categoryForbidden,
    operatorId,
    idempotencyKey,
    StoreCategory.fromJson,
  );

  /// Changes a category with a JSON Merge Patch. See [updateProduct].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreVersioned<StoreCategory>> updateCategory(
    String categoryId,
    Json patch, {
    required String operatorId,
    required String ifMatch,
  }) async => _update(
    ['categories', _id(categoryId, 'categoryId')],
    patch,
    _categoryForbidden,
    operatorId,
    ifMatch,
    StoreCategory.fromJson,
  );

  /// Deletes a category (§4.9). Nothing is deleted in cascade:
  /// [StoreConflictException] if something uses it or it would make a cycle.
  Future<void> deleteCategory(
    String categoryId, {
    required String operatorId,
  }) async =>
      _delete(['categories', _id(categoryId, 'categoryId')], operatorId);

  // ------------------------------------------------------------- departments

  /// One page of departments by name (§4.9); [limit] is 1 to 100 (default 50).
  /// A group without the `cash` feature answers [StoreForbiddenException] with
  /// code `FEATURE_DISABLED`.
  Future<StorePage<StoreDepartment>> listDepartments({
    int? limit,
    String? cursor,
  }) async => _list(
    ['departments'],
    _pageQuery(limit, 100, null, cursor),
    StoreDepartment.fromJson,
  );

  /// Every department, page after page (see [listDepartments]).
  Stream<StoreDepartment> departments({int? limit}) {
    final query = _pageQuery(limit, 100, null, null);
    return _client._allPages(
      (cursor) => _list(
        ['departments'],
        {...query, 'cursor': ?cursor},
        StoreDepartment.fromJson,
      ),
    );
  }

  // ------------------------------------------------------------------ brands

  /// One page of brands (§4.9), disabled ones included; [limit] is 1 to 100
  /// (default 50). [updatedSince] as in [listProducts].
  Future<StorePage<StoreBrand>> listBrands({
    int? limit,
    String? cursor,
    DateTime? updatedSince,
  }) async => _list(
    ['brands'],
    _pageQuery(limit, 100, updatedSince, cursor),
    StoreBrand.fromJson,
  );

  /// Every brand that matches, page after page (see [listBrands]).
  Stream<StoreBrand> brands({int? limit, DateTime? updatedSince}) {
    final query = _pageQuery(limit, 100, updatedSince, null);
    return _client._allPages(
      (cursor) =>
          _list(['brands'], {...query, 'cursor': ?cursor}, StoreBrand.fromJson),
    );
  }

  /// One brand with the `ETag` to use as `ifMatch`.
  Future<StoreVersioned<StoreBrand>> getBrand(String brandId) async =>
      _getOne(['brands', _id(brandId, 'brandId')], StoreBrand.fromJson);

  /// Creates a brand (§4.9): `name` (mandatory, per language), `description`,
  /// `enabled`, `placeIds`; no `image` ([ArgumentError]). With two or more
  /// places in the group `placeIds` must name the store's own place.
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreCreated<StoreBrand>> createBrand(
    Json brand, {
    required String operatorId,
    required String idempotencyKey,
  }) async => _create(
    ['brands'],
    brand,
    _brandForbidden,
    operatorId,
    idempotencyKey,
    StoreBrand.fromJson,
  );

  /// Changes a brand with a JSON Merge Patch. See [updateProduct].
  ///
  /// If the response is unusable the write may be stored: see the note of
  /// [StoreCatalog] (repeat a creation with the same key, reread after an update).
  Future<StoreVersioned<StoreBrand>> updateBrand(
    String brandId,
    Json patch, {
    required String operatorId,
    required String ifMatch,
  }) async => _update(
    ['brands', _id(brandId, 'brandId')],
    patch,
    _brandForbidden,
    operatorId,
    ifMatch,
    StoreBrand.fromJson,
  );

  /// Deletes a brand (§4.9); [StoreConflictException] if a product uses it.
  Future<void> deleteBrand(
    String brandId, {
    required String operatorId,
  }) async => _delete(['brands', _id(brandId, 'brandId')], operatorId);

  // -------------------------------------------------------- attribute groups

  /// One page of attribute groups (§4.9); [limit] is 1 to 100 (default 50).
  /// A store never writes them.
  Future<StorePage<StoreAttributeGroup>> listAttributeGroups({
    int? limit,
    String? cursor,
    DateTime? updatedSince,
  }) async => _list(
    ['attribute-groups'],
    _pageQuery(limit, 100, updatedSince, cursor),
    StoreAttributeGroup.fromJson,
  );

  /// Every attribute group that matches, page after page.
  Stream<StoreAttributeGroup> attributeGroups({
    int? limit,
    DateTime? updatedSince,
  }) {
    final query = _pageQuery(limit, 100, updatedSince, null);
    return _client._allPages(
      (cursor) => _list(
        ['attribute-groups'],
        {...query, 'cursor': ?cursor},
        StoreAttributeGroup.fromJson,
      ),
    );
  }

  /// One attribute group with its `ETag`.
  Future<StoreVersioned<StoreAttributeGroup>> getAttributeGroup(
    String attributeGroupId,
  ) async => _getOne([
    'attribute-groups',
    _id(attributeGroupId, 'attributeGroupId'),
  ], StoreAttributeGroup.fromJson);

  // --------------------------------------------- lots, serials and scan (LT6)

  /// The lots of a product tracked by lot (§4.9, step LT6), in consumption
  /// order, with the stock of the **store's own place** per storage and the
  /// stock that belongs to no lot (`unassigned`). Lots without stock in the
  /// place are listed only with [includeEmpty]. Needs the group features
  /// `warehouse` and `stockTracking` ([StoreForbiddenException] with
  /// `isFeatureDisabled` otherwise).
  ///
  /// A `422` with `notLotTracked` (see [StoreTrackingIssues]) when the product
  /// has no lots; [StoreNotFoundException] when it is not visible to the store.
  /// Use [chooseLot] with the answer to decide the lot of a sale line.
  Future<StoreProductLots> lots(
    String productId, {
    bool includeEmpty = false,
  }) async {
    final response = await _client._get(
      [..._path, 'products', _id(productId, 'productId'), 'lots'],
      query: {'includeEmpty': ?(includeEmpty ? 'true' : null)},
    );
    return _client._parse(
      response,
      (envelope) =>
          StoreProductLots.fromEnvelope(envelope, StoreClient._list(envelope)),
    );
  }

  /// The serial numbers of a product tracked by serial number that are in the
  /// storages of the store's own place, by number, at most 300. [number] keeps
  /// the one equal to it (case matters; 1 to 64 characters, in Unicode NFC as
  /// the cloud stores them).
  ///
  /// A `422` with `notSerialTracked` when the product has no serial numbers.
  Future<List<StoreSerialInStock>> serials(
    String productId, {
    String? number,
  }) async {
    if (number != null && (number.isEmpty || number.length > 64)) {
      throw ArgumentError.value(
        'number',
        'number',
        'must have between 1 and 64 characters',
      );
    }
    final response = await _client._get(
      [..._path, 'products', _id(productId, 'productId'), 'serials'],
      query: {'number': ?number},
    );
    return _client._parse(
      response,
      (envelope) => List.unmodifiable(
        StoreClient._list(envelope).map(StoreSerialInStock.fromJson),
      ),
    );
  }

  /// Resolves what the scanner read into product, lot and serial number with
  /// the same resolution as the backoffice (§4.9). [code] is the text as read
  /// (1 to 256 characters, no control characters except GS `\x1d`), sent as is.
  ///
  /// A code of no product is a normal result (`product` is `null`). A string
  /// that looks like GS1 but cannot be read is a [StoreValidationException]
  /// whose [StoreValidationException.gs1Issue] names the problem (the same codes
  /// as [Gs1ErrorCode]); the till can read the code offline with [parseGs1].
  Future<StoreScanResult> scan(String code) async {
    if (code.isEmpty || code.length > maxGs1Input || _control.hasMatch(code)) {
      throw ArgumentError.value(
        'code',
        'code',
        'must have 1 to $maxGs1Input characters and no control characters '
            'except GS',
      );
    }
    return _client._data(
      await _client._get([..._path, 'scan'], query: {'code': code}),
      StoreScanResult.fromJson,
    );
  }

  /// C0 (except GS), DEL, C1, line and paragraph separators and invisible
  /// characters: what the cloud rejects in `code`.
  static final RegExp _control = RegExp(
    r'[\u0000-\u001c\u001e-\u001f\u007f-\u009f\u2028\u2029'
    r'\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]',
  );

  // --------------------------------------------------------------- internals

  static String _id(String value, String name) {
    if (!_objectId.hasMatch(value)) {
      throw ArgumentError.value(
        name,
        name,
        'must be 24 hexadecimal characters',
      );
    }
    return value;
  }

  static Map<String, String> _pageQuery(
    int? limit,
    int max,
    DateTime? updatedSince,
    String? cursor,
  ) {
    if (limit != null && (limit < 1 || limit > max)) {
      throw ArgumentError.value(limit, 'limit', 'must be between 1 and $max');
    }
    return {
      'limit': ?limit?.toString(),
      'cursor': ?cursor,
      'updatedSince': ?isoMillisOrNull(updatedSince),
    };
  }

  Future<StorePage<T>> _list<T>(
    List<String> segments,
    Map<String, String> query,
    T Function(Json item) build,
  ) async => _client._page(
    await _client._get([..._path, ...segments], query: query),
    build,
  );

  Future<StoreVersioned<T>> _getOne<T>(
    List<String> segments,
    T Function(Json data) build,
  ) async => _versioned(await _client._get([..._path, ...segments]), build);

  /// The write headers, checked before anything is sent. Values are never
  /// echoed in the error.
  static Map<String, String> _headers(
    String operatorId, {
    String? idempotencyKey,
    String? ifMatch,
  }) {
    if (!_objectId.hasMatch(operatorId)) {
      throw ArgumentError.value(
        'operatorId',
        'operatorId',
        'must be 24 hexadecimal characters',
      );
    }
    if (idempotencyKey != null && !_uuid.hasMatch(idempotencyKey)) {
      throw ArgumentError.value(
        'idempotencyKey',
        'idempotencyKey',
        'must be a UUID (see newIdempotencyKey)',
      );
    }
    if (ifMatch != null && !_strongTag.hasMatch(ifMatch)) {
      throw ArgumentError.value(
        'ifMatch',
        'ifMatch',
        'must be a strong entity tag, as read from the ETag',
      );
    }
    return {
      'x-operator-id': operatorId,
      'idempotency-key': ?idempotencyKey,
      'if-match': ?ifMatch,
    };
  }

  /// [body] without the fields a store does not write; an [ArgumentError]
  /// naming the field (never its value) if one is there, or if the map cannot
  /// be written as JSON.
  static Json? _checked(Json? body, Set<String> forbidden) {
    if (body == null) return null;
    for (final key in forbidden) {
      if (body.containsKey(key)) {
        throw ArgumentError.value(
          key,
          'body',
          'a store must not send "$key" (doc/Store-API.md §4.9)',
        );
      }
    }
    try {
      jsonEncode(body);
    } on JsonUnsupportedObjectError {
      throw ArgumentError.value(
        'body',
        'body',
        'must contain only JSON values (maps, lists, text, numbers, booleans, null)',
      );
    }
    return body;
  }

  Future<StoreCreated<T>> _create<T>(
    List<String> segments,
    Json? body,
    Set<String> forbidden,
    String operatorId,
    String idempotencyKey,
    T Function(Json data) build,
  ) async {
    final headers = _headers(operatorId, idempotencyKey: idempotencyKey);
    final checked = _checked(body, forbidden);
    final response = await _client._send(
      'POST',
      _client._url([..._path, ...segments]),
      body: checked,
      headers: headers,
    );
    final created = _versioned(response, build);
    final id = _locationId(response, segments.first);
    return StoreCreated(created.value, created.etag, id);
  }

  Future<StoreVersioned<T>> _update<T>(
    List<String> segments,
    Json patch,
    Set<String> forbidden,
    String operatorId,
    String ifMatch,
    T Function(Json data) build,
  ) async {
    final headers = _headers(operatorId, ifMatch: ifMatch);
    final checked = _checked(patch, forbidden);
    return _versioned(
      await _client._send(
        'PATCH',
        _client._url([..._path, ...segments]),
        body: checked,
        headers: headers,
      ),
      build,
    );
  }

  Future<StoreVersioned<T>> _action<T>(
    List<String> segments,
    String operatorId,
    String ifMatch,
    T Function(Json data) build,
  ) async {
    final headers = _headers(operatorId, ifMatch: ifMatch);
    return _versioned(
      await _client._send(
        'POST',
        _client._url([..._path, ...segments]),
        headers: headers,
      ),
      build,
    );
  }

  Future<void> _delete(List<String> segments, String operatorId) async {
    final headers = _headers(operatorId);
    await _client._send(
      'DELETE',
      _client._url([..._path, ...segments]),
      headers: headers,
    );
  }

  /// The item of `data` with its strong `ETag`; a response without a usable
  /// tag is a [StoreUnexpectedResponseException] (the next write could not be
  /// guarded).
  StoreVersioned<T> _versioned<T>(
    StoreResponse response,
    T Function(Json data) build,
  ) {
    final value = _client._data(response, build);
    return StoreVersioned(value, _strongEtag(response));
  }

  /// The strong `ETag` of [response]; [StoreUnexpectedResponseException] when
  /// it has none.
  String _strongEtag(StoreResponse response) {
    final etag = response.etag;
    if (etag == null || !_strongTag.hasMatch(etag)) {
      throw StoreUnexpectedResponseException(
        message: 'The response has no strong ETag',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    return etag;
  }

  /// The path segments of the `Location` of a creation; an absolute URL must
  /// be on the host of the client. [StoreUnexpectedResponseException] when
  /// there is no usable one.
  List<String> _locationSegments(StoreResponse response) {
    final uri = Uri.tryParse(response.location ?? '');
    final sameHost =
        uri != null &&
        (!uri.hasAuthority ||
            (uri.host == _client._baseUri.host &&
                uri.port == _client._baseUri.port));
    if (!sameHost) throw _badLocation(response);
    return uri.pathSegments;
  }

  StoreUnexpectedResponseException _badLocation(StoreResponse response) =>
      StoreUnexpectedResponseException(
        message: 'The response has no usable Location',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );

  /// The id of the `Location` of a creation: the path must end with
  /// `/<collection>/<24 hex id>` and an absolute URL must be on the host of the
  /// client.
  String _locationId(StoreResponse response, String collection) {
    final segments = _locationSegments(response);
    if (segments.length < 2 ||
        segments[segments.length - 2] != collection ||
        !_objectId.hasMatch(segments.last)) {
      throw _badLocation(response);
    }
    return segments.last;
  }
}
