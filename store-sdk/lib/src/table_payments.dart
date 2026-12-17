/// Models of the payments of the tables (`doc/Store-API.md` §4.20).
library;

import 'errors.dart';
import 'json.dart';
import 'models.dart';

/// Known `status` values of a payment. The cloud returns the text as written:
/// compare with these, and treat any other value as "not mine to act on".
abstract final class TablePaymentStatuses {
  /// Amount held for 5 minutes, nothing collected yet.
  static const held = 'held';

  /// The integrator collected: **to be applied** by the till.
  static const confirmed = 'confirmed';

  /// The till applied it (the outcome it gave).
  static const applied = 'applied';

  /// The till rejected it (the outcome it gave): the integrator refunds.
  static const rejected = 'rejected';

  /// Not held any more (canceled, platform release, capability withdrawn).
  static const released = 'released';

  /// The hold expired without confirmation.
  static const expired = 'expired';
}

/// Events about a payment: `resourceKind` is `tablePayment` and `current` is the
/// payment **as it is now**. Decide on `current.status`, not on the type.
abstract final class StoreTablePaymentEventTypes {
  /// A new hold.
  static const held = 'tablePayment.held';

  /// The integrator collected the payment: apply it.
  static const confirmed = 'tablePayment.confirmed';

  /// The hold is gone (canceled, expired, released): read it again.
  static const released = 'tablePayment.released';

  /// The `resourceKind` of these events.
  static const resourceKind = 'tablePayment';
}

/// Reasons of a rejection (`reason` of the outcome `rejected`). Rejecting makes
/// the integrator refund a customer who already paid: use it only for what
/// makes applying the payment **impossible**.
enum StoreTablePaymentRejection {
  /// The bill was closed meanwhile (no bill with that `billId` any more).
  billClosed,

  /// The bill was split (sub-tables, separation, partition).
  billSplit,

  /// The paid lines are not there any more (moved, merged, removed).
  linesChanged,

  /// Any other reason that prevents applying it.
  notApplicable,
}

/// A paid line of a payment.
final class StoreTablePaymentLine {
  /// Creates a line.
  const StoreTablePaymentLine({
    required this.timestampId,
    required this.name,
    required this.quantity,
    required this.amountCents,
  });

  /// Reads one element of `lines`.
  factory StoreTablePaymentLine.fromJson(Json json) => StoreTablePaymentLine(
    timestampId: reqString(json, 'timestampId'),
    name: reqString(json, 'name'),
    quantity: reqInt(json, 'quantity'),
    amountCents: reqInt(json, 'amountCents'),
  );

  /// `timestampId` of the line of the bill the payment is on.
  final String timestampId;

  /// The name as the integrator read it.
  final String name;

  /// Quantity paid, in whole units (not cents).
  final int quantity;

  /// The share paid for the line, in cents.
  final int amountCents;
}

/// The outcome the till gave.
final class StoreTablePaymentOutcome {
  /// Creates an outcome.
  const StoreTablePaymentOutcome({
    required this.status,
    required this.at,
    this.reason,
  });

  /// Reads the `outcome` object.
  factory StoreTablePaymentOutcome.fromJson(Json json) =>
      StoreTablePaymentOutcome(
        status: reqString(json, 'status'),
        reason: optString(json, 'reason'),
        at: reqDate(json, 'at'),
      );

  /// `applied` or `rejected`.
  final String status;

  /// The reason of a rejection, `null` for `applied`.
  final String? reason;

  /// When the cloud recorded it.
  final DateTime at;
}

/// A payment of a table as the point-of-sale server reads it (§4.20). It holds
/// no secret and nothing of who pays.
final class StoreTablePayment {
  /// Creates a payment.
  StoreTablePayment({
    required this.id,
    required this.status,
    required this.integratorName,
    required this.reference,
    required this.tableId,
    required this.billId,
    required this.amountCents,
    required this.tipCents,
    required Iterable<StoreTablePaymentLine> lines,
    required this.holdExpiresAt,
    required this.overdue,
    required this.createdAt,
    required this.updatedAt,
    this.method,
    this.providerReference,
    this.confirmedAt,
    this.outcome,
  }) : lines = List.unmodifiable(lines);

  /// Reads a payment (`data` of a read, an element of a list, or `current` of
  /// an event); a [FormatException] if it is malformed.
  factory StoreTablePayment.fromJson(Json json) {
    final outcome = json['outcome'];
    return StoreTablePayment(
      id: reqString(json, 'id'),
      status: reqString(json, 'status'),
      integratorName: reqString(json, 'integratorName'),
      reference: reqString(json, 'reference'),
      tableId: reqString(json, 'tableId'),
      billId: reqString(json, 'billId'),
      amountCents: reqInt(json, 'amountCents'),
      tipCents: reqInt(json, 'tipCents'),
      lines: _lines(json['lines']),
      holdExpiresAt: reqDate(json, 'holdExpiresAt'),
      method: optString(json, 'method'),
      providerReference: optString(json, 'providerReference'),
      confirmedAt: optDate(json, 'confirmedAt'),
      overdue: optBool(json, 'overdue'),
      outcome: outcome == null
          ? null
          : StoreTablePaymentOutcome.fromJson(asJson(outcome, 'outcome')),
      createdAt: reqDate(json, 'createdAt'),
      updatedAt: reqDate(json, 'updatedAt'),
    );
  }

