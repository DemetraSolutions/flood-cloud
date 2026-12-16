/// Consumer of the events register of the store (`doc/Store-API.md` §4.18).
library;

import 'dart:async';
import 'dart:math';

import 'client.dart';
import 'errors.dart';
import 'events_stream.dart';
import 'models.dart';
import 'scheduler.dart';

/// What the application provides to the consumer: its local database.
///
/// The library does not know the database of the store. The application
/// implements these three operations; the guarantees of the register (the
/// effect happens once) depend on how it does it.
abstract interface class StoreEventSink {
  /// The saved cursor (the last `seq` applied), `null` on the first start or
  /// when the local data were lost.
  Future<int?> cursor();

  /// **Rule 2.** In **one local transaction** applies [events] to the
  /// resources they name (`resource.id`) **and** saves [cursor] (the `seq` of
  /// the last event). Either both happen or none.
  ///
  /// **Rules 3 and 4.** Decide on `event.current`, not on `event.type`: an
  /// order whose `current` is already `canceled` is not printed. Prints,
  /// sounds and notices must not start from here: write them in a local
  /// queue, with key `resource.id` + action, **in the same transaction**, and
  /// let a worker run them. A reread then never repeats an effect.
  ///
  /// Events of an unknown `type` arrive too: ignore them (the cursor still
  /// advances). If this throws, nothing is saved and the cursor does not move;
  /// the consumer reports the error and reads again later.
  Future<void> apply(List<StoreEvent> events, int cursor);

  /// Realignment (first start, lost local data, `eventsExpired`). The consumer
  /// has just read the position and passes its [last]. Reload now the open
  /// orders (`StoreClient.integrationOrders(open: true)`) and the reservations
  /// from today (`StoreClient.tableReservations`), read **all pages** before
  /// touching the local data, then replace them **and** save [last] as the
  /// cursor in one transaction.
  ///
  /// Do not queue effects (prints) for orders already worked on before.
  Future<void> resync(int last);
}

/// Snapshot of the state of a [StoreEventConsumer].
final class StoreConsumerState {
  /// Creates a snapshot.
  const StoreConsumerState({
    required this.running,
    required this.connected,
    this.cursor,
    this.lastError,
    this.fatal,
  });

  /// Between `start` and the end of `stop`.
  final bool running;

  /// The real-time stream is open (`ready` received).
  final bool connected;

  /// Last `seq` applied, `null` before the first read.
  final int? cursor;

  /// Last error, until a reading succeeds. For the log: for an API error use
  /// its status, code and `requestId`.
  final Object? lastError;

  /// Set when the key was lost (`401`): the consumer stopped and a new
  /// activation is needed.
  final StoreApiException? fatal;
}

/// Reads the events of the store and gives them to a [StoreEventSink],
/// following the ten rules of `doc/Store-API.md` §4.18.
///
/// What it does for the application:
/// - **1** one reading at a time; notices that arrive during a reading
///   cause one more reading at the end;
/// - **5** confirms the position after the save, in the background, retrying
///   on failure;
/// - **6** reads at start, at every `ready` and `sync`, and every 60 seconds;
/// - **7** a stream silent for 45 seconds is dead: the socket is closed
///   and a new one opened;
/// - **8** reconnects after `retryAfterMs` of `close` (at least 60 seconds
///   after `replaced`), after `Retry-After`, or with a random growing wait of
///   1 to 30 seconds, back to 1 after 60 seconds of stable connection;
/// - **9** `401` stops with [StoreConsumerState.fatal]; `403 STORE_DISABLED`
///   keeps the key and retries every 5 minutes;
/// - **10** without network it keeps trying and restarts from the cursor;
/// - the realignment of the first start and of `eventsExpired`.
///
/// Rules 2, 3 and 4 belong to the application (see [StoreEventSink]).
/// Callbacks run synchronously inside the consumer: they must be quick and
/// must not throw.
final class StoreEventConsumer {
  /// Creates a consumer. [scheduler] and [random] can be replaced in tests.
  StoreEventConsumer({
    required this._client,
    required this._sink,
    this._scheduler = const SystemStoreScheduler(),
    Random? random,
    this.onStateChanged,
    this.onConnected,
    this.onDisconnected,
    this.onApplied,
    this.onAcknowledged,
    this.onError,
  }) : _random = random ?? Random();

