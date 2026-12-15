/// Reader of the real-time stream of the store (`doc/Store-API.md` §4.18).
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'errors.dart';
import 'json.dart';
import 'scheduler.dart';
import 'transport.dart';

/// Largest line or event of the stream, in characters.
const maxStreamLineChars = 64 * 1024;

/// A message of the stream. The stream carries no data: it only says that
/// there are events to read with `listEvents`.
sealed class StoreStreamMessage {
  const StoreStreamMessage();
}

/// `ready`: the connection is active; [last] is the last `seq` of the store.
final class StoreStreamReady extends StoreStreamMessage {
  /// Creates the message.
  const StoreStreamReady({required this.last, this.heartbeatSeconds});

  /// Last `seq` of the store.
  final int last;

  /// Interval of the `: ping` comments, if the cloud said it.
  final int? heartbeatSeconds;
}

/// `sync`: there are events up to [last].
final class StoreStreamSync extends StoreStreamMessage {
  /// Creates the message.
  const StoreStreamSync({required this.last});

  /// Last `seq` of the store.
  final int last;
}

/// `close`: the cloud closes the connection; reconnect after [retryAfter]
/// (never before 60 seconds for `replaced`: the consumer applies the rule).
final class StoreStreamClose extends StoreStreamMessage {
  /// Creates the message.
  const StoreStreamClose({required this.reason, required this.retryAfter});

  /// `renew`, `shutdown`, `replaced`, `unauthorized`, or an unknown value
  /// (to be treated as `renew`).
  final String reason;

  /// Wait before reconnecting.
  final Duration retryAfter;
}

/// An open connection to `GET /v1/store-context/events/stream`.
///
/// [messages] is a single-subscription stream. It ends after the `close`
/// message. It fails with a [StoreNetworkException] when the connection
/// breaks, ends without `close`, or no byte (not even a `: ping`) arrives for
/// the idle timeout (45 seconds): the socket is then closed. [close] always
/// closes the socket and is safe to call more than once.
final class StoreEventStream {
  StoreEventStream._(this._client, this._idleTimeout, this._scheduler) {
    _controller = StreamController<StoreStreamMessage>(onCancel: close);
  }

  /// Opens the stream. Throws the typed exception when the cloud refuses
  /// (`401`, `403`, `429`, `503`...) or [StoreNetworkException] when it
  /// cannot be reached; the socket is closed in every failure.
  ///
  /// The whole opening, the error body included (at most 64 KiB), is under
  /// [timeout]. When [abortWhen] completes the opening is abandoned and the
  /// socket closed.
  static Future<StoreEventStream> open({
    required Uri url,
    required String key,
    required HttpClient client,
    required Duration timeout,
    required Duration idleTimeout,
    required StoreScheduler scheduler,
    Future<void>? abortWhen,
  }) async {
    final stream = StoreEventStream._(client, idleTimeout, scheduler);
    unawaited(abortWhen?.then((_) => stream.close()));
    HttpClientRequest? request;
    try {
      final response = await (() async {
        request = await client.getUrl(url);
        request!.followRedirects = false;
        request!.headers
          ..set(HttpHeaders.authorizationHeader, 'Bearer $key')
          ..set(HttpHeaders.acceptHeader, 'text/event-stream');
        final response = await request!.close();
        if (response.statusCode != HttpStatus.ok) {
          final plain = await readResponse(response);
          throw StoreUnexpectedResponseException(
            message: 'The stream answered ${plain.statusCode} instead of 200',
            statusCode: plain.statusCode,
            requestId: plain.requestId,
          );
        }
        return response;
      })().timeout(timeout);
      if (stream._closed) {
        throw const StoreNetworkException(
          message: 'The stream opening was aborted',
        );
      }
      stream._attach(response);
      return stream;
    } on TimeoutException catch (e) {
      request?.abort();
      stream.close();
      throw StoreNetworkException(
        message: 'The stream did not open in time',
        isTimeout: true,
        causeType: e.runtimeType.toString(),
      );
    } on IOException catch (e) {
      stream.close();
      throw StoreNetworkException(
        message: 'The stream could not be opened: ${e.runtimeType}',
        causeType: e.runtimeType.toString(),
      );
    } on FormatException {
      stream.close();
      throw const StoreUnexpectedResponseException(
        message: 'The stream answered with text that is not valid',
      );
    } on Object {
      stream.close();
      rethrow;
    }
  }

