import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:flood_store_sdk/src/reference/cli.dart';
import 'package:flood_store_sdk/src/reference/reference_store.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';
import 'support/register.dart';

const a = '6571a4f3c2b8e90012ab34a1';
const b = '6571a4f3c2b8e90012ab34b2';
const c = '6571a4f3c2b8e90012ab34c3';

StoreEvent event(
  int seq,
  String id, {
  String type = 'order.created',
  bool canceled = false,
  Object? current = _same,
  String kind = 'order',
}) => StoreEvent.fromJson(
  eventJson(
    seq,
    type: type,
    id: id,
    kind: kind,
    current: identical(current, _same)
        ? orderJson(id: id, canceled: canceled)
        : current,
  ),
);

const Object _same = Object();

Stream<IntegrationOrder> noOrders() => const Stream.empty();

void main() {
  late Directory dir;

  setUp(() => dir = Directory.systemTemp.createTempSync('flood_sdk_test_'));
  tearDown(() => dir.deleteSync(recursive: true));

  String path(String name) => '${dir.path}/$name';

  group('ReferenceStore', () {
    test('starts empty', () async {
      final store = await ReferenceStore.open(
        path: path('state.json'),
        openOrders: noOrders,
      );
      expect(await store.cursor(), isNull);
      expect(store.orders, isEmpty);
      expect(store.effects, isEmpty);
    });

    test(
      'apply saves orders, cursor and the effect in one atomic write',
      () async {
        final file = path('state.json');
        final store = await ReferenceStore.open(
          path: file,
          openOrders: noOrders,
        );
        await store.apply([
          event(1, a),
          event(2, b, canceled: true),
          event(3, a, type: 'order.canceled'),
        ], 3);
        expect(await store.cursor(), 3);
        expect(store.effects, {
          'print:$a': false,
        }, reason: 'one effect per order; none for a canceled one');
        expect(store.orders.keys, containsAll([a, b]));
        expect(store.orders[b]!['canceled'], isTrue);
        expect(
          File('$file.tmp').existsSync(),
          isFalse,
          reason: 'the temporary file was renamed',
        );
        final onDisk =
            jsonDecode(File(file).readAsStringSync()) as Map<String, Object?>;
        expect(onDisk['cursor'], 3);
        expect(
          jsonEncode(onDisk),
          isNot(contains('Mario')),
          reason: 'no customer data in the state',
        );
      },
    );

    test(
      'an order canceled by status is not queued; a repeated order is queued once',
      () async {
        final store = await ReferenceStore.open(
          path: path('state.json'),
          openOrders: noOrders,
        );
        await store.apply([
          StoreEvent.fromJson(
            eventJson(
              1,
              id: a,
              current: orderJson(id: a, status: 'canceled'),
            ),
          ),
          event(2, b),
        ], 2);
        await store.apply([event(3, b)], 3);
        expect(store.effects.keys, ['print:$b']);
        expect(store.orders[a]!['canceled'], isTrue);
      },
    );

    test(
      'a resource that no longer exists is removed; other kinds are not stored',
      () async {
        final store = await ReferenceStore.open(
          path: path('state.json'),
          openOrders: noOrders,
        );
        await store.apply([
          event(1, a),
          event(
            2,
            c,
            kind: 'tableReservation',
            type: 'tableReservation.created',
          ),
        ], 2);
        expect(store.orders.keys, [a]);
        await store.apply([event(3, a, current: null)], 3);
        expect(store.orders, isEmpty);
        expect(store.effects.keys, [
          'print:$a',
        ], reason: 'the effect already queued stays');
      },
    );

    test('a state file is read back, tolerating odd entries', () async {
      final file = path('state.json');
      File(file).writeAsStringSync(
        jsonEncode({
          'cursor': 9,
          'orders': {
            a: {'status': 'pending'},
            'bad': 'text',
          },
          'effects': [
            {'key': 'print:$a', 'done': true},
            {'key': 'print:$b'},
            {'done': true},
          ],
        }),
      );
      final store = await ReferenceStore.open(path: file, openOrders: noOrders);
      expect(await store.cursor(), 9);
      expect(store.orders.keys, [a]);
      expect(store.effects, {'print:$a': true, 'print:$b': false});
      File(file).writeAsStringSync('{}');
      final empty = await ReferenceStore.open(path: file, openOrders: noOrders);
      expect(await empty.cursor(), isNull);
      File(file).writeAsStringSync('[]');
      await expectLater(
        ReferenceStore.open(path: file, openOrders: noOrders),
        throwsFormatException,
      );
    });

    test(
      'resync replaces the orders and saves last, without queueing effects',
      () async {
        final store = await ReferenceStore.open(
          path: path('state.json'),
          openOrders: () => Stream.fromIterable([
            IntegrationOrder.fromJson(orderJson(id: a)),
            IntegrationOrder.fromJson(orderJson(id: b)),
          ]),
        );
        await store.apply([event(1, c)], 1);
        await store.resync(40);
        expect(await store.cursor(), 40);
        expect(store.orders.keys, [a, b]);
        expect(store.effects.keys, [
          'print:$c',
        ], reason: 'taken in charge: nothing new to print');
      },
    );

    test('resync queues the print of the orders not yet worked only', () async {
      IntegrationOrder order(String id, Map<String, Object?> extra) =>
          IntegrationOrder.fromJson({...orderJson(id: id), ...extra});
      const ids = [
        'a1',
        'canceled',
        'providerTaken',
        'publicOpen',
        'publicTaken',
        'known',
      ];
      final store = await ReferenceStore.open(
        path: path('state.json'),
        openOrders: () => Stream.fromIterable([
          order(ids[0], {'origin': null, 'received': false}),
          order(ids[1], {'origin': null, 'canceled': true}),
          order(ids[2], {'origin': null, 'received': true}),
          order(ids[3], {'origin': 'public', 'receivedAt': null}),
          order(ids[4], {
            'origin': 'public',
            'receivedAt': '2026-12-14T10:00:00.000Z',
          }),
          order(ids[5], {'origin': null, 'received': false}),
        ]),
      );
      await store.apply([event(1, 'known')], 1);
      await store.resync(9);
      expect(store.effects.keys, [
        'print:known',
        'print:a1',
        'print:publicOpen',
      ]);
    });

    test(
      'a failed write leaves no temporary file and keeps the state',
      () async {
        final target = path('state.json');
        Directory(target).createSync();
        final store = await ReferenceStore.open(
          path: target,
          openOrders: noOrders,
        );
        await expectLater(
          store.apply([event(1, a)], 1),
          throwsA(isA<FileSystemException>()),
        );
        expect(await store.cursor(), isNull);
        expect(dir.listSync().map((e) => e.path.split('/').last), [
          'state.json',
        ]);
      },
    );

    test('a resync whose reading fails changes nothing', () async {
      final store = await ReferenceStore.open(
        path: path('state.json'),
        openOrders: () => Stream.error(StateError('network')),
      );
      await store.apply([event(1, a)], 1);
      await expectLater(store.resync(7), throwsStateError);
      expect(await store.cursor(), 1);
      expect(store.orders.keys, [a]);
    });

    test(
      'runNextEffect performs the oldest effect and marks it done',
      () async {
        final store = await ReferenceStore.open(
          path: path('state.json'),
          openOrders: noOrders,
        );
        expect(
          await store.runNextEffect((_) async => fail('nothing to do')),
          isFalse,
        );
        await store.apply([event(1, a), event(2, b)], 2);
        final done = <String>[];
        expect(await store.runNextEffect((key) async => done.add(key)), isTrue);
        expect(done, ['print:$a']);
        expect(store.effects, {'print:$a': true, 'print:$b': false});
        await expectLater(
          store.runNextEffect((_) async => throw StateError('printer')),
          throwsStateError,
        );
        expect(
          store.effects['print:$b'],
          isFalse,
          reason: 'a failed effect stays queued',
        );
      },
    );

    test(
      'writes are serialised and a failed write does not block the next',
      () async {
        final store = await ReferenceStore.open(
          path: '${dir.path}/missing/state.json',
          openOrders: noOrders,
        );
        await expectLater(
          store.apply([event(1, a)], 1),
          throwsA(isA<FileSystemException>()),
        );
        expect(await store.cursor(), isNull, reason: 'memory follows the file');
        Directory('${dir.path}/missing').createSync();
        await Future.wait([
          store.apply([event(1, a)], 1),
          store.apply([event(2, b)], 2),
        ]);
        expect(await store.cursor(), 2);
        expect(store.effects.keys, ['print:$a', 'print:$b']);
      },
    );
  });

  group('EffectsLog and EffectsWorker', () {
    test('appends one line per key and never twice', () async {
      final file = path('effects.log');
      final log = await EffectsLog.open(file);
      await log.appendOnce('print:$a');
      await log.appendOnce('print:$a');
      await log.appendOnce('print:$b');
      expect(File(file).readAsLinesSync(), [
        '{"key":"print:$a"}',
        '{"key":"print:$b"}',
      ]);
      final again = await EffectsLog.open(file);
      await again.appendOnce('print:$a');
      await again.appendOnce('print:$c');
      expect(File(file).readAsLinesSync(), hasLength(3));
    });

    test('a half written last line is kept apart from the next one', () async {
      final file = path('effects.log');
      File(file).writeAsStringSync('{"key":"print:$a"}\nnot json\n{"key":"pri');
      final log = await EffectsLog.open(file);
      await log.appendOnce('print:$a');
      await log.appendOnce('print:$b');
      final lines = File(file).readAsLinesSync();
      expect(lines.last, '{"key":"print:$b"}');
      expect(lines.where((l) => l == '{"key":"print:$a"}'), hasLength(1));
      File(file).writeAsStringSync('{"other":1}\n');
      final unkeyed = await EffectsLog.open(file);
      await unkeyed.appendOnce('print:$a');
      expect(File(file).readAsLinesSync(), hasLength(2));
    });

    test(
      'the worker drains the queue, merges kicks and reports failures',
      () async {
        final store = await ReferenceStore.open(
          path: path('state.json'),
          openOrders: noOrders,
        );
        final log = await EffectsLog.open(path('effects.log'));
        final errors = <Object>[];
        final worker = EffectsWorker(
          store: store,
          log: log,
          onError: (e, _) => errors.add(e),
        );
        await worker.stop();
        await store.apply([event(1, a), event(2, b)], 2);
        worker
          ..kick()
          ..kick()
          ..kick();
        await worker.stop();
        expect(store.effects.values, [true, true]);
        expect(File(path('effects.log')).readAsLinesSync(), hasLength(2));
        expect(errors, isEmpty);

        final broken = await EffectsLog.open('${dir.path}/nowhere/effects.log');
        final failing = EffectsWorker(
          store: store,
          log: broken,
          onError: (e, _) => errors.add(e),
        );
        await store.apply([event(3, c)], 3);
        failing.kick();
        await failing.stop();
        expect(errors.single, isA<FileSystemException>());
        expect(store.effects['print:$c'], isFalse);
      },
    );
  });

  group('StateLock', () {
    test('a second lock on the same file in this process is refused', () async {
      final lock = await StateLock.acquire(path('s.lock'));
      await expectLater(
        StateLock.acquire(path('s.lock')),
        throwsA(isA<StateLockedException>()),
      );
      expect(
        const StateLockedException().toString(),
        isNot(contains(dir.path)),
      );
      await lock.release();
      await (await StateLock.acquire(path('s.lock'))).release();
    });

    test('a lock held by another process is refused', () async {
      final holder = await Process.start(Platform.resolvedExecutable, [
        'test/support/lock_holder.dart',
        path('s.lock'),
      ]);
      addTearDown(() async {
        await holder.stdin.close();
        await holder.exitCode;
      });
      await holder.stdout
          .transform(utf8.decoder)
          .firstWhere((t) => t.contains('locked'));
      await expectLater(
        StateLock.acquire(path('s.lock')),
        throwsA(isA<StateLockedException>()),
      );
      // A refused attempt leaves the path free for the next one.
      await holder.stdin.close();
      await holder.exitCode;
      await (await StateLock.acquire(path('s.lock'))).release();
    });
  });

  group('runConsumerCli', () {
    late FakeCloud cloud;
    late Register register;
    late Completer<void> stop;
    late List<Map<String, Object?>> logs;
    late List<String> errors;

    setUp(() async {
      cloud = await FakeCloud.start()
        ..streamRoute();
      register = Register()..install(cloud);
      cloud.reply(
        'GET',
        '/v1/store-context/integration-orders',
        Reply(200, envelope(<Object?>[], page: {'limit': 100, 'next': null})),
      );
      stop = Completer<void>();
      logs = [];
      errors = [];
      File(path('key')).writeAsStringSync('$secretKey\n');
    });

    tearDown(() async => cloud.close());

    Future<int> run({String? effects, String? keyFile}) => runConsumerCli(
      [
        '--base-url',
        cloud.baseUri.toString(),
        '--key-file',
        keyFile ?? path('key'),
        '--state',
        path('state.json'),
        '--effects',
        effects ?? path('effects.log'),
      ],
      stopSignal: stop.future,
      out: (line) => logs.add(jsonDecode(line) as Map<String, Object?>),
      err: errors.add,
    );

    List<String> effectLines() => File(path('effects.log')).existsSync()
        ? File(path('effects.log')).readAsLinesSync()
        : [];

    test(
      'reads orders, prints each once, logs without secrets, stops cleanly',
      () async {
        final exit = run();
        final stream = await cloud.streamNumber(1);
        await stream.ready(0);
        await waitFor(() => register.acknowledged == 0, reason: 'first ack');
        register.addOrder(a);
        register.addOrder(
          b,
          type: 'order.canceled',
        ); // canceled before being read
        register.addOrder(c);
        await stream.sync(3);
        await waitFor(() => effectLines().length == 2, reason: 'two prints');
        await waitFor(
          () => logs.any((l) => l['msg'] == 'acknowledged' && l['seq'] == 3),
          reason: 'ack logged',
        );
        stop.complete();
        expect(await exit, 0);
        expect(effectLines(), ['{"key":"print:$a"}', '{"key":"print:$c"}']);
        final messages = logs.map((l) => l['msg']).toList();
        expect(messages.first, 'started');
        expect(messages.last, 'stopped');
        expect(
          messages,
          containsAll(['connected', 'applied', 'acknowledged', 'disconnected']),
        );
        expect(
          jsonEncode(logs),
          allOf(
            isNot(contains(secretKey)),
            isNot(contains('Mario')),
            isNot(contains('example.com')),
          ),
        );
        final state =
            jsonDecode(File(path('state.json')).readAsStringSync())
                as Map<String, Object?>;
        expect(state['cursor'], 3);
        expect(errors, isEmpty);
      },
    );

    test('a restart does not print again what was already printed', () async {
      var exit = run();
      var stream = await cloud.streamNumber(1);
      await stream.ready(0);
      await waitFor(() => register.acknowledged == 0, reason: 'first ack');
      register.addOrder(a);
      await stream.sync(1);
      await waitFor(() => effectLines().length == 1, reason: 'first print');
      await waitFor(() => register.acknowledged == 1, reason: 'ack');
      stop.complete();
      expect(await exit, 0);

      stop = Completer<void>();
      register.addOrder(b); // arrives while the server is down
      exit = run();
      stream = await cloud.streamNumber(2);
      await stream.ready(2);
      await waitFor(() => effectLines().length == 2, reason: 'second print');
      stop.complete();
      expect(await exit, 0);
      expect(effectLines(), ['{"key":"print:$a"}', '{"key":"print:$b"}']);
    });

    test('a lost key (401) ends with exit code 1 and a fatal line', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events/stream',
        errorReply(401, 'UNAUTHENTICATED'),
      );
      expect(await run(), 1);
      final fatal = logs.firstWhere((l) => l['msg'] == 'fatal');
      expect(fatal['status'], 401);
      expect(fatal['requestId'], 'req-401');
      expect(logs.last['msg'], 'stopped');
    });

    test(
      'a key file that is not a store key is fatal, nothing is sent',
      () async {
        File(path('bad')).writeAsStringSync('not-a-key');
        expect(await run(keyFile: path('bad')), 1);
        expect(logs.firstWhere((l) => l['msg'] == 'fatal')['msg'], 'fatal');
        expect(cloud.requests, isEmpty);
      },
    );

    test('a second instance on the same state exits with 3', () async {
      final lock = await StateLock.acquire(path('state.json.lock'));
      expect(await run(), 3);
      expect(errors.single, contains('another instance'));
      expect(logs, isEmpty);
      await lock.release();
    });

    test('errors are logged with status and request id only', () async {
      cloud.reply(
        'GET',
        '/v1/store-context/events/position',
        errorReply(500, 'INTERNAL'),
      );
      final exit = run();
      await waitFor(
        () => logs.any((l) => l['msg'] == 'error' && l['status'] == 500),
        reason: 'logged error',
      );
      final error = logs.firstWhere((l) => l['msg'] == 'error');
      expect(error.keys.toSet(), {'msg', 'status', 'code', 'requestId'});
      expect(error['requestId'], 'req-500');
      stop.complete();
      expect(await exit, 0);
    });

    test('errors that are not API errors only show their type', () async {
      final exit = run(keyFile: path('missing-key'));
      await waitFor(
        () => logs.any((l) => l['msg'] == 'error'),
        reason: 'logged error',
      );
      final error = logs.firstWhere((l) => l['msg'] == 'error');
      expect(error['type'], isNotEmpty);
      expect(error.containsKey('status'), isFalse);
      stop.complete();
      expect(await exit, 0);
    });

    test('a print that fails is logged and stays queued', () async {
      final exit = run(effects: '${dir.path}/nowhere/effects.log');
      final stream = await cloud.streamNumber(1);
      await stream.ready(0);
      await waitFor(() => register.acknowledged == 0, reason: 'first ack');
      register.addOrder(a);
      await stream.sync(1);
      await waitFor(
        () => logs.any(
          (l) => l['msg'] == 'error' && l['type'] == 'PathNotFoundException',
        ),
        reason: 'print error',
      );
      stop.complete();
      expect(await exit, 0);
      final state =
          jsonDecode(File(path('state.json')).readAsStringSync())
              as Map<String, Object?>;
      expect((state['effects']! as List<Object?>).single, {
        'key': 'print:$a',
        'done': false,
      });
    });

    test('wrong arguments print the usage and exit with 2', () async {
      for (final args in <List<String>>[
        [],
        ['--base-url', 'x'],
        ['--nope', 'x', '--key-file', 'k', '--state', 's', '--effects', 'e'],
        ['--base-url', 'x', '--key-file', 'k', '--state', 's', '--effects'],
        ['base-url', 'x'],
      ]) {
        errors.clear();
        expect(
          await runConsumerCli(
            args,
            stopSignal: stop.future,
            out: (_) {},
            err: errors.add,
          ),
          2,
          reason: '$args',
        );
        expect(errors.single, startsWith('usage:'));
      }
    });
  });
}
