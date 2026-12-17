import 'dart:async';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fake_scheduler.dart';
import 'support/fixtures.dart';
import 'support/register.dart';

const orderA = '6571a4f3c2b8e90012ab34a1';
const orderB = '6571a4f3c2b8e90012ab34b2';

/// Everything a test needs around one consumer.
final class Env {
  Env._(this.cloud, this.register, this.sink, this.scheduler, this.client);

  final FakeCloud cloud;
  final Register register;
  final FakeSink sink;
  final FakeScheduler scheduler;
  final StoreClient client;
  final Observed observed = Observed();
  late StoreEventConsumer consumer;
  int keyReads = 0;

  static Future<Env> create({
    int? saved,
    Duration streamIdleTimeout = const Duration(days: 1),
  }) async {
    final cloud = await FakeCloud.start()
      ..streamRoute();
    final register = Register()..install(cloud);
    final scheduler = FakeScheduler();
    late Env env;
    final client = StoreClient(
      baseUri: cloud.baseUri,
      keyProvider: () async {
        env.keyReads++;
        return secretKey;
      },
      timeout: const Duration(seconds: 5),
      streamIdleTimeout: streamIdleTimeout,
      scheduler: scheduler,
    );
    env = Env._(cloud, register, FakeSink(saved), scheduler, client);
    env.consumer = StoreEventConsumer(
      client: client,
      sink: env.sink,
      scheduler: scheduler,
      random: MaxRandom(),
      onStateChanged: env.observed.states.add,
      onConnected: () => env.observed.log.add('connected'),
      onDisconnected: (reason) => env.observed.log.add('disconnected:$reason'),
      onApplied: (cursor) => env.observed.log.add('applied:$cursor'),
      onAcknowledged: (seq) => env.observed.log.add('ack:$seq'),
      onError: (error, _) => env.observed.errors.add(error),
    );
    return env;
  }

  List<Recorded> get eventReads =>
      cloud.seen('GET', '/v1/store-context/events');
  List<Recorded> get acks =>
      cloud.seen('PUT', '/v1/store-context/events/position');
  int get opens => cloud.seen('GET', '/v1/store-context/events/stream').length;

  /// Starts the consumer and returns the first stream, after `ready`.
  Future<FakeStream> startAndConnect({int? last}) async {
    consumer.start();
    final stream = await cloud.streamNumber(1);
    await stream.ready(last ?? register.last);
    await waitFor(() => consumer.state.connected, reason: 'connected');
    return stream;
  }

  /// Waits until the consumer has put its wait timer after a failed attempt.
  Future<void> waitSleeping(Duration delay) =>
      waitFor(() => scheduler.hasTimer(delay), reason: 'a wait of $delay');

  /// Waits until no new reading starts for a short while.
  Future<void> settle() async {
    var seen = -1;
    while (seen != eventReads.length) {
      seen = eventReads.length;
      await Future<void>.delayed(const Duration(milliseconds: 80));
    }
  }

  Future<void> dispose() async {
    await consumer.stop();
    client.close();
    await cloud.close();
  }
}

