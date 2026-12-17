/// Models of the sales calls (`doc/Store-API.md` §4.11).
///
/// **Amounts are decimal currency units** (`12.2` is 12.20 euro), not cents, as
/// the catalog prices are. They are [num]: round them to the currency before
/// showing or summing them.
///
/// **Personal data.** A sale points to a customer (`customerContactId`), to a
/// loyalty card (`fidelityCardCode`), to a lottery code and to a free note, and
/// its lines carry product names. The `toString` of every model shows
/// identifiers and counts only: never one of those values, never a fiscal
/// number. Never write them in logs. The whole original object is kept in
/// `raw` (deeply unmodifiable) for the fields that are not typed.
library;

import 'json.dart';
import 'tracking.dart';

/// Kinds of `receiptType` of a sale.
abstract final class StoreReceiptTypes {
  /// A fiscal receipt.
  static const receipt = 'receipt';

  /// An invoice: the cloud also creates and numbers the document.
  static const invoice = 'invoice';

  /// A charge to a customer account.
  static const charge = 'charge';

  /// The parent sale of a split table (its parts are the fiscal receipts).
  static const partitioned = 'partitioned';

  /// Every value the cloud accepts when a sale is created.
  static const values = {receipt, invoice, charge, partitioned};
}

/// The fiscal receipt of a sale or of a refund: its date, the number of the
/// daily report and the number and amount of the receipt.
final class StoreFiscalReceiptInfo {
  /// Creates the info.
  const StoreFiscalReceiptInfo({
    required this.date,
    required this.report,
    required this.number,
    required this.amount,
  });

  /// Reads the object.
  factory StoreFiscalReceiptInfo.fromJson(Json json) => StoreFiscalReceiptInfo(
    date: optDate(json, 'date'),
    report: optInt(json, 'report'),
    number: optInt(json, 'number'),
    amount: optNum(json, 'amount'),
  );

  /// When the receipt was issued.
  final DateTime? date;

  /// Number of the daily report.
  final int? report;

  /// Number of the receipt.
  final int? number;

  /// Amount of the receipt, in currency units.
  final num? amount;

  @override
  String toString() => 'StoreFiscalReceiptInfo()';
}

/// What the cloud checked of a sale: `status` is `ok` or `differences` (its
/// recalculation does not match the till), [anomalies] counts the anomalies
/// that the administrators see in the backoffice. **The till is right about
/// totals**: the cloud never changes them.
final class StoreSaleChecks {
  /// Creates the checks.
  const StoreSaleChecks({required this.status, required this.anomalies});

  /// Reads the object.
  factory StoreSaleChecks.fromJson(Json json) => StoreSaleChecks(
    status: optString(json, 'status'),
    anomalies: optInt(json, 'anomalies') ?? 0,
  );

  /// `ok`, `differences` or `null`.
  final String? status;

  /// How many anomalies were recorded.
  final int anomalies;

  /// Whether the recalculation of the cloud differs from the till.
  bool get hasDifferences => status == 'differences';

  @override
  String toString() =>
      'StoreSaleChecks(status: $status, anomalies: $anomalies)';
}

/// One line of a sale as read back: [index] is its **stable position**, what a
/// refund names.
///
/// [name] is a product name and [barcode] what was read: leave them out of
/// logs.
final class StoreSaleLine {
  /// Creates a line.
  const StoreSaleLine({
    required this.index,
    required this.productId,
    required this.lineId,
    required this.code,
    required this.name,
    required this.quantity,
    required this.unitPriceNet,
    required this.unitPriceGross,
    required this.discountPercent,
    required this.taxRate,
    required this.taxId,
    required this.barcode,
    required this.returned,
    this.lot,
    this.serials = const [],
  });

