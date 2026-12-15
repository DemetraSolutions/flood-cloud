# Changelog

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
