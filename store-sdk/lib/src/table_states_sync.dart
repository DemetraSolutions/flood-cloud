/// The ordered queue of the state of the tables (`doc/Store-API.md` §4.12,
/// rules 2 and 3).
library;

import 'dart:async';
import 'dart:math';

import 'client.dart';
import 'errors.dart';
import 'json.dart';
import 'scheduler.dart';
import 'table_states.dart';

/// How a write of the queue ended for good.
enum StoreTableStateOutcome {
  /// A `PUT` replaced the bill in the cloud.
  saved,

  /// A `PUT` found a bill as new or newer: nothing was written (not an error).
  stale,

  /// A `DELETE` was done (`204`, also when there was nothing).
  deleted,
}

/// Why the cloud refused an operation for good.
enum StoreTableStateRejectionReason {
  /// `409 tableStatesLimit`: the point of sale has 200 bills and the table has
  /// none. The bill was **not saved**: delete forgotten bills; the next `PUT`
  /// of the table is a new attempt.
  limitReached,

  /// `409 tableStateConflict`: the key of the table is held by a bill of
  /// another point of sale. It is not touched and repeating is useless: report
  /// it to support with the `requestId`; a `DELETE` of the table frees the key.
  keyHeldElsewhere,

  /// `413`: the bill is over 8 MiB. It is never saved: reduce what is sent.
  tooLarge,

  /// `422`: the cloud judged the bill or `savedAt` invalid (for example more
  /// than 5 minutes ahead of the cloud clock, or a limit of depth or length).
  /// A bug of the application or a clock that is wrong.
  invalid,

  /// Any other answer that cannot succeed by repeating (`404`, `415`, a status
  /// the library does not know).
  other,
}

/// An operation the cloud refused for good: it was **removed from the queue**
/// and the queue went on. The application must tell somebody.
final class StoreTableStateRejection {
  /// Creates the report.
  const StoreTableStateRejection({
    required this.operation,
    required this.error,
    required this.reason,
  });

  /// The operation that was refused (it holds the bill of a write).
  final StoreTableStateOperation operation;

  /// The answer of the cloud: log its status, `code`, `details` and
  /// `requestId`, never more.
  final StoreApiException error;

  /// The classified cause.
  final StoreTableStateRejectionReason reason;

  /// The table the operation was about.
  String get tableId => operation.tableId;

  @override
  String toString() =>
      'StoreTableStateRejection(tableId: $tableId, reason: ${reason.name}, '
      'status: ${error.statusCode}, requestId: ${error.requestId})';
}

/// Snapshot of the state of a [StoreTableStatesSync].
final class StoreTableStatesSyncState {
  /// Creates a snapshot.
  const StoreTableStatesSyncState({
    required this.running,
    required this.sending,
    this.blocked,
    this.lastError,
    this.callbackFailures = 0,
  });

  /// Between `start` and the end of `stop`.
  final bool running;

  /// A request is in flight.
  final bool sending;

  /// Set when the queue is **paused** and nothing is dropped. `401`, a key of
  /// invalid format and any `403` other than `STORE_DISABLED`: save a new key
  /// and call [StoreTableStatesSync.resume]. `403 STORE_DISABLED` and any
  /// answer the library does not know how to treat (`404`, `405`, `400`, an
  /// unknown `409`, a redirect, a refusal of a `DELETE`...): the queue tries
  /// again by itself every 5 minutes (and reports each time through `onError`),
  /// and [StoreTableStatesSync.resume] tries at once.
  final StoreApiException? blocked;

  /// The last error met, until an operation succeeds. For the log: for an API
  /// error use its status, code and `requestId`.
  final Object? lastError;

  /// How many times a callback of the application threw. The sync never lets
  /// that stop it; the error is reported through `onError` (and only counted
  /// when `onError` itself throws).
  final int callbackFailures;

  @override
  String toString() =>
      'StoreTableStatesSyncState(running: $running, sending: $sending, '
      'blocked: ${blocked?.statusCode}, callbackFailures: $callbackFailures)';
}

