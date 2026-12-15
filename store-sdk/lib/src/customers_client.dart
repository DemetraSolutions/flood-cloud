part of 'client.dart';

/// The contact, contact group and loyalty card calls of the store
/// (`doc/Store-API.md` §4.10), reached as `client.customers`.
///
/// Contacts, groups and cards belong to the **whole group**, not to the store's
/// place. **Reads** need only the store key. **Writes** also need the operator
/// at the till (`operatorId`, `X-Operator-Id`) with the write permission on
/// **contacts** (not on products): the cloud answers
/// [StoreOperatorNotAllowedException] otherwise, for any reason. The operator is
/// declared by the store, not authenticated by the cloud: **verify his PIN
/// before you send a write**. Writes share the limit of 120 a minute per key
/// with the catalog ([StoreRateLimitedException]).
///
/// **Personal data.** Contacts and card codes identify customers: never write
/// them (or a `q` search text) in logs. The library puts none of them in an
/// error message or `toString`, and rejects an invalid argument with an
/// [ArgumentError] that names the parameter, never its value.
///
/// **Writes are never retried** by the library, and **those that move value
/// need the operator's attention**:
///
/// - [createFidelityCard] (with a credit), [adjustFidelityCard] and
///   [adjustContactPoints] must carry an `idempotencyKey` made **once per
///   intended operation** ([newIdempotencyKey]) and kept until the answer is
///   known. After a lost answer (a [StoreNetworkException], a timeout, a `5xx`)
///   repeat the **same** call with the **same** key: the cloud applies it once.
///   **Never make a new key for the same operation.**
/// - For all three the cloud holds the key for 24 hours when the first request
///   never finished: the repeat answers [StoreConflictException] with
///   [StoreConflictException.isIdempotencyPending] and **nothing is applied**.
///   Do not retry and never make a new key: for a card read its movements
///   ([listFidelityCardMovements]); for a simple card of a contact (which has
///   no movements list) read the contact again ([getContact]) and compare the
///   points of the card, and only then decide with the operator.
/// - [StoreConflictException.isIdempotencyKeyReused] means that the key was
///   used with a **different** body: a bug of the application.
///
/// A creation whose response is unusable (no valid strong `ETag` or
/// `Location`) throws [StoreUnexpectedResponseException] but may already be
/// stored: repeat it with the same key.
///
/// **Amounts** (`initialBalance`, `balanceDelta`) are **decimal currency
/// units** with at most two decimals, validated before the request exactly as
/// the cloud does: `(value * 100).round() / 100 == value`. A computed value such
/// as `0.1 + 0.2` is rejected: round it first (`(x * 100).round() / 100`).
final class StoreCustomers {
  StoreCustomers._(this._client);

  final StoreClient _client;

  static const _path = ['store-context'];

  static const _contactSorts = {
    'displayName',
    'lastName',
    'companyName',
    'email',
    'updatedAt',
  };
  static const _groupSorts = {'name', 'updatedAt'};
  static const _cardSorts = {'code', 'createdAt', 'updatedAt'};

  /// Largest points or credit amount of a single operation, up or down.
  static const _maxAmount = 1000000;

  /// Most points collections or contacts a card request may name.
  static const _maxListed = 20;

  static final RegExp _safeId = RegExp(r'^[A-Za-z0-9_-]{1,64}$');
  static final RegExp _controlChars = RegExp(r'[\u0000-\u001F\u007F]');
  static final RegExp _onlyDots = RegExp(r'^\.+$');

  /// The shared write plumbing (strong `ETag`, `Location`) of the catalog.
  StoreCatalog get _shared => _client.catalog;

  // ---------------------------------------------------------------- contacts

