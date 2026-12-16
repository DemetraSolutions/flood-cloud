import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

/// Size at which the client stops reading an error or 304 body.
const maxErrorBytes = 64 * 1024;

/// Values of the credentials in the fixtures, built at run time.
final groupKey = 'gk-${'a' * 8}-integration';
final legacyKey = 'gk-${'b' * 8}-legacy';
final deviceSecret = 'dv-${'c' * 8}-device';
final stripeSecret = 'st-${'d' * 8}-stripe';
final userPin = '48${'7' * 3}1';
final allSecrets = [groupKey, legacyKey, deviceSecret, stripeSecret, userPin];

Map<String, Object?> groupJson() => {
  'id': 'g1',
  'name': 'Gruppo Rossi',
  'description': null,
  'status': 'active',
  'trashed': false,
  'trashedAt': null,
  'demo': true,
  'features': {'cash': true},
  'languages': ['it', 'en', 3],
  'statsSettings': {'openingTime': '06:30'},
  'integrations': {
    'yellgo': {'enabled': true, 'apiKey': groupKey},
    'other': {'enabled': false, 'apiKey': null},
    'broken': 'not an object',
  },
  'legacyApiKey': legacyKey,
  'taxes': [
    {'id': 't1'},
  ],
  'createdAt': '2024-01-15T10:00:00.000Z',
  'updatedAt': '2026-11-13T09:30:00.000Z',
  'futureField': {'x': 1},
};

Map<String, Object?> companyJson() => {
  'id': 'c1',
  'groupId': 'g1',
  'name': 'Rossi S.r.l.',
  'vatNumber': '01234567890',
  'fiscalCode': null,
  'address': {'street': 'Via Roma 1', 'city': 'Milano'},
  'currency': 'EUR',
  'email': 'info@example.com',
  'phone': '+39 02 0000',
  'status': 'active',
  'trashed': true,
  'trashedAt': '2026-01-01T00:00:00.000Z',
  'expirationDate': '2030-01-01T00:00:00.000Z',
  'createdAt': '2024-01-15T10:00:00.000Z',
  'updatedAt': '2026-11-13T09:30:00.000Z',
  'eInvoicing': {'a': 1},
  'invoiceNumbering': {'position': 'prefix', 'lastInvoiceNumber': 12},
  'bankAccounts': [
    {'iban': 'x'},
    'skipped',
  ],
  'mealVoucherIssuers': [<String, Object?>{}],
  'customerApp': {'b': 1},
  'media': {'c': 1},
  'newThing': true,
};

Map<String, Object?> placeJson() => {
  'id': 'p1',
  'groupId': 'g1',
  'companyId': 'c1',
  'name': 'Bar Roma',
  'address': {'city': 'Milano'},
  'priceListId': 'pl1',
  'invoiceSeries': 'FE',
  'license': {'plan': 'advanced', 'status': 'active'},
  'openingHours': {'timezone': 'Europe/Rome'},
  'integrations': {
    'dojo': {'status': true, 'apiKey': groupKey},
    'floodPay': {
      'stripe': {'privateKey': stripeSecret},
    },
  },
  'devices': {
    'items': [
      {
        'id': 'd1',
        'type': 'desk',
        'name': 'Cassa',
        'automaticCashUsername': 'cash-user',
        'automaticCashPassword': deviceSecret,
      },
      {'id': 'd2'},
    ],
    'editable': true,
  },
  'printStations': [
    {'id': 'ps'},
  ],
  'rooms': [
    {'id': 'r'},
  ],
  'storages': [
    {'id': 's'},
  ],
  'dealerSettings': {'serverIp': '10.0.0.1'},
  'somethingNew': 1,
};

Map<String, Object?> userJson({
  String id = 'u1',
  Object? role = 'E',
  Object? status = 'active',
  Object? pin,
}) => {
  'id': id,
  'username': 'mario.rossi',
  'firstName': 'Mario',
  'lastName': 'Rossi',
  'email': 'mario@example.com',
  'role': role,
  'status': status,
  'trashed': false,
  'groupId': 'g1',
  'companyIds': ['c1'],
  'placeIds': ['p1', 7],
  'pin': pin ?? userPin,
  'pos': {
    'enabled': true,
    'grants': {'discount': true},
  },
  'createdAt': '2025-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-13T09:30:00.000Z',
  'permissions': {'x': 1},
};

