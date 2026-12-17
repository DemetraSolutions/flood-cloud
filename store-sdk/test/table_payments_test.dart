import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const root = '/v1/store-context/table-payments';
const id1 = '6571a4f3c2b8e90012ab5001';
const id2 = '6571a4f3c2b8e90012ab5002';

Map<String, Object?> payment({
  String id = id1,
  String status = 'confirmed',
  Map<String, Object?>? outcome,
  Map<String, Object?> extra = const {},
}) => {
  'id': id,
  'status': status,
  'integratorName': 'Flood Pay',
  'reference': 'pay-2026-000123',
  'tableId': '12',
  'billId': 'lq3x9k2a',
  'amountCents': 1000,
  'tipCents': 100,
  'lines': [
    {
      'timestampId': 'lq3x9k5b',
      'name': 'Spritz',
      'quantity': 2,
      'amountCents': 1000,
    },
  ],
  'holdExpiresAt': '2026-12-17T10:20:30.000Z',
  'method': 'electronic',
  'providerReference': 'PSP-8f3a21c',
  'confirmedAt': '2026-12-17T10:17:02.000Z',
  'overdue': false,
  'outcome': outcome,
  'createdAt': '2026-12-17T10:15:30.000Z',
  'updatedAt': '2026-12-17T10:17:02.000Z',
  ...extra,
};

Reply one(Map<String, Object?> p) => Reply(
  200,
  {'data': p},
  {'x-request-id': 'req-pay', 'cache-control': 'no-store'},
);

Reply pageOf(List<Map<String, Object?>> items, {String? next}) => Reply(200, {
  'data': items,
  'page': {'limit': 100, 'next': next},
});

Map<String, Object?> eventJson(
  int seq,
  String type, {
  String kind = 'tablePayment',
  Object? current,
}) => {
  'seq': seq,
  'type': type,
  'occurredAt': '2026-12-17T10:15:30.000Z',
  'resource': {'kind': kind, 'id': id1},
  'current': current,
};

