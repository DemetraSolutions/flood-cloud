/// Reference implementation of a local store on one JSON file, used by
/// `example/consumer.dart`. It shows rules 2, 3 and 4 of the events register:
/// events and cursor are saved in **one atomic write**, and the effects (a
/// print) are queued in that same write and run later by a worker.
///
/// A real point-of-sale server uses its own database; this class is a model,
/// not a component to ship.
library;

import 'dart:convert';
import 'dart:io';

import '../json.dart';
import '../models.dart';
import '../orders.dart';
import '../consumer.dart';

/// Whether [order] must not be printed: canceled before being read.
bool isCanceledOrder(IntegrationOrder order) =>
    order.canceled || order.status == OrderStatuses.canceled;

/// Whether the store has already taken [order] in charge (§4.16): a public
/// order has a `receivedAt`, a provider order has `received` set.
bool isTakenInCharge(IntegrationOrder order) =>
    order.isPublic ? order.receivedAt != null : order.received;

/// The content of the state file.
final class _LocalState {
  _LocalState({
    this.cursor,
    Map<String, Json>? orders,
    Map<String, bool>? effects,
  }) : orders = orders ?? {},
       effects = effects ?? {};

  factory _LocalState.fromJson(Json json) {
    final state = _LocalState(cursor: optInt(json, 'cursor'));
    final orders = optJson(json, 'orders') ?? const <String, Object?>{};
    for (final entry in orders.entries) {
      final value = entry.value;
      if (value is Map<String, Object?>) state.orders[entry.key] = value;
    }
    for (final effect in jsonList(json, 'effects')) {
      final key = optString(effect, 'key');
      if (key != null) state.effects[key] = optBool(effect, 'done');
    }
    return state;
  }

  int? cursor;
  Map<String, Json> orders;

  /// Effect key to done flag, in the order of creation.
  Map<String, bool> effects;

  _LocalState copy() => _LocalState(
    cursor: cursor,
    orders: Map.of(orders),
    effects: Map.of(effects),
  );

  Json toJson() => {
    'cursor': cursor,
    'orders': orders,
    'effects': [
      for (final entry in effects.entries)
        {'key': entry.key, 'done': entry.value},
    ],
  };
}

/// Keeps cursor, orders and the effects queue in one JSON file, written
/// atomically (temporary file, then rename).
///
/// Orders are kept as a small projection (`status`, `canceled`, `type`,
/// `totalCents`), never with customer data.
final class ReferenceStore implements StoreEventSink {
  ReferenceStore._(this._path, this._openOrders, this._state);

  /// Opens the store, reading [path] if it exists. [openOrders] returns every
  /// open order of the cloud (`StoreClient.integrationOrders(open: true)`);
  /// it is used by `resync`.
  static Future<ReferenceStore> open({
    required String path,
    required Stream<IntegrationOrder> Function() openOrders,
  }) async {
    final file = File(path);
    final state = await file.exists()
        ? _LocalState.fromJson(
            asJson(jsonDecode(await file.readAsString()), 'state file'),
          )
        : _LocalState();
    return ReferenceStore._(path, openOrders, state);
  }

  final String _path;
  final Stream<IntegrationOrder> Function() _openOrders;
  _LocalState _state;
  Future<void> _tail = Future.value();

  /// Orders known locally, by id, as a projection.
  Map<String, Json> get orders => Map.unmodifiable(_state.orders);

  /// Effects by key, with the done flag.
  Map<String, bool> get effects => Map.unmodifiable(_state.effects);

  @override
  Future<int?> cursor() async => _state.cursor;

  @override
  Future<void> apply(List<StoreEvent> events, int cursor) => _locked(() async {
    final next = _state.copy();
    for (final event in events) {
      if (event.resourceKind != 'order') {
        continue; // reservations, unknown: not stored here
      }
      final current = event.current;
      if (current == null) {
        next.orders.remove(event.resourceId);
        continue;
      }
      final order = IntegrationOrder.fromJson(current);
      next.orders[event.resourceId] = _project(order);
      // Rule 4: decide on `current`. Rule 3: the effect is queued here, in the
      // same write as the cursor, and only once per resource and action.
      final key = 'print:${event.resourceId}';
      if (!isCanceledOrder(order) && !next.effects.containsKey(key)) {
        next.effects[key] = false;
      }
    }
    next.cursor = cursor;
    await _commit(next);
  });

  @override
  Future<void> resync(int last) async {
    final open = await _openOrders()
        .toList(); // every page before touching local data
    await _locked(() async {
      final next = _state.copy()
        ..orders = {for (final order in open) order.id: _project(order)}
        ..cursor = last;
      // An open order that is not canceled and that the store has not taken in
      // charge may never have been worked (a local wipe, `eventsExpired`):
      // queue its print. The key is the one of `apply`, so an order printed
      // before is not printed again.
      for (final order in open) {
        final key = 'print:${order.id}';
        if (!isCanceledOrder(order) &&
            !isTakenInCharge(order) &&
            !next.effects.containsKey(key)) {
          next.effects[key] = false;
        }
      }
      await _commit(next);
    });
  }

