/// Lots, serial numbers and scan of the catalog (`doc/Store-API.md` §4.9, step
/// LT6): the read models, the choice of the lot of a sale line and the check of
/// the serial numbers of a line before it is sent.
library;

import 'gs1.dart';
import 'json.dart';

/// How a product is tracked (§4.9): by lot, lot with expiry or serial number.
enum StoreTracking {
  /// Not tracked.
  none,

  /// Tracked by lot.
  lot,

  /// Tracked by lot with an expiry date (consumed by increasing expiry).
  lotExpiry,

  /// Tracked by serial number.
  serial,

  /// A value this version of the library does not know: do not assume the
  /// product is untracked.
  unknown;

  /// Reads the `tracking` of a product or of a scan; an absent value (a group
  /// without stock tracking) is [none], a text that is not known is [unknown].
  static StoreTracking parse(Object? value) => switch (value) {
    null => none,
    'none' => none,
    'lot' => lot,
    'lotExpiry' => lotExpiry,
    'serial' => serial,
    _ => unknown,
  };

  /// Whether the product has lots ([lot] or [lotExpiry]).
  bool get hasLots => this == lot || this == lotExpiry;
}

/// The `issue` values of the `422` of the lot, serial and scan calls and of the
/// sale and refund bodies (`details[].issue`).
abstract final class StoreTrackingIssues {
  /// `…/lots` of a product that is not tracked by lot (field `productId`).
  static const notLotTracked = 'notLotTracked';

  /// `…/serials` of a product that is not tracked by serial number.
  static const notSerialTracked = 'notSerialTracked';

  /// A sale line of a serial product without serial numbers, or a refund that
  /// must say which ones.
  static const serialsRequired = 'serialsRequired';

  /// The serial numbers are not as many as the quantity.
  static const serialQuantity = 'serialQuantity';

  /// A refund or credit note names a serial number that is not on the line.
  static const serialsNotInLine = 'serialsNotInLine';

  /// More than 3000 serial numbers in one sale (field `products`).
  static const tooManySerials = 'tooManySerials';

  /// Every issue of the lot, serial and sale calls.
  static const values = {
    notLotTracked,
    notSerialTracked,
    serialsRequired,
    serialQuantity,
    serialsNotInLine,
    tooManySerials,
  };
}

/// Stock of a lot (or of the unassigned part) in one storage of the place.
final class StoreLotStock {
  /// Creates the stock.
  const StoreLotStock({required this.storageId, required this.quantity});

  /// Reads one element of `stock` or `unassigned`.
  factory StoreLotStock.fromJson(Json json) => StoreLotStock(
    storageId: reqString(json, 'storageId'),
    quantity: optNum(json, 'quantity') ?? 0,
  );

  /// The storage.
  final String storageId;

  /// Quantity in load units; negative where the stock fell under what the lots
  /// hold.
  final num quantity;

  @override
  String toString() => 'StoreLotStock($storageId: $quantity)';
}

/// A lot of a product with its stock in the storages of the store's place.
final class StoreProductLot {
  /// Creates a lot.
  const StoreProductLot({
    required this.id,
    required this.code,
    required this.expiry,
    required this.expired,
    required this.barcode,
    required this.stock,
  });

  /// Reads one element of `data` of the lots call.
  factory StoreProductLot.fromJson(Json json) => StoreProductLot(
    id: reqString(json, 'id'),
    code: reqString(json, 'code'),
    expiry: optString(json, 'expiry'),
    expired: optBool(json, 'expired'),
    barcode: optString(json, 'barcode'),
    stock: List.unmodifiable(
      jsonList(json, 'stock').map(StoreLotStock.fromJson),
    ),
  );

  /// Identifier of the lot.
  final String id;

  /// Lot code as written on the label.
  final String code;

  /// Expiry date `YYYY-MM-DD`, or `null`.
  final String? expiry;

  /// Whether the expiry is before today (day of `Europe/Rome`). It only tells
  /// how things are: **the cloud never refuses a sale for an expired lot**, the
  /// till decides.
  final bool expired;

  /// The barcode of the lot (its label), or `null`.
  final String? barcode;

  /// Stock per storage of the store's place (empty for a lot listed with
  /// `includeEmpty`).
  final List<StoreLotStock> stock;

  /// Total quantity of the lot in the place.
  num get quantity => stock.fold<num>(0, (sum, item) => sum + item.quantity);

  @override
  String toString() => 'StoreProductLot($id, $code)';
}