  static List<StoreTablePaymentLine> _lines(Object? value) {
    if (value is! List<Object?>) {
      throw const FormatException('"lines" is not a list');
    }
    return [
      for (final item in value)
        StoreTablePaymentLine.fromJson(asJson(item, 'line')),
    ];
  }

  /// The payment id: it is the **`cloudPaymentId`** to write in
  /// `payments[].cloudPaymentId` of the bill.
  final String id;

  /// One of [TablePaymentStatuses] (any other text if the cloud adds one).
  final String status;

  /// Name of the integrator, to show the operator.
  final String integratorName;

  /// The integrator's reference: show it and put it in the payment of the bill.
  final String reference;

  /// The table (`table.originalTable.id` of the bill).
  final String tableId;

  /// The `timestampId` of the bill the payment is on: apply it to **that** bill
  /// only.
  final String billId;

  /// Amount paid in cents, **tip excluded**.
  final int amountCents;

  /// Tip in cents, on top of [amountCents]: the customer paid both.
  final int tipCents;

  /// The paid lines; empty for a payment **by amount**.
  final List<StoreTablePaymentLine> lines;

  /// When the hold ends.
  final DateTime holdExpiresAt;

  /// `electronic` or `voucher`, `null` until confirmed.
  final String? method;

  /// Reference at the provider, `null` until confirmed.
  final String? providerReference;

  /// When the integrator collected, `null` until confirmed.
  final DateTime? confirmedAt;

  /// Confirmed for more than 10 minutes without an outcome: apply or reject it
  /// now.
  final bool overdue;

  /// The outcome given, `null` until then.
  final StoreTablePaymentOutcome? outcome;

  /// When the payment was created.
  final DateTime createdAt;

  /// When it last changed.
  final DateTime updatedAt;

  /// Amount plus tip, in cents.
  int get totalCents => amountCents + tipCents;

  /// The amount for the `amount` field of the payment of the bill, in **euro**
  /// (`amountCents / 100`, tip excluded: the tip is the line `000-tip`).
  double get amountEuro => amountCents / 100;

  /// The tip in euro (`tipCents / 100`), for the line with product id
  /// `000-tip`.
  double get tipEuro => tipCents / 100;

  /// Still held (not collected).
  bool get isHeld => status == TablePaymentStatuses.held;

  /// Collected and **without an outcome**: the till must apply it (or, only if
  /// impossible, reject it).
  bool get needsApplying =>
      status == TablePaymentStatuses.confirmed && outcome == null;

  /// Not held any more and never collected (`released` or `expired`): nothing to
  /// apply; remove the warning and read the bill again.
  bool get isGone =>
      status == TablePaymentStatuses.released ||
      status == TablePaymentStatuses.expired;

  /// No payer data is in the payment; still only the identifiers are shown.
  @override
  String toString() =>
      'StoreTablePayment(id: $id, status: $status, tableId: $tableId, '
      'amountCents: $amountCents, tipCents: $tipCents)';
}

/// Events about the QR codes (`resourceKind` is the point of sale itself; no
/// secret travels in them).
abstract final class StoreTableQrEventTypes {
  /// The key was replaced: the old `K` is dead. Read
  /// `client.tableQr.read()` again and compute the codes of the open bills with
  /// the new key.
  static const keyRotated = 'tableQrKey.rotated';

  /// A fixed QR was reprinted (mode `static`): read the URLs again.
  static const tableRegenerated = 'tableQr.tableRegenerated';
}

/// Reads the payment an event carries.
extension StoreEventTablePayment on StoreEvent {
  /// Whether this is a `tablePayment.*` event about a payment resource (other
  /// kinds and types are not for this reading and must be ignored).
  bool get isTablePaymentEvent =>
      resourceKind == StoreTablePaymentEventTypes.resourceKind &&
      (type == StoreTablePaymentEventTypes.held ||
          type == StoreTablePaymentEventTypes.confirmed ||
          type == StoreTablePaymentEventTypes.released);

  /// `current` as a payment: the payment **as it is now** (a `held` event read
  /// after the confirmation has `status` `confirmed`: decide on the status).
  /// `null` when this is not a `tablePayment.*` event or `current` is `null`
  /// (the payment is not of this point of sale). A [FormatException] when
  /// `current` is not a payment.
  StoreTablePayment? get tablePayment {
    final payload = current;
    if (!isTablePaymentEvent || payload == null) return null;
    return StoreTablePayment.fromJson(payload);
  }

  /// Like [tablePayment], but `null` also when `current` is malformed. On a
  /// `null` for a payment event, read the payment again with
  /// `client.tablePayments.get(resourceId)`.
  StoreTablePayment? get tryTablePayment {
    try {
      return tablePayment;
    } on FormatException {
      return null;
    }
  }
}

/// The `409` answers of the outcome.
extension StoreTablePaymentConflict on StoreConflictException {
  /// `status` / `outcomeAlreadySet`: another outcome was already given. It does
  /// not change: read the payment (`get`) and **align the till with what the
  /// cloud recorded** (rule 11).
  bool get isOutcomeAlreadySet => hasDetail('status', 'outcomeAlreadySet');

  /// `status` / `notConfirmed`: the payment is `held`, `released` or `expired`,
  /// so it was never collected and has nothing to apply or report. Read it
  /// again.
  bool get isNotConfirmed => hasDetail('status', 'notConfirmed');
}