  /// One page of contacts (§4.10), whole, without `warnings`.
  ///
  /// [limit] 1 to 50 (cloud default 25); [sort] one of `displayName` (the
  /// default), `lastName`, `companyName`, `email`, `updatedAt`, each also with a
  /// leading `-`; [q] a search text of 1 to 100 characters (inside names, exact
  /// for codes and e-mail); [kind] one of [StoreContactKinds]; [contactGroupId];
  /// [trashed]; [updatedSince] the contacts **changed from that instant on**,
  /// trashed ones included (`trashed: true`, to remove from the local copy).
  /// Invalid arguments throw [ArgumentError] and nothing is sent. **Never log
  /// [q].**
  Future<StorePage<StoreContact>> listContacts({
    int? limit,
    String? cursor,
    String? sort,
    String? q,
    String? kind,
    String? contactGroupId,
    bool? trashed,
    DateTime? updatedSince,
  }) async => _list(
    ['contacts'],
    _contactsQuery(
      limit,
      cursor,
      sort,
      q,
      kind,
      contactGroupId,
      trashed,
      updatedSince,
    ),
    StoreContact.fromJson,
  );

  /// Every contact that matches, page after page, read on demand (see
  /// [listContacts]). If the cloud answers with the cursor it was given the
  /// stream ends with [StoreUnexpectedResponseException].
  Stream<StoreContact> contacts({
    int? limit,
    String? sort,
    String? q,
    String? kind,
    String? contactGroupId,
    bool? trashed,
    DateTime? updatedSince,
  }) {
    final query = _contactsQuery(
      limit,
      null,
      sort,
      q,
      kind,
      contactGroupId,
      trashed,
      updatedSince,
    );
    return _pages(['contacts'], query, StoreContact.fromJson);
  }

  /// One contact with the `ETag` to use as `ifMatch` and its duplicate
  /// `warnings`. [StoreNotFoundException] if it is not of the group.
  Future<StoreVersioned<StoreContact>> getContact(String contactId) async =>
      _getOne([
        'contacts',
        StoreCatalog._id(contactId, 'contactId'),
      ], StoreContact.fromJson);

  /// Creates a contact (§4.10). [contact] is the body of the backoffice
  /// creation (at least `person.firstName` or `company.name`). Codes of
  /// loyalty cards go in `fidelityCards` as `[{'code': ...}]` (at most 20);
  /// their points are never written this way. `profilingOptOut: false` is an
  /// [ArgumentError] (a store can only set it to `true`). Returns the contact,
  /// its `ETag` and the id of `Location`. [StoreConflictException] with
  /// `account.email`/`account.phone` `taken` when the account is in use.
  Future<StoreCreated<StoreContact>> createContact(
    Json contact, {
    required String operatorId,
    required String idempotencyKey,
  }) async {
    final headers = StoreCatalog._headers(
      operatorId,
      idempotencyKey: idempotencyKey,
    );
    final body = _contactBody(contact);
    final response = await _client._send(
      'POST',
      _client._url([..._path, 'contacts']),
      body: body,
      headers: headers,
    );
    final created = _shared._versioned(response, StoreContact.fromJson);
    return StoreCreated(
      created.value,
      created.etag,
      _shared._locationId(response, 'contacts'),
    );
  }

  /// Changes a contact with a JSON Merge Patch (§4.10): [patch] holds only the
  /// fields to change, objects merge field by field, **lists are sent whole**
  /// (`fidelityCards` is the complete list of codes the contact must have: the
  /// missing ones are removed). [ifMatch] is the `etag` read last
  /// ([StorePreconditionFailedException] if the contact changed meanwhile);
  /// a contact in the trash answers [StoreConflictException].
  Future<StoreVersioned<StoreContact>> updateContact(
    String contactId,
    Json patch, {
    required String operatorId,
    required String ifMatch,
  }) async {
    final id = StoreCatalog._id(contactId, 'contactId');
    final headers = StoreCatalog._headers(operatorId, ifMatch: ifMatch);
    final body = _contactBody(patch);
    return _shared._versioned(
      await _client._send(
        'PATCH',
        _client._url([..._path, 'contacts', id]),
        body: body,
        headers: headers,
      ),
      StoreContact.fromJson,
    );
  }

