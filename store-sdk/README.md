# flood_store_sdk

Libreria Dart con cui il **server di punto vendita** parla con Flood Cloud: client HTTP delle chiamate `/v1/store-context`, errori tipizzati, attivazione, eventi in tempo reale (stream SSE) e un consumatore che applica le regole del registro eventi.

Il **contratto** è [`doc/Store-API.md`](../doc/Store-API.md): la libreria lo implementa e non aggiunge comportamenti. In caso di dubbio fa fede quel documento.

- Solo `dart:io`, `dart:convert`, `dart:async`, `dart:math` a runtime: nessuna dipendenza.
- Aree coperte da questa versione (0.2.0): attivazione e contesto (§4.1, §4.2), configurazione (§4.3-§4.8), eventi (§4.18), ordini delle integrazioni (§4.16), prenotazioni dei tavoli (§4.17). Le altre aree del §4 arrivano nei passi successivi.

## Installazione

Come dipendenza git, fissata a un tag di rilascio (`store-sdk-vX.Y.Z`):

```yaml
dependencies:
  flood_store_sdk:
    git:
      url: https://github.com/DemetraSolutions/flood-cloud.git
      path: store-sdk
      ref: store-sdk-v0.2.0
```

Si importa `package:flood_store_sdk/flood_store_sdk.dart`.

## Avvio rapido

### 1. Attivazione (una volta)

Il tecnico digita il codice generato dal backoffice (vale 24 ore, un solo uso).

```dart
final activation = await StoreClient.activate(
  baseUri: Uri.parse('https://<host>'),
  code: codiceDigitato,
  installation: const StoreInstallation(appVersion: '2.0.1', platform: 'windows'),
);
await keystore.save(activation.key); // PRIMA di ogni altra cosa
```

- La chiave arriva **solo qui** e non si può chiedere di nuovo. **Non riprovare mai l'attivazione in automatico**: se la risposta si perde serve un nuovo codice.
- La conservazione della chiave spetta all'applicazione, nel deposito sicuro del sistema operativo (Keychain, DPAPI, Android Keystore, libsecret). La libreria non la salva e non la scrive mai in log, messaggi d'errore o `toString`.
- Errori: `401` (`StoreUnauthenticatedException`) codice non valido o scaduto; `429` troppi tentativi.

### 2. Client

```dart
final client = StoreClient(
  baseUri: Uri.parse('https://<host>'),
  keyProvider: keystore.read, // Future<String> Function(), chiamato a ogni richiesta
);
final context = await client.context(); // verifica la chiave; companyId può cambiare
```

- Solo HTTPS (con verifica del certificato); `http` è accettato solo per `localhost`/loopback. Un URL base con utente/password, query o frammento è rifiutato (`ArgumentError`).
- La chiave restituita da `keyProvider` è controllata prima dell'uso (`fc_sk_` + 43 caratteri `A-Za-z0-9_-`): un valore diverso (per esempio con un `\n` finale letto da un file) solleva `StoreInvalidKeyException`, **senza** il valore nel messaggio. È una chiave inutilizzabile: il consumatore la tratta come fatale, come un `401` (`state.fatal`).
- Gli identificatori di ordini (`orderId`) e prenotazioni (`timestampId`) sono controllati prima di ogni chiamata (1-64 caratteri `A-Za-z0-9_.:-`, non fatti solo di punti): altrimenti `ArgumentError` e nessuna richiesta.
- Le risposte sono limitate a 8 MiB (corpi di errore 64 KiB); il limite dei corpi di successo si alza con `StoreClient(maxBodyBytes: ...)` (da 1 KiB a 64 MiB): la risposta del gruppo (§4.3) contiene tutti i cataloghi e il cloud limita il documento del gruppo a 8 MiB *in BSON*, quindi il testo JSON può superarlo, non si negozia alcuna compressione (`Accept-Encoding: identity`) e una riga o un evento dello stream oltre 64 KiB fa fallire lo stream con `StoreUnexpectedResponseException`.
- Ogni chiamata ha un timeout (`timeout`, 30 s) e **nessun ritentativo automatico**: decide l'applicazione.
- `httpClientFactory` permette di fornire un `HttpClient` proprio (proxy, certificati).
- `close()` chiude le connessioni.

