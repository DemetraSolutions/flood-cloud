/// Models of the contact and loyalty card calls (`doc/Store-API.md` §4.10).
///
/// **Personal data.** A contact carries names, e-mails, phones, tax codes,
/// addresses and notes, and the code of a loyalty card is what the customer
/// shows at the till: treat all of it as personal data, **never write it in
/// logs**. The `toString` of every model shows identifiers and counts only,
/// never a name, a code or a number of the customer. The whole original object
/// is kept in `raw` (deeply unmodifiable) for the fields that are not typed.
///
/// **Balances are decimal currency units** (`12.5` is 12.50 euro), not cents,
/// as the catalog prices are. They are [num]: round them to the currency before
/// showing or summing them and never trust a stored one at the till (see the
/// README).
library;

import 'json.dart';

/// Values accepted by the `kind` filter of the contacts list.
abstract final class StoreContactKinds {
  /// Contacts that are customers.
  static const customers = 'customers';

  /// Contacts that are suppliers.
  static const suppliers = 'suppliers';

  /// Contacts that are neither.
  static const others = 'others';

  /// Every contact (the default).
  static const all = 'all';

  /// Every accepted value.
  static const values = {customers, suppliers, others, all};
}

/// A loyalty card code of a contact (one element of `fidelityCards`).
///
/// [code] is personal data: never log it.
final class StoreContactCard {
  /// Creates a card.
  const StoreContactCard({
    required this.code,
    required this.points,
    required this.advancedCardId,
    required this.raw,
  });

  /// Reads one element of `fidelityCards`; a [FormatException] if `code` is
  /// missing.
  factory StoreContactCard.fromJson(Json json) {
    final advanced = optJson(json, 'advanced');
    return StoreContactCard(
      code: reqString(json, 'code'),
      points: optInt(json, 'points') ?? 0,
      advancedCardId: advanced == null ? null : optString(advanced, 'cardId'),
      raw: json,
    );
  }

  /// The code the customer shows at the till. **Personal data.**
  final String code;

  /// Points of a **simple** card, moved by sales and by
  /// `adjustContactPoints`. For the code of an advanced card they are not the
  /// balance: read the advanced card.
  final int points;

  /// Identifier of the advanced card that has this code, `null` for a simple
  /// card (or when the cloud does not name it).
  final String? advancedCardId;

  /// The element as sent by the cloud (with the detail of the advanced card).
  final Json raw;

  /// Whether this code is also the code of an advanced card: its points are
  /// not written with `adjustContactPoints` but with `adjustFidelityCard`.
  bool get isAdvanced => raw['advanced'] != null;

  @override
  String toString() => 'StoreContactCard(advanced: $isAdvanced)';
}

/// A duplicate warning of a contact read with `getContact` (§4.10): its code,
/// tax code or VAT number is also used by other contacts.
final class StoreContactWarning {
  /// Creates a warning.
  const StoreContactWarning({
    required this.field,
    required this.issue,
    required this.contactIds,
    required this.others,
  });

  /// Reads one element of `warnings`.
  factory StoreContactWarning.fromJson(Json json) => StoreContactWarning(
    field: optString(json, 'field'),
    issue: optString(json, 'issue'),
    contactIds: stringList(json, 'contactIds'),
    others: optInt(json, 'others') ?? 0,
  );

  /// Name of the field that is used by other contacts (`code`,
  /// `person.taxCode`, `company.vatNumber`, `company.taxCode`).
  final String? field;

  /// Kind of problem, `duplicate`.
  final String? issue;

  /// The first other contacts that use the value.
  final List<String> contactIds;

  /// How many more contacts use it, not named.
  final int others;

  @override
  String toString() =>
      'StoreContactWarning(field: $field, issue: $issue, others: $others)';
}

