/// Models of the integration orders (`doc/Store-API.md` §4.16).
library;

import 'json.dart';

/// Allowed `status` values of `PUT .../status` for a public order.
abstract final class OrderStatuses {
  /// The store accepts the order.
  static const accepted = 'accepted';

  /// The store rejects the order (a `reason` is required).
  static const rejected = 'rejected';

  /// The order is being prepared.
  static const preparing = 'preparing';

  /// The order is ready.
  static const ready = 'ready';

  /// The delivery is on its way (delivery orders only).
  static const outForDelivery = 'outForDelivery';

  /// The order is complete.
  static const completed = 'completed';

  /// The order is canceled.
  static const canceled = 'canceled';
}

/// Allowed `outcome` values of `PUT .../receipt`.
abstract final class OrderOutcomes {
  /// The order was registered at the till.
  static const applied = 'applied';

  /// The order was discarded.
  static const discarded = 'discarded';

  /// It was not possible to register the order.
  static const error = 'error';
}

/// Customer of an order. Personal data: keep it out of logs and crash reports.
final class OrderCustomer {
  /// Creates a customer.
  const OrderCustomer({
    this.id,
    this.fidelityCode,
    this.name,
    this.telephone,
    this.email,
    this.address,
  });

  /// Reads the `customer` object.
  factory OrderCustomer.fromJson(Json json) => OrderCustomer(
    id: optString(json, 'id'),
    fidelityCode: optString(json, 'fidelityCode'),
    name: optString(json, 'name'),
    telephone: optString(json, 'telephone'),
    email: optString(json, 'email'),
    address: optString(json, 'address'),
  );

  /// Contact id.
  final String? id;

  /// Fidelity card code.
  final String? fidelityCode;

  /// Full name.
  final String? name;

  /// Telephone.
  final String? telephone;

  /// E-mail.
  final String? email;

  /// Address as a single text.
  final String? address;

  /// The JSON for a write (absent values are omitted).
  Json toJson() => withoutNulls({
    'id': id,
    'fidelityCode': fidelityCode,
    'name': name,
    'telephone': telephone,
    'email': email,
    'address': address,
  });

  @override
  String toString() => 'OrderCustomer(<personal data>)';
}

/// Variant (extra, removal, information) of a product row, in decimal
/// currency units.
final class OrderVariant {
  /// Creates a variant.
  const OrderVariant({
    required this.productId,
    required this.price,
    required this.type,
    required this.qt,
  });

  /// Reads one `variants` element.
  factory OrderVariant.fromJson(Json json) => OrderVariant(
    productId: optString(json, 'productId') ?? '',
    price: optNum(json, 'price') ?? 0,
    type: optString(json, 'type') ?? '',
    qt: optNum(json, 'qt') ?? 0,
  );

  /// Product id (24 hexadecimal characters).
  final String productId;

  /// Price in decimal currency units.
  final num price;

  /// `p` extra, `m` removal, `i` information.
  final String type;

  /// Quantity.
  final num qt;

  /// The JSON for a write.
  Json toJson() => {
    'productId': productId,
    'price': price,
    'type': type,
    'qt': qt,
  };
}

/// Product row in the old shape, with unit price in decimal currency units.
///
/// For public orders prefer [IntegrationOrder.lines] (amounts in cents).
final class OrderProduct {
  /// Creates a row.
  const OrderProduct({
    required this.productId,
    required this.price,
    required this.qt,
    this.variants = const [],
  });

  /// Reads one `products` element.
  factory OrderProduct.fromJson(Json json) => OrderProduct(
    productId: optString(json, 'productId') ?? '',
    price: optNum(json, 'price') ?? 0,
    qt: optNum(json, 'qt') ?? 0,
    variants: [
      for (final v in jsonList(json, 'variants')) OrderVariant.fromJson(v),
    ],
  );

  /// Product id (24 hexadecimal characters).
  final String productId;

  /// Unit price, VAT included, in decimal currency units.
  final num price;

  /// Quantity.
  final num qt;

