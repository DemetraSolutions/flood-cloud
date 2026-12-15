/// Models of the table reservations (`doc/Store-API.md` §4.17).
library;

import 'json.dart';

/// Writable `status` values of a reservation. The cloud returns the text as
/// written (it can be `refused` or an unknown one).
abstract final class ReservationStatuses {
  /// Confirmed by the store.
  static const confirmed = 'confirmed';

  /// Not confirmed yet (public reservations arrive like this).
  static const unconfirmed = 'unconfirmed';

  /// Rejected by the store.
  static const rejected = 'rejected';

  /// The customer arrived.
  static const arrived = 'arrived';

  /// The customer did not arrive.
  static const notArrived = 'notArrived';

  /// Canceled by the store (also the way to cancel a public one).
  static const deleted = 'deleted';

  /// Finished.
  static const ended = 'ended';

  /// Waiting for the card.
  static const waitingCard = 'waitingCard';

  /// Table ready.
  static const tableReady = 'tableReady';

  /// On the queue.
  static const onQueue = 'onQueue';

  /// On the waiting list.
  static const waitingList = 'waitingList';
}

/// Table of a reservation.
final class ReservationTable {
  /// Creates a table.
  const ReservationTable({
    required this.tableId,
    this.roomName,
    this.tableName,
  });

  /// Reads one `tables` element.
  factory ReservationTable.fromJson(Json json) => ReservationTable(
    tableId: optString(json, 'tableId') ?? '',
    roomName: optString(json, 'roomName'),
    tableName: optString(json, 'tableName'),
  );

  /// Id of the table (`places.rooms[].tables[].id`).
  final String tableId;

  /// Name of the room, only if a provider wrote it.
  final String? roomName;

  /// Name of the table, only if a provider wrote it.
  final String? tableName;
}

/// Contact of a reservation. Personal data: keep it out of logs.
final class ReservationContact {
  /// Creates a contact.
  const ReservationContact({
    this.name,
    this.surname,
    this.aggregatedName,
    this.telephone,
    this.email,
  });

  /// Reads the `contact` object.
  factory ReservationContact.fromJson(Json json) => ReservationContact(
    name: optString(json, 'name'),
    surname: optString(json, 'surname'),
    aggregatedName: optString(json, 'aggregatedName'),
    telephone: optString(json, 'telephone'),
    email: optString(json, 'email'),
  );

  /// Name.
  final String? name;

  /// Surname.
  final String? surname;

  /// Name and surname together.
  final String? aggregatedName;

  /// Telephone.
  final String? telephone;

  /// E-mail.
  final String? email;

  /// The JSON for a write (absent values are omitted).
  Json toJson() => withoutNulls({
    'name': name,
    'surname': surname,
    'aggregatedName': aggregatedName,
    'telephone': telephone,
    'email': email,
  });

  @override
  String toString() => 'ReservationContact(<personal data>)';
}

/// Preference of a reservation (for example "near the window").
final class ReservationPreference {
  /// Creates a preference.
  const ReservationPreference({required this.name, required this.active});

  /// Name of the preference (1 to 200 characters).
  final String name;

  /// Whether it is requested.
  final bool active;

  /// The JSON for a write.
  Json toJson() => {'name': name, 'active': active};
}

/// A table reservation as the cloud returns it (§4.17). [raw] keeps the whole
/// map (provider preferences can have other shapes).
final class TableReservation {
  /// Creates a reservation.
  const TableReservation({
    required this.id,
    required this.raw,
    this.timestampId,
    this.reference,
    this.provider,
    this.status,
    this.dateFrom,
    this.duration,
    this.seats,
    this.tables = const [],
    this.contact,
    this.customerId,
    this.notes,
    this.preferences = const [],
    this.received = false,
    this.createdAt,
    this.updatedAt,
    this.origin,
    this.version,
    this.canceledBy,
  });