  /// Runs the first queued effect with [perform] and marks it done in an
  /// atomic write. Returns `false` when the queue is empty.
  ///
  /// If the process dies between [perform] and the mark, the effect runs
  /// again: [perform] must be idempotent (see [EffectsLog.appendOnce]).
  Future<bool> runNextEffect(Future<void> Function(String key) perform) {
    return _locked(() async {
      final pending = _state.effects.entries.where((e) => !e.value);
      if (pending.isEmpty) return false;
      final key = pending.first.key;
      await perform(key);
      await _commit(_state.copy()..effects[key] = true);
      return true;
    });
  }

  static Json _project(IntegrationOrder order) => {
    'status': order.status,
    'canceled': isCanceledOrder(order),
    'type': order.type,
    'totalCents': order.totalCents,
  };

  /// Writes the state to a temporary file with a name of its own, flushes it
  /// to the disk (`flush: true` is an fsync) and renames it over the state
  /// file. The directory itself is **not** fsynced: after a power loss the
  /// rename may be lost and the previous state comes back, which the rules of
  /// the register tolerate (events are read again, effects are idempotent).
  Future<void> _commit(_LocalState next) async {
    final temp = File('$_path.${_writes++}.tmp');
    try {
      await temp.writeAsString(jsonEncode(next.toJson()), flush: true);
      await temp.rename(_path);
    } on Object {
      if (await temp.exists()) await temp.delete();
      rethrow;
    }
    _state = next;
  }

  int _writes = 0;

  Future<T> _locked<T>(Future<T> Function() action) {
    final result = _tail.then((_) => action());
    _tail = result.then<void>((_) {}, onError: (Object _) {});
    return result;
  }
}

/// The external effect of the example: one JSON line per print in a file.
///
/// Appending is idempotent: a key already present is not written again, so an
/// effect repeated after a crash leaves one line only.
final class EffectsLog {
  EffectsLog._(this._file, this._keys);

  /// Opens the log at [path], loading the keys already written.
  static Future<EffectsLog> open(String path) async {
    final file = File(path);
    final keys = <String>{};
    if (await file.exists()) {
      final text = await file.readAsString();
      for (final line in const LineSplitter().convert(text)) {
        try {
          if (optString(asJson(jsonDecode(line), 'line'), 'key')
              case final key?) {
            keys.add(key);
          }
        } on FormatException {
          // A half written line left by a crash: ignored, the newline below
          // keeps the next line apart from it.
        }
      }
      if (text.isNotEmpty && !text.endsWith('\n')) {
        await file.writeAsString('\n', mode: FileMode.append, flush: true);
      }
    }
    return EffectsLog._(file, keys);
  }

  final File _file;
  final Set<String> _keys;

  /// Writes the line of [key] unless it is already there.
  Future<void> appendOnce(String key) async {
    if (_keys.contains(key)) return;
    await _file.writeAsString(
      '${jsonEncode({'key': key})}\n',
      mode: FileMode.append,
      flush: true,
    );
    _keys.add(key);
  }
}

/// Runs the queued effects of a [ReferenceStore], one drain at a time.
final class EffectsWorker {
  /// Creates a worker; errors go to [onError] and the effect stays queued.
  EffectsWorker({
    required this.store,
    required this.log,
    required this.onError,
  });

  /// The queue.
  final ReferenceStore store;

  /// Where effects are performed.
  final EffectsLog log;

  /// Called with every failure of an effect.
  final void Function(Object error, StackTrace stackTrace) onError;

  bool _draining = false;
  bool _again = false;
  Future<void> _done = Future.value();

  /// Asks for a drain of the queue; many calls in a row make at most one more.
  void kick() {
    if (_draining) {
      _again = true;
      return;
    }
    _draining = true;
    _done = _drain();
  }

  /// Completes when the drain in progress is over.
  Future<void> stop() => _done;

  Future<void> _drain() async {
    try {
      do {
        _again = false;
        while (await store.runNextEffect(log.appendOnce)) {}
      } while (_again);
    } on Object catch (error, stackTrace) {
      onError(error, stackTrace);
    } finally {
      _draining = false;
    }
  }
}

/// The state files are already used by another process: two instances on the
/// same files would break rule 1 (one reader at a time).
final class StateLockedException implements Exception {
  /// Creates the exception.
  const StateLockedException();

  @override
  String toString() => 'StateLockedException: another instance holds the lock';
}

/// An exclusive lock on a file (`<state>.lock`) held while the process lives.
///
/// It stops a second instance on the same state; the lock is released by the
/// system when the process dies.
final class StateLock {
  StateLock._(this._file, this._path);

  static final Set<String> _held = {};

  /// Takes the lock on [path]; throws [StateLockedException] when another
  /// process, or this one, already holds it.
  static Future<StateLock> acquire(String path) async {
    final key = File(path).absolute.path;
    if (!_held.add(key)) throw const StateLockedException();
    RandomAccessFile? file;
    try {
      file = await File(path).open(mode: FileMode.append);
      await file.lock(FileLock.exclusive);
      return StateLock._(file, key);
    } on FileSystemException {
      _held.remove(key);
      await file?.close();
      throw const StateLockedException();
    }
  }

  final RandomAccessFile _file;
  final String _path;

  /// Releases the lock.
  Future<void> release() async {
    _held.remove(_path);
    await _file.unlock();
    await _file.close();
  }
}
