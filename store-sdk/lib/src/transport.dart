/// Shared parts of the HTTP layer: response data and error mapping.
library;

import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'errors.dart';
import 'json.dart';

/// What a valid entity tag looks like (`"..."` or `W/"..."`, visible ASCII
/// without inner quotes or spaces, at most 255 characters). Used for the
/// `ETag` received and for the `If-None-Match` sent, so a header that the
/// client joined from several values (`"a", "b"`) is not a tag either.
final RegExp entityTagFormat = RegExp(r'^(?:W/)?"[\x21\x23-\x7e]{0,250}"$');

/// The `ETag` of [headers] when there is exactly one valid value, otherwise
/// `null` (a repeated or malformed tag is not an error: the next read is
/// simply unconditional).
String? validEtag(HttpHeaders headers) {
  final values = headers[HttpHeaders.etagHeader];
  if (values == null || values.length != 1) return null;
  return entityTagFormat.hasMatch(values.single) ? values.single : null;
}

/// A response whose status is a success.
final class StoreResponse {
  /// Creates a response.
  const StoreResponse({
    required this.statusCode,
    required this.body,
    this.requestId,
    this.etag,
    this.location,
  });

  /// HTTP status (2xx).
  final int statusCode;

  /// Body text (empty for `204`).
  final String body;

  /// Value of `X-Request-Id`.
  final String? requestId;

  /// Value of `ETag`, when the response had one.
  final String? etag;

  /// Value of `Location`, when the response had one.
  final String? location;
}

/// The `Location` of [headers] when there is exactly one value, otherwise
/// `null` (a repeated header is not trusted; the caller reports it).
String? _singleLocation(HttpHeaders headers) {
  final values = headers[HttpHeaders.locationHeader];
  return values != null && values.length == 1 ? values.single : null;
}

/// Seconds of a `Retry-After` header as a duration; `null` when absent or not
/// a number of seconds.
Duration? parseRetryAfter(String? header) {
  final seconds = int.tryParse(header ?? '');
  return seconds == null || seconds < 0 ? null : Duration(seconds: seconds);
}

/// Builds the typed exception for a non-success response.
///
/// [bodyText] is the raw body: when it is the standard error envelope its
/// `code`, `message` and `details` are used, otherwise only the status.
StoreApiException errorFromResponse({
  required int statusCode,
  required String bodyText,
  String? requestId,
  Duration? retryAfter,
}) {
  String? code;
  var message = 'HTTP $statusCode';
  final details = <StoreErrorDetail>[];
  try {
    final decoded = jsonDecode(bodyText);
    if (decoded is Map<String, Object?>) {
      final error = decoded['error'];
      if (error is Map<String, Object?>) {
        code = optString(error, 'code');
        message = optString(error, 'message') ?? message;
        details.addAll(
          jsonList(error, 'details').map(StoreErrorDetail.fromJson),
        );
      }
    }
  } on FormatException {
    // Not JSON (a proxy page, for example): the status alone describes it.
    message = 'HTTP $statusCode (body is not JSON)';
  }
  StoreApiException build(
    StoreApiException Function({
      required String message,
      int? statusCode,
      String? code,
      String? requestId,
      List<StoreErrorDetail> details,
      Duration? retryAfter,
    })
    create,
  ) => create(
    message: message,
    statusCode: statusCode,
    code: code,
    requestId: requestId,
    details: details,
    retryAfter: retryAfter,
  );
  return switch (statusCode) {
    401 => build(StoreUnauthenticatedException.new),
    403 when code == 'STORE_DISABLED' => build(StoreDisabledException.new),
    403 when code == 'OPERATOR_NOT_ALLOWED' => build(
      StoreOperatorNotAllowedException.new,
    ),
    403 => build(StoreForbiddenException.new),
    404 => build(StoreNotFoundException.new),
    409 => build(StoreConflictException.new),
    412 => build(StorePreconditionFailedException.new),
    413 => build(StorePayloadTooLargeException.new),
    415 => build(StoreUnsupportedMediaTypeException.new),
    422 => build(StoreValidationException.new),
    429 => build(StoreRateLimitedException.new),
    503 => build(StoreServiceUnavailableException.new),
    >= 500 => build(StoreServerException.new),
    _ => build(StoreUnexpectedResponseException.new),
  };
}

/// Default largest response body accepted (bytes as they arrive: compression
/// is never negotiated).
const maxResponseBytes = 8 * 1024 * 1024;

/// Largest value accepted for the `maxBodyBytes` of a client (64 MiB).
const maxResponseBytesLimit = 64 * 1024 * 1024;

/// Largest part of an error body that is read.
const maxErrorBodyBytes = 64 * 1024;

/// Reads status, headers and body of [response] and returns it when the
/// status is a success; throws the typed exception otherwise.
///
/// A success body is limited to [maxBytes].
///
/// With [allowNotModified] a `304` is returned too (empty body, whatever was
/// sent is dropped after [maxErrorBodyBytes]); without it a `304` is an error.
///
/// A success body over [maxResponseBytes] aborts the connection and throws
/// [StoreUnexpectedResponseException]. An error body is read up to
/// [maxErrorBodyBytes] and the rest is dropped.
Future<StoreResponse> readResponse(
  HttpClientResponse response, {
  bool allowNotModified = false,
  int maxBytes = maxResponseBytes,
}) async {
  final status = response.statusCode;
  final success = status >= 200 && status < 300;
  final notModified = allowNotModified && status == 304;
  final limit = success ? maxBytes : maxErrorBodyBytes;
  final bytes = BytesBuilder(copy: false);
  var exceeded = false;
  await for (final chunk in response) {
    bytes.add(chunk);
    if (bytes.length > limit) {
      exceeded = true;
      break; // cancels the subscription: the connection is dropped
    }
  }
  final requestId = response.headers.value('x-request-id');
  if (success && exceeded) {
    throw StoreUnexpectedResponseException(
      message: 'The response is larger than $maxBytes bytes',
      statusCode: status,
      requestId: requestId,
      responseTooLarge: true,
    );
  }
  if (notModified) {
    return StoreResponse(
      statusCode: status,
      body: '',
      requestId: requestId,
      etag: validEtag(response.headers),
    );
  }
  final body = utf8.decode(bytes.takeBytes(), allowMalformed: !success);
  if (success) {
    return StoreResponse(
      statusCode: status,
      body: body,
      requestId: requestId,
      etag: validEtag(response.headers),
      location: _singleLocation(response.headers),
    );
  }
  throw errorFromResponse(
    statusCode: status,
    bodyText: body,
    requestId: requestId,
    retryAfter: parseRetryAfter(response.headers.value('retry-after')),
  );
}
