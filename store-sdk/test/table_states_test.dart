import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fake_scheduler.dart';
import 'support/fixtures.dart';

// Obviously fake personal values: none may reach a toString or a message.
const pCustomer = 'Zorblax Customer';
const pNote = 'private-note-zz';
const pPhone = '+00 555 0100 999';
const personal = [pCustomer, pNote, pPhone];

const root = '/v1/store-context/table-states';
const tableA = 'k3v9x2q8m1b7n4c6d5f0g2h8j';
const tableB = 'b2b2b2b2b2b2b2b2b2b2b2b2b';
const tableC = 'c3c3c3c3c3c3c3c3c3c3c3c3c';

Map<String, Object?> bill(String id, {Map<String, Object?> extra = const {}}) =>
    {
      'savedTimestamp': 1796380000000,
      'userId': '665f0c2e8d1a4b0012345678',
      'table': {
        'status': 'BUSY',
        'note': pNote,
        'originalTable': {'id': id, 'name': 'T12'},
      },
      'products': [
        {
          '_id': '665f0c2e8d1a4b00aabbccdd',
          'name': {'it': 'Spaghetti'},
          'qt': 2,
        },
      ],
      'customer': {'name': pCustomer, 'telephone': pPhone},
      'payments': <Object?>[],
      ...extra,
    };

Map<String, Object?> listItem(String id, int savedAt) => {
  'tableId': id,
  'savedAt': savedAt,
  'checkout': bill(id),
};

Reply savedReply([String status = 'saved']) => Reply(
  200,
  {
    'data': {'status': status},
  },
  {'x-request-id': 'req-ok'},
);

Reply pageReply(List<Map<String, Object?>> items, {String? next}) => Reply(
  200,
  {
    'data': items,
    'page': {'limit': 20, 'next': next},
  },
  {'cache-control': 'no-store'},
);

StoreClient clientOf(
  FakeCloud cloud, {
  StoreKeyProvider? key,
  int? maxBodyBytes,
}) => StoreClient(
  baseUri: cloud.baseUri,
  keyProvider: key ?? () async => secretKey,
  timeout: const Duration(seconds: 5),
  maxBodyBytes: maxBodyBytes ?? 8 * 1024 * 1024,
);

