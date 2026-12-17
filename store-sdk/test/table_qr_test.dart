import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:flood_store_sdk/src/table_qr_rule.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

/// The vectors of the backend, read from the monorepo: one source of truth.
/// The test fails (it never skips) if the file is not where the repository has
/// it, so the SDK can never drift from the backend without anybody noticing.
final Map<String, Object?> vectors =
    jsonDecode(
          File(
            '../backend/test/fixtures/table-qr-vectors.json',
          ).readAsStringSync(),
        )
        as Map<String, Object?>;

/// The public test key of the vectors: the 32 bytes 00 01 02 .. 1f.
final Uint8List testSecret = Uint8List.fromList([
  for (var i = 0; i < 32; i++) i,
]);

/// The key of the variable codes: what the cloud gives the till.
final Uint8List testDynamicKey = tableQrDynamicKey(testSecret);
final Uint8List testKid = Uint8List.fromList([
  for (var i = 0; i < 8; i++) 0xa0 + i,
]);

String b64(List<int> bytes) => base64Url.encode(bytes).replaceAll('=', '');

StoreTableQrKey testKey({String baseUrl = 'https://pay.example.com/t'}) =>
    StoreTableQrKey.fromEncoded(
      kid: b64(testKid),
      secret: b64(testDynamicKey),
      baseUrl: baseUrl,
    );

List<Map<String, Object?>> vectorList(String mode) => [
  for (final item in vectors[mode]! as List<Object?>)
    item! as Map<String, Object?>,
];

const root = '/v1/store-context/table-qr';

Reply dynamicReply({int status = 200, Map<String, Object?>? extra}) => Reply(
  status,
  {
    'data': {
      'mode': 'dynamic',
      'keyMissing': false,
      'kid': b64(testKid),
      'secret': b64(testDynamicKey),
      'baseUrl': 'https://pay.example.com/t',
      ...?extra,
    },
  },
  {'x-request-id': 'req-qr'},
);

