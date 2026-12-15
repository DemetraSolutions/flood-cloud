/// Injectable clock and timers, so that tests control time.
library;

import 'dart:async';

/// Source of time for the stream watchdog and the event consumer.
abstract interface class StoreScheduler {
  /// Current time.
  DateTime now();

  /// Runs [callback] once after [delay]; cancel the returned timer to drop it.
  Timer schedule(Duration delay, void Function() callback);
}

/// The real clock and timers.
final class SystemStoreScheduler implements StoreScheduler {
  /// Creates the scheduler.
  const SystemStoreScheduler();

  @override
  DateTime now() => DateTime.now();

  @override
  Timer schedule(Duration delay, void Function() callback) =>
      Timer(delay, callback);
}
