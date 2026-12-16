import 'dart:async';
import 'dart:io';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fake_scheduler.dart';
import 'support/fixtures.dart';
import 'support/register.dart';

const _streamPath = '/v1/store-context/events/stream';

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientWith(
    String Function() key, {
    Duration timeout = const Duration(seconds: 5),
    StoreScheduler scheduler = const SystemStoreScheduler(),
  }) => StoreClient(
    baseUri: cloud.baseUri,
    keyProvider: () async => key(),
    timeout: timeout,
    scheduler: scheduler,
  );

  group('the key is checked before it is used (H1)', () {
    final bad = <String, String>{
      'trailing newline': '$secretKey\n',
      'non latin-1 character': 'fc_sk_${'€' * 43}',
      'wrong prefix': 'fc_pk_${secretKey.substring(6)}',
      'too short': secretKey.substring(0, 20),
      'too long': '${secretKey}A',
      'empty': '',
    };

    void expectNoKey(Object error, String key) {
      final exception = error as StoreInvalidKeyException;
      if (key.trim().isNotEmpty) {
        expect(exception.message, isNot(contains(key.trim())));
        expect(exception.toString(), isNot(contains(key.trim())));
      }
      expect(exception.message, isNot(contains('Bearer')));
    }

    for (final MapEntry(key: name, value: key) in bad.entries) {
      test('$name: a typed exception that never shows the value', () async {
        cloud.reply(
          'GET',
          '/v1/store-context',
          Reply(200, envelope(contextJson())),
        );
        cloud.streamRoute();
        final client = clientWith(() => key);
        expectNoKey(await _thrown(client.context()), key);
        expectNoKey(await _thrown(client.openEventStream()), key);
        expect(cloud.requests, isEmpty, reason: 'nothing was sent');
        client.close();
      });
    }

    test(
      'the consumer treats it as fatal like a 401, without the value',
      () async {
        final scheduler = FakeScheduler();
        final client = clientWith(() => '$secretKey\n', scheduler: scheduler);
        final errors = <Object>[];
        final consumer = StoreEventConsumer(
          client: client,
          sink: FakeSink(0),
          scheduler: scheduler,
          random: MaxRandom(),
          onError: (error, _) => errors.add(error),
        )..start();
        await waitFor(() => !consumer.state.running, reason: 'fatal stop');
        final last = consumer.state.lastError;
        expect(last, isA<StoreInvalidKeyException>());
        expect('$last', isNot(contains(secretKey)));
        expect(errors.every((e) => e is StoreInvalidKeyException), isTrue);
        expect(cloud.requests, isEmpty);
        await consumer.stop();
        client.close();
      },
    );

    test('a FormatException while building a request is not quoted', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        Reply(200, envelope(contextJson())),
      );
      final client = StoreClient(
        baseUri: cloud.baseUri,
        keyProvider: () async => secretKey,
        httpClientFactory: () => _ThrowingClient(),
      );
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => '${e.message}$e',
            'text',
            isNot(contains('Bearer')),
          ),
        ),
      );
      await expectLater(
        client.openEventStream(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => '${e.message}$e',
            'text',
            isNot(contains('Bearer')),
          ),
        ),
      );
      client.close();
    });
  });

  group('identifiers are checked before any call (L1)', () {
    final bad = ['', '.', '..', 'a/b', 'a b', 'a?b', '%2e', 'é', 'x' * 65];
    for (final id in bad) {
      test('"$id" is refused without a call', () async {
        final client = clientWith(() => secretKey);
        for (final call in <Future<void> Function()>[
          () => client.getIntegrationOrder(id),
          () => client.deleteIntegrationOrder(id),
          () => client.markIntegrationOrderReceived(id),
          () => client.updateIntegrationOrderStatus(id, 'accepted'),
          () => client.deleteTableReservation(id),
        ]) {
          await expectLater(call(), throwsArgumentError);
        }
        expect(cloud.requests, isEmpty);
        client.close();
      });
    }

    test('documented ids go through', () async {
      cloud.reply(
        'DELETE',
        '/v1/store-context/table-reservations/1796:a_b.c-d',
        const Reply(204),
      );
      final client = clientWith(() => secretKey);
      await client.deleteTableReservation('1796:a_b.c-d');
      client.close();
    });
  });

  group('response sizes are bounded (M2)', () {
    test('no compression is negotiated', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        Reply(200, envelope(contextJson())),
      );
      final client = clientWith(() => secretKey);
      await client.context();
      expect(cloud.requests.single.headers['accept-encoding'], 'identity');
      client.close();
    });

    test('a success body over 8 MiB is refused', () async {
      cloud.route('GET', '/v1/store-context', (_, response) async {
        response.statusCode = 200;
        response.add(List.filled(9 * 1024 * 1024, 0x20));
        await response.close();
      });
      final client = clientWith(() => secretKey);
      await expectLater(
        client.context(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('an error body is read only up to 64 KiB', () async {
      cloud.route('GET', '/v1/store-context', (_, response) async {
        response.statusCode = 500;
        response.add(List.filled(300 * 1024, 0x61));
        await response.close();
      });
      final client = clientWith(() => secretKey);
      await expectLater(client.context(), throwsA(isA<StoreServerException>()));
      client.close();
    });

    Future<StoreEventStream> openAndCollect(
      List<StoreApiException> errors,
    ) async {
      cloud.streamRoute();
      final client = clientWith(() => secretKey);
      final stream = await client.openEventStream();
      stream.messages.listen(
        (_) {},
        onError: (Object e) => errors.add(e as StoreApiException),
      );
      return stream;
    }

    test('a line of the stream over 64 KiB without newline fails it', () async {
      final errors = <StoreApiException>[];
      await openAndCollect(errors);
      final server = await cloud.streamNumber(1);
      await server.send('data: ${'x' * (70 * 1024)}');
      await waitFor(() => errors.isNotEmpty, reason: 'failure');
      expect(errors.single, isA<StoreUnexpectedResponseException>());
    });

    test('a complete line over 64 KiB fails the stream', () async {
      final errors = <StoreApiException>[];
      await openAndCollect(errors);
      final server = await cloud.streamNumber(1);
      await server.send('data: ${'x' * (70 * 1024)}\n');
      await waitFor(() => errors.isNotEmpty, reason: 'failure');
      expect(errors.single, isA<StoreUnexpectedResponseException>());
    });

    test('an event over 64 KiB made of short lines fails the stream', () async {
      final errors = <StoreApiException>[];
      await openAndCollect(errors);
      final server = await cloud.streamNumber(1);
      final line = 'data: ${'x' * 1000}\n';
      await server.send(line * 70);
      await waitFor(() => errors.isNotEmpty, reason: 'failure');
      expect(errors.single, isA<StoreUnexpectedResponseException>());
    });
  });

  group('the stream opening is bounded in time (M1)', () {
    /// Answers 502 and never finishes the body.
    void slowBody() {
      cloud.route('GET', _streamPath, (_, response) async {
        response.statusCode = 502;
        response.bufferOutput = false;
        response.headers.chunkedTransferEncoding = true;
        response.add([0x61]);
        await response.flush();
        await Completer<void>().future.timeout(
          const Duration(seconds: 20),
          onTimeout: () {},
        );
      });
    }

    test('an error body that never ends times out', () async {
      slowBody();
      final client = clientWith(
        () => secretKey,
        timeout: const Duration(milliseconds: 300),
      );
      await expectLater(
        client.openEventStream(),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.isTimeout,
            'isTimeout',
            isTrue,
          ),
        ),
      );
      client.close();
    });

    test('stop() returns while the opening is stuck', () async {
      slowBody();
      final client = clientWith(
        () => secretKey,
        timeout: const Duration(seconds: 30),
      );
      final consumer = StoreEventConsumer(client: client, sink: FakeSink(0))
        ..start();
      await waitFor(
        () => cloud.seen('GET', _streamPath).isNotEmpty,
        reason: 'opening',
      );
      await consumer.stop().timeout(const Duration(seconds: 5));
      expect(consumer.state.running, isFalse);
      client.close();
    });

    test('a hung opening (no headers) is abandoned by stop() too', () async {
      cloud.route('GET', _streamPath, (_, response) async {
        await Future<void>.delayed(const Duration(seconds: 20));
      });
      final client = clientWith(
        () => secretKey,
        timeout: const Duration(seconds: 30),
      );
      final consumer = StoreEventConsumer(client: client, sink: FakeSink(0))
        ..start();
      await waitFor(
        () => cloud.seen('GET', _streamPath).isNotEmpty,
        reason: 'opening',
      );
      await consumer.stop().timeout(const Duration(seconds: 5));
      client.close();
    });
  });

  group('a malformed event is a typed error (L5)', () {
    test('listEvents names the seq and the request', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events',
        Reply(
          200,
          envelope(
            [
              {'seq': 5, 'type': 'order.created'},
            ],
            page: {'limit': 50, 'next': null},
          ),
          {'x-request-id': 'req-7'},
        ),
      );
      final client = clientWith(() => secretKey);
      await expectLater(
        client.listEvents(after: 4),
        throwsA(
          isA<StoreMalformedEventException>()
              .having((e) => e.seq, 'seq', 5)
              .having((e) => e.requestId, 'requestId', 'req-7'),
        ),
      );
      client.close();
    });

    test('without a readable seq it is null', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events',
        Reply(
          200,
          envelope(
            [
              {'type': 1},
            ],
            page: {'limit': 50, 'next': null},
          ),
        ),
      );
      final client = clientWith(() => secretKey);
      await expectLater(
        client.listEvents(after: 4),
        throwsA(
          isA<StoreMalformedEventException>().having(
            (e) => e.seq,
            'seq',
            isNull,
          ),
        ),
      );
      client.close();
    });
  });
}

/// A client whose requests fail with a FormatException that quotes headers.
final class _ThrowingClient implements HttpClient {
  @override
  dynamic noSuchMethod(Invocation invocation) {
    if (invocation.isSetter) return null;
    if (#openUrl == invocation.memberName || #getUrl == invocation.memberName) {
      throw const FormatException('Bearer fc_sk_LEAKED');
    }
    return null;
  }
}

Future<Object> _thrown(Future<Object?> call) async {
  try {
    await call;
  } on Object catch (e) {
    return e;
  }
  throw StateError('the call did not fail');
}
