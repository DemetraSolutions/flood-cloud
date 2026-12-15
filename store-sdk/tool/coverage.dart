/// Runs the tests with coverage and fails unless every executable line of
/// `lib/` is hit (100%).
///
///     dart run tool/coverage.dart
library;

import 'dart:io';

Future<void> main() async {
  final run = await Process.start(Platform.resolvedExecutable, [
    'run',
    'coverage:test_with_coverage',
    '--scope-output',
    'flood_store_sdk',
  ], mode: ProcessStartMode.inheritStdio);
  final code = await run.exitCode;
  if (code != 0) {
    stderr.writeln('The tests failed (exit code $code).');
    exit(code);
  }

  final lcov = File('coverage/lcov.info');
  if (!lcov.existsSync()) {
    stderr.writeln('coverage/lcov.info was not produced.');
    exit(1);
  }

  final measured = <String>{};
  final missing = <String>[];
  var found = 0;
  var hit = 0;
  String? file;
  for (final line in lcov.readAsLinesSync()) {
    if (line.startsWith('SF:')) {
      file = line.substring(3);
      if (file.contains('/lib/') || file.startsWith('lib/')) {
        measured.add(file.substring(file.indexOf('lib/')));
      }
    } else if (line.startsWith('DA:') &&
        file != null &&
        file.contains('lib/')) {
      final parts = line.substring(3).split(',');
      found++;
      if (int.parse(parts[1]) > 0) {
        hit++;
      } else {
        missing.add('$file:${parts[0]}');
      }
    }
  }

  // A file that no test loads is not in the report: it counts as uncovered.
  final unloaded = [
    for (final entity in Directory('lib').listSync(recursive: true))
      if (entity is File &&
          entity.path.endsWith('.dart') &&
          !measured.contains(entity.path) &&
          entity.readAsStringSync().contains(
            RegExp(r'^(?!export)', multiLine: true),
          ) &&
          !_onlyExports(entity))
        entity.path,
  ];

  stdout.writeln('Lines of lib/: $hit of $found hit.');
  if (missing.isNotEmpty || unloaded.isNotEmpty) {
    for (final line in missing) {
      stderr.writeln('not covered: $line');
    }
    for (final path in unloaded) {
      stderr.writeln('never loaded by a test: $path');
    }
    exit(1);
  }
  stdout.writeln('Coverage 100%.');
}

/// A library file made only of comments, `library` and `export` lines has no
/// executable line.
bool _onlyExports(File file) => file.readAsLinesSync().every((line) {
  final text = line.trim();
  return text.isEmpty ||
      text.startsWith('//') ||
      text.startsWith('library') ||
      text.startsWith('export');
});
