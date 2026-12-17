import 'dart:convert';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const saleId = '665f00000000000000000099';
const otherSaleId = '665f00000000000000000098';
const contactId = '665f00000000000000000002';
const operatorId = '665f00000000000000000001';
const documentId = '665f00000000000000000077';
final etag = '"${'A' * 43}"';
final nextEtag = '"${'B' * 43}"';

// Obviously fake personal values: none of them may reach a toString or an
// error message.
const pCard = 'CARD-ZZ-555';
const pLottery = 'LOTT-ZZ-444';
const pNote = 'private-note-zz';
const pProduct = 'Zorblax Pizza';
const personal = [pCard, pLottery, pNote, pProduct, contactId];

const root = '/v1/store-context/sales';
const one = '$root/$saleId';

Map<String, Object?> saleJson({
  String id = saleId,
  String? fiscalState,
  bool withInvoice = false,
}) => {
  'id': id,
  'timestampId': '1732701600123-A1',
  'date': '2026-11-27T10:00:00.000Z',
  'receiptType': 'receipt',
  'nonFiscal': false,
  'fiscalState': fiscalState,
  'operatorId': operatorId,
  'customer': {'contactId': contactId},
  'fidelityCardCode': pCard,
  'lotteryCode': pLottery,
  'note': pNote,
  'products': [
    {
      'index': 0,
      'productId': '665f00000000000000000010',
      'lineId': 'line-1',
      'code': 'P-1',
      'name': {'it': pProduct, 'xx': 5},
      'quantity': 2,
      'unitPrice': {'net': 10, 'gross': 12.2},
      'discountPercent': 0,
      'taxRate': 22,
      'taxId': 'tax-001',
      'barcode': '8001234567890',
      'returned': 1,
    },
    'skipped',
  ],
  'totals': {
    'taxable': 20,
    'tax': 4.4,
    'total': 24.4,
    'discount': {
      'adjustment': 'discount',
      'kind': 'percentage',
      'percentage': 5,
      'value': 1.2,
    },
  },
  'payments': {
    'cash': 20,
    'electronic': 1,
    'cheque': 2,
    'tickets': 3,
    'fidelityCredit': 4.4,
    'unpaid': 0.5,
  },
  'fiscalReceiptInfo': {
    'date': '2026-11-27T10:00:04.000Z',
    'report': 101,
    'number': 12,
    'amount': 24.4,
  },
  'refunds': [refundJson()],
  'checks': {'status': 'differences', 'anomalies': 2},
  'version': 'v1',
  if (withInvoice) 'invoice': invoiceJson(),
  'futureField': {'x': 1},
};

Map<String, Object?> refundJson({String timestampId = 'R-1'}) => {
  'timestampId': timestampId,
  'canceled': false,
  'date': '2026-11-28T09:00:00.000Z',
  'products': [
    {'index': 0, 'productId': '665f00000000000000000010', 'quantity': 1},
  ],
  'value': {'taxable': 10, 'tax': 2.2, 'total': 12.2},
  'fiscalReceiptInfo': {'date': '2026-11-28T09:00:00.000Z', 'number': 3},
};

Map<String, Object?> invoiceJson({String? position = 'prefix'}) => {
  'documentId': documentId,
  'number': 42,
  'prefixSuffix': 'FE',
  'prefixSuffixPosition': position,
  'year': 2026,
  'sendStatus': 'queued',
};

Map<String, Object?> receiptJson({
  String id = saleId,
  bool withInvoice = false,
}) => {
  'id': id,
  'timestampId': '1732701600123-A1',
  'date': '2026-11-27T10:00:00.000Z',
  'receiptType': withInvoice ? 'invoice' : 'receipt',
  'nonFiscal': false,
  'fiscalState': null,
  'number': {'report': 101, 'number': 12},
  'total': 24.4,
  'checks': {'status': 'ok', 'anomalies': 0},
  'fidelity': {
    'cardCode': pCard,
    'balance': 5.6,
    'points': [
      {'collectionId': '1a2b', 'points': 15},
    ],
  },
  'invoice': withInvoice ? invoiceJson() : null,
  'version': 'v1',
  'futureField': [1],
};