void expectNoSecret(Object? value) {
  final text = '$value';
  for (final secret in allSecrets) {
    expect(text, isNot(contains(secret)));
  }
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

  Reply ok(Object? data, {String? etag = '"v1"', Map<String, Object?>? page}) =>
      Reply(200, envelope(data, page: page), {
        'x-request-id': 'req-200',
        'etag': ?etag,
      });

  const notModified = Reply(304, null, {
    'etag': '"v1"',
    'x-request-id': 'req-304',
  });

  group('the four documents and the countries', () {
    test('group: typed fields, etag, unknown fields tolerated', () async {
      cloud.reply('GET', '/v1/store-context/group', ok(groupJson()));
      final client = clientFor();
      final result = await client.group();
      final modified = result as StoreModified<StoreGroupConfig>;
      expect(modified.etag, '"v1"');
      final group = modified.value;
      expect(group.id, 'g1');
      expect(group.name, 'Gruppo Rossi');
      expect(group.description, isNull);
      expect(group.status, 'active');
      expect(group.trashed, isFalse);
      expect(group.trashedAt, isNull);
      expect(group.demo, isTrue);
      expect(group.features, {'cash': true});
      expect(group.languages, ['it', 'en']);
      expect(group.statsSettings, {'openingTime': '06:30'});
      expect(group.integrations.keys, ['yellgo', 'other']);
      expect(group.integrations['yellgo']!.enabled, isTrue);
      expect(group.integrations['yellgo']!.apiKey, groupKey);
      expect(group.integrations['other']!.apiKey, isNull);
      expect(group.legacyApiKey, legacyKey);
      expect(group.createdAt, DateTime.utc(2024, 1, 15, 10));
      expect(group.updatedAt, DateTime.utc(2026, 11, 13, 9, 30));
      expect(group.raw['futureField'], {'x': 1});
      expect(group.raw['taxes'], isNotEmpty);
      expect(cloud.requests.single.headers.containsKey('if-none-match'), false);
      client.close();
    });

    test('group: a minimal document has empty defaults', () async {
      cloud.reply('GET', '/v1/store-context/group', ok({'id': 'g'}));
      final client = clientFor();
      final group =
          (await client.group() as StoreModified<StoreGroupConfig>).value;
      expect(group.name, isNull);
      expect(group.features, isEmpty);
      expect(group.languages, isEmpty);
      expect(group.integrations, isEmpty);
      expect(group.legacyApiKey, isNull);
      expect(group.statsSettings, isNull);
      client.close();
    });

    test('company: typed fields and defaults', () async {
      cloud.reply('GET', '/v1/store-context/company', ok(companyJson()));
      final client = clientFor();
      final company =
          (await client.company() as StoreModified<StoreCompanyConfig>).value;
      expect(company.id, 'c1');
      expect(company.groupId, 'g1');
      expect(company.name, 'Rossi S.r.l.');
      expect(company.vatNumber, '01234567890');
      expect(company.fiscalCode, isNull);
      expect(company.address!['city'], 'Milano');
      expect(company.currency, 'EUR');
      expect(company.email, 'info@example.com');
      expect(company.phone, '+39 02 0000');
      expect(company.status, 'active');
      expect(company.trashed, isTrue);
      expect(company.trashedAt, DateTime.utc(2026));
      expect(company.expirationDate, DateTime.utc(2030));
      expect(company.eInvoicing, {'a': 1});
      expect(company.invoiceNumbering!['lastInvoiceNumber'], 12);
      expect(company.bankAccounts, hasLength(1));
      expect(company.mealVoucherIssuers, hasLength(1));
      expect(company.customerApp, {'b': 1});
      expect(company.media, {'c': 1});
      expect(company.createdAt, isNotNull);
      expect(company.updatedAt, isNotNull);
      expect(company.raw['newThing'], isTrue);

      cloud.reply('GET', '/v1/store-context/company', ok({'id': 'c'}));
      final bare =
          (await client.company() as StoreModified<StoreCompanyConfig>).value;
      expect(bare.bankAccounts, isEmpty);
      expect(bare.address, isNull);
      expect(bare.trashed, isFalse);
      expect('$bare', contains('id: c'));
      client.close();
    });

    test('place: typed fields, devices and credentials in clear', () async {
      cloud.reply('GET', '/v1/store-context/place', ok(placeJson()));
      final client = clientFor();
      final place =
          (await client.place() as StoreModified<StorePlaceConfig>).value;
      expect(place.id, 'p1');
      expect(place.groupId, 'g1');
      expect(place.companyId, 'c1');
      expect(place.name, 'Bar Roma');
      expect(place.address!['city'], 'Milano');
      expect(place.priceListId, 'pl1');
      expect(place.invoiceSeries, 'FE');
      expect(place.license!['plan'], 'advanced');
      expect(place.openingHours!['timezone'], 'Europe/Rome');
      expect(
        (place.integrations['dojo']! as Map<String, Object?>)['apiKey'],
        groupKey,
      );
      expect(place.devices, hasLength(2));
      expect(place.devices.first.id, 'd1');
      expect(place.devices.first.type, 'desk');
      expect(place.devices.first.name, 'Cassa');
      expect(place.devices.first.automaticCashUsername, 'cash-user');
      expect(place.devices.first.automaticCashPassword, deviceSecret);
      expect(place.devices.last.automaticCashPassword, isNull);
      expect(place.devicesEditable, isTrue);
      expect(place.printStations, hasLength(1));
      expect(place.rooms, hasLength(1));
      expect(place.storages, hasLength(1));
      expect(place.dealerSettings!['serverIp'], '10.0.0.1');
      expect(place.raw['somethingNew'], 1);

      cloud.reply('GET', '/v1/store-context/place', ok({'id': 'p'}));
      final bare =
          (await client.place() as StoreModified<StorePlaceConfig>).value;
      expect(bare.devices, isEmpty);
      expect(bare.devicesEditable, isNull);
      expect(bare.integrations, isEmpty);
      expect(bare.license, isNull);
      client.close();
    });

    test('countries: list in one response, no etag is null', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/countries',
        ok(
          [
            {
              'code': 'IT',
              'name': 'Italia',
              'areas': [
                {'code': 'MI', 'name': 'Milano'},
                {'code': 'RM', 'name': 'Roma'},
              ],
            },
            {'code': 'SM', 'name': 'San Marino'},
          ],
          etag: null,
          page: {'limit': 2, 'next': null},
        ),
      );
      final client = clientFor();
      final result =
          await client.countries() as StoreModified<List<StoreCountry>>;
      expect(result.etag, isNull);
      expect(result.value, hasLength(2));
      expect(result.value.first.code, 'IT');
      expect(result.value.first.name, 'Italia');
      expect(result.value.first.areas.map((a) => a.code), ['MI', 'RM']);
      expect(result.value.first.areas.first.name, 'Milano');
      expect(result.value.last.areas, isEmpty);
      expect('${result.value.first}', 'StoreCountry(IT, areas: 2)');
      expect('${result.value.first.areas.first}', 'StoreArea(MI)');
      expect('$result', 'StoreModified<List<StoreCountry>>(hasEtag: false)');
      client.close();
    });
  });

  group('conditional reads', () {
    final calls =
        <
          String,
          Future<StoreConditional<Object?>> Function(StoreClient, String?)
        >{
          'group': (c, t) => c.group(ifNoneMatch: t),
          'company': (c, t) => c.company(ifNoneMatch: t),
          'place': (c, t) => c.place(ifNoneMatch: t),
          'countries': (c, t) => c.countries(ifNoneMatch: t),
          'users': (c, t) => c.listUsers(ifNoneMatch: t),
        };
    for (final MapEntry(key: name, value: call) in calls.entries) {
      test('$name: If-None-Match is sent and a 304 is not modified', () async {
        cloud.reply('GET', '/v1/store-context/$name', notModified);
        final client = clientFor();
        final result = await call(client, '"v1"');
        expect(result, isA<StoreNotModified<Object?>>());
        expect('$result', contains('StoreNotModified'));
        expect(cloud.requests.single.headers['if-none-match'], '"v1"');
        expect(
          cloud.requests.single.headers['authorization'],
          'Bearer $secretKey',
        );
        client.close();
      });

      test(
        '$name: 304 without ifNoneMatch is an unexpected response',
        () async {
          cloud.reply('GET', '/v1/store-context/$name', notModified);
          final client = clientFor();
          await expectLater(
            call(client, null),
            throwsA(
              isA<StoreUnexpectedResponseException>()
                  .having((e) => e.statusCode, 'status', 304)
                  .having((e) => e.requestId, 'requestId', 'req-304'),
            ),
          );
          expect(
            cloud.requests.single.headers.containsKey('if-none-match'),
            false,
          );
          client.close();
        },
      );
    }

    test('a 200 with a different tag is modified, tag sent as given', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/place',
        ok(placeJson(), etag: 'W/"abc"'),
      );
      final client = clientFor();
      final result = await client.place(ifNoneMatch: '"old"');
      expect((result as StoreModified<StorePlaceConfig>).etag, 'W/"abc"');
      expect(cloud.requests.single.headers['if-none-match'], '"old"');
      client.close();
    });

    test('a 304 with a body over the cap is not modified', () async {
      cloud.route('GET', '/v1/store-context/group', (request, response) async {
        final socket = await response.detachSocket(writeHeaders: false);
        final body = 'x' * (maxErrorBytes * 3);
        socket.write(
          'HTTP/1.1 304 Not Modified\r\netag: "v1"\r\n'
          'content-length: ${body.length}\r\nconnection: close\r\n\r\n',
        );
        try {
          socket.write(body);
          await socket.flush();
          await socket.close();
        } on Object {
          // the client hung up before the end
        }
      });
      final client = clientFor();
      expect(
        await client.group(ifNoneMatch: '"v1"'),
        isA<StoreNotModified<StoreGroupConfig>>(),
      );
      // The client is still usable after the cut connection.
      cloud.reply('GET', '/v1/store-context/group', ok({'id': 'g'}));
      expect(await client.group(), isA<StoreModified<StoreGroupConfig>>());
      client.close();
    });

    test('a repeated ETag is read as no tag, not as an error (L1)', () async {
      cloud.route('GET', '/v1/store-context/group', (request, response) async {
        response.headers
          ..add('etag', '"a"')
          ..add('etag', '"b"');
        await sendReply(response, Reply(200, envelope({'id': 'g'})));
      });
      final client = clientFor();
      final result = await client.group() as StoreModified<StoreGroupConfig>;
      expect(result.etag, isNull);
      expect(result.value.id, 'g');
      client.close();
    });

    test('an ETag that is not a valid tag is read as none (L2)', () async {
      final client = clientFor();
      for (final bad in ['', 'x' * 300, 'plain', '"a b"', '"a" "b"']) {
        cloud.reply(
          'GET',
          '/v1/store-context/group',
          Reply(200, envelope({'id': 'g'}), {'etag': bad}),
        );
        final result = await client.group() as StoreModified<StoreGroupConfig>;
        expect(result.etag, isNull, reason: 'tag of ${bad.length} chars');
      }
      // The documented loop: whatever came back can be sent again.
      cloud.reply('GET', '/v1/store-context/group', ok({'id': 'g'}));
      final good = await client.group() as StoreModified<StoreGroupConfig>;
      await client.group(ifNoneMatch: good.etag);
      client.close();
    });

    test(
      'a tag that is not a header value is refused before the call',
      () async {
        final client = clientFor();
        for (final bad in ['', 'a\r\nX: y', 'a\nb', 'é', 'x' * 300, ' a']) {
          await expectLater(
            client.group(ifNoneMatch: bad),
            throwsArgumentError,
          );
          await expectLater(
            client.listUsers(ifNoneMatch: bad),
            throwsArgumentError,
          );
        }
        expect(cloud.requests, isEmpty);
        client.close();
      },
    );
  });

  group('users', () {
    test('a page: role, status, pin, pos and the cursor as sent', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/users',
        ok(
          [
            userJson(),
            userJson(id: 'u2', role: 'PA', status: 'disabled', pin: '123'),
            userJson(id: 'u3', role: 'CA'),
            userJson(id: 'u4', role: 'SA'),
            userJson(id: 'u5', role: 'ZZ', status: 'frozen'),
            {'id': 'u6'},
          ],
          page: {'limit': 50, 'next': 'cur/+=sor'},
        ),
      );
      final client = clientFor();
      final result = await client.listUsers(limit: 50, cursor: 'in/+=cur');
      final page = (result as StoreModified<StorePage<StoreUser>>).value;
      expect(page.next, 'cur/+=sor');
      expect(page.info.limit, 50);
      final users = page.items;
      expect(users[0].id, 'u1');
      expect(users[0].username, 'mario.rossi');
      expect(users[0].firstName, 'Mario');
      expect(users[0].lastName, 'Rossi');
      expect(users[0].role, StoreUserRole.e);
      expect(users[0].status, StoreUserStatus.active);
      expect(users[0].trashed, isFalse);
      expect(users[0].groupId, 'g1');
      expect(users[0].companyIds, ['c1']);
      expect(users[0].placeIds, ['p1']);
      expect(users[0].pin, userPin);
      expect(
        (users[0].pos!['grants']! as Map<String, Object?>)['discount'],
        true,
      );
      expect(users[0].createdAt, DateTime.utc(2025, 3, 1, 9));
      expect(users[0].updatedAt, isNotNull);
      expect(users[0].raw['permissions'], {'x': 1});
      expect(users[1].role, StoreUserRole.pa);
      expect(users[1].status, StoreUserStatus.disabled);
      expect(users[1].pin, '123');
      expect(users[2].role, StoreUserRole.ca);
      expect(users[3].role, StoreUserRole.sa);
      expect(users[4].role, const StoreUserRole.unknown('ZZ'));
      expect(users[4].role!.isKnown, isFalse);
      expect(users[4].role!.value, 'ZZ');
      expect(
        users[4].role.hashCode,
        const StoreUserRole.unknown('ZZ').hashCode,
      );
      expect(users[4].status, const StoreUserStatus.unknown('frozen'));
      expect(users[4].status!.isKnown, isFalse);
      expect(users[4].status!.value, 'frozen');
      expect(
        users[4].status.hashCode,
        const StoreUserStatus.unknown('frozen').hashCode,
      );
      expect(users[0].role!.isKnown, isTrue);
      expect(users[0].status!.isKnown, isTrue);
      expect(users[5].role, isNull);
      expect(users[5].status, isNull);
      expect(users[5].pin, isNull);
      expect(users[5].companyIds, isEmpty);
      expect(cloud.requests.single.query, {
        'limit': '50',
        'cursor': 'in/+=cur',
      });
      client.close();
    });

    test('limit is validated on the client, 1 to 200', () async {
      cloud.reply('GET', '/v1/store-context/users', ok([], page: {'limit': 1}));
      final client = clientFor();
      for (final bad in [0, -1, 201]) {
        await expectLater(client.listUsers(limit: bad), throwsArgumentError);
        expect(() => client.users(limit: bad), throwsArgumentError);
      }
      expect(cloud.requests, isEmpty);
      await client.listUsers(limit: 1);
      await client.listUsers(limit: 200);
      await client.users(limit: 200).toList();
      expect(cloud.requests.map((r) => r.query['limit']), ['1', '200', '200']);
      client.close();
    });

    test('users() reads every page, passing the cursor as it is', () async {
      final cursors = <String?>[];
      cloud.route('GET', '/v1/store-context/users', (request, response) {
        final cursor = request.query['cursor'];
        cursors.add(cursor);
        final next = switch (cursor) {
          null => 'a b/=',
          'a b/=' => 'second',
          _ => null,
        };
        return sendReply(
          response,
          ok(
            [userJson(id: 'u-${cursors.length}')],
            page: {'limit': 1, 'next': next},
          ),
        );
      });
      final client = clientFor();
      final ids = (await client.users(limit: 1).toList()).map((u) => u.id);
      expect(ids, ['u-1', 'u-2', 'u-3']);
      expect(cursors, [null, 'a b/=', 'second']);
      expect(
        cloud.requests.every((r) => !r.headers.containsKey('if-none-match')),
        isTrue,
      );
      client.close();
    });

    test('users() without limit sends no query', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/users',
        ok([], page: {'limit': 50}),
      );
      final client = clientFor();
      expect(await client.users().toList(), isEmpty);
      expect(cloud.requests.single.query, isEmpty);
      client.close();
    });

    test('a 304 inside users() is an unexpected response', () async {
      cloud.reply('GET', '/v1/store-context/users', notModified);
      final client = clientFor();
      await expectLater(
        client.users().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('errors reuse the common mapping', () {
    final cases = <int, Matcher>{
      401: isA<StoreUnauthenticatedException>(),
      403: isA<StoreForbiddenException>(),
      404: isA<StoreNotFoundException>(),
      422: isA<StoreValidationException>(),
      429: isA<StoreRateLimitedException>(),
      500: isA<StoreServerException>(),
      503: isA<StoreServiceUnavailableException>(),
    };
    for (final MapEntry(key: status, value: matcher) in cases.entries) {
      test('$status on every call, with and without a tag', () async {
        final client = clientFor();
        for (final name in [
          'group',
          'company',
          'place',
          'countries',
          'users',
        ]) {
          cloud.reply(
            'GET',
            '/v1/store-context/$name',
            errorReply(status, 'CODE', headers: {'retry-after': '3'}),
          );
        }
        for (final tag in <String?>[null, '"v1"']) {
          for (final call in <Future<Object?> Function()>[
            () => client.group(ifNoneMatch: tag),
            () => client.company(ifNoneMatch: tag),
            () => client.place(ifNoneMatch: tag),
            () => client.countries(ifNoneMatch: tag),
            () => client.listUsers(ifNoneMatch: tag),
            () => client.users().toList(),
          ]) {
            await expectLater(
              call(),
              throwsA(
                allOf(
                  matcher,
                  isA<StoreApiException>()
                      .having((e) => e.requestId, 'requestId', 'req-$status')
                      .having((e) => e.statusCode, 'status', status),
                ),
              ),
            );
          }
        }
        client.close();
      });
    }

    test('403 STORE_DISABLED is its own type here too', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/place',
        errorReply(403, 'STORE_DISABLED'),
      );
      final client = clientFor();
      await expectLater(
        client.place(ifNoneMatch: '"v1"'),
        throwsA(isA<StoreDisabledException>()),
      );
      client.close();
    });

    test('422 on users names the field', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/users',
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'cursor', 'issue': 'invalid'},
          ],
        ),
      );
      final client = clientFor();
      await expectLater(
        client.listUsers(cursor: 'bad'),
        throwsA(
          isA<StoreValidationException>().having(
            (e) => e.hasDetail('cursor', 'invalid'),
            'detail',
            isTrue,
          ),
        ),
      );
      client.close();
    });

    test('a network failure is a StoreNetworkException', () async {
      final client = clientFor();
      await cloud.close();
      await expectLater(
        client.group(ifNoneMatch: '"v1"'),
        throwsA(isA<StoreNetworkException>()),
      );
      client.close();
      cloud = await FakeCloud.start();
    });
  });

  group('malformed bodies', () {
    final bodies = <String, Object>{
      'not json':
          'this is {not json '
          'dk-secret',
      'an array for an object': <Object?>[],
      'data is a string': {'data': 'x'},
      'no id': {
        'data': {'name': 'x'},
      },
      'id is a number': {
        'data': {'id': 7},
      },
    };
    for (final MapEntry(key: label, value: body) in bodies.entries) {
      for (final name in ['group', 'company', 'place']) {
        test('$name: $label', () async {
          cloud.reply(
            'GET',
            '/v1/store-context/$name',
            Reply(200, body, {'x-request-id': 'req-200'}),
          );
          final client = clientFor();
          final call = switch (name) {
            'group' => client.group(),
            'company' => client.company(),
            _ => client.place(),
          };
          await expectLater(
            call,
            throwsA(
              isA<StoreUnexpectedResponseException>()
                  .having((e) => e.requestId, 'requestId', 'req-200')
                  .having(
                    (e) => '${e.message}$e',
                    'text',
                    allOf(
                      isNot(contains('dk-secret')),
                      isNot(contains(secretKey)),
                    ),
                  ),
            ),
          );
          client.close();
        });
      }
    }

    test('countries and users need a list with good elements', () async {
      final client = clientFor();
      for (final body in <Object>[
        {
          'data': {'a': 1},
          'page': {'limit': 1},
        },
        {
          'data': ['x'],
          'page': {'limit': 1},
        },
        {
          'data': [
            {'code': 'IT'},
          ],
          'page': {'limit': 1},
        },
        {
          'data': [
            {
              'code': 'IT',
              'name': 'Italia',
              'areas': [
                {'code': 'MI'},
              ],
            },
          ],
          'page': {'limit': 1},
        },
      ]) {
        cloud.reply('GET', '/v1/store-context/countries', Reply(200, body));
        await expectLater(
          client.countries(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
      }
      for (final body in <Object>[
        {'data': <Object?>[], 'page': 'x'},
        {
          'data': [
            {'username': 'no id'},
          ],
          'page': {'limit': 1},
        },
        {
          'data': [
            {'id': 'u', 'pin': 'dk-pin-secret', 'role': 5},
            'bad',
          ],
          'page': {'limit': 1},
        },
      ]) {
        cloud.reply('GET', '/v1/store-context/users', Reply(200, body));
        await expectLater(
          client.listUsers(),
          throwsA(
            isA<StoreUnexpectedResponseException>().having(
              (e) => '${e.message}$e',
              'text',
              isNot(contains('dk-pin-secret')),
            ),
          ),
        );
      }
      client.close();
    });

    test('a device without an id fails the place without quoting it', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/place',
        ok({
          'id': 'p',
          'devices': {
            'items': [
              {'automaticCashPassword': deviceSecret},
            ],
          },
        }),
      );
      final client = clientFor();
      await expectLater(
        client.place(),
        throwsA(
          isA<StoreUnexpectedResponseException>().having(
            (e) => '${e.message}$e',
            'text',
            isNot(contains(deviceSecret)),
          ),
        ),
      );
      client.close();
    });

    test('a body over the limit is refused', () async {
      cloud.route('GET', '/v1/store-context/group', (request, response) async {
        final chunk = utf8.encode('x' * 65536);
        response.statusCode = 200;
        response.headers.contentType = ContentType.json;
        try {
          for (var i = 0; i < 160; i++) {
            response.add(chunk);
            await response.flush();
          }
          await response.close();
        } on Object {
          // the client hung up
        }
      });
      final client = clientFor();
      await expectLater(
        client.group(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('credentials never reach toString', () {
    test('no model prints a secret of the fixtures', () async {
      cloud.reply('GET', '/v1/store-context/group', ok(groupJson()));
      cloud.reply('GET', '/v1/store-context/place', ok(placeJson()));
      cloud.reply(
        'GET',
        '/v1/store-context/users',
        ok([userJson()], page: {'limit': 50}),
      );
      final client = clientFor();
      final group = await client.group();
      final place = await client.place();
      final users = await client.listUsers();
      final groupValue = (group as StoreModified<StoreGroupConfig>).value;
      final placeValue = (place as StoreModified<StorePlaceConfig>).value;
      final user =
          (users as StoreModified<StorePage<StoreUser>>).value.items.single;
      final everything = <Object?>[
        group,
        place,
        users,
        groupValue,
        groupValue.integrations['yellgo'],
        placeValue,
        placeValue.devices.first,
        user,
        user.role,
        user.status,
        StoreGroupConfig.fromJson(groupJson()),
        StorePlaceConfig.fromJson(placeJson()),
        StoreUser.fromJson(userJson()),
      ];
      for (final value in everything) {
        expectNoSecret(value);
      }
      expect(
        '$groupValue',
        'StoreGroupConfig(id: g1, name: Gruppo Rossi, integrations: 2)',
      );
      expect(
        '${groupValue.integrations['yellgo']}',
        'StoreGroupIntegration(enabled: true)',
      );
      expect(
        '$placeValue',
        'StorePlaceConfig(id: p1, name: Bar Roma, devices: 2)',
      );
      expect(
        '${placeValue.devices.first}',
        'StorePlaceDevice(id: d1, type: desk, name: Cassa)',
      );
      expect('$user', 'StoreUser(id: u1, role: E)');
      expect('${user.role}', 'StoreUserRole(E)');
      expect('${user.status}', 'StoreUserStatus(active)');
      expect('$group', 'StoreModified<StoreGroupConfig>(hasEtag: true)');
      client.close();
    });

    test('an exception from a bad document does not quote it', () async {
      final secretBody = {
        'data': {
          'integrations': {
            'yellgo': {'apiKey': groupKey},
          },
          'legacyApiKey': legacyKey,
        },
      };
      cloud.reply('GET', '/v1/store-context/group', Reply(200, secretBody));
      cloud.reply(
        'GET',
        '/v1/store-context/place',
        Reply(200, 'oops $stripeSecret'),
      );
      final client = clientFor();
      for (final call in [client.group(), client.place()]) {
        Object? caught;
        try {
          await call;
        } on StoreApiException catch (e) {
          caught = e;
        }
        expect(caught, isA<StoreUnexpectedResponseException>());
        expectNoSecret(caught);
        expectNoSecret((caught! as StoreApiException).message);
      }
      client.close();
    });
  });

  group('what is read cannot be changed (L4)', () {
    test('raw, typed maps and lists are unmodifiable at any depth', () async {
      cloud.reply('GET', '/v1/store-context/group', ok(groupJson()));
      cloud.reply('GET', '/v1/store-context/place', ok(placeJson()));
      cloud.reply(
        'GET',
        '/v1/store-context/users',
        ok([userJson()], page: {'limit': 1}),
      );
      cloud.reply(
        'GET',
        '/v1/store-context/countries',
        ok(
          [
            {
              'code': 'IT',
              'name': 'Italia',
              'areas': [
                {'code': 'MI', 'name': 'Milano'},
              ],
            },
          ],
          page: {'limit': 1, 'next': null},
        ),
      );
      final client = clientFor();
      final group =
          (await client.group() as StoreModified<StoreGroupConfig>).value;
      final place =
          (await client.place() as StoreModified<StorePlaceConfig>).value;
      final page =
          (await client.listUsers() as StoreModified<StorePage<StoreUser>>)
              .value;
      final country =
          (await client.countries() as StoreModified<List<StoreCountry>>).value;
      final user = page.items.single;
      void frozen(void Function() change) =>
          expect(change, throwsUnsupportedError);
      frozen(() => group.raw['x'] = 1);
      frozen(() => group.features['x'] = 1);
      frozen(() => group.languages.add('fr'));
      frozen(() => group.integrations['x'] = group.integrations['yellgo']!);
      frozen(
        () => (group.raw['integrations']! as Map<String, Object?>)['x'] = 1,
      );
      frozen(() => (group.raw['taxes']! as List<Object?>).add(1));
      frozen(() => group.statsSettings!['x'] = 1);
      frozen(() => place.raw['x'] = 1);
      frozen(() => place.integrations['x'] = 1);
      frozen(() => place.devices.add(place.devices.first));
      frozen(() => place.devices.first.raw['x'] = 1);
      frozen(() => place.address!['x'] = 1);
      frozen(() => place.rooms.add({}));
      frozen(() => user.raw['x'] = 1);
      frozen(() => user.pos!['x'] = 1);
      frozen(() => user.placeIds.add('p'));
      frozen(() => page.items.add(user));
      frozen(() => country.add(country.first));
      frozen(() => country.first.areas.add(country.first.areas.first));
      client.close();
    });
  });

  group('a cursor that does not advance stops every stream (L3)', () {
    Reply loop(Object item) =>
        Reply(200, envelope([item], page: {'limit': 1, 'next': 'same'}));

    test('users', () async {
      cloud.reply('GET', '/v1/store-context/users', loop(userJson()));
      final client = clientFor();
      final seen = <String>[];
      await expectLater(
        client.users().forEach((u) => seen.add(u.id)),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(seen, ['u1', 'u1']);
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('integration orders', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/integration-orders',
        loop(orderJson()),
      );
      final client = clientFor();
      await expectLater(
        client.integrationOrders().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('table reservations', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/table-reservations',
        loop(reservationJson()),
      );
      final client = clientFor();
      await expectLater(
        client.tableReservations().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(2));
      client.close();
    });
  });

  group('maxBodyBytes (I2)', () {
    test(
      'a body over the configured cap is refused, under it is read',
      () async {
        final big = {
          'id': 'g',
          'taxes': [for (var i = 0; i < 3000; i++) 'padding-padding-$i'],
        };
        cloud.reply('GET', '/v1/store-context/group', ok(big));
        final small = StoreClient(
          baseUri: cloud.baseUri,
          keyProvider: () async => secretKey,
          maxBodyBytes: 1024,
        );
        await expectLater(
          small.group(),
          throwsA(isA<StoreUnexpectedResponseException>()),
        );
        small.close();
        final large = StoreClient(
          baseUri: cloud.baseUri,
          keyProvider: () async => secretKey,
          maxBodyBytes: 1024 * 1024,
        );
        expect(await large.group(), isA<StoreModified<StoreGroupConfig>>());
        large.close();
      },
    );

    test('the cap itself must be between 1 KiB and 64 MiB', () {
      for (final bad in [0, 1023, 64 * 1024 * 1024 + 1]) {
        expect(
          () => StoreClient(
            baseUri: cloud.baseUri,
            keyProvider: () async => secretKey,
            maxBodyBytes: bad,
          ),
          throwsArgumentError,
        );
      }
      expect(
        () => StoreClient(
          baseUri: cloud.baseUri,
          keyProvider: () async => secretKey,
          maxBodyBytes: 64 * 1024 * 1024,
        ),
        returnsNormally,
      );
    });
  });

  test('an unfinished conditional read honours the timeout', () async {
    final hold = Completer<void>();
    cloud.route('GET', '/v1/store-context/group', (request, response) async {
      await hold.future;
      await response.close();
    });
    final client = StoreClient(
      baseUri: cloud.baseUri,
      keyProvider: () async => secretKey,
      timeout: const Duration(milliseconds: 100),
    );
    await expectLater(
      client.group(ifNoneMatch: '"v1"'),
      throwsA(
        isA<StoreNetworkException>().having(
          (e) => e.isTimeout,
          'timeout',
          true,
        ),
      ),
    );
    hold.complete();
    client.close();
  });
}
