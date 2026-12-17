/// Typed errors of the Flood Cloud store API (`doc/Store-API.md` §1 and §5).
library;

import 'gs1.dart';
import 'tracking.dart';

/// One entry of the `details` array of an error response (`422` and `409`).
///
/// The cloud names the field and the kind of problem, never the value.
final class StoreErrorDetail {
  /// Creates a detail.
  const StoreErrorDetail({this.field, this.issue, this.ai});

  /// Reads a detail from the decoded JSON of an error response; a value of an
  /// unexpected type is `null`.
  factory StoreErrorDetail.fromJson(Map<String, Object?> json) {
    final field = json['field'];
    final issue = json['issue'];
    final meta = json['meta'];
    final ai = meta is Map<String, Object?> ? meta['ai'] : null;
    return StoreErrorDetail(
      field: field is String ? field : null,
      issue: issue is String ? issue : null,
      ai: ai is String ? ai : null,
    );
  }

  /// Name of the offending field or parameter.
  final String? field;

  /// Kind of problem, for example `required`, `unknown` or `eventsExpired`.
  final String? issue;

  /// The GS1 application identifier a `gs1…` issue is about (`meta.ai`).
  final String? ai;

  @override
  String toString() => 'StoreErrorDetail($field: $issue)';
}

/// Base of every error raised by the library.
///
/// Decide on the subtype (or on [code] and [statusCode]), never on
/// [message]. The API key never appears in an exception.
sealed class StoreApiException implements Exception {
  /// Creates an exception.
  const StoreApiException({
    required this.message,
    this.statusCode,
    this.code,
    this.requestId,
    this.details = const [],
    this.retryAfter,
  });

  /// Human readable text, for logs only.
  final String message;

  /// HTTP status; `null` when no response arrived.
  final int? statusCode;

  /// Error `code` of the envelope (for example `STORE_DISABLED`).
  final String? code;

  /// Value of `X-Request-Id`: write it in the logs and quote it in reports.
  final String? requestId;

  /// Per field details of the envelope.
  final List<StoreErrorDetail> details;

  /// Wait requested with `Retry-After`, when the response had one.
  final Duration? retryAfter;

  /// Whether [details] has an entry for [field] with [issue].
  bool hasDetail(String field, String issue) =>
      details.any((d) => d.field == field && d.issue == issue);

  @override
  String toString() =>
      '$runtimeType(status: $statusCode, code: $code, requestId: $requestId, '
      'message: $message)';
}

/// `401`: key missing, unknown or revoked (or, on activation, an invalid
/// code). The key is lost: a new activation is needed.
final class StoreUnauthenticatedException extends StoreApiException {
  /// Creates the exception.
  const StoreUnauthenticatedException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `403 STORE_DISABLED`: the key is valid but the store is not operational.
/// Keep the key and retry later.
final class StoreDisabledException extends StoreApiException {
  /// Creates the exception.
  const StoreDisabledException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// Any other `403` (`FORBIDDEN`, `FEATURE_DISABLED`); `403
/// OPERATOR_NOT_ALLOWED` is [StoreOperatorNotAllowedException].
final class StoreForbiddenException extends StoreApiException {
  /// Creates the exception.
  const StoreForbiddenException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });

  /// `403 FEATURE_DISABLED`: the group does not have the module the call
  /// needs (for example the warehouse). Do not retry: show the function as
  /// unavailable.
  bool get isFeatureDisabled => code == 'FEATURE_DISABLED';
}

/// `403 OPERATOR_NOT_ALLOWED`: the operator named in `X-Operator-Id` of a write
/// is missing, malformed, unknown, disabled or without the write permission of
/// the module. The cloud gives the same answer for every reason, so do **not**
/// read it as "unknown user": show "operator not allowed" and do not retry.
///
/// It is **not** a [StoreForbiddenException]: a handler of the latter does not
/// see it.
final class StoreOperatorNotAllowedException extends StoreApiException {
  /// Creates the exception.
  const StoreOperatorNotAllowedException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `404`: the resource does not exist or is not of this store.
final class StoreNotFoundException extends StoreApiException {
  /// Creates the exception.
  const StoreNotFoundException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `409`: conflict; [details] says which (for example `after` /
/// `eventsExpired`, `version` / `stale`, `status` / `canceled`).
final class StoreConflictException extends StoreApiException {
  /// Creates the exception.
  const StoreConflictException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });

