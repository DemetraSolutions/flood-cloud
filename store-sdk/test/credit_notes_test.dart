import 'dart:convert';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const invoiceId = '665f00000000000000000077';
const noteId = '665f00000000000000000088';
const operatorId = '665f00000000000000000001';
const invoicePath = '/v1/store-context/invoices/$invoiceId';
const notesPath = '/v1/store-context/credit-notes';

// Obviously fake personal values: none may reach a toString or a message.
const pProduct = 'Zorblax Pizza';
const pNote = 'private-note-zz';
const pNumber = 'FE-ZZ-7777';
const personal = [pProduct, pNote, pNumber];

Map<String, Object?> lineJson(
  int index, {
  num invoiced = 4,
  num credited = 1,
  num? remaining,
}) => {
  'index': index,
  'name': {'it': pProduct, 'en': 'Zorblax', 'xx': 5},
  'invoiced': invoiced,
  'credited': credited,
  'remaining': remaining ?? invoiced - credited,
  'net': 10,
  'discount': 5,
  'taxRate': 22,
  'futureLineField': [1],
};

Map<String, Object?> invoiceJson({String id = invoiceId}) => {
  'id': id,
  'displayNumber': pNumber,
  'date': '2026-11-27T10:00:00.000Z',
  'total': 244,
  'lines': [
    lineJson(0),
    lineJson(1, invoiced: -2, credited: 0),
    lineJson(2, invoiced: 2, credited: 2, remaining: 0),
    'skipped',
  ],
  'creditNotes': [
    {
      'id': noteId,
      'displayNumber': 'NC-ZZ-1',
      'date': '2026-11-28T09:00:00.000Z',
      'total': 12.2,
      'futureNoteField': 1,
    },
  ],
  'futureField': {'x': 1},
};