  /// Seconds between two readings even with the stream open (rule 6).
  static const pollInterval = Duration(seconds: 60);

  /// Pause after `403 STORE_DISABLED` (rule 9).
  static const disabledRetry = Duration(minutes: 5);

  /// Minimum wait after `replaced` (rule 8).
  static const replacedWait = Duration(seconds: 60);

  /// Connection time after which the growing wait starts again from 1 second.
  static const stableAfter = Duration(seconds: 60);

  static const _pageLimit = 50;
  static const _minBackoffMs = 1000;
  static const _maxBackoffMs = 30000;

  /// Called at every change of the state.
  final void Function(StoreConsumerState state)? onStateChanged;

  /// Called when the stream is open (`ready`).
  final void Function()? onConnected;

  /// Called when an open stream ends, with a reason: the `close` reason
  /// (`renew`, `shutdown`, `replaced`, `unauthorized`), `timeout`, `error` or
  /// `stopped`. After `replaced` another process may be using the same key:
  /// tell the operator.
  final void Function(String reason)? onDisconnected;

  /// Called after events (or a realignment) were saved, with the new cursor.
  final void Function(int cursor)? onApplied;

  /// Called after the cloud accepted the confirmation of position.
  final void Function(int seq)? onAcknowledged;

  /// Called for every error the consumer handles (reading, stream, ack). Log
  /// the status, `code` and `requestId` of a [StoreApiException], never more.
  final void Function(Object error, StackTrace stackTrace)? onError;

  final StoreClient _client;
  final StoreEventSink _sink;
  final StoreScheduler _scheduler;
  final Random _random;

  bool _running = false;
  bool _stopped = true;
  bool _connected = false;
  Object? _lastError;
  StoreApiException? _fatal;
  int? _cursor;
  int? _publishedCursor;

  Future<void>? _streamLoop;
  Future<void>? _readFuture;
  Future<void>? _ackFuture;
  bool _reading = false;
  bool _readAgain = false;
  bool _acking = false;
  int? _ackTarget;
  int? _acked;

  StoreEventStream? _stream;
  Completer<void>? _abort;
  Timer? _tick;
  DateTime? _blockedUntil;
  DateTime? _connectedAt;
  int _attempt = 0;
  final Set<_Sleep> _sleeps = {};

  /// The current state.
  StoreConsumerState get state => StoreConsumerState(
    running: _running,
    connected: _connected,
    cursor: _publishedCursor,
    lastError: _lastError,
    fatal: _fatal,
  );

  /// Starts reading and listening. It does nothing if already running. After
  /// a fatal state (`401`) save the new key, make sure `stop` completed and
  /// call it again.
  void start() {
    if (_running) return;
    _running = true;
    _stopped = false;
    _fatal = null;
    _lastError = null;
    _cursor = null;
    _ackTarget = null;
    _acked = null;
    _attempt = 0;
    _blockedUntil = null;
    _notify();
    _armTick();
    _requestRead();
    _streamLoop = _runStreamLoop();
  }

  /// Stops: closes the socket, cancels the waits and returns when the
  /// operations in progress (a save in progress included) are over.
  Future<void> stop() async {
    if (!_running) return;
    _halt();
    await Future.wait([?_streamLoop, ?_readFuture, ?_ackFuture]);
    _running = false;
    _notify();
  }

  // ----------------------------------------------------------------- reading

  void _requestRead() {
    if (_stopped) return;
    final blocked = _blockedUntil;
    if (blocked != null && _scheduler.now().isBefore(blocked)) return;
    if (_reading) {
      _readAgain = true; // rule 1: at most one more reading
      return;
    }
    _reading = true;
    _readFuture = _readLoop();
  }

  Future<void> _readLoop() async {
    try {
      do {
        _readAgain = false;
        await _readOnce();
      } while (_readAgain && !_stopped);
    } on Object catch (error, stackTrace) {
      _readAgain = false;
      _record(error, stackTrace);
    } finally {
      _reading = false;
    }
  }