  /// Reads one element of `products`; a [FormatException] if `index` is
  /// missing.
  factory StoreSaleLine.fromJson(Json json) {
    final price = optJson(json, 'unitPrice') ?? const <String, Object?>{};
    final name = optJson(json, 'name');
    return StoreSaleLine(
      index: reqInt(json, 'index'),
      productId: optString(json, 'productId'),
      lineId: optString(json, 'lineId'),
      code: optString(json, 'code'),
      name: name == null
          ? null
          : Map.unmodifiable({
              for (final entry in name.entries)
                if (entry.value is String) entry.key: entry.value as String,
            }),
      quantity: optNum(json, 'quantity') ?? 0,
      unitPriceNet: optNum(price, 'net') ?? 0,
      unitPriceGross: optNum(price, 'gross') ?? 0,
      discountPercent: optNum(json, 'discountPercent') ?? 0,
      taxRate: optNum(json, 'taxRate'),
      taxId: optString(json, 'taxId'),
      barcode: optString(json, 'barcode'),
      returned: optNum(json, 'returned') ?? 0,
      lot: optJson(json, 'lot') == null
          ? null
          : StoreLineLot.fromJson(optJson(json, 'lot')!),
      serials: stringList(json, 'serials'),
    );
  }

  /// Position of the line in the sale; never changes. A refund names it.
  final int index;

  /// The product of the catalog, `null` for a free product.
  final String? productId;

  /// The `timestampId` the till gave to the line.
  final String? lineId;

  /// The product code.
  final String? code;

  /// The product name by language.
  final Map<String, String>? name;

  /// Quantity sold (negative for a return in the same receipt).
  final num quantity;

  /// Unit price without tax.
  final num unitPriceNet;

  /// Unit price with tax.
  final num unitPriceGross;

  /// Discount of the line, in percent.
  final num discountPercent;

  /// Tax rate in percent.
  final num? taxRate;

  /// Identifier of the tax.
  final String? taxId;

  /// The barcode that was read.
  final String? barcode;

  /// Quantity already returned by refunds.
  final num returned;

  /// The lot the stock of the line was taken from (LT3), or `null` for a line
  /// with no lot. Read back as `{ id, code, expiry }`.
  final StoreLineLot? lot;

  /// The serial numbers of the line (empty when there are none). **Do not
  /// log them**: they identify an item.
  final List<String> serials;

  @override
  String toString() => 'StoreSaleLine(index: $index)';
}

/// Totals of a sale, with the adjustment of the whole receipt.
final class StoreSaleTotals {
  /// Creates the totals.
  const StoreSaleTotals({
    required this.taxable,
    required this.tax,
    required this.total,
    required this.discountAdjustment,
    required this.discountKind,
    required this.discountPercentage,
    required this.discountValue,
  });

  /// Reads the object.
  factory StoreSaleTotals.fromJson(Json json) {
    final discount = optJson(json, 'discount') ?? const <String, Object?>{};
    return StoreSaleTotals(
      taxable: optNum(json, 'taxable') ?? 0,
      tax: optNum(json, 'tax') ?? 0,
      total: optNum(json, 'total') ?? 0,
      discountAdjustment: optString(discount, 'adjustment'),
      discountKind: optString(discount, 'kind'),
      discountPercentage: optNum(discount, 'percentage') ?? 0,
      discountValue: optNum(discount, 'value') ?? 0,
    );
  }

  /// Taxable amount.
  final num taxable;

  /// Tax.
  final num tax;

  /// Total, tax included.
  final num total;

  /// `discount`, `surcharge` or `null`.
  final String? discountAdjustment;

  /// Kind of the adjustment.
  final String? discountKind;

  /// Percentage of the adjustment.
  final num discountPercentage;

  /// Value of the adjustment.
  final num discountValue;

  @override
  String toString() => 'StoreSaleTotals()';
}

/// What a sale was paid with.
final class StoreSalePayments {
  /// Creates the payments.
  const StoreSalePayments({
    required this.cash,
    required this.electronic,
    required this.cheque,
    required this.tickets,
    required this.fidelityCredit,
    required this.unpaid,
  });

  /// Reads the object.
  factory StoreSalePayments.fromJson(Json json) => StoreSalePayments(
    cash: optNum(json, 'cash') ?? 0,
    electronic: optNum(json, 'electronic') ?? 0,
    cheque: optNum(json, 'cheque') ?? 0,
    tickets: optNum(json, 'tickets') ?? 0,
    fidelityCredit: optNum(json, 'fidelityCredit') ?? 0,
    unpaid: optNum(json, 'unpaid') ?? 0,
  );

  /// Cash.
  final num cash;

  /// Electronic payments.
  final num electronic;

  /// Cheques.
  final num cheque;

  /// Meal tickets.
  final num tickets;

  /// Credit of a loyalty card used to pay.
  final num fidelityCredit;

  /// What is left unpaid.
  final num unpaid;