  /// Whether this is the `eventsExpired` conflict of the events read: the
  /// cursor cannot continue and a full realignment is needed.
  bool get isEventsExpired => hasDetail('after', 'eventsExpired');

  /// Whether this is the `Idempotency-Key`/`pending` conflict of a write that
  /// moves value (card creation and card adjustments): the **first** request
  /// with this key never finished, so the cloud holds the key for 24 hours and
  /// applies **nothing** again. Do not make a new key and do not retry: read
  /// the card's movements to see whether the operation happened.
  bool get isIdempotencyPending => hasDetail('Idempotency-Key', 'pending');

  /// Whether this is the `Idempotency-Key`/`reused` conflict: the key was
  /// already used with a **different** body. It is a bug of the application
  /// (one key per intended operation); nothing was applied.
  bool get isIdempotencyKeyReused => hasDetail('Idempotency-Key', 'reused');

  /// Whether this is the `tableId`/`tableStatesLimit` conflict of the state of
  /// the tables: the point of sale already has 200 bills and the table has none
  /// yet. Nothing was saved; a table that already has its bill is always
  /// updated. It is almost always forgotten bills: delete them
  /// (`client.tableStates.delete`) and the next save of the table goes through.
  bool get isTableStatesLimit => hasDetail('tableId', 'tableStatesLimit');

  /// Whether this is the `tableId`/`tableStateConflict` conflict of the state of
  /// the tables: the key of the table is held by a bill of **another** point of
  /// sale. It is not touched and trying again is useless: report it to support
  /// quoting [requestId]; a `delete` of the same table frees the key.
  bool get isTableStateConflict => hasDetail('tableId', 'tableStateConflict');

  /// Whether this is the `timestampId`/`reused` conflict of a credit note or of
  /// a closure (§4.13, §4.14): the
  /// `timestampId` was already used with a **different** body. Nothing was
  /// made. It is a bug of the application (one `timestampId` for each intended
  /// credit note, and the stored body sent again as it is): park the operation
  /// and alert somebody quoting [requestId]; do not change the `timestampId`
  /// to force it.
  bool get isTimestampIdReused => hasDetail('timestampId', 'reused');

  /// Whether this is the `closed`/`immutable` conflict of a cash shift or the
  /// `end`/`immutable` one of a work shift (§4.14): the entry is closed and
  /// the body sent is different from the stored one. Send nothing more for it:
  /// park the operation and alert quoting [requestId]; never change the
  /// identifier. (Concurrent writes of an **open** entry are not refused: the
  /// last to arrive wins.)
  bool get isRecordImmutable =>
      hasDetail('closed', 'immutable') || hasDetail('end', 'immutable');
}

/// `412`: the item is no longer at the version of the `If-Match` sent (someone
/// changed it). Read it again (new `ETag`), apply the change again and retry.
final class StorePreconditionFailedException extends StoreApiException {
  /// Creates the exception.
  const StorePreconditionFailedException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `413`: request body over the limit.
final class StorePayloadTooLargeException extends StoreApiException {
  /// Creates the exception.
  const StorePayloadTooLargeException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `415`: content type not JSON, or compressed body.
final class StoreUnsupportedMediaTypeException extends StoreApiException {
  /// Creates the exception.
  const StoreUnsupportedMediaTypeException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `422`: invalid parameter, identifier or body; [details] names the fields.
final class StoreValidationException extends StoreApiException {
  /// Creates the exception.
  const StoreValidationException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });

  static final Set<String> _gs1Issues = {
    for (final code in Gs1ErrorCode.values) code.name,
  };

  StoreErrorDetail? get _gs1Detail {
    for (final detail in details) {
      if (detail.field == 'code' && _gs1Issues.contains(detail.issue)) {
        return detail;
      }
    }
    return null;
  }

