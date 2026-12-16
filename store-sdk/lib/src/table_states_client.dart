part of 'client.dart';

/// The calls of the state of the tables (`doc/Store-API.md` §4.12), reached as
/// `client.tableStates`.
///
/// The till saves the **open bill of every table** in the cloud (the cloud is
/// the backup the tables are restored from) and deletes it when the table is
/// closed. The point of sale is always the one of the key. There is **no
/// `X-Operator-Id`, no `Idempotency-Key`, no `If-Match`**.
///
/// **Order is everything.** The cloud keeps no tombstones: a `PUT` that arrives
/// after the `DELETE` of its table brings the table back. So the calls of a
/// point of sale must go **one at a time and in order** (rule 2). These raw
/// calls do not do that for you: [StoreTableStatesSync] is the queue that does,
/// and it is what a till should use. Use the raw calls only for [restoreAll]
/// and for tools.
///
/// **A single writer per point of sale**: whoever uses these calls must never
/// call the `sync-status` of the old system.
///
/// **Never retried** by the library. A `PUT` and a `DELETE` are safe to repeat.
/// At most 300 writes a minute per key ([StoreRateLimitedException]: wait
/// `retryAfter` and send the **same** call again, before any other).
///
/// **Personal data.** A bill holds customers, notes and payments: no error or
/// `toString` quotes it, and an error message names the route as
/// `/store-context/table-states/{id}`.
final class StoreTableStates {
  StoreTableStates._(this._client);

  final StoreClient _client;

  static const _path = ['store-context', 'table-states'];

  /// Bills per page (the most the cloud gives).
  static const pageLimit = 20;

  /// Most pages [restoreAll] reads. A point of sale has at most 200 bills (plus
  /// the duplicates of the old system, 43 tables in production had more than
  /// one): at 20 a page this is well over any real case, and even at the
  /// reduced size of [restoreSmallPageLimit] the entry cap is reached first. It
  /// stops a cloud that never ends.
  static const restoreMaxPages = 500;

  /// The page size [restoreAll] falls back to when a page of [pageLimit] bills
  /// is larger than the `maxBodyBytes` of the client.
  static const restoreSmallPageLimit = 5;

  /// Most bills [restoreAll] accepts (the 200 of the limit, with a wide margin
  /// for the duplicates of the old system).
  static const restoreMaxEntries = 2000;