void main() {
  late FakeCloud cloud;
  late StoreClient client;

  setUp(() async {
    cloud = await FakeCloud.start();
    client = StoreClient(
      baseUri: cloud.baseUri,
      keyProvider: () async => secretKey,
      timeout: const Duration(seconds: 5),
    );
  });

  tearDown(() async {
    client.close();
    await cloud.close();
  });

  group('capability', () {
    test('reads it', () async {
      cloud.reply('GET', '$root/capability', one({'enabled': true}));
      expect(await client.tablePayments.capability(), isTrue);
      final request = cloud.requests.single;
      expect(request.headers['authorization'], startsWith('Bearer fc_sk_'));
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
    });

    test('declares and withdraws it with a one-flag body', () async {
      cloud.reply('PUT', '$root/capability', one({'enabled': true}));
      expect(await client.tablePayments.setCapability(true), isTrue);
      cloud.reply('PUT', '$root/capability', one({'enabled': false}));
      expect(await client.tablePayments.setCapability(false), isFalse);
      expect(cloud.requests.map((r) => r.json), [
        {'enabled': true},
        {'enabled': false},
      ]);
      expect(cloud.requests.first.headers.containsKey('if-match'), isFalse);
    });

    test('an answer without the flag is unexpected', () async {
      cloud.reply('GET', '$root/capability', one({'enabled': 'yes'}));
      await expectLater(
        client.tablePayments.capability(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
    });

    test('429 is not retried and carries the wait', () async {
      cloud.reply(
        'PUT',
        '$root/capability',
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '7'}),
      );
      await expectLater(
        client.tablePayments.setCapability(true),
        throwsA(
          isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            const Duration(seconds: 7),
          ),
        ),
      );
      expect(cloud.requests, hasLength(1));
    });

    test('503 after withdrawing is typed', () async {
      cloud.reply(
        'PUT',
        '$root/capability',
        errorReply(503, 'SERVICE_UNAVAILABLE'),
      );
      await expectLater(
        client.tablePayments.setCapability(false),
        throwsA(isA<StoreServiceUnavailableException>()),
      );
    });
  });

  group('a payment', () {
    test('reads every field', () async {
      cloud.reply('GET', '$root/$id1', one(payment()));
      final p = await client.tablePayments.get(id1);
      expect(p.id, id1);
      expect(p.status, TablePaymentStatuses.confirmed);
      expect(p.integratorName, 'Flood Pay');
      expect(p.reference, 'pay-2026-000123');
      expect(p.tableId, '12');
      expect(p.billId, 'lq3x9k2a');
      expect(p.amountCents, 1000);
      expect(p.tipCents, 100);
      expect(p.totalCents, 1100);
      expect(p.amountEuro, 10.0);
      expect(p.tipEuro, 1.0);
      expect(p.lines.single.timestampId, 'lq3x9k5b');
      expect(p.lines.single.name, 'Spritz');
      expect(p.lines.single.quantity, 2);
      expect(p.lines.single.amountCents, 1000);
      expect(p.holdExpiresAt, DateTime.utc(2026, 12, 17, 10, 20, 30));
      expect(p.method, 'electronic');
      expect(p.providerReference, 'PSP-8f3a21c');
      expect(p.confirmedAt, DateTime.utc(2026, 12, 17, 10, 17, 2));
      expect(p.overdue, isFalse);
      expect(p.outcome, isNull);
      expect(p.createdAt, DateTime.utc(2026, 12, 17, 10, 15, 30));
      expect(p.updatedAt, DateTime.utc(2026, 12, 17, 10, 17, 2));
      expect(p.needsApplying, isTrue);
      expect(p.isHeld, isFalse);
      expect(p.isGone, isFalse);
      expect(
        p.toString(),
        'StoreTablePayment(id: $id1, status: confirmed, tableId: 12, '
        'amountCents: 1000, tipCents: 100)',
      );
      expect(() => p.lines.add(p.lines.first), throwsUnsupportedError);
      expect(cloud.requests.single.path, '$root/$id1');
    });

    test('a hold has no collection data and no outcome yet', () async {
      cloud.reply(
        'GET',
        '$root/$id1',
        one(
          payment(
            status: 'held',
            extra: {
              'method': null,
              'providerReference': null,
              'confirmedAt': null,
              'lines': <Object?>[],
            },
          ),
        ),
      );
      final p = await client.tablePayments.get(id1);
      expect(p.isHeld, isTrue);
      expect(p.needsApplying, isFalse);
      expect(p.method, isNull);
      expect(p.confirmedAt, isNull);
      expect(p.lines, isEmpty);
    });

    test('released and expired are gone', () {
      for (final status in ['released', 'expired']) {
        final p = StoreTablePayment.fromJson(payment(status: status));
        expect(p.isGone, isTrue, reason: status);
        expect(p.needsApplying, isFalse);
      }
    });

    test('an applied payment with its outcome needs nothing', () {
      final p = StoreTablePayment.fromJson(
        payment(
          status: 'applied',
          outcome: {
            'status': 'applied',
            'reason': null,
            'at': '2026-12-17T10:18:40.000Z',
          },
        ),
      );
      expect(p.outcome!.status, 'applied');
      expect(p.outcome!.reason, isNull);
      expect(p.outcome!.at, DateTime.utc(2026, 12, 17, 10, 18, 40));
      expect(p.needsApplying, isFalse);
    });

    test('a rejected payment keeps its reason', () {
      final p = StoreTablePayment.fromJson(
        payment(
          status: 'rejected',
          outcome: {
            'status': 'rejected',
            'reason': 'billClosed',
            'at': '2026-12-17T10:18:40.000Z',
          },
          extra: {'overdue': true},
        ),
      );
      expect(p.outcome!.reason, 'billClosed');
      expect(p.overdue, isTrue);
    });

    test('malformed answers are unexpected, not crashes', () async {
      cloud.reply(
        'GET',
        '$root/$id1',
        one(payment(extra: {'amountCents': 'x'})),
      );
      await expectLater(
        client.tablePayments.get(id1),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(
        () => StoreTablePayment.fromJson(payment(outcome: {})),
        throwsFormatException,
      );
      expect(
        () => StoreTablePayment.fromJson(payment(extra: {'outcome': 'x'})),
        throwsFormatException,
      );
    });

    test('checks the id before the request', () {
      for (final bad in ['', 'abc', '../x', id1.toUpperCase(), '${id1}0']) {
        expect(() => client.tablePayments.get(bad), throwsArgumentError);
        expect(
          () => client.tablePayments.reportApplied(bad),
          throwsArgumentError,
        );
      }
      expect(cloud.requests, isEmpty);
    });

    test('404 is typed and 401 is not retried', () async {
      cloud.reply('GET', '$root/$id1', errorReply(404, 'NOT_FOUND'));
      await expectLater(
        client.tablePayments.get(id1),
        throwsA(isA<StoreNotFoundException>()),
      );
      cloud.reply('GET', '$root/$id1', errorReply(401, 'UNAUTHENTICATED'));
      await expectLater(
        client.tablePayments.get(id1),
        throwsA(isA<StoreUnauthenticatedException>()),
      );
      expect(cloud.requests, hasLength(2));
    });

    test(
      'a fixed segment after a collection stays fixed in a message',
      () async {
        final unreachable = StoreClient(
          baseUri: Uri.parse('http://127.0.0.1:1'),
          keyProvider: () async => secretKey,
          timeout: const Duration(seconds: 2),
        );
        addTearDown(unreachable.close);
        await expectLater(
          unreachable.tablePayments.reportApplied(id1),
          throwsA(
            isA<StoreNetworkException>().having(
              (e) => e.message,
              'message',
              contains('/v1/store-context/table-payments/{id}/outcome'),
            ),
          ),
        );
        await expectLater(
          unreachable.tablePayments.capability(),
          throwsA(
            isA<StoreNetworkException>().having(
              (e) => e.message,
              'message',
              contains('/v1/store-context/table-payments/capability'),
            ),
          ),
        );
      },
    );

    test('a network failure names the route and no id', () async {
      final unreachable = StoreClient(
        baseUri: Uri.parse('http://127.0.0.1:1'),
        keyProvider: () async => secretKey,
        timeout: const Duration(seconds: 2),
      );
      addTearDown(unreachable.close);
      await expectLater(
        unreachable.tablePayments.get(id1),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            allOf(
              contains('/v1/store-context/table-payments/{id}'),
              isNot(contains(id1)),
            ),
          ),
        ),
      );
    });
  });

  group('pending', () {
    test('asks for the pending ones with the page size and cursor', () async {
      cloud.reply(
        'GET',
        root,
        pageOf([payment(), payment(id: id2)], next: id2),
      );
      final page = await client.tablePayments.pending(limit: 10, cursor: id1);
      expect(page.items.map((p) => p.id), [id1, id2]);
      expect(page.next, id2);
      expect(cloud.requests.single.query, {
        'pending': 'true',
        'limit': '10',
        'cursor': id1,
      });
    });

    test('the default page is the largest one', () async {
      cloud.reply('GET', root, pageOf([]));
      await client.tablePayments.pending();
      expect(cloud.requests.single.query, {'pending': 'true', 'limit': '100'});
    });

    test('checks the limit before the request', () {
      expect(() => client.tablePayments.pending(limit: 0), throwsArgumentError);
      expect(
        () => client.tablePayments.pending(limit: 101),
        throwsArgumentError,
      );
      expect(cloud.requests, isEmpty);
    });

    test(
      'allPending reads every page and returns an unmodifiable list',
      () async {
        cloud.route('GET', root, (request, response) {
          final cursor = request.query['cursor'];
          return sendReply(response, switch (cursor) {
            null => pageOf([payment()], next: 'c1'),
            'c1' => pageOf([payment(id: id2)], next: 'c2'),
            _ => pageOf([payment(id: '6571a4f3c2b8e90012ab5003')]),
          });
        });
        final all = await client.tablePayments.allPending();
        expect(all.map((p) => p.id), [id1, id2, '6571a4f3c2b8e90012ab5003']);
        expect(() => all.add(all.first), throwsUnsupportedError);
        expect(cloud.requests, hasLength(3));
      },
    );

    test('allPending with nothing pending', () async {
      cloud.reply('GET', root, pageOf([]));
      expect(await client.tablePayments.allPending(), isEmpty);
    });

    test('allPending stops a cloud that repeats the cursor', () async {
      cloud.route(
        'GET',
        root,
        (request, response) =>
            sendReply(response, pageOf([payment()], next: 'same')),
      );
      await expectLater(
        client.tablePayments.allPending(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => e.message,
            'message',
            contains('cursor'),
          ),
        ),
      );
      expect(cloud.requests, hasLength(2));
    });

    test('allPending stops a cloud that never ends', () async {
      var n = 0;
      cloud.route(
        'GET',
        root,
        (request, response) => sendReply(response, pageOf([], next: 'c${n++}')),
      );
      await expectLater(
        client.tablePayments.allPending(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => e.message,
            'message',
            contains('${StoreTablePayments.maxPages}'),
          ),
        ),
      );
      expect(cloud.requests, hasLength(StoreTablePayments.maxPages));
    });

    test('allPending returns nothing when a page fails', () async {
      cloud.script('GET', root, [
        pageOf([payment()], next: 'c1'),
      ], errorReply(503, 'SERVICE_UNAVAILABLE'));
      await expectLater(
        client.tablePayments.allPending(),
        throwsA(isA<StoreServiceUnavailableException>()),
      );
    });
  });

  group('outcome', () {
    test('applied sends only the status', () async {
      cloud.reply(
        'PUT',
        '$root/$id1/outcome',
        one(
          payment(
            status: 'applied',
            outcome: {
              'status': 'applied',
              'reason': null,
              'at': '2026-12-17T10:18:40.000Z',
            },
          ),
        ),
      );
      final p = await client.tablePayments.reportApplied(id1);
      expect(p.status, 'applied');
      expect(p.outcome!.status, 'applied');
      final request = cloud.requests.single;
      expect(request.json, {'status': 'applied'});
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
    });

    test('rejected sends the reason, one request per reason', () async {
      cloud.reply(
        'PUT',
        '$root/$id1/outcome',
        one(payment(status: 'rejected')),
      );
      for (final reason in StoreTablePaymentRejection.values) {
        await client.tablePayments.reportRejected(id1, reason);
      }
      expect(cloud.requests.map((r) => r.json), [
        {'status': 'rejected', 'reason': 'billClosed'},
        {'status': 'rejected', 'reason': 'billSplit'},
        {'status': 'rejected', 'reason': 'linesChanged'},
        {'status': 'rejected', 'reason': 'notApplicable'},
      ]);
    });

    test('409 notConfirmed: it was never collected', () async {
      cloud.reply(
        'PUT',
        '$root/$id1/outcome',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'status', 'issue': 'notConfirmed'},
          ],
        ),
      );
      await expectLater(
        client.tablePayments.reportApplied(id1),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isNotConfirmed, 'isNotConfirmed', isTrue)
              .having((e) => e.isOutcomeAlreadySet, 'already', isFalse)
              .having((e) => e.requestId, 'requestId', 'req-409'),
        ),
      );
    });

    test(
      '409 outcomeAlreadySet: read the payment and align the till',
      () async {
        cloud.reply(
          'PUT',
          '$root/$id1/outcome',
          errorReply(
            409,
            'CONFLICT',
            details: [
              {'field': 'status', 'issue': 'outcomeAlreadySet'},
            ],
          ),
        );
        await expectLater(
          client.tablePayments.reportRejected(
            id1,
            StoreTablePaymentRejection.notApplicable,
          ),
          throwsA(
            isA<StoreConflictException>()
                .having((e) => e.isOutcomeAlreadySet, 'already', isTrue)
                .having((e) => e.isNotConfirmed, 'notConfirmed', isFalse),
          ),
        );
        expect(cloud.requests, hasLength(1));
      },
    );

    test('404, 422 and 503 are typed and not retried', () async {
      cloud.reply('PUT', '$root/$id1/outcome', errorReply(404, 'NOT_FOUND'));
      await expectLater(
        client.tablePayments.reportApplied(id1),
        throwsA(isA<StoreNotFoundException>()),
      );
      cloud.reply(
        'PUT',
        '$root/$id1/outcome',
        errorReply(422, 'VALIDATION_ERROR'),
      );
      await expectLater(
        client.tablePayments.reportApplied(id1),
        throwsA(isA<StoreValidationException>()),
      );
      cloud.reply(
        'PUT',
        '$root/$id1/outcome',
        errorReply(503, 'SERVICE_UNAVAILABLE'),
      );
      await expectLater(
        client.tablePayments.reportApplied(id1),
        throwsA(isA<StoreServiceUnavailableException>()),
      );
      expect(cloud.requests, hasLength(3));
    });
  });

  group('events', () {
    test('the three events carry the payment as it is now', () {
      for (final type in [
        StoreTablePaymentEventTypes.held,
        StoreTablePaymentEventTypes.confirmed,
        StoreTablePaymentEventTypes.released,
      ]) {
        final event = StoreEvent.fromJson(
          eventJson(5, type, current: payment(status: 'confirmed')),
        );
        expect(event.isTablePaymentEvent, isTrue, reason: type);
        // A `held` event read after the confirmation says `confirmed`.
        expect(event.tablePayment!.status, 'confirmed');
        expect(event.tablePayment!.id, id1);
      }
    });

    test('a null current, another kind or another type give no payment', () {
      final gone = StoreEvent.fromJson(eventJson(1, 'tablePayment.held'));
      expect(gone.isTablePaymentEvent, isTrue);
      expect(gone.tablePayment, isNull);
      final order = StoreEvent.fromJson(
        eventJson(2, 'order.created', kind: 'order', current: {'id': 'o1'}),
      );
      expect(order.isTablePaymentEvent, isFalse);
      expect(order.tablePayment, isNull);
      final future = StoreEvent.fromJson(
        eventJson(3, 'tablePayment.refunded', current: payment()),
      );
      expect(future.isTablePaymentEvent, isFalse);
      expect(future.tablePayment, isNull);
      final otherKind = StoreEvent.fromJson(
        eventJson(4, 'tablePayment.held', kind: 'bill', current: payment()),
      );
      expect(otherKind.tablePayment, isNull);
    });

    test('a current that is not a payment is a FormatException', () {
      final event = StoreEvent.fromJson(
        eventJson(1, 'tablePayment.held', current: {'id': id1}),
      );
      expect(() => event.tablePayment, throwsFormatException);
      expect(event.tryTablePayment, isNull);
    });

    test('tryTablePayment reads a good current and null for the rest', () {
      final good = StoreEvent.fromJson(
        eventJson(1, 'tablePayment.held', current: payment()),
      );
      expect(good.tryTablePayment!.id, id1);
      expect(
        StoreEvent.fromJson(eventJson(2, 'tablePayment.held')).tryTablePayment,
        isNull,
      );
    });

    test('the events of the QR codes have their names', () {
      expect(StoreTableQrEventTypes.keyRotated, 'tableQrKey.rotated');
      expect(
        StoreTableQrEventTypes.tableRegenerated,
        'tableQr.tableRegenerated',
      );
    });

    test('lines that are not a list of objects are not dropped silently', () {
      expect(
        () => StoreTablePayment.fromJson(payment(extra: {'lines': 'x'})),
        throwsFormatException,
      );
      expect(
        () => StoreTablePayment.fromJson(payment(extra: {'lines': null})),
        throwsFormatException,
      );
      expect(
        () => StoreTablePayment.fromJson(
          payment(
            extra: {
              'lines': [1],
            },
          ),
        ),
        throwsFormatException,
      );
    });

    test(
      'a page with payment, unknown and future events is read whole',
      () async {
        cloud.reply(
          'GET',
          '/v1/store-context/events',
          Reply(200, {
            'data': [
              eventJson(
                1,
                'tablePayment.held',
                current: payment(status: 'held'),
              ),
              eventJson(
                2,
                'brandNew.thing',
                kind: 'unknown',
                current: {'x': 1},
              ),
              eventJson(3, 'tablePayment.confirmed', current: payment()),
              eventJson(4, 'tablePayment.released'),
            ],
            'page': {'limit': 50, 'next': null},
          }),
        );
        final page = await client.listEvents(after: 0);
        expect(page.events.map((e) => e.tablePayment?.status), [
          'held',
          null,
          'confirmed',
          null,
        ]);
      },
    );
  });
}