  /// Reads one reservation (an element of `data`, or `current` of an event).
  factory TableReservation.fromJson(Json json) {
    final contact = optJson(json, 'contact');
    return TableReservation(
      id: reqString(json, 'id'),
      raw: json,
      timestampId: optString(json, 'timestampId'),
      reference: optString(json, 'reference'),
      provider: optString(json, 'provider'),
      status: optString(json, 'status'),
      dateFrom: optDate(json, 'dateFrom'),
      duration: optInt(json, 'duration'),
      seats: optInt(json, 'seats'),
      tables: [
        for (final t in jsonList(json, 'tables')) ReservationTable.fromJson(t),
      ],
      contact: contact == null ? null : ReservationContact.fromJson(contact),
      customerId: optString(json, 'customerId'),
      notes: optString(json, 'notes'),
      preferences: jsonList(json, 'preferences'),
      received: optBool(json, 'received'),
      createdAt: optDate(json, 'createdAt'),
      updatedAt: optDate(json, 'updatedAt'),
      origin: optString(json, 'origin'),
      version: optInt(json, 'version'),
      canceledBy: optString(json, 'canceledBy'),
    );
  }

  /// Id of the reservation in the cloud (opaque). Send it as `cloudId` on the
  /// first save of a public reservation.
  final String id;

  /// The reservation as sent by the cloud, with every field.
  final Json raw;

  /// Identity chosen by the store; `null` for a public reservation never
  /// saved by the store.
  final String? timestampId;

  /// Reference of the provider (read only).
  final String? reference;

  /// `manually`, `plateform`, `cooperto`, `flood`... (read only).
  final String? provider;

  /// Status as written (see [ReservationStatuses]; it can be unknown).
  final String? status;

  /// Start.
  final DateTime? dateFrom;

  /// Duration in milliseconds.
  final int? duration;

  /// Seats.
  final int? seats;

  /// Tables.
  final List<ReservationTable> tables;

  /// Contact. Personal data.
  final ReservationContact? contact;

  /// Contact id in the registry.
  final String? customerId;

  /// Notes. Personal data.
  final String? notes;

  /// Preferences, in the free shape of the cloud or of a provider.
  final List<Json> preferences;

  /// Read only flag.
  final bool received;

  /// Creation.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// `public` for reservations of the public APIs, `null` for the others.
  final String? origin;

  /// Version of a public reservation: send it in every `PUT`.
  final int? version;

  /// `integrator`, `store` or `null`.
  final String? canceledBy;

  /// Whether this is a reservation of the public APIs.
  bool get isPublic => origin == 'public';
}

/// Body of `PUT .../table-reservations/{timestampId}` (§4.17).
///
/// The write **replaces** what the cloud owns: an optional field left `null`
/// is removed. Always send the whole reservation.
final class TableReservationInput {
  /// Creates a body; [dateFrom], [seats] and [status] are mandatory.
  const TableReservationInput({
    required this.dateFrom,
    required this.seats,
    required this.status,
    this.duration,
    this.tableIds,
    this.contact,
    this.customerId,
    this.notes,
    this.preferences,
    this.cloudId,
    this.version,
  });

  /// Start (sent as a UTC instant).
  final DateTime dateFrom;

  /// Seats, 0 to 9999.
  final int seats;

  /// See [ReservationStatuses].
  final String status;

  /// Duration in milliseconds, 0 to 86 400 000.
  final int? duration;

  /// Ids of the tables (at most 50).
  final List<String>? tableIds;

  /// Contact.
  final ReservationContact? contact;

  /// Contact id in the registry.
  final String? customerId;

  /// Notes (up to 2000 characters).
  final String? notes;

  /// Preferences (at most 50).
  final List<ReservationPreference>? preferences;

  /// First save of a public reservation: the `id` received, which links the
  /// new `timestampId` to it. Without it a second reservation is created.
  final String? cloudId;

  /// Mandatory for public reservations: the `version` of the last reading.
  final int? version;

  /// The JSON body; `null` fields are omitted.
  Json toJson() => withoutNulls({
    'dateFrom': dateFrom.toUtc().toIso8601String(),
    'seats': seats,
    'status': status,
    'duration': duration,
    'tableIds': tableIds,
    'contact': contact?.toJson(),
    'customerId': customerId,
    'notes': notes,
    'preferences': preferences == null
        ? null
        : [for (final p in preferences!) p.toJson()],
    'cloudId': cloudId,
    'version': version,
  });
}
