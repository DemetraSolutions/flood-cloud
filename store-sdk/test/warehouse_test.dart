import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const placeId = '665f00000000000000000010';
const storageA = '665f00000000000000000021';
const storageB = '665f00000000000000000022';
const productA = '665f00000000000000000031';
const productB = '665f00000000000000000032';
const movementId = '665f00000000000000000041';
const otherMovementId = '665f00000000000000000042';
const operatorId = '665f00000000000000000001';
const keyId = '665f00000000000000000002';
const stockPath = '/v1/store-context/warehouse/stock';
const movementsPath = '/v1/store-context/warehouse/movements';
const onePath = '$movementsPath/$movementId';

// Obviously fake personal values: none may reach a toString or a message.
const pNote = 'private-note-zz';
const pNumber = 'DOC-ZZ-7777';
const pBarcode = '9990000000017';
const personal = [pNote, pNumber, pBarcode];

Map<String, Object?> stockJson({String product = productA}) => {
  'productId': product,
  'storages': [
    {'storageId': storageA, 'quantity': 50, 'min': 1, 'max': 100, 'x': 1},
    {'storageId': storageB, 'quantity': 3.5, 'min': 0, 'max': null},
    'skipped',
  ],
  'futureField': {
    'k': [1],
  },
};

Map<String, Object?> rowJson({
  String id = movementId,
  Map<String, Object?> extra = const {},
}) => {
  'id': id,
  'type': 'LT',
  'date': '2026-12-10T10:00:00.000Z',
  'rule': {'id': 'l2', 'name': 'Load', 'type': 'L', 'quantity': 'plus'},
  'companyId': 'c1',
  'placeId': placeId,
  'storageId': storageA,
  'supplierId': '665f00000000000000000050',
  'documentType': 'DDT',
  'documentNumber': pNumber,
  'documentDate': '2026-12-09T00:00:00.000Z',
  'note': pNote,
  'lineCount': 2,
  'origin': {'kind': 'sale', 'saleId': 's1', 'documentId': 'd1'},
  'canceled': true,
  'reversalOf': otherMovementId,
  'userId': operatorId,
  'operation': {'id': 'op1', 'kind': 'transfer'},
  'futureField': 1,
  ...extra,
};

