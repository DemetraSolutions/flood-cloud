# Changelog

## 0.12.0

Chiave derivata per i QR variabili (passo PG7, `doc/Tasks.md` §9-quattuorvicies.3-novies). **Breaking per la regola** (nessun QR è ancora in produzione).

- Il `secret` di `GET/POST /store-context/table-qr` è ora la **chiave dinamica** `K_dyn = HMAC-SHA256(K, enc("flood-table-qr-dynamic-key", "1"))`, derivata dal cloud: `StoreTableQrKey` la usa **direttamente** (nessuna derivazione nella cassa, che non ha mai `K`) e il tag dinamico è `HMAC(K_dyn, enc("flood-table-qr", "1", "dynamic", kid, tableId, billId))[0..16)`. La cassa ha solo una chiave per i codici variabili: non può fare i codici fissi né i riferimenti dei conti.
- Test: i vettori dinamici usano `dynamicKey` di ogni voce di `backend/test/fixtures/table-qr-vectors.json`; i fissi restano sulla regola interna con `K`; un test controlla la derivazione `K` -> `dynamicKey` (`tableQrDynamicKey`, interna).
- `storeSdkVersion` 0.12.0.

## 0.11.0

QR dei tavoli e pagamenti dal tavolo (passi PG4-PG6), `doc/Store-API.md` §4.19 e §4.20.