  Future<void> _readOnce() async {
    _cursor ??= await _sink.cursor();
    if (_cursor == null) await _realign();
    var cursor = _cursor!;
    while (!_stopped) {
      final StoreEventsPage page;
      try {
        page = await _client.listEvents(after: cursor, limit: _pageLimit);
      } on StoreConflictException catch (error) {
        if (!error.isEventsExpired) rethrow;
        await _realign();
        cursor = _cursor!;
        continue;
      }
      // Rule 2: a `seq` at or below the cursor (or repeated) is dropped.
      final fresh = <StoreEvent>[];
      var saved = cursor;
      for (final event in page.events) {
        if (event.seq > saved) {
          fresh.add(event);
          saved = event.seq;
        }
      }
      if (fresh.isNotEmpty) {
        await _sink.apply(fresh, saved);
        cursor = saved;
        _cursor = saved;
        _applied(saved);
        _ack(saved);
      }
      if (page.next == null || fresh.isEmpty) break;
    }
    if (_ackTarget == null) _ack(cursor); // after a restart: confirm anyway
    _lastError = null;
    _blockedUntil = null;
    _notify();
  }

  /// Procedure of the first start and of `eventsExpired`: position first, then
  /// the data (the sink), save, confirm, even if `last` is 0.
  Future<void> _realign() async {
    final position = await _client.position();
    await _sink.resync(position.last);
    _cursor = position.last;
    _applied(position.last);
    _ack(position.last);
  }

  void _applied(int cursor) {
    _publishedCursor = cursor;
    onApplied?.call(cursor);
    _notify();
  }

  // ------------------------------------------------------------------- ack

  void _ack(int seq) {
    _ackTarget = seq;
    if (_acking) return;
    _acking = true;
    _ackFuture = _ackLoop();
  }

  Future<void> _ackLoop() async {
    var failures = 0;
    try {
      while (!_stopped && _ackTarget != _acked) {
        final target = _ackTarget!;
        try {
          await _client.acknowledge(target);
          _acked = target;
          failures = 0;
          onAcknowledged?.call(target);
        } on Object catch (error, stackTrace) {
          final wait = _record(error, stackTrace);
          if (_stopped) break;
          await _sleep(wait ?? _backoff(failures));
          failures = min(failures + 1, 10);
        }
      }
    } finally {
      _acking = false;
    }
  }

  // ---------------------------------------------------------------- stream

  Future<void> _runStreamLoop() async {
    while (!_stopped) {
      Duration? wait;
      Duration? closeRetry;
      Object? failure;
      StackTrace? failureTrace;
      var reason = 'error';
      StoreEventStream? stream;
      final abort = _abort = Completer<void>();
      try {
        stream = await _client.openEventStream(abortWhen: abort.future);
        if (_stopped) break;
        _stream = stream;
        final (:closeReason, :closeWait) = await _consume(stream);
        reason = closeReason;
        closeRetry = closeWait;
      } on Object catch (error, stackTrace) {
        failure = error;
        failureTrace = stackTrace;
        if (error is StoreNetworkException && error.isTimeout) {
          reason = 'timeout';
        }
      } finally {
        stream?.close();
        _stream = null;
      }
      final stable = _disconnected(_stopped ? 'stopped' : reason);
      if (_stopped) break; // stopped by the application: the error is expected
      if (failure != null) {
        wait =
            _record(failure, failureTrace!, streamOpening: true) ??
            _nextBackoff();
        if (_stopped) break; // a fatal error stopped the consumer
      } else {
        wait = _retryWait(closeRetry!);
        if (reason == 'replaced') wait = _longest(wait, replacedWait);
        // Closes that come one after the other back off like errors.
        if (!stable) wait = _longest(wait, _nextBackoff());
      }
      await _sleep(_longest(wait, _blockedRemaining()));
    }
  }