/// The answer of the lots call: the lots in consumption order and the stock that
/// belongs to no lot.
final class StoreProductLots {
  /// Creates the answer.
  const StoreProductLots({required this.lots, required this.unassigned});

  /// Reads the envelope `{ data, unassigned }`.
  factory StoreProductLots.fromEnvelope(Json envelope, List<Json> data) =>
      StoreProductLots(
        lots: List.unmodifiable(data.map(StoreProductLot.fromJson)),
        unassigned: List.unmodifiable(
          jsonList(envelope, 'unassigned').map(StoreLotStock.fromJson),
        ),
      );

  /// The lots, in consumption order (by increasing expiry for `lotExpiry`,
  /// oldest first for `lot`).
  final List<StoreProductLot> lots;

  /// Per storage, the stock that belongs to no lot (only where it is not zero).
  /// A sibling of the lots, not a lot.
  final List<StoreLotStock> unassigned;

  /// The lot with [code], comparing without regard to case, or `null`.
  StoreProductLot? byCode(String code) {
    final wanted = code.toLowerCase();
    for (final lot in lots) {
      if (lot.code.toLowerCase() == wanted) return lot;
    }
    return null;
  }

  /// The lot whose barcode is [barcode] (exact), or `null`.
  StoreProductLot? byBarcode(String barcode) {
    for (final lot in lots) {
      if (lot.barcode == barcode) return lot;
    }
    return null;
  }
}

/// A serial number in stock in a storage of the store's place.
final class StoreSerialInStock {
  /// Creates the serial number.
  const StoreSerialInStock({
    required this.number,
    required this.storageId,
    required this.insertDate,
  });

  /// Reads one element of `data` of the serials call.
  factory StoreSerialInStock.fromJson(Json json) => StoreSerialInStock(
    number: reqString(json, 'number'),
    storageId: reqString(json, 'storageId'),
    insertDate: optDate(json, 'insertDate'),
  );

  /// The serial number.
  final String number;

  /// The storage it is in.
  final String storageId;

  /// When it entered the storage, `null` if not known.
  final DateTime? insertDate;

  @override
  String toString() => 'StoreSerialInStock($storageId)';
}

/// The product a scan resolved to.
final class StoreScannedProduct {
  /// Creates the product.
  const StoreScannedProduct({
    required this.id,
    required this.code,
    required this.name,
    required this.tracking,
  });

  /// Reads the `product` of a scan.
  factory StoreScannedProduct.fromJson(Json json) => StoreScannedProduct(
    id: reqString(json, 'id'),
    code: optString(json, 'code'),
    name: optString(json, 'name'),
    tracking: StoreTracking.parse(json['tracking']),
  );

  /// Identifier of the product.
  final String id;

  /// Product code.
  final String? code;

  /// Name in the first language of the group.
  final String? name;

  /// How the product is tracked.
  final StoreTracking tracking;

  @override
  String toString() => 'StoreScannedProduct($id)';
}

/// A lot as the scan found it, or as a sale line carries it
/// (`{ id, code, expiry }`; on a sale to send, any subset).
final class StoreLineLot {
  /// Creates a lot reference; at least one of [id] and [code] is expected on a
  /// line to send.
  const StoreLineLot({this.id, this.code, this.expiry});

  /// Reads the `lot` of a scan or of a sale line.
  factory StoreLineLot.fromJson(Json json) => StoreLineLot(
    id: optString(json, 'id'),
    code: optString(json, 'code'),
    expiry: optString(json, 'expiry'),
  );

  /// Identifier of the lot (it wins over [code] in the cloud).
  final String? id;

  /// Lot code.
  final String? code;

  /// Expiry date `YYYY-MM-DD`.
  final String? expiry;

  /// The object for the `lot` field of a sale line (fields that are `null` are
  /// left out).
  Json toJson() => {'id': ?id, 'code': ?code, 'expiry': ?expiry};

  @override
  String toString() => 'StoreLineLot(${id ?? code})';
}

/// Where a serial number is in stock.
final class StoreSerialPlace {
  /// Creates the place.
  const StoreSerialPlace({required this.placeId, required this.storageId});

  /// Reads `serialInStock`.
  factory StoreSerialPlace.fromJson(Json json) => StoreSerialPlace(
    placeId: reqString(json, 'placeId'),
    storageId: reqString(json, 'storageId'),
  );

  /// The point of sale (always the one of the key).
  final String placeId;

  /// The storage.
  final String storageId;

  @override
  String toString() => 'StoreSerialPlace($storageId)';
}

