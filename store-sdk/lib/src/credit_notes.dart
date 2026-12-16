/// Models of the credit notes calls (`doc/Store-API.md` §4.13).
///
/// **Amounts are decimal currency units** (`12.2` is 12.20 euro) and quantities
/// are [num]: round them to the currency before showing or summing them.
///
/// **Personal data.** An invoice and its credit notes belong to a customer and
/// carry product names and amounts. The `toString` of every model shows
/// identifiers and counts only: never a name, a note, a total or a date. Never
/// write those values in logs. The whole original object is kept in `raw`
/// (deeply unmodifiable) for the fields that are not typed.
library;

import 'dart:collection';

import 'json.dart';

/// Quantities are compared with the six decimals the cloud keeps.
const double _quantityTolerance = 1e-6;

/// One line of an invoice to take back with a credit note: its [index] in the
/// invoice and the quantity [qt] (§4.13).
///
/// [qt] has the **sign of the quantity invoiced** (a line invoiced with a
/// negative quantity is taken back with a negative [qt]) and at most as much in
/// absolute value. The cloud checks that against the invoice; read the
/// invoice first ([StoreInvoiceForCredit.creditLinesFor] does the check for
/// you). The shape of the value is checked when the credit note is created.
final class StoreCreditLine {
  /// Creates a line to take back.
  const StoreCreditLine({required this.index, required this.qt});

  /// The position of the line in the invoice
  /// ([StoreInvoiceLine.index]), from 0.
  final int index;

  /// The quantity to take back: not zero, with the sign of the quantity
  /// invoiced.
  final num qt;

  /// The line as the cloud takes it.
  Json toJson() => {'index': index, 'qt': qt};

  @override
  String toString() => 'StoreCreditLine(index: $index)';
}

/// One line the invoice sold, with what its credit notes have taken back
/// (§4.13). **Quantities with a negative invoiced amount are negative**: for
/// such a line [invoiced], [credited] and [remaining] are all negative.
final class StoreInvoiceLine {
  /// Creates the line.
  StoreInvoiceLine({
    required this.index,
    required Map<String, String> name,
    required this.invoiced,
    required this.credited,
    required this.remaining,
    required this.net,
    required this.discount,
    required this.taxRate,
    required this.raw,
  }) : name = Map.unmodifiable(name);

  /// Reads a line; a [FormatException] if `index` is missing.
  factory StoreInvoiceLine.fromJson(Json json) {
    final name = json['name'];
    return StoreInvoiceLine(
      index: reqInt(json, 'index'),
      name: name is Map<String, Object?>
          ? {
              for (final entry in name.entries)
                if (entry.value is String) entry.key: entry.value as String,
            }
          : const {},
      invoiced: optNum(json, 'invoiced') ?? 0,
      credited: optNum(json, 'credited') ?? 0,
      remaining: optNum(json, 'remaining') ?? 0,
      net: optNum(json, 'net') ?? 0,
      discount: optNum(json, 'discount') ?? 0,
      taxRate: optNum(json, 'taxRate') ?? 0,
      raw: json,
    );
  }

  /// The position of the line in the invoice: what a [StoreCreditLine] names.
  final int index;

  /// The name saved in the invoice, a text for each language. A product name:
  /// leave it out of logs.
  final Map<String, String> name;

  /// The quantity invoiced (negative for a line invoiced with a negative
  /// quantity).
  final num invoiced;

  /// What the credit notes of the invoice have taken back so far.
  final num credited;

  /// [invoiced] minus [credited].
  final num remaining;

  /// The unit price without tax.
  final num net;

  /// The discount of the line, in percent.
  final num discount;

  /// The tax rate, in percent.
  final num taxRate;

  /// The whole object as the cloud sent it (deeply unmodifiable when it comes
  /// from a response).
  final Json raw;

  @override
  String toString() => 'StoreInvoiceLine(index: $index)';
}

/// A credit note already made, as the invoice lists it (§4.13).
final class StoreCreditNoteSummary {
  /// Creates the summary.
  const StoreCreditNoteSummary({
    required this.id,
    required this.displayNumber,
    required this.date,
    required this.total,
    required this.raw,
  });

  /// Reads the object; a [FormatException] if `id` is missing.
  factory StoreCreditNoteSummary.fromJson(Json json) => StoreCreditNoteSummary(
    id: reqString(json, 'id'),
    displayNumber: optString(json, 'displayNumber'),
    date: optDate(json, 'date'),
    total: optNum(json, 'total') ?? 0,
    raw: json,
  );

  /// The document.
  final String id;

  /// The number as printed (with the sectional where the company puts it), or
  /// `null`.
  final String? displayNumber;

  /// The date of the credit note.
  final DateTime? date;

  /// The total of the credit note.
  final num total;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() => 'StoreCreditNoteSummary(id: $id)';
}

/// An invoice of the point of sale and what its credit notes have taken back
/// (`GET /store-context/invoices/{documentId}`, §4.13).
///
/// Find the id of the invoice of a sale in [StoreSaleInvoice.documentId]
/// (`StoreSale.invoice`, `StoreSaleReceipt.invoice`). An invoice whose lines
/// cannot be copied has no [lines]: its credit note is refused by the cloud
/// (`422`).
final class StoreInvoiceForCredit {
  /// Creates the invoice view.
  StoreInvoiceForCredit({
    required this.id,
    required this.displayNumber,
    required this.date,
    required this.total,
    required Iterable<StoreInvoiceLine> lines,
    required Iterable<StoreCreditNoteSummary> creditNotes,
    required this.raw,
  }) : lines = UnmodifiableListView(List.of(lines)),
       creditNotes = UnmodifiableListView(List.of(creditNotes));

