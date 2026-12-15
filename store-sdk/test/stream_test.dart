import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fake_scheduler.dart';
import 'support/fixtures.dart';

void main() {
  late FakeCloud cloud;
  late FakeScheduler scheduler;
  late StoreClient client;

  setUp(() async {
    cloud = await FakeCloud.start()
      ..streamRoute();
    scheduler = FakeScheduler();
    client = StoreClient(
      baseUri: cloud.baseUri,
      keyProvider: () async => secretKey,
      timeout: const Duration(seconds: 5),
      scheduler: scheduler,
    );
  });

  tearDown(() async {
    client.close();
    await cloud.close();
  });

  /// Collects what the stream emits.
  ({List<StoreStreamMessage> messages, List<Object> errors, Future<void> done})
  collect(StoreEventStream stream) {
    final messages = <StoreStreamMessage>[];
    final errors = <Object>[];
    final done = Completer<void>();
    stream.messages.listen(
      messages.add,
      onError: errors.add,
      onDone: done.complete,
    );
    return (messages: messages, errors: errors, done: done.future);
  }

  test('reads ready, sync, pings and close, then ends', () async {
    final stream = await client.openEventStream();
    final got = collect(stream);
    final server = await cloud.streamNumber(1);
    expect(server.request.headers['authorization'], 'Bearer $secretKey');
    expect(server.request.headers['accept'], 'text/event-stream');
    await server.ready(1042);
    await server.send(': ping\n\n');
    await server.sync(1043);
    await server.send('event: unknown\ndata: {}\n\n');
    await server.send('id: 7\nretry: 5\n\n');
    await server.event('close', {'reason': 'renew', 'retryAfterMs': 1200});
    await got.done;
    expect(got.errors, isEmpty);
    final ready = got.messages[0] as StoreStreamReady;
    expect(ready.last, 1042);
    expect(ready.heartbeatSeconds, 15);
    expect((got.messages[1] as StoreStreamSync).last, 1043);
    final close = got.messages[2] as StoreStreamClose;
    expect(close.reason, 'renew');
    expect(close.retryAfter, const Duration(milliseconds: 1200));
    expect(got.messages, hasLength(3));
    await server.done;
    stream.close();
  });

  test(
    'a line split in several chunks and multi-line data are assembled',
    () async {
      final stream = await client.openEventStream();
      final got = collect(stream);
      final server = await cloud.streamNumber(1);
      await server.send('event: re');
      await server.send('ady\r\ndata: {"last":');
      await server.send('5}\r\n\r\n');
      await server.send('event: sync\ndata: {"last"\ndata: :6}\n\n');
      await server.send('event');
      await server.send('\ndata: x\n\n');
      await waitFor(() => got.messages.length == 2, reason: 'two messages');
      expect((got.messages[0] as StoreStreamReady).last, 5);
      expect((got.messages[0] as StoreStreamReady).heartbeatSeconds, isNull);
      expect((got.messages[1] as StoreStreamSync).last, 6);
      stream.close();
    },
  );

  test('multi-byte characters split between chunks are decoded', () async {
    final stream = await client.openEventStream();
    final got = collect(stream);
    final server = await cloud.streamNumber(1);
    final bytes = utf8.encode(
      'event: close\ndata: {"reason":"è","retryAfterMs":5}\n\n',
    );
    final cut = bytes.indexOf(0xc3) + 1;
    await server.sendBytes(bytes.sublist(0, cut));
    await server.sendBytes(bytes.sublist(cut));
    await got.done;
    expect((got.messages.single as StoreStreamClose).reason, 'è');
  });

  test('a close without fields renews quickly', () async {
    final stream = await client.openEventStream();
    final got = collect(stream);
    final server = await cloud.streamNumber(1);
    await server.send('event: close\ndata: {}\n\n');
    await got.done;
    final close = got.messages.single as StoreStreamClose;
    expect(close.reason, 'renew');
    expect(close.retryAfter, const Duration(seconds: 1));
  });

  test(
    '45 seconds without any byte kill the connection and close the socket',
    () async {
      final stream = await client.openEventStream();
      final got = collect(stream);
      final server = await cloud.streamNumber(1);
      await server.ready(1);
      await waitFor(() => got.messages.isNotEmpty, reason: 'ready');
      await scheduler.elapse(const Duration(seconds: 44));
      // A ping is a byte: the silence starts again.
      await server.send(': ping\n\n');
      await server.sync(2); // read after the ping, so the ping was processed
      await waitFor(() => got.messages.length == 2, reason: 'ping processed');
      await scheduler.elapse(const Duration(seconds: 44));
      expect(got.errors, isEmpty);
      await scheduler.elapse(const Duration(seconds: 2));
      await got.done;
      expect(
        got.errors.single,
        isA<StoreNetworkException>().having(
          (e) => e.isTimeout,
          'isTimeout',
          isTrue,
        ),
      );
      await waitFor(() => server.closedByClient, reason: 'socket closed');
    },
  );

  test('a stream that ends without close is a network error', () async {
    final stream = await client.openEventStream();
    final got = collect(stream);
    final server = await cloud.streamNumber(1);
    await server.ready(1);
    await server.close();
    await got.done;
    expect(got.errors.single, isA<StoreNetworkException>());
  });

  test('a connection reset is a network error', () async {
    final stream = await client.openEventStream();
    final got = collect(stream);
    final server = await cloud.streamNumber(1);
    await server.ready(1);
    await server.reset();
    await got.done;
    expect(got.errors.single, isA<StoreNetworkException>());
  });

  test('a response cut short is a network error', () async {
    cloud.route('GET', '/v1/store-context/events/stream', (_, response) async {
      final socket = await response.detachSocket(writeHeaders: false);
      socket.write(
        'HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n'
        'content-length: 1000\r\n\r\n: open\n\n',
      );
      await socket.flush();
      await Future<void>.delayed(const Duration(milliseconds: 50));
      socket.destroy();
    });
    final stream = await client.openEventStream();
    final got = collect(stream);
    await got.done;
    expect(got.errors.single, isA<StoreNetworkException>());
  });

  test('malformed events fail the stream', () async {
    for (final raw in [
      'event: ready\ndata: not json\n\n',
      'event: ready\ndata: []\n\n',
      'event: sync\ndata: {"last":"x"}\n\n',
      'event: close\ndata: nope\n\n',
    ]) {
      final stream = await client.openEventStream();
      final got = collect(stream);
      final server = await cloud.streamNumber(cloud.streams.length);
      await server.send(raw);
      await got.done;
      expect(
        got.errors.single,
        isA<StoreUnexpectedResponseException>(),
        reason: raw,
      );
    }
  });

  test(
    'close is idempotent, ends the messages and closes the socket',
    () async {
      final stream = await client.openEventStream();
      final got = collect(stream);
      final server = await cloud.streamNumber(1);
      await server.ready(1);
      stream.close();
      stream.close();
      await got.done;
      await waitFor(() => server.closedByClient, reason: 'socket closed');
    },
  );

  test('cancelling the subscription closes the stream', () async {
    final stream = await client.openEventStream();
    final subscription = stream.messages.listen((_) {});
    final server = await cloud.streamNumber(1);
    await subscription.cancel();
    await waitFor(() => server.closedByClient, reason: 'socket closed');
  });

  group('refusals before the stream opens', () {
    final cases = <int, Matcher>{
      401: isA<StoreUnauthenticatedException>(),
      403: isA<StoreForbiddenException>(),
      429: isA<StoreRateLimitedException>(),
      503: isA<StoreServiceUnavailableException>(),
      500: isA<StoreServerException>(),
    };
    for (final MapEntry(key: status, value: matcher) in cases.entries) {
      test('$status is a typed exception with Retry-After', () async {
        cloud.reply(
          'GET',
          '/v1/store-context/events/stream',
          errorReply(status, 'X', headers: {'retry-after': '9'}),
        );
        await expectLater(
          client.openEventStream(),
          throwsA(
            allOf(
              matcher,
              isA<StoreApiException>()
                  .having(
                    (e) => e.retryAfter,
                    'retryAfter',
                    const Duration(seconds: 9),
                  )
                  .having((e) => e.requestId, 'requestId', 'req-$status'),
            ),
          ),
        );
      });
    }

    test('a 2xx that is not 200 is unexpected', () async {
      cloud.reply('GET', '/v1/store-context/events/stream', const Reply(204));
      await expectLater(
        client.openEventStream(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => e.statusCode,
            'status',
            204,
          ),
        ),
      );
    });

    test('a server that does not answer is a timeout', () async {
      final never = Completer<void>();
      cloud.route(
        'GET',
        '/v1/store-context/events/stream',
        (_, _) => never.future,
      );
      final quick = StoreClient(
        baseUri: cloud.baseUri,
        keyProvider: () async => secretKey,
        timeout: const Duration(milliseconds: 150),
      );
      await expectLater(
        quick.openEventStream(),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.isTimeout,
            'isTimeout',
            isTrue,
          ),
        ),
      );
      quick.close();
      never.complete();
    });

    test('a server that is down is a network error', () async {
      final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final base = Uri.parse('http://127.0.0.1:${socket.port}');
      await socket.close();
      final lost = StoreClient(
        baseUri: base,
        keyProvider: () async => secretKey,
      );
      await expectLater(
        lost.openEventStream(),
        throwsA(isA<StoreNetworkException>()),
      );
      lost.close();
    });
  });
}
