import 'dart:convert';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const userId = '665f00000000000000000001';
const closureId = '665f000000000000000000c1';
const shiftRecordId = '665f000000000000000000c2';
const workRecordId = '665f000000000000000000c3';
const closuresPath = '/v1/store-context/closures';
const shiftsPath = '/v1/store-context/shifts';
const workshiftsPath = '/v1/store-context/workshifts';

// Obviously fake personal values: none may reach a toString or a message.
const pName = 'Turno-zorblax';
const pAmount = 987654.32;
const personal = [pName, '987654', userId];

Map<String, Object?> closureBody({String key = 'CL-1732701600123-A1'}) => {
  'timestampId': key,
  'date': '2026-12-04T22:00:00.000Z',
  'userId': userId,
  'amount': 1520.5,
  'receiptsNumber': 42,
  'taxDetails': <Object?>[
    {'value': 22, 'natura': '', 'tax': 10, 'taxable': 45.5},
  ],
  'groupId': 'dropped-by-the-cloud',
};

Map<String, Object?> closureJson() => {
  'id': closureId,
  'date': '2026-12-04T22:00:00.000Z',
  'amount': pAmount,
  'operator': {'id': userId, 'name': pName},
  'futureField': {
    'x': [1],
  },
};

Map<String, Object?> shiftBody({String? id, Object? end, bool? closed}) => {
  'id': ?id,
  'start': '2026-12-04T08:00:00.000Z',
  'end': ?end,
  'closed': ?closed,
  'userId': userId,
  'startCashFound': 100,
  'cashDetails': {'50': 2, '0.5': 3},
  'details': [
    {'date': '2026-12-04T09:00:00.000Z', 'type': 'entry', 'value': 5},
  ],
};

Map<String, Object?> shiftJson({bool closed = false}) => {
  'id': shiftRecordId,
  'start': '2026-12-04T08:00:00.000Z',
  'end': closed ? '2026-12-04T16:00:00.000Z' : null,
  'closed': closed,
  'movementsCount': 3,
  'cashCounted': pAmount,
  'futureField': [
    {'x': 1},
  ],
};

Map<String, Object?> workshiftJson({bool open = true}) => {
  'id': workRecordId,
  'start': '2026-12-04T08:00:00.000Z',
  'end': open ? null : '2026-12-04T16:00:00.000Z',
  'open': open,
  'name': pName,
  'durationMinutes': null,
  'futureField': 1,
};