  /// Reads the object; a [FormatException] if `id` is missing or a line has no
  /// `index`.
  factory StoreInvoiceForCredit.fromJson(Json json) => StoreInvoiceForCredit(
    id: reqString(json, 'id'),
    displayNumber: optString(json, 'displayNumber'),
    date: optDate(json, 'date'),
    total: optNum(json, 'total') ?? 0,
    lines: jsonList(json, 'lines').map(StoreInvoiceLine.fromJson),
    creditNotes: jsonList(
      json,
      'creditNotes',
    ).map(StoreCreditNoteSummary.fromJson),
    raw: json,
  );

  /// The invoice: the `fromDocumentId` of its credit notes.
  final String id;

  /// The number as printed, or `null`.
  final String? displayNumber;

  /// The date of the invoice.
  final DateTime? date;

  /// The total of the invoice.
  final num total;

  /// Every line the invoice sold (a quantity other than zero), by position.
  final List<StoreInvoiceLine> lines;

  /// The credit notes already made, the newest first (at most 100).
  final List<StoreCreditNoteSummary> creditNotes;

  /// The whole object as the cloud sent it.
  final Json raw;

  /// Builds the `creditLines` of a **partial** credit note from [quantities]
  /// (the index of a line of this invoice and the quantity to take back, with
  /// the sign of the line) and checks them against what was read.
  ///
  /// An [ArgumentError] (without any value) when there is no quantity, an index
  /// is not a line of this invoice, a quantity is zero or not finite, has the
  /// opposite sign of the quantity invoiced, or exceeds what [remaining]
  /// leaves (unless [allowBeyondRemaining]). **The cloud itself only refuses
  /// what exceeds the quantity invoiced**: it does not subtract the credit
  /// notes already made, so a second note is allowed and the till decides
  /// whether to warn. Pass [allowBeyondRemaining] when the operator confirmed.
  ///
  /// The lines are in ascending index order.
  List<StoreCreditLine> creditLinesFor(
    Map<int, num> quantities, {
    bool allowBeyondRemaining = false,
  }) {
    if (quantities.isEmpty) {
      throw ArgumentError.value(
        'quantities',
        'quantities',
        'must name at least one line',
      );
    }
    final byIndex = {for (final line in lines) line.index: line};
    final indexes = quantities.keys.toList()..sort();
    return List.unmodifiable([
      for (final index in indexes)
        _creditLine(
          byIndex[index],
          index,
          quantities[index]!,
          allowBeyondRemaining,
        ),
    ]);
  }

  static StoreCreditLine _creditLine(
    StoreInvoiceLine? line,
    int index,
    num qt,
    bool allowBeyondRemaining,
  ) {
    if (line == null) {
      throw ArgumentError.value(
        'quantities',
        'quantities',
        'names a line that the invoice does not have',
      );
    }
    final limit = allowBeyondRemaining ? line.invoiced : line.remaining;
    if (!qt.isFinite ||
        qt.abs() < _quantityTolerance ||
        qt.sign != line.invoiced.sign ||
        qt.abs() > limit.abs() + _quantityTolerance) {
      throw ArgumentError.value(
        'quantities',
        'quantities',
        'must be non-zero, with the sign of the quantity invoiced and at '
            'most the quantity ${allowBeyondRemaining ? 'invoiced' : 'left'}',
      );
    }
    return StoreCreditLine(index: index, qt: qt);
  }

  @override
  String toString() =>
      'StoreInvoiceForCredit(id: $id, lines: ${lines.length}, '
      'creditNotes: ${creditNotes.length})';
}

/// A credit note just made (or found again by a repeated request), §4.13.
final class StoreCreditNote {
  /// Creates the credit note.
  const StoreCreditNote({
    required this.id,
    required this.displayNumber,
    required this.date,
    required this.total,
    required this.sendStatus,
    required this.raw,
  });

  /// Reads the object; a [FormatException] if `id` is missing.
  factory StoreCreditNote.fromJson(Json json) => StoreCreditNote(
    id: reqString(json, 'id'),
    displayNumber: optString(json, 'displayNumber'),
    date: optDate(json, 'date'),
    total: optNum(json, 'total') ?? 0,
    sendStatus: optString(json, 'sendStatus'),
    raw: json,
  );

  /// The document.
  final String id;

  /// The number to print (with the sectional where the company puts it), or
  /// `null`.
  final String? displayNumber;

  /// The date of the credit note.
  final DateTime? date;

  /// The total of the credit note (always above zero).
  final num total;

  /// `null` when the company has no hub, otherwise `queued` (in the send
  /// queue), `notQueued` (the queue did not answer or the hub is not the
  /// group's) or the state the electronic invoice reached.
  final String? sendStatus;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() => 'StoreCreditNote(id: $id, sendStatus: $sendStatus)';
}

/// The outcome of `createCreditNote`: the credit note and whether it was made
/// now.
final class StoreCreditNoteResult {
  /// Creates the result.
  const StoreCreditNoteResult({
    required this.created,
    required this.creditNote,
  });

  /// `true` for `201` (made now), `false` for `200` (the same `timestampId`
  /// was made before: **nothing** was written and this is that credit note).
  final bool created;

  /// Whether this is the credit note of an earlier request.
  bool get existed => !created;

  /// The credit note.
  final StoreCreditNote creditNote;

  @override
  String toString() => 'StoreCreditNoteResult(created: $created, $creditNote)';
}
