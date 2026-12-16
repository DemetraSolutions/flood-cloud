/// Models of the closures, cash shifts and work shifts calls
/// (`doc/Store-API.md` §4.14).
///
/// The bodies are plain `Json` in the shape of the old system; these models are
/// tolerant views of what the cloud answers (the entry as the back office
/// reads it). **Amounts are decimal currency units.**
///
/// **Personal data.** The `toString` of every model shows identifiers, flags and
/// counts only: never an amount, a name or a date. The whole original object is
/// kept in `raw` (deeply unmodifiable) for the fields that are not typed.
library;

import 'json.dart';

/// A fiscal closure of a day, as the cloud stores it (§4.14).
final class StoreClosure {
  /// Creates the closure.
  const StoreClosure({
    required this.id,
    required this.date,
    required this.amount,
    required this.raw,
  });

  /// Reads the object; a [FormatException] if `id` is missing.
  factory StoreClosure.fromJson(Json json) => StoreClosure(
    id: reqString(json, 'id'),
    date: optDate(json, 'date'),
    amount: optNum(json, 'amount') ?? 0,
    raw: asJson(deepFreeze(json), 'closure'),
  );

  /// The identifier of the closure in the cloud (not the `timestampId`).
  final String id;

  /// The date of the closure.
  final DateTime? date;

  /// The takings of the day as the fiscal printer said them.
  final num amount;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() => 'StoreClosure(id: $id)';
}

/// A cash shift, as the cloud stores it (§4.14).
final class StoreShift {
  /// Creates the shift.
  const StoreShift({
    required this.id,
    required this.start,
    required this.end,
    required this.closed,
    required this.movementsCount,
    required this.raw,
  });

  /// Reads the object; a [FormatException] if `id` is missing.
  factory StoreShift.fromJson(Json json) => StoreShift(
    id: reqString(json, 'id'),
    start: optDate(json, 'start'),
    end: optDate(json, 'end'),
    closed: optBool(json, 'closed'),
    movementsCount: optInt(json, 'movementsCount') ?? 0,
    raw: asJson(deepFreeze(json), 'shift'),
  );

  /// The identifier of the shift in the cloud.
  final String id;

  /// When the shift started.
  final DateTime? start;

  /// When it ended, `null` while it is open.
  final DateTime? end;

  /// Whether the shift is closed: it can no longer change.
  final bool closed;

  /// How many cash movements it has.
  final int movementsCount;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() =>
      'StoreShift(id: $id, closed: $closed, movements: $movementsCount)';
}

/// A work shift, as the cloud stores it (§4.14).
final class StoreWorkshift {
  /// Creates the work shift.
  const StoreWorkshift({
    required this.id,
    required this.start,
    required this.end,
    required this.open,
    required this.name,
    required this.raw,
  });

  /// Reads the object; a [FormatException] if `id` is missing.
  factory StoreWorkshift.fromJson(Json json) => StoreWorkshift(
    id: reqString(json, 'id'),
    start: optDate(json, 'start'),
    end: optDate(json, 'end'),
    open: optBool(json, 'open'),
    name: optString(json, 'name'),
    raw: asJson(deepFreeze(json), 'work shift'),
  );

  /// The identifier of the work shift in the cloud.
  final String id;

  /// When the work shift started.
  final DateTime? start;

  /// When it ended, `null` while it is open.
  final DateTime? end;

  /// Whether the work shift is still open (without an `end`).
  final bool open;

  /// The name of the work shift, or `null`.
  final String? name;

  /// The whole object as the cloud sent it.
  final Json raw;

  @override
  String toString() => 'StoreWorkshift(id: $id, open: $open)';
}

/// The outcome of `createClosure`.
final class StoreClosureResult {
  /// Creates the result.
  const StoreClosureResult({required this.created, required this.closure});

  /// `true` for `201` (written now), `false` for `200` (the same request was
  /// done before: **nothing** was written and this is that closure).
  final bool created;

  /// Whether this is the closure of an earlier request.
  bool get existed => !created;

  /// The closure.
  final StoreClosure closure;

  @override
  String toString() => 'StoreClosureResult(created: $created, $closure)';
}

/// The outcome of `saveShift`.
final class StoreShiftResult {
  /// Creates the result.
  const StoreShiftResult({required this.created, required this.shift});

  /// `true` for `201` (the shift is new), `false` for `200` (updated, or the
  /// same body again).
  final bool created;

  /// Whether the shift was already there.
  bool get existed => !created;

  /// The shift.
  final StoreShift shift;

  @override
  String toString() => 'StoreShiftResult(created: $created, $shift)';
}

/// The outcome of `saveWorkshift`.
final class StoreWorkshiftResult {
  /// Creates the result.
  const StoreWorkshiftResult({required this.created, required this.workshift});

  /// `true` for `201` (the work shift is new), `false` for `200` (updated, or
  /// the same body again).
  final bool created;

  /// Whether the work shift was already there.
  bool get existed => !created;

  /// The work shift.
  final StoreWorkshift workshift;

  @override
  String toString() => 'StoreWorkshiftResult(created: $created, $workshift)';
}
