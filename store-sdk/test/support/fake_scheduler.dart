import 'dart:async';

import 'package:flood_store_sdk/flood_store_sdk.dart';

/// Deterministic clock: timers fire only when the test moves time.
final class FakeScheduler implements StoreScheduler {
  FakeScheduler([DateTime? start]) : _now = start ?? DateTime.utc(2026, 12, 15);

  DateTime _now;
  final List<_FakeTimer> _timers = [];

  @override
  DateTime now() => _now;

  @override
  Timer schedule(Duration delay, void Function() callback) {
    final timer = _FakeTimer(_now.add(delay), delay, callback);
    _timers.add(timer);
    return timer;
  }

  /// Whether a timer created with exactly [delay] is still waiting.
  bool hasTimer(Duration delay) =>
      _timers.any((t) => t.isActive && t.delay == delay);

  /// Number of timers waiting.
  int get pending => _timers.where((t) => t.isActive).length;

  /// Moves time forward, firing the due timers in order and letting the
  /// microtasks they cause run.
  Future<void> elapse(Duration duration) async {
    final target = _now.add(duration);
    while (true) {
      final due =
          _timers.where((t) => t.isActive && !t.at.isAfter(target)).toList()
            ..sort((a, b) => a.at.compareTo(b.at));
      if (due.isEmpty) break;
      final timer = due.first;
      if (timer.at.isAfter(_now)) _now = timer.at;
      timer.fire();
      await Future<void>.delayed(Duration.zero);
    }
    _now = target;
    await Future<void>.delayed(Duration.zero);
  }
}

final class _FakeTimer implements Timer {
  _FakeTimer(this.at, this.delay, this._callback);

  final DateTime at;
  final Duration delay;
  final void Function() _callback;
  bool _active = true;

  void fire() {
    _active = false;
    _callback();
  }

  @override
  void cancel() => _active = false;

  @override
  bool get isActive => _active;

  @override
  int get tick => 0;
}