  @override
  String toString() => 'StoreSalePayments()';
}

/// A product returned by a refund.
final class StoreSaleRefundLine {
  /// Creates a line.
  const StoreSaleRefundLine({
    required this.index,
    required this.productId,
    required this.quantity,
    this.serials = const [],
  });

  /// Reads one element of a refund's `products`.
  factory StoreSaleRefundLine.fromJson(Json json) => StoreSaleRefundLine(
    index: optInt(json, 'index'),
    productId: optString(json, 'productId'),
    quantity: optNum(json, 'quantity') ?? 0,
    serials: stringList(json, 'serials'),
  );

  /// Position of the line of the sale.
  final int? index;

  /// Product of the line.
  final String? productId;

  /// Quantity returned.
  final num quantity;

  /// The serial numbers returned (empty when none). Do not log them.
  final List<String> serials;

  @override
  String toString() => 'StoreSaleRefundLine(index: $index)';
}

/// A refund (or the cancellation, with [canceled]) of a sale.
final class StoreSaleRefund {
  /// Creates a refund.
  const StoreSaleRefund({
    required this.timestampId,
    required this.canceled,
    required this.date,
    required this.products,
    required this.taxable,
    required this.tax,
    required this.total,
    required this.fiscalReceiptInfo,
    required this.raw,
  });

  /// Reads one element of `refunds`, or the `refund` of a refund response.
  factory StoreSaleRefund.fromJson(Json json) {
    final value = optJson(json, 'value') ?? const <String, Object?>{};
    final fiscal = optJson(json, 'fiscalReceiptInfo');
    return StoreSaleRefund(
      timestampId: optString(json, 'timestampId'),
      canceled: optBool(json, 'canceled'),
      date: optDate(json, 'date'),
      products: List.unmodifiable([
        for (final line in jsonList(json, 'products'))
          StoreSaleRefundLine.fromJson(line),
      ]),
      taxable: optNum(value, 'taxable') ?? 0,
      tax: optNum(value, 'tax') ?? 0,
      total: optNum(value, 'total') ?? 0,
      fiscalReceiptInfo: fiscal == null
          ? null
          : StoreFiscalReceiptInfo.fromJson(fiscal),
      raw: json,
    );
  }

  /// The key of the refund (`null` for a cancellation of the old system).
  final String? timestampId;

  /// Whether this entry is a cancellation.
  final bool canceled;

  /// When it was made.
  final DateTime? date;

  /// What was returned.
  final List<StoreSaleRefundLine> products;

  /// Taxable amount returned.
  final num taxable;

  /// Tax returned.
  final num tax;

  /// Total returned.
  final num total;

  /// Its fiscal receipt.
  final StoreFiscalReceiptInfo? fiscalReceiptInfo;

  /// The object as sent by the cloud.
  final Json raw;

  @override
  String toString() =>
      'StoreSaleRefund(timestampId: $timestampId, canceled: $canceled)';
}

/// The invoice document of a sale of type `invoice` (§4.11, "Fattura dalla
/// vendita"): where to find it and what to print.
final class StoreSaleInvoice {
  /// Creates the invoice view.
  const StoreSaleInvoice({
    required this.documentId,
    required this.number,
    required this.prefixSuffix,
    required this.prefixSuffixPosition,
    required this.year,
    required this.sendStatus,
  });

  /// Reads the object; a [FormatException] if `documentId` or `number` is
  /// missing.
  factory StoreSaleInvoice.fromJson(Json json) => StoreSaleInvoice(
    documentId: reqString(json, 'documentId'),
    number: reqInt(json, 'number'),
    prefixSuffix: optString(json, 'prefixSuffix'),
    prefixSuffixPosition: optString(json, 'prefixSuffixPosition'),
    year: optInt(json, 'year'),
    sendStatus: optString(json, 'sendStatus'),
  );

  /// The document to read with the documents calls.
  final String documentId;

  /// Progressive number, never repeated.
  final int number;

  /// The sectional.
  final String? prefixSuffix;

  /// `prefix`, `suffix` or `null`: where [prefixSuffix] goes in the number.
  final String? prefixSuffixPosition;

  /// Fiscal year of the number.
  final int? year;

  /// `queued` (in the send queue), `notQueued` (the hub is not the group's, or
  /// the queue did not answer: the **same sale sent again** queues it), another
  /// state of the electronic invoice, or `null` (no hub).
  final String? sendStatus;