void main() {
  group('vectors of the backend', () {
    test('the vector file is the one of the backend', () {
      expect(vectorList('dynamic'), hasLength(greaterThanOrEqualTo(6)));
      expect(vectorList('static'), hasLength(greaterThanOrEqualTo(6)));
      expect(vectors['kidHex'], 'a0a1a2a3a4a5a6a7');
    });

    test('K gives a dynamic key of 32 bytes, other than K', () {
      expect(testDynamicKey, hasLength(32));
      expect(b64(testDynamicKey), isNot(b64(testSecret)));
    });

    test('the rule reproduces every dynamic code under its dynamic key', () {
      for (final v in vectorList('dynamic')) {
        expect(
          tableQrCode(
            secret: testDynamicKey,
            kid: testKid,
            mode: 'dynamic',
            tableId: v['tableId']! as String,
            last: v['billId']! as String,
          ),
          v['code'],
          reason: '${v['tableId']} / ${v['billId']}',
        );
      }
    });

    test('the rule reproduces every static code', () {
      for (final v in vectorList('static')) {
        expect(
          tableQrCode(
            secret: testSecret,
            kid: testKid,
            mode: 'static',
            tableId: v['tableId']! as String,
            last: '${v['gen']}',
          ),
          v['code'],
          reason: '${v['tableId']} / ${v['gen']}',
        );
      }
    });

    test(
      'the public key gives every dynamic code of a table that may have one',
      () {
        final key = testKey();
        var checked = 0;
        for (final v in vectorList('dynamic')) {
          final tableId = v['tableId']! as String;
          if (tableId == 'Tavolo_\u00e8-9') {
            expect(
              () => key.dynamicCode(tableId: tableId, billId: '42'),
              throwsA(isA<StoreTableQrInputException>()),
            );
            continue;
          }
          expect(
            key.dynamicCode(tableId: tableId, billId: v['billId']! as String),
            v['code'],
          );
          expect(
            key.dynamicUrl(tableId: tableId, billId: v['billId']! as String),
            'https://pay.example.com/t/${v['code']}',
          );
          expect(
            key.verifyDynamicCode(
              code: v['code']! as String,
              tableId: tableId,
              billId: v['billId']! as String,
            ),
            isTrue,
          );
          checked++;
        }
        // `Tavolo_è-9` is not a table id the cloud makes codes for: only the
        // rule (crypto) reproduces it, above.
        expect(checked, vectorList('dynamic').length - 1);
      },
    );

    test('a code is 34 characters and never padded', () {
      final code = testKey().dynamicCode(tableId: 't1', billId: '1');
      expect(code, hasLength(tableQrCodeLength));
      expect(code, isNot(contains('=')));
      expect(code, startsWith('AaChoqOkpaan'));
    });
  });

  group('enc', () {
    test('writes the length of the UTF-8 and no separator', () {
      expect(tableQrEnc(['ab', 'c']), [0, 2, 0x61, 0x62, 0, 1, 0x63]);
      expect(tableQrEnc(['']), [0, 0]);
      expect(tableQrEnc(['è']), [0, 2, 0xc3, 0xa8]);
    });

    test('a field is at most 65535 bytes of UTF-8', () {
      expect(tableQrEnc(['a' * 65535]), hasLength(65537));
      expect(
        () => tableQrEnc(['a' * 65536]),
        throwsA(isA<TableQrFieldTooLong>()),
      );
      // 32768 two-byte characters are 65536 bytes.
      expect(
        () => tableQrEnc(['è' * 32768]),
        throwsA(isA<TableQrFieldTooLong>()),
      );
      expect(const TableQrFieldTooLong().toString(), 'TableQrFieldTooLong');
    });
  });

  group('the key', () {
    test('rejects what is not a key, without quoting it', () {
      void bad({String? kid, String? secret, String baseUrl = 'https://x.io'}) {
        expect(
          () => StoreTableQrKey.fromEncoded(
            kid: kid ?? b64(testKid),
            secret: secret ?? b64(testDynamicKey),
            baseUrl: baseUrl,
          ),
          throwsA(
            isA<FormatException>().having(
              (e) => e.message,
              'message',
              allOf(
                isNot(contains(secret ?? 'zz')),
                isNot(contains(b64(testDynamicKey))),
              ),
            ),
          ),
        );
      }

      bad(kid: 'not base64!');
      bad(kid: b64(Uint8List(7)));
      bad(secret: 'not base64!');
      bad(secret: b64(Uint8List(31)));
      bad(secret: '${b64(testDynamicKey)}=');
      // The last character of 32 bytes carries spare bits: not canonical.
      bad(secret: '${b64(testDynamicKey).substring(0, 42)}B');
      bad(secret: 'A');
      bad(baseUrl: 'not a url');
      bad(baseUrl: '/relative');
      bad(baseUrl: 'ftp://x.io');
      bad(baseUrl: 'http://x.io');
      bad(baseUrl: 'https://x.io/t?a=1');
      bad(baseUrl: 'https://x.io/t#f');
      bad(baseUrl: 'https://user:pw@x.io/t');
      bad(baseUrl: 'https://');
    });

    test('drops the trailing slashes of the base URL', () {
      final key = testKey(baseUrl: 'https://pay.example.com/t//');
      expect(key.baseUrl, 'https://pay.example.com/t');
      expect(
        key.dynamicUrl(tableId: 't1', billId: '1700000000000'),
        'https://pay.example.com/t/AaChoqOkpaanmCmh4qE90NMCQmgm21cDJA',
      );
      expect(key.kid, 'oKGio6Slpqc');
    });

    test('never shows the secret and exports it only on request', () {
      final key = testKey();
      final secret = b64(testDynamicKey);
      expect(key.exportSecret(), secret);
      expect(key.toString(), isNot(contains(secret)));
      expect(key.toString(), contains('oKGio6Slpqc'));
      expect(key.toString(), contains('hidden'));
      expect(StoreTableQrDynamic(key).toString(), isNot(contains(secret)));
      expect(
        StoreTableQrKeyResult(key: key, created: true).toString(),
        isNot(contains(secret)),
      );
    });

    test('wipe erases the secret and the key stops working', () {
      final key = testKey();
      expect(key.isWiped, isFalse);
      key.wipe();
      expect(key.isWiped, isTrue);
      expect(key.wipe, returnsNormally);
      expect(key.exportSecret, throwsStateError);
      expect(
        () => key.dynamicCode(tableId: 't1', billId: '1'),
        throwsStateError,
      );
    });

    test('shows no code for what the cloud would not recognize', () {
      final key = testKey();
      void refuses(String tableId, String billId, StoreTableQrProblem p) {
        expect(
          () => key.dynamicCode(tableId: tableId, billId: billId),
          throwsA(
            isA<StoreTableQrInputException>()
                .having((e) => e.problem, 'problem', p)
                .having(
                  (e) => e.toString(),
                  'text',
                  allOf(
                    contains(p.name),
                    billId.isEmpty ? anything : isNot(contains(billId)),
                  ),
                ),
          ),
        );
      }

      refuses('', '1', StoreTableQrProblem.tableIdInvalid);
      refuses('Tavolo_è', '1', StoreTableQrProblem.tableIdInvalid);
      refuses('a' * 65, '1', StoreTableQrProblem.tableIdInvalid);
      refuses('t 1', '1', StoreTableQrProblem.tableIdInvalid);
      refuses('t1-2', '1', StoreTableQrProblem.subTable);
      refuses('t1-123', '1', StoreTableQrProblem.subTable);
      refuses('t1', '', StoreTableQrProblem.billIdInvalid);
      refuses('t1', 'a' * 65, StoreTableQrProblem.billIdInvalid);
      refuses('t1', 'a.b', StoreTableQrProblem.billIdInvalid);
      refuses('t1', 'a/b', StoreTableQrProblem.billIdInvalid);
      // The limits themselves are fine.
      expect(
        key.dynamicCode(tableId: 'a' * 64, billId: 'b' * 64),
        hasLength(34),
      );
      expect(key.dynamicCode(tableId: 't1-1234', billId: '1'), hasLength(34));
    });

    test('verifies a code, and refuses another bill, table or length', () {
      final key = testKey();
      const code = 'AaChoqOkpaanmCmh4qE90NMCQmgm21cDJA';
      bool ok(String c, {String table = 't1', String bill = '1700000000000'}) =>
          key.verifyDynamicCode(code: c, tableId: table, billId: bill);
      expect(ok(code), isTrue);
      expect(ok(code, bill: '1700000000001'), isFalse);
      expect(ok(code, table: 't2'), isFalse);
      expect(ok('${code}A'), isFalse);
      expect(ok('${code.substring(0, 33)}B'), isFalse);
    });
  });

  group('client', () {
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

    test('reads the key in dynamic mode', () async {
      cloud.reply('GET', root, dynamicReply());
      final state = await client.tableQr.read();
      final dynamicState = state as StoreTableQrDynamic;
      expect(
        dynamicState.key.dynamicCode(tableId: 't1', billId: '1700000000000'),
        'AaChoqOkpaanmCmh4qE90NMCQmgm21cDJA',
      );
      final request = cloud.requests.single;
      expect(request.query, isEmpty);
      expect(request.headers['authorization'], startsWith('Bearer fc_sk_'));
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
    });

    test(
      'reads a dynamic place without a key: a read never makes one',
      () async {
        cloud.reply(
          'GET',
          root,
          Reply(200, {
            'data': {
              'mode': 'dynamic',
              'keyMissing': true,
              'baseUrl': 'https://pay.example.com/t',
            },
          }),
        );
        final state = await client.tableQr.read() as StoreTableQrKeyMissing;
        expect(state.baseUrl, 'https://pay.example.com/t');
        expect(state.toString(), 'StoreTableQrKeyMissing()');
        expect(cloud.seen('POST', '$root/key'), isEmpty);
      },
    );

    test('reads off', () async {
      cloud.reply(
        'GET',
        root,
        Reply(200, {
          'data': {'mode': 'off'},
        }),
      );
      final state = await client.tableQr.read();
      expect(state, isA<StoreTableQrOff>());
      expect(state.toString(), 'StoreTableQrOff()');
    });

    test('reads a page of the static mode', () async {
      cloud.reply(
        'GET',
        root,
        Reply(200, {
          'data': {
            'mode': 'static',
            'keyMissing': false,
            'baseUrl': 'https://pay.example.com/t',
            'tables': [
              {
                'roomId': 'r1',
                'roomName': 'Sala',
                'tableId': 't1',
                'tableName': 'Tavolo 1',
                'url':
                    'https://pay.example.com/t/AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA',
              },
              {
                'roomId': 'r1',
                'roomName': 'Sala',
                'tableId': 't2',
                'tableName': 'Tavolo 2',
                'url': null,
              },
            ],
          },
          'page': {'limit': 50, 'next': '50'},
        }),
      );
      final state =
          await client.tableQr.read(roomId: 'r1', limit: 50, cursor: '10')
              as StoreTableQrStatic;
      expect(state.keyMissing, isFalse);
      expect(state.baseUrl, 'https://pay.example.com/t');
      expect(state.page.next, '50');
      expect(state.tables.map((t) => t.tableId), ['t1', 't2']);
      expect(
        state.tables.first.url,
        endsWith('AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA'),
      );
      expect(state.tables.first.roomName, 'Sala');
      expect(state.tables.first.tableName, 'Tavolo 1');
      expect(state.tables.first.roomId, 'r1');
      expect(state.tables.last.url, isNull);
      expect(state.toString(), 'StoreTableQrStatic(tables: 2)');
      expect(cloud.requests.single.query, {
        'roomId': 'r1',
        'limit': '50',
        'cursor': '10',
      });
    });

    test('checks the limit before the request', () {
      expect(() => client.tableQr.read(limit: 0), throwsArgumentError);
      expect(() => client.tableQr.read(limit: 201), throwsArgumentError);
      expect(cloud.requests, isEmpty);
    });

    test(
      'a static page without paging, or an unknown mode, is unexpected',
      () async {
        cloud.reply(
          'GET',
          root,
          Reply(200, {
            'data': {
              'mode': 'static',
              'keyMissing': true,
              'baseUrl': 'https://pay.example.com/t',
              'tables': <Object?>[],
            },
          }),
        );
        await expectLater(
          client.tableQr.read(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        cloud.reply(
          'GET',
          root,
          Reply(200, {
            'data': {'mode': 'other'},
          }),
        );
        await expectLater(
          client.tableQr.read(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      },
    );

    test('a malformed key in the answer never quotes the secret', () async {
      final secret = b64(Uint8List(31));
      cloud.reply('GET', root, dynamicReply(extra: {'secret': secret}));
      await expectLater(
        client.tableQr.read(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => '${e.message} $e',
            'text',
            isNot(contains(secret)),
          ),
        ),
      );
    });

    test('createKey: 201 when made, 200 when it was there', () async {
      cloud.script('POST', '$root/key', [
        dynamicReply(status: 201),
      ], dynamicReply());
      final made = await client.tableQr.createKey();
      expect(made.created, isTrue);
      expect(made.key.kid, 'oKGio6Slpqc');
      final again = await client.tableQr.createKey();
      expect(again.created, isFalse);
      expect(again.key.exportSecret(), made.key.exportSecret());
      final request = cloud.requests.first;
      expect(request.method, 'POST');
      expect(request.body, isEmpty);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.headers.containsKey('x-operator-id'), isFalse);
    });

    test(
      'createKey: another mode is a conflict, an answer without key is unexpected',
      () async {
        cloud.reply(
          'POST',
          '$root/key',
          errorReply(
            409,
            'CONFLICT',
            details: [
              {'field': 'mode', 'issue': 'incorrect'},
            ],
          ),
        );
        await expectLater(
          client.tableQr.createKey(),
          throwsA(
            isA<StoreConflictException>().having(
              (e) => e.hasDetail('mode', 'incorrect'),
              'mode incorrect',
              isTrue,
            ),
          ),
        );
        cloud.reply(
          'POST',
          '$root/key',
          Reply(200, {
            'data': {'mode': 'off'},
          }),
        );
        await expectLater(
          client.tableQr.createKey(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      },
    );

    test('errors are typed and the calls are not retried', () async {
      cloud.reply('GET', root, errorReply(401, 'UNAUTHENTICATED'));
      await expectLater(
        client.tableQr.read(),
        throwsA(isA<StoreUnauthenticatedException>()),
      );
      cloud.reply('GET', root, errorReply(403, 'STORE_DISABLED'));
      await expectLater(
        client.tableQr.read(),
        throwsA(isA<StoreDisabledException>()),
      );
      expect(cloud.requests, hasLength(2));
    });

    test('a network failure names the route and nothing else', () async {
      final unreachable = StoreClient(
        baseUri: Uri.parse('http://127.0.0.1:1'),
        keyProvider: () async => secretKey,
        timeout: const Duration(seconds: 2),
      );
      addTearDown(unreachable.close);
      await expectLater(
        unreachable.tableQr.createKey(),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            contains('/v1/store-context/table-qr/key'),
          ),
        ),
      );
    });
  });
}
