/// Models of the configuration calls (`doc/Store-API.md` §4.3 to §4.8).
///
/// The documents are large and follow the backoffice shapes: only the stable
/// top-level fields are typed and the whole original object stays in `raw`.
/// An unknown field never fails the parsing and a missing optional one is
/// `null` (or empty for lists and maps).
///
/// Values read from a response are unmodifiable at any depth (`raw`
/// included); a model built by hand from a map of yours keeps your map.
///
/// **Credentials.** Group, place and users carry credentials in clear
/// (§2): none of these classes prints them in `toString`. The getters that
/// hold one say so; `raw` holds them too, so never log it.
library;

import 'json.dart';

/// Result of a conditional read (`If-None-Match`).
sealed class StoreConditional<T> {
  const StoreConditional();
}

/// The document changed (or no `ifNoneMatch` was sent): [value] is the new
/// one and [etag] the version to send next time.
final class StoreModified<T> extends StoreConditional<T> {
  /// Creates the result.
  const StoreModified(this.value, this.etag);

  /// The document.
  final T value;

  /// Value of the `ETag` header to pass as `ifNoneMatch` on the next read;
  /// `null` if the response had none. Treat it as opaque and do not log it
  /// (§2).
  final String? etag;

  @override
  String toString() => 'StoreModified<$T>(hasEtag: ${etag != null})';
}

/// `304`: the document is the same as the one with the `ifNoneMatch` sent.
final class StoreNotModified<T> extends StoreConditional<T> {
  /// Creates the result.
  const StoreNotModified();

  @override
  String toString() => 'StoreNotModified<$T>()';
}

/// One entry of the group `integrations` (§4.3).
final class StoreGroupIntegration {
  /// Creates an entry.
  const StoreGroupIntegration({required this.enabled, this.apiKey});

  /// Reads an entry.
  factory StoreGroupIntegration.fromJson(Json json) => StoreGroupIntegration(
    enabled: optBool(json, 'enabled'),
    apiKey: optString(json, 'apiKey'),
  );

  /// Whether the integration is on.
  final bool enabled;

  /// The key of the integration in clear, `null` when missing.
  ///
  /// Credential: never log, never forward to devices beyond what they need
  /// (doc §2, §4.3).
  final String? apiKey;

  @override
  String toString() => 'StoreGroupIntegration(enabled: $enabled)';
}

