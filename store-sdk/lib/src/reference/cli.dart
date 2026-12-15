/// Command line of the example consumer (`example/consumer.dart`).
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import '../client.dart';
import '../consumer.dart';
import '../errors.dart';
import 'reference_store.dart';

const _usage =
    'usage: dart run example/consumer.dart --base-url <url> --key-file <path> '
    '--state <path> --effects <path>';

/// Runs the example: reads the events of the store with a [StoreEventConsumer]
/// on a [ReferenceStore] and performs the queued prints.
///
/// Arguments: `--base-url`, `--key-file` (the store key is read from this file
/// at every request, never from the command line), `--state` (JSON state) and
/// `--effects` (one `{"key":"print:<orderId>"}` line per print).
///
/// Writes JSON lines to [out] and the usage message to [err]. The lines are
/// `started`, `connected`, `disconnected`, `applied`, `acknowledged`, `error`,
/// `fatal` and `stopped`: never the key, never customer data. Returns when [stopSignal] completes (exit code 0), when
/// the key is lost with `401` or is not a valid key (1), when the arguments are
/// wrong (2) or when another instance already uses the same state (3).
///
/// The state, effects and lock files are created with the permissions that the
/// process `umask` gives: run it with `umask 077` so that only its user can
/// read them. Directory entries are not fsynced (see `ReferenceStore`).
Future<int> runConsumerCli(
  List<String> args, {
  required Future<void> stopSignal,
  required void Function(String line) out,
  required void Function(String line) err,
}) async {
  void log(Map<String, Object?> entry) => out(jsonEncode(entry));

  final options = _parse(args);
  if (options == null) {
    err(_usage);
    return 2;
  }
  final StateLock lock;
  try {
    lock = await StateLock.acquire('${options['state']}.lock');
  } on StateLockedException {
    err('another instance is already using this state: stop it first');
    return 3;
  }
  final keyFile = File(options['key-file']!);
  final client = StoreClient(
    baseUri: Uri.parse(options['base-url']!),
    keyProvider: () async => (await keyFile.readAsString()).trim(),
  );
  final fatal = Completer<void>();
  late final EffectsWorker worker;
  final store = await ReferenceStore.open(
    path: options['state']!,
    openOrders: () => client.integrationOrders(open: true),
  );
  final effects = await EffectsLog.open(options['effects']!);
  worker = EffectsWorker(
    store: store,
    log: effects,
    onError: (error, _) => log(_describe(error)),
  );
  final consumer = StoreEventConsumer(
    client: client,
    sink: store,
    onConnected: () => log({'msg': 'connected'}),
    onDisconnected: (reason) => log({'msg': 'disconnected', 'reason': reason}),
    onApplied: (cursor) {
      log({'msg': 'applied', 'cursor': cursor});
      worker.kick();
    },
    onAcknowledged: (seq) => log({'msg': 'acknowledged', 'seq': seq}),
    onError: (error, _) => log(_describe(error)),
    onStateChanged: (state) {
      if (state.fatal != null && !fatal.isCompleted) {
        log({'msg': 'fatal', ..._describe(state.fatal!)..remove('msg')});
        fatal.complete();
      }
    },
  );
  log({'msg': 'started'});
  consumer.start();
  worker.kick(); // effects left by a previous run
  await Future.any([stopSignal, fatal.future]);
  await consumer.stop();
  await worker.stop();
  client.close();
  await lock.release();
  log({'msg': 'stopped'});
  return fatal.isCompleted ? 1 : 0;
}

Map<String, Object?> _describe(Object error) => switch (error) {
  StoreApiException() => {
    'msg': 'error',
    'status': error.statusCode,
    'code': error.code,
    'requestId': error.requestId,
  },
  // Only the type: the text of other errors could carry paths or data.
  _ => {'msg': 'error', 'type': error.runtimeType.toString()},
};

Map<String, String>? _parse(List<String> args) {
  const names = {'base-url', 'key-file', 'state', 'effects'};
  final options = <String, String>{};
  for (var i = 0; i < args.length; i += 2) {
    final name = args[i].startsWith('--') ? args[i].substring(2) : '';
    if (!names.contains(name) || i + 1 >= args.length) return null;
    options[name] = args[i + 1];
  }
  return names.every(options.containsKey) ? options : null;
}