  /// Writes the open bill of [tableId] (`PUT`).
  ///
  /// [savedAt] is the instant **the till** saved the bill (epoch milliseconds,
  /// the clock of the till): it must **grow at every save of the table**, and it
  /// must not be more than 5 minutes ahead of the cloud (`422`). The cloud
  /// saves the bill only if [savedAt] is greater than the saved one; otherwise
  /// the answer is `stale` and **nothing is written**: it is not an error and
  /// the bill is already there. [checkout] is the bill of the till (see
  /// [StoreTableStatePut] for what is checked before the request). The cloud
  /// drops what the catalog gives: send only what the till cannot rebuild.
  ///
  /// Throws [StoreConflictException] (see
  /// [StoreConflictException.isTableStatesLimit]: 200 bills, and
  /// [StoreConflictException.isTableStateConflict]: the key is held by another
  /// point of sale), [StoreValidationException], [StorePayloadTooLargeException]
  /// (over 8 MiB), [StoreServiceUnavailableException] (nothing saved: try
  /// again later) and the common ones.
  Future<StoreTableStateSaveResult> save(
    String tableId, {
    required int savedAt,
    required Json checkout,
  }) async {
    final put = StoreTableStatePut(
      tableId,
      savedAt: savedAt,
      checkout: checkout,
    );
    final response = await _client._send(
      'PUT',
      _client._url([..._path, put.tableId]),
      body: put.body,
    );
    if (response.statusCode != 200) {
      throw StoreUnexpectedResponseException(
        message: 'Unexpected status ${response.statusCode}',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    final status = _client._data(response, (data) {
      final text = reqString(data, 'status');
      for (final value in StoreTableStateStatus.values) {
        if (value.name == text) return value;
      }
      throw const FormatException('"status" is not saved or stale');
    });
    return StoreTableStateSaveResult(
      status: status,
      requestId: response.requestId,
    );
  }

  /// Deletes every bill of [tableId] (`DELETE`): the table was closed, deleted
  /// or merged. `204` also when the table has no bill: repeating it is safe.
  Future<void> delete(String tableId) async {
    final id = StoreTableStateDelete(tableId).tableId;
    await _client._send('DELETE', _client._url([..._path, id]));
  }

  /// One page of the bills of the point of sale (`GET`), in a stable order that
  /// means nothing (not by table, not by date): the page can have **fewer**
  /// than [limit] elements and still have a `next`; only `next` says whether
  /// there is more. [limit] is 1 to 20; [cursor] is the `next` of the previous
  /// page, sent as it was received.
  ///
  /// To restore the tables use [restoreAll], which reads **every** page.
  Future<StorePage<StoreTableState>> page({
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
        query: {'limit': limit.toString(), 'cursor': ?cursor},
      ),
      StoreTableState.fromJson,
    );
  }

  /// Reads **all** the bills of the point of sale (rule 4 of §4.12), page after
  /// page until `next` is `null`, for the restore of the tables of the local
  /// server.
  ///
  /// It returns **only if every page was read**: any failure (network, `5xx`,
  /// a malformed page...) is thrown and nothing is returned, so the application
  /// replaces the local tables **only with a complete result** and leaves them
  /// as they are otherwise. A `next` equal to the cursor just used, more than
  /// [restoreMaxPages] pages or more than [restoreMaxEntries] bills (the last
  /// page counts too) are [StoreUnexpectedResponseException] too. If a page of
  /// 20 is larger than `maxBodyBytes` the **same cursor** is read once more with
  /// [restoreSmallPageLimit] bills per page, and the rest goes on at that size.
  ///
  /// The result has every [StoreTableStatesRestore.entries] (the old system may
  /// have left several bills of one table) and
  /// [StoreTableStatesRestore.latestByTable] with the one of greatest `savedAt`
  /// for each table. The bills are **reduced** (the cloud does not keep what
  /// the catalog gives): rebuild the lines from the catalog, and **keep
  /// `checkout.savedTimestamp`** ([StoreTableState.savedTimestamp]): without it
  /// the till refuses the later saves of the table. The calls are plain reads:
  /// a failed restore can simply be started again.
  Future<StoreTableStatesRestore> restoreAll() async {
    final entries = <StoreTableState>[];
    String? cursor;
    var limit = pageLimit;
    for (var pages = 1; ; pages++) {
      StorePage<StoreTableState> read;
      try {
        read = await page(limit: limit, cursor: cursor);
      } on StoreUnexpectedResponseException catch (error) {
        // Bills of up to 5 MB exist: a page of 20 may not fit. Once, the same
        // cursor is read again with a smaller page; any other failure (or a
        // second one) leaves nothing.
        if (!error.responseTooLarge || limit == restoreSmallPageLimit) rethrow;
        limit = restoreSmallPageLimit;
        read = await page(limit: limit, cursor: cursor);
      }
      entries.addAll(read.items);
      if (entries.length > restoreMaxEntries) {
        throw StoreUnexpectedResponseException(
          message:
              'The state of the tables is larger than expected '
              '(more than $restoreMaxEntries bills)',
          statusCode: 200,
        );
      }
      final next = read.next;
      if (next == null) return StoreTableStatesRestore(entries);
      if (next == cursor) {
        throw StoreUnexpectedResponseException(
          message: 'The cloud answered with the cursor it was given',
          statusCode: 200,
        );
      }
      if (pages >= restoreMaxPages) {
        throw StoreUnexpectedResponseException(
          message:
              'The state of the tables has more than $restoreMaxPages pages',
          statusCode: 200,
        );
      }
      cursor = next;
    }
  }
}