  /// Moves a contact to the trash (§4.10). A store cannot restore or delete
  /// it. [StoreConflictException] if it is already in the trash. Returns the
  /// trashed contact; read it again for a new `ETag`.
  Future<StoreContact> trashContact(
    String contactId, {
    required String operatorId,
    required String ifMatch,
  }) async {
    final id = StoreCatalog._id(contactId, 'contactId');
    final headers = StoreCatalog._headers(operatorId, ifMatch: ifMatch);
    final response = await _client._send(
      'POST',
      _client._url([..._path, 'contacts', id, 'trash']),
      headers: headers,
    );
    return _client._data(response, StoreContact.fromJson);
  }

  /// Adds [delta] points to a **simple** card of a contact, or takes them away
  /// (§4.10). The `code` is the one of `StoreContactCard.code`; it travels as a
  /// single, encoded path segment, 1 to 64 characters without control
  /// characters and not made only of dots. [delta] is a whole number, not zero,
  /// up to 1,000,000 in absolute value; [reason] 1 to 200 characters.
  ///
  /// The code of an **advanced** card answers [StoreConflictException]
  /// (`code`/`advancedCard`): use [adjustFidelityCard]. Points never go below
  /// zero (`points`/`insufficient`).
  ///
  /// This operation **moves value**: read the class note on idempotency. Repeat
  /// it after a lost answer with the **same** [idempotencyKey]. Returns the
  /// card's points after the change.
  Future<StoreContactPoints> adjustContactPoints(
    String contactId,
    String code, {
    required int delta,
    String? reason,
    required String operatorId,
    required String idempotencyKey,
  }) async {
    final id = StoreCatalog._id(contactId, 'contactId');
    final segment = _cardCode(code, 'code', trimmed: false, allowPipe: true);
    if (delta == 0 || delta.abs() > _maxAmount) {
      throw ArgumentError.value(
        delta,
        'delta',
        'must be a whole number, not zero, at most $_maxAmount in absolute value',
      );
    }
    final why = _reason(reason);
    final headers = StoreCatalog._headers(
      operatorId,
      idempotencyKey: idempotencyKey,
    );
    final response = await _client._send(
      'POST',
      _client._url([
        ..._path,
        'contacts',
        id,
        'fidelity-cards',
        segment,
        'points-adjustments',
      ]),
      body: {'delta': delta, 'reason': ?why},
      headers: headers,
    );
    return _client._data(response, StoreContactPoints.fromJson);
  }

  // ---------------------------------------------------------- contact groups

  /// One page of groups of contacts (§4.10), read only.
  ///
  /// [limit] 1 to 100 (cloud default 50); [sort] `name` (the default) or
  /// `updatedAt`, each also with a leading `-`; [q] a text in the name, 1 to 64
  /// characters; [updatedSince] the groups changed from that instant on. A
  /// group deleted for good never appears: re-read the whole (short) list
  /// periodically.
  Future<StorePage<StoreContactGroup>> listContactGroups({
    int? limit,
    String? cursor,
    String? sort,
    String? q,
    DateTime? updatedSince,
  }) async => _list(
    ['contact-groups'],
    _groupsQuery(limit, cursor, sort, q, updatedSince),
    StoreContactGroup.fromJson,
  );

  /// Every group of contacts that matches, page after page (see
  /// [listContactGroups]).
  Stream<StoreContactGroup> contactGroups({
    int? limit,
    String? sort,
    String? q,
    DateTime? updatedSince,
  }) => _pages(
    ['contact-groups'],
    _groupsQuery(limit, null, sort, q, updatedSince),
    StoreContactGroup.fromJson,
  );

  // ---------------------------------------------------------- loyalty cards