  /// Variants of the row.
  final List<OrderVariant> variants;

  /// The JSON for a write.
  Json toJson() => {
    'productId': productId,
    'price': price,
    'qt': qt,
    if (variants.isNotEmpty) 'variants': [for (final v in variants) v.toJson()],
  };
}

/// Modifier of a [OrderLine], in cents and **per unit**.
final class OrderLineModifier {
  /// Creates a modifier.
  const OrderLineModifier({
    this.productId,
    this.type,
    this.quantity,
    this.grossCents,
  });

  /// Reads one `modifiers` element.
  factory OrderLineModifier.fromJson(Json json) => OrderLineModifier(
    productId: optString(json, 'productId'),
    type: optString(json, 'type'),
    quantity: optInt(json, 'quantity'),
    grossCents: optInt(json, 'grossCents'),
  );

  /// Product id.
  final String? productId;

  /// `add`, `remove` or `info`.
  final String? type;

  /// Quantity for each unit of the line.
  final int? quantity;

  /// Gross price in cents.
  final int? grossCents;
}

/// Row of a public order, in cents.
final class OrderLine {
  /// Creates a line.
  const OrderLine({
    this.productId,
    this.quantity,
    this.grossCents,
    this.note,
    this.modifiers = const [],
  });

  /// Reads one `lines` element.
  factory OrderLine.fromJson(Json json) => OrderLine(
    productId: optString(json, 'productId'),
    quantity: optInt(json, 'quantity'),
    grossCents: optInt(json, 'grossCents'),
    note: optString(json, 'note'),
    modifiers: [
      for (final m in jsonList(json, 'modifiers'))
        OrderLineModifier.fromJson(m),
    ],
  );

  /// Product id.
  final String? productId;

  /// Quantity of the line.
  final int? quantity;

  /// Gross unit price in cents.
  final int? grossCents;

  /// Note of the customer. Personal data: keep it out of logs.
  final String? note;

  /// Modifiers (extras, removals, information).
  final List<OrderLineModifier> modifiers;
}

/// Delivery address of a public order. Personal data.
final class OrderAddress {
  /// Creates an address.
  const OrderAddress({
    this.street,
    this.postcode,
    this.city,
    this.province,
    this.country,
    this.notes,
    this.latitude,
    this.longitude,
  });

  /// Reads the `addressDetails` object.
  factory OrderAddress.fromJson(Json json) => OrderAddress(
    street: optString(json, 'street'),
    postcode: optString(json, 'postcode'),
    city: optString(json, 'city'),
    province: optString(json, 'province'),
    country: optString(json, 'country'),
    notes: optString(json, 'notes'),
    latitude: optNum(json, 'latitude'),
    longitude: optNum(json, 'longitude'),
  );

  /// Street and number.
  final String? street;

  /// Postal code.
  final String? postcode;

  /// City.
  final String? city;

  /// Province.
  final String? province;

  /// Country.
  final String? country;

  /// Delivery notes.
  final String? notes;

  /// Latitude.
  final num? latitude;

  /// Longitude.
  final num? longitude;
}

/// An integration order as the cloud returns it (§4.16). A missing or
/// wrongly typed value is `null`, `false`, `0` or an empty list; [raw] keeps
/// the whole map for fields this class does not name.
final class IntegrationOrder {
  /// Creates an order.
  const IntegrationOrder({
    required this.id,
    required this.raw,
    this.storeOrderId,
    this.provider,
    this.reference,
    this.deliveryProviderReference,
    this.tableId,
    this.priceListId,
    this.deliveryDate,
    this.deliveryType,
    this.deliveryProvider,
    this.providedProvider,
    this.customer,
    this.note,
    this.prepaid = false,
    this.discountValue = 0,
    this.products = const [],
    this.payments = const [],
    this.received = false,
    this.canceled = false,
    this.receivedAt,
    this.outcome,
    this.reason,
    this.insertDate,
    this.updateDate,
    this.origin,
    this.type,
    this.status,
    this.version,
    this.seats,
    this.addressDetails,
    this.lines = const [],
    this.shippingCents,
    this.discountCents,
    this.totalCents,
    this.currency,
    this.priceMismatch,
    this.eta,
  });

