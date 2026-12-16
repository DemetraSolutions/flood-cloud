import 'package:flood_store_sdk/flood_store_sdk.dart';
import 'package:test/test.dart';

import 'support/fake_cloud.dart';
import 'support/fixtures.dart';

void main() {
  test('the system scheduler runs a timer that can be cancelled', () async {
    const scheduler = SystemStoreScheduler();
    expect(
      scheduler.now().difference(DateTime.now()).inSeconds.abs(),
      lessThan(2),
    );
    var fired = 0;
    scheduler.schedule(const Duration(milliseconds: 10), () => fired++);
    scheduler
        .schedule(const Duration(milliseconds: 10), () => fired += 10)
        .cancel();
    await Future<void>.delayed(const Duration(milliseconds: 80));
    expect(fired, 1);
  });

  test('an error detail prints its field and issue', () {
    expect(
      const StoreErrorDetail(field: 'after', issue: 'unknown').toString(),
      contains('after'),
    );
    final detail = StoreErrorDetail.fromJson({'field': 3, 'issue': null});
    expect(detail.field, isNull);
    expect(detail.issue, isNull);
  });

  test(
    'a consumer without an injected random or scheduler can be created and stopped',
    () async {
      final cloud = await FakeCloud.start();
      final client = StoreClient(
        baseUri: cloud.baseUri,
        keyProvider: () async => secretKey,
      );
      final consumer = StoreEventConsumer(client: client, sink: _NoSink());
      expect(consumer.state.running, isFalse);
      await consumer.stop();
      client.close();
      await cloud.close();
    },
  );
}

final class _NoSink implements StoreEventSink {
  @override
  Future<int?> cursor() async => 0;

  @override
  Future<void> apply(List<StoreEvent> events, int cursor) async {}

  @override
  Future<void> resync(int last) async {}
}