  /// One page of advanced loyalty cards (§4.10), whole.
  ///
  /// [limit] 1 to 100 (cloud default 50); [sort] `code` (the default),
  /// `createdAt` or `updatedAt`, each also with a leading `-`; [code] the
  /// **exact** code (case counts, spaces around it are ignored; 1 to 64
  /// characters without `|`, control characters, or only dots): the till's
  /// lookup; [cardTypeId]; [enabled]; [updatedSince] cards **created or
  /// changed in type or state** from that instant. **A balance or points change
  /// does not move `updatedAt`**: see the README before caching cards.
  /// **Never log [code].**
  Future<StorePage<StoreFidelityCard>> listFidelityCards({
    int? limit,
    String? cursor,
    String? sort,
    String? code,
    String? cardTypeId,
    bool? enabled,
    DateTime? updatedSince,
  }) async => _list(
    ['fidelity-cards'],
    _cardsQuery(limit, cursor, sort, code, cardTypeId, enabled, updatedSince),
    StoreFidelityCard.fromJson,
  );

  /// Every card that matches, page after page (see [listFidelityCards]).
  Stream<StoreFidelityCard> fidelityCards({
    int? limit,
    String? sort,
    String? code,
    String? cardTypeId,
    bool? enabled,
    DateTime? updatedSince,
  }) => _pages(
    ['fidelity-cards'],
    _cardsQuery(limit, null, sort, code, cardTypeId, enabled, updatedSince),
    StoreFidelityCard.fromJson,
  );

  /// One card with the `ETag` to use as `ifMatch`. The tag does not change with
  /// credit and points. [StoreNotFoundException] if it is not of the group.
  Future<StoreVersioned<StoreFidelityCard>> getFidelityCard(
    String cardId,
  ) async => _getOne([
    'fidelity-cards',
    StoreCatalog._id(cardId, 'cardId'),
  ], StoreFidelityCard.fromJson);

  /// One page of the movements of a card, newest first (§4.10). [limit] 1 to
  /// 100 (cloud default 50). Use it to see what happened to a card, in
  /// particular after a [StoreConflictException.isIdempotencyPending].
  Future<StorePage<StoreFidelityMovement>> listFidelityCardMovements(
    String cardId, {
    int? limit,
    String? cursor,
  }) async => _list(
    ['fidelity-cards', StoreCatalog._id(cardId, 'cardId'), 'movements'],
    StoreCatalog._pageQuery(limit, 100, null, cursor),
    StoreFidelityMovement.fromJson,
  );

  /// Every movement of a card, page after page (see
  /// [listFidelityCardMovements]).
  Stream<StoreFidelityMovement> fidelityCardMovements(
    String cardId, {
    int? limit,
  }) => _pages(
    ['fidelity-cards', StoreCatalog._id(cardId, 'cardId'), 'movements'],
    StoreCatalog._pageQuery(limit, 100, null, null),
    StoreFidelityMovement.fromJson,
  );