/// A contact of the group (§4.10): the same representation as the backoffice
/// without the password and tokens of the account.
///
/// **Personal data**: [displayName], [code] and everything in [raw] (`person`,
/// `company`, `account`, `notes`, `eInvoicing`...) identify a customer. Never
/// log them. The contacts are the group's, not the store's.
final class StoreContact {
  /// Creates a contact.
  const StoreContact({
    required this.id,
    required this.code,
    required this.customer,
    required this.supplier,
    required this.contactGroupId,
    required this.priceListId,
    required this.profilingOptOut,
    required this.displayName,
    required this.fidelityCards,
    required this.warnings,
    required this.trashed,
    required this.trashedAt,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreContact.fromJson(Json json) => StoreContact(
    id: reqString(json, 'id'),
    code: optString(json, 'code'),
    customer: optBool(json, 'customer'),
    supplier: optBool(json, 'supplier'),
    contactGroupId: optString(json, 'contactGroupId'),
    priceListId: optString(json, 'priceListId'),
    profilingOptOut: optBool(json, 'profilingOptOut'),
    displayName: optString(json, 'displayName'),
    fidelityCards: List.unmodifiable([
      for (final card in jsonList(json, 'fidelityCards'))
        StoreContactCard.fromJson(card),
    ]),
    warnings: List.unmodifiable([
      for (final warning in jsonList(json, 'warnings'))
        StoreContactWarning.fromJson(warning),
    ]),
    trashed: optBool(json, 'trashed'),
    trashedAt: optDate(json, 'trashedAt'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the contact.
  final String id;

  /// The contact code. **Personal data.**
  final String? code;

  /// Whether the contact is a customer.
  final bool customer;

  /// Whether the contact is a supplier.
  final bool supplier;

  /// The group of contacts it belongs to.
  final String? contactGroupId;

  /// The price list sold to this contact.
  final String? priceListId;

  /// Whether the customer refused profiling (§4.10). A store can only set it
  /// to `true`; only the backoffice takes it back.
  final bool profilingOptOut;

  /// Company name, else first name and surname. **Personal data.**
  final String? displayName;

  /// The loyalty card codes of the contact.
  final List<StoreContactCard> fidelityCards;

  /// Duplicate warnings; only in the detail, empty in a list.
  final List<StoreContactWarning> warnings;

  /// Whether the contact is in the trash (a store cannot restore it).
  final bool trashed;

  /// When it was trashed.
  final DateTime? trashedAt;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change: the instant to keep for `updatedSince`.
  final DateTime? updatedAt;

  /// The contact as sent by the cloud. **Personal data.**
  final Json raw;

  @override
  String toString() =>
      'StoreContact(id: $id, trashed: $trashed, cards: ${fidelityCards.length})';
}

/// The balance of a simple card after `adjustContactPoints`.
///
/// [code] is personal data and is left out of `toString`.
final class StoreContactPoints {
  /// Creates the result.
  const StoreContactPoints({required this.code, required this.points});

  /// Reads the `data` of the response; a [FormatException] if a field is
  /// missing.
  factory StoreContactPoints.fromJson(Json json) => StoreContactPoints(
    code: reqString(json, 'code'),
    points: reqInt(json, 'points'),
  );

  /// The code of the card. **Personal data.**
  final String code;

  /// Points of the card after the adjustment (never below zero).
  final int points;

  @override
  String toString() => 'StoreContactPoints(points: $points)';
}

/// A group of contacts (§4.10), read only.
final class StoreContactGroup {
  /// Creates a group.
  const StoreContactGroup({
    required this.id,
    required this.name,
    required this.priceListId,
    required this.discountPercent,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreContactGroup.fromJson(Json json) => StoreContactGroup(
    id: reqString(json, 'id'),
    name: optString(json, 'name'),
    priceListId: optString(json, 'priceListId'),
    discountPercent: optNum(json, 'discountPercent'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the group.
  final String id;

  /// Name of the group.
  final String? name;

  /// The price list of its contacts.
  final String? priceListId;

  /// The discount of its contacts, 0 to 100.
  final num? discountPercent;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The group as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreContactGroup(id: $id)';
}

/// The type of an advanced loyalty card.
final class StoreFidelityCardType {
  /// Creates a type.
  const StoreFidelityCardType({
    required this.id,
    required this.name,
    required this.enabled,
    required this.prepaid,
    required this.pointsCollect,
  });

  /// Reads the `cardType` object; a [FormatException] if `id` is missing.
  factory StoreFidelityCardType.fromJson(Json json) => StoreFidelityCardType(
    id: reqString(json, 'id'),
    name: optString(json, 'name'),
    enabled: optBool(json, 'enabled'),
    prepaid: optBool(json, 'prepaid'),
    pointsCollect: optBool(json, 'pointsCollect'),
  );

  /// Identifier of the type.
  final String id;

  /// Name of the type.
  final String? name;

  /// Whether the type is enabled.
  final bool enabled;

  /// Whether the cards of the type have a prepaid credit.
  final bool prepaid;

  /// Whether the cards of the type collect points.
  final bool pointsCollect;

  @override
  String toString() => 'StoreFidelityCardType(id: $id)';
}

/// The points of a card on one collection of the group.
final class StoreFidelityCardPoints {
  /// Creates the points.
  const StoreFidelityCardPoints({
    required this.collectionId,
    required this.name,
    required this.points,
    required this.active,
  });

  /// Reads one element of `points`; a [FormatException] if `collectionId` is
  /// missing.
  factory StoreFidelityCardPoints.fromJson(Json json) =>
      StoreFidelityCardPoints(
        collectionId: reqString(json, 'collectionId'),
        name: optString(json, 'name'),
        points: optInt(json, 'points') ?? 0,
        active: optBool(json, 'active'),
      );

  /// Identifier of the points collection.
  final String collectionId;

  /// Name of the collection.
  final String? name;

  /// Points on this collection.
  final int points;

  /// Whether the collection is active: only active points count in
  /// [StoreFidelityCard.totalPoints].
  final bool active;

  @override
  String toString() =>
      'StoreFidelityCardPoints(collectionId: $collectionId, points: $points)';
}

/// A contact that has the code of a card (name only).
///
/// [displayName] is personal data.
final class StoreFidelityCardContact {
  /// Creates the reference.
  const StoreFidelityCardContact({required this.id, required this.displayName});

  /// Reads one element of `contacts`; a [FormatException] if `id` is missing.
  factory StoreFidelityCardContact.fromJson(Json json) =>
      StoreFidelityCardContact(
        id: reqString(json, 'id'),
        displayName: optString(json, 'displayName'),
      );

  /// Identifier of the contact.
  final String id;

  /// Name of the contact. **Personal data.**
  final String? displayName;

  @override
  String toString() => 'StoreFidelityCardContact(id: $id)';
}

/// An advanced loyalty card (§4.10): type, state, prepaid credit and points
/// per collection. The link with the customers is its [code] in their
/// contacts.
///
/// **Never trust a stored [balance] or [points] at the till**: read the card
/// again by code (`listFidelityCards(code: ...)`). [code] is personal data and
/// is left out of `toString`.
final class StoreFidelityCard {
  /// Creates a card.
  const StoreFidelityCard({
    required this.id,
    required this.code,
    required this.cardTypeId,
    required this.cardType,
    required this.enabled,
    required this.balance,
    required this.points,
    required this.totalPoints,
    required this.contacts,
    required this.contactsCount,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` or `code` is
  /// missing.
  factory StoreFidelityCard.fromJson(Json json) {
    final type = optJson(json, 'cardType');
    return StoreFidelityCard(
      id: reqString(json, 'id'),
      code: reqString(json, 'code'),
      cardTypeId: optString(json, 'cardTypeId'),
      cardType: type == null ? null : StoreFidelityCardType.fromJson(type),
      enabled: optBool(json, 'enabled'),
      balance: optNum(json, 'balance'),
      points: List.unmodifiable([
        for (final item in jsonList(json, 'points'))
          StoreFidelityCardPoints.fromJson(item),
      ]),
      totalPoints: optInt(json, 'totalPoints') ?? 0,
      contacts: List.unmodifiable([
        for (final item in jsonList(json, 'contacts'))
          StoreFidelityCardContact.fromJson(item),
      ]),
      contactsCount: optInt(json, 'contactsCount') ?? 0,
      createdAt: optDate(json, 'createdAt'),
      updatedAt: optDate(json, 'updatedAt'),
      raw: json,
    );
  }

  /// Identifier of the card.
  final String id;

  /// The code the customer shows. **Personal data.**
  final String code;

  /// Identifier of the type.
  final String? cardTypeId;

  /// The type, with whether the card is prepaid or collects points.
  final StoreFidelityCardType? cardType;

  /// Whether the card is active.
  final bool enabled;

  /// Prepaid credit in **decimal currency units** (`12.5` is 12.50 euro);
  /// `null` when the cloud has no number for it.
  final num? balance;

  /// Points per collection.
  final List<StoreFidelityCardPoints> points;

  /// Sum of the points of the active collections.
  final int totalPoints;

  /// The first (at most 20) contacts that have the code.
  final List<StoreFidelityCardContact> contacts;

  /// How many contacts have the code in all.
  final int contactsCount;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change of the card itself: **not** moved by credit and points, see
  /// the README.
  final DateTime? updatedAt;

  /// The card as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreFidelityCard(id: $id, contacts: $contactsCount)';
}

/// Who made a card movement.
///
/// [name] is personal data and is left out of `toString`.
final class StoreMovementOperator {
  /// Creates the operator.
  const StoreMovementOperator({
    required this.kind,
    required this.id,
    required this.name,
    required this.store,
  });

  /// Reads the `operator` object.
  factory StoreMovementOperator.fromJson(Json json) => StoreMovementOperator(
    kind: optString(json, 'kind'),
    id: optString(json, 'id'),
    name: optString(json, 'name'),
    store: optBool(json, 'store'),
  );

  /// `user` or `apiKey`.
  final String? kind;

  /// Identifier of the user or key.
  final String? id;

  /// Name of the user. **Personal data.**
  final String? name;

  /// Whether the movement was written by a store (the user is then the
  /// operator declared at the till).
  final bool store;

  @override
  String toString() => 'StoreMovementOperator(kind: $kind, store: $store)';
}

/// A movement of a card, newest first (§4.10).
final class StoreFidelityMovement {
  /// Creates a movement.
  const StoreFidelityMovement({
    required this.id,
    required this.date,
    required this.type,
    required this.balance,
    required this.points,
    required this.collectionId,
    required this.operator,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreFidelityMovement.fromJson(Json json) {
    final collection = optJson(json, 'collection');
    final operator = optJson(json, 'operator');
    return StoreFidelityMovement(
      id: reqString(json, 'id'),
      date: optDate(json, 'date'),
      type: optString(json, 'type'),
      balance: optNum(json, 'balance'),
      points: optNum(json, 'points'),
      collectionId: collection == null ? null : optString(collection, 'id'),
      operator: operator == null
          ? null
          : StoreMovementOperator.fromJson(operator),
      raw: json,
    );
  }

  /// Identifier of the movement.
  final String id;

  /// When it happened.
  final DateTime? date;

  /// `manually`, `import`, `sale` or `canceled_sale`; other values may come.
  final String? type;

  /// Credit moved, with sign, in decimal currency units.
  final num? balance;

  /// Points moved, with sign.
  final num? points;

  /// The points collection the points belong to.
  final String? collectionId;

  /// Who made it; `null` for a sale of the legacy.
  final StoreMovementOperator? operator;

  /// The movement as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreFidelityMovement(id: $id, type: $type)';
}