void main() {
  late FakeCloud cloud;
  late StoreClient client;

  setUp(() async {
    cloud = await FakeCloud.start();
    client = clientOf(cloud);
  });

  tearDown(() async {
    client.close();
    await cloud.close();
  });

  group('save', () {
    test('sends the envelope exactly, without conditional headers', () async {
      cloud.reply('PUT', '$root/$tableA', savedReply());
      final source = bill(tableA);
      final result = await client.tableStates.save(
        tableA,
        savedAt: 1796380000001,
        checkout: source,
      );
      expect(result.isSaved, isTrue);
      expect(result.isStale, isFalse);
      expect(result.status, StoreTableStateStatus.saved);
      expect(result.requestId, 'req-ok');
      expect(result.toString(), contains('saved'));
      final request = cloud.requests.single;
      expect(request.method, 'PUT');
      expect(request.json, {'savedAt': 1796380000001, 'checkout': source});
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.headers['content-type'], contains('application/json'));
      expect(request.headers['authorization'], startsWith('Bearer fc_sk_'));
    });

    test('a stale answer is a result, not an error', () async {
      cloud.reply('PUT', '$root/$tableA', savedReply('stale'));
      final result = await client.tableStates.save(
        tableA,
        savedAt: 5,
        checkout: bill(tableA),
      );
      expect(result.isStale, isTrue);
      expect(result.isSaved, isFalse);
    });

    test('accepts the id of a sub-table', () async {
      cloud.reply('PUT', '$root/$tableA-12', savedReply());
      await client.tableStates.save(
        '$tableA-12',
        savedAt: 1,
        checkout: bill('$tableA-12'),
      );
      expect(cloud.requests.single.path, '$root/$tableA-12');
    });

    test('what is sent is the validated copy, whatever the caller does', () {
      final source = bill(tableA);
      final put = StoreTableStatePut(tableA, savedAt: 9, checkout: source);
      (source['table']! as Map<String, Object?>)['note'] = 'changed';
      source['extra'] = 1;
      expect((put.checkout['table']! as Map)['note'], pNote);
      expect(put.checkout.containsKey('extra'), isFalse);
      expect(() => put.checkout['x'] = 1, throwsUnsupportedError);
      expect(
        () => (put.checkout['products']! as List).add(1),
        throwsUnsupportedError,
      );
      expect(put.body, {'savedAt': 9, 'checkout': put.checkout});
      expect(
        put.toString(),
        'StoreTableStatePut(tableId: $tableA, savedAt: 9)',
      );
      for (final text in personal) {
        expect(put.toString(), isNot(contains(text)));
      }
    });

    group('is checked before any request, never quoting the value', () {
      Future<Object?> trySave(
        String id,
        Map<String, Object?> checkout, {
        int savedAt = 1,
      }) => client.tableStates.save(id, savedAt: savedAt, checkout: checkout);

      final cases = <String, Future<Object?> Function()>{
        'empty id': () => trySave('', bill('')),
        'upper case id': () => trySave('ABC', bill('ABC')),
        'long id': () => trySave('a' * 41, bill('a' * 41)),
        'subtable with four digits': () => trySave('a-1234', bill('a-1234')),
        'two dashes': () => trySave('a-1-2', bill('a-1-2')),
        'underscore': () => trySave('a_b', bill('a_b')),
        'savedAt 0': () => trySave(tableA, bill(tableA), savedAt: 0),
        'savedAt negative': () => trySave(tableA, bill(tableA), savedAt: -5),
        'savedAt above 2^53': () =>
            trySave(tableA, bill(tableA), savedAt: 9007199254740992),
        for (final key in [
          '_id',
          'companyId',
          'placeId',
          'groupId',
          'floodCloud',
        ])
          'reserved key $key': () =>
              trySave(tableA, bill(tableA, extra: {key: pCustomer})),
        'without table': () => trySave(tableA, {'products': <Object?>[]}),
        'table that is not an object': () =>
            trySave(tableA, bill(tableA, extra: {'table': pNote})),
        'without originalTable': () => trySave(
          tableA,
          bill(tableA, extra: {'table': <String, Object?>{}}),
        ),
        'originalTable of another table': () => trySave(tableA, bill(tableB)),
        'originalTable id that is not text': () => trySave(
          tableA,
          bill(
            tableA,
            extra: {
              'table': {
                'originalTable': {'id': 5},
              },
            },
          ),
        ),
        'products that is not a list': () =>
            trySave(tableA, bill(tableA, extra: {'products': pNote})),
        'returnedGoods that is not a list': () =>
            trySave(tableA, bill(tableA, extra: {'returnedGoods': pNote})),
        'customer that is a text': () =>
            trySave(tableA, bill(tableA, extra: {'customer': pCustomer})),
        'a value that is not JSON': () =>
            trySave(tableA, bill(tableA, extra: {'when': DateTime(2026)})),
        'NaN': () => trySave(tableA, bill(tableA, extra: {'x': double.nan})),
        'infinity': () =>
            trySave(tableA, bill(tableA, extra: {'x': double.infinity})),
        'a cycle': () {
          final loop = <String, Object?>{};
          loop['self'] = loop;
          return trySave(tableA, bill(tableA, extra: {'loop': loop}));
        },
        'a body over 8 MiB': () => trySave(
          tableA,
          bill(tableA, extra: {'blob': pNote * (8 * 1024 * 1024 ~/ 15 + 10)}),
        ),
      };
      cases.forEach((name, call) {
        test(name, () async {
          await expectLater(
            call(),
            throwsA(
              isA<ArgumentError>().having(
                (e) => e.toString(),
                'message',
                allOf([for (final text in personal) isNot(contains(text))]),
              ),
            ),
          );
          expect(cloud.requests, isEmpty);
        });
      });
    });

    test('the largest body is accepted', () async {
      cloud.reply('PUT', '$root/$tableA', savedReply());
      final base = bill(tableA);
      final room =
          8 * 1024 * 1024 -
          utf8.encode(jsonEncode({'savedAt': 1, 'checkout': base})).length -
          '"blob":""'.length -
          1;
      final big = {...base, 'blob': 'a' * room};
      await client.tableStates.save(tableA, savedAt: 1, checkout: big);
      expect(cloud.requests, hasLength(1));
    });

    test(
      'an answer that is not 200 or has an unknown status is unexpected',
      () async {
        cloud.reply(
          'PUT',
          '$root/$tableA',
          const Reply(201, {
            'data': {'status': 'saved'},
          }),
        );
        await expectLater(
          client.tableStates.save(tableA, savedAt: 1, checkout: bill(tableA)),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        cloud.reply('PUT', '$root/$tableA', savedReply('weird'));
        await expectLater(
          client.tableStates.save(tableA, savedAt: 1, checkout: bill(tableA)),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        cloud.reply(
          'PUT',
          '$root/$tableA',
          const Reply(200, {'data': <String, Object?>{}}),
        );
        await expectLater(
          client.tableStates.save(tableA, savedAt: 1, checkout: bill(tableA)),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      },
    );
  });

  group('delete', () {
    test('sends DELETE and accepts 204 each time', () async {
      cloud.reply('DELETE', '$root/$tableA', const Reply(204));
      await client.tableStates.delete(tableA);
      await client.tableStates.delete(tableA);
      expect(cloud.requests.map((r) => '${r.method} ${r.path}'), [
        'DELETE $root/$tableA',
        'DELETE $root/$tableA',
      ]);
      expect(cloud.requests.first.body, isEmpty);
    });

    test('an invalid id is refused without a request', () {
      expect(
        () => client.tableStates.delete('Bad Id'),
        throwsA(
          isA<ArgumentError>().having(
            (e) => e.toString(),
            'message',
            isNot(contains('Bad Id')),
          ),
        ),
      );
      expect(cloud.requests, isEmpty);
      expect(
        StoreTableStateDelete(tableA).toString(),
        'StoreTableStateDelete(tableId: $tableA)',
      );
    });
  });

  group('page', () {
    test('asks for 20 by default and sends the cursor as received', () async {
      cloud.script('GET', root, [
        pageReply([listItem(tableA, 10)], next: '665f0c2e8d1a4b0099887766'),
      ], pageReply([]));
      final first = await client.tableStates.page();
      expect(cloud.requests.first.query, {'limit': '20'});
      expect(first.items.single.tableId, tableA);
      expect(first.items.single.savedAt, 10);
      expect(first.items.single.savedTimestamp, 1796380000000);
      expect(first.next, '665f0c2e8d1a4b0099887766');
      await client.tableStates.page(limit: 5, cursor: first.next);
      expect(cloud.requests.last.query, {
        'limit': '5',
        'cursor': '665f0c2e8d1a4b0099887766',
      });
    });

    test('the bill of an element is deeply unmodifiable', () async {
      cloud.reply('GET', root, pageReply([listItem(tableA, 10)]));
      final item = (await client.tableStates.page()).items.single;
      expect(() => item.checkout['x'] = 1, throwsUnsupportedError);
      expect(
        () => (item.checkout['products']! as List).add(1),
        throwsUnsupportedError,
      );
      expect(item.toString(), 'StoreTableState(tableId: $tableA, savedAt: 10)');
      expect(item.toString(), isNot(contains(pCustomer)));
    });

    test('savedTimestamp is null when the bill has none', () {
      final item = StoreTableState.fromJson({
        'tableId': tableA,
        'savedAt': 1,
        'checkout': <String, Object?>{},
      });
      expect(item.savedTimestamp, isNull);
    });

    test('limit out of range is refused without a request', () {
      expect(() => client.tableStates.page(limit: 0), throwsArgumentError);
      expect(() => client.tableStates.page(limit: 21), throwsArgumentError);
      expect(cloud.requests, isEmpty);
    });

    test('an element without a bill is unexpected', () async {
      cloud.reply(
        'GET',
        root,
        pageReply([
          {'tableId': tableA, 'savedAt': 1},
        ]),
      );
      await expectLater(
        client.tableStates.page(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
    });
  });

  group('errors are typed and never retried', () {
    Future<void> check(
      String method,
      Reply reply,
      Future<Object?> Function() call,
      Matcher matcher,
    ) async {
      cloud.reply(method, method == 'GET' ? root : '$root/$tableA', reply);
      await expectLater(call(), throwsA(matcher));
      expect(cloud.requests, hasLength(1));
      cloud.requests.clear();
    }

    Future<Object?> put() =>
        client.tableStates.save(tableA, savedAt: 1, checkout: bill(tableA));

    test('409 limit and conflict have their helpers', () async {
      await check(
        'PUT',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'tableId', 'issue': 'tableStatesLimit'},
          ],
        ),
        put,
        isA<StoreConflictException>()
            .having((e) => e.isTableStatesLimit, 'limit', true)
            .having((e) => e.isTableStateConflict, 'conflict', false)
            .having((e) => e.requestId, 'requestId', 'req-409'),
      );
      await check(
        'PUT',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'tableId', 'issue': 'tableStateConflict'},
          ],
        ),
        put,
        isA<StoreConflictException>()
            .having((e) => e.isTableStatesLimit, 'limit', false)
            .having((e) => e.isTableStateConflict, 'conflict', true),
      );
    });

    test('the other statuses', () async {
      await check(
        'PUT',
        errorReply(413, 'PAYLOAD_TOO_LARGE'),
        put,
        isA<StorePayloadTooLargeException>(),
      );
      await check(
        'PUT',
        errorReply(415, 'UNSUPPORTED_MEDIA_TYPE'),
        put,
        isA<StoreUnsupportedMediaTypeException>(),
      );
      await check(
        'PUT',
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'savedAt', 'issue': 'maximum'},
          ],
        ),
        put,
        isA<StoreValidationException>().having(
          (e) => e.hasDetail('savedAt', 'maximum'),
          'detail',
          true,
        ),
      );
      await check(
        'PUT',
        errorReply(503, 'SERVICE_UNAVAILABLE', headers: {'retry-after': '7'}),
        put,
        isA<StoreServiceUnavailableException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 7),
        ),
      );
      await check(
        'PUT',
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '3'}),
        put,
        isA<StoreRateLimitedException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 3),
        ),
      );
      await check(
        'PUT',
        errorReply(403, 'STORE_DISABLED'),
        put,
        isA<StoreDisabledException>(),
      );
      await check(
        'PUT',
        errorReply(401, 'UNAUTHENTICATED'),
        put,
        isA<StoreUnauthenticatedException>(),
      );
      await check(
        'DELETE',
        errorReply(503, 'SERVICE_UNAVAILABLE'),
        () => client.tableStates.delete(tableA),
        isA<StoreServiceUnavailableException>(),
      );
      await check(
        'GET',
        errorReply(500, 'INTERNAL'),
        () => client.tableStates.page(),
        isA<StoreServerException>(),
      );
    });

    test('a lost connection names the route without the table', () async {
      client.close();
      await cloud.close();
      await expectLater(
        put(),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            allOf([
              contains('PUT /v1/store-context/table-states/{id}'),
              isNot(contains(tableA)),
            ]),
          ),
        ),
      );
      cloud = await FakeCloud.start();
    });
  });

  group('restoreAll', () {
    test('reads every page and follows next to the end', () async {
      cloud.route('GET', root, (request, response) {
        final cursor = request.query['cursor'];
        final reply = switch (cursor) {
          null => pageReply([listItem(tableA, 1)], next: 'c1'),
          // A short page that still has a next one.
          'c1' => pageReply([], next: 'c2'),
          'c2' => pageReply([listItem(tableB, 2), listItem(tableC, 3)]),
          _ => errorReply(500, 'INTERNAL'),
        };
        return sendReply(response, reply);
      });
      final restored = await client.tableStates.restoreAll();
      expect(restored.entries.map((e) => e.tableId), [tableA, tableB, tableC]);
      expect(cloud.requests.map((r) => r.query['cursor']), [null, 'c1', 'c2']);
      expect(cloud.requests.map((r) => r.query['limit']).toSet(), {'20'});
      expect(restored.duplicates, 0);
      expect(
        restored.toString(),
        'StoreTableStatesRestore(entries: 3, tables: 3)',
      );
      expect(
        () => restored.entries.add(restored.entries.first),
        throwsUnsupportedError,
      );
    });

    test('an empty point of sale gives an empty restore', () async {
      cloud.reply('GET', root, pageReply([]));
      final restored = await client.tableStates.restoreAll();
      expect(restored.entries, isEmpty);
      expect(restored.latestByTable, isEmpty);
    });

    test(
      'legacy duplicates: the greatest savedAt wins, the first on a tie',
      () async {
        StoreTableState entry(String id, int savedAt, String marker) =>
            StoreTableState(
              tableId: id,
              savedAt: savedAt,
              checkout: {'marker': marker},
            );
        final restored = StoreTableStatesRestore([
          entry(tableA, 5, 'old'),
          entry(tableB, 1, 'only'),
          entry(tableA, 9, 'new'),
          entry(tableA, 9, 'tie'),
          entry(tableA, 2, 'older'),
        ]);
        expect(restored.entries, hasLength(5));
        expect(restored.latestByTable.keys, [tableA, tableB]);
        expect(restored.latestByTable[tableA]!.checkout['marker'], 'new');
        expect(restored.duplicates, 3);
        expect(
          () => restored.latestByTable[tableC] = entry(tableC, 1, 'x'),
          throwsUnsupportedError,
        );
      },
    );

    test(
      'a failure in the middle returns nothing and is not retried',
      () async {
        cloud.route('GET', root, (request, response) {
          final reply = request.query['cursor'] == null
              ? pageReply([listItem(tableA, 1)], next: 'c1')
              : errorReply(503, 'SERVICE_UNAVAILABLE');
          return sendReply(response, reply);
        });
        await expectLater(
          client.tableStates.restoreAll(),
          throwsA(isA<StoreServiceUnavailableException>()),
        );
        expect(cloud.requests, hasLength(2));
      },
    );

    test('a malformed page in the middle returns nothing', () async {
      cloud.route('GET', root, (request, response) {
        final reply = request.query['cursor'] == null
            ? pageReply([listItem(tableA, 1)], next: 'c1')
            : const Reply(200, {'data': 'nope'});
        return sendReply(response, reply);
      });
      await expectLater(
        client.tableStates.restoreAll(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
    });

    test('a cursor given back is refused', () async {
      cloud.reply('GET', root, pageReply([listItem(tableA, 1)], next: 'c1'));
      await expectLater(
        client.tableStates.restoreAll(),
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

    test('a cloud that never ends stops at the page cap', () async {
      var n = 0;
      cloud.route(
        'GET',
        root,
        (_, response) => sendReply(response, pageReply([], next: 'c${n++}')),
      );
      await expectLater(
        client.tableStates.restoreAll(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(StoreTableStates.restoreMaxPages));
    });

    test('too many bills stop at the entry cap', () async {
      var n = 0;
      cloud.route('GET', root, (_, response) {
        final page = n++;
        return sendReply(
          response,
          pageReply([
            for (var i = 0; i < 20; i++) listItem(tableA, page * 20 + i),
          ], next: 'c$page'),
        );
      });
      await expectLater(
        client.tableStates.restoreAll(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(
        cloud.requests,
        hasLength(StoreTableStates.restoreMaxEntries ~/ 20 + 1),
      );
    });

    test('the cap counts the last page too', () async {
      var n = 0;
      cloud.route('GET', root, (_, response) {
        final page = n++;
        final last = page == 100;
        return sendReply(
          response,
          pageReply([
            for (var i = 0; i < (last ? 1 : 20); i++)
              listItem(tableA, page * 20 + i),
          ], next: last ? null : 'c$page'),
        );
      });
      await expectLater(
        client.tableStates.restoreAll(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(101));
    });

    group('a page larger than maxBodyBytes', () {
      late StoreClient small;
      setUp(() => small = clientOf(cloud, maxBodyBytes: 4096));
      tearDown(() => small.close());

      Map<String, Object?> fat(String id, int savedAt) => {
        'tableId': id,
        'savedAt': savedAt,
        'checkout': bill(id, extra: {'blob': 'a' * 1500}),
      };

      test('is read again once, at the same cursor, with 5 bills', () async {
        cloud.route('GET', root, (request, response) {
          final cursor = request.query['cursor'];
          final limit = request.query['limit'];
          final big = limit == '20';
          final reply = switch (cursor) {
            null => pageReply([
              for (var i = 0; i < (big ? 4 : 2); i++) fat(tableA, i),
            ], next: 'c1'),
            _ => pageReply([listItem(tableB, 9)]),
          };
          return sendReply(response, reply);
        });
        final restored = await small.tableStates.restoreAll();
        expect(restored.entries, hasLength(3));
        expect(
          cloud.requests.map((r) => '${r.query['limit']}/${r.query['cursor']}'),
          ['20/null', '5/null', '5/c1'],
        );
      });

      test('a second failure leaves nothing', () async {
        cloud.route(
          'GET',
          root,
          (_, response) => sendReply(
            response,
            pageReply([for (var i = 0; i < 4; i++) fat(tableA, i)]),
          ),
        );
        await expectLater(
          small.tableStates.restoreAll(),
          throwsA(
            isA<StoreUnexpectedResponseException>().having(
              (e) => e.responseTooLarge,
              'responseTooLarge',
              true,
            ),
          ),
        );
        expect(cloud.requests, hasLength(2));
      });

      test('another unexpected answer is not retried', () async {
        cloud.reply('GET', root, const Reply(200, {'data': 'nope'}));
        await expectLater(
          small.tableStates.restoreAll(),
          throwsA(
            isA<StoreUnexpectedResponseException>().having(
              (e) => e.responseTooLarge,
              'responseTooLarge',
              false,
            ),
          ),
        );
        expect(cloud.requests, hasLength(1));
      });
    });
  });

  group('operations', () {
    test('survive a round trip through JSON', () {
      final put = StoreTableStatePut(
        tableA,
        savedAt: 7,
        checkout: bill(tableA),
      );
      final back = StoreTableStateOperation.fromJson(
        jsonDecode(jsonEncode(put.toJson())) as Map<String, Object?>,
      );
      expect(back, isA<StoreTableStatePut>());
      expect((back as StoreTableStatePut).savedAt, 7);
      expect(back.checkout, put.checkout);
      final delete = StoreTableStateOperation.fromJson(
        StoreTableStateDelete(tableB).toJson(),
      );
      expect(delete, isA<StoreTableStateDelete>());
      expect(delete.tableId, tableB);
    });

    test('a stored operation is checked again', () {
      expect(
        () => StoreTableStateOperation.fromJson({'kind': 'nope'}),
        throwsFormatException,
      );
      expect(
        () => StoreTableStateOperation.fromJson({'tableId': tableA}),
        throwsFormatException,
      );
      expect(
        () => StoreTableStateOperation.fromJson({
          'kind': 'put',
          'tableId': tableA,
          'savedAt': 0,
          'checkout': bill(tableA),
        }),
        throwsArgumentError,
      );
    });

    test('the memory outbox keeps the order', () async {
      final outbox = StoreMemoryTableStatesOutbox();
      expect(await outbox.oldest(), isNull);
      await outbox.append(StoreTableStateDelete(tableA));
      await outbox.append(StoreTableStateDelete(tableB));
      expect(outbox.length, 2);
      final head = (await outbox.oldest())!;
      expect(head.tableId, tableA);
      // Another operation than the head is refused and nothing is lost.
      await expectLater(
        outbox.removeOldest(StoreTableStateDelete(tableB)),
        throwsStateError,
      );
      await expectLater(
        outbox.removeOldest(StoreTableStateDelete(tableA)),
        throwsStateError,
        reason: 'equal but not the same object',
      );
      expect(outbox.length, 2);
      await outbox.removeOldest(head);
      expect(outbox.operations.map((o) => o.tableId), [tableB]);
      await outbox.removeOldest((await outbox.oldest())!);
      await expectLater(
        outbox.removeOldest(StoreTableStateDelete(tableB)),
        throwsStateError,
      );
    });
  });

  group('the queue', () {
    late FakeScheduler scheduler;
    late StoreMemoryTableStatesOutbox outbox;
    late StoreTableStatesSync sync;
    late List<String> completed;
    late List<StoreTableStateRejection> rejected;
    late List<Object> errors;
    late List<StoreTableStatesSyncState> states;

    StoreTableStatesSync build({
      StoreClient? useClient,
      StoreTableStatesOutbox? useOutbox,
    }) => StoreTableStatesSync(
      client: useClient ?? client,
      outbox: useOutbox ?? outbox,
      scheduler: scheduler,
      random: Random(1),
      onStateChanged: states.add,
      onCompleted: (id, outcome) => completed.add('$id:${outcome.name}'),
      onRejected: rejected.add,
      onError: (error, _) => errors.add(error),
    );

    setUp(() {
      scheduler = FakeScheduler();
      outbox = StoreMemoryTableStatesOutbox();
      completed = [];
      rejected = [];
      errors = [];
      states = [];
      sync = build();
    });

    tearDown(() async {
      await sync.stop();
    });

    List<String> calls() => cloud.requests
        .map((r) => '${r.method} ${r.path.split('/').last}')
        .toList();

    Future<void> putA(int savedAt, [String id = tableA]) =>
        sync.put(id, savedAt: savedAt, checkout: bill(id));

    void okEverywhere() {
      for (final id in [tableA, tableB, tableC]) {
        cloud.reply('PUT', '$root/$id', savedReply());
        cloud.reply('DELETE', '$root/$id', const Reply(204));
      }
    }

    Future<void> next(int requests) =>
        waitFor(() => cloud.requests.length >= requests, reason: 'request');

    Future<void> sleeping() =>
        waitFor(() => scheduler.pending > 0, reason: 'a wait');

    test('sends in order, one call at a time', () async {
      var inFlight = 0;
      var most = 0;
      final gate = <Completer<void>>[];
      for (final id in [tableA, tableB, tableC]) {
        for (final method in ['PUT', 'DELETE']) {
          cloud.route(method, '$root/$id', (request, response) async {
            inFlight++;
            most = max(most, inFlight);
            final hold = Completer<void>();
            gate.add(hold);
            await hold.future;
            inFlight--;
            await sendReply(
              response,
              method == 'PUT' ? savedReply() : const Reply(204),
            );
          });
        }
      }
      sync.start();
      await putA(1);
      await next(1);
      await putA(2, tableB);
      await sync.delete(tableA);
      await sync.delete(tableC);
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(calls(), ['PUT $tableA'], reason: 'the rest waits');
      expect(sync.state.sending, isTrue);
      for (var i = 0; i < 4; i++) {
        await waitFor(() => gate.length > i, reason: 'a request');
        gate[i].complete();
      }
      expect(await sync.flush(), isTrue);
      expect(calls(), [
        'PUT $tableA',
        'PUT $tableB',
        'DELETE $tableA',
        'DELETE $tableC',
      ]);
      expect(most, 1);
      expect(completed, [
        '$tableA:saved',
        '$tableB:saved',
        '$tableA:deleted',
        '$tableC:deleted',
      ]);
      expect(outbox.length, 0);
      expect(sync.state.sending, isFalse);
      expect(sync.state.lastError, isNull);
      expect(states.any((s) => s.sending), isTrue);
    });

    test('a queue without an injected scheduler or random works', () async {
      cloud.reply('PUT', '$root/$tableA', savedReply());
      final plain = StoreTableStatesSync(client: client, outbox: outbox);
      plain.start();
      await plain.put(tableA, savedAt: 1, checkout: bill(tableA));
      expect(await plain.flush(), isTrue);
      await plain.stop();
      expect(cloud.requests, hasLength(1));
    });

    test('a stale answer is a completion, not an error', () async {
      cloud.reply('PUT', '$root/$tableA', savedReply('stale'));
      sync.start();
      await putA(1);
      expect(await sync.flush(), isTrue);
      expect(completed, ['$tableA:stale']);
      expect(errors, isEmpty);
    });

    test('the PUT of a table is sent again before its DELETE', () async {
      cloud.script('PUT', '$root/$tableA', [
        errorReply(503, 'SERVICE_UNAVAILABLE'),
      ], savedReply());
      cloud.reply('DELETE', '$root/$tableA', const Reply(204));
      sync.start();
      await putA(1);
      await sync.delete(tableA);
      await next(1);
      await sleeping();
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(calls(), ['PUT $tableA'], reason: 'the DELETE does not overtake');
      await scheduler.elapse(const Duration(seconds: 2));
      await next(2);
      expect(calls(), ['PUT $tableA', 'PUT $tableA']);
      expect(errors.single, isA<StoreServiceUnavailableException>());
      await sleeping();
      await scheduler.elapse(const Duration(seconds: 30));
      expect(await sync.flush(), isTrue);
      expect(calls(), ['PUT $tableA', 'PUT $tableA', 'DELETE $tableA']);
    });

    group('after an uncertain PUT', () {
      test(
        'a different operation waits 30 s from the first send of the PUT',
        () async {
          cloud.script('PUT', '$root/$tableA', [
            errorReply(500, 'INTERNAL'),
          ], savedReply());
          cloud.reply('DELETE', '$root/$tableA', const Reply(204));
          sync.start();
          await putA(1);
          await sync.delete(tableA);
          await next(1);
          await sleeping();
          // The retry of the same PUT is not held back.
          await scheduler.elapse(const Duration(seconds: 2));
          await next(2);
          await sleeping();
          await scheduler.elapse(const Duration(seconds: 27)); // 29 s in all
          await Future<void>.delayed(const Duration(milliseconds: 30));
          expect(calls(), ['PUT $tableA', 'PUT $tableA']);
          expect(completed, ['$tableA:saved']);
          await scheduler.elapse(const Duration(seconds: 1)); // 30 s
          expect(await sync.flush(), isTrue);
          expect(calls().last, 'DELETE $tableA');
          expect(StoreTableStatesSync.uncertainPutWait.inSeconds, 30);
        },
      );

      test('every uncertain kind sets it', () async {
        final kinds = <Reply>[
          errorReply(503, 'SERVICE_UNAVAILABLE', headers: {'retry-after': '1'}),
          errorReply(408, 'TIMEOUT'),
          const Reply(200, 'not json at all'),
        ];
        for (final kind in kinds) {
          cloud.requests.clear();
          cloud.script('PUT', '$root/$tableA', [kind], savedReply());
          cloud.reply('PUT', '$root/$tableB', savedReply());
          sync.start();
          await putA(1);
          await putA(1, tableB);
          await next(1);
          await sleeping();
          await scheduler.elapse(const Duration(seconds: 3));
          await next(2);
          await sleeping();
          await Future<void>.delayed(const Duration(milliseconds: 30));
          expect(calls(), ['PUT $tableA', 'PUT $tableA']);
          await scheduler.elapse(const Duration(seconds: 30));
          expect(await sync.flush(), isTrue);
          expect(calls().last, 'PUT $tableB');
        }
      });

      test('a lost connection sets it', () async {
        var first = true;
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          if (first) {
            first = false;
            (await response.detachSocket(writeHeaders: false)).destroy();
            return;
          }
          await sendReply(response, savedReply());
        });
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await putA(1);
        await putA(1, tableB);
        await next(1);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 3));
        await next(2);
        await sleeping();
        await Future<void>.delayed(const Duration(milliseconds: 30));
        expect(cloud.requests, hasLength(2));
        await scheduler.elapse(const Duration(seconds: 30));
        expect(await sync.flush(), isTrue);
      });

      test('a certain refusal or a 429 does not', () async {
        cloud.reply(
          'PUT',
          '$root/$tableA',
          errorReply(422, 'VALIDATION_ERROR'),
        );
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await putA(1);
        await putA(1, tableB);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'PUT $tableB']);
      });

      test('an uncertain DELETE does not', () async {
        cloud.script('DELETE', '$root/$tableA', [
          errorReply(500, 'INTERNAL'),
        ], const Reply(204));
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await sync.delete(tableA);
        await putA(1, tableB);
        await next(1);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 3));
        expect(await sync.flush(), isTrue);
        expect(calls(), ['DELETE $tableA', 'DELETE $tableA', 'PUT $tableB']);
      });

      test('two uncertain PUTs in a row: each waits its own 30 s', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(500, 'INTERNAL'),
        ], savedReply());
        cloud.script('PUT', '$root/$tableB', [
          errorReply(500, 'INTERNAL'),
        ], savedReply());
        cloud.reply('DELETE', '$root/$tableC', const Reply(204));
        sync.start();
        await putA(1);
        await putA(1, tableB);
        await sync.delete(tableC);
        await next(1);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 3)); // A again: 2
        await next(2);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 27)); // 30 s: B: 3
        await next(3);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 3)); // B again: 4
        await next(4);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 20));
        await Future<void>.delayed(const Duration(milliseconds: 30));
        expect(calls().contains('DELETE $tableC'), isFalse);
        await scheduler.elapse(const Duration(seconds: 8));
        expect(await sync.flush(), isTrue);
        expect(calls(), [
          'PUT $tableA',
          'PUT $tableA',
          'PUT $tableB',
          'PUT $tableB',
          'DELETE $tableC',
        ]);
      });

      test('stop cuts the wait and the operation stays queued', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(500, 'INTERNAL'),
        ], savedReply());
        sync.start();
        await putA(1);
        await sync.delete(tableA);
        await next(1);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 3));
        await next(2);
        await sleeping();
        await sync.stop();
        expect(outbox.operations.single, isA<StoreTableStateDelete>());
        expect(scheduler.pending, 0);
        expect(cloud.requests, hasLength(2));
      });
    });

    test('429 waits for Retry-After and sends the same call first', () async {
      cloud.script('PUT', '$root/$tableA', [
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '5'}),
      ], savedReply());
      cloud.reply('PUT', '$root/$tableB', savedReply());
      sync.start();
      await putA(1);
      await putA(1, tableB);
      await next(1);
      await sleeping();
      await scheduler.elapse(const Duration(seconds: 4));
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(cloud.requests, hasLength(1), reason: 'before Retry-After');
      await scheduler.elapse(const Duration(seconds: 4));
      expect(await sync.flush(), isTrue);
      expect(calls(), ['PUT $tableA', 'PUT $tableA', 'PUT $tableB']);
    });

    test('429 without Retry-After uses the growing wait', () async {
      cloud.script('PUT', '$root/$tableA', [
        errorReply(429, 'RATE_LIMITED'),
      ], savedReply());
      sync.start();
      await putA(1);
      await next(1);
      await sleeping();
      await scheduler.elapse(const Duration(seconds: 30));
      expect(await sync.flush(), isTrue);
      expect(cloud.requests, hasLength(2));
    });

    test('a lost connection keeps the operation and tries again', () async {
      var first = true;
      cloud.route('PUT', '$root/$tableA', (request, response) async {
        if (first) {
          first = false;
          (await response.detachSocket(writeHeaders: false)).destroy();
          return;
        }
        await sendReply(response, savedReply());
      });
      sync.start();
      await putA(1);
      await next(1);
      await sleeping();
      expect(outbox.length, 1, reason: 'kept while it is not delivered');
      await scheduler.elapse(const Duration(seconds: 30));
      expect(await sync.flush(), isTrue);
      expect(errors.single, isA<StoreNetworkException>());
      expect(outbox.length, 0);
    });

    test('a 5xx is retried with a wait that stops growing at 30 s', () async {
      cloud.script(
        'PUT',
        '$root/$tableA',
        List.generate(12, (_) => errorReply(500, 'INTERNAL')),
        savedReply(),
      );
      sync.start();
      await putA(1);
      for (var i = 1; i <= 12; i++) {
        await next(i);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 30));
      }
      expect(await sync.flush(), isTrue);
      expect(cloud.requests, hasLength(13));
      expect(sync.state.lastError, isNull);
    });

    test('a success that cannot be read is sent again', () async {
      cloud.script('PUT', '$root/$tableA', [
        const Reply(200, 'not json at all'),
      ], savedReply());
      sync.start();
      await putA(1);
      await next(1);
      await sleeping();
      await scheduler.elapse(const Duration(seconds: 30));
      expect(await sync.flush(), isTrue);
      expect(calls(), ['PUT $tableA', 'PUT $tableA']);
      expect(errors.single, isA<StoreUnexpectedResponseException>());
    });

    group('a refusal for good', () {
      Future<StoreTableStateRejection> refuse(Reply reply) async {
        cloud.reply('PUT', '$root/$tableA', reply);
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await putA(1);
        await putA(1, tableB);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'PUT $tableB'], reason: 'no retry');
        expect(completed, ['$tableB:saved']);
        expect(outbox.length, 0);
        expect(errors.single, isA<StoreApiException>());
        return rejected.single;
      }

      test('409 tableStatesLimit', () async {
        final r = await refuse(
          errorReply(
            409,
            'CONFLICT',
            details: [
              {'field': 'tableId', 'issue': 'tableStatesLimit'},
            ],
          ),
        );
        expect(r.reason, StoreTableStateRejectionReason.limitReached);
        expect(r.tableId, tableA);
        expect(r.operation, isA<StoreTableStatePut>());
        expect(r.error.requestId, 'req-409');
        expect(r.toString(), contains('limitReached'));
        expect(r.toString(), contains('req-409'));
        for (final text in personal) {
          expect(r.toString(), isNot(contains(text)));
        }
      });

      test('409 tableStateConflict', () async {
        final r = await refuse(
          errorReply(
            409,
            'CONFLICT',
            details: [
              {'field': 'tableId', 'issue': 'tableStateConflict'},
            ],
          ),
        );
        expect(r.reason, StoreTableStateRejectionReason.keyHeldElsewhere);
      });

      test('413', () async {
        final r = await refuse(errorReply(413, 'PAYLOAD_TOO_LARGE'));
        expect(r.reason, StoreTableStateRejectionReason.tooLarge);
      });

      test('422', () async {
        final r = await refuse(errorReply(422, 'VALIDATION_ERROR'));
        expect(r.reason, StoreTableStateRejectionReason.invalid);
      });

      test('415', () async {
        final r = await refuse(errorReply(415, 'UNSUPPORTED_MEDIA_TYPE'));
        expect(r.reason, StoreTableStateRejectionReason.other);
      });

      test(
        'a refused PUT does not stop the later operations of its table',
        () async {
          cloud.script('PUT', '$root/$tableA', [
            errorReply(422, 'VALIDATION_ERROR'),
          ], savedReply());
          cloud.reply('DELETE', '$root/$tableA', const Reply(204));
          sync.start();
          await putA(1);
          await putA(2);
          await sync.delete(tableA);
          expect(await sync.flush(), isTrue);
          expect(calls(), ['PUT $tableA', 'PUT $tableA', 'DELETE $tableA']);
          expect(rejected, hasLength(1));
          expect(completed, ['$tableA:saved', '$tableA:deleted']);
        },
      );
    });

    group('an answer that is not a known refusal pauses, nothing dropped', () {
      Future<void> paused(String method, Reply reply) async {
        var answers = 0;
        for (final id in [tableA, tableB]) {
          cloud.route(method, '$root/$id', (request, response) {
            final first = request.path.endsWith(tableA) && answers++ == 0;
            return sendReply(
              response,
              first
                  ? reply
                  : (method == 'PUT' ? savedReply() : const Reply(204)),
            );
          });
        }
        sync.start();
        if (method == 'PUT') {
          await putA(1);
        } else {
          await sync.delete(tableA);
        }
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreApiException>());
        expect(outbox.length, 1, reason: 'kept');
        expect(rejected, isEmpty);
        expect(errors, hasLength(1));
        expect(scheduler.hasTimer(StoreTableStatesSync.disabledRetry), isTrue);
        await scheduler.elapse(StoreTableStatesSync.disabledRetry);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['$method $tableA', '$method $tableA']);
        expect(outbox.length, 0);
        expect(sync.state.blocked, isNull);
      }

      final putCases = {
        '404': errorReply(404, 'NOT_FOUND'),
        '405': errorReply(405, 'METHOD_NOT_ALLOWED'),
        '400': errorReply(400, 'BAD_REQUEST'),
        '302': const Reply(302, null, {'location': '/elsewhere'}),
        'an unknown 409': errorReply(409, 'CONFLICT'),
        '418': errorReply(418, 'TEAPOT'),
      };
      putCases.forEach((name, reply) {
        test('PUT $name', () => paused('PUT', reply));
      });

      final deleteCases = {
        '404': errorReply(404, 'NOT_FOUND'),
        '413': errorReply(413, 'PAYLOAD_TOO_LARGE'),
        '415': errorReply(415, 'UNSUPPORTED_MEDIA_TYPE'),
        '422': errorReply(422, 'VALIDATION_ERROR'),
        'a 409 with a table state detail': errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'tableId', 'issue': 'tableStatesLimit'},
          ],
        ),
      };
      deleteCases.forEach((name, reply) {
        test('DELETE $name', () => paused('DELETE', reply));
      });

      test('a 408 is retried like a timeout', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(408, 'TIMEOUT'),
        ], savedReply());
        sync.start();
        await putA(1);
        await next(1);
        await sleeping();
        await scheduler.elapse(const Duration(seconds: 30));
        expect(await sync.flush(), isTrue);
        expect(sync.state.blocked, isNull);
        expect(rejected, isEmpty);
      });

      test('OPERATOR_NOT_ALLOWED waits for the application', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(403, 'OPERATOR_NOT_ALLOWED'),
        ], savedReply());
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreOperatorNotAllowedException>());
        expect(scheduler.pending, 0, reason: 'no timer');
        sync.resume();
        expect(await sync.flush(), isTrue);
      });

      test('a second pause replaces the timer of the first', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(404, 'NOT_FOUND'),
          errorReply(404, 'NOT_FOUND'),
        ], savedReply());
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        sync.resume();
        expect(await sync.flush(), isFalse);
        expect(scheduler.pending, 1, reason: 'one timer, not two');
        await scheduler.elapse(StoreTableStatesSync.disabledRetry);
        expect(await sync.flush(), isTrue);
      });

      test('no timer is made when the pause comes after a stop', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, errorReply(403, 'STORE_DISABLED'));
        });
        sync.start();
        await putA(1);
        await next(1);
        final stopping = sync.stop();
        hold.complete();
        await stopping;
        expect(sync.state.blocked, isA<StoreDisabledException>());
        expect(scheduler.pending, 0);
        expect(outbox.length, 1);
      });
    });

    group('a pause that drops nothing', () {
      test('401 pauses until resume, with the same operation first', () async {
        var valid = false;
        cloud.route(
          'PUT',
          '$root/$tableA',
          (request, response) => sendReply(
            response,
            valid ? savedReply() : errorReply(401, 'UNAUTHENTICATED'),
          ),
        );
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await putA(1);
        await putA(1, tableB);
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreUnauthenticatedException>());
        expect(outbox.length, 2);
        expect(scheduler.pending, 0, reason: 'it waits for the application');
        await putA(2, tableB);
        await Future<void>.delayed(const Duration(milliseconds: 30));
        expect(cloud.requests, hasLength(1));
        expect(outbox.length, 3);
        valid = true;
        sync.resume();
        expect(await sync.flush(), isTrue);
        expect(calls(), [
          'PUT $tableA',
          'PUT $tableA',
          'PUT $tableB',
          'PUT $tableB',
        ]);
        expect(sync.state.blocked, isNull);
        expect(sync.toString, returnsNormally);
        expect(sync.state.toString(), contains('running: true'));
      });

      test('resume with nothing paused does nothing', () async {
        sync.start();
        sync.resume();
        expect(await sync.flush(), isTrue);
        expect(cloud.requests, isEmpty);
      });

      test('a key with a bad format pauses too', () async {
        final broken = clientOf(cloud, key: () async => 'bad');
        addTearDown(broken.close);
        sync = build(useClient: broken);
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreInvalidKeyException>());
        expect(cloud.requests, isEmpty);
        expect(outbox.length, 1);
      });

      test('another 403 pauses', () async {
        cloud.reply('PUT', '$root/$tableA', errorReply(403, 'FORBIDDEN'));
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreForbiddenException>());
        expect(outbox.length, 1);
        expect(rejected, isEmpty);
      });

      test('STORE_DISABLED is tried again every 5 minutes', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(403, 'STORE_DISABLED'),
        ], savedReply());
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        expect(sync.state.blocked, isA<StoreDisabledException>());
        expect(scheduler.hasTimer(StoreTableStatesSync.disabledRetry), isTrue);
        await scheduler.elapse(const Duration(minutes: 4));
        expect(cloud.requests, hasLength(1));
        await scheduler.elapse(const Duration(minutes: 1));
        expect(await sync.flush(), isTrue);
        expect(cloud.requests, hasLength(2));
        expect(sync.state.blocked, isNull);
      });

      test('resume brings the retry of STORE_DISABLED forward', () async {
        cloud.script('PUT', '$root/$tableA', [
          errorReply(403, 'STORE_DISABLED'),
        ], savedReply());
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        sync.resume();
        expect(await sync.flush(), isTrue);
        expect(scheduler.pending, 0, reason: 'the timer was cancelled');
      });

      test('stop cancels the retry timer of a disabled store', () async {
        cloud.reply('PUT', '$root/$tableA', errorReply(403, 'STORE_DISABLED'));
        sync.start();
        await putA(1);
        expect(await sync.flush(), isFalse);
        await sync.stop();
        expect(scheduler.pending, 0);
        expect(outbox.length, 1);
      });
    });

    group('the outbox', () {
      test('survives a restart: the queue is read again in order', () async {
        final disk = _TextOutbox();
        cloud.reply(
          'PUT',
          '$root/$tableA',
          errorReply(503, 'SERVICE_UNAVAILABLE'),
        );
        sync = build(useOutbox: disk);
        sync.start();
        await putA(1);
        await sync.delete(tableA);
        await putA(1, tableB);
        await next(1);
        await sleeping();
        await sync.stop();
        expect(disk.texts, hasLength(3));
        cloud.requests.clear();

        okEverywhere();
        final restarted = _TextOutbox()..texts.addAll(disk.texts);
        sync = build(useOutbox: restarted);
        sync.start();
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'DELETE $tableA', 'PUT $tableB']);
        expect(restarted.texts, isEmpty);
      });

      test(
        'an answer whose removal fails is sent again, nothing is lost',
        () async {
          okEverywhere();
          final flaky = _TextOutbox()..failRemovals = 1;
          sync = build(useOutbox: flaky);
          sync.start();
          await putA(1);
          await next(1);
          await sleeping();
          await scheduler.elapse(const Duration(seconds: 30));
          expect(await sync.flush(), isTrue);
          expect(calls(), ['PUT $tableA', 'PUT $tableA']);
          expect(errors.single, isA<StateError>());
          expect(completed, ['$tableA:saved']);
        },
      );

      test(
        'a refusal whose removal fails is reported again after the retry',
        () async {
          cloud.reply(
            'PUT',
            '$root/$tableA',
            errorReply(422, 'VALIDATION_ERROR'),
          );
          final flaky = _TextOutbox()..failRemovals = 1;
          sync = build(useOutbox: flaky);
          sync.start();
          await putA(1);
          await next(1);
          await sleeping();
          await scheduler.elapse(const Duration(seconds: 30));
          expect(await sync.flush(), isTrue);
          expect(rejected, hasLength(1));
          expect(flaky.texts, isEmpty);
        },
      );

      test('a queue that cannot be read is reported and read again', () async {
        okEverywhere();
        final flaky = _TextOutbox()..failReads = 1;
        sync = build(useOutbox: flaky);
        await putA(1); // stored while the sync is stopped
        sync.start();
        await sleeping();
        expect(cloud.requests, isEmpty);
        await scheduler.elapse(const Duration(seconds: 30));
        expect(await sync.flush(), isTrue);
        expect(errors.single, isA<StateError>());
        expect(calls(), ['PUT $tableA']);
      });

      test(
        'a failed append reaches the caller and does not stop the next',
        () async {
          okEverywhere();
          final flaky = _TextOutbox()..failAppends = 1;
          sync = build(useOutbox: flaky);
          sync.start();
          await expectLater(putA(1), throwsA(isA<StateError>()));
          await putA(2, tableB);
          expect(await sync.flush(), isTrue);
          expect(calls(), ['PUT $tableB']);
        },
      );
    });

    group('start, stop and flush', () {
      test('an operation made while stopped waits for start', () async {
        okEverywhere();
        await putA(1);
        await sync.delete(tableA);
        expect(outbox.length, 2);
        expect(cloud.requests, isEmpty);
        expect(await sync.flush(), isFalse, reason: 'not running, not empty');
        sync.start();
        sync.start();
        expect(sync.state.running, isTrue);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'DELETE $tableA']);
        await sync.stop();
        await sync.stop();
        expect(sync.state.running, isFalse);
        expect(await sync.flush(), isTrue, reason: 'not running, empty');
      });

      test('an invalid operation never enters the queue', () async {
        sync.start();
        expect(
          () => sync.put('BAD', savedAt: 1, checkout: bill('BAD')),
          throwsArgumentError,
        );
        expect(() => sync.delete('BAD'), throwsArgumentError);
        expect(
          () => sync.put(tableA, savedAt: 1, checkout: bill(tableB)),
          throwsArgumentError,
        );
        expect(outbox.length, 0);
        expect(await sync.flush(), isTrue);
        expect(cloud.requests, isEmpty);
      });

      test(
        'stop waits for the request in flight and applies its outcome',
        () async {
          final hold = Completer<void>();
          cloud.route('PUT', '$root/$tableA', (request, response) async {
            await hold.future;
            await sendReply(response, savedReply());
          });
          cloud.reply('PUT', '$root/$tableB', savedReply());
          sync.start();
          await putA(1);
          await putA(1, tableB);
          await next(1);
          var stopped = false;
          final stopping = sync.stop().then((_) => stopped = true);
          await Future<void>.delayed(const Duration(milliseconds: 50));
          expect(stopped, isFalse, reason: 'the request is still in flight');
          expect(outbox.length, 2, reason: 'not removed before its outcome');
          hold.complete();
          await stopping;
          expect(outbox.operations.map((o) => o.tableId), [tableB]);
          expect(completed, ['$tableA:saved']);
          expect(calls(), ['PUT $tableA'], reason: 'nothing starts after stop');
          expect(sync.state.running, isFalse);
        },
      );

      test('stop cuts a wait short and keeps the operation', () async {
        cloud.reply('PUT', '$root/$tableA', errorReply(500, 'INTERNAL'));
        sync.start();
        await putA(1);
        await next(1);
        await sleeping();
        await sync.stop();
        expect(outbox.length, 1);
        expect(calls(), ['PUT $tableA']);
        // A new run goes on with the same operation.
        cloud.reply('PUT', '$root/$tableA', savedReply());
        sync.start();
        expect(await sync.flush(), isTrue);
        expect(outbox.length, 0);
      });

      test('stop in the middle of a failed answer does not wait', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, errorReply(500, 'INTERNAL'));
        });
        sync.start();
        await putA(1);
        await next(1);
        final stopping = sync.stop();
        hold.complete();
        await stopping;
        expect(scheduler.pending, 0);
        expect(outbox.length, 1);
      });

      test('flush while the queue works completes when it is empty', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, savedReply());
        });
        sync.start();
        await putA(1);
        await next(1);
        final flushing = sync.flush();
        final again = sync.flush();
        hold.complete();
        expect(await flushing, isTrue);
        expect(await again, isTrue);
      });

      test('flush returns false when stop comes first', () async {
        cloud.reply('PUT', '$root/$tableA', errorReply(500, 'INTERNAL'));
        sync.start();
        await putA(1);
        await next(1);
        await sleeping();
        final flushing = sync.flush();
        await sync.stop();
        expect(await flushing, isFalse);
      });

      test('the state reports every step', () async {
        cloud.reply('PUT', '$root/$tableA', savedReply());
        sync.start();
        await putA(1);
        expect(await sync.flush(), isTrue);
        await sync.stop();
        expect(states.first.running, isTrue);
        expect(states.any((s) => s.sending), isTrue);
        expect(states.last.running, isFalse);
      });
    });

    group('the transactional path', () {
      test('operations written by the application go out after wake', () async {
        okEverywhere();
        sync.start();
        // The application's own transaction: it writes, then commits.
        await outbox.append(
          StoreTableStatePut(tableA, savedAt: 3, checkout: bill(tableA)),
        );
        await outbox.append(StoreTableStateDelete(tableB));
        expect(cloud.requests, isEmpty, reason: 'nothing before the wake');
        sync.wake();
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'DELETE $tableB']);
      });

      test('wake does nothing while stopped or paused', () async {
        okEverywhere();
        await outbox.append(StoreTableStateDelete(tableB));
        sync.wake();
        await Future<void>.delayed(const Duration(milliseconds: 30));
        expect(cloud.requests, isEmpty);
      });

      test('a wake during a drain is not lost', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, savedReply());
        });
        cloud.reply('DELETE', '$root/$tableB', const Reply(204));
        sync.start();
        await putA(1);
        await next(1);
        await outbox.append(StoreTableStateDelete(tableB));
        sync.wake();
        hold.complete();
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'DELETE $tableB']);
      });
    });

    group('the calls to the outbox', () {
      test('are never concurrent', () async {
        okEverywhere();
        final disk = _TextOutbox();
        sync = build(useOutbox: disk);
        sync.start();
        for (var i = 1; i <= 4; i++) {
          unawaited(sync.put(tableA, savedAt: i, checkout: bill(tableA)));
          unawaited(sync.delete(tableB));
        }
        expect(await sync.flush(), isTrue);
        expect(await sync.flush(), isTrue);
        expect(cloud.requests, hasLength(8));
        expect(disk.most, 1);
        expect(disk.texts, isEmpty);
      });

      test(
        'removal of another operation is reported and nothing is skipped',
        () async {
          okEverywhere();
          final liar = _CopyingOutbox();
          sync = build(useOutbox: liar);
          sync.start();
          await putA(1);
          await next(1);
          await sleeping();
          await scheduler.elapse(const Duration(seconds: 30));
          await next(2);
          expect(errors.first, isA<StateError>());
          expect(liar.inner.length, 1, reason: 'still in the queue');
          expect(completed, isEmpty);
        },
      );
    });

    group('callbacks that throw', () {
      test('never stop the queue or send an operation twice', () async {
        cloud.reply('PUT', '$root/$tableA', savedReply());
        cloud.reply(
          'PUT',
          '$root/$tableB',
          errorReply(422, 'VALIDATION_ERROR'),
        );
        cloud.reply('DELETE', '$root/$tableC', const Reply(204));
        var calledError = 0;
        sync = StoreTableStatesSync(
          client: client,
          outbox: outbox,
          scheduler: scheduler,
          random: Random(1),
          onStateChanged: (_) => throw StateError('state'),
          onCompleted: (_, _) => throw StateError('completed'),
          onRejected: (_) => throw StateError('rejected'),
          onError: (_, _) {
            calledError++;
            throw StateError('error');
          },
        );
        sync.start();
        await putA(1);
        await putA(1, tableB);
        await sync.delete(tableC);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'PUT $tableB', 'DELETE $tableC']);
        expect(outbox.length, 0);
        expect(calledError, greaterThan(3));
        expect(sync.state.callbackFailures, greaterThan(6));
        expect(sync.state.toString(), contains('callbackFailures'));
      });

      test('are reported through onError', () async {
        cloud.reply('PUT', '$root/$tableA', savedReply());
        sync = StoreTableStatesSync(
          client: client,
          outbox: outbox,
          scheduler: scheduler,
          random: Random(1),
          onStateChanged: (_) => throw StateError('state'),
          onCompleted: (_, _) => throw StateError('completed'),
          onError: (error, _) => errors.add(error),
        );
        sync.start();
        await putA(1);
        expect(await sync.flush(), isTrue);
        expect(errors.whereType<StateError>(), isNotEmpty);
        expect(
          (errors.last as StateError).message,
          anyOf('state', 'completed'),
        );
        expect(sync.state.lastError, isNotNull);
      });
    });

    group('start during a stop', () {
      test('takes effect when the stop is over', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, savedReply());
        });
        cloud.reply('PUT', '$root/$tableB', savedReply());
        sync.start();
        await putA(1);
        await next(1);
        final stopping = sync.stop();
        expect(sync.stop(), same(stopping), reason: 'one stop at a time');
        sync.start();
        await putA(1, tableB); // stored: the sync is still stopping
        hold.complete();
        await stopping;
        expect(sync.state.running, isTrue);
        expect(await sync.flush(), isTrue);
        expect(calls(), ['PUT $tableA', 'PUT $tableB']);
      });

      test('a stop after that start cancels it', () async {
        final hold = Completer<void>();
        cloud.route('PUT', '$root/$tableA', (request, response) async {
          await hold.future;
          await sendReply(response, savedReply());
        });
        sync.start();
        await putA(1);
        await next(1);
        final stopping = sync.stop();
        sync.start();
        await sync.stop();
        hold.complete();
        await stopping;
        expect(sync.state.running, isFalse);
      });
    });

    test('the tables go in the order the application made them', () async {
      okEverywhere();
      sync.start();
      final ids = [tableA, tableB, tableC, tableA, tableB, tableC];
      for (var i = 0; i < ids.length; i++) {
        unawaited(sync.put(ids[i], savedAt: i + 1, checkout: bill(ids[i])));
      }
      expect(await sync.flush(), isTrue);
      expect(
        cloud.requests
            .map((r) => (r.json! as Map<String, Object?>)['savedAt'])
            .toList(),
        [1, 2, 3, 4, 5, 6],
      );
    });

    test('nothing the library writes quotes a bill', () async {
      cloud.reply('PUT', '$root/$tableA', errorReply(422, 'VALIDATION_ERROR'));
      sync.start();
      await putA(1);
      expect(await sync.flush(), isTrue);
      final texts = [
        sync.state.toString(),
        rejected.single.toString(),
        rejected.single.error.toString(),
        rejected.single.operation.toString(),
        errors.single.toString(),
      ];
      for (final text in texts) {
        for (final secret in personal) {
          expect(text, isNot(contains(secret)));
        }
      }
    });
  });
}

