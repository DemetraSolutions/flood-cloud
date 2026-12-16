import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fixtures.dart';

void main() {
  group('IntegrationOrder', () {
    test('reads every field of a public order', () {
      final order = IntegrationOrder.fromJson(orderJson());
      expect(order.id, '6571a4f3c2b8e90012ab34cd');
      expect(order.provider, 'flood');
      expect(order.tableId, 't12');
      expect(order.deliveryDate, DateTime.utc(2026, 12, 9, 12));
      expect(order.customer!.name, 'Mario Rossi');
      expect(order.customer!.toString(), isNot(contains('Mario')));
      expect(order.prepaid, isTrue);
      expect(order.discountValue, 1.5);
      expect(order.products.single.variants.single.type, 'p');
      expect(order.payments.single['id'], 'pay-1');
      expect(order.receivedAt, isNotNull);
      expect(order.outcome, 'applied');
      expect(order.isPublic, isTrue);
      expect(order.type, 'delivery');
      expect(order.status, 'pending');
      expect(order.version, 3);
      expect(order.seats, 4);
      expect(order.addressDetails!.city, 'Roma');
      expect(order.addressDetails!.latitude, 41.9);
      expect(order.lines.single.modifiers.single.grossCents, 50);
      expect(order.lines.single.note, 'ben cotto');
      expect(order.shippingCents, 300);
      expect(order.totalCents, 1900);
      expect(order.priceMismatch, isFalse);
      expect(order.eta, DateTime.utc(2026, 12, 14, 19, 30));
      expect(order.raw['reference'], 'ORD-1042');
    });

    test('a provider order has the public fields empty and tolerates gaps', () {
      final order = IntegrationOrder.fromJson({
        'id': 'x',
        'products': 'wrong',
        'customer': 4,
        'seats': 'two',
      });
      expect(order.isPublic, isFalse);
      expect(order.products, isEmpty);
      expect(order.customer, isNull);
      expect(order.seats, isNull);
      expect(order.canceled, isFalse);
      expect(order.discountValue, 0);
      expect(order.lines, isEmpty);
      expect(order.priceMismatch, isNull);
      expect(order.addressDetails, isNull);
      final row = OrderProduct.fromJson({'productId': 1});
      expect(row.productId, '');
      expect(row.qt, 0);
      final variant = OrderVariant.fromJson({});
      expect(variant.type, '');
      expect(variant.toJson()['qt'], 0);
    });

    test('an order without id is rejected', () {
      expect(() => IntegrationOrder.fromJson({}), throwsFormatException);
    });

    test('statuses and outcomes are the documented texts', () {
      expect(OrderStatuses.accepted, 'accepted');
      expect(OrderStatuses.rejected, 'rejected');
      expect(OrderStatuses.preparing, 'preparing');
      expect(OrderStatuses.ready, 'ready');
      expect(OrderStatuses.outForDelivery, 'outForDelivery');
      expect(OrderStatuses.completed, 'completed');
      expect(OrderStatuses.canceled, 'canceled');
      expect(OrderOutcomes.applied, 'applied');
      expect(OrderOutcomes.discarded, 'discarded');
      expect(OrderOutcomes.error, 'error');
    });

    test('the input writes every field', () {
      final json = IntegrationOrderInput(
        products: const [OrderProduct(productId: 'p', price: 1, qt: 1)],
        provider: 'flood',
        reference: 'r',
        deliveryProviderReference: 'd',
        tableId: 't',
        priceListId: 'pl',
        deliveryDate: DateTime.utc(2026, 12, 9),
        deliveryType: 'home',
        deliveryProvider: 'dp',
        providedProvider: 'pp',
        customer: const OrderCustomer(
          id: 'i',
          fidelityCode: 'f',
          name: 'n',
          telephone: 't',
          email: 'e',
          address: 'a',
        ),
        note: 'n',
        prepaid: true,
        discountValue: 2,
        payments: const [<String, Object?>{}],
        received: false,
        canceled: true,
      ).toJson();
      expect(json['deliveryDate'], '2026-12-09T00:00:00.000Z');
      expect(json['customer'], {
        'id': 'i',
        'fidelityCode': 'f',
        'name': 'n',
        'telephone': 't',
        'email': 'e',
        'address': 'a',
      });
      expect(json['canceled'], isTrue);
      expect(json.length, 17);
    });
  });

  group('TableReservation', () {
    test('reads every field', () {
      final r = TableReservation.fromJson(reservationJson());
      expect(r.timestampId, '1796380000123');
      expect(r.status, 'confirmed');
      expect(r.dateFrom, DateTime.utc(2026, 12, 9, 19, 30));
      expect(r.duration, 5400000);
      expect(r.seats, 4);
      expect(r.tables.single.roomName, 'Sala');
      expect(r.tables.single.tableName, 'T1');
      expect(r.contact!.aggregatedName, 'Mario Rossi');
      expect(r.contact!.toString(), isNot(contains('Mario')));
      expect(r.customerId, 'cust1');
      expect(r.notes, 'Passeggino');
      expect(r.preferences.single['active'], true);
      expect(r.received, isTrue);
      expect(r.createdAt, isNotNull);
      expect(r.updatedAt, isNotNull);
      expect(r.version, 2);
      expect(r.canceledBy, isNull);
      expect(r.isPublic, isTrue);
      expect(r.reference, 'ref');
      expect(r.provider, 'manually');
      expect(r.raw['id'], 'r1');
    });

    test('tolerates a reservation that is not public and has gaps', () {
      final r = TableReservation.fromJson({
        'id': 'r',
        'tables': [<String, Object?>{}],
        'contact': 'x',
      });
      expect(r.isPublic, isFalse);
      expect(r.tables.single.tableId, '');
      expect(r.contact, isNull);
      expect(r.received, isFalse);
      expect(() => TableReservation.fromJson({}), throwsFormatException);
    });

    test('statuses are the documented texts', () {
      expect({
        ReservationStatuses.confirmed,
        ReservationStatuses.unconfirmed,
        ReservationStatuses.rejected,
        ReservationStatuses.arrived,
        ReservationStatuses.notArrived,
        ReservationStatuses.deleted,
        ReservationStatuses.ended,
        ReservationStatuses.waitingCard,
        ReservationStatuses.tableReady,
        ReservationStatuses.onQueue,
        ReservationStatuses.waitingList,
      }, hasLength(11));
    });
  });

  group('events', () {
    test('an event keeps current, the raw map and its resource', () {
      final event = StoreEvent.fromJson(eventJson(5));
      expect(event.seq, 5);
      expect(event.type, StoreEventTypes.orderCreated);
      expect(event.occurredAt, DateTime.utc(2026, 12, 14, 18, 30));
      expect(event.resourceKind, 'order');
      expect(event.current!['id'], event.resourceId);
      expect(event.raw['seq'], 5);
      expect(StoreEvent.fromJson(eventJson(6, current: null)).current, isNull);
    });

    test('malformed events are rejected', () {
      expect(() => StoreEvent.fromJson({'seq': 1}), throwsFormatException);
      expect(
        () => StoreEvent.fromJson({...eventJson(1), 'current': 'x'}),
        throwsFormatException,
      );
      expect(
        () => StoreEvent.fromJson({...eventJson(1), 'seq': 'x'}),
        throwsFormatException,
      );
    });

    test('known types are constants', () {
      expect({
        StoreEventTypes.orderCreated,
        StoreEventTypes.orderCanceled,
        StoreEventTypes.tableReservationCreated,
        StoreEventTypes.tableReservationUpdated,
        StoreEventTypes.tableReservationCanceled,
      }, hasLength(5));
    });

    test('integers written as 3.0 are accepted', () {
      final position = StoreEventPosition.fromJson({
        'last': 3.0,
        'acknowledged': 2.5,
      });
      expect(position.last, 3);
      expect(position.acknowledged, isNull);
    });
  });

  group('activation', () {
    test('the installation omits what is not set', () {
      expect(const StoreInstallation(appVersion: '1').toJson(), {
        'appVersion': '1',
      });
      expect(const StoreInstallation().toJson(), isEmpty);
    });
  });
}