Map<String, Object?> noteJson({String? sendStatus = 'queued'}) => {
  'id': noteId,
  'displayNumber': 'NC-ZZ-1',
  'date': '2026-12-04T10:00:00.000Z',
  'total': 12.2,
  'sendStatus': sendStatus,
  'futureField': true,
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

  Reply ok(Object? data, {int status = 200}) =>
      Reply(status, {'data': data}, {'x-request-id': 'req-$status'});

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
    test('an invoice is read with its lines, notes and whole object', () {
      final invoice = StoreInvoiceForCredit.fromJson(invoiceJson());
      expect(invoice.id, invoiceId);
      expect(invoice.displayNumber, pNumber);
      expect(invoice.date, DateTime.utc(2026, 11, 27, 10));
      expect(invoice.total, 244);
      expect(invoice.lines, hasLength(3));
      final line = invoice.lines.first;
      expect(line.index, 0);
      expect(line.name, {'it': pProduct, 'en': 'Zorblax'});
      expect(line.invoiced, 4);
      expect(line.credited, 1);
      expect(line.remaining, 3);
      expect(line.net, 10);
      expect(line.discount, 5);
      expect(line.taxRate, 22);
      expect(line.raw['futureLineField'], [1]);
      expect(() => line.name['it'] = 'x', throwsUnsupportedError);
      final negative = invoice.lines[1];
      expect(negative.invoiced, -2);
      expect(negative.remaining, -2);
      final note = invoice.creditNotes.single;
      expect(note.id, noteId);
      expect(note.displayNumber, 'NC-ZZ-1');
      expect(note.date, DateTime.utc(2026, 11, 28, 9));
      expect(note.total, 12.2);
      expect(note.raw['futureNoteField'], 1);
      expect(invoice.raw['futureField'], {'x': 1});
      expect(() => invoice.lines.add(line), throwsUnsupportedError);
      expect(() => invoice.creditNotes.clear(), throwsUnsupportedError);
    });

    test('an invoice with only an id is read with neutral values', () {
      final invoice = StoreInvoiceForCredit.fromJson({'id': invoiceId});
      expect(invoice.displayNumber, isNull);
      expect(invoice.date, isNull);
      expect(invoice.total, 0);
      expect(invoice.lines, isEmpty);
      expect(invoice.creditNotes, isEmpty);
      final line = StoreInvoiceLine.fromJson({'index': 3, 'name': 'text'});
      expect(line.name, isEmpty);
      expect(line.invoiced, 0);
      expect(line.credited, 0);
      expect(line.remaining, 0);
      expect(line.net, 0);
      expect(line.discount, 0);
      expect(line.taxRate, 0);
      final note = StoreCreditNoteSummary.fromJson({'id': noteId});
      expect(note.displayNumber, isNull);
      expect(note.date, isNull);
      expect(note.total, 0);
      final made = StoreCreditNote.fromJson({'id': noteId});
      expect(made.sendStatus, isNull);
      expect(made.displayNumber, isNull);
      expect(made.date, isNull);
      expect(made.total, 0);
    });

    test('a missing id or index is a format error', () {
      expect(() => StoreInvoiceForCredit.fromJson({}), throwsFormatException);
      expect(() => StoreInvoiceLine.fromJson({}), throwsFormatException);
      expect(() => StoreCreditNoteSummary.fromJson({}), throwsFormatException);
      expect(() => StoreCreditNote.fromJson({}), throwsFormatException);
    });

    test('creditLinesFor chooses lines checked against the invoice', () {
      final invoice = StoreInvoiceForCredit.fromJson(invoiceJson());
      final lines = invoice.creditLinesFor({1: -1, 0: 2.5});
      expect(lines.map((l) => l.index), [0, 1]);
      expect(lines.map((l) => l.qt), [2.5, -1]);
      expect(lines.first.toJson(), {'index': 0, 'qt': 2.5});
      expect(() => lines.add(lines.first), throwsUnsupportedError);
      // The whole quantity left, and a tiny rounding on top of it.
      expect(invoice.creditLinesFor({0: 3.0000001}).single.qt, 3.0000001);
      // Beyond what is left, up to the invoiced quantity, when confirmed.
      expect(
        () => invoice.creditLinesFor({0: 4}),
        throwsA(isA<ArgumentError>()),
      );
      expect(
        invoice.creditLinesFor({0: 4}, allowBeyondRemaining: true).single.qt,
        4,
      );
      expect(
        () => invoice.creditLinesFor({0: 5}, allowBeyondRemaining: true),
        throwsA(isA<ArgumentError>()),
      );
    });

    test('creditLinesFor refuses what cannot be right, without values', () {
      final invoice = StoreInvoiceForCredit.fromJson(invoiceJson());
      for (final bad in <Map<int, num>>[
        {},
        {9: 1},
        {-1: 1},
        {0: 0},
        {0: double.nan},
        {0: double.infinity},
        {0: -1},
        {1: 1},
        {1: -3},
        {2: 1},
        {0: 3.5},
        {0: 0.0000001},
      ]) {
        expect(
          () => invoice.creditLinesFor(bad),
          throwsA(
            isA<ArgumentError>().having(
              (e) => e.toString(),
              'text',
              isNot(contains('3.5')),
            ),
          ),
          reason: '$bad',
        );
      }
    });

    test('toString shows identifiers and counts, never personal data', () {
      final invoice = StoreInvoiceForCredit.fromJson(invoiceJson());
      final text = [
        invoice,
        invoice.lines.first,
        invoice.creditNotes.single,
        StoreCreditNote.fromJson(noteJson()),
        StoreCreditLine(index: 3, qt: 7.5),
        StoreCreditNoteResult(
          created: true,
          creditNote: StoreCreditNote.fromJson(noteJson()),
        ),
      ].map((e) => e.toString()).join(' | ');
      expect(text, contains(invoiceId));
      expect(text, contains('lines: 3'));
      expect(text, contains('creditNotes: 1'));
      expect(text, contains('index: 3'));
      expect(text, contains('created: true'));
      expect(text, contains('sendStatus: queued'));
      for (final value in [...personal, 'NC-ZZ-1', '7.5', '244', '12.2']) {
        expect(text, isNot(contains(value)), reason: value);
      }
    });

    test('a result tells created from existed', () {
      final note = StoreCreditNote.fromJson(noteJson());
      expect(
        StoreCreditNoteResult(created: true, creditNote: note).existed,
        false,
      );
      expect(
        StoreCreditNoteResult(created: false, creditNote: note).existed,
        true,
      );
    });
  });

  group('getInvoice', () {
    test('reads one invoice with a GET and the store key only', () async {
      cloud.reply('GET', invoicePath, ok(invoiceJson()));
      final client = clientFor();
      final invoice = await client.creditNotes.getInvoice(invoiceId);
      expect(invoice.id, invoiceId);
      expect(invoice.lines, hasLength(3));
      final request = cloud.requests.single;
      expect(request.method, 'GET');
      expect(request.path, invoicePath);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.body, isEmpty);
      // Deeply unmodifiable, at every depth.
      expect(() => invoice.raw['id'] = 'x', throwsUnsupportedError);
      final lines = invoice.raw['lines']! as List<Object?>;
      expect(() => lines.add(1), throwsUnsupportedError);
      final first = lines.first! as Map<String, Object?>;
      expect(() => first['index'] = 9, throwsUnsupportedError);
      expect(
        () => (first['name']! as Map<String, Object?>)['it'] = 'x',
        throwsUnsupportedError,
      );
      client.close();
    });

    test('the same space belongs to the client', () {
      final client = clientFor();
      expect(identical(client.creditNotes, client.creditNotes), isTrue);
      client.close();
    });

    test('an id that is not 24 hexadecimal characters sends nothing', () async {
      final client = clientFor();
      await rejected(
        () => client.creditNotes.getInvoice('not-an-id'),
        'documentId',
      );
      await rejected(() => client.creditNotes.getInvoice(''), 'documentId');
      client.close();
    });

    test('a response for another document is refused', () async {
      cloud.reply(
        'GET',
        invoicePath,
        ok(invoiceJson(id: '665f00000000000000000099')),
      );
      final client = clientFor();
      await expectLater(
        client.creditNotes.getInvoice(invoiceId),
        throwsA(
          isA<StoreUnexpectedResponseException>()
              .having((e) => e.requestId, 'requestId', 'req-200')
              .having((e) => e.message, 'message', isNot(contains(invoiceId))),
        ),
      );
      client.close();
    });

    test('an id in capitals is matched in the response', () async {
      final upper = invoiceId.replaceAll('f', 'F');
      cloud.reply(
        'GET',
        '/v1/store-context/invoices/$upper',
        ok(invoiceJson()),
      );
      final client = clientFor();
      expect((await client.creditNotes.getInvoice(upper)).id, invoiceId);
      client.close();
    });

    test('a body that is not an invoice is an unexpected response', () async {
      final client = clientFor();
      for (final data in <Object?>[
        'text',
        {'displayNumber': 'x'},
        {
          'id': invoiceId,
          'lines': [
            {'name': 'no index'},
          ],
        },
      ]) {
        cloud.reply('GET', invoicePath, ok(data));
        await expectLater(
          client.creditNotes.getInvoice(invoiceId),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      cloud.reply('GET', invoicePath, const Reply(200, 'not json'));
      await expectLater(
        client.creditNotes.getInvoice(invoiceId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('the errors of the cloud have their types', () async {
      final client = clientFor();
      final cases = <Reply, Matcher>{
        errorReply(401, 'UNAUTHENTICATED'):
            isA<StoreUnauthenticatedException>(),
        errorReply(403, 'STORE_DISABLED'): isA<StoreDisabledException>(),
        errorReply(403, 'FORBIDDEN'): isA<StoreForbiddenException>(),
        errorReply(404, 'NOT_FOUND'): isA<StoreNotFoundException>(),
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'documentId', 'issue': 'format'},
          ],
        ): isA<StoreValidationException>().having(
          (e) => e.hasDetail('documentId', 'format'),
          'detail',
          isTrue,
        ),
        errorReply(
          429,
          'RATE_LIMITED',
          headers: {'retry-after': '7'},
        ): isA<StoreRateLimitedException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 7),
        ),
        errorReply(
          405,
          'METHOD_NOT_ALLOWED',
          headers: {'allow': 'GET'},
        ): isA<StoreUnexpectedResponseException>().having(
          (e) => e.statusCode,
          'status',
          405,
        ),
        errorReply(500, 'INTERNAL'): isA<StoreServerException>(),
      };
      for (final entry in cases.entries) {
        cloud.requests.clear();
        cloud.reply('GET', invoicePath, entry.key);
        await expectLater(
          client.creditNotes.getInvoice(invoiceId),
          throwsA(entry.value),
        );
        // A read is not retried by the library either.
        expect(cloud.requests, hasLength(1), reason: '${entry.key.status}');
      }
      client.close();
    });
  });

  group('createCreditNote', () {
    Future<StoreCreditNoteResult> make(
      StoreClient client, {
      String timestampId = 'NC-1732701600123-A1',
      String fromDocumentId = invoiceId,
      String operator = operatorId,
      List<StoreCreditLine>? creditLines,
      DateTime? date,
      String? notes,
      String? prefixSuffix,
      bool? loadStock,
    }) => client.creditNotes.createCreditNote(
      timestampId: timestampId,
      fromDocumentId: fromDocumentId,
      operatorId: operator,
      creditLines: creditLines,
      date: date,
      notes: notes,
      prefixSuffix: prefixSuffix,
      loadStock: loadStock,
    );

    test('a total credit note sends only the key and the invoice', () async {
      cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
      final client = clientFor();
      final result = await make(client);
      expect(result.created, isTrue);
      expect(result.existed, isFalse);
      final note = result.creditNote;
      expect(note.id, noteId);
      expect(note.displayNumber, 'NC-ZZ-1');
      expect(note.date, DateTime.utc(2026, 12, 4, 10));
      expect(note.total, 12.2);
      expect(note.sendStatus, 'queued');
      expect(note.raw['futureField'], isTrue);
      expect(() => note.raw['id'] = 'x', throwsUnsupportedError);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.path, notesPath);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers['content-type'], contains('application/json'));
      expect(request.json, {
        'timestampId': 'NC-1732701600123-A1',
        'fromDocumentId': invoiceId,
      });
      client.close();
    });

    test('a partial credit note sends every field it was given', () async {
      cloud.reply(
        'POST',
        notesPath,
        ok(noteJson(sendStatus: null), status: 201),
      );
      final client = clientFor();
      final invoice = StoreInvoiceForCredit.fromJson(invoiceJson());
      final result = await make(
        client,
        creditLines: invoice.creditLinesFor({0: 2, 1: -1}),
        date: DateTime.utc(2026, 12, 4, 10, 30, 15, 123, 456),
        notes: pNote,
        prefixSuffix: 'NC',
        loadStock: false,
      );
      expect(result.creditNote.sendStatus, isNull);
      expect(cloud.requests.single.json, {
        'timestampId': 'NC-1732701600123-A1',
        'fromDocumentId': invoiceId,
        'creditLines': [
          {'index': 0, 'qt': 2},
          {'index': 1, 'qt': -1},
        ],
        'date': '2026-12-04T10:30:15.123Z',
        'notes': pNote,
        'prefixSuffix': 'NC',
        'loadStock': false,
      });
      client.close();
    });

    test('a local date is sent in UTC at the millisecond', () async {
      cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
      final client = clientFor();
      await make(client, date: DateTime(2026, 12, 4, 23, 59, 59, 999, 999));
      final date = cloud.requests.single.json! as Map<String, Object?>;
      expect(
        date['date'],
        matches(RegExp(r'^2026-12-0[45]T\d\d:59:59\.999Z$')),
      );
      client.close();
    });

    test(
      'a quantity with decimals and a lowercase operator are sent',
      () async {
        cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
        final client = clientFor();
        await make(
          client,
          operator: operatorId.toUpperCase(),
          loadStock: true,
          creditLines: [StoreCreditLine(index: 499, qt: 0.000001)],
        );
        final request = cloud.requests.single;
        expect(request.headers['x-operator-id'], operatorId.toUpperCase());
        expect((request.json! as Map)['creditLines'], [
          {'index': 499, 'qt': 0.000001},
        ]);
        expect((request.json! as Map)['loadStock'], true);
        client.close();
      },
    );

    test('the same request again is 200: existed, nothing new', () async {
      cloud.reply('POST', notesPath, ok(noteJson()));
      final client = clientFor();
      final result = await make(client);
      expect(result.created, isFalse);
      expect(result.existed, isTrue);
      expect(result.creditNote.id, noteId);
      client.close();
    });

    test('a status that is not 200 or 201 is unexpected', () async {
      cloud.reply('POST', notesPath, const Reply(204));
      final client = clientFor();
      await expectLater(
        make(client),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => e.statusCode,
            'status',
            204,
          ),
        ),
      );
      client.close();
    });

    test('a body that is not a credit note is unexpected', () async {
      final client = clientFor();
      for (final data in <Object?>[
        'text',
        {'displayNumber': 'x'},
      ]) {
        cloud.reply('POST', notesPath, ok(data, status: 201));
        await expectLater(
          make(client),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      client.close();
    });

    test(
      'values without the right shape send nothing and are not quoted',
      () async {
        final client = clientFor();
        Future<void> bad(String name, Future<Object?> Function() call) =>
            rejected(call, name);
        for (final key in ['', '.', '...', 'a b', 'ààà', 'a/b', 'x' * 65]) {
          await bad('timestampId', () => make(client, timestampId: key));
        }
        await bad('fromDocumentId', () => make(client, fromDocumentId: 'abc'));
        await bad('fromDocumentId', () => make(client, fromDocumentId: ''));
        await bad('operatorId', () => make(client, operator: 'abc'));
        await bad('operatorId', () => make(client, operator: ''));
        await bad('creditLines', () => make(client, creditLines: const []));
        await bad(
          'creditLines',
          () => make(
            client,
            creditLines: [
              for (var i = 0; i < 501; i++)
                StoreCreditLine(index: i % 500, qt: 1),
            ],
          ),
        );
        for (final lines in <List<StoreCreditLine>>[
          [const StoreCreditLine(index: -1, qt: 1)],
          [const StoreCreditLine(index: 500, qt: 1)],
          [
            const StoreCreditLine(index: 1, qt: 1),
            const StoreCreditLine(index: 1, qt: 2),
          ],
          [const StoreCreditLine(index: 0, qt: 0)],
          [const StoreCreditLine(index: 0, qt: 0.0000001)],
          [const StoreCreditLine(index: 0, qt: double.nan)],
          [const StoreCreditLine(index: 0, qt: double.infinity)],
          [const StoreCreditLine(index: 0, qt: -double.infinity)],
          [const StoreCreditLine(index: 0, qt: 1000001)],
          [const StoreCreditLine(index: 0, qt: -1000001)],
        ]) {
          await bad('creditLines', () => make(client, creditLines: lines));
        }
        await bad('notes', () => make(client, notes: ''));
        await bad('notes', () => make(client, notes: '   \n'));
        await bad('notes', () => make(client, notes: 'n' * 201));
        await bad('notes', () => make(client, notes: '😀' * 101));
        for (final hidden in [
          'a\u0000b',
          'a\u007Fb',
          'a\u200Bb',
          'a\u202Eb',
          'a\u2028b',
          'a\uFEFFb',
          'a\u2066b',
          'a\u061Cb',
        ]) {
          await bad('notes', () => make(client, notes: hidden));
        }
        await bad('prefixSuffix', () => make(client, prefixSuffix: ''));
        await bad('prefixSuffix', () => make(client, prefixSuffix: '😀' * 26));
        await bad('prefixSuffix', () => make(client, prefixSuffix: 'p' * 51));
        client.close();
      },
    );

    test('tab and line breaks in a note are accepted', () async {
      cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
      final client = clientFor();
      await make(client, notes: ' a\tb\r\nc ');
      client.close();
    });

    test('a 201 with an invalid body does not leak it', () async {
      cloud.reply(
        'POST',
        notesPath,
        Reply(201, {'data': 'secret-body-zz'}, {'x-request-id': 'req-201'}),
      );
      final client = clientFor();
      await expectLater(
        make(client, notes: pNote),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => '$e ${e.message}',
            'text',
            allOf(
              isNot(contains('secret-body-zz')),
              isNot(contains(pNote)),
              contains('req-201'),
            ),
          ),
        ),
      );
      expect(cloud.requests, hasLength(1));
      client.close();
    });

    test('the limits themselves are accepted', () async {
      cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
      final client = clientFor();
      await make(
        client,
        timestampId: 'a' * 64,
        notes: '😀' * 100,
        prefixSuffix: 'p' * 50,
        creditLines: [
          for (var i = 0; i < 500; i++)
            StoreCreditLine(index: i, qt: i.isEven ? 1000000 : -1000000),
        ],
      );
      final body = cloud.requests.single.json! as Map<String, Object?>;
      expect((body['creditLines']! as List), hasLength(500));
      expect(utf8.encode(cloud.requests.single.body).length, lessThan(65536));
      for (final key in ['.a', 'a.', 'A-b_c:d.e', '1.2']) {
        await make(client, timestampId: key);
      }
      client.close();
    });

    test('a list changed afterwards does not alter what was checked', () async {
      cloud.reply('POST', notesPath, ok(noteJson(), status: 201));
      final client = clientFor();
      final lines = [const StoreCreditLine(index: 0, qt: 1)];
      final future = make(client, creditLines: lines);
      lines.add(const StoreCreditLine(index: 0, qt: 2));
      await future;
      expect((cloud.requests.single.json! as Map)['creditLines'], [
        {'index': 0, 'qt': 1},
      ]);
      client.close();
    });

    test('409 timestampId reused is told from the other conflicts', () async {
      final client = clientFor();
      cloud.reply(
        'POST',
        notesPath,
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'timestampId', 'issue': 'reused'},
          ],
        ),
      );
      Object? caught;
      try {
        await make(client);
      } on StoreConflictException catch (e) {
        caught = e;
      }
      final conflict = caught! as StoreConflictException;
      expect(conflict.isTimestampIdReused, isTrue);
      expect(conflict.isIdempotencyKeyReused, isFalse);
      expect(conflict.requestId, 'req-409');
      cloud.reply(
        'POST',
        notesPath,
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'fromDocumentId', 'issue': 'invalid'},
          ],
        ),
      );
      await expectLater(
        make(client),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isTimestampIdReused,
            'isTimestampIdReused',
            isFalse,
          ),
        ),
      );
      client.close();
    });

    test(
      'the errors of the cloud have their types and are never retried',
      () async {
        final client = clientFor();
        final cases = <Reply, Matcher>{
          errorReply(401, 'UNAUTHENTICATED'):
              isA<StoreUnauthenticatedException>(),
          errorReply(403, 'STORE_DISABLED'): isA<StoreDisabledException>(),
          errorReply(403, 'FORBIDDEN'): isA<StoreForbiddenException>(),
          errorReply(403, 'OPERATOR_NOT_ALLOWED'):
              isA<StoreOperatorNotAllowedException>(),
          errorReply(404, 'NOT_FOUND'): isA<StoreNotFoundException>(),
          errorReply(
            405,
            'METHOD_NOT_ALLOWED',
            headers: {'allow': 'GET'},
          ): isA<StoreUnexpectedResponseException>().having(
            (e) => e.statusCode,
            'status',
            405,
          ),
          errorReply(413, 'PAYLOAD_TOO_LARGE'):
              isA<StorePayloadTooLargeException>(),
          errorReply(415, 'UNSUPPORTED_MEDIA_TYPE'):
              isA<StoreUnsupportedMediaTypeException>(),
          errorReply(
            422,
            'VALIDATION_ERROR',
            details: [
              {'field': 'creditLines.0.qt', 'issue': 'exceedsInvoiced'},
              {'field': 'cbc:ID', 'issue': 'rule-00418'},
            ],
          ): isA<StoreValidationException>()
              .having(
                (e) => e.hasDetail('creditLines.0.qt', 'exceedsInvoiced'),
                'qt',
                isTrue,
              )
              .having((e) => e.details, 'details', hasLength(2)),
          errorReply(
            429,
            'RATE_LIMITED',
            headers: {'retry-after': '3'},
          ): isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            const Duration(seconds: 3),
          ),
          errorReply(503, 'SERVICE_UNAVAILABLE'):
              isA<StoreServiceUnavailableException>(),
          errorReply(500, 'INTERNAL'): isA<StoreServerException>(),
        };
        for (final entry in cases.entries) {
          cloud.requests.clear();
          cloud.reply('POST', notesPath, entry.key);
          Object? caught;
          try {
            await make(client, notes: pNote);
          } on StoreApiException catch (e) {
            caught = e;
          }
          expect(caught, entry.value, reason: '${entry.key.status}');
          final error = caught! as StoreApiException;
          final text = '$error ${error.message}';
          for (final value in [...personal, invoiceId, 'NC-1732701600123-A1']) {
            expect(text, isNot(contains(value)));
          }
          expect(text, isNot(contains(secretKey)));
          expect(cloud.requests, hasLength(1), reason: '${entry.key.status}');
        }
        client.close();
      },
    );

    test('network errors name a route without identifiers', () async {
      const calls = {
        'create': ('POST', '/prefix$notesPath'),
        'read': ('GET', '/prefix$invoicePath'),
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
            await (entry.key == 'create'
                ? short.creditNotes.createCreditNote(
                    timestampId: 'NC-ZZ-1',
                    fromDocumentId: invoiceId,
                    operatorId: operatorId,
                    notes: pNote,
                  )
                : short.creditNotes.getInvoice(invoiceId));
          } on StoreNetworkException catch (e) {
            caught = e;
          }
          expect(caught, isNotNull, reason: entry.key);
          expect(caught!.isTimeout, timeout);
          final text = '$caught ${caught.message} ${caught.causeType}';
          for (final value in [...personal, invoiceId, 'NC-ZZ-1', secretKey]) {
            expect(text, isNot(contains(value)), reason: entry.key);
          }
          expect(
            caught.message,
            startsWith(
              entry.key == 'create'
                  ? 'POST /{id}/v1/store-context/credit-notes'
                  : 'GET /{id}/v1/store-context/invoices/{id}',
            ),
          );
          short.close();
        }
      }
    });
  });
}
