import 'dart:async';
import 'dart:math';

import 'package:flood_store_sdk/flood_store_sdk.dart';

import 'fake_cloud.dart';
import 'fixtures.dart';

/// Always the longest wait: deterministic backoff.
final class MaxRandom implements Random {
  @override
  int nextInt(int max) => max - 1;

  @override
  double nextDouble() => 0.999;

  @override
  bool nextBool() => true;
}

/// A numbered events register behind the fake cloud, as the real one behaves.
final class Register {
  final List<Map<String, Object?>> events = [];
  int? acknowledged;

  /// Reads with `after` below this are `409 eventsExpired`.
  int expiredBelow = 0;

  /// Answers used before the normal one.
  final List<Reply> eventsReplies = [];
  final List<Reply> ackReplies = [];
  final List<Reply> positionReplies = [];

  /// When set, the next events read waits for it.
  Completer<void>? gate;

  /// Breaks the connection of the next events read.
  bool resetNext = false;

  int get last => events.isEmpty ? 0 : events.last['seq']! as int;

  /// Adds an order event and returns its `seq`.
  int addOrder(
    String id, {
    String type = 'order.created',
    Object? current = _same,
  }) {
    final seq = last + 1;
    events.add(
      eventJson(
        seq,
        type: type,
        id: id,
        current: identical(current, _same)
            ? orderJson(id: id, canceled: type == 'order.canceled')
            : current,
      ),
    );
    return seq;
  }

  void install(FakeCloud cloud) {
    cloud.route('GET', '/v1/store-context/events', (request, response) async {
      final held = gate;
      if (held != null) {
        gate = null;
        await held.future;
      }
      if (resetNext) {
        resetNext = false;
        (await response.detachSocket(writeHeaders: false)).destroy();
        return;
      }
      if (eventsReplies.isNotEmpty) {
        return sendReply(response, eventsReplies.removeAt(0));
      }
      final after = int.parse(request.query['after']!);
      if (after > last || after < expiredBelow) {
        return sendReply(
          response,
          errorReply(
            409,
            'CONFLICT',
            details: [
              {'field': 'after', 'issue': 'eventsExpired'},
            ],
          ),
        );
      }
      final pending = events.where((e) => (e['seq']! as int) > after).toList();
      final page = pending.take(50).toList();
      final more = pending.length > page.length;
      return sendReply(
        response,
        Reply(200, eventsPage(page, next: more ? '${page.last['seq']}' : null)),
      );
    });
    cloud.route('GET', '/v1/store-context/events/position', (_, response) {
      if (positionReplies.isNotEmpty) {
        return sendReply(response, positionReplies.removeAt(0));
      }
      return sendReply(
        response,
        Reply(200, envelope({'last': last, 'acknowledged': acknowledged})),
      );
    });
    cloud.route('PUT', '/v1/store-context/events/position', (
      request,
      response,
    ) {
      if (ackReplies.isNotEmpty) {
        return sendReply(response, ackReplies.removeAt(0));
      }
      final value =
          (request.json! as Map<String, Object?>)['acknowledged']! as int;
      if (value > last) {
        return sendReply(response, errorReply(422, 'VALIDATION_ERROR'));
      }
      acknowledged = max(acknowledged ?? 0, value);
      return sendReply(response, const Reply(204));
    });
  }
}

const Object _same = Object();

/// The local database of the application, in memory.
final class FakeSink implements StoreEventSink {
  FakeSink([this.saved]);

  int? saved;
  final List<(List<StoreEvent>, int)> applied = [];
  final List<int> resyncs = [];
  Object? applyError;
  Object? resyncError;

  @override
  Future<int?> cursor() async => saved;

  @override
  Future<void> apply(List<StoreEvent> events, int cursor) async {
    if (applyError case final error?) throw error;
    applied.add((events, cursor));
    saved = cursor;
  }

  @override
  Future<void> resync(int last) async {
    if (resyncError case final error?) throw error;
    resyncs.add(last);
    saved = last;
  }

  List<int> get seqs => [
    for (final (events, _) in applied) ...events.map((e) => e.seq),
  ];
}

/// Everything the application can observe of a consumer.
final class Observed {
  final List<String> log = [];
  final List<StoreConsumerState> states = [];
  final List<Object> errors = [];
}
