/// Internal helpers that read the JSON of the cloud without surprises.
library;

import 'dart:math';

/// A decoded JSON object.
typedef Json = Map<String, Object?>;

/// [value] as an object, or a [FormatException] naming [what].
Json asJson(Object? value, String what) {
  if (value is Map<String, Object?>) return value;
  throw FormatException('$what is not a JSON object');
}

/// Text at [key], or `null`.
String? optString(Json json, String key) {
  final value = json[key];
  return value is String ? value : null;
}

/// Text at [key]; a [FormatException] when it is missing.
String reqString(Json json, String key) {
  final value = json[key];
  if (value is String) return value;
  throw FormatException('"$key" is missing or not a string');
}

/// Integer at [key] (a whole number written as `3` or `3.0`), or `null`.
int? optInt(Json json, String key) {
  final value = json[key];
  if (value is int) return value;
  if (value is double && value == value.truncateToDouble()) {
    return value.toInt();
  }
  return null;
}

/// Integer at [key]; a [FormatException] when it is missing.
int reqInt(Json json, String key) {
  final value = optInt(json, key);
  if (value != null) return value;
  throw FormatException('"$key" is missing or not an integer');
}

/// Number at [key], or `null`.
num? optNum(Json json, String key) {
  final value = json[key];
  return value is num ? value : null;
}

/// Boolean at [key], or [fallback].
bool optBool(Json json, String key, {bool fallback = false}) {
  final value = json[key];
  return value is bool ? value : fallback;
}

/// Boolean at [key] that stays `null` when absent.
bool? optNullableBool(Json json, String key) {
  final value = json[key];
  return value is bool ? value : null;
}

/// ISO 8601 date at [key], or `null` when absent or not parseable.
DateTime? optDate(Json json, String key) {
  final value = json[key];
  return value is String ? DateTime.tryParse(value) : null;
}

/// ISO 8601 date at [key]; a [FormatException] when it is missing.
DateTime reqDate(Json json, String key) {
  final value = optDate(json, key);
  if (value != null) return value;
  throw FormatException('"$key" is missing or not a date');
}

/// Object at [key], or `null`.
Json? optJson(Json json, String key) {
  final value = json[key];
  return value is Map<String, Object?> ? value : null;
}

/// Objects of the list at [key]; anything else is skipped.
List<Json> jsonList(Json json, String key) {
  final value = json[key];
  if (value is! List<Object?>) return const [];
  return List.unmodifiable([
    for (final item in value)
      if (item is Map<String, Object?>) item,
  ]);
}

/// Texts of the list at [key]; anything else is skipped.
List<String> stringList(Json json, String key) {
  final value = json[key];
  if (value is! List<Object?>) return const [];
  return List.unmodifiable([
    for (final item in value)
      if (item is String) item,
  ]);
}

/// A deep, unmodifiable copy of a decoded JSON value: every map and list at
/// any depth cannot be changed, so a model and its `raw` map can be shared
/// without one reader altering what another sees.
Object? deepFreeze(Object? value) {
  if (value is Map<String, Object?>) {
    return Map<String, Object?>.unmodifiable({
      for (final entry in value.entries) entry.key: deepFreeze(entry.value),
    });
  }
  if (value is List<Object?>) {
    return List<Object?>.unmodifiable(value.map(deepFreeze));
  }
  return value;
}

/// [moment] as UTC ISO 8601 text truncated to **milliseconds** (the cloud
/// accepts at most 3 decimals: a `DateTime.now()` with microseconds would be a
/// `422`). Every date the library sends goes through it.
String isoMillis(DateTime moment) => DateTime.fromMillisecondsSinceEpoch(
  moment.millisecondsSinceEpoch,
  isUtc: true,
).toIso8601String();

/// [isoMillis] of [moment], or `null`.
String? isoMillisOrNull(DateTime? moment) =>
    moment == null ? null : isoMillis(moment);

/// A random UUID v4 from [random].
String uuidV4(Random random) {
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = [for (final b in bytes) b.toRadixString(16).padLeft(2, '0')];
  String part(int from, int to) => hex.sublist(from, to).join();
  return '${part(0, 4)}-${part(4, 6)}-${part(6, 8)}-${part(8, 10)}-'
      '${part(10, 16)}';
}

/// Copy of [map] without the entries whose value is `null`.
Json withoutNulls(Json map) => {
  for (final entry in map.entries)
    if (entry.value != null) entry.key: entry.value,
};