- **SHA-256 e HMAC-SHA-256 nella libreria** (`sha256.dart`, interna; nessun pacchetto): vettori FIPS 180-4 (vuoto, `abc`, 448 e 896 bit, un milione di `a`, confini del padding) e RFC 4231 casi 1-7 (troncamento e chiavi lunghe) in `test/sha256_test.dart`; confronto dei tag a tempo costante.
- `client.tableQr` (`StoreTableQr`): `read({roomId, limit, cursor})` -> `StoreTableQrState` (`StoreTableQrOff`, `StoreTableQrDynamic` con la chiave, `StoreTableQrKeyMissing`, `StoreTableQrStatic` con gli URL dei QR fissi a pagine) e `createKey()` -> `StoreTableQrKeyResult` (`created`: `201`/`200`, idempotente).
- `StoreTableQrKey`: la regola del QR variabile in funzioni pure e offline, `dynamicCode`, `dynamicUrl`, `verifyDynamicCode` (`enc` con prefissi di lunghezza u16 in UTF-8, tag HMAC troncato a 16 byte, codice `base64url(0x01 || kid || tag)` di 34 caratteri). `StoreTableQrInputException` (`StoreTableQrProblem`: `tableIdInvalid`, `subTable`, `billIdInvalid`; `tableId` e `billId` devono essere `^[A-Za-z0-9_-]{1,64}$` e un sottotavolo non ha codice; il vettore `Tavolo_è-9` è riprodotto dalla sola regola interna) quando non va mostrato alcun codice. Test su **tutti** i vettori di `backend/test/fixtures/table-qr-vectors.json` (letto dal monorepo, non copiato: un'unica fonte; il test fallisce se manca) e anche sui fissi.
- Sicurezza: `hmacSha256` azzera i propri buffer (solo VM, interi a 64 bit); `wipe()` azzera solo la copia della libreria; `baseUrl` solo `https` senza query, frammento o credenziali; `lines` malformate sono `FormatException`; `StoreEvent.tryTablePayment`; `StoreTableQrEventTypes` (`tableQrKey.rotated`, `tableQr.tableRegenerated`); le etichette dei percorsi negli errori tengono fissi `capability`, `outcome`, `key` anche dopo una collezione.
- **Il segreto non esce mai**: `StoreTableQrKey` lo tiene solo in memoria, nessun `toString`, errore o messaggio lo contiene (`exportSecret()` solo per il deposito sicuro del sistema, `wipe()` lo azzera).
- `client.tablePayments` (`StoreTablePayments`): `capability()`, `setCapability(bool)`, `get(id)`, `pending({limit, cursor})`, `allPending()` (tutte le pagine, al più `StoreTablePayments.maxPages`, cursore ripetuto = `StoreUnexpectedResponseException`), `reportApplied(id)` e `reportRejected(id, StoreTablePaymentRejection)`. Modelli `StoreTablePayment` (`needsApplying`, `isHeld`, `isGone`, `amountEuro`, `tipEuro`), `StoreTablePaymentLine`, `StoreTablePaymentOutcome`, costanti `TablePaymentStatuses`.
- Eventi: `StoreTablePaymentEventTypes` e, su `StoreEvent`, `isTablePaymentEvent` e `tablePayment` (legge `current` come pagamento; i tipi e i generi sconosciuti non rompono il consumatore). `StoreConflictException.isOutcomeAlreadySet` e `isNotConfirmed` (`409` dell'esito).
- `storeSdkVersion` 0.11.0 (i test della versione negli altri file sono aggiornati). README: sezione "QR dei tavoli e pagamenti dal tavolo" con le regole del contratto §4.20 (`cloudPaymentId`, riga `000-tip`, prima lo stato del tavolo poi l'esito, mai due volte, avviso sulle trattenute vive, `released` si rilegge).

## 0.10.0

Lotti, matricole e scansione (passo LT6, D-42), `doc/Store-API.md` §4.9 e §4.11.

- `client.catalog.lots(productId, {includeEmpty = false})` -> `StoreProductLots`: `lots` (`StoreProductLot`: `id`, `code`, `expiry` `YYYY-MM-DD`, `expired`, `barcode`, `stock` per deposito del proprio punto vendita, `quantity`) in ordine di consumo e `unassigned` (giacenza senza lotto). `byCode` (senza distinguere maiuscole) e `byBarcode`. `422` `notLotTracked` per un prodotto non a lotti.
- `client.catalog.serials(productId, {number})` -> `List<StoreSerialInStock>` (`number`, `storageId`, `insertDate`), solo il proprio punto vendita; `422` `notSerialTracked`.
- `client.catalog.scan(code)` -> `StoreScanResult` (`kind`, `product`, `ambiguous`, `gs1`, `lot`, `lotUnknown`, `lotMissing`, `lotIgnored`, `expiryMismatch`, `serial`, `serialInStock`). Un codice di nessun prodotto e' un esito normale. Il codice (1-256 caratteri, nessun carattere di controllo tranne GS) e' controllato prima dell'invio (`ArgumentError`, il valore non compare).
- `StoreProduct.tracking` (`StoreTracking`: `none`, `lot`, `lotExpiry`, `serial`; assente = `none`, un valore sconosciuto = `unknown`). I barcode dei lotti non sono in `barcodes`: si leggono con `lots` (campo `barcode`).
- Righe di vendita in lettura: `StoreSaleLine.lot` (`StoreLineLot`) e `serials`; `StoreSaleRefundLine.serials`. In scrittura i corpi restano `Json`: `lot` e `serials` nelle righe di `createSale`/`updateSale` e `serials` nei prodotti di `refundSale` passano cosi' come sono (`StoreLineLot.toJson()`).
- **Lettore GS1 in Dart** (`gs1.dart`, la cassa legge i codici offline): `parseGs1(input, now)` -> `Gs1Data` | `Gs1Failure` | `null` (non GS1), `gtinCandidates`, `gs1CheckDigit`, `hasValidCheckDigit`, `Gs1ErrorCode`. Stessi AI, forme, codici d'errore e vettori di prova del backend (`backend/src/shared/gs1/gs1.ts`, test portati in `test/gs1_test.dart`).
- `chooseLot({scanned, lots, now})` -> `StoreLotChoice` (funzione pura, precedenza della decisione 6): lotto GS1 per codice (senza distinguere maiuscole) -> `{id}`; codice di lotto sconosciuto -> `{code, expiry}` (il cloud lo mette nella giacenza senza lotto con l'anomalia `lotUnknown`); barcode di un lotto -> `{id}`; altrimenti nessun lotto. `expired` e `expiryMismatch` sono segnalazioni: la libreria non rifiuta mai un lotto scaduto.
- `serialProblemOf({quantity, serials, conversionRatio})` -> `StoreSerialProblem?` (`serialsRequired`, `serialQuantity`): la regola del cloud per i prodotti con matricole, da applicare prima di inviare la vendita.
- Errori: `StoreValidationException.gs1Issue` (`Gs1ErrorCode`), `gs1Ai` e `trackingIssue` (`StoreTrackingIssues`: `notLotTracked`, `notSerialTracked`, `serialsRequired`, `serialQuantity`, `serialsNotInLine`, `tooManySerials`); `StoreErrorDetail.ai` (`meta.ai`).
- La normalizzazione Unicode NFC non e' nella libreria standard di Dart: i codici GS1 sono ASCII e i codici dei lotti sono gia' NFC nel cloud; le matricole scritte dalla cassa vanno passate normalizzate dall'applicazione.
- `storeSdkVersion` 0.10.0. README: sezione "Lotti, matricole e scansione".

## 0.9.0

Magazzino, **sola lettura** (fase SD9, D-40), `doc/Store-API.md` §4.15.

- `client.warehouse` (`StoreWarehouse`): `stockPage({limit = 100, cursor, storageId, productId})` e `stock(...)` (stream di tutte le pagine, `StoreStockItem` con `productId` e `storages` `StoreStockStorage` `{storageId, quantity, min, max}`); `movementsPage({limit = 50, cursor, dateFrom, dateTo, type, storageId, productId, origin})` e `movements(...)` (`StoreWarehouseMovement`: tipo, deposito, fornitore solo come id, origine, annullamento, operazione, conteggio righe); `getMovement(movementId)` (`StoreWarehouseMovementDetail`: righe `StoreMovementLine` con prodotto, barcode, quantità e valore, `author` solo con gli id `userId` e `storeKeyId`, annullamento, movimenti fratelli). Oggetto originale in `raw` non modificabile a ogni profondità, campi sconosciuti tollerati. Il cursore ripetuto dal cloud ferma lo stream con `StoreUnexpectedResponseException`; il dettaglio con id diverso da quello chiesto è una risposta inattesa.
- **Decisione: nessuna scrittura.** Carichi, scarichi, rettifiche e trasferimenti (`POST`) non sono nella libreria: il magazzino lo muove il cloud da solo quando registra vendite, resi, annullamenti e note di credito; i movimenti manuali si fanno dal backoffice.
- Prima della richiesta (`ArgumentError`, il valore non compare mai): `limit` 1-200, id di 24 esadecimali, `type` in `L`, `D`, `LT`, `DT`, `DC`, `LC`, `LP`, `DP` (produzione), `origin` in `sale`, `document`, `manual`, `legacy`, date in UTC al millisecondo con `dateTo` dopo `dateFrom`.
- `StoreForbiddenException.isFeatureDisabled` (`403 FEATURE_DISABLED`: il gruppo non ha il modulo Magazzino, anche per le letture).
- Letture mai ritentate. Privacy: nessun `toString` mostra note, numeri di documento, barcode o date; i messaggi di rete hanno il percorso `/v1/store-context/warehouse/stock`, `.../movements` e `.../movements/{id}`, mai la query.
- `storeSdkVersion` 0.9.0.
- README: sezione "Magazzino (sola lettura)".

## 0.8.0

Chiusure, turni di cassa e turni di lavoro (fase SD8, D-40), `doc/Store-API.md` §4.14.

- `client.cashDesk` (`StoreCashDesk`; un solo spazio per tre chiamate che condividono chiave, limite e conflitti): `createClosure(Json)` (`POST`, `StoreClosureResult`: `created`/`existed` e `StoreClosure` con `id`, `date`, `amount`), `saveShift(shiftId, Json)` e `saveWorkshift(workshiftId, Json)` (`PUT`, `StoreShiftResult`/`StoreWorkshiftResult`: `created` per `201`, `existed` per `200` aggiornato o identico; `StoreShift` con `id`, `start`, `end`, `closed`, `movementsCount`; `StoreWorkshift` con `id`, `start`, `end`, `open`, `name`). Oggetto originale in `raw` non modificabile a ogni profondità, campi sconosciuti tollerati. Corpi `Json` nella forma del vecchio sistema. Idempotenza sulla chiave naturale (`timestampId`, `{shiftId}`, `{workshiftId}`): nessuna `Idempotency-Key`, nessun `X-Operator-Id`. Mai ritentate.
- Prima della richiesta (`ArgumentError`, il valore non compare mai): chiave 1-64 `A-Z a-z 0-9 . _ : -`, mai solo punti (`.` e `..` nel percorso sarebbero collassati dal client HTTP); chiusura: `timestampId`, `date`, `userId` (24 esadecimali), `amount` numero; turno di cassa: `start`, `userId`; turno di lavoro: `start`; `id` nel corpo uguale a quello del percorso; solo valori JSON (numeri finiti, nessun ciclo), al più 262.144 byte. Ogni `DateTime` a qualunque profondità è inviato in UTC al millisecondo; il corpo controllato è una copia profonda e la mappa del chiamante non è modificata.
- `StoreConflictException.isRecordImmutable` (`409`, `closed`/`immutable` del turno di cassa, `end`/`immutable` del turno di lavoro: la voce è chiusa con un corpo diverso, non si rimanda nulla; le scritture concorrenti di un turno aperto non sono rifiutate, vince l'ultima) e `isTimestampIdReused` vale ora anche per la chiusura.
- Privacy: nessun `toString` mostra importi, nomi, operatore o date; i messaggi di rete hanno il percorso `/v1/store-context/closures` e `/v1/store-context/shifts/{id}` (`workshifts`).
- `storeSdkVersion` 0.8.0.
- README: sezione "Chiusure e turni" (idempotenza, turno aperto aggiornato più volte, voce chiusa immutabile, `409`, coda in uscita, privacy).

## 0.7.0

Note di credito (fase SD7, D-40), `doc/Store-API.md` §4.13.

- `client.creditNotes` (`StoreCreditNotes`; il nome è quello delle note di credito perché è tutto ciò che il negozio può fare con i documenti): `getInvoice(documentId)` (`StoreInvoiceForCredit`: `id`, `displayNumber`, `date`, `total`, righe `StoreInvoiceLine` con `index`, `name`, `invoiced`, `credited`, `remaining`, `net`, `discount`, `taxRate`, note già fatte `StoreCreditNoteSummary`; oggetto originale in `raw` non modificabile a ogni profondità, campi sconosciuti tollerati, righe negative supportate) e `createCreditNote({timestampId, fromDocumentId, operatorId, creditLines, date, notes, prefixSuffix, loadStock})` (`StoreCreditNoteResult`: `created`/`existed` e `StoreCreditNote` con `id`, `displayNumber`, `date`, `total`, `sendStatus`). Idempotenza sulla chiave naturale `timestampId` (nessuna `Idempotency-Key`); l'operatore va in `X-Operator-Id`. Mai ritentate.
- `StoreInvoiceForCredit.creditLinesFor({indice: quantità}, {allowBeyondRemaining})`: costruisce le `StoreCreditLine` di una nota parziale e le controlla sulla fattura letta (indice esistente, segno, non zero, al più `remaining`, o `invoiced` con `allowBeyondRemaining`). La libreria non legge la fattura da sola.
- Prima della richiesta (`ArgumentError`, il valore non compare mai): `timestampId` (1-64 `A-Z a-z 0-9 . _ : -`, mai solo punti), `fromDocumentId` e `operatorId` (24 esadecimali), `creditLines` (1-500, `index` 0-499 senza ripetizioni, `qt` finito, non zero, al più 1.000.000 in valore assoluto), `notes` (dopo il trim 1-200 unità UTF-16, senza i caratteri nascosti o di controllo che il cloud rifiuta), `prefixSuffix` (1-50 unità UTF-16). `date` è inviata in UTC al millisecondo.
- `StoreConflictException.isTimestampIdReused` (`409`, `timestampId`/`reused`).
- Privacy: nessun `toString` mostra nomi, note, importi o date; i messaggi di rete hanno il percorso `/v1/store-context/invoices/{id}` e `/v1/store-context/credit-notes`.
- `storeSdkVersion` 0.7.0.
- README: sezione "Note di credito" (dalla vendita alla nota, totale o parziale, operatore, coda in uscita) e correzione della nota sulla fattura nel dettaglio della vendita.

## 0.6.0

Stato dei tavoli (fase SD6, D-40), `doc/Store-API.md` §4.12.

- `client.tableStates` (`StoreTableStates`): `save(tableId, savedAt:, checkout:)` (`StoreTableStateSaveResult`: `saved` o `stale`, **`stale` non è un errore**), `delete(tableId)` (`204` anche se il tavolo non c'è), `page({limit, cursor})` (`limit` 1-20, cursore inviato com'è) e `restoreAll()`. Nessuna `Idempotency-Key`, nessun `If-Match`, nessun `X-Operator-Id`. Mai ritentate.
- Prima della richiesta (`ArgumentError`, il valore non compare mai): `tableId` (`^[a-z0-9]{1,40}(-[0-9]{1,3})?$`), `savedAt` (intero da 1, al più 2^53-1), conto fatto solo di valori JSON (anche `NaN` e infiniti sono rifiutati), senza le chiavi `_id`, `companyId`, `placeId`, `groupId`, `floodCloud`, con `table.originalTable.id` **uguale** al `tableId`, `products`/`returnedGoods` liste e `customer` oggetto o `null`, corpo al più 8 MiB. Il conto è copiato in profondità e congelato: si invia esattamente la copia controllata.
- `restoreAll()` legge **tutte** le pagine seguendo `page.next` e restituisce solo se ogni pagina è riuscita (un errore a metà non restituisce nulla: i tavoli locali non si toccano). Guardia del cursore ripetuto e tetto di 200 pagine / 2000 conti (`StoreTableStates.restoreMaxPages`, `restoreMaxEntries`). `StoreTableStatesRestore`: `entries` (tutti, duplicati del vecchio sistema compresi), `latestByTable` (per tavolo il `savedAt` maggiore, a parità il primo letto) e `duplicates`.
- `StoreTableStatesSync`: coda **ordinata** per un punto vendita, con una sola richiesta in volo e FIFO stretto (`put`, `delete`, `start`, `stop`, `resume`, `flush`, `state`). La coda vive in un'interfaccia dell'applicazione, `StoreTableStatesOutbox` (`append`, `oldest`, `removeOldest`), così sopravvive ai riavvii; `StoreMemoryTableStatesOutbox` è solo per test ed esempi. Consegna *almeno una volta* (un `PUT` ripetuto è `stale`, un `DELETE` ripetuto è `204`). Esiti: salvato/`stale`/`204` rimuovono; rete, `5xx`, `503`, `429` (con `Retry-After`) tengono e ripetono **la stessa operazione per prima** con attesa crescente (1-30 s, casuale); `401`, chiave non valida e altri `403` mettono in pausa **senza scartare** (`resume()` dopo la nuova chiave); `403 STORE_DISABLED` mette in pausa e riprova ogni 5 minuti; per un `PUT`, `409` (`tableStatesLimit`, `tableStateConflict`), `413`, `422`, `415` sono definitivi: tolti dalla coda e riportati da `onRejected` (`StoreTableStateRejection` con `tableId`, `reason`, `error`), e la coda va avanti. Le operazioni successive dello stesso tavolo partono comunque. `stop` aspetta la richiesta in volo e ne applica l'esito. Nessun accorpamento dei `PUT` consecutivi (l'interfaccia della coda non sostituisce elementi).
- Dalla revisione di sicurezza:
  - dopo un `PUT` con esito incerto (rete, timeout, `408`, `5xx`, `2xx` illeggibile) la coda aspetta 30 s (`uncertainPutWait`) dal **primo invio** prima di mandare un'operazione **diversa**; i tentativi dello stesso `PUT` non sono rallentati.
  - Solo i rifiuti noti di un **`PUT`** (`409 tableStatesLimit`/`tableStateConflict`, `413`, `415`, `422`) tolgono l'operazione. Un `DELETE` non è mai tolto. `404`, `405`, `400`, redirect, `409` sconosciuti, `OPERATOR_NOT_ALLOWED` e ogni altro `403` mettono in pausa senza scartare (le risposte sconosciute riprovano ogni 5 minuti, le credenziali attendono `resume()`); `408` è ripetibile.
  - `wake()` per il percorso transazionale (l'applicazione scrive `toJson()` nella propria transazione e sveglia la coda).
  - Tutte le chiamate alla coda dell'applicazione sono serializzate; `removeOldest(operation)` verifica l'identità (l'implementazione in memoria lancia `StateError` se la testa è un'altra: la coda non salta l'elemento).
  - Ogni callback è protetto: un'eccezione va a `onError` (se lancia anche questo è solo contata in `state.callbackFailures`), non ferma la coda e non rimanda mai l'operazione.
  - Nessun timer di ripresa a coda ferma, il vecchio è annullato prima di sostituirlo; `start()` durante uno `stop()` parte appena lo stop è finito.
  - `restoreAll`: il tetto di 2000 conti vale anche per l'ultima pagina; una pagina oltre `maxBodyBytes` (`StoreUnexpectedResponseException.responseTooLarge`) è riletta una volta con 5 conti; tetto di pagine 500.
  - **Cambio dell'interfaccia** `StoreTableStatesOutbox.removeOldest` ora riceve l'operazione.
- `StoreConflictException.isTableStatesLimit` e `isTableStateConflict`.
- Modelli `StoreTableState` (`tableId`, `savedAt`, `checkout` non modificabile a ogni profondità, `savedTimestamp`), `StoreTableStatePut`, `StoreTableStateDelete` (con `toJson`/`fromJson` per la persistenza della coda).
- Privacy: nessun `toString` mostra il conto, il cliente, le note o i pagamenti (solo `tableId`, `savedAt`, conteggi); gli errori non citano il corpo; i messaggi di rete hanno il percorso `/v1/store-context/table-states/{id}`.
- `storeSdkVersion` 0.6.0.
- README: sezione "Stato dei tavoli".

## 0.5.0

Vendite (fase SD5, D-40), `doc/Store-API.md` §4.11.

- `client.sales` (`StoreSales`): `createSale` (idempotente sulla chiave naturale `timestampId` del punto vendita: `StoreSaleRecorded` con `created`/`existed`, `receipt`, `etag`, `id`; `StoreSaleTombstone` per la chiave di un preventivo eliminato), `searchSales` / `searchSalesStream` (una sola ricerca tra `timestampId`, numeri dello scontrino con `serialNumber`, `contactId`; `limit` 1-10), `getSale`, `updateSale` (merge patch), `refundSale` (con `Location` `.../sales/<id>/refunds/<timestampId>` verificata), `cancelSale` (idempotente per stato) e `deleteSale` (solo preventivi). Nessuna `Idempotency-Key`, nessun `X-Operator-Id` (l'operatore è nel corpo); `ifMatch` facoltativo (con `412`) su rettifica, reso, annullo ed eliminazione. Mai ritentate.
- Corpi `Json` (la riga prodotto è quella della cassa, intera). Controllati prima della richiesta solo `timestampId` (1-64, `A-Z a-z 0-9 . _ : -`), `date`, `receiptType`, `products` (1-500 righe e, con modificatori e selezioni dei menu, al più 500), `operatorId`, patch non vuoto e `ifMatch`; `ArgumentError` senza il valore. `DateTime` in `date`, `checkoutStartedAt` e `fiscalReceiptInfo.date` inviate in UTC al millisecondo.
- Modelli `StoreSale`, `StoreSaleLine`, `StoreSaleTotals`, `StoreSalePayments`, `StoreFiscalReceiptInfo`, `StoreSaleRefund`, `StoreSaleRefundLine`, `StoreSaleChecks`, `StoreSaleReceipt` (risposta della creazione), `StoreSaleFidelity`, `StoreSaleCardPoints`, `StoreSaleInvoice` (`printedNumber`), `StoreReceiptTypes`, `StoreSaleCreation`, `StoreSaleRecorded`, `StoreSaleTombstone`, `StoreSaleRefundResult`, `StoreSaleCancellationResult`; importi in unità di valuta decimali (`num`), mappa originale in `raw` non modificabile a ogni profondità, campi sconosciuti tollerati.
- Privacy: nessun `toString` mostra carta, codice lotteria, nota, cliente, nomi dei prodotti o numeri fiscali; gli errori non citano il corpo; i messaggi di rete hanno un modello del percorso (`/sales/{id}/refunds`).
- `storeSdkVersion` 0.5.0.
- README: sezione "Vendite" (tabella delle chiamate, idempotenza sulla chiave naturale, fattura dalla vendita, resi per riga, eliminazione dei soli preventivi, coda in uscita offline con le regole di ripetizione per stato).

## 0.4.0

Contatti, gruppi di contatti e carte fedeltà avanzate (fase SD4, D-40), `doc/Store-API.md` §4.10.

- `client.customers` (`StoreCustomers`): contatti (elenco con `sort`, `q`, `kind`, `contactGroupId`, `trashed`, `updatedSince`, stream, lettura con `ETag` e `warnings`, creazione, modifica con merge patch, cestino, rettifica dei punti di una carta semplice), gruppi di contatti (sola lettura) e carte avanzate (elenco con `code` esatto, stream, lettura con `ETag`, movimenti, creazione, modifica di tipo e stato, rettifiche di credito e punti).
- Modelli `StoreContact`, `StoreContactCard`, `StoreContactWarning`, `StoreContactPoints`, `StoreContactGroup`, `StoreFidelityCard`, `StoreFidelityCardType`, `StoreFidelityCardPoints`, `StoreFidelityCardContact`, `StoreFidelityMovement`, `StoreMovementOperator`, `StoreContactKinds`; mappa originale in `raw` non modificabile a ogni profondità.
- Parametri, importi (al più due decimali, regola del cloud), codici di carta (1-64, senza `|` né caratteri di controllo), `reason`, raccolte e contatti controllati prima della chiamata (`ArgumentError`, il valore non compare mai nel messaggio). Il `code` nel percorso della rettifica dei punti è un solo segmento codificato.
- `StoreConflictException.isIdempotencyPending` (`Idempotency-Key`/`pending`: creazione e rettifiche delle carte la cui prima richiesta non è finita, la chiave è tenuta 24 ore) e `isIdempotencyKeyReused`. Le scritture non sono mai ritentate.
- Privacy: nessun `toString` dei modelli mostra nomi, e-mail, telefoni, codici fiscali o codici di carta; gli errori non citano il corpo, `q` o un codice.
- Dalla revisione di sicurezza: `StoreNetworkException` non conserva più l'errore originale (`cause` è sostituito da `causeType`, il solo nome del tipo: il suo testo poteva citare l'URL con `q` o il codice di una carta) e il messaggio ha metodo e un modello del percorso (`{id}` al posto di identificatori e codici), mai la query. Anche la rettifica dei punti di una carta semplice ha la chiave tenuta 24 ore (`isIdempotencyPending`); si verifica rileggendo il contatto.
- `storeSdkVersion` 0.4.0.
- README: sezione "Contatti e carte fedeltà" (tabella delle chiamate, regola della cache delle carte, flusso delle scritture che muovono valore, dati personali).

## 0.3.0

Catalogo (fase SD3, D-40), `doc/Store-API.md` §4.9.

- `client.catalog` (`StoreCatalog`): letture di prodotti, categorie (anche l'albero con `ifNoneMatch`/`304`), reparti, marche e gruppi di attributi, con `list*`, stream su tutte le pagine (`products`, `categories`, `departments`, `brands`, `attributeGroups`) e lettura singola con `ETag` (`StoreVersioned`). `limit`, `family` e identificatori controllati prima della chiamata; `updatedSince` inviato in UTC.
- Scritture: creazione, modifica (JSON Merge Patch costruito dall'applicazione), duplicazione, cestino e ripristino dei prodotti; creazione, modifica ed eliminazione di categorie e marche. `operatorId` obbligatorio (`X-Operator-Id`), `idempotencyKey` nelle creazioni (UUID; `newIdempotencyKey()`), `ifMatch` negli aggiornamenti. Mai ritentate. Le chiavi che il negozio non scrive (`simpleCost`, `suppliers`, `image`, `gallery`, `icon`) sono `ArgumentError`.
- Modelli `StoreProduct`, `StorePrice`, `StoreCategory`, `StoreCategoryNode`, `StoreDepartment`, `StoreBrand`, `StoreAttributeGroup`, `StoreAttribute`, `StoreVersioned`, `StoreCreated`, `StoreProductFamilies`. I prezzi sono in unità di valuta decimali (`num`), non in centesimi.
- Nuove eccezioni: `StorePreconditionFailedException` (`412`, prima `StoreUnexpectedResponseException`) e `StoreOperatorNotAllowedException` (`403 OPERATOR_NOT_ALLOWED`, prima `StoreForbiddenException`).
- Dalla revisione di sicurezza: ogni data inviata (`updatedSince`, `from`, `to`, `eta`, `dateFrom`, `deliveryDate`) è troncata ai millisecondi in UTC (un solo serializzatore); `Location` accettata solo con un valore, sul host del client e della forma `/<collezione>/<id>`; `newIdempotencyKey()` senza parametri; documentato che una scrittura con risposta non valida può essere già salvata.
- README: sezione "Catalogo" con primo scaricamento, aggiornamento incrementale e rilettura completa periodica.

## 0.2.0

Configurazione (fase SD2, D-40), `doc/Store-API.md` §4.3-§4.8.

- Letture condizionali con `If-None-Match`: `StoreConditional<T>` (`StoreModified(value, etag)` o `StoreNotModified`); un `304` senza `ifNoneMatch` è `StoreUnexpectedResponseException`; un tag non valido come header è `ArgumentError`.
- `StoreClient.group`, `company`, `place`, `countries`, `listUsers` (`limit` 1-200 controllato) e `users` (stream su tutte le pagine).
- Modelli `StoreGroupConfig`, `StoreGroupIntegration`, `StoreCompanyConfig`, `StorePlaceConfig`, `StorePlaceDevice`, `StoreCountry`, `StoreArea`, `StoreUser`, `StoreUserRole`, `StoreUserStatus`: campi stabili tipizzati, mappa originale in `raw`, campi sconosciuti tollerati.
- Credenziali (chiavi di integrazione, `legacyApiKey`, password delle casse automatiche, PIN): mai in `toString` né nei messaggi d'errore; i getter lo dicono nella documentazione.
- Dalla revisione di sicurezza: un `ETag` ricevuto ripetuto o non valido (forma `"..."`/`W/"..."`) vale `null`, e lo stesso controllo vale per `ifNoneMatch`; mappe e liste lette da una risposta (e `raw`) non modificabili a ogni profondità; i flussi paginati si fermano con `StoreUnexpectedResponseException` se `next` non avanza; `StoreClient(maxBodyBytes)` (default 8 MiB, da 1 KiB a 64 MiB) per i corpi di successo.
- README: sezione "Configurazione" (sondaggio con gli ETag, limite di 600 richieste al minuto, regole sulle credenziali).

## 0.1.0

Prima versione (fase SD1, D-40).

- `StoreClient`: URL base, fornitore della chiave, `HttpClient` iniettabile, timeout per chiamata, eccezioni tipizzate (`StoreApiException` sigillata) con `requestId`.
- Attivazione (`StoreClient.activate`) e contesto (`context`), `doc/Store-API.md` §4.1 e §4.2.
- Eventi (§4.18): `listEvents`, `position`, `acknowledge`, stream SSE (`openEventStream`) con silenzio massimo di 45 secondi.
- `StoreEventConsumer`: regole 1 e 5-10 del registro eventi e riallineamento (primo avvio, `409 eventsExpired`); le regole 2, 3 e 4 restano all'applicazione tramite `StoreEventSink`.
- Ordini delle integrazioni (§4.16) e prenotazioni dei tavoli (§4.17) con modelli tipizzati.
- Esempio eseguibile `example/consumer.dart`.

Dalla revisione di sicurezza:

- Chiave controllata prima dell'uso (`StoreInvalidKeyException`, fatale nel consumatore): nessun testo di `FormatException` costruita con la chiave arriva più agli errori o ai log.
- Apertura dello stream interamente sotto il timeout (anche il corpo dell'errore, 64 KiB al massimo) e interrompibile da `stop()`.
- Limiti di memoria: corpi di risposta 8 MiB, righe/eventi SSE 64 KiB, `Accept-Encoding: identity` e nessuna decompressione automatica.
- Attese del cloud (`Retry-After`, `retryAfterMs`) portate tra 1 s e 15 min con jitter 0-50%; le chiusure ravvicinate allungano l'attesa; un `429`/`503` all'apertura dello stream non ferma le letture.
- Identificatori di ordini e prenotazioni controllati prima della chiamata (`ArgumentError`).
- Rimosso `allowInsecureHttp`; rifiutati URL base con utente, query o frammento.
- `StoreMalformedEventException` per un evento malformato in una pagina.
- Esempio: stampe in coda al riallineamento per gli ordini non ancora presi in carico, lock esclusivo sullo stato, temporaneo unico con `flush`, nota su `umask`.
