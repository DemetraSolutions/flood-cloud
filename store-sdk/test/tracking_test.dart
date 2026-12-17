import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const productId = '665f00000000000000000001';
const lotA = '665f000000000000000000a1';
const lotB = '665f000000000000000000a2';
const storage1 = '665f000000000000000000b1';
const storage2 = '665f000000000000000000b2';
const placeId = '665f000000000000000000c1';
const root = '/v1/store-context/catalog';
const lotsPath = '$root/products/$productId/lots';
const serialsPath = '$root/products/$productId/serials';
const scanPath = '$root/scan';
const gtin = '09501101530003';

final now = DateTime.utc(2026, 12, 17, 10);

Map<String, Object?> lotJson({
  String id = lotA,
  String code = 'A-1',
  String? expiry = '2099-01-01',
  bool expired = false,
  String? barcode,
  List<Object?>? stock,
}) => {
  'id': id,
  'code': code,
  'expiry': expiry,
  'expired': expired,
  'barcode': barcode,
  'stock':
      stock ??
      [
        {'storageId': storage1, 'quantity': 5},
        {'storageId': storage2, 'quantity': 1.5},
        'skipped',
      ],
};

Map<String, Object?> lotsEnvelope() => {
  'data': [
    lotJson(
      id: lotB,
      code: 'OLD',
      expiry: '2020-01-01',
      expired: true,
      stock: [],
    ),
    lotJson(barcode: 'LTLATER'),
    lotJson(id: '665f000000000000000000a3', code: 'NODATE', expiry: null),
  ],
  'unassigned': [
    {'storageId': storage1, 'quantity': 2},
  ],
};

StoreProductLots lotsOf() => StoreProductLots.fromEnvelope(lotsEnvelope(), [
  for (final l in lotsEnvelope()['data']! as List<Object?>) l! as Json,
]);

