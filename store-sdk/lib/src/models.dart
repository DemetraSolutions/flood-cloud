/// Models of activation, context and events (`doc/Store-API.md` §4.1, §4.2,
/// §4.18).
library;

import 'json.dart';

/// Optional diagnostic data sent with the activation (§4.1).
final class StoreInstallation {
  /// Creates the data: strings of at most 64 characters (letters, digits,
  /// space and `. _ + -`).
  const StoreInstallation({this.appVersion, this.platform});

  /// Version of the point-of-sale application.
  final String? appVersion;

  /// Platform, for example `windows`.
  final String? platform;

  /// The JSON body fragment.
  Json toJson() =>
      withoutNulls({'appVersion': appVersion, 'platform': platform});
}

/// Result of a successful activation (§4.1).
///
/// [key] reaches the application **only once**: save it in the secure store of
/// the operating system before doing anything else. It never appears in
/// [toString].
final class StoreActivation {
  /// Creates an activation result.
  const StoreActivation({
    required this.key,
    required this.keyId,
    required this.groupId,
    required this.companyId,
    required this.placeId,
  });

  /// Reads the `data` of the response; a [FormatException] if a field is
  /// missing.
  factory StoreActivation.fromJson(Json json) => StoreActivation(
    key: reqString(json, 'key'),
    keyId: reqString(json, 'keyId'),
    groupId: reqString(json, 'groupId'),
    companyId: reqString(json, 'companyId'),
    placeId: reqString(json, 'placeId'),
  );

  /// The store key (`fc_sk_...`), shown only in the activation response.
  final String key;

  /// Identifier of the key (not secret).
  final String keyId;

  /// Group of the store.
  final String groupId;

  /// Company of the store.
  final String companyId;

  /// The store.
  final String placeId;

  @override
  String toString() =>
      'StoreActivation(keyId: $keyId, groupId: $groupId, companyId: $companyId, '
      'placeId: $placeId)';
}

/// What the key belongs to (§4.2).
final class StoreContext {
  /// Creates a context.
  const StoreContext({
    required this.groupId,
    required this.companyId,
    required this.placeId,
    required this.keyId,
    required this.activatedAt,
  });

  /// Reads the `data` of the response.
  factory StoreContext.fromJson(Json json) => StoreContext(
    groupId: reqString(json, 'groupId'),
    companyId: reqString(json, 'companyId'),
    placeId: reqString(json, 'placeId'),
    keyId: reqString(json, 'keyId'),
    activatedAt: reqDate(json, 'activatedAt'),
  );

  /// Group of the store.
  final String groupId;

  /// Current company of the store: it can change, read it at every start.
  final String companyId;

  /// The store.
  final String placeId;

  /// Identifier of the key.
  final String keyId;

  /// When the key was activated.
  final DateTime activatedAt;
}

/// `page` of a list response.
final class StorePageInfo {
  /// Creates the info.
  const StorePageInfo({required this.limit, this.next});

  /// Reads the `page` object.
  factory StorePageInfo.fromJson(Json json) => StorePageInfo(
    limit: reqInt(json, 'limit'),
    next: optString(json, 'next'),
  );

  /// Page size used by the cloud.
  final int limit;

  /// Cursor of the next page, `null` on the last one.
  final String? next;
}

/// One page of a list.
final class StorePage<T> {
  /// Creates a page.
  const StorePage({required this.items, required this.info});

  /// The elements, in the order of the cloud.
  final List<T> items;

  /// The paging data.
  final StorePageInfo info;

  /// Cursor of the next page, `null` when this is the last.
  String? get next => info.next;
}

/// Known `type` values of events; any other value must be ignored.
abstract final class StoreEventTypes {
  /// A public order arrived.
  static const orderCreated = 'order.created';

  /// A public order was canceled.
  static const orderCanceled = 'order.canceled';

  /// A public reservation arrived.
  static const tableReservationCreated = 'tableReservation.created';

  /// A public reservation changed.
  static const tableReservationUpdated = 'tableReservation.updated';

  /// A public reservation was canceled.
  static const tableReservationCanceled = 'tableReservation.canceled';
}

/// One event of the numbered register of the store (§4.18).
final class StoreEvent {
  /// Creates an event.
  const StoreEvent({
    required this.seq,
    required this.type,
    required this.occurredAt,
    required this.resourceKind,
    required this.resourceId,
    required this.current,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if it is malformed.
  factory StoreEvent.fromJson(Json json) {
    final resource = asJson(json['resource'], 'resource');
    final current = json['current'];
    return StoreEvent(
      seq: reqInt(json, 'seq'),
      type: reqString(json, 'type'),
      occurredAt: reqDate(json, 'occurredAt'),
      resourceKind: reqString(resource, 'kind'),
      resourceId: reqString(resource, 'id'),
      current: current == null ? null : asJson(current, 'current'),
      raw: json,
    );
  }

  /// Number of the event, from 1, without gaps for a store.
  final int seq;

  /// Kind of event: see [StoreEventTypes]. Unknown values must be ignored
  /// (the cursor still advances).
  final String type;

  /// When the event was born.
  final DateTime occurredAt;

  /// `order` or `tableReservation`.
  final String resourceKind;

  /// Identifier of the resource in the cloud.
  final String resourceId;

  /// The resource **as it is at reading time** (decide on this, not on
  /// [type]); `null` when it no longer exists.
  final Json? current;

  /// The event as sent by the cloud.
  final Json raw;
}

/// One page of events.
final class StoreEventsPage {
  /// Creates a page.
  const StoreEventsPage({required this.events, required this.limit, this.next});

  /// Events in `seq` order.
  final List<StoreEvent> events;

  /// Page size used by the cloud.
  final int limit;

  /// `seq` (text) to pass as `after` to continue, `null` when there is no more.
  final String? next;
}

/// Position of the store in the events register (§4.18).
final class StoreEventPosition {
  /// Creates a position.
  const StoreEventPosition({required this.last, this.acknowledged});

  /// Reads the `data` of the response.
  factory StoreEventPosition.fromJson(Json json) => StoreEventPosition(
    last: reqInt(json, 'last'),
    acknowledged: optInt(json, 'acknowledged'),
  );

  /// Last `seq` of the store (`0` when there are no events).
  final int last;

  /// Last `seq` the store confirmed, `null` if it never did.
  final int? acknowledged;
}