  /// The number as it is printed: `FE42` (`prefix`), `42FE` (`suffix`) or just
  /// `42` (no sectional).
  String get printedNumber {
    final sectional = prefixSuffix ?? '';
    return switch (prefixSuffixPosition) {
      'prefix' => '$sectional$number',
      'suffix' => '$number$sectional',
      _ => '$number',
    };
  }

  @override
  String toString() => 'StoreSaleInvoice(documentId: $documentId, year: $year)';
}

/// A sale as read back by `getSale`, `searchSales` and the answers of the
/// amendment, the refund and the cancellation.
///
/// **Personal data**: [customerContactId], [fidelityCardCode], [lotteryCode],
/// [note] and the product names. Never log them.
final class StoreSale {
  /// Creates a sale.
  const StoreSale({
    required this.id,
    required this.timestampId,
    required this.date,
    required this.receiptType,
    required this.nonFiscal,
    required this.fiscalState,
    required this.operatorId,
    required this.customerContactId,
    required this.fidelityCardCode,
    required this.lotteryCode,
    required this.note,
    required this.products,
    required this.totals,
    required this.payments,
    required this.fiscalReceiptInfo,
    required this.refunds,
    required this.checks,
    required this.invoice,
    required this.version,
    required this.raw,
  });

  /// Reads one element of `data`; a [FormatException] if `id` is missing.
  factory StoreSale.fromJson(Json json) {
    final customer = optJson(json, 'customer');
    final fiscal = optJson(json, 'fiscalReceiptInfo');
    final invoice = optJson(json, 'invoice');
    return StoreSale(
      id: reqString(json, 'id'),
      timestampId: optString(json, 'timestampId'),
      date: optDate(json, 'date'),
      receiptType: optString(json, 'receiptType'),
      nonFiscal: optBool(json, 'nonFiscal'),
      fiscalState: optString(json, 'fiscalState'),
      operatorId: optString(json, 'operatorId'),
      customerContactId: customer == null
          ? null
          : optString(customer, 'contactId'),
      fidelityCardCode: optString(json, 'fidelityCardCode'),
      lotteryCode: optString(json, 'lotteryCode'),
      note: optString(json, 'note'),
      products: List.unmodifiable([
        for (final line in jsonList(json, 'products'))
          StoreSaleLine.fromJson(line),
      ]),
      totals: StoreSaleTotals.fromJson(
        optJson(json, 'totals') ?? const <String, Object?>{},
      ),
      payments: StoreSalePayments.fromJson(
        optJson(json, 'payments') ?? const <String, Object?>{},
      ),
      fiscalReceiptInfo: fiscal == null
          ? null
          : StoreFiscalReceiptInfo.fromJson(fiscal),
      refunds: List.unmodifiable([
        for (final refund in jsonList(json, 'refunds'))
          StoreSaleRefund.fromJson(refund),
      ]),
      checks: StoreSaleChecks.fromJson(
        optJson(json, 'checks') ?? const <String, Object?>{},
      ),
      invoice: invoice == null ? null : StoreSaleInvoice.fromJson(invoice),
      version: optString(json, 'version'),
      raw: json,
    );
  }

  /// Identifier of the sale.
  final String id;

  /// The key of the sale: unique in the point of sale.
  final String? timestampId;

  /// When the sale was made.
  final DateTime? date;

  /// One of [StoreReceiptTypes].
  final String? receiptType;

  /// Whether it is a quote (not fiscal): the only kind that can be deleted.
  final bool nonFiscal;

  /// `null`, `refunded` or `canceled`.
  final String? fiscalState;

  /// The user who made the sale, when the cloud accepted him.
  final String? operatorId;

  /// The contact of the customer. **Personal data.**
  final String? customerContactId;

  /// The loyalty card used. **Personal data.**
  final String? fidelityCardCode;

  /// The lottery code. **Personal data.**
  final String? lotteryCode;

  /// The free note. **Personal data.**
  final String? note;

  /// The lines, in their stable order.
  final List<StoreSaleLine> products;

  /// The totals.
  final StoreSaleTotals totals;

  /// What it was paid with.
  final StoreSalePayments payments;

  /// The fiscal receipt, `null` when it was not sent yet.
  final StoreFiscalReceiptInfo? fiscalReceiptInfo;