  /// Creates an advanced card (§4.10). [code] 1 to 64 characters without `|`
  /// (new in the group: `code`/`taken` otherwise); [cardTypeId]; [enabled]
  /// (true when omitted); [initialBalance] 0.01 to 1,000,000 with two
  /// decimals, only with a prepaid type; [initialPoints] collection id to
  /// points (1 to 1,000,000, at most 20 collections of the type); [contactIds]
  /// the contacts that receive the code (at most 20, a missing or trashed one
  /// is [StoreValidationException]). Credit and points are `manually`
  /// movements by the operator.
  ///
  /// With an [initialBalance] or [initialPoints] this **moves value**: read
  /// the class note on idempotency. Returns the card, its `ETag` and the id of
  /// `Location`.
  Future<StoreCreated<StoreFidelityCard>> createFidelityCard({
    required String code,
    required String cardTypeId,
    bool? enabled,
    num? initialBalance,
    Map<String, int>? initialPoints,
    List<String>? contactIds,
    required String operatorId,
    required String idempotencyKey,
  }) async {
    final headers = StoreCatalog._headers(
      operatorId,
      idempotencyKey: idempotencyKey,
    );
    final body = {
      'code': _cardCode(code, 'code', trimmed: true, allowPipe: false),
      'cardTypeId': _safeIdValue(cardTypeId, 'cardTypeId'),
      'enabled': ?enabled,
      'initialBalance': ?_money(
        initialBalance,
        'initialBalance',
        min: 0.01,
        nonZero: false,
      ),
      'initialPoints': ?_points(
        initialPoints,
        'initialPoints',
        delta: false,
        atLeastOne: false,
      ),
      'contactIds': ?_contactIds(contactIds),
    };
    final response = await _client._send(
      'POST',
      _client._url([..._path, 'fidelity-cards']),
      body: body,
      headers: headers,
    );
    final created = _shared._versioned(response, StoreFidelityCard.fromJson);
    return StoreCreated(
      created.value,
      created.etag,
      _shared._locationId(response, 'fidelity-cards'),
    );
  }

  /// Changes the type and/or the state of a card (§4.10); the code never
  /// changes. At least one of [cardTypeId] and [enabled]. [ifMatch] is the
  /// `etag` read last. Moving a card with credit to a non-prepaid type is
  /// [StoreConflictException] (`balance`/`notEmpty`): zero the credit first
  /// with [adjustFidelityCard].
  Future<StoreVersioned<StoreFidelityCard>> updateFidelityCard(
    String cardId, {
    String? cardTypeId,
    bool? enabled,
    required String operatorId,
    required String ifMatch,
  }) async {
    final id = StoreCatalog._id(cardId, 'cardId');
    final headers = StoreCatalog._headers(operatorId, ifMatch: ifMatch);
    if (cardTypeId == null && enabled == null) {
      throw ArgumentError('Give cardTypeId, enabled or both');
    }
    final body = {
      'cardTypeId': ?cardTypeId == null
          ? null
          : _safeIdValue(cardTypeId, 'cardTypeId'),
      'enabled': ?enabled,
    };
    return _shared._versioned(
      await _client._send(
        'PATCH',
        _client._url([..._path, 'fidelity-cards', id]),
        body: body,
        headers: headers,
      ),
      StoreFidelityCard.fromJson,
    );
  }

  /// Adds or takes away credit and/or points of a card (§4.10), atomically:
  /// [balanceDelta] a non-zero amount with two decimals, at most 1,000,000 in
  /// absolute value (only with a prepaid type); [pointsDeltas] collection id to
  /// a non-zero whole number (at most 20, of the card type); at least one of the
  /// two; [reason] 1 to 200 characters. Credit and points never go below zero
  /// (`balance`/`insufficient` or `points.<collectionId>`/`insufficient`).
  ///
  /// This **moves money**: read the class note on idempotency. Returns the
  /// card with the balances **after** the adjustment (use them, not a stored
  /// copy).
  Future<StoreFidelityCard> adjustFidelityCard(
    String cardId, {
    num? balanceDelta,
    Map<String, int>? pointsDeltas,
    String? reason,
    required String operatorId,
    required String idempotencyKey,
  }) async {
    final id = StoreCatalog._id(cardId, 'cardId');
    final headers = StoreCatalog._headers(
      operatorId,
      idempotencyKey: idempotencyKey,
    );
    final amount = _money(
      balanceDelta,
      'balanceDelta',
      min: -_maxAmount,
      nonZero: true,
    );
    final deltas = _points(
      pointsDeltas,
      'pointsDeltas',
      delta: true,
      atLeastOne: true,
    );
    if (amount == null && deltas == null) {
      throw ArgumentError('Give balanceDelta, pointsDeltas or both');
    }
    final why = _reason(reason);
    final response = await _client._send(
      'POST',
      _client._url([..._path, 'fidelity-cards', id, 'adjustments']),
      body: {'balanceDelta': ?amount, 'pointsDeltas': ?deltas, 'reason': ?why},
      headers: headers,
    );
    return _client._data(response, StoreFidelityCard.fromJson);
  }

