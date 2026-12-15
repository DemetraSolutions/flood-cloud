/// Models and operations of the state of the tables (`doc/Store-API.md`
/// §4.12).
library;

import 'dart:collection';
import 'dart:convert';

import 'json.dart';

/// The table identifier of the cloud: lower case letters and digits (1 to 40)
/// and, for a sub-table, a dash and 1 to 3 digits.
final RegExp _tableIdFormat = RegExp(r'^[a-z0-9]{1,40}(-[0-9]{1,3})?$');

/// Top-level keys of a bill that only the server writes (`422` otherwise).
const _reservedCheckoutKeys = {
  '_id',
  'companyId',
  'placeId',
  'groupId',
  'floodCloud',
};

/// Largest body of a write of a bill (8 MiB of UTF-8, as the cloud).
const _maxBodyBytes = 8 * 1024 * 1024;

/// Largest `savedAt` the cloud accepts (a safe integer of JavaScript).
const _maxSavedAt = 9007199254740991;

String _checkedTableId(String tableId) {
  if (!_tableIdFormat.hasMatch(tableId)) {
    throw ArgumentError.value(
      'tableId',
      'tableId',
      'must be lower case letters and digits (1 to 40), optionally followed '
          'by a dash and 1 to 3 digits',
    );
  }
  return tableId;
}

/// What the cloud did with a write of a bill.
enum StoreTableStateStatus {
  /// The bill was newer than the saved one and replaced it.
  saved,

  /// A bill as new or newer was already saved: nothing was written. **Not an
  /// error**: the queue goes on.
  stale,
}

/// The answer of `PUT /store-context/table-states/{tableId}`.
final class StoreTableStateSaveResult {
  /// Creates a result.
  const StoreTableStateSaveResult({required this.status, this.requestId});

  /// Whether the bill was saved or already outdated.
  final StoreTableStateStatus status;

  /// `X-Request-Id` of the answer.
  final String? requestId;

  /// The bill was saved.
  bool get isSaved => status == StoreTableStateStatus.saved;

  /// A bill as new or newer was already there (not an error).
  bool get isStale => status == StoreTableStateStatus.stale;

  @override
  String toString() => 'StoreTableStateSaveResult(${status.name})';
}

/// One saved bill, as `GET /store-context/table-states` returns it.
///
/// The [checkout] is the bill **reduced** by the cloud: it does not hold what
/// the catalog gives (the till rebuilds it, see the README). It is deeply
/// unmodifiable. **Keep `checkout.savedTimestamp`**: without it the till would
/// refuse the later saves of the table.
final class StoreTableState {
  /// Creates a bill.
  const StoreTableState({
    required this.tableId,
    required this.savedAt,
    required this.checkout,
  });

  /// Reads one element of the list.
  factory StoreTableState.fromJson(Json json) => StoreTableState(
    tableId: reqString(json, 'tableId'),
    savedAt: reqInt(json, 'savedAt'),
    checkout: asJson(json['checkout'], 'checkout'),
  );

  /// The table (`table.originalTable.id` of the bill).
  final String tableId;

  /// The instant the till saved the bill, epoch milliseconds (for a bill of
  /// the old system, its `savedTimestamp` or the creation of the document).
  final int savedAt;

  /// The reduced bill, as the cloud keeps it.
  final Json checkout;

  /// `checkout.savedTimestamp` (epoch milliseconds), when it is a number.
  int? get savedTimestamp => optInt(checkout, 'savedTimestamp');

  /// Only the table and the instant: a bill holds customers, notes and
  /// payments.
  @override
  String toString() => 'StoreTableState(tableId: $tableId, savedAt: $savedAt)';
}

/// Every bill of the point of sale, read from **all** the pages (rule 4 of
/// §4.12): it exists only if every page was read.
final class StoreTableStatesRestore {
  /// Creates the result.
  StoreTableStatesRestore(Iterable<StoreTableState> entries)
    : entries = List.unmodifiable(entries);

  /// Every bill the cloud returned, **duplicates included** (the old system
  /// may have left several bills of the same table).
  final List<StoreTableState> entries;

  /// One bill per table: of the duplicates, the one with the greatest
  /// [StoreTableState.savedAt] (the first read when they are equal), as the
  /// doc asks.
  late final Map<String, StoreTableState> latestByTable = _latest();

  /// How many entries are older duplicates of another one.
  int get duplicates => entries.length - latestByTable.length;

  Map<String, StoreTableState> _latest() {
    final latest = <String, StoreTableState>{};
    for (final entry in entries) {
      final kept = latest[entry.tableId];
      if (kept == null || entry.savedAt > kept.savedAt) {
        latest[entry.tableId] = entry;
      }
    }
    return Map.unmodifiable(latest);
  }

