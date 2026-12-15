# flood_store_sdk

Libreria Dart con cui il **server di punto vendita** parla con Flood Cloud: client HTTP delle chiamate `/v1/store-context`, errori tipizzati, attivazione, eventi in tempo reale (stream SSE) e un consumatore che applica le regole del registro eventi.

Il **contratto** è [`doc/Store-API.md`](../doc/Store-API.md): la libreria lo implementa e non aggiunge comportamenti. In caso di dubbio fa fede quel documento.

- Solo `dart:io`, `dart:convert`, `dart:async`, `dart:math` a runtime: nessuna dipendenza.
- Aree coperte da questa versione (0.3.0): attivazione e contesto (§4.1, §4.2), configurazione (§4.3-§4.8), catalogo (§4.9), eventi (§4.18), ordini delle integrazioni (§4.16), prenotazioni dei tavoli (§4.17). Le altre aree del §4 arrivano nei passi successivi.

## Installazione

Come dipendenza git, fissata a un tag di rilascio (`store-sdk-vX.Y.Z`):

```yaml
dependencies:
  flood_store_sdk:
    git:
      url: https://github.com/DemetraSolutions/flood-cloud.git
      path: store-sdk
      ref: store-sdk-v0.3.0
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
| `StoreForbiddenException` | altri `403` (`FORBIDDEN`, `FEATURE_DISABLED`; con `details` il campo condiviso del catalogo) |
| `StoreOperatorNotAllowedException` | `403 OPERATOR_NOT_ALLOWED`: operatore di una scrittura non valido; **non** è una `StoreForbiddenException` |
| `StorePreconditionFailedException` | `412`: la voce non è più alla versione dell'`If-Match`; rileggere e riapplicare |
| `StoreNotFoundException` | `404` |
| `StoreConflictException` | `409` (`details`; `isEventsExpired`) |
| `StorePayloadTooLargeException`, `StoreUnsupportedMediaTypeException` | `413`, `415` |
| `StoreValidationException` | `422` (`details` nomina i campi) |
| `StoreRateLimitedException` | `429`: attendere `retryAfter` e rimandare la stessa chiamata |
| `StoreServiceUnavailableException` | `503`: nulla è stato salvato; `retryAfter` o attesa crescente |
| `StoreServerException` | altri `5xx` |
| `StoreNetworkException` | rete caduta o timeout (`isTimeout`) |
| `StoreUnexpectedResponseException` | stato non previsto (`400`, redirect) o corpo non conforme o troppo grande. **Nel catalogo**, una scrittura la cui risposta non ha un `ETag` forte valido (o, in creazione, una `Location` valida) può essere **già stata salvata**: una creazione si ripete con la **stessa** `idempotencyKey`; una modifica, un cestino o un ripristino si rileggono (ripetere con il vecchio `If-Match` darebbe `412`) |
| `StoreInvalidKeyException` | la chiave del `keyProvider` non ha il formato di una chiave di negozio: fatale, nessuna richiesta è partita |
| `StoreMalformedEventException` | un evento della pagina non ha la forma documentata (`seq`, `requestId`) |

Scrivere nei log `statusCode`, `code` e `requestId`, mai il corpo di una risposta con dati dei clienti.

## Ordini e prenotazioni

`listIntegrationOrders`/`integrationOrders` (tutte le pagine), `getIntegrationOrder`, `putIntegrationOrder`, `markIntegrationOrderReceived`, `updateIntegrationOrderStatus`, `deleteIntegrationOrder`; `listTableReservations`/`tableReservations`, `putTableReservation`, `deleteTableReservation`. I modelli tengono anche la mappa originale (`raw`) per i campi non nominati. Per gli ordini delle API pubbliche si usano `lines` (centesimi) e `updateIntegrationOrderStatus`; per le prenotazioni pubbliche `cloudId` al primo salvataggio e `version` in ogni `PUT`.

## Catalogo

Il catalogo del punto vendita (§4.9) è nello spazio `client.catalog`. Le letture non chiedono l'operatore; le scritture sì.

| Chiamata | Risultato |
|---|---|
| `listProducts({limit, cursor, family, updatedSince})` (`limit` 1-50) | `StorePage<StoreProduct>` |
| `products({limit, family, updatedSince})` | `Stream<StoreProduct>` su tutte le pagine |
| `getProduct(id)` | `StoreVersioned<StoreProduct>` (valore + `etag`) |
| `listCategories` / `categories` (`limit` 1-100, `updatedSince`) | `StorePage` / `Stream<StoreCategory>` |
| `categoryTree({ifNoneMatch})` | `StoreConditional<List<StoreCategoryNode>>` (`304`; `409 categories/tooMany` è `StoreConflictException`) |
| `getCategory(id)` | `StoreVersioned<StoreCategory>` |
| `listDepartments` / `departments` (`limit` 1-100) | `StorePage` / `Stream<StoreDepartment>`; `403 FEATURE_DISABLED` è `StoreForbiddenException` |
| `listBrands` / `brands`, `getBrand(id)` | `StoreBrand` (`updatedSince`, disattivate comprese) |
| `listAttributeGroups` / `attributeGroups`, `getAttributeGroup(id)` | `StoreAttributeGroup` (sola lettura) |
| `createProduct(body, operatorId:, idempotencyKey:)` | `StoreCreated<StoreProduct>` (valore, `etag`, `id` della `Location`) |
| `updateProduct(id, patch, operatorId:, ifMatch:)` | `StoreVersioned<StoreProduct>` (nuovo `etag`) |
| `duplicateProduct(id, operatorId:, idempotencyKey:)` | `StoreCreated<StoreProduct>` (la copia) |
| `trashProduct` / `restoreProduct(id, operatorId:, ifMatch:)` | `StoreVersioned<StoreProduct>` |
| `createCategory` / `createBrand` | `StoreCreated<...>` |
| `updateCategory` / `updateBrand(id, patch, operatorId:, ifMatch:)` | `StoreVersioned<...>` |
| `deleteCategory` / `deleteBrand(id, operatorId:)` | `void` (`204`; `409` è `StoreConflictException`) |

- **Prezzi in unità di valuta decimali** (`gross: 12.2` è 12,20 euro), **non in centesimi** come gli altri importi: `StorePrice.net`/`gross` sono `num`. Non confrontarli con `==` dopo i calcoli; arrotondare alla valuta prima di mostrarli o sommarli.
- I modelli tipizzano i campi stabili (`id`, nomi per lingua, `enabled`, `editable`, `trashed`, `updatedAt`, `prices`...); il resto (barcode, `places`, `stock`, componenti...) è in `raw`, non modificabile a ogni profondità. Campi sconosciuti sono tollerati. `toString` mostra solo gli identificatori.
- Limiti (`limit`), `family` e identificatori (24 caratteri esadecimali) sono controllati prima della chiamata: `ArgumentError`, nessuna richiesta. `updatedSince` (`DateTime`) è inviato in UTC ISO 8601 **troncato ai millisecondi** (il cloud accetta al massimo 3 decimali: un `DateTime.now()` con microsecondi darebbe `422`); lo stesso vale per ogni data inviata dalla libreria (`from`, `to`, `eta`, `dateFrom`, `deliveryDate`).
- Gli stream di tutte le pagine terminano con `StoreUnexpectedResponseException` se il cloud risponde con il cursore appena usato.

### Scritture

- **Operatore.** Ogni scrittura richiede `operatorId` (24 caratteri esadecimali dell'utente alla cassa), inviato come `X-Operator-Id`; è controllato prima dell'invio (`ArgumentError`, il valore non compare nel messaggio). Il cloud lo verifica (utente attivo del negozio con il permesso di scrittura dei prodotti) e per **ogni** motivo risponde `403 OPERATOR_NOT_ALLOWED` = `StoreOperatorNotAllowedException`: mostrare "operatore non autorizzato", non riprovare, non dedurre "utente inesistente". L'operatore è **dichiarato**, non autenticato: **verificare il PIN prima di scrivere**.
- **Creazioni** (`createProduct`, `createCategory`, `createBrand`, `duplicateProduct`): `idempotencyKey` obbligatoria, un UUID (il cloud accetta solo UUID: altro è `ArgumentError`). `newIdempotencyKey()` (senza parametri) ne genera uno v4 con `Random.secure()`. Si genera **una volta per creazione voluta** e si conserva finché non si conosce l'esito: la stessa chiave con lo stesso corpo risponde come la prima volta, con un corpo diverso `409`; le chiavi valgono 24 ore. Il risultato ha il valore, l'`etag` e l'`id` della `Location`.
- **Aggiornamenti** (`update*`, `trashProduct`, `restoreProduct`): `ifMatch` obbligatorio, l'`etag` dell'ultima lettura o scrittura (un tag forte `"..."`, altrimenti `ArgumentError`). `patch` è un JSON Merge Patch **costruito dall'applicazione**: la libreria non inventa campi.
- **Flusso `412`.** Se la voce è cambiata la scrittura dà `StorePreconditionFailedException`: rileggere con `getProduct`/`getCategory`/`getBrand` (nuovo `etag`), riapplicare la modifica e ritentare **una volta**; con `409` (`StoreConflictException`) la voce è nel cestino o cambiata durante la scrittura.
- **Campi che il negozio non scrive.** Prodotti: `simpleCost`, `suppliers`, `image`, `gallery`; categorie: `image`, `icon`; marche: `image`. Se uno di questi nomi è tra le chiavi di primo livello del corpo la libreria solleva `ArgumentError` (con il nome del campo, mai il valore) e non invia nulla; non toglie mai nulla in silenzio. Un corpo con valori non JSON (per esempio un `DateTime`) è `ArgumentError` senza citarne il contenuto. Il cloud limita il corpo del prodotto a 256 KB e quello della categoria a 128 KB (`413`).
- **Limite.** 120 scritture al minuto per chiave (le scritture di contatti e carte contano insieme): `429` = `StoreRateLimitedException` con `retryAfter`. **Nessuna scrittura è ritentata dalla libreria**: se la risposta si perde (`StoreNetworkException`, `5xx`) una creazione si ripete con la **stessa** `idempotencyKey`; un aggiornamento si rilegge e, se serve, si ripete con `ifMatch`.
- **Voci "per tutti" e condivise.** Una voce condivisa con altri punti vendita accetta solo i campi del proprio punto vendita: gli altri danno `403 FORBIDDEN` con `details` (`notAllowed`). `editable` e `placeEditable` dicono in anticipo che cosa si può cambiare.

### Primo scaricamento e aggiornamento incrementale

La libreria non ha un'utilità di sincronizzazione: l'algoritmo del §4.9 si scrive con gli stream.

```dart
DateTime? maxDate(DateTime? a, DateTime? b) =>
    a == null ? b : (b == null || a.isAfter(b) ? a : b);

