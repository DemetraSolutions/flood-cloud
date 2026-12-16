/// Example of a point-of-sale server that reads the events of the store.
///
///     dart run example/consumer.dart --base-url <url> --key-file <path> \
///         --state <path> --effects <path>
///
/// The store key is read from `--key-file` (a real server keeps it in the
/// keystore of the operating system). Orders and the cursor are kept in the
/// `--state` JSON file; every new order queues a print that is performed once
/// and written as a line to the `--effects` file. SIGINT and SIGTERM stop it
/// cleanly.
library;

import 'dart:async';
import 'dart:io';

import 'package:flood_store_sdk/src/reference/cli.dart';

Future<void> main(List<String> args) async {
  final stop = Completer<void>();
  for (final signal in [ProcessSignal.sigint, ProcessSignal.sigterm]) {
    signal.watch().listen((_) {
      if (!stop.isCompleted) stop.complete();
    });
  }
  exit(
    await runConsumerCli(
      args,
      stopSignal: stop.future,
      out: stdout.writeln,
      err: stderr.writeln,
    ),
  );
}