/// The queue that sends the state of the tables **one call at a time, in
/// order** (rules 2 and 3 of §4.12), for one point of sale (one key).
///
/// The application calls [put] after every operation on a table and [delete]
/// when the table is closed, deleted or merged; the operation is checked (a
/// bad one is an [ArgumentError] and never enters the queue) and saved in the
/// [StoreTableStatesOutbox], which the application implements on its database
/// **so the queue survives restarts**. When the table change is itself in a
/// local database, write the operation in the same transaction and call
/// [wake] after the commit (see [StoreTableStatesOutbox]). The sync sends the
/// oldest operation and goes to the next **only after a definitive outcome**
/// of the current one; at most **one request is in flight** and the order of
/// the queue is strictly kept (a `PUT` that overtook a `DELETE` would bring the
/// table back). Nothing is merged or reordered: a series of `PUT`s of the same
/// table all go out (the cloud answers `stale` to the outdated ones).
///
/// | Outcome | What happens |
/// |---|---|
/// | `200 saved`, `200 stale`, `204` | removed; next |
/// | network error, timeout, `408`, `5xx`, `503`, a `2xx` that cannot be read | **kept**, the same operation is sent again after a growing wait (1 to 30 s, random) |
/// | `429` | **kept**, the same operation is sent again first after `Retry-After` (1 s to 15 min, plus up to 50% at random) |
/// | `401`, invalid key, any `403` but `STORE_DISABLED` | **queue paused**, nothing dropped: save a new key and call [resume] |
/// | `403 STORE_DISABLED`, and any answer not listed here or below (`404`, `405`, `400`, redirects, an unknown `409`) | **queue paused**, nothing dropped, tried again every 5 minutes (and by [resume]) |
/// | a **`PUT`** answered `409` (`tableStatesLimit`, `tableStateConflict`), `413`, `415` or `422` | **definitive**: reported by [onRejected], **removed**, the queue goes on |
/// | a **`DELETE`** refused in any way | **never removed**: the queue is paused as above (a lost `DELETE` reopens a paid table) |
///
/// **After an uncertain `PUT`.** The cloud guarantees that a `PUT` which has
/// not committed 20 seconds after it arrived writes nothing. When a `PUT` ends
/// with an *uncertain* outcome (network error, timeout, `408`, `5xx`, an
/// unreadable `2xx`) the request may still be running in the cloud, and a
/// **different** operation sent now (the `DELETE` of that table, say) could be
/// overtaken and the old `PUT` would then bring the table back. So before
/// sending any different operation the queue waits until
/// [uncertainPutWait] (30 s: the 20 s deadline of the cloud plus a margin) have
/// passed **since the first send** of that `PUT`. Retries of the same `PUT` are
/// not delayed by this.
///
/// **What a refusal means for the next operations.** Later operations of the
/// same table still go out: a later `PUT` is a new attempt with a newer
/// `savedAt` and a `DELETE` frees the key. Nothing is retried for the refused
/// one: the application decides (for example after deleting forgotten bills it
/// saves the table again).
///
/// **Delivery is at least once**: if the process dies between the answer and
/// the removal, the operation goes out again after the restart (safe: `stale`
/// or `204`). If the [StoreTableStatesOutbox] fails (also: a head that cannot
/// be read, or one that is not the operation just finished) the error is
/// reported and the same operation is tried again later; an element is never
/// skipped. All the calls to the outbox are made one at a time.
///
/// **Not merged.** The sync does not collapse consecutive `PUT`s of a table:
/// the queue would have to replace elements, which the interface of the
/// application does not offer, and a lost optimization is better than a
/// reordering. A queue that grows during a long offline is a series of
/// `stale` answers at most.
///
/// [stop] waits for the request in flight to end and for its outcome to be
/// applied: an operation is never left half done. A [start] called while a
/// [stop] is finishing takes effect when it has finished.
///
/// **Callbacks** run inside the sync and should be quick. One that throws never
/// stops the queue and never makes an operation go out twice: the error is
/// given to [onError] (if that throws too it is only counted in
/// [StoreTableStatesSyncState.callbackFailures]).
final class StoreTableStatesSync {
  /// Creates the queue. [scheduler] and [random] can be replaced in tests.
  StoreTableStatesSync({
    required this._client,
    required this._outbox,
    this._scheduler = const SystemStoreScheduler(),
    Random? random,
    this.onStateChanged,
    this.onCompleted,
    this.onRejected,
    this.onError,
  }) : _random = random ?? Random();

  /// Pause after `403 STORE_DISABLED` or an answer the library does not know.
  static const disabledRetry = Duration(minutes: 5);

  /// How long after the **first send** of a `PUT` with an uncertain outcome a
  /// different operation may be sent: the 20 seconds after which the cloud
  /// writes nothing, plus a margin.
  static const uncertainPutWait = Duration(seconds: 30);

  static const _minBackoffMs = 1000;
  static const _maxBackoffMs = 30000;

  /// Called at every change of the state.
  final void Function(StoreTableStatesSyncState state)? onStateChanged;