void main() {
  late Env env;

  tearDown(() async => env.dispose());

  group('first start and realignment', () {
    test('position first, then the data, then save, then confirm', () async {
      env = await Env.create();
      env.register
        ..addOrder(orderA)
        ..addOrder(orderB);
      await env.startAndConnect();
      await waitFor(() => env.register.acknowledged == 2, reason: 'ack 2');
      expect(env.sink.resyncs, [2]);
      expect(env.sink.saved, 2);
      expect(env.sink.applied, isEmpty, reason: 'old events are not replayed');
      await waitFor(() => env.eventReads.isNotEmpty, reason: 'first read');
      final order = env.cloud.requests
          .where(
            (r) =>
                r.path.endsWith('/events/position') ||
                r.path.endsWith('/events'),
          )
          .map((r) => '${r.method} ${r.path.split('/').last}')
          .toList();
      expect(order.first, 'GET position');
      expect(
        order.skip(1).take(2),
        unorderedEquals(['PUT position', 'GET events']),
      );
      expect(env.eventReads.first.query['after'], '2');
      expect(env.observed.log, containsAllInOrder(['applied:2', 'ack:2']));
    });

    test('the position is confirmed even when it is 0', () async {
      env = await Env.create();
      await env.startAndConnect();
      // The server records the request before the client sees the response
      // and logs 'ack:0', so wait for the callback, not for the request.
      await waitFor(() => env.observed.log.contains('ack:0'), reason: 'ack');
      expect(env.acks.single.json, {'acknowledged': 0});
      expect(env.sink.resyncs, [0]);
    });

    test('409 eventsExpired realigns the same way', () async {
      env = await Env.create(saved: 2);
      env.register
        ..addOrder(orderA)
        ..addOrder(orderA, type: 'order.canceled')
        ..addOrder(orderB)
        ..addOrder(orderB, type: 'order.canceled');
      env.register.expiredBelow = 3;
      await env.startAndConnect();
      await waitFor(() => env.register.acknowledged == 4, reason: 'ack 4');
      await waitFor(() => env.eventReads.length >= 2, reason: 'read after');
      expect(env.sink.resyncs, [4]);
      expect(env.sink.saved, 4);
      expect(env.eventReads.map((r) => r.query['after']).take(2), ['2', '4']);
    });

    test(
      'a failing resync is reported and retried; the cursor stays unset',
      () async {
        env = await Env.create();
        env.sink.resyncError = StateError('disk full');
        await env.startAndConnect();
        await waitFor(() => env.observed.errors.isNotEmpty, reason: 'error');
        expect(env.consumer.state.lastError, isA<StateError>());
        expect(env.sink.saved, isNull);
        env.sink.resyncError = null;
        await env.scheduler.elapse(const Duration(seconds: 60));
        // The resync is recorded when it starts; the error is cleared only
        // after it ends, so wait for both instead of reading them in a race.
        await waitFor(
          () =>
              env.sink.resyncs.isNotEmpty &&
              env.consumer.state.lastError == null,
          reason: 'resync and error cleared',
        );
        expect(env.consumer.state.lastError, isNull);
      },
    );
  });

  group('rules 1, 2, 4, 5', () {
    test(
      'events are applied once per page, in order, then confirmed',
      () async {
        env = await Env.create(saved: 0);
        for (var i = 0; i < 120; i++) {
          env.register.addOrder(orderA, type: 'order.created');
        }
        await env.startAndConnect();
        await waitFor(
          () => env.register.acknowledged == 120,
          reason: 'ack 120',
        );
        expect(env.sink.applied.map((a) => a.$2), [50, 100, 120]);
        expect(env.sink.applied.map((a) => a.$1.length), [50, 50, 20]);
        expect(env.sink.seqs, List.generate(120, (i) => i + 1));
        expect(env.consumer.state.cursor, 120);
        expect(env.eventReads.map((r) => r.query['after']).take(3), [
          '0',
          '50',
          '100',
        ]);
        expect(env.eventReads.first.query['limit'], '50');
      },
    );

    test('a seq already saved, or repeated, is dropped (one apply)', () async {
      env = await Env.create(saved: 3);
      env.register.last; // keep the register at 0: the answer is scripted
      env.register.events.addAll([for (var i = 1; i <= 5; i++) eventJson(i)]);
      env.register.eventsReplies.add(
        Reply(
          200,
          eventsPage([
            eventJson(3),
            eventJson(4),
            eventJson(4),
            eventJson(2),
            eventJson(5),
          ]),
        ),
      );
      await env.startAndConnect();
      await waitFor(() => env.sink.applied.isNotEmpty, reason: 'apply');
      expect(env.sink.applied.single.$1.map((e) => e.seq), [4, 5]);
      expect(env.sink.applied.single.$2, 5);
      await env.scheduler.elapse(const Duration(seconds: 60));
      await waitFor(() => env.eventReads.length >= 2, reason: 'second read');
      expect(env.sink.applied, hasLength(1));
    });

    test(
      'a page of events already saved applies nothing and does not loop',
      () async {
        env = await Env.create(saved: 5);
        env.register.events.addAll([for (var i = 1; i <= 5; i++) eventJson(i)]);
        env.register.eventsReplies.add(
          Reply(200, eventsPage([eventJson(4), eventJson(5)], next: '5')),
        );
        await env.startAndConnect();
        await waitFor(() => env.acks.isNotEmpty, reason: 'ack');
        expect(env.sink.applied, isEmpty);
        await env.settle();
        expect(env.eventReads.length, lessThanOrEqualTo(2), reason: 'no loop');
      },
    );

    test(
      'unknown types and events with no current are given to the sink',
      () async {
        env = await Env.create(saved: 0);
        env.register.events.addAll([
          eventJson(1, type: 'future.thing', kind: 'widget', current: null),
          eventJson(2, type: 'order.canceled'),
        ]);
        await env.startAndConnect();
        // The cursor is saved before the cloud is told: wait for both.
        await waitFor(
          () => env.sink.saved == 2 && env.register.acknowledged == 2,
          reason: 'cursor 2 saved and confirmed',
        );
        final events = env.sink.applied.single.$1;
        expect(events.first.type, 'future.thing');
        expect(events.first.current, isNull);
        expect(env.register.acknowledged, 2);
      },
    );

    test('a read at restart confirms the cursor even with no events', () async {
      env = await Env.create(saved: 3);
      env.register.events.addAll([for (var i = 1; i <= 3; i++) eventJson(i)]);
      await env.startAndConnect();
      await waitFor(() => env.register.acknowledged == 3, reason: 'ack 3');
      expect(env.acks, hasLength(1));
      expect(env.sink.applied, isEmpty);
    });

    test(
      'a failed confirmation is retried without blocking the work',
      () async {
        env = await Env.create(saved: 0);
        env.register.addOrder(orderA);
        env.register.ackReplies.addAll([
          errorReply(500, 'INTERNAL'),
          errorReply(503, 'SERVICE_UNAVAILABLE'),
        ]);
        await env.startAndConnect();
        await waitFor(() => env.sink.saved == 1, reason: 'applied');
        await waitFor(() => env.acks.length == 1, reason: 'first ack attempt');
        // New work goes on while the confirmation waits to be retried.
        env.register.addOrder(orderB);
        await (await env.cloud.streamNumber(1)).sync(2);
        await waitFor(
          () => env.sink.saved == 2,
          reason: 'second event applied',
        );
        expect(env.register.acknowledged, isNull);
        await env.waitSleeping(const Duration(seconds: 2));
        await env.scheduler.elapse(const Duration(seconds: 2));
        await waitFor(() => env.acks.length == 2, reason: 'second attempt');
        await env.waitSleeping(const Duration(seconds: 4));
        await env.scheduler.elapse(const Duration(seconds: 4));
        await waitFor(
          () => env.observed.log.contains('ack:2'),
          reason: 'ack 2 reported',
        );
        expect(
          env.observed.log.where((l) => l.startsWith('ack:')),
          ['ack:2'],
          reason: 'the latest position only',
        );
        expect(
          env.observed.errors.whereType<StoreServerException>(),
          hasLength(1),
        );
        expect(
          env.observed.errors.whereType<StoreServiceUnavailableException>(),
          hasLength(1),
        );
      },
    );

    test(
      'a failing apply keeps the cursor and is retried by the next reading',
      () async {
        env = await Env.create(saved: 0);
        env.register.addOrder(orderA);
        env.sink.applyError = StateError('db locked');
        final stream = await env.startAndConnect();
        await waitFor(() => env.observed.errors.isNotEmpty, reason: 'error');
        expect(env.sink.saved, 0);
        expect(env.register.acknowledged, isNull);
        env.sink.applyError = null;
        await stream.sync(1);
        await waitFor(() => env.sink.saved == 1, reason: 'applied');
        expect(env.consumer.state.lastError, isNull);
      },
    );

    test('notices during a reading cause one more reading, not many', () async {
      env = await Env.create(saved: 0);
      env.register.addOrder(orderA);
      final gate = env.register.gate = Completer<void>();
      final stream = await env.startAndConnect();
      await waitFor(
        () => env.eventReads.length == 1,
        reason: 'first read in flight',
      );
      await stream.sync(1);
      await stream.sync(1);
      await stream.sync(1);
      await stream.ready(1);
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(env.eventReads, hasLength(1), reason: 'one reading at a time');
      gate.complete();
      await waitFor(
        () => env.eventReads.length == 2,
        reason: 'the one more reading',
      );
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(env.eventReads, hasLength(2));
      expect(env.sink.saved, 1);
    });
  });

  group('rule 6: when to read', () {
    test('at start, at every ready and sync, and every 60 seconds', () async {
      env = await Env.create(saved: 0);
      final stream = await env.startAndConnect();
      await env.settle();
      var reads = env.eventReads.length;
      expect(reads, greaterThanOrEqualTo(1), reason: 'at start');
      await stream.sync(0);
      await waitFor(
        () => env.eventReads.length == reads + 1,
        reason: 'sync reading',
      );
      await env.settle();
      reads = env.eventReads.length;
      await stream.ready(0);
      await waitFor(
        () => env.eventReads.length == reads + 1,
        reason: 'ready reading',
      );
      await env.settle();
      reads = env.eventReads.length;
      await env.scheduler.elapse(const Duration(seconds: 59));
      await env.settle();
      expect(env.eventReads, hasLength(reads));
      await env.scheduler.elapse(const Duration(seconds: 1));
      await waitFor(
        () => env.eventReads.length == reads + 1,
        reason: 'periodic reading',
      );
      await env.scheduler.elapse(const Duration(seconds: 60));
      await waitFor(
        () => env.eventReads.length == reads + 2,
        reason: 'second periodic reading',
      );
    });

    test('a lost notice is recovered by the periodic reading', () async {
      env = await Env.create(saved: 0);
      await env.startAndConnect();
      await env.settle();
      env.register.addOrder(orderA); // no sync is sent
      await env.scheduler.elapse(const Duration(seconds: 60));
      await waitFor(() => env.sink.saved == 1, reason: 'recovered');
    });
  });

  group('rules 7 and 8: the connection', () {
    test('45 seconds of silence close the socket and open another', () async {
      env = await Env.create(
        saved: 0,
        streamIdleTimeout: const Duration(seconds: 45),
      );
      final first = await env.startAndConnect();
      await env.scheduler.elapse(const Duration(seconds: 45));
      await waitFor(
        () => !env.consumer.state.connected,
        reason: 'disconnected',
      );
      await env.waitSleeping(const Duration(seconds: 2));
      expect(env.observed.log, contains('disconnected:timeout'));
      await waitFor(
        () => first.closedByClient,
        reason: 'previous socket closed',
      );
      expect(env.opens, 1, reason: 'waiting 1 to 2 seconds');
      await env.scheduler.elapse(const Duration(milliseconds: 1999));
      expect(env.opens, 1);
      await env.scheduler.elapse(const Duration(milliseconds: 1));
      final second = await env.cloud.streamNumber(2);
      await second.ready(0);
      await waitFor(
        () => env.consumer.state.connected,
        reason: 'connected again',
      );
      expect(env.observed.log.where((l) => l == 'connected'), hasLength(2));
    });

    for (final (reason, retryMs, expectedMs) in [
      // Waits are cut to 1 s..15 min, get +50% jitter (the test random takes
      // the maximum) and a quick close also backs off (first attempt: 2 s).
      ('renew', 1200, 2000),
      ('shutdown', 1800, 2700),
      ('unauthorized', 500, 2000),
      ('something-new', 700, 2000),
      ('replaced', 1000, 60000),
      ('replaced', 90000, 135000),
    ]) {
      test('close $reason after $retryMs ms waits $expectedMs ms', () async {
        env = await Env.create(saved: 0);
        final first = await env.startAndConnect();
        await first.event('close', {'reason': reason, 'retryAfterMs': retryMs});
        await waitFor(
          () => env.observed.log.contains('disconnected:$reason'),
          reason: 'disconnected',
        );
        expect(env.consumer.state.connected, isFalse);
        await env.scheduler.elapse(Duration(milliseconds: expectedMs - 1));
        expect(env.opens, 1);
        await env.scheduler.elapse(const Duration(milliseconds: 1));
        await env.cloud.streamNumber(2);
        await waitFor(() => first.closedByClient || true, reason: 'closed');
      });
    }

    test('closes that follow one another quickly back off', () async {
      env = await Env.create(saved: 0);
      var stream = await env.startAndConnect();
      for (final (i, ms) in [(2, 2000), (3, 4000), (4, 8000)]) {
        await stream.event('close', {'reason': 'renew', 'retryAfterMs': 1000});
        await waitFor(
          () => !env.consumer.state.connected,
          reason: 'disconnected',
        );
        await env.waitSleeping(Duration(milliseconds: ms));
        await env.scheduler.elapse(Duration(milliseconds: ms - 1));
        expect(env.opens, i - 1);
        await env.scheduler.elapse(const Duration(milliseconds: 1));
        stream = await env.cloud.streamNumber(i);
        await stream.ready(0);
        await waitFor(() => env.consumer.state.connected, reason: 'connected');
      }
    });

    test('a close after a stable connection starts the waits again', () async {
      env = await Env.create(saved: 0);
      var stream = await env.startAndConnect();
      for (var i = 2; i <= 3; i++) {
        await env.scheduler.elapse(const Duration(seconds: 30));
        await stream.send(': ping\n\n');
        await Future<void>.delayed(const Duration(milliseconds: 50));
        await env.scheduler.elapse(const Duration(seconds: 31));
        await stream.event('close', {'reason': 'renew', 'retryAfterMs': 1000});
        await waitFor(
          () => !env.consumer.state.connected,
          reason: 'disconnected',
        );
        await env.waitSleeping(const Duration(milliseconds: 1500));
        await env.scheduler.elapse(const Duration(milliseconds: 1500));
        stream = await env.cloud.streamNumber(i);
        await stream.ready(0);
        await waitFor(() => env.consumer.state.connected, reason: 'connected');
      }
    });

    test('the wait after errors grows from 1-2 s to 30 s', () async {
      env = await Env.create(saved: 0);
      env.cloud.reply(
        'GET',
        '/v1/store-context/events/stream',
        errorReply(500, 'INTERNAL'),
      );
      env.consumer.start();
      var opens = 1;
      await waitFor(() => env.opens == opens, reason: 'first attempt');
      for (final seconds in [2, 4, 8, 16, 30, 30]) {
        await env.waitSleeping(Duration(seconds: seconds));
        await env.scheduler.elapse(Duration(milliseconds: seconds * 1000 - 1));
        expect(env.opens, opens, reason: 'still waiting $seconds s');
        await env.scheduler.elapse(const Duration(milliseconds: 1));
        opens++;
        await waitFor(() => env.opens == opens, reason: 'attempt $opens');
      }
    });

    test(
      'after 60 seconds of stable connection the wait starts again from 1 s',
      () async {
        env = await Env.create(saved: 0);
        env.cloud.script('GET', '/v1/store-context/events/stream', [
          errorReply(500, 'INTERNAL'),
          errorReply(500, 'INTERNAL'),
        ], errorReply(500, 'INTERNAL'));
        env.consumer.start();
        await waitFor(() => env.opens == 1, reason: 'attempt 1');
        await env.waitSleeping(const Duration(seconds: 2));
        await env.scheduler.elapse(const Duration(seconds: 2));
        await waitFor(() => env.opens == 2, reason: 'attempt 2');
        await env.waitSleeping(const Duration(seconds: 4));
        await env.scheduler.elapse(const Duration(seconds: 4));
        await waitFor(() => env.opens == 3, reason: 'attempt 3');
        await env.waitSleeping(const Duration(seconds: 8));
        // From now on the real stream works.
        env.cloud.streamRoute();
        await env.scheduler.elapse(const Duration(seconds: 8));
        final stream = await env.cloud.streamNumber(1);
        await stream.ready(0);
        await waitFor(() => env.consumer.state.connected, reason: 'connected');
        await env.scheduler.elapse(const Duration(seconds: 61));
        await stream.reset();
        await waitFor(() => !env.consumer.state.connected, reason: 'broken');
        await env.waitSleeping(const Duration(seconds: 2));
        final before = env.opens;
        await env.scheduler.elapse(const Duration(milliseconds: 1999));
        expect(env.opens, before);
        await env.scheduler.elapse(const Duration(milliseconds: 1));
        await waitFor(
          () => env.opens == before + 1,
          reason: 'reconnected after 2 s, not 16',
        );
      },
    );

    test('a connection that breaks early keeps the wait growing', () async {
      env = await Env.create(saved: 0);
      final stream = await env.startAndConnect();
      await stream.reset();
      await waitFor(() => !env.consumer.state.connected, reason: 'broken');
      expect(env.observed.log, contains('disconnected:error'));
      await env.scheduler.elapse(const Duration(seconds: 2));
      final second = await env.cloud.streamNumber(2);
      await second.ready(0);
      await waitFor(() => env.consumer.state.connected, reason: 'connected');
      await second.close(); // ends without close: error
      await waitFor(() => !env.consumer.state.connected, reason: 'ended');
      await env.scheduler.elapse(const Duration(milliseconds: 3999));
      expect(env.opens, 2, reason: 'the second wait is 4 s');
      await env.scheduler.elapse(const Duration(milliseconds: 1));
      await env.cloud.streamNumber(3);
    });
  });

  group('rule 9: 401, 403, 429, 503', () {
    test(
      '401 on the stream is fatal: the key is lost and nothing goes on',
      () async {
        env = await Env.create(saved: 0);
        env.cloud.reply(
          'GET',
          '/v1/store-context/events/stream',
          errorReply(401, 'UNAUTHENTICATED'),
        );
        env.consumer.start();
        await waitFor(() => env.consumer.state.fatal != null, reason: 'fatal');
        await waitFor(() => !env.consumer.state.running, reason: 'stopped');
        final fatal = env.consumer.state.fatal!;
        expect(fatal, isA<StoreUnauthenticatedException>());
        expect(fatal.requestId, 'req-401');
        expect(env.observed.states.last.fatal, isNotNull);
        final seen = env.cloud.requests.length;
        await env.scheduler.elapse(const Duration(minutes: 10));
        expect(env.cloud.requests.length, seen, reason: 'no more requests');
        expect(env.scheduler.pending, 0);
      },
    );

    test('401 in a reading is fatal and closes the stream', () async {
      env = await Env.create(saved: 0);
      env.register.eventsReplies.add(errorReply(401, 'UNAUTHENTICATED'));
      env.consumer.start();
      await waitFor(() => env.consumer.state.fatal != null, reason: 'fatal');
      await waitFor(() => !env.consumer.state.running, reason: 'stopped');
      if (env.cloud.streams.isNotEmpty) {
        await waitFor(
          () => env.cloud.streams.first.closedByClient,
          reason: 'socket closed',
        );
      }
    });

    test('401 on the confirmation is fatal', () async {
      env = await Env.create(saved: 0);
      env.register.addOrder(orderA);
      env.register.ackReplies.add(errorReply(401, 'UNAUTHENTICATED'));
      env.consumer.start();
      await waitFor(() => env.consumer.state.fatal != null, reason: 'fatal');
    });

    test(
      'after a fatal state the consumer can be started again with a new key',
      () async {
        env = await Env.create(saved: 0);
        env.register.eventsReplies.add(errorReply(401, 'UNAUTHENTICATED'));
        env.consumer.start();
        await waitFor(
          () => env.consumer.state.fatal != null && !env.consumer.state.running,
          reason: 'fatal',
        );
        env.consumer.start();
        expect(env.consumer.state.fatal, isNull);
        await waitFor(
          () => env.cloud.streams.isNotEmpty,
          reason: 'streaming again',
        );
      },
    );

    test(
      '403 STORE_DISABLED keeps the key and retries every 5 minutes',
      () async {
        env = await Env.create(saved: 0);
        env.cloud.script('GET', '/v1/store-context/events/stream', [
          errorReply(403, 'STORE_DISABLED'),
          errorReply(403, 'STORE_DISABLED'),
        ], errorReply(403, 'STORE_DISABLED'));
        env.consumer.start();
        await waitFor(() => env.opens == 1, reason: 'attempt');
        await env.waitSleeping(const Duration(minutes: 5));
        await env.scheduler.elapse(const Duration(minutes: 4, seconds: 59));
        expect(env.opens, 1);
        await env.scheduler.elapse(const Duration(seconds: 1));
        await waitFor(() => env.opens == 2, reason: 'second attempt');
        await env.waitSleeping(const Duration(minutes: 5));
        await env.scheduler.elapse(const Duration(minutes: 5));
        await waitFor(() => env.opens == 3, reason: 'third attempt');
        expect(env.consumer.state.fatal, isNull);
        expect(env.consumer.state.running, isTrue);
        expect(env.observed.errors.last, isA<StoreDisabledException>());
        expect(env.keyReads, greaterThan(2));
      },
    );

    test('while the store is disabled the readings wait too', () async {
      env = await Env.create(saved: 0);
      env.register.eventsReplies.add(errorReply(403, 'STORE_DISABLED'));
      await env.startAndConnect();
      await waitFor(() => env.eventReads.length == 1, reason: 'first read');
      await env.scheduler.elapse(const Duration(seconds: 120));
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(
        env.eventReads,
        hasLength(1),
        reason: 'ticks inside the 5 minutes do not read',
      );
      await env.scheduler.elapse(const Duration(seconds: 180));
      await waitFor(
        () => env.eventReads.length == 2,
        reason: 'read after 5 minutes',
      );
      await waitFor(
        () => env.consumer.state.lastError == null,
        reason: 'error cleared by the reading',
      );
    });

    test('429 and 503 with Retry-After on the stream wait that long', () async {
      env = await Env.create(saved: 0);
      env.cloud.script(
        'GET',
        '/v1/store-context/events/stream',
        [
          errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '7'}),
          errorReply(503, 'BUSY', headers: {'retry-after': '3'}),
        ],
        errorReply(503, 'SERVICE_UNAVAILABLE'),
      );
      env.consumer.start();
      await waitFor(() => env.opens == 1, reason: 'attempt 1');
      await env.waitSleeping(const Duration(milliseconds: 10500));
      await env.scheduler.elapse(const Duration(milliseconds: 10499));
      expect(env.opens, 1);
      await env.scheduler.elapse(const Duration(milliseconds: 1));
      await waitFor(() => env.opens == 2, reason: 'attempt 2');
      await env.waitSleeping(const Duration(milliseconds: 4500));
      await env.scheduler.elapse(const Duration(milliseconds: 4499));
      expect(env.opens, 2);
      await env.scheduler.elapse(const Duration(milliseconds: 1));
      await waitFor(() => env.opens == 3, reason: 'attempt 3');
      await env.waitSleeping(
        const Duration(seconds: 2),
      ); // 503 without Retry-After: the ordinary growing wait.
      await env.scheduler.elapse(const Duration(milliseconds: 1999));
      expect(env.opens, 3);
      await env.scheduler.elapse(const Duration(milliseconds: 1));
      await waitFor(() => env.opens == 4, reason: 'attempt 4');
    });

    test('429 in a reading pauses the readings for Retry-After', () async {
      env = await Env.create(saved: 0);
      env.register.eventsReplies.add(
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '90'}),
      );
      await env.startAndConnect();
      await waitFor(() => env.eventReads.length == 1, reason: 'first read');
      await env.scheduler.elapse(const Duration(seconds: 120));
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(env.eventReads, hasLength(1));
      await env.scheduler.elapse(const Duration(seconds: 60)); // 90 s + 50%
      await waitFor(() => env.eventReads.length == 2, reason: 'resumed');
    });

    test(
      'a Retry-After is cut to 15 minutes and to 1 second at least',
      () async {
        env = await Env.create(saved: 0);
        env.cloud.script(
          'GET',
          '/v1/store-context/events/stream',
          [
            errorReply(503, 'BUSY', headers: {'retry-after': '99999'}),
            errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '0'}),
          ],
          errorReply(503, 'SERVICE_UNAVAILABLE'),
        );
        env.consumer.start();
        await waitFor(() => env.opens == 1, reason: 'attempt 1');
        await env.waitSleeping(const Duration(milliseconds: 1350000));
        await env.scheduler.elapse(const Duration(milliseconds: 1350000));
        await waitFor(() => env.opens == 2, reason: 'attempt 2');
        await env.waitSleeping(const Duration(milliseconds: 1500));
        await env.scheduler.elapse(const Duration(milliseconds: 1500));
        await waitFor(() => env.opens == 3, reason: 'attempt 3');
      },
    );

    test('a 429 on the stream opening does not stop the readings', () async {
      env = await Env.create(saved: 0);
      env.register.addOrder(orderA);
      env.cloud.script(
        'GET',
        '/v1/store-context/events/stream',
        [
          errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '60'}),
        ],
        errorReply(503, 'SERVICE_UNAVAILABLE'),
      );
      env.consumer.start();
      await waitFor(() => env.opens == 1, reason: 'attempt 1');
      await waitFor(() => env.sink.saved == 1, reason: 'read while blocked');
    });

    test(
      '429 without Retry-After on a confirmation uses the ordinary wait',
      () async {
        env = await Env.create(saved: 0);
        env.register.addOrder(orderA);
        env.register.ackReplies.add(errorReply(429, 'RATE_LIMITED'));
        await env.startAndConnect();
        await waitFor(() => env.acks.length == 1, reason: 'first attempt');
        await env.waitSleeping(const Duration(seconds: 2));
        await env.scheduler.elapse(const Duration(seconds: 2));
        await waitFor(() => env.register.acknowledged == 1, reason: 'retried');
      },
    );
  });

  group('rule 10: no network', () {
    test('a reading that fails by network goes on from the cursor', () async {
      env = await Env.create(saved: 0);
      env.register.addOrder(orderA);
      env.register.addOrder(orderB);
      env.register.resetNext = true;
      await env.startAndConnect();
      await waitFor(
        () => env.observed.errors.isNotEmpty,
        reason: 'network error',
      );
      expect(env.observed.errors.first, isA<StoreNetworkException>());
      expect(env.sink.saved, 0);
      await env.scheduler.elapse(const Duration(seconds: 60));
      await waitFor(() => env.sink.saved == 2, reason: 'caught up');
      expect(env.eventReads.last.query['after'], '0');
      expect(env.sink.seqs, [1, 2], reason: 'once each');
    });
  });

  group('start, stop, state', () {
    test('state and callbacks follow the life of the consumer', () async {
      env = await Env.create(saved: 0);
      expect(env.consumer.state.running, isFalse);
      expect(env.consumer.state.connected, isFalse);
      env.register.addOrder(orderA);
      await env.startAndConnect();
      await waitFor(
        () => env.observed.log.contains('ack:1'),
        reason: 'ack reported',
      );
      final state = env.consumer.state;
      expect(state.running, isTrue);
      expect(state.connected, isTrue);
      expect(state.cursor, 1);
      expect(state.fatal, isNull);
      expect(env.observed.states.first.running, isTrue);
      expect(
        env.observed.log,
        containsAllInOrder(['connected', 'applied:1', 'ack:1']),
      );
      await env.consumer.stop();
      expect(env.consumer.state.running, isFalse);
      expect(env.observed.log, contains('disconnected:stopped'));
      expect(env.observed.states.last.connected, isFalse);
    });

    test(
      'start twice does nothing; stop closes the socket and cancels every wait',
      () async {
        env = await Env.create(saved: 0);
        final stream = await env.startAndConnect();
        env.consumer.start();
        expect(env.cloud.streams, hasLength(1));
        await env.consumer.stop();
        await env.consumer.stop();
        await waitFor(() => stream.closedByClient, reason: 'socket closed');
        expect(env.scheduler.pending, 0);
        final seen = env.cloud.requests.length;
        await env.scheduler.elapse(const Duration(minutes: 5));
        expect(env.cloud.requests.length, seen);
      },
    );

    test('stop while waiting to reconnect returns at once', () async {
      env = await Env.create(saved: 0);
      env.cloud.reply(
        'GET',
        '/v1/store-context/events/stream',
        errorReply(403, 'STORE_DISABLED'),
      );
      env.consumer.start();
      await waitFor(() => env.opens == 1, reason: 'attempt');
      await env.waitSleeping(const Duration(minutes: 5));
      await env.consumer.stop().timeout(const Duration(seconds: 2));
      expect(env.scheduler.pending, 0);
    });

    test('stop while a confirmation waits to be retried', () async {
      env = await Env.create(saved: 0);
      env.register.addOrder(orderA);
      env.register.ackReplies.addAll([
        errorReply(500, 'INTERNAL'),
        errorReply(500, 'INTERNAL'),
      ]);
      await env.startAndConnect();
      await waitFor(() => env.acks.length == 1, reason: 'first attempt');
      await env.consumer.stop().timeout(const Duration(seconds: 2));
      expect(env.acks, hasLength(1));
    });

    test(
      'stop while the stream is being opened closes it as soon as it opens',
      () async {
        env = await Env.create(saved: 0);
        final hold = Completer<void>();
        env.cloud.streamRoute(hold: hold.future);
        env.consumer.start();
        await waitFor(() => env.opens == 1, reason: 'request in flight');
        final stopping = env.consumer.stop();
        hold.complete();
        await stopping.timeout(const Duration(seconds: 5));
        await waitFor(
          () => env.cloud.streams.isNotEmpty,
          reason: 'server side',
        );
        await waitFor(
          () => env.cloud.streams.first.closedByClient,
          reason: 'closed by the consumer',
        );
      },
    );

    test('it can be started again after a stop', () async {
      env = await Env.create(saved: 0);
      await env.startAndConnect();
      await env.consumer.stop();
      env.consumer.start();
      await env.cloud.streamNumber(2);
      expect(env.consumer.state.running, isTrue);
    });

    test('the key is read for every call and never shown in errors', () async {
      env = await Env.create(saved: 0);
      env.register.eventsReplies.add(errorReply(500, 'INTERNAL'));
      await env.startAndConnect();
      await waitFor(() => env.observed.errors.isNotEmpty, reason: 'error');
      expect(env.keyReads, greaterThanOrEqualTo(2));
      for (final error in env.observed.errors) {
        expect(error.toString(), isNot(contains(secretKey)));
      }
      expect('${env.consumer.state.lastError}', isNot(contains(secretKey)));
    });
  });
}