  /// The refunds and the cancellation.
  final List<StoreSaleRefund> refunds;

  /// The checks of the cloud.
  final StoreSaleChecks checks;

  /// The invoice of the sale. The cloud sends it on the creation answer; the
  /// read of a sale may not have it (`null`): see `StoreSaleReceipt.invoice`.
  final StoreSaleInvoice? invoice;

  /// The version of the sale (what the `ETag` carries).
  final String? version;

  /// The sale as sent by the cloud. **Personal data.**
  final Json raw;

  /// Whether a refund was made.
  bool get isRefunded => fiscalState == 'refunded';

  /// Whether the sale was canceled.
  bool get isCanceled => fiscalState == 'canceled';

  @override
  String toString() =>
      'StoreSale(id: $id, timestampId: $timestampId, '
      'lines: ${products.length}, refunds: ${refunds.length})';
}

/// The state of the loyalty card after a sale, to print on the receipt.
///
/// **Personal data**: [cardCode].
final class StoreSaleFidelity {
  /// Creates the state.
  const StoreSaleFidelity({
    required this.cardCode,
    required this.balance,
    required this.points,
  });

  /// Reads the object.
  factory StoreSaleFidelity.fromJson(Json json) => StoreSaleFidelity(
    cardCode: optString(json, 'cardCode'),
    balance: optNum(json, 'balance'),
    points: List.unmodifiable([
      for (final entry in jsonList(json, 'points'))
        StoreSaleCardPoints.fromJson(entry),
    ]),
  );

  /// The code of the card. **Personal data.**
  final String? cardCode;

  /// Credit of an advanced card after the sale; `null` for a simple card.
  final num? balance;

  /// Points after the sale, by collection (one element with a `null`
  /// collection for a simple card).
  final List<StoreSaleCardPoints> points;

  @override
  String toString() => 'StoreSaleFidelity(collections: ${points.length})';
}

/// Points of a card in a collection, after a sale.
final class StoreSaleCardPoints {
  /// Creates the points.
  const StoreSaleCardPoints({required this.collectionId, required this.points});

  /// Reads one element of `points`.
  factory StoreSaleCardPoints.fromJson(Json json) => StoreSaleCardPoints(
    collectionId: optString(json, 'collectionId'),
    points: optNum(json, 'points') ?? 0,
  );

  /// The collection, `null` for a simple card.
  final String? collectionId;

  /// Points of the card.
  final num points;

  @override
  String toString() => 'StoreSaleCardPoints()';
}

/// The answer to the creation of a sale: what to print, not the whole sale
/// (read it with `getSale`).
///
/// **Personal data**: [fidelity] (the card code) and everything in [raw].
final class StoreSaleReceipt {
  /// Creates the receipt.
  const StoreSaleReceipt({
    required this.id,
    required this.timestampId,
    required this.date,
    required this.receiptType,
    required this.nonFiscal,
    required this.fiscalState,
    required this.report,
    required this.number,
    required this.total,
    required this.checks,
    required this.fidelity,
    required this.invoice,
    required this.version,
    required this.raw,
  });

  /// Reads the `data` of the answer; a [FormatException] if `id` is missing.
  factory StoreSaleReceipt.fromJson(Json json) {
    final number = optJson(json, 'number');
    final fidelity = optJson(json, 'fidelity');
    final invoice = optJson(json, 'invoice');
    return StoreSaleReceipt(
      id: reqString(json, 'id'),
      timestampId: optString(json, 'timestampId'),
      date: optDate(json, 'date'),
      receiptType: optString(json, 'receiptType'),
      nonFiscal: optBool(json, 'nonFiscal'),
      fiscalState: optString(json, 'fiscalState'),
      report: number == null ? null : optInt(number, 'report'),
      number: number == null ? null : optInt(number, 'number'),
      total: optNum(json, 'total') ?? 0,
      checks: StoreSaleChecks.fromJson(
        optJson(json, 'checks') ?? const <String, Object?>{},
      ),
      fidelity: fidelity == null ? null : StoreSaleFidelity.fromJson(fidelity),
      invoice: invoice == null ? null : StoreSaleInvoice.fromJson(invoice),
      version: optString(json, 'version'),
      raw: json,
    );
  }

  /// Identifier of the sale.
  final String id;

  /// The key of the sale.
  final String? timestampId;