// 1. Primo scaricamento (configurazione del gruppo, poi catalogo).
final group = await client.group();                       // listini, aliquote, lingue, funzioni
DateTime? lastCategory, lastProduct;
final categoryIds = <String>{}, productIds = <String>{};
await for (final c in client.catalog.categories()) {
  await db.saveCategory(c);
  categoryIds.add(c.id);
  lastCategory = maxDate(lastCategory, c.updatedAt);
}
await for (final d in client.catalog.departments()) { await db.saveDepartment(d); } // solo con `cash`
await for (final p in client.catalog.products(limit: 50)) {
  await db.saveProduct(p);
  productIds.add(p.id);
  lastProduct = maxDate(lastProduct, p.updatedAt);
}

// 2. Aggiornamento incrementale (periodico): dal piu' grande updatedAt conservato.
await for (final p in client.catalog.products(limit: 50, updatedSince: lastProduct)) {
  // La voce con lo stesso updatedAt torna: si confronta per id.
  if (p.trashed || !p.enabled) {
    await db.removeProduct(p.id);   // toglierla dalle vendite
  } else {
    await db.saveProduct(p);        // sostituire
  }
  lastProduct = maxDate(lastProduct, p.updatedAt);
}
// ...lo stesso per categories(updatedSince: lastCategory), brands, attributeGroups.
```

- Si conserva il **più grande `updatedAt`** per ciascun elenco (prodotti, categorie, marche...). Salvarlo **dopo** aver scritto le voci, mai prima.
- Con `updatedSince` tornano anche le voci **disattivate** (`enabled: false`) e **nel cestino** (`trashed: true`): vanno tolte dalle vendite. Senza `updatedSince` i prodotti nel cestino non ci sono.
- Un prodotto modificato mentre si leggono le pagine passa in fondo all'elenco: si legge una volta in più, mai si perde.
- **Voci che escono dal perimetro.** L'incrementale **non** segnala una voce che esce dal punto vendita (per esempio il suo punto vendita è tolto dalla disponibilità) né una **categoria eliminata**: non compaiono più né in elenco né come cestinate. Serve una **rilettura completa periodica** (per esempio notturna): ricostruire l'elenco leggendo tutti gli stream senza `updatedSince` e scartare gli id non più presenti (`productIds`, `categoryIds` qui sopra). È anche la rete di sicurezza per le voci scritte da programmi che non aggiornano `updatedAt`.
- Tutte le chiamate contano nel limite di 600 richieste al minuto per chiave: con pagine da 50 prodotti un catalogo grande richiede molte richieste, quindi leggere a ritmo moderato e attendere `retryAfter` su `429`.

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
