part of 'client.dart';

/// The credit notes calls of the store (`doc/Store-API.md` §4.13), reached as
/// `client.creditNotes`.
///
/// The store makes the **credit note of an invoice of its own point of sale**,
/// total or partial (the return of an invoice), and reads that invoice to
/// choose the lines. Nothing else about documents is open to the key: no other
/// type of document, no free credit note, and an invoice of another point of
/// sale does not exist ([StoreNotFoundException]). The space is named after the
/// credit notes, not "documents", because that is all it can do.
///
/// **The flow.** A sale of type `invoice` carries the `documentId` of its
/// invoice ([StoreSaleInvoice.documentId]): [getInvoice] gives its lines with
/// what was already taken back, [StoreInvoiceForCredit.creditLinesFor] chooses
/// and checks the lines, [createCreditNote] makes the note. Without
/// `creditLines` the note is **total** and equal to the invoice to the cent.
///
/// **Idempotency is the natural key** `timestampId` (no `Idempotency-Key`): the
/// same request sent again, even days later, never makes a second note and
/// answers `created: false` (`200`) with the first one. The same `timestampId`
/// with a **different** body is [StoreConflictException.isTimestampIdReused]
/// (`409`) and nothing is made: a bug of the application. Keep the body in the
/// outbox and send it again as it is, **the same `date` included**: a till
/// that sends no `date` lets the server fill in the day, and that repeats
/// safely too.
///
/// **Operator.** Creating needs the operator at the till (`operatorId`, sent in
/// `X-Operator-Id`) with the write permission of the documents (`documents.w`):
/// [StoreOperatorNotAllowedException] otherwise, for any reason; do not retry.
/// Reading an invoice needs only the store key.
///
/// **Never retried** by the library. At most 600 writes a minute per key
/// ([StoreRateLimitedException]: wait `retryAfter` and send the same request
/// again). An invoice whose electronic file has errors while the company sends
/// through a hub is [StoreValidationException] (one detail for each field and
/// code of the rule) and **nothing** is created nor a number consumed: show the
/// error; never change the `timestampId` to force it.
///
/// **Personal data.** Invoices and credit notes carry customers, product names,
/// notes and amounts: the library puts none in an error message or `toString`.
final class StoreCreditNotes {
  StoreCreditNotes._(this._client);

  final StoreClient _client;

  /// Most lines of the selection and highest line position plus one.
  static const _maxLines = 500;

  /// Largest quantity of a line, either sign.
  static const _maxQuantity = 1000000;

  /// Most characters of the note.
  static const _maxNotes = 200;

  /// Most characters of the sectional.
  static const _maxSectional = 50;

