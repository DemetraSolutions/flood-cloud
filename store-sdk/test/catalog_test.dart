import 'dart:math';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:flood_store_sdk/src/json.dart'
    show deepFreeze, isoMillisOrNull, uuidV4;
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

const productId = '665f00000000000000000001';
const categoryId = '665f00000000000000000002';
const brandId = '665f00000000000000000003';
const groupId = '665f00000000000000000004';
const operatorId = '665f0000000000000000000A';
const idemKey = '00000000-0000-4000-8000-000000000001';
final etag = '"${'A' * 43}"';
final nextEtag = '"${'B' * 43}"';
const root = '/v1/store-context/catalog';

Map<String, Object?> productJson({String id = productId}) => {
  'id': id,
  'family': 'products',
  'type': 'product',
  'isModifier': false,
  'enabled': true,
  'code': 'ACQ',
  'name': {'it': 'Acqua', 'en': 7},
  'shortName': {'it': 'Acq'},
  'description': {'it': ''},
  'brandId': brandId,
  'categoryIds': [categoryId, 3],
  'prices': [
    {
      'id': 'price-1',
      'priceListId': 'list-1',
      'currency': 'EUR',
      'taxId': 'tax-001',
      'net': 10,
      'gross': 12.2,
      'discount': 0,
    },
    'skipped',
  ],
  'places': [
    {'placeId': 'p1'},
  ],
  'editable': true,
  'placeEditable': true,
  'trashed': false,
  'trashedAt': null,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.000Z',
  'futureField': {'x': 1},
};

Map<String, Object?> categoryJson({String id = categoryId}) => {
  'id': id,
  'name': {'it': 'Bevande'},
  'description': {'it': ''},
  'enabled': true,
  'position': 1,
  'parentId': null,
  'parentHidden': false,
  'depth': 0,
  'cyclic': false,
  'editable': true,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.000Z',
};

Map<String, Object?> brandJson({String id = brandId}) => {
  'id': id,
  'name': {'it': 'Acme'},
  'description': {'it': ''},
  'enabled': false,
  'placeIds': ['p1', 2],
  'editable': true,
  'createdAt': '2024-03-01T09:00:00.000Z',
  'updatedAt': '2026-11-20T09:00:00.000Z',
};

Map<String, Object?> departmentJson({String id = '665f00000000000000000005'}) =>
    {
      'id': id,
      'code': 5,
      'taxId': 'tax-001',
      'name': {'it': 'Reparto 1'},
      'description': {'it': ''},
      'enabled': true,
      'placeIds': [],
      'editable': false,
      'createdAt': '2024-03-01T09:00:00.000Z',
      'updatedAt': '2026-11-20T09:00:00.000Z',
    };

Map<String, Object?> groupJson2({String id = groupId}) => {
  'id': id,
  'name': {'it': 'Taglie'},
  'attributes': [
    {
      'id': 'a1b2',
      'name': {'it': 'S'},
    },
    {
      'id': 'c3d4',
      'name': {'it': 'M'},
    },
    'skipped',
  ],
  'editable': false,
  'createdAt': null,
  'updatedAt': '2026-11-20T09:00:00.000Z',
};