  // --------------------------------------------------------------- internals

  static Map<String, String> _contactsQuery(
    int? limit,
    String? cursor,
    String? sort,
    String? q,
    String? kind,
    String? contactGroupId,
    bool? trashed,
    DateTime? updatedSince,
  ) {
    if (kind != null && !StoreContactKinds.values.contains(kind)) {
      throw ArgumentError.value(
        'kind',
        'kind',
        'must be one of ${StoreContactKinds.values.join(', ')}',
      );
    }
    return {
      ...StoreCatalog._pageQuery(limit, 50, updatedSince, cursor),
      'sort': ?_sort(sort, _contactSorts),
      'q': ?_search(q, 100),
      'kind': ?kind,
      'contactGroupId': ?contactGroupId == null
          ? null
          : StoreCatalog._id(contactGroupId, 'contactGroupId'),
      'trashed': ?trashed?.toString(),
    };
  }

  static Map<String, String> _groupsQuery(
    int? limit,
    String? cursor,
    String? sort,
    String? q,
    DateTime? updatedSince,
  ) => {
    ...StoreCatalog._pageQuery(limit, 100, updatedSince, cursor),
    'sort': ?_sort(sort, _groupSorts),
    'q': ?_search(q, 64),
  };

  static Map<String, String> _cardsQuery(
    int? limit,
    String? cursor,
    String? sort,
    String? code,
    String? cardTypeId,
    bool? enabled,
    DateTime? updatedSince,
  ) => {
    ...StoreCatalog._pageQuery(limit, 100, updatedSince, cursor),
    'sort': ?_sort(sort, _cardSorts),
    'code': ?code == null
        ? null
        : _cardCode(code, 'code', trimmed: true, allowPipe: false),
    'cardTypeId': ?cardTypeId == null
        ? null
        : _safeIdValue(cardTypeId, 'cardTypeId'),
    'enabled': ?enabled?.toString(),
  };

  /// [sort] when it is one of [allowed], optionally with a leading `-`.
  static String? _sort(String? sort, Set<String> allowed) {
    if (sort == null) return null;
    final name = sort.startsWith('-') ? sort.substring(1) : sort;
    if (!allowed.contains(name)) {
      throw ArgumentError.value(
        'sort',
        'sort',
        'must be one of ${allowed.join(', ')}, optionally with a leading "-"',
      );
    }
    return sort;
  }

  /// A search text of 1 to [max] characters once trimmed; never echoed.
  static String? _search(String? q, int max) {
    if (q == null) return null;
    final length = q.trim().length;
    if (length < 1 || length > max) {
      throw ArgumentError.value(
        'q',
        'q',
        'must have between 1 and $max characters',
      );
    }
    return q;
  }

  static String _safeIdValue(String value, String name) {
    if (!_safeId.hasMatch(value)) {
      throw ArgumentError.value(
        name,
        name,
        'must be 1 to 64 characters of letters, digits, "_" and "-"',
      );
    }
    return value;
  }

  /// A card code: 1 to 64 characters, no control characters, not only dots.
  /// In a body or query ([trimmed], read after trimming as the cloud does) it
  /// has no `|` either; in a path it is used as stored, so a legacy code with
  /// `|` can still be reached.
  static String _cardCode(
    String code,
    String name, {
    required bool trimmed,
    required bool allowPipe,
  }) {
    final value = trimmed ? code.trim() : code;
    if (value.isEmpty ||
        value.length > 64 ||
        _controlChars.hasMatch(value) ||
        _onlyDots.hasMatch(value) ||
        (!allowPipe && value.contains('|'))) {
      throw ArgumentError.value(
        name,
        name,
        'must have 1 to 64 characters, no control characters, '
        'not only dots${allowPipe ? '' : ' and no "|"'}',
      );
    }
    return code;
  }