/// A sale body the till could send.
Map<String, Object?> saleBody({Object? date}) => {
  'timestampId': '1732701600123-A1',
  'date': date ?? '2026-11-27T10:00:00.000Z',
  'receiptType': 'receipt',
  'operatorId': operatorId,
  'customer': {'contactId': contactId},
  'fidelityCardCode': pCard,
  'note': pNote,
  'products': [
    {
      '_id': '665f00000000000000000010',
      'name': {'it': pProduct},
      'qt': 2,
      'description': 'sent as it is',
    },
  ],
  'totals': {'taxable': 20, 'tax': 4.4, 'total': 24.4},
  'payments': {'cash': 20, 'fidelityCredit': 4.4},
};

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientFor({String? path}) => StoreClient(
    baseUri: path == null ? cloud.baseUri : cloud.baseUri.replace(path: path),
    keyProvider: () async => secretKey,
    timeout: const Duration(seconds: 5),
  );

  Reply okOne(Object? data, {String? tag, int status = 200, String? where}) =>
      Reply(
        status,
        {'data': data},
        {'x-request-id': 'req-$status', 'etag': ?tag, 'location': ?where},
      );

  Reply createdSale({bool withInvoice = false}) => okOne(
    receiptJson(withInvoice: withInvoice),
    tag: etag,
    status: 201,
    where: '$root/$saleId',
  );

  Reply refundReply({int status = 201, String where = '$one/refunds/R-1'}) =>
      okOne(
        {'sale': saleJson(fiscalState: 'refunded'), 'refund': refundJson()},
        tag: nextEtag,
        status: status,
        where: where,
      );

  Reply cancelReply({
    int status = 201,
    String where = '$one/cancellation',
    String? tag,
  }) => okOne(
    saleJson(fiscalState: 'canceled'),
    tag: tag ?? nextEtag,
    status: status,
    where: where,
  );

  Map<String, Object?> refundBody({Object? date}) => {
    'timestampId': 'R-1',
    'date': date ?? '2026-11-28T09:00:00.000Z',
    'operatorId': operatorId,
    'products': [
      {'index': 0, 'quantity': 1},
    ],
  };

  /// The call must fail with an [ArgumentError] that quotes none of [values],
  /// and nothing must reach the cloud.
  Future<void> rejected(
    Future<Object?> Function() call, {
    List<String> values = const [],
  }) async {
    final before = cloud.requests.length;
    await expectLater(
      call(),
      throwsA(
        isA<ArgumentError>().having(
          (e) => e.toString(),
          'text',
          allOf([for (final v in values) isNot(contains(v))]),
        ),
      ),
    );
    expect(cloud.requests.length, before, reason: 'no request is sent');
  }

  group('models', () {
    test('a sale is read with its typed fields and the whole object', () {
      final sale = StoreSale.fromJson(
        saleJson(fiscalState: 'refunded', withInvoice: true),
      );
      expect(sale.id, saleId);
      expect(sale.timestampId, '1732701600123-A1');
      expect(sale.date, DateTime.utc(2026, 11, 27, 10));
      expect(sale.receiptType, StoreReceiptTypes.receipt);
      expect(sale.nonFiscal, isFalse);
      expect(sale.isRefunded, isTrue);
      expect(sale.isCanceled, isFalse);
      expect(sale.operatorId, operatorId);
      expect(sale.customerContactId, contactId);
      expect(sale.fidelityCardCode, pCard);
      expect(sale.lotteryCode, pLottery);
      expect(sale.note, pNote);
      expect(sale.version, 'v1');
      final line = sale.products.single;
      expect(line.index, 0);
      expect(line.productId, '665f00000000000000000010');
      expect(line.lineId, 'line-1');
      expect(line.code, 'P-1');
      expect(line.name, {'it': pProduct});
      expect(line.quantity, 2);
      expect(line.unitPriceNet, 10);
      expect(line.unitPriceGross, 12.2);
      expect(line.discountPercent, 0);
      expect(line.taxRate, 22);
      expect(line.taxId, 'tax-001');
      expect(line.barcode, '8001234567890');
      expect(line.returned, 1);
      expect(() => line.name!['it'] = 'x', throwsUnsupportedError);
      expect(sale.totals.taxable, 20);
      expect(sale.totals.tax, 4.4);
      expect(sale.totals.total, 24.4);
      expect(sale.totals.discountAdjustment, 'discount');
      expect(sale.totals.discountKind, 'percentage');
      expect(sale.totals.discountPercentage, 5);
      expect(sale.totals.discountValue, 1.2);
      expect(sale.payments.cash, 20);
      expect(sale.payments.electronic, 1);
      expect(sale.payments.cheque, 2);
      expect(sale.payments.tickets, 3);
      expect(sale.payments.fidelityCredit, 4.4);
      expect(sale.payments.unpaid, 0.5);
      final fiscal = sale.fiscalReceiptInfo!;
      expect(fiscal.date, DateTime.utc(2026, 11, 27, 10, 0, 4));
      expect(fiscal.report, 101);
      expect(fiscal.number, 12);
      expect(fiscal.amount, 24.4);
      final refund = sale.refunds.single;
      expect(refund.timestampId, 'R-1');
      expect(refund.canceled, isFalse);
      expect(refund.date, DateTime.utc(2026, 11, 28, 9));
      expect(refund.products.single.index, 0);
      expect(refund.products.single.productId, '665f00000000000000000010');
      expect(refund.products.single.quantity, 1);
      expect(refund.taxable, 10);
      expect(refund.tax, 2.2);
      expect(refund.total, 12.2);
      expect(refund.fiscalReceiptInfo!.number, 3);
      expect(refund.raw['timestampId'], 'R-1');
      expect(sale.checks.status, 'differences');
      expect(sale.checks.hasDifferences, isTrue);
      expect(sale.checks.anomalies, 2);
      expect(sale.invoice!.documentId, documentId);
      expect(sale.raw['futureField'], {'x': 1});
    });

    test('a sale with only an id is read with neutral values', () {
      final sale = StoreSale.fromJson({'id': saleId});
      expect(sale.timestampId, isNull);
      expect(sale.date, isNull);
      expect(sale.nonFiscal, isFalse);
      expect(sale.customerContactId, isNull);
      expect(sale.products, isEmpty);
      expect(sale.refunds, isEmpty);
      expect(sale.fiscalReceiptInfo, isNull);
      expect(sale.invoice, isNull);
      expect(sale.checks.anomalies, 0);
      expect(sale.checks.hasDifferences, isFalse);
      expect(sale.totals.total, 0);
      expect(sale.payments.cash, 0);
      expect(sale.isCanceled, isFalse);
      final line = StoreSaleLine.fromJson({'index': 3});
      expect(line.name, isNull);
      expect(line.quantity, 0);
      expect(line.unitPriceGross, 0);
      expect(line.taxRate, isNull);
      final refund = StoreSaleRefund.fromJson({});
      expect(refund.timestampId, isNull);
      expect(refund.fiscalReceiptInfo, isNull);
      expect(refund.total, 0);
      expect(StoreSaleRefundLine.fromJson({}).quantity, 0);
      expect(StoreFiscalReceiptInfo.fromJson({}).report, isNull);
      expect(StoreSaleCardPoints.fromJson({}).points, 0);
      expect(StoreSaleFidelity.fromJson({}).points, isEmpty);
    });

    test('a sale without an id, or a line without an index, is refused', () {
      expect(() => StoreSale.fromJson({}), throwsFormatException);
      expect(() => StoreSaleLine.fromJson({}), throwsFormatException);
      expect(
        () => StoreSaleInvoice.fromJson({'number': 1}),
        throwsFormatException,
      );
      expect(
        () => StoreSaleInvoice.fromJson({'documentId': 'd'}),
        throwsFormatException,
      );
      expect(() => StoreSaleReceipt.fromJson({}), throwsFormatException);
    });

    test('the number of an invoice is printed as the cloud says', () {
      String printed(String? position, String? sectional) =>
          StoreSaleInvoice.fromJson({
            'documentId': documentId,
            'number': 42,
            'prefixSuffix': sectional,
            'prefixSuffixPosition': position,
          }).printedNumber;
      expect(printed('prefix', 'FE'), 'FE42');
      expect(printed('suffix', 'FE'), '42FE');
      expect(printed(null, 'FE'), '42');
      expect(printed('prefix', null), '42');
      expect(StoreSaleInvoice.fromJson(invoiceJson()).year, 2026);
      expect(StoreSaleInvoice.fromJson(invoiceJson()).sendStatus, 'queued');
    });

    test('the answer to a creation is read with fidelity and invoice', () {
      final receipt = StoreSaleReceipt.fromJson(receiptJson(withInvoice: true));
      expect(receipt.id, saleId);
      expect(receipt.timestampId, '1732701600123-A1');
      expect(receipt.date, DateTime.utc(2026, 11, 27, 10));
      expect(receipt.receiptType, StoreReceiptTypes.invoice);
      expect(receipt.nonFiscal, isFalse);
      expect(receipt.fiscalState, isNull);
      expect(receipt.report, 101);
      expect(receipt.number, 12);
      expect(receipt.total, 24.4);
      expect(receipt.checks.status, 'ok');
      expect(receipt.fidelity!.cardCode, pCard);
      expect(receipt.fidelity!.balance, 5.6);
      expect(receipt.fidelity!.points.single.collectionId, '1a2b');
      expect(receipt.fidelity!.points.single.points, 15);
      expect(receipt.invoice!.printedNumber, 'FE42');
      expect(receipt.version, 'v1');
      expect(receipt.raw['futureField'], [1]);
      final bare = StoreSaleReceipt.fromJson({'id': saleId, 'number': null});
      expect(bare.report, isNull);
      expect(bare.number, isNull);
      expect(bare.fidelity, isNull);
      expect(bare.invoice, isNull);
      expect(bare.total, 0);
    });

    test('toString shows identifiers and counts, never personal data', () {
      final sale = StoreSale.fromJson(saleJson(withInvoice: true));
      final receipt = StoreSaleReceipt.fromJson(receiptJson(withInvoice: true));
      final texts = [
        sale,
        sale.products.single,
        sale.totals,
        sale.payments,
        sale.checks,
        sale.fiscalReceiptInfo!,
        sale.refunds.single,
        sale.refunds.single.products.single,
        sale.invoice!,
        receipt,
        receipt.fidelity!,
        receipt.fidelity!.points.single,
        StoreSaleRecorded(
          created: true,
          receipt: receipt,
          etag: etag,
          id: saleId,
        ),
        const StoreSaleTombstone(saleId: saleId, timestampId: 'T-1'),
        StoreSaleRefundResult(
          created: true,
          sale: sale,
          refund: sale.refunds.single,
          etag: etag,
          timestampId: 'R-1',
        ),
        StoreSaleCancellationResult(created: false, sale: sale, etag: etag),
      ].map((e) => e.toString()).join(' | ');
      for (final value in [...personal, '8001234567890', '101']) {
        expect(texts, isNot(contains(value)));
      }
      expect(texts, contains('StoreSale(id: $saleId'));
      expect(texts, contains('lines: 1, refunds: 1'));
      expect(texts, contains('StoreSaleTombstone'));
    });
  });

  group('createSale', () {
    test('a new sale: path, headers, body and the three answers', () async {
      cloud.reply('POST', root, createdSale());
      final client = clientFor();
      final body = saleBody();
      final result = await client.sales.createSale(body);
      switch (result) {
        case StoreSaleRecorded(:final created, :final receipt, :final etag):
          expect(created, isTrue);
          expect(receipt.id, saleId);
          expect(etag, isNotEmpty);
        case StoreSaleTombstone():
          fail('not a tombstone');
      }
      final recorded = result;
      expect(recorded.existed, isFalse);
      expect(recorded.etag, etag);
      expect(recorded.id, saleId);
      expect(recorded.receipt.fidelity!.balance, 5.6);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.path, root);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers['content-type'], contains('application/json'));
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.json, body);
      client.close();
    });

    test('the same sale again is a 200 that says it existed', () async {
      cloud.reply(
        'POST',
        root,
        okOne(
          receiptJson(),
          tag: etag,
          where: 'http://127.0.0.1:${cloud.baseUri.port}$root/$saleId',
        ),
      );
      final client = clientFor();
      final result =
          await client.sales.createSale(saleBody()) as StoreSaleRecorded;
      expect(result.created, isFalse);
      expect(result.existed, isTrue);
      expect(result.receipt.timestampId, '1732701600123-A1');
      client.close();
    });

    test('an invoice sale carries the invoice to print', () async {
      final body = saleBody()
        ..['receiptType'] = 'invoice'
        ..['invoice'] = {'type': 'TD01', 'xml': <String, Object?>{}};
      cloud.reply('POST', root, createdSale(withInvoice: true));
      final client = clientFor();
      final result = await client.sales.createSale(body) as StoreSaleRecorded;
      expect(result.receipt.invoice!.printedNumber, 'FE42');
      expect(result.receipt.invoice!.sendStatus, 'queued');
      client.close();
    });

    test('the key of a deleted quote is a tombstone, not an error', () async {
      cloud.reply(
        'POST',
        root,
        okOne({
          'status': 'deleted',
          'saleId': saleId,
          'timestampId': '1732701600123-A1',
        }),
      );
      final client = clientFor();
      final result = await client.sales.createSale(saleBody());
      expect(result, isA<StoreSaleTombstone>());
      final tombstone = result as StoreSaleTombstone;
      expect(tombstone.saleId, saleId);
      expect(tombstone.timestampId, '1732701600123-A1');
      client.close();
    });

    test('a tombstone without its fields is an unusable response', () async {
      cloud.reply('POST', root, okOne({'status': 'deleted'}));
      final client = clientFor();
      await expectLater(
        client.sales.createSale(saleBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('only a 200 can be a tombstone', () async {
      cloud.reply(
        'POST',
        root,
        okOne({
          'status': 'deleted',
          'saleId': saleId,
          'timestampId': 'T-1',
        }, status: 201),
      );
      final client = clientFor();
      await expectLater(
        client.sales.createSale(saleBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test(
      'dates the till holds as DateTime go out at the millisecond',
      () async {
        cloud.reply('POST', root, createdSale());
        final client = clientFor();
        final body =
            saleBody(date: DateTime.utc(2026, 11, 27, 10, 0, 0, 123, 456))
              ..['checkoutStartedAt'] = DateTime.parse(
                '2026-11-27T09:59:00.987654Z',
              )
              ..['fiscalReceiptInfo'] = {
                'date': DateTime.utc(2026, 11, 27, 10, 0, 4, 5, 6),
                'number': 12,
              };
        await client.sales.createSale(body);
        final sent = cloud.requests.single.json as Map<String, Object?>;
        expect(sent['date'], '2026-11-27T10:00:00.123Z');
        expect(sent['checkoutStartedAt'], '2026-11-27T09:59:00.987Z');
        expect(
          (sent['fiscalReceiptInfo'] as Map<String, Object?>)['date'],
          '2026-11-27T10:00:04.005Z',
        );
        // The caller's map is not changed.
        expect(body['date'], isA<DateTime>());
        client.close();
      },
    );

    test(
      'a fiscalReceiptInfo that is null or without a date goes as it is',
      () async {
        cloud.reply('POST', root, createdSale());
        final client = clientFor();
        await client.sales.createSale(saleBody()..['fiscalReceiptInfo'] = null);
        await client.sales.createSale(
          saleBody()..['fiscalReceiptInfo'] = {'number': 1},
        );
        expect(
          (cloud.requests.last.json
              as Map<String, Object?>)['fiscalReceiptInfo'],
          {'number': 1},
        );
        client.close();
      },
    );

    test('exactly 500 entries pass, counting modifiers and menus', () async {
      cloud.reply('POST', root, createdSale());
      final client = clientFor();
      final line = {
        'selectedVariants': {
          'plus': [1, 2],
          'minus': [3],
          'info': [4],
          'other': [5],
        },
        'modularBundleSelected': {
          'products': [6, 7],
          'other': [8],
        },
      };
      // 1 + 4 + 2 = 7 entries per line: 70 lines are 490, 10 plain are 500.
      final products = [
        for (var i = 0; i < 70; i++) line,
        for (var i = 0; i < 10; i++) <String, Object?>{'selectedVariants': 3},
      ];
      await client.sales.createSale(saleBody()..['products'] = products);
      expect(cloud.requests, hasLength(1));
      client.close();
    });

    test(
      'lines, modifiers and menus above 500 are refused before sending',
      () async {
        final client = clientFor();
        final heavy = {
          'selectedVariants': {
            'plus': [1, 2],
          },
          'modularBundleSelected': {
            'products': [3],
          },
        };
        // 4 entries per line, 126 lines are 504.
        await rejected(
          () => client.sales.createSale(
            saleBody()..['products'] = [for (var i = 0; i < 126; i++) heavy],
          ),
        );
        await rejected(
          () => client.sales.createSale(
            saleBody()
              ..['products'] = [
                for (var i = 0; i < 501; i++) <String, Object?>{},
              ],
          ),
        );
        client.close();
      },
    );

    test(
      'invalid bodies are refused before sending, without echoing values',
      () async {
        final client = clientFor();
        Future<void> bad(void Function(Map<String, Object?> body) change) {
          final body = saleBody();
          change(body);
          return rejected(
            () => client.sales.createSale(body),
            values: [...personal, 'bad value zz', 'bad id zz'],
          );
        }

        await bad((b) => b.remove('timestampId'));
        await bad((b) => b['timestampId'] = 5);
        await bad((b) => b['timestampId'] = '');
        await bad((b) => b['timestampId'] = 'bad value zz');
        await bad((b) => b['timestampId'] = 'a' * 65);
        await bad((b) => b['timestampId'] = 'ends\n');
        await bad((b) => b.remove('date'));
        await bad((b) => b['date'] = '');
        await bad((b) => b['date'] = 1732701600);
        await bad((b) => b.remove('receiptType'));
        await bad((b) => b['receiptType'] = 'bad value zz');
        await bad((b) => b['receiptType'] = 3);
        await bad((b) => b.remove('products'));
        await bad((b) => b['products'] = <Object?>[]);
        await bad((b) => b['products'] = 'bad value zz');
        await bad((b) => b['products'] = ['bad value zz']);
        await bad((b) => b['operatorId'] = 'bad id zz');
        await bad((b) => b['operatorId'] = 12);
        await bad((b) => b['note'] = Object());
        client.close();
      },
    );

    test('the operator may be null or missing', () async {
      cloud.reply('POST', root, createdSale());
      final client = clientFor();
      await client.sales.createSale(saleBody()..['operatorId'] = null);
      await client.sales.createSale(saleBody()..remove('operatorId'));
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('a tombstone or a receipt of another sale is unusable', () async {
      final client = clientFor();
      for (final data in <Map<String, Object?>>[
        {'status': 'deleted', 'saleId': saleId, 'timestampId': 'OTHER'},
        {
          'status': 'deleted',
          'saleId': 'not-an-id',
          'timestampId': '1732701600123-A1',
        },
      ]) {
        cloud.reply('POST', root, okOne(data));
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      cloud.reply(
        'POST',
        root,
        okOne(
          receiptJson()..['timestampId'] = 'OTHER',
          tag: etag,
          status: 201,
          where: '$root/$saleId',
        ),
      );
      await expectLater(
        client.sales.createSale(saleBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('a key made only of dots, or a body over 1 MiB, is refused', () async {
      final client = clientFor();
      for (final key in ['.', '..', '....']) {
        await rejected(
          () => client.sales.createSale(saleBody()..['timestampId'] = key),
        );
        await rejected(
          () => client.sales.refundSale(
            saleId,
            refundBody()..['timestampId'] = key,
          ),
        );
        await rejected(() => client.sales.searchSales(timestampId: key));
      }
      final big = 'x' * 1048576;
      await rejected(
        () => client.sales.createSale(saleBody()..['note'] = big),
        values: [big],
      );
      await rejected(() => client.sales.updateSale(saleId, {'note': big}));
      await rejected(
        () => client.sales.cancelSale(saleId, {
          'date': '2026-11-29T09:00:00.000Z',
          'note': big,
        }),
      );
      // Exactly at the limit (the rest of the body counts) passes.
      cloud.reply('POST', root, createdSale());
      final ok = 'é' * 500000; // 2 bytes each
      await client.sales.createSale(saleBody()..['note'] = ok);
      expect(cloud.requests, hasLength(1));
      client.close();
    });

    test('what is sent is a copy of what was validated', () async {
      cloud.reply('POST', root, createdSale());
      final client = clientFor();
      final body = saleBody();
      final future = client.sales.createSale(body);
      (body['products'] as List<Object?>).clear();
      await future;
      expect(
        (cloud.requests.single.json as Map<String, Object?>)['products'],
        hasLength(1),
      );
      client.close();
    });

    test('every receipt type of the cloud is accepted', () async {
      cloud.reply('POST', root, createdSale());
      final client = clientFor();
      for (final type in StoreReceiptTypes.values) {
        await client.sales.createSale(saleBody()..['receiptType'] = type);
      }
      expect(cloud.requests, hasLength(4));
      client.close();
    });

    test('the Location must name this sale on this host', () async {
      final client = clientFor();
      final other = '/v1/store-context/contacts/$saleId';
      for (final where in <String?>[
        null,
        '',
        '$root/not-an-id',
        other,
        '$root/$otherSaleId',
        'http://other.example.invalid$root/$saleId',
        '/',
      ]) {
        cloud.reply(
          'POST',
          root,
          okOne(receiptJson(), tag: etag, status: 201, where: where),
        );
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: '$where',
        );
      }
      client.close();
    });

    test('a response without a strong ETag is unusable', () async {
      final client = clientFor();
      for (final tag in <String?>[null, 'W/"weak"', 'no-quotes']) {
        cloud.reply(
          'POST',
          root,
          okOne(receiptJson(), tag: tag, status: 201, where: '$root/$saleId'),
        );
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: '$tag',
        );
      }
      client.close();
    });

    test(
      'a status that is not 200 or 201, or a body that is not a sale',
      () async {
        final client = clientFor();
        cloud.reply('POST', root, const Reply(204, null, {'etag': '"x"'}));
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(
            isA<StoreUnexpectedResponseException>().having(
              (e) => e.statusCode,
              'statusCode',
              204,
            ),
          ),
        );
        cloud.reply('POST', root, okOne([1], tag: etag, status: 201));
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        cloud.reply('POST', root, const Reply(201, 'not json'));
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        client.close();
      },
    );

    test('errors of the cloud are typed with their request id', () async {
      final client = clientFor();
      Future<void> fails(Reply reply, Matcher matcher) async {
        cloud.reply('POST', root, reply);
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(matcher),
        );
      }

      await fails(
        errorReply(401, 'UNAUTHENTICATED'),
        isA<StoreUnauthenticatedException>(),
      );
      await fails(
        errorReply(403, 'STORE_DISABLED'),
        isA<StoreDisabledException>(),
      );
      await fails(
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'products', 'issue': 'tooMany'},
          ],
        ),
        isA<StoreValidationException>()
            .having((e) => e.requestId, 'requestId', 'req-422')
            .having((e) => e.details.single.field, 'field', 'products'),
      );
      await fails(
        errorReply(413, 'PAYLOAD_TOO_LARGE'),
        isA<StorePayloadTooLargeException>(),
      );
      await fails(
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '7'}),
        isA<StoreRateLimitedException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 7),
        ),
      );
      await fails(
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'refund', 'issue': 'refundsLimit'},
          ],
        ),
        isA<StoreConflictException>(),
      );
      await fails(
        errorReply(405, 'METHOD_NOT_ALLOWED', headers: {'allow': 'GET'}),
        isA<StoreUnexpectedResponseException>().having(
          (e) => e.statusCode,
          'statusCode',
          405,
        ),
      );
      client.close();
    });

    test('a write is never retried, whatever the answer', () async {
      final client = clientFor();
      for (final status in [500, 503, 429]) {
        cloud.requests.clear();
        cloud.reply('POST', root, errorReply(status, 'ERR'));
        await expectLater(
          client.sales.createSale(saleBody()),
          throwsA(isA<StoreApiException>()),
        );
        expect(cloud.requests, hasLength(1), reason: '$status');
      }
      client.close();
    });
  });

  group('searchSales', () {
    Reply found({int limit = 10}) => Reply(
      200,
      {
        'data': [saleJson(), saleJson(id: otherSaleId)],
        'page': {'limit': limit, 'next': null},
      },
      {'x-request-id': 'req-200'},
    );

    test('by timestampId', () async {
      cloud.reply('GET', root, found());
      final client = clientFor();
      final page = await client.sales.searchSales(timestampId: 'T-1:a.b_c');
      expect(page.items.map((s) => s.id), [saleId, otherSaleId]);
      expect(page.next, isNull);
      expect(page.info.limit, 10);
      expect(cloud.requests.single.method, 'GET');
      expect(cloud.requests.single.query, {'timestampId': 'T-1:a.b_c'});
      expect(cloud.requests.single.headers['authorization'], isNotNull);
      client.close();
    });

    test('by the numbers of the receipt, with the printer', () async {
      cloud.reply('GET', root, found());
      final client = clientFor();
      await client.sales.searchSales(
        receiptNumber: 12,
        reportNumber: 0,
        serialNumber: ' 99MEY ',
        limit: 3,
      );
      expect(cloud.requests.last.query, {
        'receiptNumber': '12',
        'reportNumber': '0',
        'serialNumber': '99MEY',
        'limit': '3',
      });
      await client.sales.searchSales(reportNumber: 1000000000);
      expect(cloud.requests.last.query, {'reportNumber': '1000000000'});
      await client.sales.searchSales(receiptNumber: 7);
      expect(cloud.requests.last.query, {'receiptNumber': '7'});
      client.close();
    });

    test('by customer', () async {
      cloud.reply('GET', root, found());
      final client = clientFor();
      await client.sales.searchSales(contactId: contactId, limit: 10);
      expect(cloud.requests.single.query, {
        'contactId': contactId,
        'limit': '10',
      });
      client.close();
    });

    test('as a stream', () async {
      cloud.reply('GET', root, found());
      final client = clientFor();
      final sales = await client.sales
          .searchSalesStream(contactId: contactId, limit: 2)
          .toList();
      expect(sales, hasLength(2));
      expect(cloud.requests, hasLength(1));
      expect(cloud.requests.single.query['limit'], '2');
      client.close();
    });

    test('exactly one kind of search, with valid values', () async {
      final client = clientFor();
      final s = client.sales;
      await rejected(() => s.searchSales());
      await rejected(() => s.searchSales(limit: 5));
      await rejected(
        () => s.searchSales(timestampId: 'T-1', contactId: contactId),
      );
      await rejected(() => s.searchSales(timestampId: 'T-1', receiptNumber: 1));
      await rejected(
        () => s.searchSales(contactId: contactId, reportNumber: 1),
      );
      await rejected(() => s.searchSales(serialNumber: 'S1'));
      await rejected(
        () => s.searchSales(timestampId: 'T-1', serialNumber: 'S'),
      );
      await rejected(() => s.searchSales(receiptNumber: -1));
      await rejected(() => s.searchSales(reportNumber: 1000000001));
      await rejected(() => s.searchSales(receiptNumber: 1, serialNumber: ' '));
      await rejected(
        () => s.searchSales(receiptNumber: 1, serialNumber: 'x' * 65),
      );
      await rejected(
        () => s.searchSales(timestampId: 'bad value zz'),
        values: ['bad value zz'],
      );
      await rejected(
        () => s.searchSales(contactId: 'bad id zz'),
        values: ['bad id zz'],
      );
      await rejected(() => s.searchSales(timestampId: 'T-1', limit: 0));
      await rejected(() => s.searchSales(timestampId: 'T-1', limit: 11));
      expect(() => s.searchSalesStream(limit: 1), throwsArgumentError);
      client.close();
    });

    test('a failed search is typed and not retried', () async {
      cloud.reply('GET', root, errorReply(422, 'VALIDATION_ERROR'));
      final client = clientFor();
      await expectLater(
        client.sales.searchSales(timestampId: 'T-1'),
        throwsA(isA<StoreValidationException>()),
      );
      expect(cloud.requests, hasLength(1));
      client.close();
    });
  });

  group('getSale', () {
    test('returns the sale with its ETag', () async {
      cloud.reply('GET', one, okOne(saleJson(), tag: etag));
      final client = clientFor();
      final result = await client.sales.getSale(saleId);
      expect(result.etag, etag);
      expect(result.value.id, saleId);
      expect(cloud.requests.single.query, isEmpty);
      client.close();
    });

    test(
      'an id that is not valid is refused, a missing sale is a 404',
      () async {
        final client = clientFor();
        await rejected(
          () => client.sales.getSale('bad id zz'),
          values: ['bad id zz'],
        );
        cloud.reply('GET', one, errorReply(404, 'NOT_FOUND'));
        await expectLater(
          client.sales.getSale(saleId),
          throwsA(isA<StoreNotFoundException>()),
        );
        cloud.reply('GET', one, okOne(saleJson()));
        await expectLater(
          client.sales.getSale(saleId),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        client.close();
      },
    );

    test('the object read is frozen at any depth', () async {
      cloud.reply('GET', one, okOne(saleJson(), tag: etag));
      final client = clientFor();
      final sale = (await client.sales.getSale(saleId)).value;
      expect(() => sale.raw['x'] = 1, throwsUnsupportedError);
      expect(
        () => (sale.raw['products'] as List<Object?>).add(1),
        throwsUnsupportedError,
      );
      expect(
        () =>
            ((sale.raw['totals'] as Map<String, Object?>)['discount']
                    as Map<String, Object?>)['value'] =
                0,
        throwsUnsupportedError,
      );
      expect(
        () => sale.products.add(sale.products.first),
        throwsUnsupportedError,
      );
      expect(() => sale.refunds.clear(), throwsUnsupportedError);
      expect(() => sale.refunds.single.raw['x'] = 1, throwsUnsupportedError);
      client.close();
    });
  });

  group('updateSale', () {
    test('without If-Match the last write wins', () async {
      cloud.reply('PATCH', one, okOne(saleJson(), tag: nextEtag));
      final client = clientFor();
      final result = await client.sales.updateSale(saleId, {
        'payments': {'cash': 5},
        'fidelityCardCode': null,
      });
      expect(result.etag, nextEtag);
      final request = cloud.requests.single;
      expect(request.method, 'PATCH');
      expect(request.path, one);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.json, {
        'payments': {'cash': 5},
        'fidelityCardCode': null,
      });
      client.close();
    });

    test('with If-Match the tag goes in the header', () async {
      cloud.reply('PATCH', one, okOne(saleJson(), tag: nextEtag));
      final client = clientFor();
      await client.sales.updateSale(saleId, {
        'fiscalReceiptInfo': {
          'date': DateTime.utc(2026, 11, 27, 10, 0, 4, 9, 9),
          'number': 12,
        },
        'operatorId': null,
      }, ifMatch: etag);
      expect(cloud.requests.single.headers['if-match'], etag);
      expect(
        cloud.requests.single.json,
        containsPair('fiscalReceiptInfo', {
          'date': '2026-11-27T10:00:04.009Z',
          'number': 12,
        }),
      );
      client.close();
    });

    test('a patch that is empty or has bad values is refused', () async {
      final client = clientFor();
      await rejected(() => client.sales.updateSale(saleId, {}));
      await rejected(
        () => client.sales.updateSale(saleId, {'operatorId': 'bad id zz'}),
        values: ['bad id zz'],
      );
      await rejected(() => client.sales.updateSale('bad id zz', {'note': 'x'}));
      await rejected(
        () => client.sales.updateSale(saleId, {
          'lotteryCode': 'x',
        }, ifMatch: 'W/"weak"'),
        values: ['weak'],
      );
      await rejected(
        () => client.sales.updateSale(saleId, {'lotteryCode': Object()}),
      );
      client.close();
    });

    test('412, 409, 404 and a response without ETag', () async {
      final client = clientFor();
      Future<void> fails(Reply reply, Matcher matcher) async {
        cloud.reply('PATCH', one, reply);
        await expectLater(
          client.sales.updateSale(saleId, {'lotteryCode': 'x'}),
          throwsA(matcher),
        );
      }

      await fails(
        errorReply(412, 'PRECONDITION_FAILED'),
        isA<StorePreconditionFailedException>(),
      );
      await fails(errorReply(409, 'CONFLICT'), isA<StoreConflictException>());
      await fails(errorReply(404, 'NOT_FOUND'), isA<StoreNotFoundException>());
      await fails(okOne(saleJson()), isA<StoreUnexpectedResponseException>());
      client.close();
    });
  });

  group('refundSale', () {
    test('a new refund', () async {
      cloud.reply('POST', '$one/refunds', refundReply());
      final client = clientFor();
      final result = await client.sales.refundSale(saleId, refundBody());
      expect(result.created, isTrue);
      expect(result.existed, isFalse);
      expect(result.timestampId, 'R-1');
      expect(result.etag, nextEtag);
      expect(result.sale.isRefunded, isTrue);
      expect(result.refund.total, 12.2);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.path, '$one/refunds');
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.json, refundBody());
      client.close();
    });

    test(
      'the same refund again is a 200, with If-Match and DateTime',
      () async {
        cloud.reply('POST', '$one/refunds', refundReply(status: 200));
        final client = clientFor();
        final result = await client.sales.refundSale(
          saleId,
          refundBody(date: DateTime.utc(2026, 11, 28, 9, 0, 0, 1, 2)),
          ifMatch: etag,
        );
        expect(result.created, isFalse);
        expect(result.existed, isTrue);
        expect(cloud.requests.single.headers['if-match'], etag);
        expect(
          (cloud.requests.single.json as Map<String, Object?>)['date'],
          '2026-11-28T09:00:00.001Z',
        );
        client.close();
      },
    );

    test('the Location may encode the key and name the host', () async {
      final base = 'http://127.0.0.1:${cloud.baseUri.port}$one/refunds';
      cloud.reply('POST', '$one/refunds', refundReply(where: '$base/R%3A1'));
      final client = clientFor();
      final body = refundBody()..['timestampId'] = 'R:1';
      final result = await client.sales.refundSale(saleId, body);
      expect(result.timestampId, 'R:1');
      client.close();
    });

    test('a Location that is not this refund is unusable', () async {
      final client = clientFor();
      for (final where in [
        '/refunds/R-1',
        '$root/$saleId/refunds',
        '$root/$otherSaleId/refunds/R-1',
        '$root/$saleId/refunds/R-2',
        '$root/$saleId/cancel/R-1',
        '/other/$saleId/refunds/R-1',
        'http://other.example.invalid$root/$saleId/refunds/R-1',
      ]) {
        cloud.reply('POST', '$one/refunds', refundReply(where: where));
        await expectLater(
          client.sales.refundSale(saleId, refundBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: where,
        );
      }
      client.close();
    });

    test('the Location of the same sale in other case is accepted', () async {
      cloud.reply(
        'POST',
        '$one/refunds',
        refundReply(where: '$root/${saleId.toUpperCase()}/refunds/R-1'),
      );
      final client = clientFor();
      await client.sales.refundSale(saleId, refundBody());
      client.close();
    });

    test('an answer without the sale or the refund is unusable', () async {
      final client = clientFor();
      for (final data in <Object?>[
        {'refund': refundJson()},
        {'sale': saleJson()},
        [1],
      ]) {
        cloud.reply(
          'POST',
          '$one/refunds',
          okOne(data, tag: etag, status: 201, where: '$one/refunds/R-1'),
        );
        await expectLater(
          client.sales.refundSale(saleId, refundBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      cloud.reply(
        'POST',
        '$one/refunds',
        const Reply(204, null, {'etag': '"x"'}),
      );
      await expectLater(
        client.sales.refundSale(saleId, refundBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply(
        'POST',
        '$one/refunds',
        okOne(
          {'sale': saleJson(), 'refund': refundJson()},
          status: 201,
          where: '$one/refunds/R-1',
        ),
      );
      await expectLater(
        client.sales.refundSale(saleId, refundBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('a bad refund is refused before sending', () async {
      final client = clientFor();
      Future<void> bad(void Function(Map<String, Object?> body) change) {
        final body = refundBody();
        change(body);
        return rejected(
          () => client.sales.refundSale(saleId, body),
          values: ['bad value zz'],
        );
      }

      await bad((b) => b.remove('timestampId'));
      await bad((b) => b['timestampId'] = 'bad value zz');
      await bad((b) => b.remove('date'));
      await bad((b) => b.remove('products'));
      await bad((b) => b['products'] = <Object?>[]);
      await bad((b) => b['products'] = [for (var i = 0; i < 501; i++) i]);
      await bad((b) => b['operatorId'] = 'bad value zz');
      await rejected(() => client.sales.refundSale('bad id zz', refundBody()));
      await rejected(
        () => client.sales.refundSale(saleId, refundBody(), ifMatch: 'x'),
      );
      client.close();
    });

    test('409 refundsLimit, 412, 422 and a rate limit are typed', () async {
      final client = clientFor();
      Future<void> fails(Reply reply, Matcher matcher) async {
        cloud.reply('POST', '$one/refunds', reply);
        await expectLater(
          client.sales.refundSale(saleId, refundBody()),
          throwsA(matcher),
        );
      }

      await fails(
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'refund', 'issue': 'refundsLimit'},
          ],
        ),
        isA<StoreConflictException>(),
      );
      await fails(
        errorReply(412, 'PRECONDITION_FAILED'),
        isA<StorePreconditionFailedException>(),
      );
      await fails(
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'products.0.index', 'issue': 'incorrect'},
          ],
        ),
        isA<StoreValidationException>(),
      );
      await fails(
        errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '2'}),
        isA<StoreRateLimitedException>(),
      );
      await fails(
        errorReply(403, 'STORE_DISABLED'),
        isA<StoreDisabledException>(),
      );
      await fails(
        errorReply(405, 'METHOD_NOT_ALLOWED'),
        isA<StoreUnexpectedResponseException>(),
      );
      expect(cloud.requests, hasLength(6));
      client.close();
    });
  });

  group('cancelSale', () {
    Map<String, Object?> cancelBody() => {
      'date': '2026-11-29T09:00:00.000Z',
      'operatorId': operatorId,
    };

    test('a new cancellation, then the same again', () async {
      cloud.reply('POST', '$one/cancellation', cancelReply());
      final client = clientFor();
      final first = await client.sales.cancelSale(saleId, cancelBody());
      expect(first.created, isTrue);
      expect(first.existed, isFalse);
      expect(first.sale.isCanceled, isTrue);
      expect(first.etag, nextEtag);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.path, '$one/cancellation');
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.json, cancelBody());

      cloud.reply('POST', '$one/cancellation', cancelReply(status: 200));
      final again = await client.sales.cancelSale(saleId, {
        'date': DateTime.utc(2026, 11, 29, 9, 0, 0, 7, 7),
        'fiscalReceiptInfo': {'number': 4},
      }, ifMatch: etag);
      expect(again.created, isFalse);
      expect(again.existed, isTrue);
      expect(cloud.requests.last.headers['if-match'], etag);
      expect(
        (cloud.requests.last.json as Map<String, Object?>)['date'],
        '2026-11-29T09:00:00.007Z',
      );
      client.close();
    });

    test('the Location must be the cancellation of this sale', () async {
      final client = clientFor();
      for (final where in [
        '$root/$saleId',
        '$root/$otherSaleId/cancellation',
        '$root/$saleId/refunds',
        '/cancellation',
        '/x/$saleId/cancellation',
        'http://other.example.invalid$root/$saleId/cancellation',
      ]) {
        cloud.reply('POST', '$one/cancellation', cancelReply(where: where));
        await expectLater(
          client.sales.cancelSale(saleId, cancelBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: where,
        );
      }
      cloud.reply(
        'POST',
        '$one/cancellation',
        okOne(saleJson(), status: 201, where: '$one/cancellation'),
      );
      await expectLater(
        client.sales.cancelSale(saleId, cancelBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply(
        'POST',
        '$one/cancellation',
        const Reply(204, null, {'etag': '"x"'}),
      );
      await expectLater(
        client.sales.cancelSale(saleId, cancelBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('a bad cancellation is refused before sending', () async {
      final client = clientFor();
      await rejected(() => client.sales.cancelSale(saleId, {}));
      await rejected(() => client.sales.cancelSale(saleId, {'date': 5}));
      await rejected(
        () => client.sales.cancelSale(saleId, {
          'date': '2026-11-29T09:00:00.000Z',
          'operatorId': 'bad id zz',
        }),
        values: ['bad id zz'],
      );
      await rejected(() => client.sales.cancelSale('bad', cancelBody()));
      await rejected(
        () => client.sales.cancelSale(saleId, cancelBody(), ifMatch: 'x'),
      );
      client.close();
    });

    test('errors are typed', () async {
      final client = clientFor();
      Future<void> fails(Reply reply, Matcher matcher) async {
        cloud.reply('POST', '$one/cancellation', reply);
        await expectLater(
          client.sales.cancelSale(saleId, cancelBody()),
          throwsA(matcher),
        );
      }

      await fails(
        errorReply(412, 'PRECONDITION_FAILED'),
        isA<StorePreconditionFailedException>(),
      );
      await fails(errorReply(404, 'NOT_FOUND'), isA<StoreNotFoundException>());
      await fails(errorReply(409, 'CONFLICT'), isA<StoreConflictException>());
      await fails(
        errorReply(405, 'METHOD_NOT_ALLOWED'),
        isA<StoreUnexpectedResponseException>(),
      );
      client.close();
    });
  });

  group('deleteSale', () {
    test('a quote is deleted with 204', () async {
      cloud.reply('DELETE', one, const Reply(204));
      final client = clientFor();
      await client.sales.deleteSale(saleId);
      final request = cloud.requests.single;
      expect(request.method, 'DELETE');
      expect(request.path, one);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.body, isEmpty);
      await client.sales.deleteSale(saleId, ifMatch: etag);
      expect(cloud.requests.last.headers['if-match'], etag);
      client.close();
    });

    test('a fiscal sale is a 409 and an unknown one a 404', () async {
      final client = clientFor();
      Future<void> fails(Reply reply, Matcher matcher) async {
        cloud.reply('DELETE', one, reply);
        await expectLater(client.sales.deleteSale(saleId), throwsA(matcher));
      }

      await fails(
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'nonFiscal', 'issue': 'fiscal'},
          ],
        ),
        isA<StoreConflictException>().having(
          (e) => e.details.single.issue,
          'issue',
          'fiscal',
        ),
      );
      await fails(errorReply(404, 'NOT_FOUND'), isA<StoreNotFoundException>());
      await fails(
        errorReply(412, 'PRECONDITION_FAILED'),
        isA<StorePreconditionFailedException>(),
      );
      await fails(
        errorReply(405, 'METHOD_NOT_ALLOWED'),
        isA<StoreUnexpectedResponseException>(),
      );
      client.close();
    });

    test('bad arguments are refused before sending', () async {
      final client = clientFor();
      await rejected(() => client.sales.deleteSale('bad id zz'));
      await rejected(() => client.sales.deleteSale(saleId, ifMatch: 'nope'));
      client.close();
    });
  });

  group('privacy', () {
    test(
      'network errors name the route with ids templated, never the query',
      () async {
        final calls =
            <String, (String, String, Future<Object?> Function(StoreClient))>{
              'create': ('POST', root, (c) => c.sales.createSale(saleBody())),
              'search': (
                'GET',
                root,
                (c) => c.sales.searchSales(timestampId: 'T-ZZ-1'),
              ),
              'get': ('GET', one, (c) => c.sales.getSale(saleId)),
              'update': (
                'PATCH',
                one,
                (c) => c.sales.updateSale(saleId, {'note': pNote}),
              ),
              'refund': (
                'POST',
                '$one/refunds',
                (c) => c.sales.refundSale(saleId, refundBody()),
              ),
              'cancel': (
                'POST',
                '$one/cancellation',
                (c) => c.sales.cancelSale(saleId, {
                  'date': '2026-11-29T09:00:00.000Z',
                }),
              ),
              'delete': ('DELETE', one, (c) => c.sales.deleteSale(saleId)),
            };
        for (final timeout in [false, true]) {
          for (final entry in calls.entries) {
            final (method, path, call) = entry.value;
            final client = StoreClient(
              baseUri: cloud.baseUri,
              keyProvider: () async => secretKey,
              timeout: timeout
                  ? const Duration(milliseconds: 150)
                  : const Duration(seconds: 5),
            );
            cloud.route(
              method,
              path,
              (_, response) async => timeout
                  ? await Future<void>.delayed(
                      const Duration(milliseconds: 600),
                    )
                  : (await response.detachSocket(
                      writeHeaders: false,
                    )).destroy(),
            );
            StoreNetworkException? caught;
            try {
              await call(client);
            } on StoreNetworkException catch (e) {
              caught = e;
            }
            expect(caught, isNotNull, reason: entry.key);
            expect(caught!.isTimeout, timeout, reason: entry.key);
            final text = '$caught ${caught.message} ${caught.causeType}';
            for (final secret in [
              ...personal,
              saleId,
              'T-ZZ-1',
              'timestampId=',
              '?',
              'R-1',
            ]) {
              expect(text, isNot(contains(secret)), reason: entry.key);
            }
            expect(text, contains('/v1/store-context/sales'));
            expect(text, isNot(contains(secretKey)));
            client.close();
          }
        }
      },
    );

    test('the route label of a refund and a cancellation', () async {
      final client = clientFor(path: '/prefix');
      cloud
        ..route(
          'POST',
          '/prefix$one/refunds',
          (_, response) async =>
              (await response.detachSocket(writeHeaders: false)).destroy(),
        )
        ..route(
          'POST',
          '/prefix$one/cancellation',
          (_, response) async =>
              (await response.detachSocket(writeHeaders: false)).destroy(),
        );
      await expectLater(
        client.sales.refundSale(saleId, refundBody()),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            startsWith('POST /{id}/v1/store-context/sales/{id}/refunds failed'),
          ),
        ),
      );
      await expectLater(
        client.sales.cancelSale(saleId, {'date': '2026-11-29T09:00:00.000Z'}),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            startsWith(
              'POST /{id}/v1/store-context/sales/{id}/cancellation failed',
            ),
          ),
        ),
      );
      client.close();
    });

    test('errors never quote the personal values of the body', () async {
      cloud.reply('POST', root, errorReply(422, 'VALIDATION_ERROR'));
      final client = clientFor();
      StoreApiException? caught;
      try {
        await client.sales.createSale(saleBody());
      } on StoreApiException catch (e) {
        caught = e;
      }
      final text = '$caught ${caught!.message}';
      for (final value in personal) {
        expect(text, isNot(contains(value)));
      }
      expect(jsonEncode(cloud.requests.single.json), contains(pCard));
      client.close();
    });

    test(
      'the sales space belongs to the client and the version is 0.12.0',
      () async {
        final client = clientFor();
        expect(identical(client.sales, client.sales), isTrue);
        expect(storeSdkVersion, '0.12.0');
        cloud.reply('GET', one, okOne(saleJson(), tag: etag));
        await client.sales.getSale(saleId);
        expect(
          cloud.requests.single.headers['user-agent'],
          'flood_store_sdk/0.12.0',
        );
        client.close();
      },
    );
  });
}
