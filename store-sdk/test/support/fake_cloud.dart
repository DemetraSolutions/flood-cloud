import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// A request as the fake cloud saw it.
final class Recorded {
  Recorded(this.method, this.uri, this.headers, this.body);

  final String method;
  final Uri uri;
  final Map<String, String> headers;
  final String body;

  String get path => uri.path;
  Map<String, String> get query => uri.queryParameters;
  Object? get json => body.isEmpty ? null : jsonDecode(body);
}

/// One scripted answer.
final class Reply {
  const Reply(this.status, [this.body, this.headers = const {}]);

  final int status;
  final Object? body;
  final Map<String, String> headers;
}

/// Shorthand for an error envelope.
Reply errorReply(
  int status,
  String code, {
  List<Map<String, String>> details = const [],
  Map<String, String> headers = const {},
}) => Reply(
  status,
  {
    'error': {'code': code, 'message': 'text of $code', 'details': details},
  },
  {'x-request-id': 'req-$status', ...headers},
);

typedef Handler =
    FutureOr<void> Function(Recorded request, HttpResponse response);

Future<void> sendReply(HttpResponse response, Reply reply) async {
  response.statusCode = reply.status;
  reply.headers.forEach(response.headers.set);
  final body = reply.body;
  if (body != null) {
    final bytes = utf8.encode(body is String ? body : jsonEncode(body));
    response.headers.contentType = ContentType.json;
    response.headers.contentLength = bytes.length;
    response.add(bytes);
  }
  await response.close();
}

/// An open `text/event-stream` response that the test writes to. It owns the
/// raw socket, so it can also see when the client hangs up.
final class FakeStream {
  FakeStream(this._socket, this.request) {
    _socket.listen(
      (_) {},
      onDone: _peerGone,
      onError: (Object _) => _peerGone(),
    );
  }

  final Socket _socket;
  final Recorded request;
  final Completer<void> _done = Completer<void>();

  /// `true` when the client closed the connection.
  bool closedByClient = false;

  /// Completes when the connection ends, for whoever closed it.
  Future<void> get done => _done.future;

  void _peerGone() {
    if (_done.isCompleted) return;
    closedByClient = true;
    _done.complete();
  }

  Future<void> send(String raw) async {
    _socket.write(raw);
    await _socket.flush();
  }

  Future<void> sendBytes(List<int> bytes) async {
    _socket.add(bytes);
    await _socket.flush();
  }

  Future<void> event(String name, Object data) =>
      send('event: $name\ndata: ${jsonEncode(data)}\n\n');

  Future<void> ready(int last) =>
      event('ready', {'last': last, 'heartbeatSeconds': 15});

  Future<void> sync(int last) => event('sync', {'last': last});

  /// Ends the response normally.
  Future<void> close() async {
    if (_done.isCompleted) return;
    _done.complete();
    try {
      await _socket.close();
    } on Object {
      // already gone
    }
  }

  /// Breaks the connection abruptly.
  Future<void> reset() async {
    if (_done.isCompleted) return;
    _done.complete();
    _socket.destroy();
  }
}

/// A scripted HTTP server on an ephemeral port.
final class FakeCloud {
  FakeCloud._(this._server) {
    _server.listen(_serve);
  }

  static Future<FakeCloud> start() async =>
      FakeCloud._(await HttpServer.bind(InternetAddress.loopbackIPv4, 0));

  final HttpServer _server;
  final Map<String, Handler> _routes = {};
  final List<Recorded> requests = [];
  final List<FakeStream> streams = [];
  final List<Completer<void>> _streamWaiters = [];

  Uri get baseUri => Uri.parse('http://127.0.0.1:${_server.port}');

  /// Requests of [method] and [path] seen so far.
  List<Recorded> seen(String method, String path) =>
      requests.where((r) => r.method == method && r.path == path).toList();

  void route(String method, String path, Handler handler) =>
      _routes['$method $path'] = handler;

  /// Always answers with [reply].
  void reply(String method, String path, Reply reply) =>
      route(method, path, (_, response) => sendReply(response, reply));

  /// Answers with the replies in order, then with [fallback] forever.
  void script(String method, String path, List<Reply> replies, Reply fallback) {
    final queue = List.of(replies);
    route(
      method,
      path,
      (_, response) =>
          sendReply(response, queue.isEmpty ? fallback : queue.removeAt(0)),
    );
  }

  /// Makes `GET .../events/stream` open event streams that the test drives.
  ///
  /// With [hold], the answer waits for it (to test a stop while connecting).
  void streamRoute({Future<void>? hold}) {
    route('GET', '/v1/store-context/events/stream', (request, response) async {
      await hold;
      final socket = await response.detachSocket(writeHeaders: false);
      socket.write(
        'HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\n'
        'cache-control: no-store\r\nconnection: close\r\n\r\n: open\n\n',
      );
      await socket.flush();
      final stream = FakeStream(socket, request);
      streams.add(stream);
      for (final waiter in _streamWaiters.toList()) {
        if (!waiter.isCompleted) waiter.complete();
      }
      await stream.done;
    });
  }

  /// Waits until [count] streams have been opened.
  Future<FakeStream> streamNumber(int count) async {
    while (streams.length < count) {
      final waiter = Completer<void>();
      _streamWaiters.add(waiter);
      await waiter.future.timeout(const Duration(seconds: 10));
    }
    return streams[count - 1];
  }

  Future<void> _serve(HttpRequest request) async {
    final body = await utf8.decodeStream(request);
    final headers = <String, String>{};
    request.headers.forEach((name, values) => headers[name] = values.join(','));
    final recorded = Recorded(request.method, request.uri, headers, body);
    requests.add(recorded);
    final handler = _routes['${request.method} ${request.uri.path}'];
    try {
      if (handler == null) {
        await sendReply(request.response, errorReply(404, 'NOT_FOUND'));
      } else {
        await handler(recorded, request.response);
      }
    } on Object {
      // The test broke the connection on purpose.
    }
  }

  Future<void> close() async {
    for (final stream in streams) {
      await stream.close();
    }
    await _server.close(force: true);
  }
}

/// Polls [condition] until it holds (real time, short steps).
Future<void> waitFor(
  bool Function() condition, {
  Duration timeout = const Duration(seconds: 10),
  String reason = 'condition',
}) async {
  final deadline = DateTime.now().add(timeout);
  while (!condition()) {
    if (DateTime.now().isAfter(deadline)) {
      throw StateError('timed out waiting for $reason');
    }
    await Future<void>.delayed(const Duration(milliseconds: 2));
  }
}
