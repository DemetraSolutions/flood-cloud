/// Models of the warehouse calls (`doc/Store-API.md` §4.15), **read only**.
///
/// Quantities are [num] in the unit of load of the product. A number that is
/// not finite in the cloud's data is `null` here.
///
/// **Privacy.** A movement carries notes, document numbers and the ids of the
/// operator that wrote it. The `toString` of every model shows identifiers,
/// the type and counts only: never a note, a document number or a date. Never
/// write those values in logs. The whole original object is kept in `raw`
/// (deeply unmodifiable when it comes from a response) for the fields that are
/// not typed.
library;

import 'json.dart';

/// The stock of a product in one storage of the point of sale (§4.15).
final class StoreStockStorage {
  /// Creates the entry.
  const StoreStockStorage({
    required this.storageId,
    required this.quantity,
    required this.min,
    required this.max,
    required this.raw,
  });

  /// Reads an entry; a [FormatException] if `storageId` is missing.
  factory StoreStockStorage.fromJson(Json json) => StoreStockStorage(
    storageId: reqString(json, 'storageId'),
    quantity: optNum(json, 'quantity'),
    min: optNum(json, 'min'),
    max: optNum(json, 'max'),
    raw: json,
  );

  /// The storage (24 hexadecimal characters).
  final String storageId;

  /// The quantity in stock, `null` when the cloud holds no valid number.
  final num? quantity;

  /// The minimum stock, `null` when none is set.
  final num? min;

  /// The maximum stock, `null` when none is set.
  final num? max;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() => 'StoreStockStorage(storageId: $storageId)';
}

/// A product with its stock in the storages of the point of sale (§4.15). A
/// storage that is not listed holds none of the product.
final class StoreStockItem {
  /// Creates the item.
  StoreStockItem({
    required this.productId,
    required List<StoreStockStorage> storages,
    required this.raw,
  }) : storages = List.unmodifiable(storages);

  /// Reads an item; a [FormatException] if `productId` is missing.
  factory StoreStockItem.fromJson(Json json) => StoreStockItem(
    productId: reqString(json, 'productId'),
    storages: [
      for (final entry in jsonList(json, 'storages'))
        StoreStockStorage.fromJson(entry),
    ],
    raw: json,
  );

  /// The product (24 hexadecimal characters).
  final String productId;

  /// The storages of the point of sale that have an entry for the product.
  final List<StoreStockStorage> storages;

  /// The whole object as the cloud sent it.
  final Json raw;

  /// The entry of [storageId] (compared ignoring case, as ids are hex), or
  /// `null` when the product has none there.
  StoreStockStorage? storage(String storageId) {
    final wanted = storageId.toLowerCase();
    for (final entry in storages) {
      if (entry.storageId.toLowerCase() == wanted) return entry;
    }
    return null;
  }

  @override
  String toString() =>
      'StoreStockItem(productId: $productId, storages: ${storages.length})';
}

/// Where a movement comes from: `kind` is `sale`, `document`, `manual` or
/// `legacy` (§4.15). A kind that is not known is kept as sent.
final class StoreMovementOrigin {
  /// Creates the origin.
  const StoreMovementOrigin({
    required this.kind,
    required this.saleId,
    required this.documentId,
  });

  /// Reads the `origin` object (missing or malformed: all `null`).
  factory StoreMovementOrigin.fromJson(Json? json) => StoreMovementOrigin(
    kind: json == null ? null : optString(json, 'kind'),
    saleId: json == null ? null : optString(json, 'saleId'),
    documentId: json == null ? null : optString(json, 'documentId'),
  );

  /// The kind, or `null`.
  final String? kind;

  /// The sale that moved the stock, or `null`.
  final String? saleId;

  /// The document that moved the stock, or `null`.
  final String? documentId;
}