void main() {
  late FakeCloud cloud;

  setUp(() async => cloud = await FakeCloud.start());
  tearDown(() async => cloud.close());

  StoreClient clientFor() => StoreClient(
    baseUri: cloud.baseUri,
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
          allOf(
            contains(name),
            isNot(contains(pName)),
            isNot(contains(userId)),
          ),
        ),
      ),
    );
    expect(cloud.requests.length, before, reason: 'no request is sent');
  }

  void sentLike(Recorded request, String method, String path) {
    expect(request.method, method);
    expect(request.path, path);
    expect(request.headers['authorization'], 'Bearer $secretKey');
    expect(request.headers.containsKey('x-operator-id'), isFalse);
    expect(request.headers.containsKey('idempotency-key'), isFalse);
    expect(request.headers.containsKey('if-match'), isFalse);
    expect(request.headers['content-type'], contains('application/json'));
  }

  group('models', () {
    test('a closure, a shift and a work shift are read tolerantly', () {
      final closure = StoreClosure.fromJson(closureJson());
      expect(closure.id, closureId);
      expect(closure.date, DateTime.utc(2026, 12, 4, 22));
      expect(closure.amount, pAmount);
      expect((closure.raw['futureField']! as Map)['x'], [1]);
      expect(() => closure.raw['id'] = 'x', throwsUnsupportedError);
      final nested = (closure.raw['futureField']! as Map)['x']! as List;
      expect(() => nested.add(2), throwsUnsupportedError);

      final shift = StoreShift.fromJson(shiftJson(closed: true));
      expect(shift.id, shiftRecordId);
      expect(shift.start, DateTime.utc(2026, 12, 4, 8));
      expect(shift.end, DateTime.utc(2026, 12, 4, 16));
      expect(shift.closed, isTrue);
      expect(shift.movementsCount, 3);
      expect(() => shift.raw['id'] = 'x', throwsUnsupportedError);
      expect(
        () => (shift.raw['futureField']! as List).add(1),
        throwsUnsupportedError,
      );

      final work = StoreWorkshift.fromJson(workshiftJson());
      expect(work.id, workRecordId);
      expect(work.end, isNull);
      expect(work.open, isTrue);
      expect(work.name, pName);
      expect(() => work.raw['id'] = 'x', throwsUnsupportedError);
    });

    test('an entry with only an id is read with neutral values', () {
      final closure = StoreClosure.fromJson({'id': closureId});
      expect(closure.date, isNull);
      expect(closure.amount, 0);
      final shift = StoreShift.fromJson({'id': shiftRecordId});
      expect(shift.start, isNull);
      expect(shift.end, isNull);
      expect(shift.closed, isFalse);
      expect(shift.movementsCount, 0);
      final work = StoreWorkshift.fromJson({'id': workRecordId});
      expect(work.open, isFalse);
      expect(work.name, isNull);
    });

    test('a missing id is a format error', () {
      expect(() => StoreClosure.fromJson({}), throwsFormatException);
      expect(() => StoreShift.fromJson({}), throwsFormatException);
      expect(() => StoreWorkshift.fromJson({}), throwsFormatException);
    });

    test('toString shows identifiers, flags and counts only', () {
      final closure = StoreClosure.fromJson(closureJson());
      final shift = StoreShift.fromJson(shiftJson(closed: true));
      final work = StoreWorkshift.fromJson(workshiftJson());
      final text = [
        closure,
        shift,
        work,
        StoreClosureResult(created: true, closure: closure),
        StoreShiftResult(created: false, shift: shift),
        StoreWorkshiftResult(created: true, workshift: work),
      ].map((e) => e.toString()).join(' | ');
      expect(text, contains(closureId));
      expect(text, contains('closed: true'));
      expect(text, contains('movements: 3'));
      expect(text, contains('open: true'));
      expect(text, contains('created: false'));
      for (final value in [...personal, '2026', '1520']) {
        expect(text, isNot(contains(value)), reason: value);
      }
    });

    test('a result tells created from existed', () {
      final closure = StoreClosure.fromJson(closureJson());
      final shift = StoreShift.fromJson(shiftJson());
      final work = StoreWorkshift.fromJson(workshiftJson());
      expect(
        StoreClosureResult(created: true, closure: closure).existed,
        isFalse,
      );
      expect(
        StoreClosureResult(created: false, closure: closure).existed,
        isTrue,
      );
      expect(StoreShiftResult(created: true, shift: shift).existed, isFalse);
      expect(StoreShiftResult(created: false, shift: shift).existed, isTrue);
      expect(
        StoreWorkshiftResult(created: true, workshift: work).existed,
        isFalse,
      );
      expect(
        StoreWorkshiftResult(created: false, workshift: work).existed,
        isTrue,
      );
    });
  });

  group('createClosure', () {
    test('POSTs the body and tells 201 from 200', () async {
      final client = clientFor();
      expect(identical(client.cashDesk, client.cashDesk), isTrue);
      cloud.reply('POST', closuresPath, ok(closureJson(), status: 201));
      final first = await client.cashDesk.createClosure(closureBody());
      expect(first.created, isTrue);
      expect(first.closure.id, closureId);
      expect(first.closure.amount, pAmount);
      sentLike(cloud.requests.single, 'POST', closuresPath);
      expect(cloud.requests.single.json, closureBody());
      cloud.reply('POST', closuresPath, ok(closureJson()));
      final again = await client.cashDesk.createClosure(closureBody());
      expect(again.created, isFalse);
      expect(again.existed, isTrue);
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('dates at any depth are sent at the millisecond, in UTC', () async {
      cloud.reply('POST', closuresPath, ok(closureJson(), status: 201));
      final client = clientFor();
      final body = closureBody()
        ..['date'] = DateTime.utc(2026, 12, 4, 22, 0, 0, 123, 456)
        ..['extra'] = {
          'when': [DateTime(2026, 12, 4, 23, 59, 59, 999, 999)],
        };
      await client.cashDesk.createClosure(body);
      final sent = cloud.requests.single.json! as Map<String, Object?>;
      expect(sent['date'], '2026-12-04T22:00:00.123Z');
      final when = ((sent['extra']! as Map)['when']! as List).single! as String;
      expect(when, matches(RegExp(r'^2026-12-0[45]T\d\d:59:59\.999Z$')));
      client.close();
    });

    test('the map of the caller is not changed and the copy is sent', () async {
      cloud.reply('POST', closuresPath, ok(closureJson(), status: 201));
      final client = clientFor();
      final date = DateTime.utc(2026, 12, 4, 22);
      final body = closureBody()..['date'] = date;
      final taxes = body['taxDetails']! as List;
      final future = client.cashDesk.createClosure(body);
      // Changed after the call: the request is what was checked.
      body['amount'] = 'not a number';
      taxes.add('x');
      await future;
      expect(body['date'], same(date));
      expect(taxes, hasLength(2));
      final sent = cloud.requests.single.json! as Map<String, Object?>;
      expect(sent['amount'], 1520.5);
      expect((sent['taxDetails']! as List), hasLength(1));
      client.close();
    });

    test('values without the right shape send nothing', () async {
      final client = clientFor();
      Future<Object?> create(Map<String, Object?> body) =>
          client.cashDesk.createClosure(body);
      for (final key in ['', '.', '..', '...', 'a b', 'ààà', 'a/b', 'x' * 65]) {
        await rejected(() => create(closureBody(key: key)), 'timestampId');
      }
      await rejected(
        () => create(closureBody()..['timestampId'] = 7),
        'timestampId',
      );
      await rejected(
        () => create(closureBody()..remove('timestampId')),
        'timestampId',
      );
      await rejected(() => create(closureBody()..remove('date')), 'date');
      await rejected(() => create(closureBody()..['date'] = ''), 'date');
      await rejected(() => create(closureBody()..['date'] = 5), 'date');
      for (final bad in <Object?>[
        'abc',
        '',
        null,
        12,
        userId.toUpperCase().replaceAll('0', 'G'),
      ]) {
        await rejected(() => create(closureBody()..['userId'] = bad), 'userId');
      }
      await rejected(() => create(closureBody()..remove('userId')), 'userId');
      for (final bad in <Object?>['10', null, true]) {
        await rejected(() => create(closureBody()..['amount'] = bad), 'amount');
      }
      await rejected(() => create(closureBody()..remove('amount')), 'amount');
      for (final bad in <Object?>[
        double.nan,
        double.infinity,
        -double.infinity,
      ]) {
        await rejected(() => create(closureBody()..['amount'] = bad), 'body');
        await rejected(
          () => create(closureBody()..['receiptsTotal'] = bad),
          'body',
        );
      }
      await rejected(() => create(closureBody()..['x'] = Object()), 'body');
      await rejected(() => create(closureBody()..['x'] = {1: 2}), 'body');
      final loop = <String, Object?>{};
      loop['self'] = loop;
      await rejected(() => create(closureBody()..['x'] = loop), 'body');
      await rejected(() => create(closureBody()..['x'] = 'z' * 262144), 'body');
      client.close();
    });

    test('the limits themselves are accepted', () async {
      cloud.reply('POST', closuresPath, ok(closureJson(), status: 201));
      final client = clientFor();
      for (final key in ['a' * 64, '.a', 'a.', 'A-b_c:d.e', '1.2', '-']) {
        await client.cashDesk.createClosure(closureBody(key: key));
      }
      // As large as the cloud takes: 262,144 bytes of JSON.
      final body = closureBody();
      final base = utf8.encode(jsonEncode(body)).length;
      body['pad'] = 'z' * (262144 - base - ',"pad":""'.length);
      expect(utf8.encode(jsonEncode(body)).length, 262144);
      await client.cashDesk.createClosure(body);
      expect(cloud.requests, hasLength(7));
      client.close();
    });

    test('409 reused is told from the other conflicts', () async {
      final client = clientFor();
      cloud.reply(
        'POST',
        closuresPath,
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'timestampId', 'issue': 'reused'},
          ],
        ),
      );
      await expectLater(
        client.cashDesk.createClosure(closureBody()),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isTimestampIdReused, 'reused', isTrue)
              .having((e) => e.isRecordImmutable, 'immutable', isFalse)
              .having((e) => e.requestId, 'requestId', 'req-409'),
        ),
      );
      cloud.reply('POST', closuresPath, errorReply(409, 'CONFLICT'));
      await expectLater(
        client.cashDesk.createClosure(closureBody()),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isTimestampIdReused,
            'reused',
            isFalse,
          ),
        ),
      );
      client.close();
    });

    test('a status or a body that is not a closure is unexpected', () async {
      final client = clientFor();
      cloud.reply('POST', closuresPath, const Reply(204));
      await expectLater(
        client.cashDesk.createClosure(closureBody()),
        throwsA(
          isA<StoreUnexpectedResponseException>()
              .having((e) => e.statusCode, 'status', 204)
              .having((e) => e.message, 'message', isNot(contains(userId))),
        ),
      );
      for (final data in <Object?>[
        'text',
        {'amount': 1},
      ]) {
        cloud.reply('POST', closuresPath, ok(data, status: 201));
        await expectLater(
          client.cashDesk.createClosure(closureBody()),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      client.close();
    });
  });

  group('saveShift', () {
    test('PUTs to the shift path and tells 201 from 200', () async {
      final client = clientFor();
      cloud.reply('PUT', '$shiftsPath/sh-1', ok(shiftJson(), status: 201));
      final first = await client.cashDesk.saveShift('sh-1', shiftBody());
      expect(first.created, isTrue);
      expect(first.shift.id, shiftRecordId);
      expect(first.shift.closed, isFalse);
      sentLike(cloud.requests.single, 'PUT', '$shiftsPath/sh-1');
      expect(cloud.requests.single.json, shiftBody());
      cloud.reply('PUT', '$shiftsPath/sh-1', ok(shiftJson(closed: true)));
      final closed = await client.cashDesk.saveShift(
        'sh-1',
        shiftBody(id: 'sh-1', end: DateTime.utc(2026, 12, 4, 16), closed: true),
      );
      expect(closed.created, isFalse);
      expect(closed.existed, isTrue);
      expect(closed.shift.closed, isTrue);
      final sent = cloud.requests.last.json! as Map<String, Object?>;
      expect(sent['id'], 'sh-1');
      expect(sent['end'], '2026-12-04T16:00:00.000Z');
      expect(sent['closed'], isTrue);
      client.close();
    });

    test('a key with a colon and dots reaches the path as it is', () async {
      cloud.reply('PUT', '$shiftsPath/A-b_c:d.e', ok(shiftJson()));
      final client = clientFor();
      await client.cashDesk.saveShift('A-b_c:d.e', shiftBody(id: 'A-b_c:d.e'));
      expect(cloud.requests.single.path, '$shiftsPath/A-b_c:d.e');
      client.close();
    });

    test('values without the right shape send nothing', () async {
      final client = clientFor();
      Future<Object?> save(String key, Map<String, Object?> body) =>
          client.cashDesk.saveShift(key, body);
      for (final key in [
        '',
        '.',
        '..',
        '....',
        'a b',
        'a/b',
        'x' * 65,
        '%2e',
      ]) {
        await rejected(() => save(key, shiftBody()), 'shiftId');
      }
      await rejected(() => save('sh', shiftBody()..remove('start')), 'start');
      await rejected(() => save('sh', shiftBody()..['start'] = 3), 'start');
      await rejected(() => save('sh', shiftBody()..['start'] = ''), 'start');
      await rejected(() => save('sh', shiftBody()..remove('userId')), 'userId');
      await rejected(() => save('sh', shiftBody()..['userId'] = 'x'), 'userId');
      await rejected(() => save('sh', shiftBody(id: 'other')), 'id');
      await rejected(() => save('sh', shiftBody()..['id'] = 5), 'id');
      await rejected(
        () => save('sh', shiftBody()..['cashFound'] = double.nan),
        'body',
      );
      await rejected(
        () => save('sh', shiftBody()..['x'] = 'z' * 262144),
        'body',
      );
      client.close();
    });

    test('an id that is null or the same as the path is accepted', () async {
      cloud.reply('PUT', '$shiftsPath/sh', ok(shiftJson()));
      final client = clientFor();
      await client.cashDesk.saveShift('sh', shiftBody()..['id'] = null);
      await client.cashDesk.saveShift('sh', shiftBody(id: 'sh'));
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('409 immutable is told from the other conflicts', () async {
      final client = clientFor();
      cloud.reply(
        'PUT',
        '$shiftsPath/sh',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'closed', 'issue': 'immutable'},
          ],
        ),
      );
      await expectLater(
        client.cashDesk.saveShift('sh', shiftBody()),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isRecordImmutable, 'immutable', isTrue)
              .having((e) => e.isTimestampIdReused, 'reused', isFalse),
        ),
      );
      cloud.reply('PUT', '$shiftsPath/sh', errorReply(409, 'CONFLICT'));
      await expectLater(
        client.cashDesk.saveShift('sh', shiftBody()),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isRecordImmutable,
            'immutable',
            isFalse,
          ),
        ),
      );
      client.close();
    });

    test('a status or a body that is not a shift is unexpected', () async {
      final client = clientFor();
      cloud.reply('PUT', '$shiftsPath/sh', const Reply(204));
      await expectLater(
        client.cashDesk.saveShift('sh', shiftBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply('PUT', '$shiftsPath/sh', ok({'start': 'x'}, status: 201));
      await expectLater(
        client.cashDesk.saveShift('sh', shiftBody()),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('saveWorkshift', () {
    test('PUTs to the work shift path and tells 201 from 200', () async {
      final client = clientFor();
      cloud.reply(
        'PUT',
        '$workshiftsPath/ws-1',
        ok(workshiftJson(), status: 201),
      );
      final first = await client.cashDesk.saveWorkshift('ws-1', {
        'start': DateTime.utc(2026, 12, 4, 8),
        'end': null,
        'name': pName,
      });
      expect(first.created, isTrue);
      expect(first.workshift.open, isTrue);
      expect(first.workshift.name, pName);
      sentLike(cloud.requests.single, 'PUT', '$workshiftsPath/ws-1');
      expect(cloud.requests.single.json, {
        'start': '2026-12-04T08:00:00.000Z',
        'end': null,
        'name': pName,
      });
      cloud.reply(
        'PUT',
        '$workshiftsPath/ws-1',
        ok(workshiftJson(open: false)),
      );
      final ended = await client.cashDesk.saveWorkshift('ws-1', {
        'id': 'ws-1',
        'start': '2026-12-04T08:00:00.000Z',
        'end': '2026-12-04T16:00:00.000Z',
      });
      expect(ended.existed, isTrue);
      expect(ended.workshift.open, isFalse);
      client.close();
    });

    test('a work shift needs no operator, only a start', () async {
      cloud.reply(
        'PUT',
        '$workshiftsPath/ws',
        ok(workshiftJson(), status: 201),
      );
      final client = clientFor();
      await client.cashDesk.saveWorkshift('ws', {'start': '2026-12-04'});
      expect(cloud.requests, hasLength(1));
      client.close();
    });

    test('values without the right shape send nothing', () async {
      final client = clientFor();
      final good = {'start': '2026-12-04T08:00:00.000Z'};
      for (final key in ['', '.', '..', 'a b', 'a/b', 'x' * 65]) {
        await rejected(
          () => client.cashDesk.saveWorkshift(key, good),
          'workshiftId',
        );
      }
      await rejected(() => client.cashDesk.saveWorkshift('ws', {}), 'start');
      await rejected(
        () => client.cashDesk.saveWorkshift('ws', {'start': 1}),
        'start',
      );
      await rejected(
        () => client.cashDesk.saveWorkshift('ws', {...good, 'id': 'other'}),
        'id',
      );
      await rejected(
        () => client.cashDesk.saveWorkshift('ws', {...good, 'x': Object()}),
        'body',
      );
      client.close();
    });

    test('409 end immutable is the same helper as a closed shift', () async {
      final client = clientFor();
      cloud.reply(
        'PUT',
        '$workshiftsPath/ws',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'end', 'issue': 'immutable'},
          ],
        ),
      );
      await expectLater(
        client.cashDesk.saveWorkshift('ws', {'start': '2026-12-04'}),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isRecordImmutable,
            'immutable',
            isTrue,
          ),
        ),
      );
      client.close();
    });

    test('a status or a body that is not a work shift is unexpected', () async {
      final client = clientFor();
      cloud.reply('PUT', '$workshiftsPath/ws', const Reply(202));
      await expectLater(
        client.cashDesk.saveWorkshift('ws', {'start': '2026-12-04'}),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply('PUT', '$workshiftsPath/ws', ok([1], status: 201));
      await expectLater(
        client.cashDesk.saveWorkshift('ws', {'start': '2026-12-04'}),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('errors of the cloud', () {
    test('every call maps them to their types and never retries', () async {
      final calls =
          <String, (String, String, Future<Object?> Function(StoreClient))>{
            'closure': (
              'POST',
              closuresPath,
              (c) => c.cashDesk.createClosure(closureBody()),
            ),
            'shift': (
              'PUT',
              '$shiftsPath/sh',
              (c) => c.cashDesk.saveShift('sh', shiftBody()),
            ),
            'workshift': (
              'PUT',
              '$workshiftsPath/ws',
              (c) => c.cashDesk.saveWorkshift('ws', {'start': '2026-12-04'}),
            ),
          };
      final cases = <Reply, Matcher>{
        errorReply(401, 'UNAUTHENTICATED'):
            isA<StoreUnauthenticatedException>(),
        errorReply(403, 'STORE_DISABLED'): isA<StoreDisabledException>(),
        errorReply(403, 'FORBIDDEN'): isA<StoreForbiddenException>(),
        errorReply(
          405,
          'METHOD_NOT_ALLOWED',
          headers: {'allow': 'PUT'},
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
            {'field': 'end', 'issue': 'incorrect'},
          ],
        ): isA<StoreValidationException>().having(
          (e) => e.hasDetail('end', 'incorrect'),
          'detail',
          isTrue,
        ),
        errorReply(
          429,
          'RATE_LIMITED',
          headers: {'retry-after': '4'},
        ): isA<StoreRateLimitedException>().having(
          (e) => e.retryAfter,
          'retryAfter',
          const Duration(seconds: 4),
        ),
        errorReply(503, 'SERVICE_UNAVAILABLE'):
            isA<StoreServiceUnavailableException>(),
        errorReply(500, 'INTERNAL'): isA<StoreServerException>(),
      };
      final client = clientFor();
      for (final call in calls.entries) {
        final (method, path, run) = call.value;
        for (final entry in cases.entries) {
          cloud.requests.clear();
          cloud.reply(method, path, entry.key);
          Object? caught;
          try {
            await run(client);
          } on StoreApiException catch (e) {
            caught = e;
          }
          expect(
            caught,
            entry.value,
            reason: '${call.key} ${entry.key.status}',
          );
          final error = caught! as StoreApiException;
          final text = '$error ${error.message}';
          for (final value in [...personal, secretKey, 'sh', 'ws']) {
            expect(text, isNot(contains(value)), reason: call.key);
          }
          expect(cloud.requests, hasLength(1), reason: call.key);
        }
      }
      client.close();
    });

    test('network errors name a route without identifiers', () async {
      const calls = {
        'closure': ('POST', '/prefix$closuresPath'),
        'shift': ('PUT', '/prefix$shiftsPath/sh-9'),
        'workshift': ('PUT', '/prefix$workshiftsPath/ws-9'),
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
            await switch (entry.key) {
              'closure' => short.cashDesk.createClosure(closureBody()),
              'shift' => short.cashDesk.saveShift('sh-9', shiftBody()),
              _ => short.cashDesk.saveWorkshift('ws-9', {
                'start': '2026-12-04',
              }),
            };
          } on StoreNetworkException catch (e) {
            caught = e;
          }
          expect(caught, isNotNull, reason: entry.key);
          expect(caught!.isTimeout, timeout);
          final text = '$caught ${caught.message} ${caught.causeType}';
          for (final value in [
            ...personal,
            'sh-9',
            'ws-9',
            'CL-1732701600123-A1',
            secretKey,
          ]) {
            expect(text, isNot(contains(value)), reason: entry.key);
          }
          expect(
            caught.message,
            startsWith(switch (entry.key) {
              'closure' => 'POST /{id}/v1/store-context/closures',
              'shift' => 'PUT /{id}/v1/store-context/shifts/{id}',
              _ => 'PUT /{id}/v1/store-context/workshifts/{id}',
            }),
          );
          expect(
            cloud.seen(method, path),
            hasLength(1),
            reason: 'never retried',
          );
          cloud.requests.clear();
          short.close();
        }
      }
    });
  });
}