  @override
  String toString() =>
      'StoreTableStatesRestore(entries: ${entries.length}, '
      'tables: ${latestByTable.length})';
}

/// One operation of the queue of the tables: [StoreTableStatePut] or
/// [StoreTableStateDelete]. It is checked when it is made, so an invalid one
/// never enters a queue.
sealed class StoreTableStateOperation {
  const StoreTableStateOperation(this.tableId);

  /// Reads an operation saved by [toJson].
  ///
  /// Throws [FormatException] when the shape is wrong and [ArgumentError]
  /// when a value does not pass the same checks as a new operation.
  factory StoreTableStateOperation.fromJson(Json json) =>
      switch (reqString(json, 'kind')) {
        'put' => StoreTableStatePut(
          reqString(json, 'tableId'),
          savedAt: reqInt(json, 'savedAt'),
          checkout: asJson(json['checkout'], 'checkout'),
        ),
        'delete' => StoreTableStateDelete(reqString(json, 'tableId')),
        _ => throw const FormatException('"kind" is not a known operation'),
      };

  /// The table the operation is about.
  final String tableId;

  /// A JSON object to persist the operation (it holds the whole bill of a
  /// write: store it as private data of the application).
  Json toJson();
}

/// The write of the bill of a table (`PUT`).
///
/// Checked here, before any request: [tableId] has the format of the cloud,
/// [savedAt] is a whole number from 1, [checkout] holds only JSON values, none
/// of the keys the server owns (`_id`, `companyId`, `placeId`, `groupId`,
/// `floodCloud`) and a `table.originalTable.id` equal to [tableId] (the cloud
/// answers `422` otherwise), `products` and `returnedGoods` are lists and
/// `customer` is an object or `null`; the body is at most 8 MiB. A violation
/// is an [ArgumentError] that names the parameter and **never quotes the
/// value**.
///
/// The bill is **copied in depth** and frozen: what is checked is exactly what
/// is sent, whatever the caller does to its map afterwards.
final class StoreTableStatePut extends StoreTableStateOperation {
  StoreTableStatePut._(super.tableId, this.savedAt, this.checkout);

  /// Checks and copies a write.
  factory StoreTableStatePut(
    String tableId, {
    required int savedAt,
    required Json checkout,
  }) {
    _checkedTableId(tableId);
    if (savedAt < 1 || savedAt > _maxSavedAt) {
      throw ArgumentError.value(
        'savedAt',
        'savedAt',
        'must be a whole number of epoch milliseconds from 1',
      );
    }
    final String text;
    try {
      text = jsonEncode({'savedAt': savedAt, 'checkout': checkout});
    } on JsonUnsupportedObjectError {
      // Also `NaN` and the infinities, which are not JSON.
      throw ArgumentError.value(
        'checkout',
        'checkout',
        'must contain only JSON values (maps with text keys, lists, text, '
            'finite numbers, booleans, null)',
      );
    }
    if (utf8.encode(text).length > _maxBodyBytes) {
      throw ArgumentError.value(
        'checkout',
        'checkout',
        'must not exceed $_maxBodyBytes bytes of JSON',
      );
    }
    final decoded = jsonDecode(text);
    final copy = (decoded as Json)['checkout'] as Json;
    _checkBill(tableId, copy);
    return StoreTableStatePut._(tableId, savedAt, deepFreeze(copy) as Json);
  }

  /// The instant the till saved the bill (epoch milliseconds). It must grow at
  /// every save of the table.
  final int savedAt;

  /// The bill: a deeply unmodifiable copy.
  final Json checkout;

  static void _checkBill(String tableId, Json bill) {
    for (final key in _reservedCheckoutKeys) {
      if (bill.containsKey(key)) {
        throw ArgumentError.value(
          'checkout',
          'checkout',
          'must not hold the key "$key" (it belongs to the server)',
        );
      }
    }
    final table = bill['table'];
    final original = table is Map<String, Object?>
        ? table['originalTable']
        : null;
    if (original is! Map<String, Object?> || original['id'] != tableId) {
      throw ArgumentError.value(
        'checkout',
        'checkout',
        'must have table.originalTable.id equal to the tableId',
      );
    }
    for (final key in const ['products', 'returnedGoods']) {
      if (bill.containsKey(key) && bill[key] is! List<Object?>) {
        throw ArgumentError.value(
          'checkout',
          'checkout',
          '"$key" must be a list',
        );
      }
    }
    final customer = bill['customer'];
    if (customer != null && customer is! Map<String, Object?>) {
      throw ArgumentError.value(
        'checkout',
        'checkout',
        '"customer" must be an object or null',
      );
    }
  }

