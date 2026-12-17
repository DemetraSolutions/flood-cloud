part of 'client.dart';

/// The sales calls of the store (`doc/Store-API.md` §4.11), reached as
/// `client.sales`.
///
/// The store sends the sales its tills made (even **days later**, after being
/// offline), amends them, registers refunds and cancellations and deletes the
/// quotes it reworks. The point of sale is always the one of the key: a sale of
/// another point of sale does not exist ([StoreNotFoundException]).
///
/// **The cloud never refuses a sale for a business rule** (a card that is not
/// active, a missing product, totals that do not match): it stores it and
/// records an anomaly the administrators see. Only a malformed body is
/// [StoreValidationException]; a key that is not valid, a body too large and the
/// rate limit are the other refusals.
///
/// **Idempotency is the natural key**, not an `Idempotency-Key` (a till offline
/// for days cannot keep one): the sale is its `timestampId` **in the point of
/// sale**, a refund its own `timestampId`, a cancellation the state of the
/// sale. **Sending the same operation again is always safe**: the answer is
/// `created: false` (`200`) with the outcome of the first and nothing is
/// written twice. There is no `X-Operator-Id` either: the operator travels in
/// the body (`operatorId`, 24 hexadecimal characters or `null`) and the cloud
/// never refuses the sale for it.
///
/// **Writes are never retried** by the library: the application keeps the
/// operation in its outbox and repeats it (see the README). `ifMatch` is
/// **optional** on amendment, refund, cancellation and deletion: with the
/// `ETag` read last the cloud answers [StorePreconditionFailedException] if
/// the sale changed; without it the last write wins. At most 600 writes a
/// minute per key ([StoreRateLimitedException]: wait `retryAfter` and send the
/// same request again); the creation of an invoice has its own budget of 60 a
/// minute.
///
/// **Bodies are plain [Json]** (the shape of the doc example). Only what is
/// cheap and certain is checked before the request (the `timestampId` format,
/// `receiptType`, the number of lines, `date`, `operatorId`): an invalid value
/// throws [ArgumentError] naming the parameter, never its value, and nothing is
/// sent. Everything else is judged by the cloud ([StoreValidationException]
/// with the paths of the fields). A [DateTime] in `date`, `checkoutStartedAt`
/// or `fiscalReceiptInfo.date` is sent in UTC at the millisecond; a text is
/// sent as it is. The product object of each line is the till's own and is
/// sent whole.
///
/// **Personal data.** Sales point to customers, loyalty cards and lottery codes:
/// the library puts none in an error message or `toString`.
final class StoreSales {
  StoreSales._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'sales'];

  /// Most entries (lines, modifiers, selections of menus) of a sale.
  static const _maxEntries = 500;

  /// Most results of a search.
  static const _maxSearchLimit = 10;

  /// Largest JSON body the cloud takes for a sale (1 MiB).
  static const _maxBodyBytes = 1048576;

  static final RegExp _onlyDots = RegExp(r'^\.+$');

  static final RegExp _timestampId = RegExp(r'^[A-Za-z0-9._:-]{1,64}$');

  StoreCatalog get _shared => _client.catalog;

  /// Sends a sale the till made (§4.11).
  ///
  /// [sale] is the body of the doc example: `timestampId`, `date`,
  /// `receiptType` (one of [StoreReceiptTypes]) and `products` (1 to 500 lines
  /// plus modifiers and selections of menus, **at most 500 in all**) are
  /// checked here; the rest (`totals`, `payments`, `customer`,
  /// `fidelityCardCode`, `invoice`, `unpaidSaleIds`...) by the cloud. A
  /// `receiptType` of `invoice` makes the cloud create and number the invoice
  /// (`receipt.invoice`).
  ///
  /// Returns [StoreSaleRecorded] (`created` for a new sale, `existed` for the
  /// same `timestampId` of this point of sale: nothing was written) or
  /// [StoreSaleTombstone] (the key of a quote that was deleted: nothing was
  /// made, treat it as handled). **Repeat it with the same body after any lost
  /// answer**: the natural key makes it safe. A response without a strong
  /// `ETag`, or whose `Location` is not `/sales/<id>` of this sale, throws
  /// [StoreUnexpectedResponseException] but the sale may be stored: send it
  /// again.
  Future<StoreSaleCreation> createSale(Json sale) async {
    final body = _saleBody(sale);
    final sentKey = body['timestampId'] as String;
    final response = await _client._send(
      'POST',
      _client._url(_path),
      body: body,
    );
    _expectStatus(response, const {200, 201});
    final outcome = _client._data<Object>(response, (data) {
      if (response.statusCode == 200 && data['status'] == 'deleted') {
        final saleId = reqString(data, 'saleId');
        if (!StoreCatalog._objectId.hasMatch(saleId) ||
            reqString(data, 'timestampId') != sentKey) {
          throw const FormatException('the tombstone is not of this sale');
        }
        return StoreSaleTombstone(saleId: saleId, timestampId: sentKey);
      }
      return StoreSaleReceipt.fromJson(data);
    });
    return outcome is StoreSaleTombstone
        ? outcome
        : _recorded(response, outcome as StoreSaleReceipt, sentKey);
  }

  /// Searches the sales of the point of sale (§4.11), newest first. **Exactly
  /// one kind of search**:
  ///
  /// - [timestampId] alone;
  /// - [receiptNumber] and/or [reportNumber] (whole numbers, 0 to
  ///   1,000,000,000), with [serialNumber] (1 to 64 characters) when the
  ///   numbers repeat between printers: the sale to refund or cancel;
  /// - [contactId] alone: the last purchases of a customer.
  ///
  /// [limit] 1 to 10 (cloud default 10). The cloud has no next page: the page
  /// info always has `next` `null`. Anything else throws [ArgumentError] and
  /// nothing is sent. **Never log the values searched.**
  Future<StorePage<StoreSale>> searchSales({
    String? timestampId,
    int? receiptNumber,
    int? reportNumber,
    String? serialNumber,
    String? contactId,
    int? limit,
  }) async => _search(
    _searchQuery(
      timestampId,
      receiptNumber,
      reportNumber,
      serialNumber,
      contactId,
      limit,
    ),
  );

  /// The sales that match a search, as a stream (see [searchSales]; the cloud
  /// returns a single page).
  Stream<StoreSale> searchSalesStream({
    String? timestampId,
    int? receiptNumber,
    int? reportNumber,
    String? serialNumber,
    String? contactId,
    int? limit,
  }) {
    final query = _searchQuery(
      timestampId,
      receiptNumber,
      reportNumber,
      serialNumber,
      contactId,
      limit,
    );
    return Stream.fromFuture(_search(query)).expand((page) => page.items);
  }

  /// One sale with the `ETag` to use as `ifMatch`. [StoreNotFoundException] if
  /// it is not of this point of sale.
  Future<StoreVersioned<StoreSale>> getSale(String saleId) async {
    final id = StoreCatalog._id(saleId, 'saleId');
    return _shared._versioned(
      await _client._get([..._path, id]),
      StoreSale.fromJson,
    );
  }

  /// Amends a sale with a merge patch (§4.11): [patch] may hold `operatorId`,
  /// `payments` (an amount that is not sent stays), `customer` (`{contactId}`
  /// or `null`), `fidelityCardCode` (or `null`), `fiscalReceiptInfo` (replaces
  /// all: this is how the number of the receipt is sent after the sale) and
  /// `lotteryCode`. **Lines and totals never change**: a refund or a
  /// cancellation corrects them. An empty patch, or another property, is
  /// refused (here an empty patch; the cloud for the rest).
  ///
  /// Changing the card, the customer or the credit used reconciles the
  /// loyalty. Sending the same patch again writes nothing and gives the same
  /// `ETag`. [ifMatch] is optional.
  Future<StoreVersioned<StoreSale>> updateSale(
    String saleId,
    Json patch, {
    String? ifMatch,
  }) async {
    final id = StoreCatalog._id(saleId, 'saleId');
    final headers = _headers(ifMatch);
    final body = _normalized(patch);
    if (body.isEmpty) {
      throw ArgumentError.value(
        'patch',
        'patch',
        'must hold at least one property',
      );
    }
    _operator(body);
    return _shared._versioned(
      await _client._send(
        'PATCH',
        _client._url([..._path, id]),
        body: body,
        headers: headers,
      ),
      StoreSale.fromJson,
    );
  }

  /// Registers a refund (§4.11). [refund] has `timestampId` (the key of the
  /// refund), `date`, `products` (1 to 500 of `{index, quantity}`, with
  /// `productId` facultative: `index` is the **position** of the line, read
  /// from `StoreSaleLine.index`), and facultatively `operatorId`, `value`
  /// (`{taxable, tax, total}`, else the cloud computes it) and
  /// `fiscalReceiptInfo`. Each `products` element may carry `serials` (the
  /// serial numbers returned, at most as many as the quantity, none that is
  /// not on the line; required when the line still has more serial numbers than
  /// the quantity returned: `422` `serialsRequired`, `serialsNotInLine`,
  /// `serialQuantity`). A refund is partial and repeatable, each with its own
  /// `timestampId`; a quantity above what was sold is an anomaly, not a
  /// refusal. More than 200 refunds and cancellations on a sale is
  /// [StoreConflictException] (`refund`/`refundsLimit`).
  ///
  /// `Location` must be `/sales/<saleId>/refunds/<timestampId>` of this call;
  /// [ifMatch] is optional.
  Future<StoreSaleRefundResult> refundSale(
    String saleId,
    Json refund, {
    String? ifMatch,
  }) async {
    final id = StoreCatalog._id(saleId, 'saleId');
    final headers = _headers(ifMatch);
    final body = _normalized(refund);
    final key = _key(body['timestampId']);
    _requireDate(body);
    _requireList(body, 'products');
    _operator(body);
    final response = await _client._send(
      'POST',
      _client._url([..._path, id, 'refunds']),
      body: body,
      headers: headers,
    );
    _expectStatus(response, const {200, 201});
    final data = _client._data<(StoreSale, StoreSaleRefund)>(response, (data) {
      final sale = StoreSale.fromJson(asJson(data['sale'], 'sale'));
      final done = StoreSaleRefund.fromJson(asJson(data['refund'], 'refund'));
      return (sale, done);
    });
    final segments = _shared._locationSegments(response);
    final at = segments.length;
    if (at < 4 ||
        segments[at - 4] != 'sales' ||
        segments[at - 3].toLowerCase() != id.toLowerCase() ||
        segments[at - 2] != 'refunds' ||
        segments.last != key) {
      throw _shared._badLocation(response);
    }
    return StoreSaleRefundResult(
      created: response.statusCode == 201,
      sale: data.$1,
      refund: data.$2,
      etag: _shared._strongEtag(response),
      timestampId: key,
    );
  }

  /// Cancels a sale (§4.11): [cancellation] has `date` and facultatively
  /// `operatorId` and `fiscalReceiptInfo`. The state becomes `canceled`; the
  /// warehouse goes back as before the sale and the loyalty is reversed in
  /// full. **Idempotent by state**: on a sale already canceled the answer is
  /// `created: false` and nothing is written. [ifMatch] is optional.
  Future<StoreSaleCancellationResult> cancelSale(
    String saleId,
    Json cancellation, {
    String? ifMatch,
  }) async {
    final id = StoreCatalog._id(saleId, 'saleId');
    final headers = _headers(ifMatch);
    final body = _normalized(cancellation);
    _requireDate(body);
    _operator(body);
    final response = await _client._send(
      'POST',
      _client._url([..._path, id, 'cancellation']),
      body: body,
      headers: headers,
    );
    _expectStatus(response, const {200, 201});
    final sale = _client._data(response, StoreSale.fromJson);
    final segments = _shared._locationSegments(response);
    final at = segments.length;
    if (at < 3 ||
        segments[at - 3] != 'sales' ||
        segments[at - 2].toLowerCase() != id.toLowerCase() ||
        segments.last != 'cancellation') {
      throw _shared._badLocation(response);
    }
    return StoreSaleCancellationResult(
      created: response.statusCode == 201,
      sale: sale,
      etag: _shared._strongEtag(response),
    );
  }

  /// Deletes a sale that is **not fiscal**: the quote the till reworks (§4.11).
  /// Warehouse and loyalty are reversed completely and the sale is gone for
  /// good (`204`). A fiscal sale, one with a receipt number, one in a summary
  /// invoice and any `invoice` is [StoreConflictException]: cancel it instead.
  /// The till gives the reworked sale a **new** `timestampId`. [ifMatch] is
  /// optional.
  Future<void> deleteSale(String saleId, {String? ifMatch}) async {
    final id = StoreCatalog._id(saleId, 'saleId');
    final headers = _headers(ifMatch);
    await _client._send(
      'DELETE',
      _client._url([..._path, id]),
      headers: headers,
    );
  }

  // --------------------------------------------------------------- internals

  Future<StorePage<StoreSale>> _search(Map<String, String> query) async =>
      _client._page(
        await _client._get(_path, query: query),
        StoreSale.fromJson,
      );

  StoreSaleCreation _recorded(
    StoreResponse response,
    StoreSaleReceipt receipt,
    String sentKey,
  ) {
    if (receipt.timestampId != sentKey) throw _shared._badLocation(response);
    final etag = _shared._strongEtag(response);
    final id = _shared._locationId(response, 'sales');
    if (id.toLowerCase() != receipt.id.toLowerCase()) {
      throw _shared._badLocation(response);
    }
    return StoreSaleRecorded(
      created: response.statusCode == 201,
      receipt: receipt,
      etag: etag,
      id: id,
    );
  }

  /// Only `200` and `201` carry the outcome of a creation.
  void _expectStatus(StoreResponse response, Set<int> accepted) {
    if (!accepted.contains(response.statusCode)) {
      throw StoreUnexpectedResponseException(
        message: 'Unexpected status ${response.statusCode}',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
  }

  static Map<String, String>? _headers(String? ifMatch) {
    if (ifMatch == null) return null;
    if (!StoreCatalog._strongTag.hasMatch(ifMatch)) {
      throw ArgumentError.value(
        'ifMatch',
        'ifMatch',
        'must be a strong entity tag, as read from the ETag',
      );
    }
    return {'if-match': ifMatch};
  }

  /// The body as JSON-safe values, with the dates the till may hold as
  /// [DateTime] written at the millisecond in UTC.
  static Json _normalized(Json body) {
    final fiscal = body['fiscalReceiptInfo'];
    final checked = StoreCatalog._checked({
      ...body,
      for (final key in const ['date', 'checkoutStartedAt'])
        if (body[key] is DateTime) key: isoMillis(body[key] as DateTime),
      if (fiscal is Map<String, Object?> && fiscal['date'] is DateTime)
        'fiscalReceiptInfo': {
          ...fiscal,
          'date': isoMillis(fiscal['date'] as DateTime),
        },
    }, const {})!;
    final text = jsonEncode(checked);
    if (utf8.encode(text).length > _maxBodyBytes) {
      throw ArgumentError.value(
        'body',
        'body',
        'must not exceed $_maxBodyBytes bytes of JSON',
      );
    }
    // A deep copy: what is validated is exactly what is sent, whatever the
    // caller does to its own map meanwhile.
    return jsonDecode(text) as Json;
  }

  static Json _saleBody(Json sale) {
    final body = _normalized(sale);
    _key(body['timestampId']);
    _requireDate(body);
    final type = body['receiptType'];
    if (type is! String || !StoreReceiptTypes.values.contains(type)) {
      throw ArgumentError.value(
        'receiptType',
        'sale',
        'must be one of ${StoreReceiptTypes.values.join(', ')}',
      );
    }
    final products = _requireList(body, 'products');
    if (products.any((p) => p is! Map<String, Object?>) ||
        _entries(products) > _maxEntries) {
      throw ArgumentError.value(
        'products',
        'sale',
        'must be lines that are objects, with at most $_maxEntries entries '
            'counting modifiers and menu selections',
      );
    }
    _operator(body);
    return body;
  }

  /// Entries of the lines as the cloud counts them: each line, the modifiers
  /// of `selectedVariants` (`plus`, `minus`, `info`) and the products of
  /// `modularBundleSelected`.
  static int _entries(List<Object?> products) {
    int size(Object? holder, List<String> keys) {
      if (holder is! Map<String, Object?>) return 0;
      var count = 0;
      for (final key in keys) {
        final list = holder[key];
        if (list is List<Object?>) count += list.length;
      }
      return count;
    }

    var total = 0;
    for (final product in products) {
      final line = product as Map<String, Object?>;
      total +=
          1 +
          size(line['selectedVariants'], const ['plus', 'minus', 'info']) +
          size(line['modularBundleSelected'], const ['products']);
    }
    return total;
  }

  static bool _validKey(String value) =>
      _timestampId.hasMatch(value) && !_onlyDots.hasMatch(value);

  static String _key(Object? value) {
    if (value is! String || !_validKey(value)) {
      throw ArgumentError.value(
        'timestampId',
        'body',
        'must have 1 to 64 characters of A-Z a-z 0-9 . _ : -, '
            'not only dots',
      );
    }
    return value;
  }

  static void _requireDate(Json body) {
    final date = body['date'];
    if (date is! String || date.isEmpty) {
      throw ArgumentError.value(
        'date',
        'body',
        'must be a DateTime or an ISO 8601 text',
      );
    }
  }

  static List<Object?> _requireList(Json body, String name) {
    final list = body[name];
    if (list is! List<Object?> || list.isEmpty || list.length > _maxEntries) {
      throw ArgumentError.value(
        name,
        'body',
        'must be a list of 1 to $_maxEntries elements',
      );
    }
    return list;
  }

  static void _operator(Json body) {
    if (!body.containsKey('operatorId')) return;
    final operator = body['operatorId'];
    if (operator != null &&
        (operator is! String || !StoreCatalog._objectId.hasMatch(operator))) {
      throw ArgumentError.value(
        'operatorId',
        'body',
        'must be null or 24 hexadecimal characters',
      );
    }
  }

  static Map<String, String> _searchQuery(
    String? timestampId,
    int? receiptNumber,
    int? reportNumber,
    String? serialNumber,
    String? contactId,
    int? limit,
  ) {
    final numbers = receiptNumber != null || reportNumber != null;
    final kinds = [
      timestampId != null,
      numbers,
      contactId != null,
    ].where((chosen) => chosen).length;
    if (kinds != 1 || (serialNumber != null && !numbers)) {
      throw ArgumentError(
        'Give exactly one search: timestampId, receiptNumber and/or '
        'reportNumber (with serialNumber), or contactId',
      );
    }
    for (final (name, value) in [
      ('receiptNumber', receiptNumber),
      ('reportNumber', reportNumber),
    ]) {
      if (value != null && (value < 0 || value > 1000000000)) {
        throw ArgumentError.value(
          name,
          name,
          'must be a whole number from 0 to 1000000000',
        );
      }
    }
    if (serialNumber != null &&
        (serialNumber.trim().isEmpty || serialNumber.trim().length > 64)) {
      throw ArgumentError.value(
        'serialNumber',
        'serialNumber',
        'must have between 1 and 64 characters',
      );
    }
    if (timestampId != null && !_validKey(timestampId)) {
      throw ArgumentError.value(
        'timestampId',
        'timestampId',
        'must have 1 to 64 characters of A-Z a-z 0-9 . _ : -, '
            'not only dots',
      );
    }
    return {
      ...StoreCatalog._pageQuery(limit, _maxSearchLimit, null, null),
      'timestampId': ?timestampId,
      'receiptNumber': ?receiptNumber?.toString(),
      'reportNumber': ?reportNumber?.toString(),
      'serialNumber': ?serialNumber?.trim(),
      'contactId': ?contactId == null
          ? null
          : StoreCatalog._id(contactId, 'contactId'),
    };
  }
}
