# Changelog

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