  final HttpClient _client;
  final Duration _idleTimeout;
  final StoreScheduler _scheduler;
  late final StreamController<StoreStreamMessage> _controller;
  StreamSubscription<String>? _subscription;
  Timer? _watchdog;
  bool _closed = false;
  String _carry = '';
  String _event = '';
  final StringBuffer _data = StringBuffer();

  /// The messages of the stream (single subscription).
  Stream<StoreStreamMessage> get messages => _controller.stream;

  void _attach(HttpClientResponse response) {
    _armWatchdog();
    _subscription = response
        .map((chunk) {
          _armWatchdog();
          return chunk;
        })
        .transform(utf8.decoder)
        .listen(
          _onText,
          onError: (Object error) => _fail(
            StoreNetworkException(
              message: 'The stream broke: ${error.runtimeType}',
              causeType: error.runtimeType.toString(),
            ),
          ),
          onDone: () => _fail(
            const StoreNetworkException(
              message: 'The stream ended without a close message',
            ),
          ),
        );
  }

  void _armWatchdog() {
    _watchdog?.cancel();
    _watchdog = _scheduler.schedule(_idleTimeout, () {
      _fail(
        StoreNetworkException(
          message:
              'No byte from the stream for ${_idleTimeout.inSeconds} seconds',
          isTimeout: true,
        ),
      );
    });
  }

  /// Splits the text into lines without ever holding more than
  /// [maxStreamLineChars] characters of an unfinished line.
  void _onText(String text) {
    final lines = (_carry + text).replaceAll('\r\n', '\n').split('\n');
    _carry = lines.removeLast();
    for (final line in lines) {
      _onLine(line);
    }
    if (_carry.length > maxStreamLineChars) {
      _fail(
        const StoreUnexpectedResponseException(
          message: 'A line of the stream is too long',
        ),
      );
    }
  }

  void _onLine(String line) {
    if (_closed) return;
    if (line.isEmpty) {
      _dispatch();
      return;
    }
    if (line.length > maxStreamLineChars) {
      _fail(
        const StoreUnexpectedResponseException(
          message: 'A line of the stream is too long',
        ),
      );
      return;
    }
    if (line.startsWith(':')) return; // comment: `: ping`
    final colon = line.indexOf(':');
    final field = colon < 0 ? line : line.substring(0, colon);
    var value = colon < 0 ? '' : line.substring(colon + 1);
    if (value.startsWith(' ')) value = value.substring(1);
    if (field == 'event') {
      _event = value;
    } else if (field == 'data') {
      if (_data.isNotEmpty) _data.write('\n');
      _data.write(value);
      if (_data.length > maxStreamLineChars) {
        _fail(
          const StoreUnexpectedResponseException(
            message: 'An event of the stream is too large',
          ),
        );
      }
    }
  }

  void _dispatch() {
    final event = _event;
    final data = _data.toString();
    _event = '';
    _data.clear();
    try {
      final message = switch (event) {
        'ready' => _ready(data),
        'sync' => StoreStreamSync(last: reqInt(_object(data), 'last')),
        'close' => _closeMessage(data),
        _ => null, // unknown event: ignored
      };
      if (message == null) return;
      _controller.add(message);
      if (message is StoreStreamClose) close();
    } on FormatException catch (e) {
      _fail(
        StoreUnexpectedResponseException(
          message: 'Malformed "$event" event of the stream: ${e.message}',
        ),
      );
    }
  }

  static Json _object(String data) => asJson(jsonDecode(data), 'event data');

  static StoreStreamReady _ready(String data) {
    final json = _object(data);
    return StoreStreamReady(
      last: reqInt(json, 'last'),
      heartbeatSeconds: optInt(json, 'heartbeatSeconds'),
    );
  }

  static StoreStreamClose _closeMessage(String data) {
    // The cloud always sends both fields; if they are missing the connection
    // is closing anyway, so be lenient: `renew` and a short wait.
    final json = _object(data);
    return StoreStreamClose(
      reason: optString(json, 'reason') ?? 'renew',
      retryAfter: Duration(milliseconds: optInt(json, 'retryAfterMs') ?? 1000),
    );
  }

  void _fail(StoreApiException error) {
    if (_closed) return;
    _controller.addError(error);
    close();
  }

  /// Closes the socket and ends [messages]. Idempotent.
  void close() {
    if (_closed) return;
    _closed = true;
    _watchdog?.cancel();
    unawaited(_subscription?.cancel());
    _client.close(force: true);
    unawaited(_controller.close());
  }
}