  /// Called when an operation ended well and was removed: the table and what
  /// happened. `stale` is not an error: a newer bill is already in the cloud.
  final void Function(String tableId, StoreTableStateOutcome outcome)?
  onCompleted;

  /// Called when the cloud refused a `PUT` for good. **The application must
  /// show it** (the bill of that write is not in the backup).
  final void Function(StoreTableStateRejection rejection)? onRejected;

  /// Called for every error the sync handles, even those that are retried
  /// (network, `429`, `5xx`, queue failures, refusals, callbacks that threw).
  /// Log the status, `code` and `requestId` of a [StoreApiException], never
  /// more.
  final void Function(Object error, StackTrace stackTrace)? onError;

  final StoreClient _client;
  final StoreTableStatesOutbox _outbox;
  final StoreScheduler _scheduler;
  final Random _random;

  bool _running = false;
  bool _stopped = true;
  bool _restart = false;
  bool _sending = false;
  Object? _lastError;
  StoreApiException? _blocked;
  int _callbackFailures = 0;
  Timer? _retryTimer;
  Future<void>? _loop;
  Future<void>? _stopping;
  bool _again = false;
  // Every call to the outbox goes through this chain, one after the other.
  Future<void> _chain = Future.value();
  final Set<_Sleep> _sleeps = {};
  final List<Completer<bool>> _waiters = [];

  // The head operation has been sent and will be sent again, unchanged.
  bool _retrying = false;
  DateTime? _firstSendAt;
  DateTime? _barrierUntil;

  /// The current state.
  StoreTableStatesSyncState get state => StoreTableStatesSyncState(
    running: _running,
    sending: _sending,
    blocked: _blocked,
    lastError: _lastError,
    callbackFailures: _callbackFailures,
  );

  /// Queues the write of the bill of [tableId] (see [StoreTableStatePut] for
  /// what is checked; an invalid one throws [ArgumentError] and is **not**
  /// queued). The returned future completes when the outbox has stored the
  /// operation, **not** when it was sent. [savedAt] must grow at every save of
  /// the table. It can be called also while the sync is stopped: the operation
  /// waits in the outbox.
  Future<void> put(
    String tableId, {
    required int savedAt,
    required Json checkout,
  }) => _enqueue(
    StoreTableStatePut(tableId, savedAt: savedAt, checkout: checkout),
  );

  /// Queues the deletion of the bills of [tableId] (the table was closed,
  /// deleted or merged). Same rules as [put].
  Future<void> delete(String tableId) =>
      _enqueue(StoreTableStateDelete(tableId));

  /// Tells the queue that the outbox has new operations. For the
  /// **transactional path**: the application wrote the operation (built with
  /// [StoreTableStatePut] or [StoreTableStateDelete], saved with `toJson`) in
  /// its own local transaction; after the commit it calls this and the queue
  /// drains. It does nothing while stopped or paused.
  void wake() => _kick();

  /// Starts sending what the outbox holds (also what a previous run left). It
  /// does nothing if already running; called while a [stop] is finishing, it
  /// starts again as soon as the stop is over.
  void start() {
    if (_running) {
      if (_stopping != null) _restart = true;
      return;
    }
    _running = true;
    _stopped = false;
    _blocked = null;
    _lastError = null;
    _notify();
    _kick();
  }

  /// Stops: cancels the waits and returns when the request in flight, if any,
  /// has ended and its outcome has been applied. The operation in flight stays
  /// in the outbox until then, and afterwards only if it was not finished.
  Future<void> stop() {
    if (!_running) return Future.value();
    _restart = false;
    return _stopping ??= _stop();
  }

  Future<void> _stop() async {
    _stopped = true;
    _retryTimer?.cancel();
    _retryTimer = null;
    for (final sleep in _sleeps.toList()) {
      sleep.wake();
    }
    await _chain;
    await _loop;
    _running = false;
    _stopping = null;
    _notify();
    if (_restart) {
      _restart = false;
      start();
    }
  }

  /// After a pause: call it when the cause is solved (a new key saved, for
  /// `401`). The queue is intact and goes on with the oldest operation at once.
  void resume() {
    if (_blocked == null) return;
    _unblock();
  }

  /// Completes when the queue is **empty** (`true`), or when it cannot go on
  /// because it is stopped or paused (`false`). While it waits for a retry it
  /// keeps waiting. For tests and for a clean shutdown. If the sync is not
  /// running it just reports whether the outbox is empty.
  Future<bool> flush() async {
    await _chain;
    if (!_running || _stopped) return await _serial(_outbox.oldest) == null;
    if (_blocked != null) return false;
    final waiter = Completer<bool>();
    _waiters.add(waiter);
    _kick();
    return waiter.future;
  }