/// Configuration of the group of the store (§4.3).
final class StoreGroupConfig {
  /// Creates a configuration.
  const StoreGroupConfig({
    required this.id,
    required this.name,
    required this.description,
    required this.status,
    required this.trashed,
    required this.trashedAt,
    required this.demo,
    required this.features,
    required this.languages,
    required this.statsSettings,
    required this.integrations,
    required this.legacyApiKey,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads the `data` of the response; a [FormatException] if `id` is
  /// missing.
  factory StoreGroupConfig.fromJson(Json json) {
    final integrations = optJson(json, 'integrations') ?? const {};
    return StoreGroupConfig(
      id: reqString(json, 'id'),
      name: optString(json, 'name'),
      description: optString(json, 'description'),
      status: optString(json, 'status'),
      trashed: optBool(json, 'trashed'),
      trashedAt: optDate(json, 'trashedAt'),
      demo: optBool(json, 'demo'),
      features: optJson(json, 'features') ?? const {},
      languages: stringList(json, 'languages'),
      statsSettings: optJson(json, 'statsSettings'),
      integrations: Map.unmodifiable({
        for (final entry in integrations.entries)
          if (entry.value is Map<String, Object?>)
            entry.key: StoreGroupIntegration.fromJson(
              entry.value! as Map<String, Object?>,
            ),
      }),
      legacyApiKey: optString(json, 'legacyApiKey'),
      createdAt: optDate(json, 'createdAt'),
      updatedAt: optDate(json, 'updatedAt'),
      raw: json,
    );
  }

  /// Identifier of the group.
  final String id;

  /// Name of the group.
  final String? name;

  /// Description.
  final String? description;

  /// `active` or another status of the cloud, as sent.
  final String? status;

  /// Whether the group is in the trash.
  final bool trashed;

  /// When it went to the trash.
  final DateTime? trashedAt;

  /// Whether it is a demo group.
  final bool demo;

  /// Enabled functions, as sent.
  final Json features;

  /// Language codes of the group.
  final List<String> languages;

  /// Statistics settings, as sent.
  final Json? statsSettings;

  /// One entry per integration the cloud has, by name.
  ///
  /// Credential: each entry has an `apiKey`; never log, never forward to
  /// devices beyond what they need (doc §2, §4.3).
  final Map<String, StoreGroupIntegration> integrations;

  /// The key of the old service, valid for the **whole group**; temporary.
  ///
  /// Credential: never log, never forward to devices beyond what they need,
  /// never use for anything else (doc §2, §4.3).
  final String? legacyApiKey;

  /// Creation date.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The whole object as sent (catalogs such as `taxes` or `promotions` are
  /// here). It holds the credentials: never log it.
  final Json raw;

  @override
  String toString() =>
      'StoreGroupConfig(id: $id, name: $name, '
      'integrations: ${integrations.length})';
}

/// Configuration of the current company of the store (§4.4).
final class StoreCompanyConfig {
  /// Creates a configuration.
  const StoreCompanyConfig({
    required this.id,
    required this.groupId,
    required this.name,
    required this.vatNumber,
    required this.fiscalCode,
    required this.address,
    required this.currency,
    required this.email,
    required this.phone,
    required this.status,
    required this.trashed,
    required this.trashedAt,
    required this.expirationDate,
    required this.eInvoicing,
    required this.invoiceNumbering,
    required this.bankAccounts,
    required this.mealVoucherIssuers,
    required this.customerApp,
    required this.media,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads the `data` of the response; a [FormatException] if `id` is
  /// missing.
  factory StoreCompanyConfig.fromJson(Json json) => StoreCompanyConfig(
    id: reqString(json, 'id'),
    groupId: optString(json, 'groupId'),
    name: optString(json, 'name'),
    vatNumber: optString(json, 'vatNumber'),
    fiscalCode: optString(json, 'fiscalCode'),
    address: optJson(json, 'address'),
    currency: optString(json, 'currency'),
    email: optString(json, 'email'),
    phone: optString(json, 'phone'),
    status: optString(json, 'status'),
    trashed: optBool(json, 'trashed'),
    trashedAt: optDate(json, 'trashedAt'),
    expirationDate: optDate(json, 'expirationDate'),
    eInvoicing: optJson(json, 'eInvoicing'),
    invoiceNumbering: optJson(json, 'invoiceNumbering'),
    bankAccounts: jsonList(json, 'bankAccounts'),
    mealVoucherIssuers: jsonList(json, 'mealVoucherIssuers'),
    customerApp: optJson(json, 'customerApp'),
    media: optJson(json, 'media'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the company.
  final String id;

  /// Group of the company.
  final String? groupId;

  /// Name.
  final String? name;

  /// VAT number.
  final String? vatNumber;

  /// Fiscal code.
  final String? fiscalCode;

  /// Address (`street`, `postcode`, `city`, `province`, `country`), as sent.
  final Json? address;

  /// Currency code, for example `EUR`.
  final String? currency;

  /// Contact email.
  final String? email;

  /// Contact phone.
  final String? phone;

  /// `active` or another status of the cloud, as sent.
  final String? status;

  /// Whether the company is in the trash.
  final bool trashed;

  /// When it went to the trash.
  final DateTime? trashedAt;

  /// Expiration of the company, if any.
  final DateTime? expirationDate;

  /// Electronic invoicing settings, as sent.
  final Json? eInvoicing;

  /// Invoice numbering (`position`, `values`, `lastInvoiceNumber`, ...).
  final Json? invoiceNumbering;

  /// Bank accounts, as sent.
  final List<Json> bankAccounts;

  /// Meal voucher issuers, as sent.
  final List<Json> mealVoucherIssuers;

  /// Customer app settings, as sent.
  final Json? customerApp;

  /// Media settings, as sent.
  final Json? media;

  /// Creation date.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The whole object as sent.
  final Json raw;

  @override
  String toString() => 'StoreCompanyConfig(id: $id, name: $name)';
}

/// One device of the store, from `devices.items` (§4.5).
final class StorePlaceDevice {
  /// Creates a device.
  const StorePlaceDevice({
    required this.id,
    required this.type,
    required this.name,
    required this.automaticCashUsername,
    required this.automaticCashPassword,
    required this.raw,
  });

  /// Reads one item; a [FormatException] if `id` is missing.
  factory StorePlaceDevice.fromJson(Json json) => StorePlaceDevice(
    id: reqString(json, 'id'),
    type: optString(json, 'type'),
    name: optString(json, 'name'),
    automaticCashUsername: optString(json, 'automaticCashUsername'),
    automaticCashPassword: optString(json, 'automaticCashPassword'),
    raw: json,
  );

  /// Identifier of the device inside the store.
  final String id;

  /// Kind of device, for example `desk`.
  final String? type;

  /// Name given to the device.
  final String? name;

  /// User name of the automatic cash machine, `null` when missing.
  ///
  /// Credential: never log, never forward to devices beyond what they need
  /// (doc §2, §4.5).
  final String? automaticCashUsername;

  /// Password of the automatic cash machine, `null` when missing.
  ///
  /// Credential: never log, never forward to devices beyond what they need
  /// (doc §2, §4.5).
  final String? automaticCashPassword;

  /// The item as sent. It holds credentials: never log it.
  final Json raw;

  @override
  String toString() => 'StorePlaceDevice(id: $id, type: $type, name: $name)';
}

/// Configuration of the store itself (§4.5).
final class StorePlaceConfig {
  /// Creates a configuration.
  const StorePlaceConfig({
    required this.id,
    required this.groupId,
    required this.companyId,
    required this.name,
    required this.address,
    required this.priceListId,
    required this.invoiceSeries,
    required this.license,
    required this.openingHours,
    required this.integrations,
    required this.devices,
    required this.devicesEditable,
    required this.printStations,
    required this.rooms,
    required this.storages,
    required this.dealerSettings,
    required this.raw,
  });

  /// Reads the `data` of the response; a [FormatException] if `id` is
  /// missing.
  factory StorePlaceConfig.fromJson(Json json) {
    final devices = optJson(json, 'devices');
    return StorePlaceConfig(
      id: reqString(json, 'id'),
      groupId: optString(json, 'groupId'),
      companyId: optString(json, 'companyId'),
      name: optString(json, 'name'),
      address: optJson(json, 'address'),
      priceListId: optString(json, 'priceListId'),
      invoiceSeries: optString(json, 'invoiceSeries'),
      license: optJson(json, 'license'),
      openingHours: optJson(json, 'openingHours'),
      integrations: optJson(json, 'integrations') ?? const {},
      devices: devices == null
          ? const []
          : List.unmodifiable(
              jsonList(devices, 'items').map(StorePlaceDevice.fromJson),
            ),
      devicesEditable: devices == null
          ? null
          : optNullableBool(devices, 'editable'),
      printStations: jsonList(json, 'printStations'),
      rooms: jsonList(json, 'rooms'),
      storages: jsonList(json, 'storages'),
      dealerSettings: optJson(json, 'dealerSettings'),
      raw: json,
    );
  }

  /// Identifier of the store.
  final String id;

  /// Group of the store.
  final String? groupId;

  /// Current company of the store.
  final String? companyId;

  /// Name of the store.
  final String? name;

  /// Address, as sent.
  final Json? address;

  /// Price list of the store.
  final String? priceListId;

  /// Invoice series.
  final String? invoiceSeries;

  /// License (`plan`, `expirationDate`, `status`, `sentry`), as sent.
  final Json? license;

  /// Opening hours (`timezone`, `week`, `special`), as sent.
  final Json? openingHours;

  /// Integrations by name, as sent.
  ///
  /// Credential: the entries (payments, `tsh`, ...) hold keys and secrets in
  /// clear; never log, never forward to devices beyond what they need
  /// (doc §2, §4.5).
  final Json integrations;

  /// The devices of the store.
  ///
  /// Credential: the cash machine user and password of each device; never
  /// log, never forward to devices beyond what they need (doc §2, §4.5).
  final List<StorePlaceDevice> devices;

  /// `devices.editable`, `null` when absent.
  final bool? devicesEditable;

  /// Print stations, as sent.
  final List<Json> printStations;

  /// Rooms, as sent.
  final List<Json> rooms;

  /// Storages, as sent.
  final List<Json> storages;

  /// Settings of the dealer (`sentry`, `serverIp`, `connectorAddress`), as
  /// sent.
  final Json? dealerSettings;

  /// The whole object as sent. It holds credentials: never log it.
  final Json raw;

  @override
  String toString() =>
      'StorePlaceConfig(id: $id, name: $name, devices: ${devices.length})';
}

/// One area (province) of a country (§4.6).
final class StoreArea {
  /// Creates an area.
  const StoreArea({required this.code, required this.name});

  /// Reads an area; a [FormatException] if `code` or `name` is missing.
  factory StoreArea.fromJson(Json json) =>
      StoreArea(code: reqString(json, 'code'), name: reqString(json, 'name'));

  /// Code of the area, for example `MI`.
  final String code;

  /// Name of the area.
  final String name;

  @override
  String toString() => 'StoreArea($code)';
}

/// A country with its areas (§4.6).
final class StoreCountry {
  /// Creates a country.
  const StoreCountry({
    required this.code,
    required this.name,
    required this.areas,
  });

  /// Reads a country; a [FormatException] if `code` or `name` is missing.
  factory StoreCountry.fromJson(Json json) => StoreCountry(
    code: reqString(json, 'code'),
    name: reqString(json, 'name'),
    areas: List.unmodifiable(jsonList(json, 'areas').map(StoreArea.fromJson)),
  );

  /// Code of the country, for example `IT`.
  final String code;

  /// Name of the country.
  final String name;

  /// Its areas (provinces).
  final List<StoreArea> areas;

  @override
  String toString() => 'StoreCountry($code, areas: ${areas.length})';
}

/// Role of a user of the store (§4.7): `E`, `PA`, `CA` or `SA`; any other
/// value is kept as [StoreUserRole.unknown] and must not be allowed in.
final class StoreUserRole {
  const StoreUserRole._(this.value);

  /// A role the library does not know, with the text the cloud sent.
  const StoreUserRole.unknown(this.value);

  /// Reads the `role` text: a known value gives the constant, anything else
  /// an unknown role.
  factory StoreUserRole.parse(String value) => switch (value) {
    'E' => e,
    'PA' => pa,
    'CA' => ca,
    'SA' => sa,
    _ => StoreUserRole.unknown(value),
  };

  /// Employee of the store.
  static const e = StoreUserRole._('E');

  /// Administrator of the store.
  static const pa = StoreUserRole._('PA');

  /// Administrator of the company.
  static const ca = StoreUserRole._('CA');

  /// Administrator of the group.
  static const sa = StoreUserRole._('SA');

  /// The role as the cloud writes it.
  final String value;

  /// Whether the role is one of the four documented.
  bool get isKnown => this == e || this == pa || this == ca || this == sa;

  @override
  bool operator ==(Object other) =>
      other is StoreUserRole && other.value == value;

  @override
  int get hashCode => value.hashCode;

  @override
  String toString() => 'StoreUserRole($value)';
}

/// Status of a user (§4.7): `active` or `disabled`. A disabled user must not
/// be let in; any other value is [StoreUserStatus.unknown].
final class StoreUserStatus {
  const StoreUserStatus._(this.value);

  /// A status the library does not know, with the text the cloud sent.
  const StoreUserStatus.unknown(this.value);

  /// Reads the `status` text.
  factory StoreUserStatus.parse(String value) => switch (value) {
    'active' => active,
    'disabled' => disabled,
    _ => StoreUserStatus.unknown(value),
  };

  /// The user can work.
  static const active = StoreUserStatus._('active');

  /// The user is switched off: no access.
  static const disabled = StoreUserStatus._('disabled');

  /// The status as the cloud writes it.
  final String value;

  /// Whether the status is one of the two documented.
  bool get isKnown => this == active || this == disabled;

  @override
  bool operator ==(Object other) =>
      other is StoreUserStatus && other.value == value;

  @override
  int get hashCode => value.hashCode;

  @override
  String toString() => 'StoreUserStatus($value)';
}

/// A user who operates the store (§4.7).
final class StoreUser {
  /// Creates a user.
  const StoreUser({
    required this.id,
    required this.username,
    required this.firstName,
    required this.lastName,
    required this.role,
    required this.status,
    required this.trashed,
    required this.groupId,
    required this.companyIds,
    required this.placeIds,
    required this.pin,
    required this.pos,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreUser.fromJson(Json json) {
    final role = optString(json, 'role');
    final status = optString(json, 'status');
    return StoreUser(
      id: reqString(json, 'id'),
      username: optString(json, 'username'),
      firstName: optString(json, 'firstName'),
      lastName: optString(json, 'lastName'),
      role: role == null ? null : StoreUserRole.parse(role),
      status: status == null ? null : StoreUserStatus.parse(status),
      trashed: optBool(json, 'trashed'),
      groupId: optString(json, 'groupId'),
      companyIds: stringList(json, 'companyIds'),
      placeIds: stringList(json, 'placeIds'),
      pin: optString(json, 'pin'),
      pos: optJson(json, 'pos'),
      createdAt: optDate(json, 'createdAt'),
      updatedAt: optDate(json, 'updatedAt'),
      raw: json,
    );
  }

  /// Identifier of the user.
  final String id;

  /// User name.
  final String? username;

  /// First name.
  final String? firstName;

  /// Last name.
  final String? lastName;

  /// Role; `null` if the cloud did not send it.
  final StoreUserRole? role;

  /// Status; `null` if the cloud did not send it. Do not let a `disabled`
  /// user in.
  final StoreUserStatus? status;

  /// Whether the user is in the trash.
  final bool trashed;

  /// Group of the user.
  final String? groupId;

  /// Companies of the user.
  final List<String> companyIds;

  /// Stores of the user.
  final List<String> placeIds;

  /// The PIN as text (3 to 6 digits), `null` if the user has none.
  ///
  /// Credential: never log, never forward to devices beyond what they need
  /// (doc §2, §4.7).
  final String? pin;

  /// Enablement, permissions (`grants`) and preferences (`options`) of the
  /// point-of-sale apps, as sent.
  final Json? pos;

  /// Creation date.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The whole object as sent (email, phone, permissions, ...). It holds the
  /// PIN: never log it.
  final Json raw;

  @override
  String toString() => 'StoreUser(id: $id, role: ${role?.value})';
}
