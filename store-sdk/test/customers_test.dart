import 'dart:convert';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const contactId = '665f00000000000000000011';
const otherContactId = '665f00000000000000000013';
const cardId = '665f00000000000000000012';
const contactGroupId = '665f00000000000000000014';
const operatorId = '665f0000000000000000000A';
const idemKey = '00000000-0000-4000-8000-000000000001';
final etag = '"${'A' * 43}"';
final nextEtag = '"${'B' * 43}"';

// Obviously fake personal values: none of them may ever reach a toString or
// an error message.
const pFirst = 'Zorblax';
const pLast = 'Quuxington';
const pMail = 'zorblax.q@example.invalid';
const pPhone = '+00 000 000 0000';
const pTax = 'ZZZZZZ00Z00Z000Z';
const pNote = 'private-note-zz';
const pCode = 'CODE-ZZ-777';
const pAdvCode = 'ADV-ZZ-888';
const pName = 'Zorblax Quuxington';
const personal = [
  pFirst,
  pLast,
  pMail,
  pPhone,
  pTax,
  pNote,
  pCode,
  pAdvCode,
  pName,
];

const contactsRoot = '/v1/store-context/contacts';
const groupsRoot = '/v1/store-context/contact-groups';
const cardsRoot = '/v1/store-context/fidelity-cards';

Map<String, Object?> contactJson({
  String id = contactId,
  bool warnings = false,
  bool trashed = false,
}) => {
  'id': id,
  'code': 'C-1',
  'customer': true,
  'supplier': false,
  'contactGroupId': contactGroupId,
  'priceListId': 'list-1',
  'notes': pNote,
  'profilingOptOut': true,
  'person': {
    'firstName': pFirst,
    'lastName': pLast,
    'taxCode': pTax,
    'phones': [pPhone],
    'emails': [pMail],
  },
  'company': {'name': '', 'vatNumber': ''},
  'account': {'email': pMail, 'phone': pPhone},
  'fidelityCards': [
    {'code': pCode, 'points': 12, 'advanced': null},
    {
      'code': pAdvCode,
      'points': 0,
      'advanced': {'cardId': cardId, 'balance': 5.5},
    },
    {'code': 'NOADV', 'points': 3.0, 'advanced': <String, Object?>{}},
  ],
  'displayName': pName,
  'trashed': trashed,
  'trashedAt': trashed ? '2026-12-01T10:00:00.000Z' : null,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.123Z',
  if (warnings)
    'warnings': [
      {
        'field': 'person.taxCode',
        'issue': 'duplicate',
        'contactIds': [otherContactId, 7],
        'others': 2,
      },
    ],
  'futureField': {'x': 1},
};

Map<String, Object?> groupJson() => {
  'id': contactGroupId,
  'name': 'Soci',
  'priceListId': 'list-1',
  'discountPercent': 10,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.000Z',
};

Map<String, Object?> cardJson({String id = cardId}) => {
  'id': id,
  'code': pAdvCode,
  'cardTypeId': 'type-1',
  'cardType': {
    'id': 'type-1',
    'name': 'Gold',
    'enabled': true,
    'prepaid': true,
    'pointsCollect': true,
  },
  'enabled': true,
  'balance': 12.5,
  'points': [
    {'collectionId': 'col-1', 'name': 'Spring', 'points': 40, 'active': true},
    'skipped',
  ],
  'totalPoints': 40,
  'contacts': [
    {'id': contactId, 'displayName': pName},
  ],
  'contactsCount': 3,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.000Z',
  'futureField': [1],
};