  Future<({String closeReason, Duration closeWait})> _consume(
    StoreEventStream stream,
  ) async {
    await for (final message in stream.messages) {
      switch (message) {
        case StoreStreamReady():
          _connectedAt = _scheduler.now();
          _connected = true;
          _notify();
          onConnected?.call();
          _requestRead();
        case StoreStreamSync():
          _requestRead();
        case StoreStreamClose(:final reason, :final retryAfter):
          return (closeReason: reason, closeWait: retryAfter);
      }
    }
    return (closeReason: 'stopped', closeWait: Duration.zero);
  }

  /// Returns whether the connection that ended had been up for the stable
  /// window; in that case the growing wait starts again.
  bool _disconnected(String reason) {
    final since = _connectedAt;
    _connectedAt = null;
    final stable =
        since != null && _scheduler.now().difference(since) >= stableAfter;
    if (stable) _attempt = 0;
    if (_connected) {
      _connected = false;
      _notify();
      onDisconnected?.call(reason);
    }
    return stable;
  }

  // ---------------------------------------------------------------- errors

  /// Reports [error]; returns the wait that the cloud asked for (cut to the
  /// allowed range and with jitter), `Duration.zero` for a fatal error, or
  /// `null` when the ordinary growing wait applies.
  ///
  /// A `429` or `503` met while opening the stream (see [streamOpening])
  /// delays only the reconnections: the readings go to other pods and may
  /// continue. `STORE_DISABLED` stops both.
  Duration? _record(
    Object error,
    StackTrace stackTrace, {
    bool streamOpening = false,
  }) {
    _lastError = error;
    onError?.call(error, stackTrace);
    _notify();
    switch (error) {
      case StoreUnauthenticatedException() || StoreInvalidKeyException():
        _fail(error as StoreApiException);
        return Duration.zero;
      case StoreDisabledException():
        _block(disabledRetry);
        return disabledRetry;
      case StoreRateLimitedException(retryAfter: final asked?) ||
          StoreServiceUnavailableException(retryAfter: final asked?):
        final wait = _retryWait(asked);
        if (!streamOpening) _block(wait);
        return wait;
      default:
        return null;
    }
  }

  /// A wait asked by the cloud: at least 1 second, at most 15 minutes, plus a
  /// random 0-50% so that many stores do not return together.
  Duration _retryWait(Duration asked) {
    final ms = asked.inMilliseconds.clamp(1000, 15 * 60 * 1000);
    return Duration(milliseconds: ms + _random.nextInt(ms ~/ 2 + 1));
  }

  void _fail(StoreApiException error) {
    if (_fatal != null) return;
    _fatal = error;
    _notify();
    unawaited(stop());
  }

  void _block(Duration wait) => _blockedUntil = _scheduler.now().add(wait);

  Duration _blockedRemaining() {
    final until = _blockedUntil;
    return until == null ? Duration.zero : until.difference(_scheduler.now());
  }

  Duration _backoff(int attempt) {
    final cap = min(_maxBackoffMs, _minBackoffMs << (attempt + 1));
    return Duration(
      milliseconds: _minBackoffMs + _random.nextInt(cap - _minBackoffMs + 1),
    );
  }

  Duration _nextBackoff() {
    final wait = _backoff(_attempt);
    _attempt = min(_attempt + 1, 10);
    return wait;
  }

  static Duration _longest(Duration a, Duration b) => a >= b ? a : b;

  // --------------------------------------------------------------- lifecycle

  void _armTick() {
    _tick = _scheduler.schedule(pollInterval, () {
      _requestRead();
      if (!_stopped) _armTick();
    });
  }

  void _halt() {
    _stopped = true;
    _tick?.cancel();
    if (_abort case final abort? when !abort.isCompleted) abort.complete();
    for (final sleep in _sleeps.toList()) {
      sleep.wake();
    }
    _stream?.close();
  }

  Future<void> _sleep(Duration delay) {
    final sleep = _Sleep();
    sleep.timer = _scheduler.schedule(delay, sleep.wake);
    _sleeps.add(sleep);
    sleep.completer.future.whenComplete(() => _sleeps.remove(sleep));
    return sleep.completer.future;
  }

  void _notify() => onStateChanged?.call(state);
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
