# Changelog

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
