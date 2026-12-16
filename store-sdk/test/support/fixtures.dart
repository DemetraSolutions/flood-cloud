/// Sample payloads in the shapes of `doc/Store-API.md`.
library;

/// A store key in the valid format, built at run time so that it never looks like a real secret in the sources.
final String secretKey = 'fc_sk_${'test_key_' * 4}abcdefg';

Map<String, Object?> contextJson() => {
  'groupId': 'g1',
  'companyId': 'c1',
  'placeId': 'p1',
  'keyId': 'k1',
  'activatedAt': '2026-11-13T10:00:00.000Z',
};

Map<String, Object?> orderJson({
  String id = '6571a4f3c2b8e90012ab34cd',
  bool canceled = false,
  String? status,
}) => {
  'id': id,
  'storeOrderId': null,
  'provider': 'flood',
  'reference': 'ORD-1042',
  'deliveryProviderReference': null,
  'tableId': 't12',
  'priceListId': 'pl1',
  'deliveryDate': '2026-12-09T12:00:00.000Z',
  'deliveryType': 'home',
  'deliveryProvider': 'dp',
  'providedProvider': 'pp',
  'customer': {
    'id': 'c9',
    'fidelityCode': 'F1',
    'name': 'Mario Rossi',
    'telephone': '+39 000 0000000',
    'email': 'mario.rossi@example.com',
    'address': 'Via Roma 1',
  },
  'note': 'Senza cipolla',
  'prepaid': true,
  'discountValue': 1.5,
  'products': [
    {
      'productId': '6571a4f3c2b8e90012ab3410',
      'price': 8.5,
      'qt': 2,
      'variants': [
        {
          'productId': '6571a4f3c2b8e90012ab3411',
          'price': 0.5,
          'type': 'p',
          'qt': 1,
        },
      ],
    },
  ],
  'payments': [
    {'id': 'pay-1', 'amount': 16.5},
  ],
  'received': false,
  'canceled': canceled,
  'receivedAt': '2026-12-09T11:31:00.000Z',
  'outcome': 'applied',
  'reason': 'ok',
  'insertDate': '2026-12-09T11:30:00.000Z',
  'updateDate': '2026-12-09T11:32:00.000Z',
  'origin': 'public',
  'type': 'delivery',
  'status': status ?? 'pending',
  'version': 3,
  'seats': 4,
  'addressDetails': {
    'street': 'Via Roma 1',
    'postcode': '00100',
    'city': 'Roma',
    'province': 'RM',
    'country': 'IT',
    'notes': 'Citofono',
    'latitude': 41.9,
    'longitude': 12.5,
  },
  'lines': [
    {
      'productId': '6571a4f3c2b8e90012ab3410',
      'quantity': 2,
      'grossCents': 850,
      'note': 'ben cotto',
      'modifiers': [
        {
          'productId': '6571a4f3c2b8e90012ab3411',
          'type': 'add',
          'quantity': 1,
          'grossCents': 50,
        },
      ],
    },
  ],
  'shippingCents': 300,
  'discountCents': 100,
  'totalCents': 1900,
  'currency': 'EUR',
  'priceMismatch': false,
  'eta': '2026-12-14T19:30:00.000Z',
};

Map<String, Object?> reservationJson({String id = 'r1'}) => {
  'id': id,
  'timestampId': '1796380000123',
  'reference': 'ref',
  'provider': 'manually',
  'status': 'confirmed',
  'dateFrom': '2026-12-09T19:30:00.000Z',
  'duration': 5400000,
  'seats': 4,
  'tables': [
    {'tableId': 'k3j9x2m1q8', 'roomName': 'Sala', 'tableName': 'T1'},
  ],
  'contact': {
    'name': 'Mario',
    'surname': 'Rossi',
    'aggregatedName': 'Mario Rossi',
    'telephone': '+39 333 1234567',
    'email': 'mario@example.com',
  },
  'customerId': 'cust1',
  'notes': 'Passeggino',
  'preferences': [
    {'name': 'Vicino alla finestra', 'active': true},
  ],
  'received': true,
  'createdAt': '2026-12-09T10:00:00.000Z',
  'updatedAt': '2026-12-09T10:05:00.000Z',
  'origin': 'public',
  'version': 2,
  'canceledBy': null,
};

Map<String, Object?> eventJson(
  int seq, {
  String type = 'order.created',
  String kind = 'order',
  String id = '6571a4f3c2b8e90012ab34cd',
  Object? current = _unset,
}) => {
  'seq': seq,
  'type': type,
  'occurredAt': '2026-12-14T18:30:00.000Z',
  'resource': {'kind': kind, 'id': id},
  'current': identical(current, _unset) ? orderJson(id: id) : current,
};

const Object _unset = Object();

Map<String, Object?> envelope(Object? data, {Map<String, Object?>? page}) => {
  'data': data,
  'page': ?page,
};

Map<String, Object?> eventsPage(
  List<Map<String, Object?>> events, {
  String? next,
}) => envelope(events, page: {'limit': 50, 'next': next});
