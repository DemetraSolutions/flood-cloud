/// Models and helpers of the catalog calls (`doc/Store-API.md` §4.9).
///
/// Like the configuration models, only the stable top-level fields are typed
/// and the whole original object stays in `raw`; an unknown field never fails
/// the parsing and a missing optional one is `null` (empty for lists and maps).
///
/// **Prices are decimal currency units** (`"gross": 12.2` is 12.20 euro), not
/// cents like every other amount of the API. They are [num] because the cloud
/// may write `10` or `10.0`: do not compare them with `==` after arithmetic and
/// round to the currency before showing or summing them.
library;

import 'dart:math';

import 'json.dart';
import 'tracking.dart';

/// Values accepted by the `family` filter of the products list.
abstract final class StoreProductFamilies {
  /// Products.
  static const products = 'products';

  /// Services.
  static const services = 'services';

  /// Taxable goods (`tgm`).
  static const tgm = 'tgm';

  /// Modifiers (variants).
  static const modifiers = 'modifiers';

  /// Every accepted value.
  static const all = {products, services, tgm, modifiers};
}

/// A text per language (`{"it": "Acqua"}`); values that are not text are
/// skipped.
Map<String, String> _localized(Json json, String key) {
  final value = optJson(json, key);
  if (value == null) return const {};
  return Map.unmodifiable({
    for (final entry in value.entries)
      if (entry.value case final String text) entry.key: text,
  });
}

/// A price of a product (one entry of `prices`).
///
/// [net] and [gross] are **decimal currency units**, not cents.
final class StorePrice {
  /// Creates a price.
  const StorePrice({
    required this.id,
    required this.priceListId,
    required this.currency,
    required this.taxId,
    required this.net,
    required this.gross,
    required this.discount,
    required this.raw,
  });

  /// Reads one element of `prices`; a [FormatException] if `id` is missing.
  factory StorePrice.fromJson(Json json) => StorePrice(
    id: reqString(json, 'id'),
    priceListId: optString(json, 'priceListId'),
    currency: optString(json, 'currency'),
    taxId: optString(json, 'taxId'),
    net: optNum(json, 'net'),
    gross: optNum(json, 'gross'),
    discount: optNum(json, 'discount'),
    raw: json,
  );

  /// Identifier of the price inside the product.
  final String id;

  /// Price list it belongs to.
  final String? priceListId;

  /// Currency code, for example `EUR`.
  final String? currency;

  /// Tax (VAT) of the group applied to the price.
  final String? taxId;

  /// Taxable amount in decimal currency units (`10` is 10.00).
  final num? net;

  /// Amount with tax in decimal currency units (`12.2` is 12.20).
  final num? gross;

  /// Discount, in the unit the cloud sends it.
  final num? discount;

  /// The price as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StorePrice(id: $id)';
}