Map<String, Object?> movementJson({String id = 'm1'}) => {
  'id': id,
  'date': '2026-12-01T10:00:00.000Z',
  'type': 'manually',
  'balance': -4.5,
  'points': 5,
  'collection': {'id': 'col-1', 'name': 'Spring'},
  'operator': {'kind': 'user', 'id': operatorId, 'name': pName, 'store': true},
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

  Reply okList(List<Object?> data, {String? next, int limit = 25}) => Reply(
    200,
    {
      'data': data,
      'page': {'limit': limit, 'next': next},
    },
    {'x-request-id': 'req-200'},
  );

  Reply okOne(Object? data, {String? tag, int status = 200, String? where}) =>
      Reply(
        status,
        {'data': data},
        {'x-request-id': 'req-$status', 'etag': ?tag, 'location': ?where},
      );

  Reply createdContact() => okOne(
    contactJson(warnings: true),
    tag: etag,
    status: 201,
    where: '$contactsRoot/$contactId',
  );

  Reply createdCard() =>
      okOne(cardJson(), tag: etag, status: 201, where: '$cardsRoot/$cardId');

  Reply conflict(String field, String issue) => errorReply(
    409,
    'CONFLICT',
    details: [
      {'field': field, 'issue': issue},
    ],
  );

  /// The call must fail with an [ArgumentError] that quotes none of [values],
  /// and nothing must reach the cloud.
  Future<void> rejected(
    Future<Object?> Function() call, {
    List<String> values = const [],
    String? reason,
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
      reason: reason,
    );
    expect(cloud.requests.length, before, reason: reason);
  }

  group('models', () {
    test(
      'a contact types the stable fields and keeps the rest in raw',
      () async {
        cloud.reply(
          'GET',
          '$contactsRoot/$contactId',
          okOne(contactJson(warnings: true), tag: etag),
        );
        final client = clientFor();
        final read = await client.customers.getContact(contactId);
        final contact = read.value;
        expect(read.etag, etag);
        expect(contact.id, contactId);
        expect(contact.code, 'C-1');
        expect(contact.customer, isTrue);
        expect(contact.supplier, isFalse);
        expect(contact.contactGroupId, contactGroupId);
        expect(contact.priceListId, 'list-1');
        expect(contact.profilingOptOut, isTrue);
        expect(contact.displayName, pName);
        expect(contact.trashed, isFalse);
        expect(contact.trashedAt, isNull);
        expect(contact.createdAt, DateTime.utc(2024, 3, 1, 9));
        expect(contact.updatedAt, DateTime.utc(2026, 11, 20, 9, 0, 0, 123));
        expect(contact.fidelityCards, hasLength(3));
        final simple = contact.fidelityCards[0];
        expect(simple.code, pCode);
        expect(simple.points, 12);
        expect(simple.isAdvanced, isFalse);
        expect(simple.advancedCardId, isNull);
        final advanced = contact.fidelityCards[1];
        expect(advanced.isAdvanced, isTrue);
        expect(advanced.advancedCardId, cardId);
        expect(advanced.raw['balance'], isNull);
        final hidden = contact.fidelityCards[2];
        expect(hidden.isAdvanced, isTrue);
        expect(hidden.advancedCardId, isNull);
        expect(hidden.points, 3);
        final warning = contact.warnings.single;
        expect(warning.field, 'person.taxCode');
        expect(warning.issue, 'duplicate');
        expect(warning.contactIds, [otherContactId]);
        expect(warning.others, 2);
        expect(contact.raw['futureField'], {'x': 1});
        // Deeply unmodifiable.
        expect(
          () => (contact.raw['person']! as Map<String, Object?>)['x'] = 1,
          throwsUnsupportedError,
        );
        expect(
          () => (contact.raw['fidelityCards']! as List<Object?>).clear(),
          throwsUnsupportedError,
        );
        expect(() => contact.fidelityCards.clear(), throwsUnsupportedError);
        expect(() => contact.warnings.clear(), throwsUnsupportedError);
        client.close();
      },
    );

    test('a trashed contact and missing optional fields', () {
      final contact = StoreContact.fromJson({
        'id': contactId,
        'trashed': true,
        'trashedAt': '2026-12-01T10:00:00.000Z',
      });
      expect(contact.trashed, isTrue);
      expect(contact.trashedAt, DateTime.utc(2026, 12, 1, 10));
      expect(contact.code, isNull);
      expect(contact.displayName, isNull);
      expect(contact.customer, isFalse);
      expect(contact.profilingOptOut, isFalse);
      expect(contact.fidelityCards, isEmpty);
      expect(contact.warnings, isEmpty);
      expect(contact.createdAt, isNull);
      final warning = StoreContactWarning.fromJson({});
      expect(warning.field, isNull);
      expect(warning.contactIds, isEmpty);
      expect(warning.others, 0);
      expect(() => StoreContact.fromJson({}), throwsA(isA<FormatException>()));
      expect(
        () => StoreContactCard.fromJson({}),
        throwsA(isA<FormatException>()),
      );
    });

    test('a group of contacts', () {
      final group = StoreContactGroup.fromJson(groupJson());
      expect(group.id, contactGroupId);
      expect(group.name, 'Soci');
      expect(group.priceListId, 'list-1');
      expect(group.discountPercent, 10);
      expect(group.createdAt, DateTime.utc(2024, 3, 1, 9));
      expect(group.updatedAt, DateTime.utc(2026, 11, 20, 9));
      expect(group.raw['name'], 'Soci');
      expect(StoreContactGroup.fromJson({'id': 'g'}).name, isNull);
    });

    test('a card types type, points, contacts and balance', () {
      final card = StoreFidelityCard.fromJson(cardJson());
      expect(card.id, cardId);
      expect(card.code, pAdvCode);
      expect(card.cardTypeId, 'type-1');
      expect(card.cardType!.id, 'type-1');
      expect(card.cardType!.name, 'Gold');
      expect(card.cardType!.enabled, isTrue);
      expect(card.cardType!.prepaid, isTrue);
      expect(card.cardType!.pointsCollect, isTrue);
      expect(card.enabled, isTrue);
      expect(card.balance, 12.5);
      final points = card.points.single;
      expect(points.collectionId, 'col-1');
      expect(points.name, 'Spring');
      expect(points.points, 40);
      expect(points.active, isTrue);
      expect(card.totalPoints, 40);
      expect(card.contacts.single.id, contactId);
      expect(card.contacts.single.displayName, pName);
      expect(card.contactsCount, 3);
      expect(card.createdAt, DateTime.utc(2024, 3, 1, 9));
      expect(card.updatedAt, DateTime.utc(2026, 11, 20, 9));
      expect(card.raw['futureField'], [1]);
      final bare = StoreFidelityCard.fromJson({'id': cardId, 'code': 'X'});
      expect(bare.cardType, isNull);
      expect(bare.balance, isNull);
      expect(bare.points, isEmpty);
      expect(bare.contacts, isEmpty);
      expect(bare.totalPoints, 0);
      expect(bare.contactsCount, 0);
      expect(bare.enabled, isFalse);
      expect(
        () => StoreFidelityCard.fromJson({'id': cardId}),
        throwsA(isA<FormatException>()),
      );
    });

    test('a movement types operator and collection', () {
      final movement = StoreFidelityMovement.fromJson(movementJson());
      expect(movement.id, 'm1');
      expect(movement.date, DateTime.utc(2026, 12, 1, 10));
      expect(movement.type, 'manually');
      expect(movement.balance, -4.5);
      expect(movement.points, 5);
      expect(movement.collectionId, 'col-1');
      expect(movement.operator!.kind, 'user');
      expect(movement.operator!.id, operatorId);
      expect(movement.operator!.name, pName);
      expect(movement.operator!.store, isTrue);
      final sale = StoreFidelityMovement.fromJson({'id': 'm2'});
      expect(sale.operator, isNull);
      expect(sale.collectionId, isNull);
      expect(sale.balance, isNull);
      expect(sale.date, isNull);
    });

    test('toString shows identifiers and counts, never personal data', () {
      final texts = [
        StoreContact.fromJson(contactJson(warnings: true)),
        StoreContactCard.fromJson({'code': pCode, 'points': 1}),
        StoreContactWarning.fromJson({'field': 'code', 'issue': 'duplicate'}),
        const StoreContactPoints(code: pCode, points: 4),
        StoreContactGroup.fromJson(groupJson()),
        StoreFidelityCard.fromJson(cardJson()),
        StoreFidelityCardType.fromJson({'id': 't', 'name': pName}),
        StoreFidelityCardPoints.fromJson({'collectionId': 'c', 'name': pName}),
        StoreFidelityCardContact.fromJson({'id': 'c', 'displayName': pName}),
        StoreFidelityMovement.fromJson(movementJson()),
        StoreMovementOperator.fromJson({'name': pName}),
        StoreVersioned(StoreContact.fromJson(contactJson()), etag),
        StoreCreated(StoreFidelityCard.fromJson(cardJson()), etag, cardId),
      ].map((e) => e.toString()).join(' | ');
      for (final value in personal) {
        expect(texts, isNot(contains(value)), reason: value);
      }
      expect(texts, contains(contactId));
      expect(texts, contains('cards: 3'));
      expect(texts, contains('contacts: 3'));
    });
  });

  group('contacts reads', () {
    test('listContacts: path, no query by default, typed page', () async {
      cloud.reply('GET', contactsRoot, okList([contactJson()]));
      final client = clientFor();
      final page = await client.customers.listContacts();
      expect(page.items.single.id, contactId);
      expect(page.items.single.warnings, isEmpty);
      expect(page.next, isNull);
      final request = cloud.requests.single;
      expect(request.query, isEmpty);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      client.close();
    });

    test('listContacts: every filter, with special characters', () async {
      cloud.reply('GET', contactsRoot, okList([]));
      final client = clientFor();
      await client.customers.listContacts(
        limit: 50,
        cursor: 'a b/=+',
        sort: '-lastName',
        q: ' Zörn & co=1+2/%3 ',
        kind: StoreContactKinds.suppliers,
        contactGroupId: contactGroupId,
        trashed: false,
        updatedSince: DateTime.utc(2026, 11, 23, 10, 0, 0, 123, 456),
      );
      expect(cloud.requests.single.query, {
        'limit': '50',
        'cursor': 'a b/=+',
        'sort': '-lastName',
        'q': ' Zörn & co=1+2/%3 ',
        'kind': 'suppliers',
        'contactGroupId': contactGroupId,
        'trashed': 'false',
        'updatedSince': '2026-11-23T10:00:00.123Z',
      });
      client.close();
    });

    test('every sort and kind of the allowlist is accepted', () async {
      cloud.reply('GET', contactsRoot, okList([]));
      final client = clientFor();
      for (final sort in [
        'displayName',
        '-displayName',
        'lastName',
        'companyName',
        'email',
        '-email',
        'updatedAt',
        '-updatedAt',
      ]) {
        await client.customers.listContacts(sort: sort);
      }
      for (final kind in StoreContactKinds.values) {
        await client.customers.listContacts(kind: kind, trashed: true);
      }
      expect(cloud.requests.length, 12);
      expect(cloud.requests.last.query['trashed'], 'true');
      client.close();
    });

    test('invalid arguments send nothing and never quote the search', () async {
      final client = clientFor();
      final customers = client.customers;
      final longQuery = 'q${'x' * 100}';
      final bad = <String, Future<Object?> Function()>{
        'limit 0': () => customers.listContacts(limit: 0),
        'limit 51': () => customers.listContacts(limit: 51),
        'sort': () => customers.listContacts(sort: 'bogus'),
        'sort -': () => customers.listContacts(sort: '-bogus'),
        'sort empty': () => customers.listContacts(sort: ''),
        'sort dash': () => customers.listContacts(sort: '-'),
        'q empty': () => customers.listContacts(q: ''),
        'q blank': () => customers.listContacts(q: '   '),
        'q 101': () => customers.listContacts(q: longQuery),
        'kind': () => customers.listContacts(kind: 'everybody'),
        'group': () => customers.listContacts(contactGroupId: 'abc'),
      };
      for (final entry in bad.entries) {
        await rejected(entry.value, reason: entry.key);
      }
      await rejected(
        () => customers.listContacts(q: longQuery),
        values: [longQuery],
      );
      expect(() => customers.contacts(limit: 51), throwsArgumentError);
      expect(() => customers.contacts(sort: 'x'), throwsArgumentError);
      expect(() => customers.contacts(q: ''), throwsArgumentError);
      expect(() => customers.contacts(kind: 'x'), throwsArgumentError);
      expect(
        () => customers.contacts(contactGroupId: 'x'),
        throwsArgumentError,
      );
      // 100 characters are fine.
      cloud.reply('GET', contactsRoot, okList([]));
      await customers.listContacts(q: 'x' * 100);
      client.close();
    });

    test('contacts: all pages, cursor and filters carried, guard', () async {
      cloud.script('GET', contactsRoot, [
        okList([contactJson()], next: 'c2'),
        okList([contactJson(id: otherContactId)]),
      ], okList([]));
      final client = clientFor();
      final ids = [
        await for (final c in client.customers.contacts(
          limit: 1,
          kind: 'customers',
          updatedSince: DateTime.utc(2026, 1, 1),
        ))
          c.id,
      ];
      expect(ids, [contactId, otherContactId]);
      expect(cloud.requests[0].query.containsKey('cursor'), isFalse);
      expect(cloud.requests[1].query, {
        'limit': '1',
        'kind': 'customers',
        'updatedSince': '2026-01-01T00:00:00.000Z',
        'cursor': 'c2',
      });
      client.close();
    });

    test('a repeated cursor ends the stream with an error', () async {
      cloud.reply('GET', contactsRoot, okList([contactJson()], next: 'same'));
      final client = clientFor();
      await expectLater(
        client.customers.contacts().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('getContact: id checked, 404, missing ETag, bad item', () async {
      final client = clientFor();
      await rejected(() => client.customers.getContact('..'));
      cloud.reply(
        'GET',
        '$contactsRoot/$contactId',
        errorReply(404, 'NOT_FOUND'),
      );
      await expectLater(
        client.customers.getContact(contactId),
        throwsA(isA<StoreNotFoundException>()),
      );
      cloud.reply('GET', '$contactsRoot/$contactId', okOne(contactJson()));
      await expectLater(
        client.customers.getContact(contactId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply('GET', contactsRoot, okList([<String, Object?>{}]));
      await expectLater(
        client.customers.listContacts(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('contact groups', () {
    test('list: query and typed page', () async {
      cloud.reply('GET', groupsRoot, okList([groupJson()], limit: 50));
      final client = clientFor();
      final page = await client.customers.listContactGroups(
        limit: 100,
        cursor: 'k',
        sort: '-name',
        q: 'so ci&',
        updatedSince: DateTime.utc(2026, 11, 23, 10, 0, 0, 5, 9),
      );
      expect(page.items.single.name, 'Soci');
      expect(cloud.requests.single.query, {
        'limit': '100',
        'cursor': 'k',
        'sort': '-name',
        'q': 'so ci&',
        'updatedSince': '2026-11-23T10:00:00.005Z',
      });
      await client.customers.listContactGroups(sort: 'updatedAt');
      client.close();
    });

    test('invalid arguments and the stream', () async {
      final client = clientFor();
      final customers = client.customers;
      await rejected(() => customers.listContactGroups(limit: 101));
      await rejected(() => customers.listContactGroups(limit: 0));
      await rejected(() => customers.listContactGroups(sort: 'code'));
      await rejected(() => customers.listContactGroups(q: ''));
      await rejected(() => customers.listContactGroups(q: 'x' * 65));
      expect(() => customers.contactGroups(limit: 101), throwsArgumentError);
      cloud.script('GET', groupsRoot, [
        okList([groupJson()], next: 'n'),
      ], okList([groupJson()]));
      expect(await customers.contactGroups(limit: 1).length, 2);
      expect(cloud.requests[1].query['cursor'], 'n');
      client.close();
    });
  });

  group('contact writes', () {
    test('createContact: headers, body, ETag, Location id, warnings', () async {
      cloud.reply('POST', contactsRoot, createdContact());
      final client = clientFor();
      final result = await client.customers.createContact(
        {
          'person': {'firstName': pFirst},
          'profilingOptOut': true,
          'fidelityCards': [
            {'code': pCode},
          ],
        },
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(result.id, contactId);
      expect(result.etag, etag);
      expect(result.value.warnings, hasLength(1));
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers['idempotency-key'], idemKey);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers['content-type'], startsWith('application/json'));
      expect(request.json, {
        'person': {'firstName': pFirst},
        'profilingOptOut': true,
        'fidelityCards': [
          {'code': pCode},
        ],
      });
      client.close();
    });

    test('createContact: invalid arguments send nothing', () async {
      final client = clientFor();
      final customers = client.customers;
      Future<Object?> create(Json body, {String? op, String? key}) =>
          customers.createContact(
            body,
            operatorId: op ?? operatorId,
            idempotencyKey: key ?? idemKey,
          );
      await rejected(() => create({}, op: 'not-an-operator'));
      await rejected(() => create({}, key: 'not-a-uuid'));
      await rejected(
        () => create({
          'person': {'firstName': pFirst},
          'profilingOptOut': false,
        }),
        values: [pFirst],
      );
      await rejected(() => create({'x': Object()}));
      client.close();
    });

    test('createContact: errors of the cloud are typed', () async {
      final client = clientFor();
      Future<Object?> create() => client.customers.createContact(
        {'company': {}},
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      cloud.reply('POST', contactsRoot, conflict('account.email', 'taken'));
      await expectLater(
        create(),
        throwsA(
          isA<StoreConflictException>()
              .having(
                (e) => e.hasDetail('account.email', 'taken'),
                'taken',
                true,
              )
              .having((e) => e.isIdempotencyPending, 'pending', false)
              .having((e) => e.isIdempotencyKeyReused, 'reused', false)
              .having((e) => e.requestId, 'requestId', 'req-409'),
        ),
      );
      cloud.reply(
        'POST',
        contactsRoot,
        errorReply(403, 'OPERATOR_NOT_ALLOWED'),
      );
      await expectLater(
        create(),
        throwsA(isA<StoreOperatorNotAllowedException>()),
      );
      cloud.reply(
        'POST',
        contactsRoot,
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'profilingOptOut', 'issue': 'forbidden'},
          ],
        ),
      );
      await expectLater(
        create(),
        throwsA(
          isA<StoreValidationException>().having(
            (e) => e.hasDetail('profilingOptOut', 'forbidden'),
            'detail',
            true,
          ),
        ),
      );
      client.close();
    });

    test('createContact: a response without Location or ETag', () async {
      final client = clientFor();
      Future<Object?> create() => client.customers.createContact(
        {'company': {}},
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      cloud.reply(
        'POST',
        contactsRoot,
        okOne(contactJson(), tag: etag, status: 201),
      );
      await expectLater(
        create(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply(
        'POST',
        contactsRoot,
        okOne(
          contactJson(),
          tag: etag,
          status: 201,
          where: '$cardsRoot/$contactId',
        ),
      );
      await expectLater(
        create(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      cloud.reply(
        'POST',
        contactsRoot,
        okOne(contactJson(), status: 201, where: '$contactsRoot/$contactId'),
      );
      await expectLater(
        create(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test(
      'updateContact: If-Match, merge patch, new ETag, 412 and 409',
      () async {
        cloud.reply(
          'PATCH',
          '$contactsRoot/$contactId',
          okOne(contactJson(), tag: nextEtag),
        );
        final client = clientFor();
        final patch = {
          'notes': null,
          'fidelityCards': [
            {'code': pCode},
          ],
        };
        final result = await client.customers.updateContact(
          contactId,
          patch,
          operatorId: operatorId,
          ifMatch: etag,
        );
        expect(result.etag, nextEtag);
        expect(result.value.id, contactId);
        final request = cloud.requests.single;
        expect(request.method, 'PATCH');
        expect(request.headers['if-match'], etag);
        expect(request.headers['x-operator-id'], operatorId);
        expect(request.headers.containsKey('idempotency-key'), isFalse);
        expect(request.json, patch);
        cloud.reply(
          'PATCH',
          '$contactsRoot/$contactId',
          errorReply(412, 'PRECONDITION_FAILED'),
        );
        Future<Object?> update(Json body, {String? tag}) =>
            client.customers.updateContact(
              contactId,
              body,
              operatorId: operatorId,
              ifMatch: tag ?? etag,
            );
        await expectLater(
          update({}),
          throwsA(isA<StorePreconditionFailedException>()),
        );
        cloud.reply(
          'PATCH',
          '$contactsRoot/$contactId',
          conflict('trashed', 'incorrect'),
        );
        await expectLater(update({}), throwsA(isA<StoreConflictException>()));
        final sent = cloud.requests.length;
        await rejected(() => update({}, tag: 'W/$etag'));
        await rejected(() => update({'profilingOptOut': false}));
        await rejected(
          () => client.customers.updateContact(
            'bad',
            {},
            operatorId: operatorId,
            ifMatch: etag,
          ),
        );
        await rejected(
          () => client.customers.updateContact(
            contactId,
            {},
            operatorId: 'bad',
            ifMatch: etag,
          ),
        );
        expect(cloud.requests.length, sent);
        client.close();
      },
    );

    test('trashContact: no body, If-Match, the trashed contact', () async {
      cloud.reply(
        'POST',
        '$contactsRoot/$contactId/trash',
        okOne(contactJson(trashed: true), tag: nextEtag),
      );
      final client = clientFor();
      final trashed = await client.customers.trashContact(
        contactId,
        operatorId: operatorId,
        ifMatch: etag,
      );
      expect(trashed.trashed, isTrue);
      final request = cloud.requests.single;
      expect(request.body, isEmpty);
      expect(request.headers['if-match'], etag);
      expect(request.headers['x-operator-id'], operatorId);
      cloud.reply(
        'POST',
        '$contactsRoot/$contactId/trash',
        errorReply(409, 'CONFLICT'),
      );
      await expectLater(
        client.customers.trashContact(
          contactId,
          operatorId: operatorId,
          ifMatch: etag,
        ),
        throwsA(isA<StoreConflictException>()),
      );
      await rejected(
        () => client.customers.trashContact(
          'x',
          operatorId: operatorId,
          ifMatch: etag,
        ),
      );
      client.close();
    });
  });

  group('points adjustment of a simple card', () {
    String pathFor(String code) =>
        '/${Uri(pathSegments: ['v1', 'store-context', 'contacts', contactId, 'fidelity-cards', code, 'points-adjustments']).path}';

    Future<StoreContactPoints> adjust(
      StoreClient client,
      String code, {
      int delta = 5,
      String? reason,
      String? op,
      String? key,
    }) => client.customers.adjustContactPoints(
      contactId,
      code,
      delta: delta,
      reason: reason,
      operatorId: op ?? operatorId,
      idempotencyKey: key ?? idemKey,
    );

    test('the code travels as one encoded path segment', () async {
      const code = 'A/B C%1|é?#';
      cloud.reply('POST', pathFor(code), okOne({'code': code, 'points': 17}));
      final client = clientFor();
      final result = await adjust(client, code, delta: -3, reason: 'cassa');
      expect(result.code, code);
      expect(result.points, 17);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.uri.pathSegments, [
        'v1',
        'store-context',
        'contacts',
        contactId,
        'fidelity-cards',
        code,
        'points-adjustments',
      ]);
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers['idempotency-key'], idemKey);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.json, {'delta': -3, 'reason': 'cassa'});
      client.close();
    });

    test('the reason is optional and the limits are inclusive', () async {
      final padded = '${' ' * 63}X';
      cloud.reply('POST', pathFor('X'), okOne({'code': 'X', 'points': 1}));
      cloud.reply(
        'POST',
        pathFor(padded),
        okOne({'code': padded, 'points': 1}),
      );
      final client = clientFor();
      await adjust(client, 'X', delta: 1000000);
      await adjust(client, 'X', delta: -1000000, reason: 'r' * 200);
      await adjust(client, padded); // used as stored, not trimmed
      expect(cloud.requests[0].json, {'delta': 1000000});
      expect((cloud.requests[1].json! as Map)['reason'], 'r' * 200);
      client.close();
    });

    test('invalid arguments send nothing and never quote the code', () async {
      final client = clientFor();
      await rejected(() => adjust(client, 'X', delta: 0));
      await rejected(() => adjust(client, 'X', delta: 1000001));
      await rejected(() => adjust(client, 'X', delta: -1000001));
      await rejected(() => adjust(client, ''));
      await rejected(() => adjust(client, 'x' * 65));
      await rejected(() => adjust(client, '.'));
      await rejected(() => adjust(client, '..'));
      await rejected(() => adjust(client, 'a\nb'), values: ['a\nb']);
      await rejected(() => adjust(client, pCode, reason: ''), values: [pCode]);
      await rejected(() => adjust(client, pCode, reason: 'r' * 201));
      await rejected(() => adjust(client, pCode, reason: 'a\u0000b'));
      await rejected(() => adjust(client, pCode, op: 'x'));
      await rejected(() => adjust(client, pCode, key: 'x'));
      await rejected(
        () => client.customers.adjustContactPoints(
          'x',
          pCode,
          delta: 1,
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
      );
      client.close();
    });

    test('the conflicts of the cloud are typed', () async {
      final client = clientFor();
      cloud.reply('POST', pathFor('ADV'), conflict('code', 'advancedCard'));
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.hasDetail('code', 'advancedCard'),
            'advancedCard',
            true,
          ),
        ),
      );
      cloud.reply('POST', pathFor('ADV'), conflict('points', 'insufficient'));
      await expectLater(
        adjust(client, 'ADV', delta: -50),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.hasDetail('points', 'insufficient'),
            'insufficient',
            true,
          ),
        ),
      );
      // The first request never finished: the key is held, nothing applied.
      cloud.reply(
        'POST',
        pathFor('ADV'),
        conflict('Idempotency-Key', 'pending'),
      );
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isIdempotencyPending,
            'pending',
            true,
          ),
        ),
      );
      // Any other 409 without details is not "pending".
      cloud.reply('POST', pathFor('ADV'), errorReply(409, 'CONFLICT'));
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.isIdempotencyPending,
            'pending',
            false,
          ),
        ),
      );
      cloud.reply(
        'POST',
        pathFor('ADV'),
        conflict('Idempotency-Key', 'reused'),
      );
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isIdempotencyKeyReused, 'reused', true)
              .having((e) => e.isIdempotencyPending, 'pending', false),
        ),
      );
      cloud.reply('POST', pathFor('ADV'), errorReply(404, 'NOT_FOUND'));
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(isA<StoreNotFoundException>()),
      );
      cloud.reply(
        'POST',
        pathFor('ADV'),
        errorReply(403, 'OPERATOR_NOT_ALLOWED'),
      );
      await expectLater(
        adjust(client, 'ADV'),
        throwsA(isA<StoreOperatorNotAllowedException>()),
      );
      client.close();
    });
  });

  group('cards reads', () {
    test('listFidelityCards: no query by default', () async {
      cloud.reply('GET', cardsRoot, okList([cardJson()], limit: 50));
      final client = clientFor();
      final page = await client.customers.listFidelityCards();
      expect(page.items.single.id, cardId);
      expect(page.info.limit, 50);
      expect(cloud.requests.single.query, isEmpty);
      client.close();
    });

    test('listFidelityCards: code with special characters, filters', () async {
      cloud.reply('GET', cardsRoot, okList([]));
      final client = clientFor();
      await client.customers.listFidelityCards(
        limit: 100,
        cursor: 'k',
        sort: '-createdAt',
        code: ' A/B&C=D+E%F é ',
        cardTypeId: 'type_1-x',
        enabled: false,
        updatedSince: DateTime.utc(2026, 11, 23, 10, 0, 0, 7, 8),
      );
      expect(cloud.requests.single.query, {
        'limit': '100',
        'cursor': 'k',
        'sort': '-createdAt',
        'code': ' A/B&C=D+E%F é ',
        'cardTypeId': 'type_1-x',
        'enabled': 'false',
        'updatedSince': '2026-11-23T10:00:00.007Z',
      });
      for (final sort in ['code', '-code', 'createdAt', 'updatedAt']) {
        await client.customers.listFidelityCards(sort: sort, enabled: true);
      }
      expect(cloud.requests.last.query['enabled'], 'true');
      client.close();
    });

    test('invalid arguments send nothing and never quote the code', () async {
      final client = clientFor();
      final customers = client.customers;
      await rejected(() => customers.listFidelityCards(limit: 0));
      await rejected(() => customers.listFidelityCards(limit: 101));
      await rejected(() => customers.listFidelityCards(sort: 'q'));
      await rejected(() => customers.listFidelityCards(code: ''));
      await rejected(() => customers.listFidelityCards(code: '   '));
      await rejected(
        () => customers.listFidelityCards(code: 'a|$pCode'),
        values: [pCode],
      );
      await rejected(() => customers.listFidelityCards(code: 'x' * 65));
      await rejected(() => customers.listFidelityCards(code: '...'));
      await rejected(() => customers.listFidelityCards(code: 'a\tb'));
      await rejected(() => customers.listFidelityCards(cardTypeId: 'a b'));
      await rejected(() => customers.listFidelityCards(cardTypeId: ''));
      expect(() => customers.fidelityCards(limit: 101), throwsArgumentError);
      expect(() => customers.fidelityCards(code: '|'), throwsArgumentError);
      // A trailing line break is trimmed by the cloud, so it is accepted.
      cloud.reply('GET', cardsRoot, okList([]));
      await customers.listFidelityCards(code: 'ABC\n');
      client.close();
    });

    test('fidelityCards: all pages and the guard', () async {
      cloud.script('GET', cardsRoot, [
        okList([cardJson()], next: 'p2'),
      ], okList([cardJson(id: '665f00000000000000000099')]));
      final client = clientFor();
      final ids = [
        await for (final c in client.customers.fidelityCards(
          limit: 1,
          code: 'ABC',
        ))
          c.id,
      ];
      expect(ids, [cardId, '665f00000000000000000099']);
      expect(cloud.requests[1].query, {
        'limit': '1',
        'code': 'ABC',
        'cursor': 'p2',
      });
      cloud.reply('GET', cardsRoot, okList([cardJson()], next: 'same'));
      await expectLater(
        client.customers.fidelityCards().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test('getFidelityCard: ETag, 404, id checked', () async {
      cloud.reply('GET', '$cardsRoot/$cardId', okOne(cardJson(), tag: etag));
      final client = clientFor();
      final read = await client.customers.getFidelityCard(cardId);
      expect(read.etag, etag);
      expect(read.value.balance, 12.5);
      await rejected(() => client.customers.getFidelityCard('nope'));
      cloud.reply('GET', '$cardsRoot/$cardId', errorReply(404, 'NOT_FOUND'));
      await expectLater(
        client.customers.getFidelityCard(cardId),
        throwsA(isA<StoreNotFoundException>()),
      );
      client.close();
    });

    test('movements: page, stream, limits', () async {
      cloud.script('GET', '$cardsRoot/$cardId/movements', [
        okList([movementJson()], next: 'm2', limit: 1),
        okList([movementJson(id: 'm2')], limit: 1),
      ], okList([]));
      final client = clientFor();
      final page = await client.customers.listFidelityCardMovements(
        cardId,
        limit: 100,
        cursor: 'x y',
      );
      expect(page.items.single.operator!.store, isTrue);
      expect(cloud.requests.single.query, {'limit': '100', 'cursor': 'x y'});
      final ids = [
        await for (final m in client.customers.fidelityCardMovements(
          cardId,
          limit: 1,
        ))
          m.id,
      ];
      expect(ids, ['m2']);
      await rejected(
        () => client.customers.listFidelityCardMovements(cardId, limit: 0),
      );
      await rejected(
        () => client.customers.listFidelityCardMovements(cardId, limit: 101),
      );
      await rejected(() => client.customers.listFidelityCardMovements('nope'));
      expect(
        () => client.customers.fidelityCardMovements(cardId, limit: 101),
        throwsArgumentError,
      );
      expect(
        () => client.customers.fidelityCardMovements('nope'),
        throwsArgumentError,
      );
      client.close();
    });
  });

  group('card writes', () {
    Future<StoreCreated<StoreFidelityCard>> create(
      StoreClient client, {
      String code = pAdvCode,
      String cardTypeId = 'type-1',
      bool? enabled,
      num? initialBalance,
      Map<String, int>? initialPoints,
      List<String>? contactIds,
      String? op,
      String? key,
    }) => client.customers.createFidelityCard(
      code: code,
      cardTypeId: cardTypeId,
      enabled: enabled,
      initialBalance: initialBalance,
      initialPoints: initialPoints,
      contactIds: contactIds,
      operatorId: op ?? operatorId,
      idempotencyKey: key ?? idemKey,
    );

    test('createFidelityCard: full body, headers, Location id', () async {
      cloud.reply('POST', cardsRoot, createdCard());
      final client = clientFor();
      final result = await create(
        client,
        enabled: false,
        initialBalance: 20.5,
        initialPoints: {'col-1': 100, 'col_2': 1},
        contactIds: [contactId, otherContactId],
      );
      expect(result.id, cardId);
      expect(result.etag, etag);
      expect(result.value.code, pAdvCode);
      final request = cloud.requests.single;
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers['idempotency-key'], idemKey);
      expect(request.json, {
        'code': pAdvCode,
        'cardTypeId': 'type-1',
        'enabled': false,
        'initialBalance': 20.5,
        'initialPoints': [
          {'collectionId': 'col-1', 'points': 100},
          {'collectionId': 'col_2', 'points': 1},
        ],
        'contactIds': [contactId, otherContactId],
      });
      client.close();
    });

    test('createFidelityCard: only the mandatory fields', () async {
      cloud.reply('POST', cardsRoot, createdCard());
      final client = clientFor();
      await create(client, code: '  ABC  ');
      await create(
        client,
        initialBalance: 5,
        initialPoints: {},
        contactIds: [],
      );
      expect(cloud.requests[0].json, {
        'code': '  ABC  ',
        'cardTypeId': 'type-1',
      });
      expect(cloud.requests[1].json, {
        'code': pAdvCode,
        'cardTypeId': 'type-1',
        'initialBalance': 5,
        'initialPoints': <Object?>[],
        'contactIds': <Object?>[],
      });
      client.close();
    });

    test('createFidelityCard: amounts with two decimals only', () async {
      cloud.reply('POST', cardsRoot, createdCard());
      final client = clientFor();
      for (final ok in [0.01, 4.35, 12.5, 19.99, 1000000, 1000000.0, 7]) {
        await create(client, initialBalance: ok);
      }
      expect(cloud.requests, hasLength(7));
      for (final bad in <num>[
        0,
        -1,
        0.001,
        1.005,
        0.1 + 0.2,
        1000000.01,
        double.nan,
        double.infinity,
        double.negativeInfinity,
      ]) {
        await rejected(
          () => create(client, initialBalance: bad),
          reason: '$bad',
        );
      }
      client.close();
    });

    test('createFidelityCard: invalid arguments send nothing', () async {
      final client = clientFor();
      await rejected(() => create(client, code: ''));
      await rejected(() => create(client, code: ' \t '));
      await rejected(
        () => create(client, code: 'a|$pAdvCode'),
        values: [pAdvCode],
      );
      await rejected(() => create(client, code: 'x' * 65));
      await rejected(() => create(client, code: '.'));
      await rejected(() => create(client, code: 'a\u0001'));
      await rejected(() => create(client, cardTypeId: ''));
      await rejected(() => create(client, cardTypeId: 'a/b'));
      await rejected(() => create(client, op: 'x'));
      await rejected(() => create(client, key: 'x'));
      await rejected(
        () => create(
          client,
          initialPoints: {for (var i = 0; i < 21; i++) 'c$i': 1},
        ),
      );
      await rejected(() => create(client, initialPoints: {'bad id': 1}));
      await rejected(() => create(client, initialPoints: {'c': 0}));
      await rejected(() => create(client, initialPoints: {'c': -2}));
      await rejected(() => create(client, initialPoints: {'c': 1000001}));
      await rejected(
        () => create(
          client,
          contactIds: [
            for (var i = 0; i < 21; i++) '665f${i.toString().padLeft(20, '0')}',
          ],
        ),
      );
      await rejected(() => create(client, contactIds: [contactId, contactId]));
      await rejected(() => create(client, contactIds: ['nope']));
      cloud.reply('POST', cardsRoot, createdCard());
      await create(
        client,
        initialPoints: {for (var i = 0; i < 20; i++) 'c$i': 1000000},
        contactIds: [
          for (var i = 0; i < 20; i++) '665f${i.toString().padLeft(20, '0')}',
        ],
      );
      client.close();
    });

    test('createFidelityCard: conflicts, pending key and reused key', () async {
      final client = clientFor();
      cloud.reply('POST', cardsRoot, conflict('code', 'taken'));
      await expectLater(
        create(client),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.hasDetail('code', 'taken'),
            'taken',
            true,
          ),
        ),
      );
      cloud.reply('POST', cardsRoot, conflict('Idempotency-Key', 'pending'));
      await expectLater(
        create(client, initialBalance: 10),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isIdempotencyPending, 'pending', true)
              .having((e) => e.isIdempotencyKeyReused, 'reused', false)
              .having((e) => e.statusCode, 'status', 409),
        ),
      );
      cloud.reply('POST', cardsRoot, conflict('Idempotency-Key', 'reused'));
      await expectLater(
        create(client, initialBalance: 11),
        throwsA(
          isA<StoreConflictException>()
              .having((e) => e.isIdempotencyKeyReused, 'reused', true)
              .having((e) => e.isIdempotencyPending, 'pending', false),
        ),
      );
      cloud.reply(
        'POST',
        cardsRoot,
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'contactIds.0', 'issue': 'notFound'},
          ],
        ),
      );
      await expectLater(
        create(client, contactIds: [contactId]),
        throwsA(
          isA<StoreValidationException>().having(
            (e) => e.hasDetail('contactIds.0', 'notFound'),
            'detail',
            true,
          ),
        ),
      );
      client.close();
    });

    test('updateFidelityCard: body, If-Match, errors', () async {
      cloud.reply(
        'PATCH',
        '$cardsRoot/$cardId',
        okOne(cardJson(), tag: nextEtag),
      );
      final client = clientFor();
      Future<StoreVersioned<StoreFidelityCard>> update({
        String? type,
        bool? enabled,
        String? tag,
        String? op,
      }) => client.customers.updateFidelityCard(
        cardId,
        cardTypeId: type,
        enabled: enabled,
        operatorId: op ?? operatorId,
        ifMatch: tag ?? etag,
      );
      final result = await update(type: 'type-2', enabled: false);
      expect(result.etag, nextEtag);
      await update(enabled: true);
      await update(type: 'type-3');
      expect(cloud.requests[0].json, {
        'cardTypeId': 'type-2',
        'enabled': false,
      });
      expect(cloud.requests[1].json, {'enabled': true});
      expect(cloud.requests[2].json, {'cardTypeId': 'type-3'});
      expect(cloud.requests[0].headers['if-match'], etag);
      expect(cloud.requests[0].headers['x-operator-id'], operatorId);
      expect(cloud.requests[0].headers.containsKey('idempotency-key'), isFalse);
      await rejected(() => update());
      await rejected(() => update(type: 'bad type'));
      await rejected(() => update(enabled: true, tag: 'nope'));
      await rejected(() => update(enabled: true, op: 'nope'));
      await rejected(
        () => client.customers.updateFidelityCard(
          'x',
          enabled: true,
          operatorId: operatorId,
          ifMatch: etag,
        ),
      );
      cloud.reply(
        'PATCH',
        '$cardsRoot/$cardId',
        conflict('balance', 'notEmpty'),
      );
      await expectLater(
        update(type: 'type-9'),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.hasDetail('balance', 'notEmpty'),
            'notEmpty',
            true,
          ),
        ),
      );
      cloud.reply(
        'PATCH',
        '$cardsRoot/$cardId',
        errorReply(412, 'PRECONDITION_FAILED'),
      );
      await expectLater(
        update(enabled: false),
        throwsA(isA<StorePreconditionFailedException>()),
      );
      cloud.reply(
        'PATCH',
        '$cardsRoot/$cardId',
        errorReply(
          422,
          'VALIDATION_ERROR',
          details: [
            {'field': 'code', 'issue': 'notAllowed'},
          ],
        ),
      );
      await expectLater(
        update(enabled: false),
        throwsA(isA<StoreValidationException>()),
      );
      client.close();
    });

    group('adjustFidelityCard', () {
      final path = '$cardsRoot/$cardId/adjustments';

      Future<StoreFidelityCard> adjust(
        StoreClient client, {
        num? balance,
        Map<String, int>? points,
        String? reason,
        String? op,
        String? key,
      }) => client.customers.adjustFidelityCard(
        cardId,
        balanceDelta: balance,
        pointsDeltas: points,
        reason: reason,
        operatorId: op ?? operatorId,
        idempotencyKey: key ?? idemKey,
      );

      test('credit and points: body, headers, the new balances', () async {
        cloud.reply('POST', path, okOne(cardJson(), tag: etag));
        final client = clientFor();
        final card = await adjust(
          client,
          balance: -4.5,
          points: {'col-1': 5, 'col-2': -3},
          reason: 'cassa',
        );
        expect(card.balance, 12.5);
        final request = cloud.requests.single;
        expect(request.method, 'POST');
        expect(request.headers['x-operator-id'], operatorId);
        expect(request.headers['idempotency-key'], idemKey);
        expect(request.headers.containsKey('if-match'), isFalse);
        expect(request.json, {
          'balanceDelta': -4.5,
          'pointsDeltas': [
            {'collectionId': 'col-1', 'delta': 5},
            {'collectionId': 'col-2', 'delta': -3},
          ],
          'reason': 'cassa',
        });
        client.close();
      });

      test(
        'only credit, only points; a response without ETag is fine',
        () async {
          cloud.reply('POST', path, okOne(cardJson()));
          final client = clientFor();
          await adjust(client, balance: 1000000);
          await adjust(client, balance: -0.01);
          await adjust(client, points: {'c': -1000000});
          expect(cloud.requests[0].json, {'balanceDelta': 1000000});
          expect(cloud.requests[2].json, {
            'pointsDeltas': [
              {'collectionId': 'c', 'delta': -1000000},
            ],
          });
          client.close();
        },
      );

      test('invalid arguments send nothing', () async {
        final client = clientFor();
        await rejected(() => adjust(client));
        await rejected(() => adjust(client, points: {}));
        await rejected(() => adjust(client, balance: 0));
        await rejected(() => adjust(client, balance: 0.001));
        await rejected(() => adjust(client, balance: 1000000.01));
        await rejected(() => adjust(client, balance: -1000000.01));
        await rejected(() => adjust(client, balance: double.nan));
        await rejected(() => adjust(client, balance: 0.1 + 0.2));
        await rejected(() => adjust(client, points: {'c': 0}));
        await rejected(() => adjust(client, points: {'c': 1000001}));
        await rejected(() => adjust(client, points: {'bad id': 1}));
        await rejected(
          () => adjust(client, points: {for (var i = 0; i < 21; i++) 'c$i': 1}),
        );
        await rejected(() => adjust(client, balance: 1, reason: ''));
        await rejected(() => adjust(client, balance: 1, reason: ' '));
        await rejected(() => adjust(client, balance: 1, reason: 'r' * 201));
        await rejected(() => adjust(client, balance: 1, reason: 'a\nb\u0000'));
        await rejected(() => adjust(client, balance: 1, op: 'x'));
        await rejected(() => adjust(client, balance: 1, key: 'x'));
        await rejected(
          () => client.customers.adjustFidelityCard(
            'x',
            balanceDelta: 1,
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
        );
        client.close();
      });

      test('insufficient, not allowed, pending, reused', () async {
        final client = clientFor();
        cloud.reply('POST', path, conflict('balance', 'insufficient'));
        await expectLater(
          adjust(client, balance: -50),
          throwsA(
            isA<StoreConflictException>().having(
              (e) => e.hasDetail('balance', 'insufficient'),
              'insufficient',
              true,
            ),
          ),
        );
        cloud.reply('POST', path, conflict('points.col-1', 'insufficient'));
        await expectLater(
          adjust(client, points: {'col-1': -50}),
          throwsA(
            isA<StoreConflictException>().having(
              (e) => e.hasDetail('points.col-1', 'insufficient'),
              'insufficient',
              true,
            ),
          ),
        );
        cloud.reply(
          'POST',
          path,
          errorReply(
            422,
            'VALIDATION_ERROR',
            details: [
              {'field': 'balanceDelta', 'issue': 'notAllowed'},
            ],
          ),
        );
        await expectLater(
          adjust(client, balance: 1),
          throwsA(isA<StoreValidationException>()),
        );
        cloud.reply('POST', path, conflict('Idempotency-Key', 'pending'));
        await expectLater(
          adjust(client, balance: 1),
          throwsA(
            isA<StoreConflictException>().having(
              (e) => e.isIdempotencyPending,
              'pending',
              true,
            ),
          ),
        );
        cloud.reply('POST', path, conflict('Idempotency-Key', 'reused'));
        await expectLater(
          adjust(client, balance: 2),
          throwsA(
            isA<StoreConflictException>().having(
              (e) => e.isIdempotencyKeyReused,
              'reused',
              true,
            ),
          ),
        );
        cloud.reply('POST', path, errorReply(404, 'NOT_FOUND'));
        await expectLater(
          adjust(client, balance: 1),
          throwsA(isA<StoreNotFoundException>()),
        );
        cloud.reply('POST', path, errorReply(403, 'OPERATOR_NOT_ALLOWED'));
        await expectLater(
          adjust(client, balance: 1),
          throwsA(isA<StoreOperatorNotAllowedException>()),
        );
        client.close();
      });
    });
  });

  group('writes are never retried', () {
    test(
      'a 503, a 500, a 429 and a dropped connection send one request',
      () async {
        final client = clientFor();
        final customers = client.customers;
        final adjustments = '$cardsRoot/$cardId/adjustments';
        final calls = <String, (String, String, Future<Object?> Function())>{
          'create contact': (
            'POST',
            contactsRoot,
            () => customers.createContact(
              {'company': {}},
              operatorId: operatorId,
              idempotencyKey: idemKey,
            ),
          ),
          'update contact': (
            'PATCH',
            '$contactsRoot/$contactId',
            () => customers.updateContact(
              contactId,
              {'notes': 'x'},
              operatorId: operatorId,
              ifMatch: etag,
            ),
          ),
          'trash contact': (
            'POST',
            '$contactsRoot/$contactId/trash',
            () => customers.trashContact(
              contactId,
              operatorId: operatorId,
              ifMatch: etag,
            ),
          ),
          'points': (
            'POST',
            '/${Uri(pathSegments: ['v1', 'store-context', 'contacts', contactId, 'fidelity-cards', 'C', 'points-adjustments']).path}',
            () => customers.adjustContactPoints(
              contactId,
              'C',
              delta: 1,
              operatorId: operatorId,
              idempotencyKey: idemKey,
            ),
          ),
          'create card': (
            'POST',
            cardsRoot,
            () => customers.createFidelityCard(
              code: 'C',
              cardTypeId: 't',
              initialBalance: 5,
              operatorId: operatorId,
              idempotencyKey: idemKey,
            ),
          ),
          'update card': (
            'PATCH',
            '$cardsRoot/$cardId',
            () => customers.updateFidelityCard(
              cardId,
              enabled: true,
              operatorId: operatorId,
              ifMatch: etag,
            ),
          ),
          'adjust card': (
            'POST',
            adjustments,
            () => customers.adjustFidelityCard(
              cardId,
              balanceDelta: 5,
              operatorId: operatorId,
              idempotencyKey: idemKey,
            ),
          ),
        };
        final failures = <Reply?, Matcher>{
          errorReply(503, 'SERVICE_UNAVAILABLE'):
              isA<StoreServiceUnavailableException>(),
          errorReply(500, 'INTERNAL_ERROR'): isA<StoreServerException>(),
          errorReply(
            429,
            'RATE_LIMITED',
            headers: {'retry-after': '7'},
          ): isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            const Duration(seconds: 7),
          ),
          null: isA<StoreNetworkException>(),
        };
        for (final entry in calls.entries) {
          final (method, path, call) = entry.value;
          for (final failure in failures.entries) {
            final before = cloud.requests.length;
            if (failure.key == null) {
              cloud.route(
                method,
                path,
                (_, response) async => (await response.detachSocket(
                  writeHeaders: false,
                )).destroy(),
              );
            } else {
              cloud.reply(method, path, failure.key!);
            }
            await expectLater(
              call(),
              throwsA(failure.value),
              reason: entry.key,
            );
            expect(cloud.requests.length, before + 1, reason: entry.key);
          }
        }
        client.close();
      },
    );
  });

  group('privacy', () {
    test('errors and argument errors never carry personal data', () async {
      final client = clientFor();
      cloud.reply('GET', contactsRoot, errorReply(422, 'VALIDATION_ERROR'));
      Object? caught;
      try {
        await client.customers.listContacts(q: pName);
      } on StoreApiException catch (e) {
        caught = e;
      }
      final text = caught.toString();
      for (final value in personal) {
        expect(text, isNot(contains(value)), reason: value);
      }
      expect(cloud.requests.single.query['q'], pName);
      for (final bad in [
        () => client.customers.listFidelityCards(code: 'a|$pCode'),
        () => client.customers.listContacts(q: '$pName${'x' * 100}'),
        () => client.customers.adjustContactPoints(
          contactId,
          '$pCode\u0000',
          delta: 1,
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        () => client.customers.createFidelityCard(
          code: '$pAdvCode|',
          cardTypeId: 't',
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
      ]) {
        await expectLater(
          bad(),
          throwsA(
            isA<ArgumentError>().having(
              (e) => e.toString(),
              'text',
              allOf([for (final v in personal) isNot(contains(v))]),
            ),
          ),
        );
      }
      client.close();
    });

    test('network errors never carry the code, the search or the path', () async {
      const code = 'CODE/ZZ 777?#';
      final adjustPath =
          '/${Uri(pathSegments: ['v1', 'store-context', 'contacts', contactId, 'fidelity-cards', code, 'points-adjustments']).path}';
      final calls =
          <String, (String, String, Future<Object?> Function(StoreClient))>{
            'points': (
              'POST',
              adjustPath,
              (c) => c.customers.adjustContactPoints(
                contactId,
                code,
                delta: 1,
                operatorId: operatorId,
                idempotencyKey: idemKey,
              ),
            ),
            'cards': (
              'GET',
              cardsRoot,
              (c) => c.customers.listFidelityCards(code: code),
            ),
            'contacts': (
              'GET',
              contactsRoot,
              (c) => c.customers.listContacts(q: pName),
            ),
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
                ? await Future<void>.delayed(const Duration(milliseconds: 600))
                : (await response.detachSocket(writeHeaders: false)).destroy(),
          );
          StoreNetworkException? caught;
          try {
            await call(client);
          } on StoreNetworkException catch (e) {
            caught = e;
          }
          expect(caught, isNotNull, reason: entry.key);
          expect(caught!.isTimeout, timeout, reason: entry.key);
          expect(caught.causeType, isNotNull);
          final text = '$caught ${caught.message} ${caught.causeType}';
          for (final secret in [
            code,
            'CODE',
            'ZZ',
            '777',
            pName,
            'Zorblax',
            '?',
            '#',
            'q=',
            'code=',
          ]) {
            expect(
              text,
              isNot(contains(secret)),
              reason: '${entry.key} $secret',
            );
          }
          expect(text, contains('/v1/store-context/'));
          client.close();
        }
      }
    });

    test('the route label of a network error templates identifiers', () async {
      final client = StoreClient(
        baseUri: cloud.baseUri.replace(path: '/prefix'),
        keyProvider: () async => secretKey,
        timeout: const Duration(seconds: 5),
      );
      cloud.route(
        'POST',
        '/prefix/v1/store-context/contacts/$contactId/fidelity-cards/abc/points-adjustments',
        (_, response) async =>
            (await response.detachSocket(writeHeaders: false)).destroy(),
      );
      await expectLater(
        client.customers.adjustContactPoints(
          contactId,
          'abc',
          delta: 1,
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        throwsA(
          isA<StoreNetworkException>().having(
            (e) => e.message,
            'message',
            startsWith(
              'POST /{id}/v1/store-context/contacts/{id}/fidelity-cards/{id}/points-adjustments failed',
            ),
          ),
        ),
      );
      client.close();
    });

    test(
      'the body of a request is not written anywhere by the client',
      () async {
        cloud.reply('POST', contactsRoot, createdContact());
        final client = clientFor();
        final result = await client.customers.createContact(
          {
            'person': {'firstName': pFirst, 'lastName': pLast},
            'account': {'email': pMail},
          },
          operatorId: operatorId,
          idempotencyKey: idemKey,
        );
        expect(jsonEncode(cloud.requests.single.json), contains(pMail));
        expect('$result ${result.value}', isNot(contains(pMail)));
        client.close();
      },
    );
  });
}