  /// Reads one order (an element of `data`, or `current` of an event).
  factory IntegrationOrder.fromJson(Json json) {
    final customer = optJson(json, 'customer');
    final address = optJson(json, 'addressDetails');
    return IntegrationOrder(
      id: reqString(json, 'id'),
      raw: json,
      storeOrderId: optString(json, 'storeOrderId'),
      provider: optString(json, 'provider'),
      reference: optString(json, 'reference'),
      deliveryProviderReference: optString(json, 'deliveryProviderReference'),
      tableId: optString(json, 'tableId'),
      priceListId: optString(json, 'priceListId'),
      deliveryDate: optDate(json, 'deliveryDate'),
      deliveryType: optString(json, 'deliveryType'),
      deliveryProvider: optString(json, 'deliveryProvider'),
      providedProvider: optString(json, 'providedProvider'),
      customer: customer == null ? null : OrderCustomer.fromJson(customer),
      note: optString(json, 'note'),
      prepaid: optBool(json, 'prepaid'),
      discountValue: optNum(json, 'discountValue') ?? 0,
      products: [
        for (final p in jsonList(json, 'products')) OrderProduct.fromJson(p),
      ],
      payments: jsonList(json, 'payments'),
      received: optBool(json, 'received'),
      canceled: optBool(json, 'canceled'),
      receivedAt: optDate(json, 'receivedAt'),
      outcome: optString(json, 'outcome'),
      reason: optString(json, 'reason'),
      insertDate: optDate(json, 'insertDate'),
      updateDate: optDate(json, 'updateDate'),
      origin: optString(json, 'origin'),
      type: optString(json, 'type'),
      status: optString(json, 'status'),
      version: optInt(json, 'version'),
      seats: optInt(json, 'seats'),
      addressDetails: address == null ? null : OrderAddress.fromJson(address),
      lines: [for (final l in jsonList(json, 'lines')) OrderLine.fromJson(l)],
      shippingCents: optInt(json, 'shippingCents'),
      discountCents: optInt(json, 'discountCents'),
      totalCents: optInt(json, 'totalCents'),
      currency: optString(json, 'currency'),
      priceMismatch: optNullableBool(json, 'priceMismatch'),
      eta: optDate(json, 'eta'),
    );
  }

  /// Id of the order in the cloud (hexadecimal; opaque).
  final String id;

  /// The order as sent by the cloud, with every field.
  final Json raw;

  /// Id chosen by the store at the first `PUT`, `null` for provider orders.
  final String? storeOrderId;

  /// Provider, for example `flood`.
  final String? provider;

  /// Reference of the provider.
  final String? reference;

  /// Reference of the delivery provider.
  final String? deliveryProviderReference;

  /// Present for a table order.
  final String? tableId;

  /// Price list.
  final String? priceListId;

  /// Delivery date.
  final DateTime? deliveryDate;

  /// Delivery type.
  final String? deliveryType;

  /// Delivery provider.
  final String? deliveryProvider;

  /// Provided provider.
  final String? providedProvider;

  /// Customer, `null` without one. Personal data.
  final OrderCustomer? customer;

  /// Note of the order. Personal data.
  final String? note;

  /// Paid in advance.
  final bool prepaid;

  /// Order discount (old shape: decimal currency units).
  final num discountValue;

  /// Product rows in the old shape (decimal currency units).
  final List<OrderProduct> products;

  /// Payments, in the free form of the provider.
  final List<Json> payments;

  /// The store (or the integration service) already has it.
  final bool received;

  /// Canceled.
  final bool canceled;

  /// When the store took it in charge.
  final DateTime? receivedAt;

  /// `applied`, `discarded` or `error`, if the store said so.
  final String? outcome;

  /// Reason attached to the outcome.
  final String? reason;