  /// The GS1 problem of a scan whose `code` looked like GS1 but cannot be read,
  /// or `null` for any other `422`.
  Gs1ErrorCode? get gs1Issue {
    final issue = _gs1Detail?.issue;
    return issue == null ? null : Gs1ErrorCode.values.byName(issue);
  }

  /// The application identifier [gs1Issue] is about (`gs1Unsupported` and the
  /// element checks), or `null`.
  String? get gs1Ai => _gs1Detail?.ai;

  /// The first issue of [details] that is one of [StoreTrackingIssues]
  /// (`notLotTracked`, `notSerialTracked`, `serialsRequired`, `serialQuantity`,
  /// `serialsNotInLine`, `tooManySerials`), or `null`.
  String? get trackingIssue {
    for (final detail in details) {
      final issue = detail.issue;
      if (issue != null && StoreTrackingIssues.values.contains(issue)) {
        return issue;
      }
    }
    return null;
  }
}

/// `429`: too many requests; wait [retryAfter] and send the same call again.
final class StoreRateLimitedException extends StoreApiException {
  /// Creates the exception.
  const StoreRateLimitedException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// `503`: service unavailable; retry after [retryAfter] or with a growing
/// wait. Nothing was saved.
final class StoreServiceUnavailableException extends StoreApiException {
  /// Creates the exception.
  const StoreServiceUnavailableException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// Any other `5xx`: error of the cloud; retry with a growing wait and quote
/// [requestId].
final class StoreServerException extends StoreApiException {
  /// Creates the exception.
  const StoreServerException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
  });
}

/// The call did not complete: no connection, connection lost, timeout, or a
/// stream silent for too long. [causeType] names the original error.
///
/// The message holds the method and a route template (identifiers and card
/// codes replaced by `{id}`), never the query, and the original error object is
/// **not kept**: its text can quote the URL with the customer's search or card
/// code.
final class StoreNetworkException extends StoreApiException {
  /// Creates the exception.
  const StoreNetworkException({
    required super.message,
    this.isTimeout = false,
    this.causeType,
  });

  /// Whether the call ended because a time limit expired.
  final bool isTimeout;

  /// The runtime type of the original error (for example `SocketException`),
  /// when there is one; its text is deliberately not kept.
  final String? causeType;
}

/// A response that the library cannot interpret: a status it does not map
/// (`400`, `405`, redirects...) or a body that is not what the
/// contract describes.
final class StoreUnexpectedResponseException extends StoreApiException {
  /// Creates the exception.
  const StoreUnexpectedResponseException({
    required super.message,
    super.statusCode,
    super.code,
    super.requestId,
    super.details,
    super.retryAfter,
    this.responseTooLarge = false,
  });

  /// Whether the success body was larger than the `maxBodyBytes` of the client
  /// (the connection was dropped): a smaller page may fit.
  final bool responseTooLarge;
}

/// The key given by the key provider does not have the format of a store key
/// (`fc_sk_` followed by 43 base64url characters). Typical causes: a trailing
/// newline read from a file, or a damaged keystore entry. The value is never
/// shown, in this exception or anywhere else. The key cannot work: treat it as
/// lost (like `401`) and activate again.
final class StoreInvalidKeyException extends StoreApiException {
  /// Creates the exception.
  const StoreInvalidKeyException()
    : super(message: 'The store key has an invalid format');
}

/// An event of a page of `listEvents` does not have the documented shape.
///
/// The consumer does **not** skip it: the cursor cannot advance past an event
/// it cannot read, so the reading is reported and repeated. The application
/// must alert somebody (`onError`, `state.lastError`) and quote [requestId]
/// and [seq] to the cloud team.
final class StoreMalformedEventException extends StoreApiException {
  /// Creates the exception; [seq] is the number of the event, when readable.
  const StoreMalformedEventException({
    required super.message,
    this.seq,
    super.statusCode,
    super.requestId,
  });

  /// `seq` of the malformed event, `null` if it could not even be read.
  final int? seq;
}