/// An outbox that keeps the operations as text, like a database would, and can
/// fail on purpose.
final class _TextOutbox implements StoreTableStatesOutbox {
  final List<String> texts = [];
  int failRemovals = 0;
  int failReads = 0;
  int failAppends = 0;
  int active = 0;
  int most = 0;

  @override
  Future<void> append(StoreTableStateOperation operation) async {
    await _enter();
    try {
      if (failAppends > 0) {
        failAppends--;
        throw StateError('append failed');
      }
      texts.add(jsonEncode(operation.toJson()));
    } finally {
      active--;
    }
  }

  @override
  Future<StoreTableStateOperation?> oldest() async {
    await _enter();
    active--;
    if (failReads > 0) {
      failReads--;
      throw StateError('read failed');
    }
    return texts.isEmpty
        ? null
        : StoreTableStateOperation.fromJson(
            jsonDecode(texts.first) as Map<String, Object?>,
          );
  }

  @override
  Future<void> removeOldest(StoreTableStateOperation operation) async {
    await _enter();
    try {
      if (failRemovals > 0) {
        failRemovals--;
        throw StateError('remove failed');
      }
      if (texts.isEmpty || texts.first != jsonEncode(operation.toJson())) {
        throw StateError('not the head');
      }
      texts.removeAt(0);
    } finally {
      active--;
    }
  }

  /// Marks a call as running; a second one at the same time is counted.
  Future<void> _enter() async {
    active++;
    most = max(most, active);
    await Future<void>.delayed(Duration.zero);
  }
}

/// An outbox whose [oldest] gives a copy each time, so a removal by identity
/// never finds the head.
final class _CopyingOutbox implements StoreTableStatesOutbox {
  final StoreMemoryTableStatesOutbox inner = StoreMemoryTableStatesOutbox();

  @override
  Future<void> append(StoreTableStateOperation operation) =>
      inner.append(operation);

  @override
  Future<StoreTableStateOperation?> oldest() async {
    final head = await inner.oldest();
    return head == null
        ? null
        : StoreTableStateOperation.fromJson(head.toJson());
  }

  @override
  Future<void> removeOldest(StoreTableStateOperation operation) =>
      inner.removeOldest(operation);
}