### 3. Consumatore degli eventi

```dart
final consumer = StoreEventConsumer(
  client: client,
  sink: MioSink(db), // implementa StoreEventSink
  onStateChanged: (state) => ..., // connected, lastError, fatal, cursor
  onDisconnected: (reason) => ..., // 'replaced': un altro processo usa la stessa chiave
  onError: (error, stack) => log(error), // solo stato HTTP, code e requestId
);
consumer.start();
// ...
await consumer.stop(); // chiude il socket e attende le operazioni in corso
```

`state.fatal` valorizzato (`401`) vuol dire che la chiave è persa: il consumatore si ferma, serve una nuova attivazione e poi un nuovo `start()`.

## Che cosa resta all'applicazione

La libreria non conosce il database del negozio. Le regole del registro eventi (`doc/Store-API.md` §4.18) si dividono così.

| Regola | Chi |
|---|---|
| 1 un solo processo, una lettura alla volta | libreria (una lettura alla volta; **un solo processo** per negozio lo garantisce l'applicazione) |
| **2** evento e cursore nella stessa transazione locale | **applicazione**, in `StoreEventSink.apply` |
| **3** effetti (stampe, suoni) da una coda locale con chiave `resource.id` + azione, scritta nella stessa transazione | **applicazione** |
| **4** si decide su `current`, non sul tipo | **applicazione** |
| 5 conferma dopo il salvataggio, ripetuta se fallisce | libreria |
| 6 rilettura a ogni `ready`, `sync` e ogni 60 s | libreria |
| 7 45 s senza byte: connessione morta | libreria |
| 8 riconnessione (`retryAfterMs`, `replaced` almeno 60 s, `Retry-After`, attesa casuale 1-30 s) | libreria: ogni attesa chiesta dal cloud è portata tra 1 s e 15 min con un'aggiunta casuale 0-50%; chiusure ravvicinate (connessione sotto i 60 s) allungano l'attesa come gli errori; un `429`/`503` all'apertura dello stream ritarda solo le riconnessioni, non le letture (`STORE_DISABLED` ferma entrambe) |
| 9 `401` fatale, `403 STORE_DISABLED` ogni 5 minuti | libreria (segnala con `state.fatal`) |
| 10 senza internet si riparte dal cursore | libreria |
| riallineamento (primo avvio, `409 eventsExpired`) | libreria (legge `position`, chiama `resync`, conferma anche `0`); **il ricaricamento dei dati** è dell'applicazione |

`StoreEventSink` ha tre operazioni:

```dart
abstract interface class StoreEventSink {
  Future<int?> cursor();                                   // cursore salvato, null al primo avvio
  Future<void> apply(List<StoreEvent> events, int cursor); // UNA transazione locale: applica + salva il cursore
  Future<void> resync(int last);                           // ricarica ordini e prenotazioni, poi salva last
}
```

- `apply`: i tipi di evento sconosciuti arrivano comunque e vanno ignorati (il cursore avanza). Se solleva un'eccezione nulla è salvato e la lettura si ripete.
- `resync`: leggere **tutte** le pagine (`client.integrationOrders(open: true)`, `client.tableReservations(from: oggi)`) prima di toccare i dati locali, poi sostituirli e salvare `last` come cursore in una sola transazione. Mettere in coda la stampa (stessa chiave dell'`apply`, scritta una sola volta) degli ordini aperti **non annullati** che il negozio **non ha ancora preso in carico**: per gli ordini pubblici quelli senza `receivedAt`, per quelli dei provider quelli con `received` falso. Così non si perdono gli ordini mai lavorati dopo un azzeramento dei dati locali o `eventsExpired`, e non si ristampano quelli già lavorati (presi in carico o già presenti nel registro degli effetti).
- Un evento di una pagina che non ha la forma documentata solleva `StoreMalformedEventException` (con `seq` se leggibile e `requestId`): il cursore non può superarlo, quindi la lettura si ripete a ogni tentativo. La libreria non lo salta in silenzio: lo segnala con `onError` e `state.lastError` e **l'applicazione deve avvisare** qualcuno (e citare `requestId` e `seq` al team cloud).

L'esempio `example/consumer.dart` mostra la coda degli effetti scritta nella stessa scrittura del cursore (`lib/src/reference/reference_store.dart`). Prende un lock esclusivo su `<state>.lock` (una sola istanza per stato, regola 1; se è già in uso esce con codice 3), scrive ogni file di stato in un temporaneo dal nome unico con `flush` su disco prima del `rename` (il **fsync della cartella non** è fatto: dopo un'interruzione di corrente può tornare lo stato precedente, che le regole tollerano) e crea i file con i permessi dati dall'`umask` del processo: avviarlo con `umask 077` perché solo l'utente li legga.

## Errori

Tutte le eccezioni estendono la classe sigillata `StoreApiException` (con `statusCode`, `code`, `requestId`, `details`, `retryAfter`). Si decide sul tipo, mai sul testo:

| Tipo | Quando |
|---|---|
| `StoreUnauthenticatedException` | `401`: chiave persa |
| `StoreDisabledException` | `403 STORE_DISABLED`: **tenere la chiave**, riprovare più tardi |
| `StoreForbiddenException` | altri `403` |
| `StoreNotFoundException` | `404` |
| `StoreConflictException` | `409` (`details`; `isEventsExpired`) |
| `StorePayloadTooLargeException`, `StoreUnsupportedMediaTypeException` | `413`, `415` |
| `StoreValidationException` | `422` (`details` nomina i campi) |
| `StoreRateLimitedException` | `429`: attendere `retryAfter` e rimandare la stessa chiamata |
| `StoreServiceUnavailableException` | `503`: nulla è stato salvato; `retryAfter` o attesa crescente |
| `StoreServerException` | altri `5xx` |
| `StoreNetworkException` | rete caduta o timeout (`isTimeout`) |
| `StoreUnexpectedResponseException` | stato non previsto (`400`, `412`, redirect) o corpo non conforme o troppo grande |
| `StoreInvalidKeyException` | la chiave del `keyProvider` non ha il formato di una chiave di negozio: fatale, nessuna richiesta è partita |
| `StoreMalformedEventException` | un evento della pagina non ha la forma documentata (`seq`, `requestId`) |

Scrivere nei log `statusCode`, `code` e `requestId`, mai il corpo di una risposta con dati dei clienti.

## Ordini e prenotazioni

`listIntegrationOrders`/`integrationOrders` (tutte le pagine), `getIntegrationOrder`, `putIntegrationOrder`, `markIntegrationOrderReceived`, `updateIntegrationOrderStatus`, `deleteIntegrationOrder`; `listTableReservations`/`tableReservations`, `putTableReservation`, `deleteTableReservation`. I modelli tengono anche la mappa originale (`raw`) per i campi non nominati. Per gli ordini delle API pubbliche si usano `lines` (centesimi) e `updateIntegrationOrderStatus`; per le prenotazioni pubbliche `cloudId` al primo salvataggio e `version` in ogni `PUT`.

## Configurazione

Le sei letture del §4.3-§4.8: gruppo, azienda, punto vendita, paesi e utenti. Ognuna accetta `ifNoneMatch` e risponde con un `StoreConditional<T>`: `StoreModified(value, etag)` oppure `StoreNotModified` (`304`).

| Chiamata | Risultato | Contratto |
|---|---|---|
| `group({ifNoneMatch})` | `StoreConditional<StoreGroupConfig>` | §4.3 |
| `company({ifNoneMatch})` | `StoreConditional<StoreCompanyConfig>` | §4.4 |
| `place({ifNoneMatch})` | `StoreConditional<StorePlaceConfig>` | §4.5 |
| `countries({ifNoneMatch})` | `StoreConditional<List<StoreCountry>>` (una sola risposta) | §4.6 |
| `listUsers({limit, cursor, ifNoneMatch})` | `StoreConditional<StorePage<StoreUser>>` (`limit` 1-200, altrimenti `ArgumentError`) | §4.7 |
| `users({limit})` | `Stream<StoreUser>` su tutte le pagine, lette a richiesta (senza `ETag`) | §4.7 |

### Rileggere con l'ETag (§4.8)

```dart
String? tag; // ultimo ETag salvato (opaco)
final result = await client.place(ifNoneMatch: tag);
switch (result) {
  case StoreModified(:final value, :final etag):
    await applyPlace(value); // salvare il documento, poi...
    tag = etag;              // ...ricordare la versione
  case StoreNotModified():
    break;                   // nulla è cambiato
}
```

- Si rilegge **all'avvio**, **periodicamente** (per esempio ogni minuto o più, con `ifNoneMatch`: un `304` non porta corpo) e **dopo ogni `403 STORE_DISABLED` risolto** (`StoreDisabledException` che smette di arrivare). Senza `ifNoneMatch` la risposta è sempre completa.
- Il tag è passato com'è (anche `W/"..."`) e non va interpretato. `etag` è `null` se la risposta non ne ha. Un `304` senza che si sia mandato `ifNoneMatch` solleva `StoreUnexpectedResponseException`; un tag che non ha la forma `"..."` o `W/"..."` (vuoto, con spazi o virgolette interne, con controlli, oltre 255 caratteri) solleva `ArgumentError` prima della chiamata. Un `ETag` ricevuto non valido, ripetuto o multiplo non è un errore: `etag` è `null` e la lettura successiva sarà completa, così il ciclo qui sopra non solleva mai `ArgumentError`.
- Il tag degli **utenti** vale per **una pagina**: per sapere se qualcosa è cambiato va ricontrollata ogni pagina (`listUsers` con il proprio `cursor` e tag). `users()` legge sempre tutto.
- Tutte le letture contano nel limite di **600 richieste al minuto** per chiave, anche quando rifiutate: con `429` aspettare `retryAfter` (`StoreRateLimitedException`). Con un sondaggio al minuto di sei chiamate si resta molto sotto.
- **Dati di sola lettura:** ogni mappa e lista letta da una risposta (campi `Json`, liste, `raw`, a ogni profondità) è non modificabile: un tentativo di modifica solleva `UnsupportedError`. Per cambiarla se ne fa una copia. Vale anche per i modelli di ordini, prenotazioni ed eventi; un modello costruito a mano da una tua mappa tiene la tua mappa.
- **Flussi paginati** (`users`, `integrationOrders`, `tableReservations`): se il cloud risponde con `next` uguale al cursore appena usato il flusso termina con `StoreUnexpectedResponseException` invece di ripetersi all'infinito.
- I modelli tipizzano solo i campi stabili di primo livello (`id`, nomi, stato, date, `features`, `languages`, `integrations`, `address`, `license`, `openingHours`, `devices`, `dealerSettings`, per gli utenti `username`, `role`, `status`, `pin`, `placeIds`, `companyIds`, `pos`...); tutto il resto (cataloghi come `taxes` o `promotions`, permessi) è in `raw`, la mappa originale. Campi sconosciuti non fanno fallire la lettura e un campo opzionale mancante è `null` (liste e mappe vuote). `StoreUserRole` (`e`, `pa`, `ca`, `sa` o `unknown(value)`) e `StoreUserStatus` (`active`, `disabled` o `unknown(value)`) non sono `enum` perché il cloud può aggiungere valori: un ruolo sconosciuto non va fatto entrare, un utente `disabled` nemmeno.

### Credenziali (§2)

Gruppo (`integrations.*.apiKey`, `legacyApiKey`), punto vendita (`integrations`, `devices[].automaticCashPassword`) e utenti (`pin`) arrivano **in chiaro**. La libreria non li scrive mai in `toString` (mostrano solo identificatori, nomi e conteggi), né nei messaggi d'errore (un documento malformato non viene citato); non li salva. Restano all'applicazione:

- conservarli **cifrati** a riposo, mai in log, crash report o strumenti di monitoraggio; non scrivere nei log nemmeno `raw`, i corpi delle risposte e gli `ETag`;
- ai dispositivi del negozio dare solo la credenziale che serve a quel dispositivo, mai la risposta intera e **mai `legacyApiKey`** (vale per tutto il gruppo);
- su `StoreUnauthenticatedException` (`401`) cancellare insieme alla chiave di negozio anche le credenziali conservate;
- se il server è compromesso, avvisare subito: revocare la chiave non invalida le credenziali già scaricate.

## Sviluppo

```sh
dart pub get
dart analyze --fatal-infos
dart format --set-exit-if-changed .
dart run tool/coverage.dart   # test + copertura delle righe di lib/ al 100%
```

I test usano `package:test` contro un `HttpServer` finto su porta effimera, con orologio e timer simulati.