  /// The body of the request.
  Json get body => {'savedAt': savedAt, 'checkout': checkout};

  @override
  Json toJson() => {
    'kind': 'put',
    'tableId': tableId,
    'savedAt': savedAt,
    'checkout': checkout,
  };

  /// Never the content of the bill.
  @override
  String toString() =>
      'StoreTableStatePut(tableId: $tableId, savedAt: $savedAt)';
}

/// The deletion of the bills of a table (`DELETE`): the table was closed,
/// deleted or merged. A bill left behind would **reopen a paid table** at the
/// next restore.
final class StoreTableStateDelete extends StoreTableStateOperation {
  /// Checks a deletion.
  StoreTableStateDelete(String tableId) : super(_checkedTableId(tableId));

  @override
  Json toJson() => {'kind': 'delete', 'tableId': tableId};

  @override
  String toString() => 'StoreTableStateDelete(tableId: $tableId)';
}

/// Where the queue of [StoreTableStateOperation]s lives: **the application
/// implements it on its local database**.
///
/// The queue is what keeps the order of §4.12 across restarts, so a production
/// implementation **must persist**.
///
/// **The transactional path.** The safest way to queue an operation is the
/// application's own: it builds a [StoreTableStatePut] or
/// [StoreTableStateDelete], writes `toJson()` in the **same local transaction**
/// that changes the table (with two separate steps, a crash between them loses
/// the save or the deletion) and, after the commit, calls
/// `StoreTableStatesSync.wake()` so the queue drains. [oldest] must then return
/// what was committed, in commit order. `StoreTableStatesSync.put` and
/// `delete` call [append] and are the simple path when the table change is not
/// in a database.
///
/// **One instance per outbox, never concurrent.** Exactly one
/// `StoreTableStatesSync` may read an outbox. The sync calls [append], [oldest]
/// and [removeOldest] **one at a time** (never two at once, in the order of the
/// calls), so an implementation needs no locking against the sync.
///
/// **A head that cannot be read blocks the queue.** If [oldest] throws (for
/// example the stored text is corrupted) the sync reports it through `onError`
/// and tries again later: it **never skips** an element, because skipping a
/// `DELETE` or a `PUT` would break the order. The application must watch
/// `onError` / `state.lastError`, alert someone, and know how to remove the
/// damaged head by hand in its database.
///
/// Delivery is **at least once**: if the process dies after the cloud answered
/// and before [removeOldest], the operation goes out again after the restart.
/// That is safe: a repeated `PUT` is `stale` and a repeated `DELETE` is `204`.
abstract interface class StoreTableStatesOutbox {
  /// Adds [operation] at the end of the queue, durably.
  Future<void> append(StoreTableStateOperation operation);

  /// The oldest operation, without removing it; `null` when the queue is
  /// empty. If the stored data cannot be read, throw: the library reports the
  /// error and tries again later (it never skips an element).
  Future<StoreTableStateOperation?> oldest();

  /// Removes the oldest operation, which must be [operation] (the one [oldest]
  /// returned and the library has finished with). Verify it (compare the
  /// stored row with `operation.toJson()` or an id of your own) and **throw if
  /// the head is another one**: the library reports it and does not go on, so
  /// the wrong element is never lost. Called only after a **definitive**
  /// outcome.
  Future<void> removeOldest(StoreTableStateOperation operation);
}

/// A queue in memory, for tests and examples. **It does not survive a
/// restart**: a real server implements [StoreTableStatesOutbox] on its
/// database.
final class StoreMemoryTableStatesOutbox implements StoreTableStatesOutbox {
  final Queue<StoreTableStateOperation> _queue = Queue();

  /// How many operations wait.
  int get length => _queue.length;

  /// The operations that wait, oldest first.
  List<StoreTableStateOperation> get operations => List.unmodifiable(_queue);

  @override
  Future<void> append(StoreTableStateOperation operation) async =>
      _queue.add(operation);

  @override
  Future<StoreTableStateOperation?> oldest() async =>
      _queue.isEmpty ? null : _queue.first;

  /// Throws [StateError] when [operation] is not the oldest one (the same
  /// object that [oldest] gave).
  @override
  Future<void> removeOldest(StoreTableStateOperation operation) async {
    if (_queue.isEmpty || !identical(_queue.first, operation)) {
      throw StateError('The oldest operation of the queue is another one');
    }
    _queue.removeFirst();
  }
}
