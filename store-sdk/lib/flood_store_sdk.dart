/// Dart library of the Flood Cloud point-of-sale server.
///
/// It implements the contract of `doc/Store-API.md`: [StoreClient] for the
/// calls with the store key, [StoreEventStream] for the real-time notice and
/// [StoreEventConsumer] for the ten rules of the events register.
library;

export 'src/cash_desk.dart';
export 'src/catalog.dart';
export 'src/client.dart';
export 'src/configuration.dart';
export 'src/consumer.dart';
export 'src/credit_notes.dart';
export 'src/customers.dart';
export 'src/errors.dart';
export 'src/events_stream.dart';
export 'src/gs1.dart';
export 'src/json.dart' show Json;
export 'src/models.dart';
export 'src/orders.dart';
export 'src/reservations.dart';
export 'src/sales.dart';
export 'src/scheduler.dart';
export 'src/table_payments.dart';
export 'src/table_qr.dart';
export 'src/table_states.dart';
export 'src/table_states_sync.dart';
export 'src/tracking.dart';
export 'src/warehouse.dart';