  /// Creation date.
  final DateTime? insertDate;

  /// Last change.
  final DateTime? updateDate;

  /// `public` for orders of the public APIs, `integration` for the others.
  final String? origin;

  /// `table`, `delivery` or `pickup` (public orders).
  final String? type;

  /// Current status (public orders), see [OrderStatuses] and `pending`.
  final String? status;

  /// Number of writes, from 1 (public orders).
  final int? version;

  /// Seats (public table orders).
  final int? seats;

  /// Structured delivery address (public orders). Personal data.
  final OrderAddress? addressDetails;

  /// Rows in cents (public orders): use these, not [products].
  final List<OrderLine> lines;

  /// Shipping in cents.
  final int? shippingCents;

  /// Discount in cents.
  final int? discountCents;

  /// Total in cents, shipping included.
  final int? totalCents;

  /// Currency.
  final String? currency;

  /// `true` if a unit price differs from the price list in force.
  final bool? priceMismatch;

  /// Estimate sent by the store.
  final DateTime? eta;

  /// Whether this is an order of the public APIs (its status is decided by
  /// the store with `PUT .../status`).
  bool get isPublic => origin == 'public';
}

/// Body of `PUT .../integration-orders/{orderId}` (§4.16).
///
/// The write **replaces** the order: an optional field left `null` is removed
/// from it. Reread, change and send the whole order. Not for public orders
/// (they answer `409 publicOrder`).
final class IntegrationOrderInput {
  /// Creates a body; [products] (1 to 200 rows) is mandatory.
  const IntegrationOrderInput({
    required this.products,
    this.provider,
    this.reference,
    this.deliveryProviderReference,
    this.tableId,
    this.priceListId,
    this.deliveryDate,
    this.deliveryType,
    this.deliveryProvider,
    this.providedProvider,
    this.customer,
    this.note,
    this.prepaid,
    this.discountValue,
    this.payments,
    this.received,
    this.canceled,
  });

  /// Product rows.
  final List<OrderProduct> products;

  /// Provider (`a-z 0-9 _ -`); defaults to `flood` on creation.
  final String? provider;

  /// Reference of the provider.
  final String? reference;

  /// Reference of the delivery provider.
  final String? deliveryProviderReference;

  /// Table of the order.
  final String? tableId;

  /// Price list.
  final String? priceListId;

  /// Delivery date.
  final DateTime? deliveryDate;

  /// Delivery type.
  final String? deliveryType;

  /// Delivery provider.
  final String? deliveryProvider;

  /// Provided provider.
  final String? providedProvider;

  /// Customer.
  final OrderCustomer? customer;

  /// Note (up to 2000 characters).
  final String? note;

  /// Paid in advance (default `false`).
  final bool? prepaid;

  /// Discount, 0 to 1e9.
  final num? discountValue;

  /// Payments, as maps in the shape of §4.16.
  final List<Json>? payments;

  /// Defaults to `true` for orders written by the store.
  final bool? received;

  /// Defaults to `false`.
  final bool? canceled;

  /// The JSON body; `null` fields are omitted.
  Json toJson() => withoutNulls({
    'products': [for (final p in products) p.toJson()],
    'provider': provider,
    'reference': reference,
    'deliveryProviderReference': deliveryProviderReference,
    'tableId': tableId,
    'priceListId': priceListId,
    'deliveryDate': deliveryDate?.toUtc().toIso8601String(),
    'deliveryType': deliveryType,
    'deliveryProvider': deliveryProvider,
    'providedProvider': providedProvider,
    'customer': customer?.toJson(),
    'note': note,
    'prepaid': prepaid,
    'discountValue': discountValue,
    'payments': payments,
    'received': received,
    'canceled': canceled,
  });
}

/// Result of a `PUT` that creates or replaces.
final class StorePutResult<T> {
  /// Creates a result.
  const StorePutResult({required this.value, required this.created});

  /// What the cloud saved.
  final T value;

  /// `true` for `201` (created), `false` for `200` (replaced).
  final bool created;
}