/// A movement of the warehouse as the list shows it, without its lines and
/// without the customer (§4.15).
base class StoreWarehouseMovement {
  /// Creates the movement.
  StoreWarehouseMovement({
    required this.id,
    required this.type,
    required this.date,
    required this.ruleId,
    required this.storageId,
    required this.supplierId,
    required this.documentType,
    required this.documentNumber,
    required this.documentDate,
    required this.note,
    required this.lineCount,
    required this.origin,
    required this.canceled,
    required this.reversalOf,
    required this.userId,
    required this.operationId,
    required this.operationKind,
    required this.raw,
  });

  /// Reads a movement; a [FormatException] if `id` is missing. A missing
  /// `lineCount` is `0`.
  factory StoreWarehouseMovement.fromJson(Json json) => StoreWarehouseMovement(
    id: reqString(json, 'id'),
    type: optString(json, 'type'),
    date: optDate(json, 'date'),
    ruleId: optString(optJson(json, 'rule') ?? const {}, 'id'),
    storageId: optString(json, 'storageId'),
    supplierId: optString(json, 'supplierId'),
    documentType: optString(json, 'documentType'),
    documentNumber: optString(json, 'documentNumber'),
    documentDate: optDate(json, 'documentDate'),
    note: optString(json, 'note'),
    lineCount: optInt(json, 'lineCount') ?? 0,
    origin: StoreMovementOrigin.fromJson(optJson(json, 'origin')),
    canceled: optBool(json, 'canceled'),
    reversalOf: optString(json, 'reversalOf'),
    userId: optString(json, 'userId'),
    operationId: optString(optJson(json, 'operation') ?? const {}, 'id'),
    operationKind: optString(optJson(json, 'operation') ?? const {}, 'kind'),
    raw: json,
  );

  /// The movement.
  final String id;

  /// `L` or `D` (load, unload), `LT` or `DT` (transfer), `LC` or `DC`
  /// (document), `LP` or `DP` (production), and others the cloud may add; `null` when unreadable.
  final String? type;

  /// When the movement happened, or `null`.
  final DateTime? date;

  /// The rule of the movement (its id as the group has it), or `null`.
  final String? ruleId;

  /// The storage (24 hexadecimal characters), or `null`.
  final String? storageId;

  /// The supplier of a load, only as an id, or `null`.
  final String? supplierId;

  /// The type of the document the movement is for, or `null`.
  final String? documentType;

  /// The number of that document, or `null`. Not a secret, but leave it out
  /// of logs.
  final String? documentNumber;

  /// The date of that document, or `null`.
  final DateTime? documentDate;

  /// The free note: may carry personal data, never log it.
  final String? note;

  /// How many lines the movement has.
  final int lineCount;

  /// Where the movement comes from.
  final StoreMovementOrigin origin;

  /// Whether a reversal cancelled the movement.
  final bool canceled;

  /// The movement this one reverses, or `null`.
  final String? reversalOf;

  /// The user (the operator, for a movement of a store) that asked for it, or
  /// `null`. Only an id.
  final String? userId;

  /// The operation (a correction or a transfer) the movement belongs to, or
  /// `null`.
  final String? operationId;

  /// The kind of that operation, or `null`.
  final String? operationKind;

  /// The whole object as the cloud sent it (deeply unmodifiable when it comes
  /// from a response).
  final Json raw;

  @override
  String toString() =>
      'StoreWarehouseMovement(id: $id, type: $type, lines: $lineCount)';
}

/// One line of a movement: the product, the barcode, the quantity and the
/// signed change of the stock (§4.15). Never a price, a discount or a tax.
final class StoreMovementLine {
  /// Creates the line.
  const StoreMovementLine({
    required this.productId,
    required this.barcode,
    required this.quantity,
    required this.value,
    required this.raw,
  });

  /// Reads a line (every field may be missing).
  factory StoreMovementLine.fromJson(Json json) => StoreMovementLine(
    productId: optString(optJson(json, 'product') ?? const {}, 'id'),
    barcode: optString(json, 'barcode'),
    quantity: optNum(json, 'quantity'),
    value: optNum(json, 'value'),
    raw: json,
  );

  /// The product, or `null`.
  final String? productId;

  /// The barcode that was read, or `null`.
  final String? barcode;

  /// The quantity of the line, in the unit of load.
  final num? quantity;

  /// The signed change of the stock, in the unit of load.
  final num? value;

  /// The whole object, with the reduced product (code, name, type, unit of
  /// load).
  final Json raw;

  @override
  String toString() => 'StoreMovementLine(productId: $productId)';
}

/// Who wrote a movement: **only ids**, never a name (§4.15).
final class StoreMovementAuthor {
  /// Creates the author.
  const StoreMovementAuthor({required this.userId, required this.storeKeyId});