Map<String, Object?> detailJson({String id = movementId}) {
  final row = rowJson(id: id)..remove('lineCount');
  return {
    ...row,
    'lines': [
      {
        'product': {
          'id': productA,
          'code': 'P1',
          'name': {'it': 'Zorblax'},
          'type': 'product',
          'measureLoad': 'pz',
        },
        'barcode': pBarcode,
        'quantity': 4,
        'value': -4,
      },
      'skipped',
    ],
    'author': {'userId': operatorId, 'storeKeyId': keyId},
    'insertDate': '2026-12-10T10:00:01.000Z',
    'updateDate': '2026-12-11T10:00:00.000Z',
    'cancellation': {
      'at': '2026-12-12T10:00:00.000Z',
      'userId': operatorId,
      'reversalId': otherMovementId,
    },
    'siblings': [rowJson(id: otherMovementId), 'skipped'],
  };
}

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientFor() => StoreClient(
    baseUri: cloud.baseUri,
    keyProvider: () async => secretKey,
    timeout: const Duration(seconds: 5),
  );

  Reply okList(List<Object?> data, {String? next, int limit = 100}) => Reply(
    200,
    {
      'data': data,
      'page': {'limit': limit, 'next': next},
    },
    {'x-request-id': 'req-200'},
  );

  Future<void> rejected(Future<Object?> Function() call, String name) async {
    final before = cloud.requests.length;
    await expectLater(
      call(),
      throwsA(
        isA<ArgumentError>().having(
          (e) => e.toString(),
          'text',
          allOf(contains(name), isNot(contains(pNote))),
        ),
      ),
    );
    expect(cloud.requests.length, before, reason: 'no request is sent');
  }

  group('models', () {
    test('a stock item is read with its storages and whole object', () {
      final item = StoreStockItem.fromJson(stockJson());
      expect(item.productId, productA);
      expect(item.storages, hasLength(2));
      final a = item.storage(storageA)!;
      expect(a.quantity, 50);
      expect(a.min, 1);
      expect(a.max, 100);
      expect(a.raw['x'], 1);
      final b = item.storage(storageB)!;
      expect(b.quantity, 3.5);
      expect(b.max, isNull);
      expect(item.storage('665f00000000000000000099'), isNull);
      expect(item.storage(storageA.toUpperCase()), same(a));
      expect(item.raw['futureField'], {
        'k': [1],
      });
      expect(() => item.storages.add(a), throwsUnsupportedError);
      final bare = StoreStockItem.fromJson({'productId': productB});
      expect(bare.storages, isEmpty);
      final empty = StoreStockStorage.fromJson({'storageId': storageA});
      expect(empty.quantity, isNull);
      expect(empty.min, isNull);
      expect(
        () => StoreStockItem.fromJson({'storages': []}),
        throwsFormatException,
      );
      expect(
        () => StoreStockStorage.fromJson({'quantity': 1}),
        throwsFormatException,
      );
    });

    test('a movement of the list is read tolerantly', () {
      final m = StoreWarehouseMovement.fromJson(rowJson());
      expect(m.id, movementId);
      expect(m.type, 'LT');
      expect(m.date, DateTime.utc(2026, 12, 10, 10));
      expect(m.ruleId, 'l2');
      expect(m.storageId, storageA);
      expect(m.supplierId, '665f00000000000000000050');
      expect(m.documentType, 'DDT');
      expect(m.documentNumber, pNumber);
      expect(m.documentDate, DateTime.utc(2026, 12, 9));
      expect(m.note, pNote);
      expect(m.lineCount, 2);
      expect(m.origin.kind, 'sale');
      expect(m.origin.saleId, 's1');
      expect(m.origin.documentId, 'd1');
      expect(m.canceled, isTrue);
      expect(m.reversalOf, otherMovementId);
      expect(m.userId, operatorId);
      expect(m.operationId, 'op1');
      expect(m.operationKind, 'transfer');
      expect(m.raw['futureField'], 1);
      final bare = StoreWarehouseMovement.fromJson({'id': movementId});
      expect(bare.type, isNull);
      expect(bare.date, isNull);
      expect(bare.ruleId, isNull);
      expect(bare.lineCount, 0);
      expect(bare.origin.kind, isNull);
      expect(bare.origin.saleId, isNull);
      expect(bare.origin.documentId, isNull);
      expect(bare.canceled, isFalse);
      expect(bare.operationId, isNull);
      expect(bare.operationKind, isNull);
      expect(() => StoreWarehouseMovement.fromJson({}), throwsFormatException);
    });

    test('a detail has lines, author, cancellation and siblings', () {
      final d = StoreWarehouseMovementDetail.fromJson(detailJson());
      expect(d.id, movementId);
      expect(d.lineCount, 1);
      expect(d.lines, hasLength(1));
      final line = d.lines.single;
      expect(line.productId, productA);
      expect(line.barcode, pBarcode);
      expect(line.quantity, 4);
      expect(line.value, -4);
      expect((line.raw['product'] as Map)['code'], 'P1');
      expect(d.author.userId, operatorId);
      expect(d.author.storeKeyId, keyId);
      expect(d.insertDate, DateTime.utc(2026, 12, 10, 10, 0, 1));
      expect(d.updateDate, DateTime.utc(2026, 12, 11, 10));
      expect(d.cancellation!.at, DateTime.utc(2026, 12, 12, 10));
      expect(d.cancellation!.userId, operatorId);
      expect(d.cancellation!.reversalId, otherMovementId);
      expect(d.siblings.single.id, otherMovementId);
      expect(() => d.lines.clear(), throwsUnsupportedError);
      expect(() => d.siblings.clear(), throwsUnsupportedError);
      expect(d, isA<StoreWarehouseMovement>());
    });

    test('a bare detail has neutral values', () {
      final d = StoreWarehouseMovementDetail.fromJson({'id': movementId});
      expect(d.lines, isEmpty);
      expect(d.lineCount, 0);
      expect(d.siblings, isEmpty);
      expect(d.cancellation, isNull);
      expect(d.author.userId, isNull);
      expect(d.author.storeKeyId, isNull);
      expect(d.insertDate, isNull);
      final line = StoreMovementLine.fromJson({});
      expect(line.productId, isNull);
      expect(line.barcode, isNull);
      expect(line.quantity, isNull);
      expect(line.value, isNull);
      final cancel = StoreMovementCancellation.fromJson({});
      expect(cancel.at, isNull);
      expect(cancel.userId, isNull);
      expect(cancel.reversalId, isNull);
      expect(
        () => StoreWarehouseMovementDetail.fromJson({}),
        throwsFormatException,
      );
    });

    test('toString shows identifiers, type and counts, never values', () {
      final texts = [
        StoreStockItem.fromJson(stockJson()),
        StoreStockItem.fromJson(stockJson()).storages.first,
        StoreWarehouseMovement.fromJson(rowJson()),
        StoreWarehouseMovementDetail.fromJson(detailJson()),
        StoreMovementLine.fromJson(
          (detailJson()['lines'] as List).first as Map<String, Object?>,
        ),
      ].map((e) => e.toString()).join(' | ');
      for (final value in [...personal, 'Zorblax']) {
        expect(texts, isNot(contains(value)), reason: value);
      }
      expect(texts, contains('StoreStockItem(productId: $productA'));
      expect(texts, contains('storages: 2'));
      expect(texts, contains('type: LT'));
      expect(texts, contains('lines: 2'));
      expect(texts, contains('siblings: 1'));
      expect(texts, isNot(contains(operatorId)));
    });
  });

  group('stock', () {
    test('stockPage: path, default limit, typed page', () async {
      cloud.reply('GET', stockPath, okList([stockJson()]));
      final client = clientFor();
      final page = await client.warehouse.stockPage();
      expect(page.items.single.productId, productA);
      expect(page.next, isNull);
      final request = cloud.requests.single;
      expect(request.method, 'GET');
      expect(request.path, stockPath);
      expect(request.query, {'limit': '100'});
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(() => page.items.add(page.items.first), throwsUnsupportedError);
      expect(
        () => (page.items.single.raw['futureField'] as Map)['z'] = 1,
        throwsUnsupportedError,
      );
      expect(
        () =>
            ((page.items.single.raw['storages'] as List).first as Map)['q'] = 1,
        throwsUnsupportedError,
      );
      client.close();
    });

    test('stockPage: every filter is sent, encoded', () async {
      cloud.reply('GET', stockPath, okList(<Object?>[], next: 'a b/=+'));
      final client = clientFor();
      final page = await client.warehouse.stockPage(
        limit: 200,
        cursor: 'x y/=+',
        storageId: storageA,
        productId: productB,
      );
      expect(page.next, 'a b/=+');
      expect(cloud.requests.single.query, {
        'limit': '200',
        'cursor': 'x y/=+',
        'storageId': storageA,
        'productId': productB,
      });
      expect(cloud.requests.single.uri.query, contains('x+y%2F%3D%2B'));
      client.close();
    });

    test('stockPage: invalid arguments send nothing', () async {
      final client = clientFor();
      await rejected(() => client.warehouse.stockPage(limit: 0), 'limit');
      await rejected(() => client.warehouse.stockPage(limit: 201), 'limit');
      await rejected(
        () => client.warehouse.stockPage(storageId: 'xyz$pNote'),
        'storageId',
      );
      await rejected(
        () => client.warehouse.stockPage(productId: '..'),
        'productId',
      );
      await rejected(
        () async => client.warehouse.stock(limit: 0).toList(),
        'limit',
      );
      client.close();
    });

    test(
      'stock: all pages, filters carried, cursor sent after the first',
      () async {
        cloud.script('GET', stockPath, [
          okList([stockJson()], next: 'c2'),
          okList([stockJson(product: productB)], next: 'c3'),
          okList([]),
        ], okList([]));
        final client = clientFor();
        final ids = [
          await for (final i in client.warehouse.stock(
            limit: 1,
            storageId: storageA,
            productId: productA,
          ))
            i.productId,
        ];
        expect(ids, [productA, productB]);
        expect(cloud.requests, hasLength(3));
        expect(cloud.requests[0].query.containsKey('cursor'), isFalse);
        expect(cloud.requests[1].query, {
          'limit': '1',
          'storageId': storageA,
          'productId': productA,
          'cursor': 'c2',
        });
        expect(cloud.requests[2].query['cursor'], 'c3');
        client.close();
      },
    );

    test('stock: a repeated cursor ends the stream with an error', () async {
      cloud.reply('GET', stockPath, okList([stockJson()], next: 'same'));
      final client = clientFor();
      await expectLater(
        client.warehouse.stock().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('stock: a bad item is an unexpected response', () async {
      cloud.reply(
        'GET',
        stockPath,
        okList([
          {'storages': <Object?>[]},
        ]),
      );
      final client = clientFor();
      await expectLater(
        client.warehouse.stockPage(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('movements', () {
    test('movementsPage: path, default limit, typed page', () async {
      cloud.reply('GET', movementsPath, okList([rowJson()], limit: 50));
      final client = clientFor();
      final page = await client.warehouse.movementsPage();
      expect(page.items.single.id, movementId);
      expect(page.info.limit, 50);
      expect(cloud.requests.single.path, movementsPath);
      expect(cloud.requests.single.query, {'limit': '50'});
      expect(
        () => (page.items.single.raw['origin'] as Map)['kind'] = 'x',
        throwsUnsupportedError,
      );
      client.close();
    });

    test('movementsPage: every filter is sent, dates in UTC at ms', () async {
      cloud.reply('GET', movementsPath, okList([]));
      final client = clientFor();
      await client.warehouse.movementsPage(
        limit: 200,
        cursor: 'k 1',
        dateFrom: DateTime.utc(2026, 12, 1, 8, 30, 15, 123, 456),
        dateTo: DateTime.fromMillisecondsSinceEpoch(
          DateTime.utc(2026, 12, 2).millisecondsSinceEpoch,
        ),
        type: 'DT',
        storageId: storageB,
        productId: productA,
        origin: 'manual',
      );
      expect(cloud.requests.single.query, {
        'limit': '200',
        'cursor': 'k 1',
        'dateFrom': '2026-12-01T08:30:15.123Z',
        'dateTo': '2026-12-02T00:00:00.000Z',
        'type': 'DT',
        'storageId': storageB,
        'productId': productA,
        'origin': 'manual',
      });
      client.close();
    });

    test('movementsPage: every type and origin is accepted', () async {
      cloud.reply('GET', movementsPath, okList([]));
      final client = clientFor();
      for (final type in ['L', 'D', 'LT', 'DT', 'DC', 'LC', 'LP', 'DP']) {
        await client.warehouse.movementsPage(type: type);
      }
      for (final origin in ['sale', 'document', 'manual', 'legacy']) {
        await client.warehouse.movementsPage(origin: origin);
      }
      expect(cloud.requests, hasLength(12));
      client.close();
    });

    test('movementsPage: invalid arguments send nothing', () async {
      final client = clientFor();
      final day = DateTime.utc(2026, 12, 1);
      await rejected(() => client.warehouse.movementsPage(limit: 0), 'limit');
      await rejected(() => client.warehouse.movementsPage(limit: 201), 'limit');
      await rejected(() => client.warehouse.movementsPage(type: 'XX'), 'type');
      await rejected(() => client.warehouse.movementsPage(type: pNote), 'type');
      await rejected(
        () => client.warehouse.movementsPage(origin: 'other'),
        'origin',
      );
      await rejected(
        () => client.warehouse.movementsPage(storageId: pNote),
        'storageId',
      );
      await rejected(
        () => client.warehouse.movementsPage(productId: pNote),
        'productId',
      );
      await rejected(
        () => client.warehouse.movementsPage(dateFrom: day, dateTo: day),
        'dateTo',
      );
      await rejected(
        () => client.warehouse.movementsPage(
          dateFrom: day,
          dateTo: DateTime.utc(2026, 12, 1, 0, 0, 0, 0, 900),
        ),
        'dateTo',
      );
      await rejected(
        () async => client.warehouse
            .movements(
              dateFrom: day,
              dateTo: day.subtract(const Duration(days: 1)),
            )
            .toList(),
        'dateTo',
      );
      client.close();
    });

    test('movements: all pages, filters carried, guard', () async {
      cloud.script('GET', movementsPath, [
        okList([rowJson()], next: 'm2'),
        okList([rowJson(id: otherMovementId)]),
      ], okList([]));
      final client = clientFor();
      final ids = [
        await for (final m in client.warehouse.movements(
          limit: 1,
          dateFrom: DateTime.utc(2026, 12, 1),
          dateTo: DateTime.utc(2026, 12, 8),
          type: 'L',
          storageId: storageA,
          productId: productB,
          origin: 'sale',
        ))
          m.id,
      ];
      expect(ids, [movementId, otherMovementId]);
      expect(cloud.requests[0].query.containsKey('cursor'), isFalse);
      expect(cloud.requests[1].query, {
        'limit': '1',
        'dateFrom': '2026-12-01T00:00:00.000Z',
        'dateTo': '2026-12-08T00:00:00.000Z',
        'type': 'L',
        'storageId': storageA,
        'productId': productB,
        'origin': 'sale',
        'cursor': 'm2',
      });
      client.close();
    });

    test(
      'movements: a repeated cursor ends the stream with an error',
      () async {
        cloud.reply('GET', movementsPath, okList([rowJson()], next: 'same'));
        final client = clientFor();
        await expectLater(
          client.warehouse.movements().toList(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        expect(cloud.requests, hasLength(2));
        client.close();
      },
    );
  });

  group('getMovement', () {
    test('reads the detail of a movement', () async {
      cloud.reply(
        'GET',
        onePath,
        Reply(200, {'data': detailJson()}, {'x-request-id': 'r'}),
      );
      cloud.reply(
        'GET',
        '$movementsPath/${movementId.toUpperCase()}',
        Reply(200, {'data': detailJson()}),
      );
      final client = clientFor();
      final d = await client.warehouse.getMovement(movementId.toUpperCase());
      expect(d.id, movementId);
      expect(d.lines.single.barcode, pBarcode);
      expect(
        cloud.requests.single.path,
        '$movementsPath/${movementId.toUpperCase()}',
      );
      expect(cloud.requests.single.query, isEmpty);
      expect(
        () => (d.raw['author'] as Map)['userId'] = 'x',
        throwsUnsupportedError,
      );
      expect(
        () => ((d.raw['lines'] as List).first as Map)['barcode'] = 'x',
        throwsUnsupportedError,
      );
      client.close();
    });

    test('an invalid id sends nothing', () async {
      final client = clientFor();
      await rejected(() => client.warehouse.getMovement('..'), 'movementId');
      await rejected(() => client.warehouse.getMovement(pNote), 'movementId');
      client.close();
    });

    test('a response for another movement is unexpected', () async {
      cloud.reply(
        'GET',
        onePath,
        Reply(
          200,
          {'data': detailJson(id: otherMovementId)},
          {'x-request-id': 'req-mismatch'},
        ),
      );
      final client = clientFor();
      await expectLater(
        client.warehouse.getMovement(movementId),
        throwsA(
          isA<StoreUnexpectedResponseException>()
              .having((e) => e.requestId, 'requestId', 'req-mismatch')
              .having((e) => e.toString(), 'text', isNot(contains(movementId))),
        ),
      );
      client.close();
    });

    test('a malformed detail is unexpected', () async {
      cloud.reply(
        'GET',
        onePath,
        Reply(200, {
          'data': {'type': 'L'},
        }),
      );
      final client = clientFor();
      await expectLater(
        client.warehouse.getMovement(movementId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('errors', () {
    test('403 FEATURE_DISABLED is a typed forbidden, for every call', () async {
      for (final path in [stockPath, movementsPath, onePath]) {
        cloud.reply('GET', path, errorReply(403, 'FEATURE_DISABLED'));
      }
      final client = clientFor();
      final calls = <Future<Object?> Function()>[
        () => client.warehouse.stockPage(),
        () => client.warehouse.movementsPage(),
        () => client.warehouse.getMovement(movementId),
      ];
      for (final call in calls) {
        await expectLater(
          call(),
          throwsA(
            isA<StoreForbiddenException>()
                .having((e) => e.isFeatureDisabled, 'isFeatureDisabled', true)
                .having((e) => e.code, 'code', 'FEATURE_DISABLED')
                .having((e) => e.requestId, 'requestId', 'req-403'),
          ),
        );
      }
      expect(cloud.requests, hasLength(3), reason: 'never retried');
      cloud.reply('GET', stockPath, errorReply(403, 'FORBIDDEN'));
      await expectLater(
        client.warehouse.stockPage(),
        throwsA(
          isA<StoreForbiddenException>().having(
            (e) => e.isFeatureDisabled,
            'isFeatureDisabled',
            false,
          ),
        ),
      );
      client.close();
    });

    test('404, 422, 429 and 5xx are mapped and not retried', () async {
      final client = clientFor();
      cloud.reply('GET', onePath, errorReply(404, 'NOT_FOUND'));
      await expectLater(
        client.warehouse.getMovement(movementId),
        throwsA(isA<StoreNotFoundException>()),
      );
      cloud.reply(
        'GET',
        stockPath,
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'storageId', 'issue': 'incorrect'},
          ],
        ),
      );
      await expectLater(
        client.warehouse.stockPage(storageId: storageA),
        throwsA(
          isA<StoreValidationException>().having(
            (e) => e.hasDetail('storageId', 'incorrect'),
            'detail',
            true,
          ),
        ),
      );
      cloud.reply(
        'GET',
        movementsPath,
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '7'}),
      );
      await expectLater(
        client.warehouse.movementsPage(),
        throwsA(
          isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            const Duration(seconds: 7),
          ),
        ),
      );
      cloud.reply('GET', movementsPath, errorReply(503, 'UNAVAILABLE'));
      await expectLater(
        client.warehouse.movementsPage(),
        throwsA(isA<StoreServiceUnavailableException>()),
      );
      expect(cloud.requests, hasLength(4), reason: 'one request per call');
      client.close();
    });

    test('network errors name a route without identifiers or query', () async {
      const calls = {
        'stock': ('GET', '/prefix$stockPath'),
        'movements': ('GET', '/prefix$movementsPath'),
        'one': ('GET', '/prefix$onePath'),
      };
      for (final timeout in [false, true]) {
        for (final entry in calls.entries) {
          final (method, path) = entry.value;
          final short = StoreClient(
            baseUri: cloud.baseUri.replace(path: '/prefix'),
            keyProvider: () async => secretKey,
            timeout: timeout
                ? const Duration(milliseconds: 150)
                : const Duration(seconds: 5),
          );
          cloud.route(
            method,
            path,
            (_, response) async => timeout
                ? await Future<void>.delayed(const Duration(milliseconds: 600))
                : (await response.detachSocket(writeHeaders: false)).destroy(),
          );
          StoreNetworkException? caught;
          try {
            switch (entry.key) {
              case 'stock':
                await short.warehouse.stockPage(
                  cursor: pNote,
                  productId: productA,
                );
              case 'movements':
                await short.warehouse.movementsPage(
                  cursor: pNote,
                  storageId: storageA,
                );
              default:
                await short.warehouse.getMovement(movementId);
            }
          } on StoreNetworkException catch (e) {
            caught = e;
          }
          expect(caught, isNotNull, reason: entry.key);
          expect(caught!.isTimeout, timeout);
          final text = '$caught ${caught.message} ${caught.causeType}';
          for (final value in [
            ...personal,
            movementId,
            storageA,
            productA,
            secretKey,
            'limit=',
          ]) {
            expect(text, isNot(contains(value)), reason: entry.key);
          }
          final label = switch (entry.key) {
            'stock' => '/{id}/v1/store-context/warehouse/stock',
            'movements' => '/{id}/v1/store-context/warehouse/movements',
            _ => '/{id}/v1/store-context/warehouse/movements/{id}',
          };
          expect(
            caught.message,
            startsWith('$method $label ${timeout ? 'timed out' : 'failed'}'),
          );
          short.close();
        }
      }
    });
  });

  test('the warehouse space belongs to the client and the version', () async {
    final client = clientFor();
    expect(identical(client.warehouse, client.warehouse), isTrue);
    expect(storeSdkVersion, '0.12.0');
    cloud.reply('GET', stockPath, okList([]));
    await client.warehouse.stockPage();
    expect(
      cloud.requests.single.headers['user-agent'],
      'flood_store_sdk/0.12.0',
    );
    client.close();
  });
}