  static String? _reason(String? reason) {
    if (reason == null) return null;
    final value = reason.trim();
    if (value.isEmpty || value.length > 200 || _controlChars.hasMatch(value)) {
      throw ArgumentError.value(
        'reason',
        'reason',
        'must have 1 to 200 characters and no control characters',
      );
    }
    return reason;
  }

  /// An amount in currency units with at most two decimals, checked as the
  /// cloud does (`(v * 100).round() / 100 == v`): [min] to 1,000,000, and
  /// not zero when [nonZero].
  static num? _money(
    num? value,
    String name, {
    required num min,
    required bool nonZero,
  }) {
    if (value == null) return null;
    final rounded = value.isFinite ? (value * 100).round() / 100 : null;
    if (rounded != value ||
        value < min ||
        value > _maxAmount ||
        (nonZero && value == 0)) {
      throw ArgumentError.value(
        name,
        name,
        'must be ${nonZero ? 'non-zero, ' : ''}between $min and $_maxAmount '
        'with at most two decimals',
      );
    }
    return value;
  }

  /// A map of collection id to whole points as the cloud's list of objects:
  /// at most 20 entries, ids of letters, digits, `_` and `-`; deltas not zero
  /// (adjustments), points from 1 (initial points), up to 1,000,000.
  static List<Map<String, Object>>? _points(
    Map<String, int>? values,
    String name, {
    required bool delta,
    required bool atLeastOne,
  }) {
    if (values == null) return null;
    final valid =
        values.length <= _maxListed &&
        (!atLeastOne || values.isNotEmpty) &&
        values.entries.every(
          (e) =>
              _safeId.hasMatch(e.key) &&
              e.value.abs() <= _maxAmount &&
              (delta ? e.value != 0 : e.value >= 1),
        );
    if (!valid) {
      throw ArgumentError.value(
        name,
        name,
        'must name at most $_maxListed collections (ids of letters, digits, '
        '"_" and "-") with whole numbers up to $_maxAmount, '
        '${delta ? 'not zero' : 'at least 1'}'
        '${atLeastOne ? ', at least one' : ''}',
      );
    }
    return [
      for (final e in values.entries)
        {'collectionId': e.key, delta ? 'delta' : 'points': e.value},
    ];
  }

  static List<String>? _contactIds(List<String>? ids) {
    if (ids == null) return null;
    if (ids.length > _maxListed ||
        ids.toSet().length != ids.length ||
        !ids.every(StoreCatalog._objectId.hasMatch)) {
      throw ArgumentError.value(
        'contactIds',
        'contactIds',
        'must be at most $_maxListed different 24-hexadecimal ids',
      );
    }
    return ids;
  }

  /// The body of a contact write: JSON only, and no `profilingOptOut: false`.
  static Json _contactBody(Json body) {
    if (body['profilingOptOut'] == false) {
      throw ArgumentError.value(
        'profilingOptOut',
        'body',
        'a store can only set profilingOptOut to true (doc/Store-API.md §4.10)',
      );
    }
    return StoreCatalog._checked(body, const {})!;
  }

  Future<StorePage<T>> _list<T>(
    List<String> segments,
    Map<String, String> query,
    T Function(Json item) build,
  ) async => _client._page(
    await _client._get([..._path, ...segments], query: query),
    build,
  );

  Stream<T> _pages<T>(
    List<String> segments,
    Map<String, String> query,
    T Function(Json item) build,
  ) => _client._allPages(
    (cursor) => _list(segments, {...query, 'cursor': ?cursor}, build),
  );

  Future<StoreVersioned<T>> _getOne<T>(
    List<String> segments,
    T Function(Json data) build,
  ) async =>
      _shared._versioned(await _client._get([..._path, ...segments]), build);
}