  // ----------------------------------------------------------------- queue

  /// Runs [call] after every earlier call to the outbox has ended.
  Future<T> _serial<T>(Future<T> Function() call) {
    final result = _chain.then((_) => call());
    // The error reaches the caller through `result`: the chain just goes on.
    _chain = result.then((_) {}, onError: (Object _) {});
    return result;
  }

  Future<void> _enqueue(StoreTableStateOperation operation) =>
      _serial(() => _outbox.append(operation)).then((_) => _kick());

  void _kick() {
    if (!_running || _stopped || _blocked != null) return;
    if (_loop != null) {
      _again = true;
      return;
    }
    _loop = _drain();
  }

  Future<void> _drain() async {
    var empty = false;
    try {
      do {
        _again = false;
        empty = await _processQueue();
      } while (empty && _again);
    } finally {
      _loop = null;
      _sending = false;
      for (final waiter in _waiters.toList()) {
        waiter.complete(empty);
      }
      _waiters.clear();
    }
  }

  /// Sends the queue in order. Returns `true` when it is empty, `false` when
  /// it stopped or paused.
  Future<bool> _processQueue() async {
    var failures = 0;
    while (!_stopped) {
      if (_blocked != null) return false;
      Duration? wait;
      var delivered = false;
      try {
        final operation = await _serial(_outbox.oldest);
        if (operation == null) return true;
        if (!_retrying) {
          // A different operation than the one last sent: if that one was an
          // uncertain `PUT`, let the cloud's deadline pass first.
          final barrier = _barrierUntil;
          if (barrier != null) {
            final remaining = barrier.difference(_scheduler.now());
            if (remaining > Duration.zero) {
              await _sleep(remaining);
              continue;
            }
            _barrierUntil = null;
          }
          _firstSendAt = _scheduler.now();
        }
        delivered = true;
        wait = await _deliver(operation, failures);
      } on Object catch (error, stackTrace) {
        // The outbox failed (reading or removing): nothing is skipped.
        _record(error, stackTrace);
        wait = _backoff(failures);
      }
      if (wait == null) {
        failures = 0;
        _retrying = false;
      } else {
        // The same operation goes out again, if it was sent at all.
        if (delivered) _retrying = true;
        failures = min(failures + 1, 10);
        if (_blocked == null) await _sleep(wait);
      }
    }
    return false;
  }

  /// Sends [operation]. Returns `null` when it is finished and removed, or the
  /// time to wait before sending the same one again (zero when the queue is
  /// paused).
  Future<Duration?> _deliver(
    StoreTableStateOperation operation,
    int failures,
  ) async {
    final StoreTableStateOutcome outcome;
    _setSending(true);
    try {
      outcome = switch (operation) {
        StoreTableStatePut(:final tableId, :final savedAt, :final checkout) =>
          (await _client.tableStates.save(
                tableId,
                savedAt: savedAt,
                checkout: checkout,
              )).isSaved
              ? StoreTableStateOutcome.saved
              : StoreTableStateOutcome.stale,
        StoreTableStateDelete(:final tableId) =>
          await _client.tableStates
              .delete(tableId)
              .then((_) => StoreTableStateOutcome.deleted),
      };
    } on StoreApiException catch (error, stackTrace) {
      return await _failed(operation, error, stackTrace, failures);
    } finally {
      _setSending(false);
    }
    await _serial(() => _outbox.removeOldest(operation));
    _lastError = null;
    _guard(() => onCompleted?.call(operation.tableId, outcome));
    _notify();
    return null;
  }