/// A product, service or modifier of the catalog (§4.9).
///
/// Costs, suppliers and `simpleCost` are never sent to a store. `stock` holds
/// the quantities of the store's own place only (see [raw]).
final class StoreProduct {
  /// Creates a product.
  const StoreProduct({
    required this.id,
    required this.family,
    required this.type,
    required this.isModifier,
    required this.enabled,
    required this.code,
    required this.name,
    required this.shortName,
    required this.description,
    required this.brandId,
    required this.categoryIds,
    required this.prices,
    this.tracking = StoreTracking.none,
    required this.editable,
    required this.placeEditable,
    required this.trashed,
    required this.trashedAt,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreProduct.fromJson(Json json) => StoreProduct(
    id: reqString(json, 'id'),
    family: optString(json, 'family'),
    type: optString(json, 'type'),
    isModifier: optBool(json, 'isModifier'),
    enabled: optBool(json, 'enabled'),
    code: optString(json, 'code'),
    name: _localized(json, 'name'),
    shortName: _localized(json, 'shortName'),
    description: _localized(json, 'description'),
    brandId: optString(json, 'brandId'),
    categoryIds: stringList(json, 'categoryIds'),
    prices: List.unmodifiable(
      jsonList(json, 'prices').map(StorePrice.fromJson),
    ),
    tracking: StoreTracking.parse(json['tracking']),
    editable: optBool(json, 'editable'),
    placeEditable: optBool(json, 'placeEditable'),
    trashed: optBool(json, 'trashed'),
    trashedAt: optDate(json, 'trashedAt'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the product.
  final String id;

  /// `products`, `services`, `tgm` or `modifiers` (see
  /// [StoreProductFamilies]); other values are kept as sent.
  final String? family;

  /// Kind inside the family, as sent.
  final String? type;

  /// Whether it is a modifier (variant).
  final bool isModifier;

  /// Whether it is on sale. A disabled product still comes from the incremental
  /// read, so the store can remove it.
  final bool enabled;

  /// Product code.
  final String? code;

  /// Name per language.
  final Map<String, String> name;

  /// Short name per language.
  final Map<String, String> shortName;

  /// Description per language.
  final Map<String, String> description;

  /// Brand, if any.
  final String? brandId;

  /// Categories of the product.
  final List<String> categoryIds;

  /// Prices, in decimal currency units.
  final List<StorePrice> prices;

  /// How the product is tracked (lots, expiry, serial numbers); [StoreTracking.none]
  /// when it is not or when the field is absent. The store reads it only. Lot
  /// barcodes are not among the barcodes of the product: read them with
  /// `catalog.lots`.
  final StoreTracking tracking;

  /// Whether the store may change the **whole** product.
  final bool editable;

  /// Whether the store may change at least the data of its own place.
  final bool placeEditable;

  /// Whether the product is in the trash (seen only with `updatedSince`).
  final bool trashed;

  /// When it went to the trash.
  final DateTime? trashedAt;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change: keep the largest one for the incremental read.
  final DateTime? updatedAt;

  /// The product as sent by the cloud (barcodes, places, stock, components...).
  final Json raw;

  @override
  String toString() => 'StoreProduct(id: $id, family: $family)';
}

/// A product category (§4.9).
final class StoreCategory {
  /// Creates a category.
  const StoreCategory({
    required this.id,
    required this.name,
    required this.description,
    required this.enabled,
    required this.position,
    required this.parentId,
    required this.parentHidden,
    required this.depth,
    required this.cyclic,
    required this.editable,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreCategory.fromJson(Json json) => StoreCategory(
    id: reqString(json, 'id'),
    name: _localized(json, 'name'),
    description: _localized(json, 'description'),
    enabled: optBool(json, 'enabled'),
    position: optInt(json, 'position'),
    parentId: optString(json, 'parentId'),
    parentHidden: optBool(json, 'parentHidden'),
    depth: optInt(json, 'depth'),
    cyclic: optBool(json, 'cyclic'),
    editable: optBool(json, 'editable'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the category.
  final String id;

  /// Name per language.
  final Map<String, String> name;

  /// Description per language.
  final Map<String, String> description;

  /// Whether it is active.
  final bool enabled;

  /// Position among its siblings.
  final int? position;

  /// Parent category, `null` for a root.
  final String? parentId;

  /// Whether a parent is disabled.
  final bool parentHidden;

  /// Depth in the tree, 0 for a root.
  final int? depth;

  /// Whether the category is part of a cycle.
  final bool cyclic;

  /// Whether the store may change it.
  final bool editable;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change: keep the largest one for the incremental read.
  final DateTime? updatedAt;

  /// The category as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreCategory(id: $id)';
}

/// A node of the compact category tree (`categories/tree`).
final class StoreCategoryNode {
  /// Creates a node.
  const StoreCategoryNode({
    required this.id,
    required this.name,
    required this.parentId,
    required this.parentHidden,
    required this.position,
    required this.enabled,
    required this.children,
    required this.raw,
  });

  /// Reads one node and, recursively, its children; a [FormatException] if
  /// `id` is missing.
  factory StoreCategoryNode.fromJson(Json json) => StoreCategoryNode(
    id: reqString(json, 'id'),
    name: optString(json, 'name'),
    parentId: optString(json, 'parentId'),
    parentHidden: optBool(json, 'parentHidden'),
    position: optInt(json, 'position'),
    enabled: optBool(json, 'enabled'),
    children: List.unmodifiable(
      jsonList(json, 'children').map(StoreCategoryNode.fromJson),
    ),
    raw: json,
  );

  /// Identifier of the category.
  final String id;

  /// Name (one text, not per language).
  final String? name;

  /// Parent, `null` for a root.
  final String? parentId;

  /// Whether a parent is disabled.
  final bool parentHidden;

  /// Position among its siblings.
  final int? position;

  /// Whether it is active.
  final bool enabled;

  /// Child nodes.
  final List<StoreCategoryNode> children;

  /// The node as sent by the cloud.
  final Json raw;

  @override
  String toString() =>
      'StoreCategoryNode(id: $id, children: ${children.length})';
}

/// A cash department (§4.9). Read only.
final class StoreDepartment {
  /// Creates a department.
  const StoreDepartment({
    required this.id,
    required this.code,
    required this.taxId,
    required this.name,
    required this.description,
    required this.enabled,
    required this.placeIds,
    required this.editable,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreDepartment.fromJson(Json json) => StoreDepartment(
    id: reqString(json, 'id'),
    code: optInt(json, 'code'),
    taxId: optString(json, 'taxId'),
    name: _localized(json, 'name'),
    description: _localized(json, 'description'),
    enabled: optBool(json, 'enabled'),
    placeIds: stringList(json, 'placeIds'),
    editable: optBool(json, 'editable'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the department.
  final String id;

  /// Department number of the fiscal printer.
  final int? code;

  /// Tax of the department.
  final String? taxId;

  /// Name per language.
  final Map<String, String> name;

  /// Description per language.
  final Map<String, String> description;

  /// Whether it is active.
  final bool enabled;

  /// Places it is available in (empty: all).
  final List<String> placeIds;

  /// Always `false` for a store in practice: departments are read only.
  final bool editable;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The department as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreDepartment(id: $id)';
}

/// A product brand (§4.9).
final class StoreBrand {
  /// Creates a brand.
  const StoreBrand({
    required this.id,
    required this.name,
    required this.description,
    required this.enabled,
    required this.placeIds,
    required this.editable,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreBrand.fromJson(Json json) => StoreBrand(
    id: reqString(json, 'id'),
    name: _localized(json, 'name'),
    description: _localized(json, 'description'),
    enabled: optBool(json, 'enabled'),
    placeIds: stringList(json, 'placeIds'),
    editable: optBool(json, 'editable'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the brand.
  final String id;

  /// Name per language.
  final Map<String, String> name;

  /// Description per language.
  final Map<String, String> description;

  /// Whether it is active (disabled brands are listed too).
  final bool enabled;

  /// Places it is available in (empty: all).
  final List<String> placeIds;

  /// Whether the store may change or delete it.
  final bool editable;

  /// When it was created.
  final DateTime? createdAt;

  /// Last change: keep the largest one for the incremental read.
  final DateTime? updatedAt;

  /// The brand as sent by the cloud (with the `media` feature also `image`,
  /// which a store reads but never writes).
  final Json raw;

  @override
  String toString() => 'StoreBrand(id: $id)';
}

/// One attribute of an [StoreAttributeGroup].
final class StoreAttribute {
  /// Creates an attribute.
  const StoreAttribute({
    required this.id,
    required this.name,
    required this.raw,
  });

  /// Reads one attribute; a [FormatException] if `id` is missing.
  factory StoreAttribute.fromJson(Json json) => StoreAttribute(
    id: reqString(json, 'id'),
    name: _localized(json, 'name'),
    raw: json,
  );

  /// Identifier of the attribute.
  final String id;

  /// Name per language.
  final Map<String, String> name;

  /// The attribute as sent by the cloud.
  final Json raw;

  @override
  String toString() => 'StoreAttribute(id: $id)';
}

/// A group of attributes (for example sizes). Read only for a store.
final class StoreAttributeGroup {
  /// Creates a group.
  const StoreAttributeGroup({
    required this.id,
    required this.name,
    required this.attributes,
    required this.editable,
    required this.createdAt,
    required this.updatedAt,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreAttributeGroup.fromJson(Json json) => StoreAttributeGroup(
    id: reqString(json, 'id'),
    name: _localized(json, 'name'),
    attributes: List.unmodifiable(
      jsonList(json, 'attributes').map(StoreAttribute.fromJson),
    ),
    editable: optBool(json, 'editable'),
    createdAt: optDate(json, 'createdAt'),
    updatedAt: optDate(json, 'updatedAt'),
    raw: json,
  );

  /// Identifier of the group.
  final String id;

  /// Name per language.
  final Map<String, String> name;

  /// The attributes of the group.
  final List<StoreAttribute> attributes;

  /// Whether the store may change it (never, in practice).
  final bool editable;

  /// When it was created (`null` for groups without a date).
  final DateTime? createdAt;

  /// Last change.
  final DateTime? updatedAt;

  /// The group as sent by the cloud.
  final Json raw;

  @override
  String toString() =>
      'StoreAttributeGroup(id: $id, attributes: ${attributes.length})';
}

/// An item read with its version: [etag] is the `If-Match` of the next write.
final class StoreVersioned<T> {
  /// Creates the result.
  const StoreVersioned(this.value, this.etag);

  /// The item.
  final T value;

  /// The strong `ETag` of this version, passed as `ifMatch` to the next
  /// update, trash or restore. If the item changed meanwhile the write answers
  /// [StorePreconditionFailedException]: read again and retry.
  final String etag;

  @override
  String toString() => 'StoreVersioned<$T>()';
}

/// A created item: the entity, its first version and the id of `Location`.
final class StoreCreated<T> {
  /// Creates the result.
  const StoreCreated(this.value, this.etag, this.id);

  /// The new item.
  final T value;

  /// The strong `ETag` of the new item, the first `ifMatch`.
  final String etag;

  /// Identifier in the `Location` header of the response.
  final String id;

  @override
  String toString() => 'StoreCreated<$T>(id: $id)';
}

/// A new key for the `Idempotency-Key` of a creation: a random UUID v4 from
/// [Random.secure].
///
/// Generate it **once per intended creation** and keep it until the answer is
/// known: the same key with the same body answers again as the first time, a
/// different body answers `409`. Keys are bound to the store key and last 24
/// hours.
String newIdempotencyKey() => uuidV4(Random.secure());