typedef Json = Map<String, Object?>;

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientFor() => StoreClient(
    baseUri: cloud.baseUri,
    keyProvider: () async => secretKey,
    timeout: const Duration(seconds: 5),
  );

  Reply ok(Object? body) => Reply(200, body, {'x-request-id': 'req-200'});

  Reply invalid(List<Object?> details) => Reply(
    422,
    {
      'error': {
        'code': 'VALIDATION_ERROR',
        'message': 'invalid',
        'details': details,
      },
    },
    {'x-request-id': 'req-422'},
  );

  group('lots', () {
    test('reads the lots, their stock and the unassigned stock', () async {
      cloud.reply('GET', lotsPath, ok(lotsEnvelope()));
      final client = clientFor();
      final result = await client.catalog.lots(productId);
      expect(cloud.requests.single.query, isEmpty);
      expect(result.lots.map((l) => l.code), ['OLD', 'A-1', 'NODATE']);
      final old = result.lots.first;
      expect(old.expired, isTrue);
      expect(old.expiry, '2020-01-01');
      expect(old.stock, isEmpty);
      expect(old.quantity, 0);
      final lot = result.lots[1];
      expect(lot.barcode, 'LTLATER');
      expect(lot.stock, hasLength(2));
      expect(lot.quantity, 6.5);
      expect(lot.stock.first.storageId, storage1);
      expect(lot.stock.first.toString(), contains(storage1));
      expect(lot.toString(), contains('A-1'));
      expect(result.lots.last.expiry, isNull);
      expect(result.unassigned.single.quantity, 2);
      expect(() => result.lots.add(lot), throwsA(isA<UnsupportedError>()));
      client.close();
    });

    test('includeEmpty is sent only when true', () async {
      cloud.reply('GET', lotsPath, ok({'data': <Object?>[]}));
      final client = clientFor();
      final empty = await client.catalog.lots(productId, includeEmpty: true);
      expect(cloud.requests.single.query, {'includeEmpty': 'true'});
      expect(empty.lots, isEmpty);
      expect(empty.unassigned, isEmpty);
      await client.catalog.lots(productId, includeEmpty: false);
      expect(cloud.requests.last.query, isEmpty);
      client.close();
    });

    test('finds a lot by code and by barcode', () {
      final lots = lotsOf();
      expect(lots.byCode('a-1')!.id, lotA);
      expect(lots.byCode('nope'), isNull);
      expect(lots.byBarcode('LTLATER')!.id, lotA);
      expect(lots.byBarcode('ltlater'), isNull);
    });

    test('rejects a bad id without sending anything', () async {
      final client = clientFor();
      await expectLater(
        client.catalog.lots('bad'),
        throwsA(isA<ArgumentError>()),
      );
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test(
      'notLotTracked is a validation error with the tracking issue',
      () async {
        cloud.reply(
          'GET',
          lotsPath,
          invalid([
            {'field': 'productId', 'issue': 'notLotTracked'},
          ]),
        );
        final client = clientFor();
        await expectLater(
          client.catalog.lots(productId),
          throwsA(
            isA<StoreValidationException>()
                .having((e) => e.trackingIssue, 'issue', 'notLotTracked')
                .having((e) => e.gs1Issue, 'gs1', isNull)
                .having((e) => e.gs1Ai, 'ai', isNull),
          ),
        );
        client.close();
      },
    );

    test('a disabled feature and a missing product', () async {
      cloud.reply('GET', lotsPath, errorReply(403, 'FEATURE_DISABLED'));
      final client = clientFor();
      await expectLater(
        client.catalog.lots(productId),
        throwsA(
          isA<StoreForbiddenException>().having(
            (e) => e.isFeatureDisabled,
            'disabled',
            true,
          ),
        ),
      );
      cloud.reply('GET', lotsPath, errorReply(404, 'NOT_FOUND'));
      await expectLater(
        client.catalog.lots(productId),
        throwsA(isA<StoreNotFoundException>()),
      );
      client.close();
    });

    test('a malformed answer is an unexpected response', () async {
      cloud.reply('GET', lotsPath, ok({'data': 'x'}));
      final client = clientFor();
      await expectLater(
        client.catalog.lots(productId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply(
        'GET',
        lotsPath,
        ok({
          'data': [
            {'code': 'no-id'},
          ],
        }),
      );
      await expectLater(
        client.catalog.lots(productId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('serials', () {
    test('reads the serial numbers in stock', () async {
      cloud.reply(
        'GET',
        serialsPath,
        ok({
          'data': [
            {
              'number': 'SN-001',
              'storageId': storage1,
              'insertDate': '2026-01-02T00:00:00.000Z',
            },
            {'number': 'SN-002', 'storageId': storage2, 'insertDate': null},
          ],
        }),
      );
      final client = clientFor();
      final serials = await client.catalog.serials(productId);
      expect(cloud.requests.single.query, isEmpty);
      expect(serials.map((s) => s.number), ['SN-001', 'SN-002']);
      expect(serials.first.insertDate, DateTime.utc(2026, 1, 2));
      expect(serials.last.insertDate, isNull);
      expect(serials.first.toString(), contains(storage1));
      expect(serials.first.toString(), isNot(contains('SN-001')));
      expect(() => serials.clear(), throwsA(isA<UnsupportedError>()));
      client.close();
    });

    test('filters by number and validates it', () async {
      cloud.reply('GET', serialsPath, ok({'data': <Object?>[]}));
      final client = clientFor();
      await client.catalog.serials(productId, number: 'SN-001');
      expect(cloud.requests.single.query, {'number': 'SN-001'});
      for (final bad in ['', 'x' * 65]) {
        await expectLater(
          client.catalog.serials(productId, number: bad),
          throwsA(isA<ArgumentError>()),
        );
      }
      expect(cloud.requests, hasLength(1));
      await client.catalog.serials(productId, number: 'x' * 64);
      client.close();
    });

    test('notSerialTracked and a bad id', () async {
      cloud.reply(
        'GET',
        serialsPath,
        invalid([
          {'field': 'productId', 'issue': 'notSerialTracked'},
        ]),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.serials(productId),
        throwsA(
          isA<StoreValidationException>().having(
            (e) => e.trackingIssue,
            'issue',
            StoreTrackingIssues.notSerialTracked,
          ),
        ),
      );
      await expectLater(
        client.catalog.serials('bad'),
        throwsA(isA<ArgumentError>()),
      );
      client.close();
    });
  });

  group('scan', () {
    test('a GS1 code of a serial product, with its place', () async {
      cloud.reply(
        'GET',
        scanPath,
        ok({
          'data': {
            'kind': 'gs1',
            'product': {
              'id': productId,
              'code': 'P-1',
              'name': 'Prodotto',
              'tracking': 'serial',
            },
            'ambiguous': false,
            'gs1': {'gtin': gtin, 'lot': 'A-1', 'serial': 'SN-001'},
            'lotIgnored': true,
            'serial': 'SN-001',
            'serialInStock': {'placeId': placeId, 'storageId': storage1},
          },
        }),
      );
      final client = clientFor();
      const code = '(01)$gtin(10)A-1(21)SN-001';
      final scan = await client.catalog.scan(code);
      expect(cloud.requests.single.query, {'code': code});
      expect(scan.kind, 'gs1');
      expect(scan.product!.tracking, StoreTracking.serial);
      expect(scan.product!.name, 'Prodotto');
      expect(scan.product!.toString(), contains(productId));
      expect(scan.gs1!.lot, 'A-1');
      expect(scan.lotIgnored, isTrue);
      expect(scan.lotUnknown, isFalse);
      expect(scan.serial, 'SN-001');
      expect(scan.hasSerialInStock, isTrue);
      expect(scan.serialInStock!.placeId, placeId);
      expect(scan.serialInStock!.toString(), contains(storage1));
      expect(scan.toString(), contains('gs1'));
      client.close();
    });

    test('GS and special characters reach the cloud encoded', () async {
      cloud.reply(
        'GET',
        scanPath,
        ok({
          'data': {'kind': 'gs1', 'product': null, 'ambiguous': false},
        }),
      );
      final client = clientFor();
      final code = '01${gtin}10L1${gs1GroupSeparator}21S 1&=';
      final scan = await client.catalog.scan(code);
      expect(cloud.requests.single.query['code'], code);
      expect(scan.product, isNull);
      expect(scan.lot, isNull);
      expect(scan.hasSerialInStock, isFalse);
      expect(scan.serialInStock, isNull);
      client.close();
    });

    test('a barcode of a lot, the unknown and the missing lot', () async {
      cloud.reply(
        'GET',
        scanPath,
        ok({
          'data': {
            'kind': 'barcode',
            'product': {'id': productId, 'tracking': 'lotExpiry'},
            'ambiguous': false,
            'lot': {'id': lotA, 'code': 'A-1', 'expiry': '2099-01-01'},
            'expiryMismatch': true,
            'lotUnknown': true,
            'lotMissing': true,
            'serialInStock': null,
          },
        }),
      );
      final client = clientFor();
      final scan = await client.catalog.scan('LTLATER');
      expect(scan.lot!.id, lotA);
      expect(scan.lot!.expiry, '2099-01-01');
      expect(scan.expiryMismatch, isTrue);
      expect(scan.lotUnknown, isTrue);
      expect(scan.lotMissing, isTrue);
      expect(scan.product!.code, isNull);
      expect(scan.product!.tracking, StoreTracking.lotExpiry);
      expect(scan.hasSerialInStock, isTrue);
      expect(scan.serialInStock, isNull);
      client.close();
    });

    test('an ambiguous code has no product', () async {
      cloud.reply(
        'GET',
        scanPath,
        ok({
          'data': {'kind': 'barcode', 'product': null, 'ambiguous': true},
        }),
      );
      final client = clientFor();
      final scan = await client.catalog.scan('123');
      expect(scan.ambiguous, isTrue);
      expect(scan.product, isNull);
      client.close();
    });

    test('a GS1 failure carries the code and the AI', () async {
      cloud.reply(
        'GET',
        scanPath,
        invalid([
          {
            'field': 'code',
            'issue': 'gs1Unsupported',
            'meta': {'ai': '91'},
          },
        ]),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.scan('(91)X'),
        throwsA(
          isA<StoreValidationException>()
              .having((e) => e.gs1Issue, 'issue', Gs1ErrorCode.gs1Unsupported)
              .having((e) => e.gs1Ai, 'ai', '91')
              .having((e) => e.trackingIssue, 'tracking', isNull)
              .having((e) => e.details.single.ai, 'detail ai', '91'),
        ),
      );
      cloud.reply(
        'GET',
        scanPath,
        invalid([
          {'field': 'code', 'issue': 'gs1Date'},
        ]),
      );
      await expectLater(
        client.catalog.scan('(17)271301'),
        throwsA(
          isA<StoreValidationException>()
              .having((e) => e.gs1Issue, 'issue', Gs1ErrorCode.gs1Date)
              .having((e) => e.gs1Ai, 'ai', isNull),
        ),
      );
      client.close();
    });

    test('refuses a bad code without sending anything', () async {
      final client = clientFor();
      for (final bad in [
        '',
        'x' * 257,
        'a\nb',
        'a\u0000b',
        'a\u009fb',
        'a​b',
        'a b',
      ]) {
        await expectLater(
          client.catalog.scan(bad),
          throwsA(
            isA<ArgumentError>().having(
              (e) => e.toString(),
              'text',
              isNot(contains('x' * 10)),
            ),
          ),
        );
      }
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('a malformed scan answer is an unexpected response', () async {
      cloud.reply(
        'GET',
        scanPath,
        ok({
          'data': {'product': null},
        }),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.scan('123'),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('models', () {
    test('tracking of a product: absent is none, unknown is kept apart', () {
      Json product(Object? tracking) => {
        'id': productId,
        'tracking': ?tracking,
      };
      expect(StoreProduct.fromJson(product(null)).tracking, StoreTracking.none);
      expect(
        StoreProduct.fromJson(product('none')).tracking,
        StoreTracking.none,
      );
      expect(StoreProduct.fromJson(product('lot')).tracking, StoreTracking.lot);
      expect(
        StoreProduct.fromJson(product('lotExpiry')).tracking,
        StoreTracking.lotExpiry,
      );
      expect(
        StoreProduct.fromJson(product('serial')).tracking,
        StoreTracking.serial,
      );
      expect(
        StoreProduct.fromJson(product('weird')).tracking,
        StoreTracking.unknown,
      );
      expect(StoreTracking.lot.hasLots, isTrue);
      expect(StoreTracking.lotExpiry.hasLots, isTrue);
      expect(StoreTracking.serial.hasLots, isFalse);
      expect(StoreTracking.none.hasLots, isFalse);
    });

    test(
      'a sale line reads its lot and serials, a refund line its serials',
      () {
        final line = StoreSaleLine.fromJson({
          'index': 0,
          'lot': {'id': lotA, 'code': 'A-1', 'expiry': '2099-01-01'},
          'serials': ['S1', 2, 'S2'],
        });
        expect(line.lot!.id, lotA);
        expect(line.lot!.code, 'A-1');
        expect(line.lot!.expiry, '2099-01-01');
        expect(line.serials, ['S1', 'S2']);
        final bare = StoreSaleLine.fromJson({'index': 1, 'lot': null});
        expect(bare.lot, isNull);
        expect(bare.serials, isEmpty);
        final refund = StoreSaleRefundLine.fromJson({
          'index': 0,
          'quantity': 1,
          'serials': ['S1'],
        });
        expect(refund.serials, ['S1']);
        expect(StoreSaleRefundLine.fromJson({'index': 0}).serials, isEmpty);
      },
    );

    test('a lot reference is written without its empty fields', () {
      expect(const StoreLineLot(id: lotA).toJson(), {'id': lotA});
      expect(const StoreLineLot(code: 'A', expiry: '2027-01-01').toJson(), {
        'code': 'A',
        'expiry': '2027-01-01',
      });
      expect(const StoreLineLot(code: 'A').toString(), contains('A'));
      expect(const StoreLineLot(id: lotA).toString(), contains(lotA));
    });

    test('a sale with lot and serials goes to the cloud as written', () async {
      cloud.reply(
        'POST',
        '/v1/store-context/sales',
        Reply(
          201,
          {
            'data': {
              'id': '665f00000000000000000020',
              'timestampId': 't1',
              'receiptType': 'receipt',
              'nonFiscal': false,
              'total': 1,
            },
          },
          {
            'x-request-id': 'r',
            'etag': '"${'A' * 43}"',
            'location': '/v1/store-context/sales/665f00000000000000000020',
          },
        ),
      );
      final client = clientFor();
      await client.sales.createSale({
        'timestampId': 't1',
        'date': '2026-12-17T10:00:00.000Z',
        'receiptType': 'receipt',
        'products': [
          {
            'qt': 1,
            'lot': const StoreLineLot(id: lotA).toJson(),
            'serials': ['S1'],
          },
        ],
      });
      final sent =
          (cloud.requests.single.json! as Json)['products']! as List<Object?>;
      expect((sent.single! as Json)['lot'], {'id': lotA});
      expect((sent.single! as Json)['serials'], ['S1']);
      client.close();
    });
  });

  group('chooseLot', () {
    final lots = lotsOf();

    test('the GS1 lot code of a lot of the product gives its id', () {
      final choice = chooseLot(
        scanned: '(01)$gtin(10)a-1',
        lots: lots,
        now: now,
      );
      expect(choice.source, StoreLotChoiceSource.gs1Lot);
      expect(choice.lot!.toJson(), {'id': lotA});
      expect(choice.matched!.code, 'A-1');
      expect(choice.expired, isFalse);
      expect(choice.expiryMismatch, isFalse);
      expect(choice.failure, isNull);
      expect(choice.toString(), contains('gs1Lot'));
    });

    test(
      'an expired known lot is flagged and an other expiry is a mismatch',
      () {
        final choice = chooseLot(
          scanned: '(01)$gtin(10)OLD(17)200101',
          lots: lots,
          now: now,
        );
        expect(choice.expired, isTrue);
        expect(choice.lot!.id, lotB);
        expect(choice.expiryMismatch, isFalse);
        final other = chooseLot(
          scanned: '(01)$gtin(10)A-1(17)270101',
          lots: lots,
          now: now,
        );
        expect(other.expiryMismatch, isTrue);
        final noExpiry = chooseLot(
          scanned: '(01)$gtin(10)NODATE(17)270101',
          lots: lots,
          now: now,
        );
        expect(noExpiry.expiryMismatch, isFalse);
        final noGsExpiry = chooseLot(
          scanned: '(01)$gtin(10)A-1',
          lots: lots,
          now: now,
        );
        expect(noGsExpiry.expiryMismatch, isFalse);
      },
    );

    test('an unknown GS1 lot is sent with its code and expiry', () {
      final choice = chooseLot(
        scanned: '(01)$gtin(10)ZZ(17)251231',
        lots: lots,
        now: now,
      );
      expect(choice.source, StoreLotChoiceSource.gs1UnknownLot);
      expect(choice.lot!.toJson(), {'code': 'ZZ', 'expiry': '2025-12-31'});
      expect(choice.matched, isNull);
      expect(choice.expired, isTrue);
      final fresh = chooseLot(
        scanned: '(01)$gtin(10)ZZ(17)271231',
        lots: lots,
        now: now,
      );
      expect(fresh.expired, isFalse);
      final today = chooseLot(
        scanned: '(01)$gtin(10)ZZ(17)261217',
        lots: lots,
        now: now,
      );
      expect(today.expired, isFalse);
      final bare = chooseLot(scanned: '(01)$gtin(10)ZZ', lots: lots, now: now);
      expect(bare.lot!.toJson(), {'code': 'ZZ'});
      expect(bare.expired, isFalse);
    });

    test('a plain code that is the barcode of a lot gives its id', () {
      final choice = chooseLot(scanned: 'LTLATER', lots: lots, now: now);
      expect(choice.source, StoreLotChoiceSource.lotBarcode);
      expect(choice.lot!.toJson(), {'id': lotA});
      expect(choice.matched!.id, lotA);
      expect(choice.expired, isFalse);
    });

    test('nothing says the lot', () {
      for (final scanned in ['8000000000001', '(01)$gtin(21)SN1', '01$gtin']) {
        final choice = chooseLot(scanned: scanned, lots: lots, now: now);
        expect(choice.source, StoreLotChoiceSource.none);
        expect(choice.lot, isNull);
        expect(choice.matched, isNull);
      }
    });

    test('an unreadable GS1 string is reported, not thrown', () {
      final choice = chooseLot(scanned: '(91)X', lots: lots, now: now);
      expect(choice.source, StoreLotChoiceSource.unreadable);
      expect(choice.failure!.code, Gs1ErrorCode.gs1Unsupported);
      expect(choice.lot, isNull);
    });
  });

  group('serialProblemOf', () {
    test('mirrors serialsRequired and serialQuantity', () {
      expect(serialProblemOf(quantity: 2, serials: ['a', 'b']), isNull);
      expect(
        serialProblemOf(quantity: 2, serials: []),
        StoreSerialProblem.serialsRequired,
      );
      expect(
        serialProblemOf(quantity: 2, serials: ['a']),
        StoreSerialProblem.serialQuantity,
      );
      expect(
        serialProblemOf(quantity: 1, serials: ['a', 'b']),
        StoreSerialProblem.serialQuantity,
      );
      expect(
        serialProblemOf(quantity: 1.5, serials: ['a']),
        StoreSerialProblem.serialQuantity,
      );
    });

    test('a line that does not sell has nothing to say', () {
      expect(serialProblemOf(quantity: 0, serials: []), isNull);
      expect(serialProblemOf(quantity: -1, serials: []), isNull);
    });

    test('converts the quantity with the ratio of the product', () {
      expect(
        serialProblemOf(quantity: 12, serials: ['a', 'b'], conversionRatio: 6),
        isNull,
      );
      expect(
        serialProblemOf(quantity: 12, serials: ['a'], conversionRatio: 6),
        StoreSerialProblem.serialQuantity,
      );
      expect(
        serialProblemOf(
          quantity: 1,
          serials: ['a', 'b', 'c'],
          conversionRatio: 1 / 3,
        ),
        isNull,
      );
      // A ratio that is not above zero counts as 1.
      expect(
        serialProblemOf(quantity: 2, serials: ['a', 'b'], conversionRatio: 0),
        isNull,
      );
    });
  });
}