  Future<Duration?> _failed(
    StoreTableStateOperation operation,
    StoreApiException error,
    StackTrace stackTrace,
    int failures,
  ) async {
    _record(error, stackTrace);
    final isPut = operation is StoreTableStatePut;
    Duration uncertain() {
      if (isPut) {
        final until = _firstSendAt!.add(uncertainPutWait);
        final held = _barrierUntil;
        _barrierUntil = held != null && held.isAfter(until) ? held : until;
      }
      return _backoff(failures);
    }

    switch (error) {
      case StoreUnauthenticatedException() ||
          StoreInvalidKeyException() ||
          StoreForbiddenException() ||
          StoreOperatorNotAllowedException():
        _pause(error, automatic: false);
        return Duration.zero;
      case StoreDisabledException():
        _pause(error, automatic: true);
        return Duration.zero;
      case StoreRateLimitedException():
        final asked = error.retryAfter;
        return asked == null ? _backoff(failures) : _retryWait(asked);
      case StoreServiceUnavailableException():
        final asked = error.retryAfter;
        final wait = uncertain();
        return asked == null ? wait : _retryWait(asked);
      case StoreServerException() || StoreNetworkException():
        return uncertain();
      case StoreUnexpectedResponseException()
          when (error.statusCode ?? 200) < 300 || error.statusCode == 408:
        // A success whose body cannot be read, or a timeout of the server: the
        // write may have happened or may still be running.
        return uncertain();
      case StoreConflictException() when isPut && _isKnownConflict(error):
      case StorePayloadTooLargeException() when isPut:
      case StoreUnsupportedMediaTypeException() when isPut:
      case StoreValidationException() when isPut:
        await _serial(() => _outbox.removeOldest(operation));
        _guard(
          () => onRejected?.call(
            StoreTableStateRejection(
              operation: operation,
              error: error,
              reason: _reasonOf(error),
            ),
          ),
        );
        return null;
      default:
        // `404`, `405`, `400`, a redirect, an unknown `409`, any refusal of a
        // `DELETE`: nothing is dropped; wait and try the same operation again.
        _pause(error, automatic: true);
        return Duration.zero;
    }
  }

  static bool _isKnownConflict(StoreConflictException error) =>
      error.isTableStatesLimit || error.isTableStateConflict;

  static StoreTableStateRejectionReason _reasonOf(StoreApiException error) =>
      switch (error) {
        StoreConflictException(isTableStatesLimit: true) =>
          StoreTableStateRejectionReason.limitReached,
        StoreConflictException(isTableStateConflict: true) =>
          StoreTableStateRejectionReason.keyHeldElsewhere,
        StorePayloadTooLargeException() =>
          StoreTableStateRejectionReason.tooLarge,
        StoreValidationException() => StoreTableStateRejectionReason.invalid,
        _ => StoreTableStateRejectionReason.other,
      };

  // ---------------------------------------------------------------- helpers

  /// Pauses the queue; with [automatic] it tries again by itself after
  /// [disabledRetry] (never while stopped).
  void _pause(StoreApiException error, {required bool automatic}) {
    _blocked = error;
    _retryTimer?.cancel();
    _retryTimer = automatic && !_stopped
        ? _scheduler.schedule(disabledRetry, _unblock)
        : null;
    _notify();
  }

  void _unblock() {
    _retryTimer?.cancel();
    _retryTimer = null;
    _blocked = null;
    _notify();
    _kick();
  }

  /// Runs a callback of the application: whatever it throws is reported, never
  /// propagated.
  void _guard(void Function() callback) {
    try {
      callback();
    } on Object catch (error, stackTrace) {
      _callbackFailures++;
      _lastError = error;
      _guardError(error, stackTrace);
    }
  }

  void _guardError(Object error, StackTrace stackTrace) {
    try {
      onError?.call(error, stackTrace);
    } on Object {
      // `onError` itself failed: it is only counted.
      _callbackFailures++;
    }
  }

  void _record(Object error, StackTrace stackTrace) {
    _lastError = error;
    _guardError(error, stackTrace);
    _notify();
  }

  void _setSending(bool value) {
    if (_sending == value) return;
    _sending = value;
    _notify();
  }

  /// A wait asked by the cloud: at least 1 second, at most 15 minutes, plus a
  /// random 0-50% so that many stores do not return together.
  Duration _retryWait(Duration asked) {
    final ms = asked.inMilliseconds.clamp(1000, 15 * 60 * 1000);
    return Duration(milliseconds: ms + _random.nextInt(ms ~/ 2 + 1));
  }

  Duration _backoff(int attempt) {
    final cap = min(_maxBackoffMs, _minBackoffMs << (attempt + 1));
    return Duration(
      milliseconds: _minBackoffMs + _random.nextInt(cap - _minBackoffMs + 1),
    );
  }

  Future<void> _sleep(Duration delay) {
    if (_stopped) return Future.value();
    final sleep = _Sleep();
    sleep.timer = _scheduler.schedule(delay, sleep.wake);
    _sleeps.add(sleep);
    sleep.completer.future.whenComplete(() => _sleeps.remove(sleep));
    return sleep.completer.future;
  }

  void _notify() {
    final callback = onStateChanged;
    if (callback != null) _guard(() => callback(state));
  }
}

/// A wait that `stop` can cut short.
final class _Sleep {
  final Completer<void> completer = Completer<void>();
  late Timer timer;

  void wake() {
    timer.cancel();
    if (!completer.isCompleted) completer.complete();
  }
}