  /// Reads the `author` object (missing or malformed: all `null`).
  factory StoreMovementAuthor.fromJson(Json? json) => StoreMovementAuthor(
    userId: json == null ? null : optString(json, 'userId'),
    storeKeyId: json == null ? null : optString(json, 'storeKeyId'),
  );

  /// The user (the operator at the till), or `null`.
  final String? userId;

  /// The store key that sent it, or `null`.
  final String? storeKeyId;
}

/// How a manual movement was cancelled (§4.15).
final class StoreMovementCancellation {
  /// Creates the cancellation.
  const StoreMovementCancellation({
    required this.at,
    required this.userId,
    required this.reversalId,
  });

  /// Reads the `cancellation` object.
  factory StoreMovementCancellation.fromJson(Json json) =>
      StoreMovementCancellation(
        at: optDate(json, 'at'),
        userId: optString(json, 'userId'),
        reversalId: optString(json, 'reversalId'),
      );

  /// When it was cancelled, or `null`.
  final DateTime? at;

  /// Who cancelled it, only an id, or `null`.
  final String? userId;

  /// The movement that reverses it, or `null`.
  final String? reversalId;
}

/// One movement with its lines (§4.15). It is a [StoreWarehouseMovement]
/// whose [lineCount] is the number of [lines].
final class StoreWarehouseMovementDetail extends StoreWarehouseMovement {
  /// Creates the detail.
  StoreWarehouseMovementDetail({
    required super.id,
    required super.type,
    required super.date,
    required super.ruleId,
    required super.storageId,
    required super.supplierId,
    required super.documentType,
    required super.documentNumber,
    required super.documentDate,
    required super.note,
    required super.origin,
    required super.canceled,
    required super.reversalOf,
    required super.userId,
    required super.operationId,
    required super.operationKind,
    required super.raw,
    required List<StoreMovementLine> lines,
    required this.author,
    required this.insertDate,
    required this.updateDate,
    required this.cancellation,
    required List<StoreWarehouseMovement> siblings,
  }) : lines = List.unmodifiable(lines),
       siblings = List.unmodifiable(siblings),
       super(lineCount: lines.length);

  /// Reads a detail; a [FormatException] if `id` is missing.
  factory StoreWarehouseMovementDetail.fromJson(Json json) {
    final base = StoreWarehouseMovement.fromJson(json);
    final cancellation = optJson(json, 'cancellation');
    return StoreWarehouseMovementDetail(
      id: base.id,
      type: base.type,
      date: base.date,
      ruleId: base.ruleId,
      storageId: base.storageId,
      supplierId: base.supplierId,
      documentType: base.documentType,
      documentNumber: base.documentNumber,
      documentDate: base.documentDate,
      note: base.note,
      origin: base.origin,
      canceled: base.canceled,
      reversalOf: base.reversalOf,
      userId: base.userId,
      operationId: base.operationId,
      operationKind: base.operationKind,
      raw: json,
      lines: [
        for (final line in jsonList(json, 'lines'))
          StoreMovementLine.fromJson(line),
      ],
      author: StoreMovementAuthor.fromJson(optJson(json, 'author')),
      insertDate: optDate(json, 'insertDate'),
      updateDate: optDate(json, 'updateDate'),
      cancellation: cancellation == null
          ? null
          : StoreMovementCancellation.fromJson(cancellation),
      siblings: [
        for (final sibling in jsonList(json, 'siblings'))
          StoreWarehouseMovement.fromJson(sibling),
      ],
    );
  }

  /// The lines, reduced to product, barcode, quantity and value.
  final List<StoreMovementLine> lines;

  /// Who wrote the movement, by id.
  final StoreMovementAuthor author;

  /// When the movement was recorded, or `null`.
  final DateTime? insertDate;

  /// When it was last changed, or `null`.
  final DateTime? updateDate;

  /// How it was cancelled, or `null` when it was not.
  final StoreMovementCancellation? cancellation;

  /// The other movements of the same operation (for a transfer, the other
  /// side), as the list shows them; empty when there is none.
  final List<StoreWarehouseMovement> siblings;

  @override
  String toString() =>
      'StoreWarehouseMovementDetail(id: $id, type: $type, '
      'lines: ${lines.length}, siblings: ${siblings.length})';
}