  /// When the sale was made.
  final DateTime? date;

  /// One of [StoreReceiptTypes].
  final String? receiptType;

  /// Whether it is a quote.
  final bool nonFiscal;

  /// `null`, `refunded` or `canceled`.
  final String? fiscalState;

  /// Number of the daily report of the fiscal receipt, when known.
  final int? report;

  /// Number of the fiscal receipt, when known.
  final int? number;

  /// Total of the sale, in currency units.
  final num total;

  /// The checks of the cloud.
  final StoreSaleChecks checks;

  /// The loyalty card **after** the sale, `null` when the sale had no card.
  final StoreSaleFidelity? fidelity;

  /// The invoice document of a sale of type `invoice`; `null` for any other
  /// sale and when no invoice could be made (the anomaly says why).
  final StoreSaleInvoice? invoice;

  /// The version of the sale.
  final String? version;

  /// The object as sent by the cloud. **Personal data.**
  final Json raw;

  @override
  String toString() => 'StoreSaleReceipt(id: $id, timestampId: $timestampId)';
}

/// The result of `createSale`: [StoreSaleRecorded] or [StoreSaleTombstone].
///
/// ```dart
/// switch (await client.sales.createSale(body)) {
///   case StoreSaleRecorded(:final created, :final receipt):
///     // created == false: it was already there, nothing was written again
///   case StoreSaleTombstone():
///     // a deleted quote: treat the queue item as handled
/// }
/// ```
sealed class StoreSaleCreation {
  const StoreSaleCreation();
}

/// The sale exists in the cloud.
final class StoreSaleRecorded extends StoreSaleCreation {
  /// Creates the result.
  const StoreSaleRecorded({
    required this.created,
    required this.receipt,
    required this.etag,
    required this.id,
  });

  /// `true` for a new sale (`201`), `false` when the same sale of the same
  /// point of sale existed already (`200`: nothing was written).
  final bool created;

  /// What to print.
  final StoreSaleReceipt receipt;

  /// The strong `ETag`, usable as `ifMatch`.
  final String etag;

  /// The identifier of `Location`.
  final String id;

  /// Whether the sale was already in the cloud.
  bool get existed => !created;

  @override
  String toString() =>
      'StoreSaleRecorded(created: $created, id: $id, '
      'timestampId: ${receipt.timestampId})';
}

/// The key of the sale belongs to a **quote that was deleted**: nothing was
/// made (`200` without `Location`, never an error). The queue item is done.
final class StoreSaleTombstone extends StoreSaleCreation {
  /// Creates the result.
  const StoreSaleTombstone({required this.saleId, required this.timestampId});

  /// The id the deleted sale had.
  final String saleId;

  /// The key of the sale.
  final String timestampId;

  @override
  String toString() =>
      'StoreSaleTombstone(saleId: $saleId, timestampId: $timestampId)';
}

/// The result of `refundSale`.
final class StoreSaleRefundResult {
  /// Creates the result.
  const StoreSaleRefundResult({
    required this.created,
    required this.sale,
    required this.refund,
    required this.etag,
    required this.timestampId,
  });

  /// `true` for a new refund (`201`), `false` for one already registered
  /// (`200`, the same `timestampId`).
  final bool created;

  /// The sale after the refund.
  final StoreSale sale;

  /// The refund.
  final StoreSaleRefund refund;

  /// The strong `ETag` of the sale.
  final String etag;

  /// The `timestampId` of the refund, from `Location`.
  final String timestampId;

  /// Whether the refund was already registered.
  bool get existed => !created;

  @override
  String toString() =>
      'StoreSaleRefundResult(created: $created, sale: ${sale.id}, '
      'timestampId: $timestampId)';
}

/// The result of `cancelSale`.
final class StoreSaleCancellationResult {
  /// Creates the result.
  const StoreSaleCancellationResult({
    required this.created,
    required this.sale,
    required this.etag,
  });

  /// `true` when the sale was canceled now (`201`), `false` when it already
  /// was (`200`).
  final bool created;

  /// The sale after the cancellation.
  final StoreSale sale;

  /// The strong `ETag` of the sale.
  final String etag;

  /// Whether the sale was already canceled.
  bool get existed => !created;

  @override
  String toString() =>
      'StoreSaleCancellationResult(created: $created, sale: ${sale.id})';
}