/// The result of the scan of one code (`GET …/catalog/scan`). A code of no
/// product is a normal outcome ([product] is `null`), never a `404`.
final class StoreScanResult {
  /// Creates a result.
  const StoreScanResult({
    required this.kind,
    required this.product,
    required this.ambiguous,
    this.gs1,
    this.lot,
    this.lotUnknown = false,
    this.lotMissing = false,
    this.lotIgnored = false,
    this.expiryMismatch = false,
    this.serial,
    this.serialInStock,
    this.hasSerialInStock = false,
  });

  /// Reads the `data` of the scan; the optional fields stay absent.
  factory StoreScanResult.fromJson(Json json) {
    final product = optJson(json, 'product');
    final gs1 = optJson(json, 'gs1');
    final lot = optJson(json, 'lot');
    final place = optJson(json, 'serialInStock');
    return StoreScanResult(
      kind: reqString(json, 'kind'),
      product: product == null ? null : StoreScannedProduct.fromJson(product),
      ambiguous: optBool(json, 'ambiguous'),
      gs1: gs1 == null ? null : Gs1Data.fromJson(gs1),
      lot: lot == null ? null : StoreLineLot.fromJson(lot),
      lotUnknown: optBool(json, 'lotUnknown'),
      lotMissing: optBool(json, 'lotMissing'),
      lotIgnored: optBool(json, 'lotIgnored'),
      expiryMismatch: optBool(json, 'expiryMismatch'),
      serial: optString(json, 'serial'),
      serialInStock: place == null ? null : StoreSerialPlace.fromJson(place),
      hasSerialInStock: json.containsKey('serialInStock'),
    );
  }

  /// `gs1` for a GS1 string, `barcode` for any other text.
  final String kind;

  /// The product, `null` when the code is of none the store reaches or when it
  /// is [ambiguous].
  final StoreScannedProduct? product;

  /// Two products or more have the code: none is chosen, the till must let the
  /// operator pick one by search.
  final bool ambiguous;

  /// What the GS1 string says, as read.
  final Gs1Data? gs1;

  /// The lot of the code: the one the GS1 string names or the one of a lot
  /// barcode.
  final StoreLineLot? lot;

  /// The GS1 string names a lot the product does not have: send it anyway with
  /// its code (the cloud keeps the stock without lot and records the anomaly
  /// `lotUnknown`).
  final bool lotUnknown;

  /// The barcode is the one of a lot that no longer exists.
  final bool lotMissing;

  /// The code carries a lot but lots are not looked for (the group has no stock
  /// tracking or the product does not track lots).
  final bool lotIgnored;

  /// The expiry of the GS1 string is not the one of the lot.
  final bool expiryMismatch;

  /// The serial number as read.
  final String? serial;

  /// Where the serial number is in stock in the store's place; `null` when it
  /// is not (see [hasSerialInStock]).
  final StoreSerialPlace? serialInStock;

  /// Whether the response said anything about the stock of the serial number:
  /// `false` means the field was absent (not a serial product).
  final bool hasSerialInStock;

  @override
  String toString() => 'StoreScanResult($kind, product: ${product?.id})';
}

/// How [chooseLot] decided.
enum StoreLotChoiceSource {
  /// The GS1 lot code is one of the product's lots.
  gs1Lot,

  /// The GS1 lot code is not a lot of the product: sent with its code.
  gs1UnknownLot,

  /// The plain code is the barcode of a lot.
  lotBarcode,

  /// Nothing says the lot: the operator chooses or the cloud assigns by expiry
  /// (FEFO) or by entry (FIFO).
  none,

  /// The string looked like GS1 but cannot be read (see
  /// [StoreLotChoice.failure]).
  unreadable,
}

/// The lot of a sale line decided from a scanned code (see [chooseLot]).
final class StoreLotChoice {
  /// Creates a choice.
  const StoreLotChoice({
    required this.source,
    this.lot,
    this.matched,
    this.expired = false,
    this.expiryMismatch = false,
    this.failure,
  });

  /// How the lot was decided.
  final StoreLotChoiceSource source;

  /// The value for the `lot` of the sale line, `null` when nothing says it.
  final StoreLineLot? lot;

  /// The lot of the product it was matched with (`null` for an unknown lot).
  final StoreProductLot? matched;

  /// Whether the lot is expired: the flag of the cloud for a lot of the
  /// product, the expiry of the GS1 string against the day of the clock (UTC)
  /// for an unknown one. **Advisory**: the library never refuses (decision 12);
  /// the till decides to warn, ask for confirmation or go on.
  final bool expired;

