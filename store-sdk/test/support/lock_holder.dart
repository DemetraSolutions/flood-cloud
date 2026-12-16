/// Helper process of the tests: takes the lock of the file in its argument,
/// prints `locked` and holds it until its input ends.
library;

import 'dart:io';

import 'package:flood_store_sdk/src/reference/reference_store.dart';

Future<void> main(List<String> args) async {
  final lock = await StateLock.acquire(args.single);
  stdout.writeln('locked');
  await stdin.drain<void>();
  await lock.release();
}