  /// Reads an invoice of the point of sale with its lines and what its credit
  /// notes took back (§4.13).
  ///
  /// [documentId] is the `documentId` of the invoice of a sale. A
  /// [StoreNotFoundException] when it is unknown, of another point of sale or
  /// group, or not an invoice. A response for another document throws
  /// [StoreUnexpectedResponseException].
  Future<StoreInvoiceForCredit> getInvoice(String documentId) async {
    final id = StoreCatalog._id(documentId, 'documentId');
    final response = await _client._get(['store-context', 'invoices', id]);
    final invoice = _client._data(response, StoreInvoiceForCredit.fromJson);
    if (invoice.id.toLowerCase() != id.toLowerCase()) {
      throw StoreUnexpectedResponseException(
        message: 'The response is not for the invoice asked',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    return invoice;
  }

  /// Makes the credit note of an invoice of the point of sale (§4.13).
  ///
  /// - [timestampId] is the key of the request: 1 to 64 characters of
  ///   `A-Z a-z 0-9 . _ : -`, not made only of dots. It belongs to the point
  ///   of sale. **Repeat the call with the same value and the same body after
  ///   any lost answer.**
  /// - [fromDocumentId] is the invoice (24 hexadecimal characters).
  /// - [operatorId] is the user at the till (24 hexadecimal characters) with
  ///   the `documents` write permission.
  /// - [creditLines] are the lines to take back; absent, the note is **total**.
  ///   Each has an index from 0 to 499 (once), and a quantity that is not zero,
  ///   finite and at most 1,000,000 in absolute value; at most 500 lines. The
  ///   sign and the limit against the invoice are judged by the cloud
  ///   (`creditLines.N.qt` / `exceedsInvoiced`, `creditLines.N.index` /
  ///   `incorrect`, [StoreValidationException]): the library does not read the
  ///   invoice on its own. Use [StoreInvoiceForCredit.creditLinesFor].
  /// - [date] is the date of the note, sent in UTC at the millisecond; absent,
  ///   the server uses its day. Outside the window of the dates of the invoices
  ///   it is `422` (`date` / `outOfRange`).
  /// - [notes] (trimmed, 1 to 200 UTF-16 code units, no control or hidden
  ///   characters; tab and line breaks are fine) replaces the default
  ///   reference to the invoice; [prefixSuffix] (1 to 50 UTF-16 code units) is one of
  ///   the sectionals of the company (the point of sale's when absent);
  ///   [loadStock] `false` does not put the goods back into the warehouse.
  ///
  /// The window of years of [date] (2000 to 2100 and the invoice window) and
  /// the decimals of a quantity (at most 6) are **judged by the cloud**
  /// ([StoreValidationException]), not here.
  ///
  /// **Uncertain outcome.** After a network error or timeout, a `5xx`, a `429`
  /// or a [StoreUnexpectedResponseException] (for example a `201` with an
  /// unreadable body) the note may exist: send the **identical** request with
  /// the **same** [timestampId] again, or park it. **Never** make a new
  /// [timestampId]: it would be a second fiscal credit note.
  ///
  /// Values that do not have the shape above throw [ArgumentError] naming the
  /// parameter, never its value, and **nothing is sent** (the body cannot
  /// reach the 64 KiB limit of the cloud with these limits). `total incorrect` (the total of the note is not above zero), the
  /// anomalies of the electronic invoice and the rest come from the cloud as
  /// [StoreValidationException].
  ///
  /// Returns [StoreCreditNoteResult]: `created` for `201`, `existed` for `200`.
  /// [StoreNotFoundException] for an invoice that is not of this point of sale.
  Future<StoreCreditNoteResult> createCreditNote({
    required String timestampId,
    required String fromDocumentId,
    required String operatorId,
    List<StoreCreditLine>? creditLines,
    DateTime? date,
    String? notes,
    String? prefixSuffix,
    bool? loadStock,
  }) async {
    if (!StoreSales._validKey(timestampId)) {
      throw ArgumentError.value(
        'timestampId',
        'timestampId',
        'must have 1 to 64 characters of A-Z a-z 0-9 . _ : -, not only dots',
      );
    }
    final invoiceId = StoreCatalog._id(fromDocumentId, 'fromDocumentId');
    final headers = StoreCatalog._headers(operatorId);
    final body = <String, Object?>{
      'timestampId': timestampId,
      'fromDocumentId': invoiceId,
      'creditLines': ?_lines(creditLines),
      'date': ?isoMillisOrNull(date),
      'notes': ?_note(notes),
      'prefixSuffix': ?_sectional(prefixSuffix),
      'loadStock': ?loadStock,
    };
    final response = await _client._send(
      'POST',
      _client._url(['store-context', 'credit-notes']),
      body: body,
      headers: headers,
    );
    if (response.statusCode != 200 && response.statusCode != 201) {
      throw StoreUnexpectedResponseException(
        message: 'Unexpected status ${response.statusCode}',
        statusCode: response.statusCode,
        requestId: response.requestId,
      );
    }
    return StoreCreditNoteResult(
      created: response.statusCode == 201,
      creditNote: _client._data(response, StoreCreditNote.fromJson),
    );
  }

  // --------------------------------------------------------------- internals

  static List<Json>? _lines(List<StoreCreditLine>? lines) {
    if (lines == null) return null;
    if (lines.isEmpty || lines.length > _maxLines) {
      throw ArgumentError.value(
        'creditLines',
        'creditLines',
        'must have 1 to $_maxLines lines (leave it out for a total note)',
      );
    }
    final seen = <int>{};
    for (final line in lines) {
      if (line.index < 0 || line.index >= _maxLines || !seen.add(line.index)) {
        throw ArgumentError.value(
          'creditLines',
          'creditLines',
          'must name each line once, with an index from 0 to ${_maxLines - 1}',
        );
      }
      if (!line.qt.isFinite ||
          line.qt.abs() < 1e-6 ||
          line.qt.abs() > _maxQuantity) {
        throw ArgumentError.value(
          'creditLines',
          'creditLines',
          'must have a quantity that is not zero, finite and at most '
              '$_maxQuantity either way',
        );
      }
    }
    return [for (final line in lines) line.toJson()];
  }

  /// Control, line separator, bidirectional and invisible formatting
  /// characters, as the cloud refuses them in a note (a tab, a line feed and a
  /// carriage return are allowed).
  static final RegExp _hidden = RegExp(
    '[\\u0000-\\u001F\\u007F-\\u009F\\u2028\\u2029\\u202A-\\u202E'
    '\\u2066-\\u2069\\u200B-\\u200F\\u061C\\uFEFF\\u2060-\\u2064]',
  );

  /// The note as the cloud reads it: trimmed, 1 to [_maxNotes] UTF-16 code
  /// units, without hidden characters.
  static String? _note(String? value) {
    if (value == null) return null;
    final text = value.trim();
    if (text.isEmpty ||
        text.length > _maxNotes ||
        _hidden.hasMatch(text.replaceAll(RegExp(r'[\r\n\t]'), ' '))) {
      throw ArgumentError.value(
        'notes',
        'notes',
        'must have 1 to $_maxNotes UTF-16 code units, trimmed, without '
            'control or hidden characters',
      );
    }
    return value;
  }

  /// The sectional: 1 to [_maxSectional] UTF-16 code units, as it is.
  static String? _sectional(String? value) {
    if (value == null) return null;
    if (value.isEmpty || value.length > _maxSectional) {
      throw ArgumentError.value(
        'prefixSuffix',
        'prefixSuffix',
        'must have 1 to $_maxSectional UTF-16 code units',
      );
    }
    return value;
  }
}