Map<String, Object?> nodeJson() => {
  'id': categoryId,
  'name': 'Bevande',
  'parentId': null,
  'parentHidden': false,
  'position': 1,
  'enabled': true,
  'children': [
    {
      'id': '665f00000000000000000006',
      'name': 'Caffè',
      'parentId': categoryId,
      'children': <Object?>[],
    },
  ],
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

  Reply created(Object? data, String id, {String? tag}) => okOne(
    data,
    tag: tag ?? etag,
    status: 201,
    where: '/v1/store-context/catalog/products/$id',
  );

  group('models', () {
    test('a product types the stable fields and keeps the rest in raw', () {
      final product = StoreProduct.fromJson(deepFreeze(productJson())! as Json);
      expect(product.id, productId);
      expect(product.family, 'products');
      expect(product.type, 'product');
      expect(product.isModifier, isFalse);
      expect(product.enabled, isTrue);
      expect(product.code, 'ACQ');
      expect(product.name, {'it': 'Acqua'}); // the non-text value is skipped
      expect(product.shortName, {'it': 'Acq'});
      expect(product.description, {'it': ''});
      expect(product.brandId, brandId);
      expect(product.categoryIds, [categoryId]);
      expect(product.editable, isTrue);
      expect(product.placeEditable, isTrue);
      expect(product.trashed, isFalse);
      expect(product.trashedAt, isNull);
      expect(product.createdAt, DateTime.utc(2024, 3, 1, 9));
      expect(product.updatedAt, DateTime.utc(2026, 11, 20, 9));
      final price = product.prices.single; // 'skipped' is not an object
      expect(price.id, 'price-1');
      expect(price.priceListId, 'list-1');
      expect(price.currency, 'EUR');
      expect(price.taxId, 'tax-001');
      expect(price.net, 10);
      expect(price.gross, 12.2);
      expect(price.discount, 0);
      expect(price.raw['id'], 'price-1');
      expect(product.raw['futureField'], {'x': 1});
      expect(product.raw['places'], isNotEmpty);
    });

    test('values read from a response cannot be modified at any depth', () {
      final product = StoreProduct.fromJson(deepFreeze(productJson())! as Json);
      expect(() => product.name['it'] = 'x', throwsUnsupportedError);
      expect(() => product.categoryIds.add('x'), throwsUnsupportedError);
      expect(
        () => product.prices.add(product.prices.first),
        throwsUnsupportedError,
      );
      expect(() => product.raw['x'] = 1, throwsUnsupportedError);
      expect(
        () => (product.raw['places']! as List<Object?>).add(1),
        throwsUnsupportedError,
      );
    });

    test('a minimal product has empty defaults; the id is mandatory', () {
      final product = StoreProduct.fromJson({'id': productId});
      expect(product.family, isNull);
      expect(product.name, isEmpty);
      expect(product.prices, isEmpty);
      expect(product.categoryIds, isEmpty);
      expect(product.enabled, isFalse);
      expect(product.updatedAt, isNull);
      expect(
        () => StoreProduct.fromJson(const {'family': 'products'}),
        throwsFormatException,
      );
      expect(
        () => StorePrice.fromJson(const {'net': 1}),
        throwsFormatException,
      );
    });

    test('category, tree node, department, brand and attribute group', () {
      final category = StoreCategory.fromJson(categoryJson());
      expect(category.name, {'it': 'Bevande'});
      expect(category.position, 1);
      expect(category.parentId, isNull);
      expect(category.parentHidden, isFalse);
      expect(category.depth, 0);
      expect(category.cyclic, isFalse);
      expect(category.editable, isTrue);
      expect(category.enabled, isTrue);
      expect(category.description, {'it': ''});
      expect(category.createdAt, DateTime.utc(2024, 3, 1, 9));
      expect(category.updatedAt, DateTime.utc(2026, 11, 20, 9));

      final node = StoreCategoryNode.fromJson(nodeJson());
      expect(node.name, 'Bevande');
      expect(node.position, 1);
      expect(node.enabled, isTrue);
      expect(node.parentHidden, isFalse);
      expect(node.parentId, isNull);
      expect(node.children.single.parentId, categoryId);
      expect(node.children.single.name, 'Caffè');
      expect(node.children.single.children, isEmpty);
      expect(node.children.single.enabled, isFalse);

      final department = StoreDepartment.fromJson(departmentJson());
      expect(department.code, 5);
      expect(department.taxId, 'tax-001');
      expect(department.name, {'it': 'Reparto 1'});
      expect(department.description, {'it': ''});
      expect(department.enabled, isTrue);
      expect(department.placeIds, isEmpty);
      expect(department.editable, isFalse);
      expect(department.createdAt, isNotNull);
      expect(department.updatedAt, isNotNull);

      final brand = StoreBrand.fromJson(brandJson());
      expect(brand.name, {'it': 'Acme'});
      expect(brand.description, {'it': ''});
      expect(brand.enabled, isFalse);
      expect(brand.placeIds, ['p1']);
      expect(brand.editable, isTrue);
      expect(brand.createdAt, isNotNull);
      expect(brand.updatedAt, isNotNull);

      final group = StoreAttributeGroup.fromJson(groupJson2());
      expect(group.name, {'it': 'Taglie'});
      expect(group.attributes.map((a) => a.id), ['a1b2', 'c3d4']);
      expect(group.attributes.first.name, {'it': 'S'});
      expect(group.attributes.first.raw['id'], 'a1b2');
      expect(group.editable, isFalse);
      expect(group.createdAt, isNull);
      expect(group.updatedAt, DateTime.utc(2026, 11, 20, 9));
      expect(group.raw['id'], groupId);
      expect(
        () => StoreAttribute.fromJson(const {'name': {}}),
        throwsFormatException,
      );
    });

    test('toString shows identifiers only, never names or prices', () {
      final texts = [
        StoreProduct.fromJson(productJson()),
        StorePrice.fromJson(
          (productJson()['prices']! as List<Object?>).first! as Json,
        ),
        StoreCategory.fromJson(categoryJson()),
        StoreCategoryNode.fromJson(nodeJson()),
        StoreDepartment.fromJson(departmentJson()),
        StoreBrand.fromJson(brandJson()),
        StoreAttributeGroup.fromJson(groupJson2()),
        StoreAttributeGroup.fromJson(groupJson2()).attributes.first,
        StoreVersioned<int>(1, etag),
        StoreCreated<int>(1, etag, productId),
      ].map((e) => e.toString()).join(' ');
      for (final secret in ['Acqua', 'Bevande', 'Acme', 'Taglie', '12.2']) {
        expect(texts, isNot(contains(secret)));
      }
      expect(texts, isNot(contains(etag)));
      expect(texts, contains(productId));
    });
  });

  group('dates sent to the cloud', () {
    final micros = DateTime.utc(2026, 11, 23, 10, 0, 0, 123, 456);

    test('are truncated to milliseconds in UTC', () {
      expect(isoMillisOrNull(micros), '2026-11-23T10:00:00.123Z');
      expect(
        isoMillisOrNull(DateTime.parse('2026-11-23T11:00:00.999999+01:00')),
        '2026-11-23T10:00:00.999Z',
      );
      expect(isoMillisOrNull(null), isNull);
    });

    test('updatedSince with microseconds is sent with 3 decimals', () async {
      cloud.reply('GET', '$root/products', okList([]));
      cloud.reply('GET', '$root/categories', okList([]));
      cloud.reply('GET', '$root/brands', okList([]));
      cloud.reply('GET', '$root/attribute-groups', okList([]));
      final client = clientFor();
      await client.catalog.listProducts(updatedSince: micros);
      await client.catalog.listCategories(updatedSince: micros);
      await client.catalog.listBrands(updatedSince: micros);
      await client.catalog.listAttributeGroups(updatedSince: micros);
      expect(cloud.requests.map((r) => r.query['updatedSince']).toSet(), {
        '2026-11-23T10:00:00.123Z',
      });
      client.close();
    });

    test('orders and reservations use the same serializer', () async {
      cloud.reply('GET', '/v1/store-context/integration-orders', okList([]));
      cloud.reply('GET', '/v1/store-context/table-reservations', okList([]));
      cloud.reply(
        'PUT',
        '/v1/store-context/integration-orders/o1/status',
        const Reply(204),
      );
      final client = clientFor();
      await client.listIntegrationOrders(from: micros, to: micros);
      await client.listTableReservations(from: micros, to: micros);
      await client.updateIntegrationOrderStatus('o1', 'accepted', eta: micros);
      expect(cloud.requests[0].query['from'], '2026-11-23T10:00:00.123Z');
      expect(cloud.requests[0].query['to'], '2026-11-23T10:00:00.123Z');
      expect(cloud.requests[1].query['from'], '2026-11-23T10:00:00.123Z');
      expect(cloud.requests[1].query['to'], '2026-11-23T10:00:00.123Z');
      expect(
        (cloud.requests[2].json! as Map)['eta'],
        '2026-11-23T10:00:00.123Z',
      );
      expect(
        TableReservationInput(
          dateFrom: micros,
          seats: 2,
          status: ReservationStatuses.unconfirmed,
        ).toJson()['dateFrom'],
        '2026-11-23T10:00:00.123Z',
      );
      client.close();
    });
  });

  group('newIdempotencyKey', () {
    final uuidFormat = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    );

    test('is a UUID v4, different each time', () {
      final keys = {for (var i = 0; i < 50; i++) newIdempotencyKey()};
      expect(keys, hasLength(50));
      expect(keys.every(uuidFormat.hasMatch), isTrue);
    });

    test('the generator is deterministic with an injected random', () {
      expect(uuidV4(Random(7)), uuidV4(Random(7)));
      expect(uuidFormat.hasMatch(uuidV4(Random(7))), isTrue);
    });
  });

  group('reads', () {
    test('products: path, no query by default, typed page', () async {
      cloud.reply('GET', '$root/products', okList([productJson()]));
      final client = clientFor();
      final page = await client.catalog.listProducts();
      expect(page.items.single.id, productId);
      expect(page.info.limit, 25);
      expect(page.next, isNull);
      final request = cloud.requests.single;
      expect(request.query, isEmpty);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers.containsKey('x-operator-id'), isFalse);
      client.close();
    });

    test('products: limit, cursor, family and updatedSince in UTC', () async {
      cloud.reply('GET', '$root/products', okList([]));
      final client = clientFor();
      await client.catalog.listProducts(
        limit: 50,
        cursor: 'a b/=+',
        family: StoreProductFamilies.tgm,
        updatedSince: DateTime.parse('2026-11-23T11:00:00+01:00'),
      );
      final query = cloud.requests.single.query;
      expect(query, {
        'limit': '50',
        'cursor': 'a b/=+',
        'family': 'tgm',
        'updatedSince': '2026-11-23T10:00:00.000Z',
      });
      client.close();
    });

    test('products: every family is accepted', () async {
      cloud.reply('GET', '$root/products', okList([]));
      final client = clientFor();
      for (final family in StoreProductFamilies.all) {
        await client.catalog.listProducts(family: family);
      }
      expect(cloud.requests.map((r) => r.query['family']), [
        'products',
        'services',
        'tgm',
        'modifiers',
      ]);
      client.close();
    });

    test('limits and family are checked before anything is sent', () async {
      final client = clientFor();
      final catalog = client.catalog;
      final bad = <String, Future<Object?> Function()>{
        'products 0': () => catalog.listProducts(limit: 0),
        'products 51': () => catalog.listProducts(limit: 51),
        'family': () => catalog.listProducts(family: 'food'),
        'categories 0': () => catalog.listCategories(limit: 0),
        'categories 101': () => catalog.listCategories(limit: 101),
        'departments 0': () => catalog.listDepartments(limit: 0),
        'departments 101': () => catalog.listDepartments(limit: 101),
        'brands 101': () => catalog.listBrands(limit: 101),
        'groups -1': () => catalog.listAttributeGroups(limit: -1),
        'groups 101': () => catalog.listAttributeGroups(limit: 101),
      };
      for (final entry in bad.entries) {
        await expectLater(
          entry.value(),
          throwsArgumentError,
          reason: entry.key,
        );
      }
      expect(() => catalog.products(limit: 51), throwsArgumentError);
      expect(() => catalog.products(family: 'food'), throwsArgumentError);
      expect(() => catalog.categories(limit: 101), throwsArgumentError);
      expect(() => catalog.departments(limit: 0), throwsArgumentError);
      expect(() => catalog.brands(limit: 0), throwsArgumentError);
      expect(() => catalog.attributeGroups(limit: 101), throwsArgumentError);
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('the upper limits are accepted', () async {
      cloud.reply('GET', '$root/products', okList([]));
      cloud.reply('GET', '$root/categories', okList([]));
      cloud.reply('GET', '$root/departments', okList([]));
      cloud.reply('GET', '$root/brands', okList([]));
      cloud.reply('GET', '$root/attribute-groups', okList([]));
      final client = clientFor();
      final catalog = client.catalog;
      await catalog.listProducts(limit: 50);
      await catalog.listCategories(limit: 100);
      await catalog.listDepartments(limit: 100);
      await catalog.listBrands(limit: 100);
      await catalog.listAttributeGroups(limit: 100);
      expect(cloud.requests.map((r) => r.query['limit']), [
        '50',
        '100',
        '100',
        '100',
        '100',
      ]);
      client.close();
    });

    test('the list calls of the other kinds', () async {
      cloud.reply('GET', '$root/categories', okList([categoryJson()]));
      cloud.reply('GET', '$root/departments', okList([departmentJson()]));
      cloud.reply('GET', '$root/brands', okList([brandJson()]));
      cloud.reply('GET', '$root/attribute-groups', okList([groupJson2()]));
      final client = clientFor();
      final since = DateTime.utc(2026, 11, 23, 10);
      final categories = await client.catalog.listCategories(
        cursor: 'c',
        updatedSince: since,
      );
      expect(categories.items.single.id, categoryId);
      expect(cloud.requests.last.query, {
        'cursor': 'c',
        'updatedSince': '2026-11-23T10:00:00.000Z',
      });
      final departments = await client.catalog.listDepartments(
        limit: 3,
        cursor: 'd',
      );
      expect(departments.items.single.code, 5);
      expect(cloud.requests.last.query, {'limit': '3', 'cursor': 'd'});
      final brands = await client.catalog.listBrands(updatedSince: since);
      expect(brands.items.single.enabled, isFalse);
      expect(cloud.requests.last.query, {
        'updatedSince': '2026-11-23T10:00:00.000Z',
      });
      final groups = await client.catalog.listAttributeGroups(
        updatedSince: since,
      );
      expect(groups.items.single.attributes, hasLength(2));
      expect(cloud.requests.last.query, {
        'updatedSince': '2026-11-23T10:00:00.000Z',
      });
      client.close();
    });

    test('streams read every page with the cursor as it is', () async {
      final seen = <String?>[];
      cloud.route('GET', '$root/products', (request, response) {
        final cursor = request.query['cursor'];
        seen.add(cursor);
        final next = switch (cursor) {
          null => 'a b/=',
          'a b/=' => 'second',
          _ => null,
        };
        return sendReply(
          response,
          okList([
            productJson(id: '665f0000000000000000010${seen.length}'),
          ], next: next),
        );
      });
      final client = clientFor();
      final since = DateTime.utc(2026, 11, 23);
      final ids = await client.catalog
          .products(limit: 1, family: 'services', updatedSince: since)
          .map((p) => p.id)
          .toList();
      expect(ids, hasLength(3));
      expect(seen, [null, 'a b/=', 'second']);
      for (final request in cloud.requests) {
        expect(request.query['limit'], '1');
        expect(request.query['family'], 'services');
        expect(request.query['updatedSince'], '2026-11-23T00:00:00.000Z');
      }
      client.close();
    });

    test('every stream ends on the last page', () async {
      cloud.reply('GET', '$root/categories', okList([categoryJson()]));
      cloud.reply('GET', '$root/departments', okList([departmentJson()]));
      cloud.reply('GET', '$root/brands', okList([brandJson()]));
      cloud.reply('GET', '$root/attribute-groups', okList([groupJson2()]));
      final client = clientFor();
      expect(await client.catalog.categories(limit: 2).toList(), hasLength(1));
      expect(await client.catalog.departments(limit: 2).toList(), hasLength(1));
      expect(await client.catalog.brands(limit: 2).toList(), hasLength(1));
      expect(
        await client.catalog.attributeGroups(limit: 2).toList(),
        hasLength(1),
      );
      expect(cloud.requests.every((r) => r.query['limit'] == '2'), isTrue);
      client.close();
    });

    test('a repeated cursor ends the stream with an error', () async {
      cloud.reply(
        'GET',
        '$root/products',
        okList([productJson()], next: 'same'),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.products().toList(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      expect(cloud.requests, hasLength(2));
      client.close();
    });

    test('one item comes with its strong ETag', () async {
      final calls = <(String, String, Object?)>[
        ('products/$productId', 'product', productJson()),
        ('categories/$categoryId', 'category', categoryJson()),
        ('brands/$brandId', 'brand', brandJson()),
        ('attribute-groups/$groupId', 'group', groupJson2()),
      ];
      for (final (path, _, body) in calls) {
        cloud.reply('GET', '$root/$path', okOne(body, tag: etag));
      }
      final client = clientFor();
      final product = await client.catalog.getProduct(productId);
      final category = await client.catalog.getCategory(categoryId);
      final brand = await client.catalog.getBrand(brandId);
      final group = await client.catalog.getAttributeGroup(groupId);
      expect(product.value.id, productId);
      expect(category.value.id, categoryId);
      expect(brand.value.id, brandId);
      expect(group.value.id, groupId);
      for (final item in [product, category, brand, group]) {
        expect(item.etag, etag);
      }
      client.close();
    });

    test('an item without a usable strong ETag is refused', () async {
      final client = clientFor();
      for (final tag in <String?>[null, 'W/"${'A' * 43}"', 'bare']) {
        cloud.reply(
          'GET',
          '$root/products/$productId',
          okOne(productJson(), tag: tag),
        );
        await expectLater(
          client.catalog.getProduct(productId),
          throwsA(
            isA<StoreUnexpectedResponseException>()
                .having((e) => e.requestId, 'requestId', 'req-200')
                .having((e) => e.statusCode, 'status', 200),
          ),
          reason: '$tag',
        );
      }
      client.close();
    });

    test('identifiers are checked before the call', () async {
      final client = clientFor();
      final catalog = client.catalog;
      for (final bad in [
        '',
        '..',
        'x' * 24,
        '665f0000000000000000000',
        '../v1',
      ]) {
        await expectLater(catalog.getProduct(bad), throwsArgumentError);
        await expectLater(catalog.getCategory(bad), throwsArgumentError);
        await expectLater(catalog.getBrand(bad), throwsArgumentError);
        await expectLater(catalog.getAttributeGroup(bad), throwsArgumentError);
      }
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('a malformed item or list is an unexpected response', () async {
      cloud.reply('GET', '$root/products', okList([productJson(), 5]));
      cloud.reply('GET', '$root/categories', okList([<String, Object?>{}]));
      cloud.reply('GET', '$root/brands/$brandId', okOne('nope', tag: etag));
      final client = clientFor();
      await expectLater(
        client.catalog.listProducts(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      await expectLater(
        client.catalog.listCategories(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      await expectLater(
        client.catalog.getBrand(brandId),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });

    test(
      'departments of a group without cash are 403 FEATURE_DISABLED',
      () async {
        cloud.reply(
          'GET',
          '$root/departments',
          errorReply(403, 'FEATURE_DISABLED'),
        );
        final client = clientFor();
        await expectLater(
          client.catalog.listDepartments(),
          throwsA(
            isA<StoreForbiddenException>().having(
              (e) => e.code,
              'code',
              'FEATURE_DISABLED',
            ),
          ),
        );
        await expectLater(
          client.catalog.departments().toList(),
          throwsA(isA<StoreForbiddenException>()),
        );
        client.close();
      },
    );

    test('a 404 is StoreNotFoundException', () async {
      final client = clientFor();
      await expectLater(
        client.catalog.getProduct(productId),
        throwsA(isA<StoreNotFoundException>()),
      );
      client.close();
    });
  });

  group('category tree', () {
    test('sends If-None-Match and returns the tag', () async {
      cloud.script('GET', '$root/categories/tree', [
        Reply(
          200,
          {
            'data': [nodeJson()],
          },
          {'etag': 'W/"abc"', 'x-request-id': 'r'},
        ),
        const Reply(304, null, {'etag': 'W/"abc"'}),
      ], errorReply(500, 'INTERNAL'));
      final client = clientFor();
      final first = await client.catalog.categoryTree();
      expect(first, isA<StoreModified<List<StoreCategoryNode>>>());
      final modified = first as StoreModified<List<StoreCategoryNode>>;
      expect(modified.etag, 'W/"abc"');
      expect(modified.value.single.children.single.name, 'Caffè');
      expect(
        () => modified.value.add(modified.value.first),
        throwsUnsupportedError,
      );
      expect(
        cloud.requests.first.headers.containsKey('if-none-match'),
        isFalse,
      );
      final second = await client.catalog.categoryTree(
        ifNoneMatch: modified.etag,
      );
      expect(second, isA<StoreNotModified<List<StoreCategoryNode>>>());
      expect(cloud.requests.last.headers['if-none-match'], 'W/"abc"');
      client.close();
    });

    test('a bad tag is refused before the call', () async {
      final client = clientFor();
      await expectLater(
        client.catalog.categoryTree(ifNoneMatch: 'abc'),
        throwsArgumentError,
      );
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('a group with too many categories is a conflict', () async {
      cloud.reply(
        'GET',
        '$root/categories/tree',
        errorReply(
          409,
          'CONFLICT',
          details: [
            {'field': 'categories', 'issue': 'tooMany'},
          ],
        ),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.categoryTree(),
        throwsA(
          isA<StoreConflictException>().having(
            (e) => e.hasDetail('categories', 'tooMany'),
            'tooMany',
            isTrue,
          ),
        ),
      );
      client.close();
    });

    test('a node that is not an object is an unexpected response', () async {
      cloud.reply('GET', '$root/categories/tree', okOne([5]));
      final client = clientFor();
      await expectLater(
        client.catalog.categoryTree(),
        throwsA(isA<StoreUnexpectedResponseException>()),
      );
      client.close();
    });
  });

  group('writes', () {
    test('createProduct: headers, body, ETag and Location id', () async {
      cloud.reply('POST', '$root/products', created(productJson(), productId));
      final client = clientFor();
      final result = await client.catalog.createProduct(
        {
          'name': {'it': 'Pane'},
          'places': [
            {'placeId': 'p1'},
          ],
        },
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(result.value.id, productId);
      expect(result.etag, etag);
      expect(result.id, productId);
      final request = cloud.requests.single;
      expect(request.method, 'POST');
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers['idempotency-key'], idemKey);
      expect(request.headers.containsKey('if-match'), isFalse);
      expect(request.headers['authorization'], 'Bearer $secretKey');
      expect(request.headers['content-type'], startsWith('application/json'));
      expect(request.json, {
        'name': {'it': 'Pane'},
        'places': [
          {'placeId': 'p1'},
        ],
      });
      client.close();
    });

    test('updateProduct: If-Match, merge patch body, new ETag', () async {
      cloud.reply(
        'PATCH',
        '$root/products/$productId',
        okOne(productJson(), tag: nextEtag),
      );
      final client = clientFor();
      final patch = {
        'prices': [
          {
            'id': 'price-1',
            'priceListId': 'list-1',
            'currency': 'EUR',
            'taxId': 'tax-001',
            'gross': 12.5,
          },
        ],
        'description': {'en': null},
      };
      final result = await client.catalog.updateProduct(
        productId,
        patch,
        operatorId: operatorId,
        ifMatch: etag,
      );
      expect(result.etag, nextEtag);
      expect(result.value.id, productId);
      final request = cloud.requests.single;
      expect(request.method, 'PATCH');
      expect(request.headers['if-match'], etag);
      expect(request.headers['x-operator-id'], operatorId);
      expect(request.headers.containsKey('idempotency-key'), isFalse);
      expect(request.json, patch);
      client.close();
    });

    test('duplicateProduct: no body, Location of the copy', () async {
      const copyId = '665f00000000000000000099';
      cloud.reply(
        'POST',
        '$root/products/$productId/duplicate',
        created(productJson(id: copyId), copyId),
      );
      final client = clientFor();
      final result = await client.catalog.duplicateProduct(
        productId,
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(result.id, copyId);
      expect(result.value.id, copyId);
      final request = cloud.requests.single;
      expect(request.body, isEmpty);
      expect(request.headers['idempotency-key'], idemKey);
      expect(request.headers['x-operator-id'], operatorId);
      client.close();
    });

    test(
      'trashProduct and restoreProduct send If-Match without a body',
      () async {
        cloud.reply(
          'POST',
          '$root/products/$productId/trash',
          okOne(productJson(), tag: nextEtag),
        );
        cloud.reply(
          'POST',
          '$root/products/$productId/restore',
          okOne(productJson(), tag: etag),
        );
        final client = clientFor();
        final trashed = await client.catalog.trashProduct(
          productId,
          operatorId: operatorId,
          ifMatch: etag,
        );
        expect(trashed.etag, nextEtag);
        final restored = await client.catalog.restoreProduct(
          productId,
          operatorId: operatorId,
          ifMatch: nextEtag,
        );
        expect(restored.etag, etag);
        expect(cloud.requests.map((r) => r.headers['if-match']), [
          etag,
          nextEtag,
        ]);
        expect(cloud.requests.every((r) => r.body.isEmpty), isTrue);
        expect(
          cloud.requests.every((r) => r.headers['x-operator-id'] == operatorId),
          isTrue,
        );
        client.close();
      },
    );

    test('categories: create, update, delete', () async {
      cloud.reply(
        'POST',
        '$root/categories',
        okOne(
          categoryJson(),
          tag: etag,
          status: 201,
          where: '$root/categories/$categoryId',
        ),
      );
      cloud.reply(
        'PATCH',
        '$root/categories/$categoryId',
        okOne(categoryJson(), tag: nextEtag),
      );
      cloud.reply('DELETE', '$root/categories/$categoryId', const Reply(204));
      final client = clientFor();
      final made = await client.catalog.createCategory(
        {
          'name': {'it': 'Bevande'},
        },
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(made.id, categoryId);
      expect(made.value.id, categoryId);
      final changed = await client.catalog.updateCategory(
        categoryId,
        {'enabled': false},
        operatorId: operatorId,
        ifMatch: made.etag,
      );
      expect(changed.etag, nextEtag);
      await client.catalog.deleteCategory(categoryId, operatorId: operatorId);
      final methods = cloud.requests.map((r) => r.method).toList();
      expect(methods, ['POST', 'PATCH', 'DELETE']);
      expect(cloud.requests[0].headers['idempotency-key'], idemKey);
      expect(cloud.requests[1].headers['if-match'], etag);
      expect(cloud.requests[2].headers['x-operator-id'], operatorId);
      expect(cloud.requests[2].headers.containsKey('if-match'), isFalse);
      expect(cloud.requests[2].body, isEmpty);
      client.close();
    });

    test('brands: create, update, delete', () async {
      cloud.reply(
        'POST',
        '$root/brands',
        okOne(
          brandJson(),
          tag: etag,
          status: 201,
          where: '${cloud.baseUri}$root/brands/$brandId',
        ),
      );
      cloud.reply(
        'PATCH',
        '$root/brands/$brandId',
        okOne(brandJson(), tag: nextEtag),
      );
      cloud.reply('DELETE', '$root/brands/$brandId', const Reply(204));
      final client = clientFor();
      final made = await client.catalog.createBrand(
        {
          'name': {'it': 'Acme'},
          'placeIds': ['p1'],
        },
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(made.id, brandId);
      final changed = await client.catalog.updateBrand(
        brandId,
        {'enabled': true},
        operatorId: operatorId,
        ifMatch: made.etag,
      );
      expect(changed.value.id, brandId);
      await client.catalog.deleteBrand(brandId, operatorId: operatorId);
      expect(cloud.requests.map((r) => r.method), ['POST', 'PATCH', 'DELETE']);
      client.close();
    });

    test('a creation without a usable Location is refused', () async {
      final client = clientFor();
      for (final where in <String?>[
        null,
        '',
        '/x/not-an-id',
        '$root/products/',
        'http://',
      ]) {
        cloud.reply(
          'POST',
          '$root/products',
          okOne(productJson(), tag: etag, status: 201, where: where),
        );
        await expectLater(
          client.catalog.createProduct(
            {'name': {}},
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: '$where',
        );
      }
      client.close();
    });

    test('a Location of another collection, host or shape is refused', () async {
      final client = clientFor();
      final bad = <String>[
        '$root/categories/$productId',
        '$root/products/$productId/duplicate',
        productId,
        'https://evil.example.com$root/products/$productId',
        '${cloud.baseUri.replace(port: cloud.baseUri.port + 1)}$root/products/$productId',
      ];
      for (final where in bad) {
        cloud.reply(
          'POST',
          '$root/products',
          okOne(productJson(), tag: etag, status: 201, where: where),
        );
        await expectLater(
          client.catalog.createProduct(
            {'name': {}},
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
          throwsA(isA<StoreUnexpectedResponseException>()),
          reason: where,
        );
      }
      client.close();
    });

    test('operatorId, idempotencyKey and ifMatch are checked first', () async {
      final client = clientFor();
      final catalog = client.catalog;
      Future<Object?> create({String op = operatorId, String key = idemKey}) =>
          catalog.createProduct(
            {'name': {}},
            operatorId: op,
            idempotencyKey: key,
          );
      Future<Object?> update(String tag, {String op = operatorId}) =>
          catalog.updateProduct(
            productId,
            {'enabled': true},
            operatorId: op,
            ifMatch: tag,
          );
      final badOperators = [
        '',
        'x' * 24,
        '665f0000000000000000000',
        '665f0000000000000000000AB',
        ' $operatorId',
        '$operatorId\n',
      ];
      for (final bad in badOperators) {
        for (final call in [
          () => create(op: bad),
          () => update(etag, op: bad),
          () => catalog.duplicateProduct(
            productId,
            operatorId: bad,
            idempotencyKey: idemKey,
          ),
          () => catalog.trashProduct(productId, operatorId: bad, ifMatch: etag),
          () =>
              catalog.restoreProduct(productId, operatorId: bad, ifMatch: etag),
          () => catalog.deleteCategory(categoryId, operatorId: bad),
          () => catalog.deleteBrand(brandId, operatorId: bad),
        ]) {
          await expectLater(
            call(),
            throwsA(
              isA<ArgumentError>().having(
                (e) => e.toString(),
                'text',
                isNot(contains(bad.trim().isEmpty ? '\u0000' : bad.trim())),
              ),
            ),
          );
        }
      }
      for (final bad in [
        '',
        'abc',
        '3f2b8c1e5a4d4e6f9b7a1c2d3e4f5a6b',
        '$idemKey ',
        'not-a-uuid-at-all-not-a-uuid-at-all!!',
      ]) {
        await expectLater(create(key: bad), throwsArgumentError);
      }
      for (final bad in [
        '',
        'abc',
        '"',
        '""',
        'W/"${'A' * 43}"',
        '"a b"',
        '"${'A' * 300}"',
        '$etag, $etag',
      ]) {
        await expectLater(update(bad), throwsArgumentError, reason: bad);
      }
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('the operator is not echoed in the argument error', () async {
      final client = clientFor();
      const secretLooking = 'operator-secret-value';
      await expectLater(
        client.catalog.deleteBrand(brandId, operatorId: secretLooking),
        throwsA(
          isA<ArgumentError>().having(
            (e) => e.toString(),
            'text',
            isNot(contains(secretLooking)),
          ),
        ),
      );
      client.close();
    });

    test('path identifiers are checked on writes too', () async {
      final client = clientFor();
      final catalog = client.catalog;
      await expectLater(
        catalog.updateProduct('..', {}, operatorId: operatorId, ifMatch: etag),
        throwsArgumentError,
      );
      await expectLater(
        catalog.duplicateProduct(
          'x',
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        throwsArgumentError,
      );
      await expectLater(
        catalog.trashProduct('x', operatorId: operatorId, ifMatch: etag),
        throwsArgumentError,
      );
      await expectLater(
        catalog.restoreProduct('x', operatorId: operatorId, ifMatch: etag),
        throwsArgumentError,
      );
      await expectLater(
        catalog.updateCategory('x', {}, operatorId: operatorId, ifMatch: etag),
        throwsArgumentError,
      );
      await expectLater(
        catalog.deleteCategory('x', operatorId: operatorId),
        throwsArgumentError,
      );
      await expectLater(
        catalog.updateBrand('x', {}, operatorId: operatorId, ifMatch: etag),
        throwsArgumentError,
      );
      await expectLater(
        catalog.deleteBrand('x', operatorId: operatorId),
        throwsArgumentError,
      );
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('fields a store must not write are refused before the call', () async {
      final client = clientFor();
      final catalog = client.catalog;
      const productKeys = ['simpleCost', 'suppliers', 'image', 'gallery'];
      for (final key in productKeys) {
        final body = {
          'name': {'it': 'Pane'},
          key: key == 'gallery' ? <Object?>[] : null, // even a null is refused
        };
        await expectLater(
          catalog.createProduct(
            body,
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
          throwsA(
            isA<ArgumentError>().having(
              (e) => e.toString(),
              'names the field',
              contains(key),
            ),
          ),
        );
        await expectLater(
          catalog.updateProduct(
            productId,
            body,
            operatorId: operatorId,
            ifMatch: etag,
          ),
          throwsArgumentError,
        );
      }
      for (final key in ['image', 'icon']) {
        await expectLater(
          catalog.createCategory(
            {key: 'x'},
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
          throwsArgumentError,
        );
        await expectLater(
          catalog.updateCategory(
            categoryId,
            {key: 'x'},
            operatorId: operatorId,
            ifMatch: etag,
          ),
          throwsArgumentError,
        );
      }
      await expectLater(
        catalog.createBrand(
          {'image': 'x'},
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        throwsArgumentError,
      );
      await expectLater(
        catalog.updateBrand(
          brandId,
          {'image': 'x'},
          operatorId: operatorId,
          ifMatch: etag,
        ),
        throwsArgumentError,
      );
      // `icon` is allowed in products and brands: only the listed keys count.
      cloud.reply('POST', '$root/products', created(productJson(), productId));
      await catalog.createProduct(
        {'icon': 'x'},
        operatorId: operatorId,
        idempotencyKey: idemKey,
      );
      expect(cloud.requests, hasLength(1));
      client.close();
    });

    test('a body that is not JSON is refused without quoting it', () async {
      final client = clientFor();
      final body = {'when': DateTime.utc(2026), 'note': 'private text'};
      await expectLater(
        client.catalog.createProduct(
          body,
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        throwsA(
          isA<ArgumentError>().having(
            (e) => e.toString(),
            'text',
            isNot(contains('private text')),
          ),
        ),
      );
      expect(cloud.requests, isEmpty);
      client.close();
    });

    test('write errors map to typed exceptions', () async {
      final client = clientFor();
      Future<Object?> write() => client.catalog.updateProduct(
        productId,
        {'enabled': false},
        operatorId: operatorId,
        ifMatch: etag,
      );
      final cases = <String, (Reply, Matcher)>{
        '412': (
          errorReply(412, 'PRECONDITION_FAILED'),
          isA<StorePreconditionFailedException>(),
        ),
        '403 operator': (
          errorReply(403, 'OPERATOR_NOT_ALLOWED'),
          isA<StoreOperatorNotAllowedException>(),
        ),
        '403 shared field': (
          errorReply(
            403,
            'FORBIDDEN',
            details: [
              {'field': 'name', 'issue': 'notAllowed'},
            ],
          ),
          isA<StoreForbiddenException>().having(
            (e) => e.hasDetail('name', 'notAllowed'),
            'detail',
            isTrue,
          ),
        ),
        '409': (errorReply(409, 'CONFLICT'), isA<StoreConflictException>()),
        '422': (
          errorReply(
            422,
            'VALIDATION_ERROR',
            details: [
              {'field': 'If-Match', 'issue': 'required'},
            ],
          ),
          isA<StoreValidationException>(),
        ),
        '413': (
          errorReply(413, 'PAYLOAD_TOO_LARGE'),
          isA<StorePayloadTooLargeException>(),
        ),
        '415': (
          errorReply(415, 'UNSUPPORTED_MEDIA_TYPE'),
          isA<StoreUnsupportedMediaTypeException>(),
        ),
        '404': (errorReply(404, 'NOT_FOUND'), isA<StoreNotFoundException>()),
        '429': (
          errorReply(429, 'RATE_LIMITED', headers: {'retry-after': '12'}),
          isA<StoreRateLimitedException>().having(
            (e) => e.retryAfter,
            'retryAfter',
            const Duration(seconds: 12),
          ),
        ),
        '503': (
          errorReply(503, 'SERVICE_UNAVAILABLE'),
          isA<StoreServiceUnavailableException>(),
        ),
      };
      for (final entry in cases.entries) {
        cloud.reply('PATCH', '$root/products/$productId', entry.value.$1);
        final before = cloud.requests.length;
        await expectLater(
          write(),
          throwsA(
            allOf(
              entry.value.$2,
              isA<StoreApiException>()
                  .having((e) => e.requestId, 'requestId', startsWith('req-'))
                  .having(
                    (e) => e.toString(),
                    'text',
                    allOf(
                      isNot(contains(secretKey)),
                      isNot(contains(operatorId)),
                      isNot(contains(etag)),
                    ),
                  ),
            ),
          ),
          reason: entry.key,
        );
        // Never retried: exactly one request for each failed write.
        expect(cloud.requests.length, before + 1, reason: entry.key);
      }
      client.close();
    });

    test('the same errors on a creation, a delete and an action', () async {
      cloud.reply(
        'POST',
        '$root/brands',
        errorReply(403, 'OPERATOR_NOT_ALLOWED'),
      );
      cloud.reply(
        'DELETE',
        '$root/brands/$brandId',
        errorReply(409, 'CONFLICT'),
      );
      cloud.reply(
        'POST',
        '$root/products/$productId/trash',
        errorReply(412, 'PRECONDITION_FAILED'),
      );
      cloud.reply(
        'DELETE',
        '$root/categories/$categoryId',
        errorReply(409, 'CONFLICT'),
      );
      final client = clientFor();
      await expectLater(
        client.catalog.createBrand(
          {'name': {}},
          operatorId: operatorId,
          idempotencyKey: idemKey,
        ),
        throwsA(isA<StoreOperatorNotAllowedException>()),
      );
      await expectLater(
        client.catalog.deleteBrand(brandId, operatorId: operatorId),
        throwsA(isA<StoreConflictException>()),
      );
      await expectLater(
        client.catalog.deleteCategory(categoryId, operatorId: operatorId),
        throwsA(isA<StoreConflictException>()),
      );
      await expectLater(
        client.catalog.trashProduct(
          productId,
          operatorId: operatorId,
          ifMatch: etag,
        ),
        throwsA(isA<StorePreconditionFailedException>()),
      );
      expect(cloud.requests, hasLength(4));
      client.close();
    });

    test(
      'a lost connection on a write is a network error, not repeated',
      () async {
        cloud.route('POST', '$root/products', (_, response) async {
          final socket = await response.detachSocket(writeHeaders: false);
          socket.destroy();
        });
        final client = clientFor();
        await expectLater(
          client.catalog.createProduct(
            {'name': {}},
            operatorId: operatorId,
            idempotencyKey: idemKey,
          ),
          throwsA(isA<StoreNetworkException>()),
        );
        expect(cloud.requests, hasLength(1));
        client.close();
      },
    );
  });

  test('an invalid key from the provider stops a catalog call', () async {
    final client = StoreClient(
      baseUri: cloud.baseUri,
      keyProvider: () async => 'bad',
    );
    await expectLater(
      client.catalog.listProducts(),
      throwsA(isA<StoreInvalidKeyException>()),
    );
    expect(cloud.requests, isEmpty);
    client.close();
  });
}
