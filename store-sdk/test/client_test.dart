import 'dart:async';
import 'dart:io';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientFor({
    Uri? base,
    Duration timeout = const Duration(seconds: 5),
    HttpClientFactory? factory,
  }) => StoreClient(
    baseUri: base ?? cloud.baseUri,
    keyProvider: () async => secretKey,
    timeout: timeout,
    httpClientFactory: factory,
  );

  group('base uri', () {
    test('https is accepted, loopback http too', () {
      expect(
        () => StoreClient(
          baseUri: Uri.parse('https://cloud.example.com'),
          keyProvider: () async => 'k',
        ),
        returnsNormally,
      );
      expect(
        () => StoreClient(
          baseUri: Uri.parse('http://[::1]:8080'),
          keyProvider: () async => 'k',
        ),
        returnsNormally,
      );
      expect(
        () => StoreClient(
          baseUri: Uri.parse('http://localhost:3000'),
          keyProvider: () async => 'k',
        ),
        returnsNormally,
      );
    });

    test('plain http to another host is refused', () {
      expect(
        () => StoreClient(
          baseUri: Uri.parse('http://cloud.example.com'),
          keyProvider: () async => 'k',
        ),
        throwsArgumentError,
      );
    });

    test('user information, query and fragment in the base are refused', () {
      for (final base in [
        'https://user:pw@cloud.example.com',
        'https://cloud.example.com?x=1',
        'https://cloud.example.com#frag',
      ]) {
        expect(
          () => StoreClient(
            baseUri: Uri.parse(base),
            keyProvider: () async => 'k',
          ),
          throwsArgumentError,
          reason: base,
        );
        expect(
          StoreClient.activate(baseUri: Uri.parse(base), code: 'x'),
          throwsArgumentError,
          reason: base,
        );
      }
    });

    test('other schemes and relative urls are refused', () {
      expect(
        () => StoreClient(
          baseUri: Uri.parse('ftp://cloud.example.com'),
          keyProvider: () async => 'k',
        ),
        throwsArgumentError,
      );
      expect(
        () => StoreClient(
          baseUri: Uri.parse('/v1'),
          keyProvider: () async => 'k',
        ),
        throwsArgumentError,
      );
    });

    test('a path prefix of the base is kept', () async {
      cloud.reply(
        'GET',
        '/api/v1/store-context',
        Reply(200, envelope(contextJson())),
      );
      final client = clientFor(base: cloud.baseUri.replace(path: '/api/'));
      expect((await client.context()).placeId, 'p1');
      client.close();
    });
  });

  group('requests', () {
    test('context sends the key only in the Authorization header', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        Reply(200, envelope(contextJson())),
      );
      final client = clientFor();
      final context = await client.context();
      expect(context.groupId, 'g1');
      expect(context.activatedAt, DateTime.utc(2026, 11, 13, 10));
      final seen = cloud.requests.single;
      expect(seen.headers['authorization'], 'Bearer $secretKey');
      expect(seen.headers['accept'], 'application/json');
      expect(seen.headers['user-agent'], startsWith('flood_store_sdk/'));
      expect(seen.uri.toString(), isNot(contains(secretKey)));
      expect(seen.body, isEmpty);
      client.close();
    });

    test('a key provider that fails propagates its error', () async {
      final client = StoreClient(
        baseUri: cloud.baseUri,
        keyProvider: () async => throw StateError('keystore locked'),
      );
      await expectLater(client.context(), throwsStateError);
      await expectLater(client.openEventStream(), throwsStateError);
      client.close();
    });

    test('an injected HttpClient factory is used for calls', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        Reply(200, envelope(contextJson())),
      );
      var created = 0;
      final client = clientFor(
        factory: () {
          created++;
          return HttpClient();
        },
      );
      await client.context();
      await client.context();
      expect(created, 1, reason: 'one client is reused between calls');
      client.close();
      client.close();
    });

    test(
      'activation is anonymous and sends the code and the installation',
      () async {
        cloud.reply(
          'POST',
          '/v1/store-activations',
          Reply(
            201,
            envelope({
              'key': secretKey,
              'keyId': 'k1',
              'groupId': 'g1',
              'companyId': 'c1',
              'placeId': 'p1',
            }),
          ),
        );
        final activation = await StoreClient.activate(
          baseUri: cloud.baseUri,
          code: '7KQ2-M9XD-4TPA-H3WN',
          installation: const StoreInstallation(
            appVersion: '2.0.1',
            platform: 'windows',
          ),
        );
        expect(activation.key, secretKey);
        expect(activation.placeId, 'p1');
        expect(activation.toString(), isNot(contains(secretKey)));
        final seen = cloud.requests.single;
        expect(seen.headers.containsKey('authorization'), isFalse);
        expect(seen.headers['content-type'], startsWith('application/json'));
        expect(seen.json, {
          'activationCode': '7KQ2-M9XD-4TPA-H3WN',
          'installation': {'appVersion': '2.0.1', 'platform': 'windows'},
        });
      },
    );

    test('activation without installation, and a refused code', () async {
      cloud.script(
        'POST',
        '/v1/store-activations',
        [errorReply(401, 'INVALID_CREDENTIALS')],
        Reply(
          201,
          envelope({
            'key': 'k',
            'keyId': 'k',
            'groupId': 'g',
            'companyId': 'c',
            'placeId': 'p',
          }),
        ),
      );
      await expectLater(
        StoreClient.activate(baseUri: cloud.baseUri, code: 'bad'),
        throwsA(
          isA<StoreUnauthenticatedException>().having(
            (e) => e.code,
            'code',
            'INVALID_CREDENTIALS',
          ),
        ),
      );
      await StoreClient.activate(baseUri: cloud.baseUri, code: 'good');
      expect(cloud.requests.last.json, {'activationCode': 'good'});
    });

    test('events: list, position and acknowledge', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events',
        Reply(
          200,
          eventsPage([
            eventJson(1042),
            eventJson(1043, type: 'order.canceled'),
          ], next: '1043'),
        ),
      );
      cloud.reply(
        'GET',
        '/v1/store-context/events/position',
        Reply(200, envelope({'last': 7, 'acknowledged': null})),
      );
      cloud.reply('PUT', '/v1/store-context/events/position', const Reply(204));
      final client = clientFor();
      final page = await client.listEvents(after: 1041, limit: 2);
      expect(page.events.map((e) => e.seq), [1042, 1043]);
      expect(page.next, '1043');
      expect(page.limit, 50);
      expect(cloud.requests.first.query, {'after': '1041', 'limit': '2'});
      await client.listEvents(after: 0);
      expect(cloud.requests[1].query, {'after': '0'});
      final position = await client.position();
      expect(position.last, 7);
      expect(position.acknowledged, isNull);
      await client.acknowledge(0);
      expect(cloud.requests.last.json, {'acknowledged': 0});
      client.close();
    });

    test(
      'integration orders: list with every filter, stream of pages, get',
      () async {
        cloud.script(
          'GET',
          '/v1/store-context/integration-orders',
          [
            Reply(
              200,
              envelope(
                [orderJson(id: 'a'), orderJson(id: 'b')],
                page: {'limit': 2, 'next': 'b'},
              ),
            ),
          ],
          Reply(
            200,
            envelope([orderJson(id: 'c')], page: {'limit': 2, 'next': null}),
          ),
        );
        cloud.reply(
          'GET',
          '/v1/store-context/integration-orders/a',
          Reply(200, envelope(orderJson(id: 'a'))),
        );
        final client = clientFor();
        final page = await client.listIntegrationOrders(
          limit: 2,
          cursor: 'x',
          received: false,
          canceled: false,
          origin: 'public',
          open: true,
          from: DateTime.utc(2026, 12, 1),
          to: DateTime.utc(2026, 12, 2),
        );
        expect(cloud.requests.single.query, {
          'limit': '2',
          'cursor': 'x',
          'received': 'false',
          'canceled': 'false',
          'origin': 'public',
          'open': 'true',
          'from': '2026-12-01T00:00:00.000Z',
          'to': '2026-12-02T00:00:00.000Z',
        });
        expect(page.items.map((o) => o.id), ['a', 'b']);
        expect(page.next, 'b');
        final all = await client
            .integrationOrders(open: true, limit: 2)
            .toList();
        expect(all.map((o) => o.id), ['c']);
        expect((await client.getIntegrationOrder('a')).id, 'a');
        client.close();
      },
    );

    test('integration orders: every filter of the stream is sent', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/integration-orders',
        Reply(200, envelope(<Object?>[], page: {'limit': 100, 'next': null})),
      );
      final client = clientFor();
      await client
          .integrationOrders(
            received: true,
            canceled: true,
            origin: 'public',
            from: DateTime.utc(2026),
            to: DateTime.utc(2027),
          )
          .toList();
      expect(
        cloud.requests.single.query.keys,
        containsAll(['received', 'canceled', 'origin', 'from', 'to']),
      );
      client.close();
    });

    test('integration orders: put creates (201) or replaces (200)', () async {
      cloud.script(
        'PUT',
        '/v1/store-context/integration-orders/pos-1',
        [Reply(201, envelope(orderJson()))],
        Reply(200, envelope(orderJson())),
      );
      final client = clientFor();
      const input = IntegrationOrderInput(
        products: [
          OrderProduct(
            productId: '6571a4f3c2b8e90012ab3410',
            price: 8.5,
            qt: 2,
            variants: [
              OrderVariant(
                productId: '6571a4f3c2b8e90012ab3411',
                price: 0.5,
                type: 'p',
                qt: 1,
              ),
            ],
          ),
          OrderProduct(productId: '6571a4f3c2b8e90012ab3412', price: 1, qt: 1),
        ],
        provider: 'flood',
        reference: 'ORD-1042',
        tableId: 't12',
        customer: OrderCustomer(name: 'Mario Rossi'),
        note: 'Senza cipolla',
        prepaid: false,
        discountValue: 1,
        payments: [
          {'id': 'pay-1', 'amount': 16.5},
        ],
        received: true,
        canceled: false,
      );
      final first = await client.putIntegrationOrder('pos-1', input);
      expect(first.created, isTrue);
      expect(first.value.id, isNotEmpty);
      final second = await client.putIntegrationOrder('pos-1', input);
      expect(second.created, isFalse);
      final body = cloud.requests.first.json! as Map<String, Object?>;
      expect(body['customer'], {'name': 'Mario Rossi'});
      expect(
        body.containsKey('priceListId'),
        isFalse,
        reason: 'null fields are omitted',
      );
      expect((body['products']! as List<Object?>).length, 2);
      expect(
        ((body['products']! as List<Object?>)[1]! as Map<String, Object?>)
            .containsKey('variants'),
        isFalse,
      );
      client.close();
    });

    test(
      'integration orders: receipt with and without body, status, delete',
      () async {
        cloud.reply(
          'PUT',
          '/v1/store-context/integration-orders/o1/receipt',
          const Reply(204),
        );
        cloud.reply(
          'PUT',
          '/v1/store-context/integration-orders/o1/status',
          const Reply(204),
        );
        cloud.reply(
          'DELETE',
          '/v1/store-context/integration-orders/o1',
          const Reply(204),
        );
        final client = clientFor();
        await client.markIntegrationOrderReceived(
          'o1',
          outcome: OrderOutcomes.applied,
          reason: 'ok',
        );
        await client.markIntegrationOrderReceived('o1');
        await client.updateIntegrationOrderStatus(
          'o1',
          OrderStatuses.accepted,
          eta: DateTime.utc(2026, 12, 14, 19, 30),
        );
        await client.updateIntegrationOrderStatus(
          'o1',
          OrderStatuses.rejected,
          reason: 'closed',
        );
        await client.deleteIntegrationOrder('o1');
        expect(cloud.requests[0].json, {'outcome': 'applied', 'reason': 'ok'});
        expect(cloud.requests[1].body, isEmpty);
        expect(cloud.requests[2].json, {
          'status': 'accepted',
          'eta': '2026-12-14T19:30:00.000Z',
        });
        expect(cloud.requests[3].json, {
          'status': 'rejected',
          'reason': 'closed',
        });
        expect(cloud.requests[4].method, 'DELETE');
        client.close();
      },
    );

    test('table reservations: list, pages, put, delete', () async {
      cloud.script(
        'GET',
        '/v1/store-context/table-reservations',
        [
          Reply(
            200,
            envelope(
              [reservationJson(id: 'r1')],
              page: {'limit': 1, 'next': 'r1'},
            ),
          ),
          Reply(
            200,
            envelope(
              [reservationJson(id: 'r2')],
              page: {'limit': 1, 'next': null},
            ),
          ),
        ],
        Reply(
          200,
          envelope(
            [reservationJson(id: 'r3')],
            page: {'limit': 1, 'next': null},
          ),
        ),
      );
      cloud.script(
        'PUT',
        '/v1/store-context/table-reservations/1796380000456',
        [Reply(201, envelope(reservationJson()))],
        Reply(200, envelope(reservationJson())),
      );
      cloud.reply(
        'DELETE',
        '/v1/store-context/table-reservations/1796380000456',
        const Reply(204),
      );
      final client = clientFor();
      final all = await client
          .tableReservations(
            limit: 1,
            from: DateTime.utc(2026, 12, 9),
            to: DateTime.utc(2026, 12, 10),
          )
          .toList();
      expect(all.map((r) => r.id), ['r1', 'r2']);
      expect(cloud.requests[0].query, {
        'limit': '1',
        'from': '2026-12-09T00:00:00.000Z',
        'to': '2026-12-10T00:00:00.000Z',
      });
      expect(cloud.requests[1].query['cursor'], 'r1');
      final page = await client.listTableReservations(limit: 1, cursor: 'x');
      expect(page.items.single.id, 'r3');

      final input = TableReservationInput(
        dateFrom: DateTime.utc(2026, 12, 21, 18, 30),
        seats: 4,
        status: ReservationStatuses.confirmed,
        duration: 5400000,
        tableIds: const ['k3j9x2m1q8'],
        contact: const ReservationContact(
          name: 'Mario',
          email: 'mario@example.com',
        ),
        customerId: 'cust1',
        notes: 'Passeggino',
        preferences: const [
          ReservationPreference(name: 'Vicino alla finestra', active: true),
        ],
        cloudId: '6571a4f3c2b8e90012ab34ef',
        version: 1,
      );
      final created = await client.putTableReservation('1796380000456', input);
      expect(created.created, isTrue);
      expect(created.value.isPublic, isTrue);
      expect(
        (await client.putTableReservation('1796380000456', input)).created,
        isFalse,
      );
      expect(cloud.requests[3].json, {
        'dateFrom': '2026-12-21T18:30:00.000Z',
        'seats': 4,
        'status': 'confirmed',
        'duration': 5400000,
        'tableIds': ['k3j9x2m1q8'],
        'contact': {'name': 'Mario', 'email': 'mario@example.com'},
        'customerId': 'cust1',
        'notes': 'Passeggino',
        'preferences': [
          {'name': 'Vicino alla finestra', 'active': true},
        ],
        'cloudId': '6571a4f3c2b8e90012ab34ef',
        'version': 1,
      });
      await client.deleteTableReservation('1796380000456');
      client.close();
    });

    test('a minimal reservation body only has the mandatory fields', () {
      final body = TableReservationInput(
        dateFrom: DateTime.utc(2026, 12, 9, 19),
        seats: 2,
        status: ReservationStatuses.unconfirmed,
      ).toJson();
      expect(body.keys, ['dateFrom', 'seats', 'status']);
    });
  });

  group('errors', () {
    final cases = <int, (String, Matcher)>{
      401: ('UNAUTHENTICATED', isA<StoreUnauthenticatedException>()),
      403: ('FORBIDDEN', isA<StoreForbiddenException>()),
      404: ('NOT_FOUND', isA<StoreNotFoundException>()),
      409: ('CONFLICT', isA<StoreConflictException>()),
      413: ('PAYLOAD_TOO_LARGE', isA<StorePayloadTooLargeException>()),
      415: (
        'UNSUPPORTED_MEDIA_TYPE',
        isA<StoreUnsupportedMediaTypeException>(),
      ),
      422: ('VALIDATION_ERROR', isA<StoreValidationException>()),
      429: ('RATE_LIMITED', isA<StoreRateLimitedException>()),
      500: ('INTERNAL', isA<StoreServerException>()),
      502: ('BAD_GATEWAY', isA<StoreServerException>()),
      503: ('SERVICE_UNAVAILABLE', isA<StoreServiceUnavailableException>()),
      400: ('BAD_REQUEST', isA<StoreUnexpectedResponseException>()),
      412: ('PRECONDITION_FAILED', isA<StorePreconditionFailedException>()),
    };
    for (final MapEntry(key: status, value: (code, matcher)) in cases.entries) {
      test(
        '$status maps to its type with code, requestId and details',
        () async {
          cloud.reply(
            'GET',
            '/v1/store-context',
            errorReply(
              status,
              code,
              details: [
                {'field': 'after', 'issue': 'unknown'},
              ],
              headers: {'retry-after': '7'},
            ),
          );
          final client = clientFor();
          await expectLater(
            client.context(),
            throwsA(
              allOf(
                matcher,
                isA<StoreApiException>()
                    .having((e) => e.statusCode, 'status', status)
                    .having((e) => e.code, 'code', code)
                    .having((e) => e.requestId, 'requestId', 'req-$status')
                    .having(
                      (e) => e.retryAfter,
                      'retryAfter',
                      const Duration(seconds: 7),
                    )
                    .having((e) => e.details.single.field, 'field', 'after')
                    .having((e) => e.details.single.issue, 'issue', 'unknown')
                    .having(
                      (e) => e.hasDetail('after', 'unknown'),
                      'hasDetail',
                      isTrue,
                    )
                    .having(
                      (e) => e.toString(),
                      'toString',
                      allOf(
                        contains('req-$status'),
                        isNot(contains(secretKey)),
                      ),
                    ),
              ),
            ),
          );
          client.close();
        },
      );
    }

    test('403 STORE_DISABLED is its own type', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        errorReply(403, 'STORE_DISABLED'),
      );
      final client = clientFor();
      await expectLater(
        client.context(),
        throwsA(isA<StoreDisabledException>()),
      );
      client.close();
    });

    test('409 eventsExpired is recognised', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'after', 'issue': 'eventsExpired'},
          ],
        ),
      );
      final client = clientFor();
      await expectLater(
        client.listEvents(after: 3),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isEventsExpired,
            'isEventsExpired',
            isTrue,
          ),
        ),
      );
      client.close();
    });

    test('a body that is not the envelope still gives the status', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        const Reply(502, '<html>bad gateway</html>'),
      );
      final client = clientFor();
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreServerException>()
              .having((e) => e.code, 'code', isNull)
              .having((e) => e.message, 'message', contains('502')),
        ),
      );
      cloud.reply(
        'GET',
        '/v1/store-context',
        const Reply(500, '{"error":"text"}'),
      );
      await expectLater(client.context(), throwsA(isA<StoreServerException>()));
      cloud.reply('GET', '/v1/store-context', const Reply(500, '[1]'));
      await expectLater(client.context(), throwsA(isA<StoreServerException>()));
      client.close();
    });

    test('Retry-After that is not a number of seconds is ignored', () async {
      cloud.reply(
        'GET',
        '/v1/store-context',
        errorReply(
          429,
          'RATE_LIMITED',
          headers: {'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT'},
        ),
      );
      final client = clientFor();
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            isNull,
          ),
        ),
      );
      cloud.reply(
        'GET',
        '/v1/store-context',
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '-4'}),
      );
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            isNull,
          ),
        ),
      );
      client.close();
    });

    test(
      'a redirect is not followed and the key is not sent elsewhere',
      () async {
        cloud.reply(
          'GET',
          '/v1/store-context',
          const Reply(302, null, {'location': 'http://127.0.0.1:1/'}),
        );
        final client = clientFor();
        await expectLater(
          client.context(),
          throwsA(
            isA<StoreUnexpectedResponseException>().having(
              (e) => e.statusCode,
              'status',
              302,
            ),
          ),
        );
        client.close();
      },
    );

    test(
      'bodies that do not match the contract are unexpected responses',
      () async {
        final client = clientFor();
        for (final body in <Object?>[
          '<html>',
          '[1,2]',
          {'data': 'text'},
          {
            'data': {'groupId': 'g'},
          },
          {
            'data': {...contextJson(), 'activatedAt': 'never'},
          },
        ]) {
          cloud.reply(
            'GET',
            '/v1/store-context',
            Reply(200, body, {'x-request-id': 'req-ok'}),
          );
          await expectLater(
            client.context(),
            throwsA(
              isA<StoreUnexpectedResponseException>().having(
                (e) => e.requestId,
                'requestId',
                'req-ok',
              ),
            ),
          );
        }
        cloud.reply(
          'GET',
          '/v1/store-context/events',
          Reply(200, {
            'data': {'not': 'a list'},
            'page': {'limit': 1},
          }),
        );
        await expectLater(
          client.listEvents(after: 0),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        cloud.reply(
          'GET',
          '/v1/store-context/events',
          Reply(200, {
            'data': ['x'],
            'page': {'limit': 1},
          }),
        );
        await expectLater(
          client.listEvents(after: 0),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        client.close();
      },
    );

    test('a body that is not valid UTF-8 is an unexpected response', () async {
      cloud.route('GET', '/v1/store-context', (_, response) async {
        response.statusCode = 200;
        response.add([0xff, 0xfe, 0xfd]);
        await response.close();
      });
      final client = clientFor();
      await expectLater(
        client.context(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('a connection that cannot be made is a network error', () async {
      final port = (await ServerSocket.bind(InternetAddress.loopbackIPv4, 0));
      final base = Uri.parse('http://127.0.0.1:${port.port}');
      await port.close();
      final client = clientFor(base: base);
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreNetworkException>()
              .having((e) => e.isTimeout, 'isTimeout', isFalse)
              .having((e) => e.causeType, 'causeType', isNotNull),
        ),
      );
      client.close();
    });

    test('a connection reset in the middle is a network error', () async {
      cloud.route('GET', '/v1/store-context', (_, response) async {
        final socket = await response.detachSocket(writeHeaders: false);
        socket.destroy();
      });
      final client = clientFor();
      await expectLater(
        client.context(),
        throwsA(isA<StoreNetworkException>()),
      );
      client.close();
    });

    test('a server that never answers ends with a timeout', () async {
      final never = Completer<void>();
      cloud.route('GET', '/v1/store-context', (_, _) => never.future);
      final client = clientFor(timeout: const Duration(milliseconds: 150));
      await expectLater(
        client.context(),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.isTimeout,
            'isTimeout',
            isTrue,
          ),
        ),
      );
      client.close();
      never.complete();
    });
  });
}