  /// The expiry of the GS1 string is not the one of the matched lot.
  final bool expiryMismatch;

  /// Why a GS1 string cannot be read, for [StoreLotChoiceSource.unreadable].
  final Gs1Failure? failure;

  @override
  String toString() => 'StoreLotChoice(${source.name})';
}

/// Decides the `lot` of a sale line from what the scanner read (pure).
///
/// Precedence (D-42, decision 6): the lot code of a GS1 string wins: a lot of
/// [lots] with that code (case insensitive) gives `{ id }`, an unknown code is
/// sent as `{ code, expiry }` (the cloud keeps the stock without lot and records
/// `lotUnknown`: never a refusal); a plain code that is the `barcode` of a lot
/// gives `{ id }`; otherwise there is no lot (the operator chooses or the cloud
/// assigns by FEFO/FIFO). An expired lot is flagged, never refused.
///
/// [scanned] is the text as read; [lots] the lots of the product (from
/// `catalog.lots`, `includeEmpty` as the till wants); [now] the clock for the
/// century of the GS1 dates and for [StoreLotChoice.expired] of an unknown lot.
/// Lot codes of GS1 are ASCII; compare codes of lots written with accents only
/// after Unicode normalization (NFC), which the cloud already stores.
StoreLotChoice chooseLot({
  required String scanned,
  required StoreProductLots lots,
  required DateTime now,
}) {
  final parsed = parseGs1(scanned, now);
  switch (parsed) {
    case null:
      final lot = lots.byBarcode(scanned);
      if (lot == null) return const StoreLotChoice(source: .none);
      return StoreLotChoice(
        source: .lotBarcode,
        lot: StoreLineLot(id: lot.id),
        matched: lot,
        expired: lot.expired,
      );
    case Gs1Failure():
      return StoreLotChoice(source: .unreadable, failure: parsed);
    case Gs1Data(:final lot, :final expiry):
      if (lot == null) return const StoreLotChoice(source: .none);
      final known = lots.byCode(lot);
      if (known != null) {
        return StoreLotChoice(
          source: .gs1Lot,
          lot: StoreLineLot(id: known.id),
          matched: known,
          expired: known.expired,
          expiryMismatch:
              expiry != null && known.expiry != null && known.expiry != expiry,
        );
      }
      return StoreLotChoice(
        source: .gs1UnknownLot,
        lot: StoreLineLot(code: lot, expiry: expiry),
        expired: expiry != null && expiry.compareTo(_day(now)) < 0,
      );
  }
}

String _day(DateTime moment) {
  final utc = moment.toUtc();
  String two(int value) => value.toString().padLeft(2, '0');
  return '${utc.year.toString().padLeft(4, '0')}-${two(utc.month)}-'
      '${two(utc.day)}';
}

/// What is wrong with the serial numbers of a sale line (see
/// [serialProblemOf]); the `issue` of the `422` the cloud would answer.
enum StoreSerialProblem {
  /// None at all.
  serialsRequired,

  /// Not as many as the quantity in load units.
  serialQuantity,
}

/// Checks that a line of a product tracked by serial number carries as many
/// serial numbers as the units it sells, the rule that makes the cloud refuse
/// the sale (`422` `products.N.serials`): call it before sending a sale or an
/// amendment.
///
/// [quantity] is the `qt` of the line; [serials] its serial numbers;
/// [conversionRatio] the ratio of the product when the sale units are not the
/// load units (units to load = quantity divided by the ratio, an integer).
/// A line that does not sell (a quantity that is not above zero) has nothing to
/// say. Returns `null` when the line is fine. Call it only for products whose
/// `tracking` is [StoreTracking.serial] and that are kept in stock, not for the
/// components of a menu and not for refund lines.
StoreSerialProblem? serialProblemOf({
  required num quantity,
  required List<String> serials,
  num conversionRatio = 1,
}) {
  if (quantity <= 0) return null;
  if (serials.isEmpty) return StoreSerialProblem.serialsRequired;
  final ratio = conversionRatio > 0 ? conversionRatio : 1;
  final units = (quantity / ratio * 1e6).round() / 1e6;
  return units == units.truncateToDouble() && units == serials.length
      ? null
      : StoreSerialProblem.serialQuantity;
}

/// Most serial numbers one sale may carry (more is `422` `tooManySerials`).
const int maxSerialsPerSale = 3000;

/// Most serial numbers of one product in a sale (the rest is discarded with the
/// anomaly `serialsExcess`).
const int maxSerialsPerLine = 300;
