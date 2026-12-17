# flood_store_sdk

Libreria Dart con cui il **server di punto vendita** parla con Flood Cloud: client HTTP delle chiamate `/v1/store-context`, errori tipizzati, attivazione, eventi in tempo reale (stream SSE) e un consumatore che applica le regole del registro eventi.

Il **contratto** è [`doc/Store-API.md`](../doc/Store-API.md): la libreria lo implementa e non aggiunge comportamenti. In caso di dubbio fa fede quel documento.

- Solo `dart:io`, `dart:convert`, `dart:async`, `dart:math` a runtime: nessuna dipendenza.
- Aree coperte da questa versione (0.7.0): attivazione e contesto (§4.1, §4.2), configurazione (§4.3-§4.8), catalogo (§4.9), contatti, gruppi di contatti e carte fedeltà (§4.10), vendite (§4.11), note di credito (§4.13), stato dei tavoli (§4.12), eventi (§4.18), ordini delle integrazioni (§4.16), prenotazioni dei tavoli (§4.17). Le altre aree del §4 arrivano nei passi successivi.

## Installazione

Come dipendenza git, fissata a un tag di rilascio (`store-sdk-vX.Y.Z`):

```yaml
dependencies:
  flood_store_sdk:
    git:
      url: https://github.com/DemetraSolutions/flood-cloud.git
      path: store-sdk
      ref: store-sdk-v0.7.0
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
| `StoreConflictException` | `409` (`details`; `isEventsExpired`; `isIdempotencyPending` e `isIdempotencyKeyReused` per le scritture di carte e punti) |
| `StorePayloadTooLargeException`, `StoreUnsupportedMediaTypeException` | `413`, `415` |
| `StoreValidationException` | `422` (`details` nomina i campi) |
| `StoreRateLimitedException` | `429`: attendere `retryAfter` e rimandare la stessa chiamata |
| `StoreServiceUnavailableException` | `503`: nulla è stato salvato; `retryAfter` o attesa crescente |
| `StoreServerException` | altri `5xx` |
| `StoreNetworkException` | rete caduta o timeout (`isTimeout`); il messaggio ha metodo e un modello del percorso (`POST /v1/store-context/contacts/{id}/fidelity-cards/{id}/points-adjustments`), **mai** la query né i codici; `causeType` è solo il nome del tipo dell'errore originale (l'oggetto non è conservato, il suo testo può citare l'URL) |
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

## Contatti e carte fedeltà

Contatti, gruppi di contatti e carte fedeltà avanzate (§4.10) sono nello spazio `client.customers` (`StoreCustomers`). Sono **dati dell'intero gruppo**, non del solo punto vendita. Le letture non chiedono l'operatore; le scritture sì, e **con il permesso di scrittura sui contatti** (`permissions.contacts.w`, non quello dei prodotti): altrimenti `StoreOperatorNotAllowedException`. Valgono le regole di "Scritture" del catalogo (operatore dichiarato e non autenticato: verificare il PIN; `ifMatch`, `idempotencyKey`, nessun ritentativo, `412`) e **lo stesso limite di 120 scritture al minuto per chiave** del catalogo.

| Chiamata | Risultato |
|---|---|
| `listContacts({limit, cursor, sort, q, kind, contactGroupId, trashed, updatedSince})` (`limit` 1-50) / `contacts(...)` | `StorePage<StoreContact>` / `Stream<StoreContact>` su tutte le pagine |
| `getContact(id)` | `StoreVersioned<StoreContact>` (valore + `etag`, con `warnings` dei duplicati) |
| `createContact(body, operatorId:, idempotencyKey:)` | `StoreCreated<StoreContact>` |
| `updateContact(id, patch, operatorId:, ifMatch:)` | `StoreVersioned<StoreContact>` (merge patch: gli oggetti si fondono, **le liste si mandano intere**) |
| `trashContact(id, operatorId:, ifMatch:)` | `StoreContact` cestinato (il negozio non può ripristinarlo né eliminarlo) |
| `adjustContactPoints(contactId, code, delta:, reason:, operatorId:, idempotencyKey:)` | `StoreContactPoints` (`code`, `points` dopo la rettifica) |
| `listContactGroups({limit, cursor, sort, q, updatedSince})` (`limit` 1-100) / `contactGroups(...)` | `StoreContactGroup` (sola lettura) |
| `listFidelityCards({limit, cursor, sort, code, cardTypeId, enabled, updatedSince})` (`limit` 1-100) / `fidelityCards(...)` | `StoreFidelityCard` |
| `getFidelityCard(id)` | `StoreVersioned<StoreFidelityCard>` |
| `listFidelityCardMovements(id, {limit, cursor})` (`limit` 1-100) / `fidelityCardMovements(id)` | `StoreFidelityMovement`, dal più recente |
| `createFidelityCard(code:, cardTypeId:, enabled:, initialBalance:, initialPoints:, contactIds:, operatorId:, idempotencyKey:)` | `StoreCreated<StoreFidelityCard>` |
| `updateFidelityCard(id, cardTypeId:, enabled:, operatorId:, ifMatch:)` | `StoreVersioned<StoreFidelityCard>` (il codice non cambia mai) |
| `adjustFidelityCard(id, balanceDelta:, pointsDeltas:, reason:, operatorId:, idempotencyKey:)` | `StoreFidelityCard` con i saldi **dopo** la rettifica |

- **Parametri controllati prima della chiamata** (`ArgumentError`, nessuna richiesta, il valore **non** compare mai nel messaggio): `limit`, `sort` (solo i nomi dell'elenco del §4.10, con `-` davanti per il decrescente), `q` (1-100 caratteri per i contatti, 1-64 per i gruppi), `kind` (`StoreContactKinds`), identificatori (24 esadecimali, o `A-Za-z0-9_-` fino a 64 per tipo e raccolta), `code` di una carta (1-64 caratteri, senza caratteri di controllo né `|` né solo punti), importi, `reason` (1-200), al massimo 20 raccolte e 20 contatti. `updatedSince` è inviato in UTC al millisecondo.
- **Importi in unità di valuta decimali** (`12.5` è 12,50 euro), come i prezzi del catalogo, con **al massimo due decimali**: la libreria applica la regola del cloud (`(v * 100).round() / 100 == v`) prima di inviare. Un valore calcolato come `0.1 + 0.2` è rifiutato: arrotondarlo con `(x * 100).round() / 100`. Credito e rettifica: da 0,01 (o da -1.000.000) a 1.000.000; `balanceDelta` e i delta dei punti non sono mai zero; i punti iniziali partono da 1.
- **Il `code` di una carta nella rettifica dei punti** (`adjustContactPoints`) è il `code` di `StoreContactCard`, e viaggia come **un solo segmento** di percorso codificato (`/`, `?`, `#`, spazi, `%` sono sicuri). Per il codice di una **carta avanzata** il cloud risponde `409` (`code`/`advancedCard`): si usa `adjustFidelityCard`. Mai sotto zero: `409` (`points`/`insufficient`).
- **Contatti.** Per scollegare o collegare i codici di carta si manda in `updateContact` `fidelityCards` con **l'elenco completo** (`[{'code': ...}]`, al più 20): i punti di una carta semplice non si scrivono così ma con `adjustContactPoints`. `profilingOptOut` si può mandare solo `true` (il rifiuto della profilazione alla cassa); `false` è `ArgumentError` e, se arrivasse al cloud, `422`: toglierlo spetta al backoffice. `account.email` e `account.phone` sono unici nel gruppo (`409`, `taken`).
- **Primo scarico e aggiornamento dei contatti.** Si salva l'istante di **inizio** dello scarico; il primo scarico è `contacts(limit: 50)` (senza `updatedSince` i contatti nel cestino non ci sono). Poi `contacts(updatedSince: <istante>)`: tornano nuovi, modificati e **cestinati** (`trashed: true`, da togliere dalla copia locale). Un contatto eliminato per sempre dal backoffice non compare più: serve la **rilettura completa periodica**. Lo stesso vale per i gruppi (l'elenco è breve: rileggerlo tutto).

### Le carte e la regola della cache

`updatedSince` filtra per la data di modifica della **carta**, che cambia solo con la creazione e con i cambi di tipo e di stato, **non** quando cambiano credito e punti (vendite, ricariche, rettifiche). Quindi:

1. **Primo scarico** `fidelityCards(limit: 100)`; poi `fidelityCards(updatedSince: <inizio dello scarico precedente>)` porta solo le carte nuove, attivate o disattivate o con un altro tipo: **non** dice che un saldo è cambiato.
2. **Mai fidarsi del saldo della copia locale per un pagamento con il credito o un riscatto**: alla cassa si rilegge la carta per codice con `listFidelityCards(code: <codice letto>)` (una chiamata) e si usa quel saldo. Dopo ogni scrittura `adjustFidelityCard` restituisce già i saldi aggiornati.
3. **Rilettura completa periodica** dell'elenco, per riallineare i saldi della copia locale ai soli fini di visualizzazione. Il `code` cerca il testo esatto (le maiuscole contano; gli spazi ai lati di un codice memorizzato dal legacy sono ignorati).

### Le scritture che muovono valore: rettifiche, ricariche, punti

`createFidelityCard` (con `initialBalance` o `initialPoints`), `adjustFidelityCard` e `adjustContactPoints` **muovono denaro o punti**. Il flusso corretto dell'applicazione:

1. Generare `newIdempotencyKey()` **una sola volta per l'operazione voluta** (per esempio quando l'operatore conferma la ricarica) e **conservarla** (anche su disco) finché l'esito non è noto.
2. Se la risposta si perde (`StoreNetworkException`, timeout, `5xx`): **ripetere la stessa chiamata con la stessa chiave**. Il cloud applica l'operazione **una sola volta** e ripete la prima risposta. **Mai una chiave nuova per la stessa operazione**: sarebbe una seconda ricarica.
3. Per la creazione e la rettifica **delle carte** e per la rettifica dei **punti di una carta semplice** il cloud tiene la chiave per 24 ore anche se la prima richiesta non è mai finita: la ripetizione dà `409` con `StoreConflictException.isIdempotencyPending` e **non applica nulla**. **Non riprovare e non cambiare chiave**: per una carta avanzata leggere i movimenti (`listFidelityCardMovements`, dal più recente; quelli del negozio hanno `operator.store: true`) e la carta (`getFidelityCard`); per una carta semplice, che non ha un elenco di movimenti, **rileggere il contatto** (`getContact`) e confrontare i punti della carta (`StoreContactCard.points`) con quelli prima della rettifica. Solo dopo decidere con l'operatore. Un `409` senza dettagli sulla stessa chiave vuol dire che la prima richiesta è ancora in corso: attendere e ripetere con la stessa chiave.
4. `StoreConflictException.isIdempotencyKeyReused`: la chiave è già stata usata con un corpo **diverso**. È un errore dell'applicazione (una chiave per operazione voluta); nulla è stato applicato.
5. `409` con `balance`/`insufficient` o `points.<id>`/`insufficient`: il credito o i punti andrebbero sotto zero; `balance`/`notEmpty` su `updateFidelityCard`: prima azzerare il credito con una rettifica; `code`/`taken` in creazione: il codice esiste già.

Una creazione la cui risposta non ha un `ETag` forte o una `Location` valida lancia `StoreUnexpectedResponseException` ma può essere **già stata salvata**: ripetere con la stessa chiave. Le rettifiche non richiedono l'`ETag` nella risposta (restituiscono la carta con i saldi dopo la rettifica): la versione della carta non cambia con credito e punti.

### Dati personali

Contatti, nomi, e-mail, telefoni, codici fiscali, indirizzi, note e **codici delle carte** (ciò che il cliente mostra alla cassa) sono dati personali: **mai nei log**. Nessun `toString` dei modelli di questa sezione mostra altro che identificatori e conteggi (nemmeno `StoreContactCard.code`), e nessun errore cita il corpo di una risposta, il testo `q` o un codice. Registrare `statusCode`, `code` e `requestId`; la tracciabilità delle scritture è nel registro attività del cloud (`X-Operator-Id` è un'indicazione dell'operatore, non una prova).

## Vendite

Le vendite (§4.11) sono nello spazio `client.sales` (`StoreSales`). Il negozio invia le vendite fatte dalla cassa (anche **giorni dopo**, se è stato offline), le rettifica, registra resi e annulli ed elimina i preventivi che rielabora. Vede e scrive **solo le vendite del proprio punto vendita**: quella di un altro non esiste (`StoreNotFoundException`).

| Chiamata | Risultato |
|---|---|
| `createSale(body)` | `StoreSaleCreation`: `StoreSaleRecorded` (`created` per `201`, `existed` per `200`, con `receipt`, `etag`, `id`) oppure `StoreSaleTombstone` (preventivo eliminato, vedi sotto) |
| `searchSales({timestampId \| receiptNumber, reportNumber, serialNumber \| contactId, limit})` / `searchSalesStream(...)` | `StorePage<StoreSale>` / `Stream<StoreSale>`, dalla più recente; **una sola** ricerca, `limit` 1-10, `next` sempre `null` |
| `getSale(id)` | `StoreVersioned<StoreSale>` |
| `updateSale(id, patch, {ifMatch})` | `StoreVersioned<StoreSale>` (merge patch: `operatorId`, `payments`, `customer`, `fidelityCardCode`, `fiscalReceiptInfo`, `lotteryCode`; righe e totali non cambiano) |
| `refundSale(id, refund, {ifMatch})` | `StoreSaleRefundResult` (`created`/`existed`, `sale`, `refund`, `etag`, `timestampId` della `Location`) |
| `cancelSale(id, cancellation, {ifMatch})` | `StoreSaleCancellationResult` (`created`/`existed`, `sale`, `etag`) |
| `deleteSale(id, {ifMatch})` | `void` (`204`); solo vendite **non fiscali** |

- **Corpi.** Sono `Json` con la forma dell'esempio del §4.11; l'oggetto prodotto di ogni riga è quello della cassa e si manda **intero**. Prima della richiesta si controlla solo ciò che è semplice e certo (`ArgumentError`, il valore **non** compare mai nel messaggio, nessuna richiesta): `timestampId` (1-64 caratteri `A-Z a-z 0-9 . _ : -`, non fatto di soli punti), `date`, `receiptType` (`StoreReceiptTypes`), `products` (1-500 righe e, **contando modificatori e selezioni dei menu, al più 500**), `operatorId` (24 esadecimali o `null`), un `patch` non vuoto, `ifMatch` (`ETag` forte), un corpo JSON che non supera **1 MiB** (1.048.576 byte, come il cloud); il corpo è copiato in profondità prima dei controlli e si invia esattamente la copia controllata. Il resto lo giudica il cloud (`StoreValidationException` con i percorsi dei campi). Una `DateTime` in `date`, `checkoutStartedAt` o `fiscalReceiptInfo.date` è inviata in UTC al millisecondo; un testo è inviato com'è. **Importi in unità di valuta decimali** (`12.2`, non `1220`).
- **Il cloud non rifiuta mai una vendita per una regola di business** (carta non attiva, prodotto sconosciuto, totali che non tornano, reso oltre il venduto): la salva e registra un'**anomalia** per il backoffice; `receipt.checks` ne dà il numero e `hasDifferences`. Si rifiuta solo un corpo malformato (`422`), una chiave non valida, un corpo troppo grande (`413`) e il limite (`429`). **La cassa fa fede sui totali.**
- **Idempotenza sulla chiave naturale, senza `Idempotency-Key`**: la vendita è il suo `timestampId` **nel punto vendita**, il reso il proprio `timestampId`, l'annullo lo stato della vendita. **Rimandare la stessa operazione è sempre sicuro**: risponde `200` (`created: false`) con l'esito della prima, senza scrivere altro (per una vendita con lo stesso `timestampId` ma un corpo diverso il cloud registra l'anomalia `duplicateDiffers` e non dà mai `409`). Non c'è `X-Operator-Id`: l'operatore è nel corpo (`operatorId`) e il cloud non rifiuta mai per lui.
- **Un preventivo eliminato non torna.** La cassa dà alla vendita rielaborata un **nuovo** `timestampId`. Se la coda reinvia la creazione di un preventivo già eliminato, `createSale` restituisce `StoreSaleTombstone` (`200`, nessuna vendita, nessun effetto, mai un errore): l'elemento della coda è **già gestito**.
- **Fattura dalla vendita.** Con `receiptType: 'invoice'` (e il cliente in `customer.contactId`) il cloud crea e numera il documento nella stessa transazione: `receipt.invoice` (`StoreSaleInvoice`) dà `documentId`, `number`, `prefixSuffix` con `prefixSuffixPosition`, `year` e `sendStatus`; `invoice.printedNumber` è il numero da stampare (`FE42`, `42FE` o `42`). `invoice` è `null` per ogni altra vendita e quando la fattura non si è potuta fare (senza cliente, data fuori finestra: lo dice un'anomalia). `sendStatus: 'notQueued'` si corregge **rimandando la stessa vendita**: rimette in coda senza un secondo documento né un nuovo numero. Ogni fattura passa da un budget di **60 al minuto** per chiave (oltre, `429`). Una vendita `invoice` non si elimina: si annulla. Il dettaglio (`getSale`) e le ricerche portano `invoice` (`StoreSale.invoice`): è da lì che si ricava il `documentId` per le note di credito.
- **Resi per riga.** Il reso nomina le righe con l'`index` di `StoreSaleLine.index` (la **posizione stabile**: le righe di una vendita non cambiano mai), `quantity` > 0 e, se c'è, `productId` uguale a quello della riga. È **parziale e ripetibile**, ogni reso con il proprio `timestampId`; `StoreSaleLine.returned` dice quanto è già reso. Una vendita ha al più 200 elementi tra resi e annullo (`StoreConflictException`, `refund`/`refundsLimit`). `Location` deve essere `.../sales/<id>/refunds/<timestampId>`.
- **Annullo.** `cancelSale` porta la vendita a `canceled`, riporta il magazzino com'era e storna tutta la fidelity; è idempotente per stato (`200` se era già annullata).
- **Eliminazione.** Solo per una vendita **non fiscale** senza numero di scontrino, cioè il preventivo che la cassa rielabora. Una vendita fiscale, in una fattura riepilogativa o `invoice` è `409`: si annulla.
- **`If-Match` facoltativo** su rettifica, reso, annullo ed eliminazione: con l'`ETag` letto per ultimo, se la vendita è cambiata il cloud risponde `412` (`StorePreconditionFailedException`: rileggere e riapplicare); **senza**, vale l'ultima scrittura. Una cassa che torna online dopo giorni non ha un `ETag` fresco: per rettifiche, annulli e resi di una vendita mai modificata da altri conviene l'ultima scrittura; usare `ifMatch` quando più casse possono toccare la stessa vendita.
- **Limiti.** **600 scritture al minuto per chiave** (creazioni, rettifiche, resi, annulli, eliminazioni), separate da quelle del catalogo e dei contatti; le letture contano solo nelle 600 richieste generali. Alla `429` si attende `retryAfter` e si **rimanda la stessa richiesta**: non serve un invio a lotti. Le fatture hanno in più il budget di 60 al minuto.
- **Dati personali.** Le vendite puntano a clienti, carte e codici lotteria. Nessun `toString` mostra il codice della carta, il codice lotteria, la nota, il cliente, i nomi dei prodotti o i numeri fiscali (solo `id`, `timestampId` e conteggi), e nessun errore cita il corpo. Non scriverli nei log.

### La coda in uscita (outbox) del negozio

La cassa può restare offline per giorni. La libreria **non ritenta mai una scrittura**: lo schema che regge è una **coda in uscita** dell'applicazione.

1. **Salvare l'operazione nella stessa transazione locale della vendita**: ogni operazione (creazione, rettifica, reso, annullo, eliminazione) è una riga della coda con il corpo **già completo** (il `timestampId` è deciso dalla cassa e non cambia mai).
2. **Inviare in ordine per vendita**: la creazione prima di rettifiche, resi e annulli di quella vendita (servono l'`id` della risposta della creazione, o `searchSales(timestampId: ...)` per ritrovarlo). Vendite diverse possono andare in parallelo, entro i 600 al minuto.
3. **Errore di rete, timeout (`StoreNetworkException`), `5xx` o `429`/`503`**: **tenere** l'elemento e ritentare più tardi con attesa crescente (e `retryAfter` quando c'è). La chiave naturale rende la ripetizione sicura: il cloud risponde `200` per una vendita, un reso o un annullo già registrati. Se una risposta `201` è andata persa, la ripetizione dà `200` con la stessa risposta.
4. **`4xx` di validazione (`422`, `409`, `413`, `404`)**: **non riprovare e non scartare in silenzio**. **Eccezione:** un `404` su una `deleteSale` **ripetuta** dopo una risposta `204` persa vuol dire che l'eliminazione è già avvenuta; confermarlo con `searchSales(timestampId: ...)` che non trova nulla, poi chiudere l'elemento. Mettere l'elemento da parte (stato "da verificare"), **avvisare** un operatore (con `requestId` e `details`) e andare avanti con le altre vendite: un elemento bloccato non deve fermare la coda. `ArgumentError` prima della richiesta è un errore dell'applicazione, della stessa natura.
5. **`403 STORE_DISABLED` (`StoreDisabledException`)**: punto vendita non operativo; **tenere tutto** e riprovare ogni qualche minuto (le vendite si inseriscono poi dal backoffice o riprendono quando il negozio è di nuovo operativo).
6. **`401` (`StoreUnauthenticatedException`)**: la chiave non vale più; serve una **nuova attivazione**. La coda resta intatta e riparte con la nuova chiave.
7. **`412` con `If-Match`**: la vendita è cambiata da un'altra scrittura; rileggere (`getSale`), decidere se la modifica ha ancora senso e riapplicarla con il nuovo `ETag`, oppure rimandarla senza `ifMatch` (ultima scrittura). Senza `If-Match` non c'è `412`. **Per un reso o un annullo** con `412`, prima di tutto `getSale` e controllare se l'operazione è **già registrata** (`refunds` contiene il `timestampId`, oppure `fiscalState` è `canceled`): in tal caso l'elemento è fatto. Altrimenti rimandare **sempre con lo stesso `timestampId`**, mai uno nuovo (sarebbe un secondo reso). Il cloud riconosce una ripetizione prima di confrontare `If-Match`, quindi dopo una risposta persa anche con `ifMatch` si ottiene `200` (`created: false`).
8. **Rimuovere l'elemento dalla coda solo dopo la risposta di successo** (`201`, `200` o `204`), nella stessa transazione locale che registra l'esito (`id`, `receipt`, numero di fattura da stampare).

## Note di credito

Le note di credito (§4.13) sono nello spazio `client.creditNotes` (`StoreCreditNotes`; il nome è quello delle note di credito, non «documenti», perché il negozio non può fare altro con i documenti). Il negozio fa la **nota di credito di una fattura del proprio punto vendita**, totale o parziale (il reso di una fattura), e legge quella fattura per scegliere le righe. Una fattura di un altro punto vendita o di un altro gruppo non esiste (`StoreNotFoundException`); la nota di credito libera (senza fattura) non è aperta.

| Chiamata | Risultato |
|---|---|
| `getInvoice(documentId)` | `StoreInvoiceForCredit`: `id`, `displayNumber`, `date`, `total`, `lines` (`StoreInvoiceLine`: `index`, `name`, `invoiced`, `credited`, `remaining`, `net`, `discount`, `taxRate`) e `creditNotes` già fatte (`StoreCreditNoteSummary`, le più recenti per prime, al più 100) |
| `createCreditNote({timestampId, fromDocumentId, operatorId, creditLines, date, notes, prefixSuffix, loadStock})` | `StoreCreditNoteResult`: `created` (`201`) o `existed` (`200`) e `creditNote` (`StoreCreditNote`: `id`, `displayNumber`, `date`, `total`, `sendStatus`) |

- **Dalla vendita alla nota.** Una vendita `invoice` ha `invoice.documentId` (nella risposta della creazione, in `getSale` e nelle ricerche): `getInvoice(documentId)` dà le righe con quanto già ripreso; `invoice.creditLinesFor({indice: quantità})` sceglie e controlla le righe di una nota **parziale**; `createCreditNote` la fa. Una fattura le cui righe non si possono copiare ha `lines` vuote e la sua nota è `422`.
- **Totale o parziale.** Senza `creditLines` la nota è **totale**: ogni riga venduta per intero (anche le negative) e uguale alla fattura al centesimo. Con `creditLines` (`StoreCreditLine(index:, qt:)`) è parziale e gli importi sono ricalcolati dai prezzi salvati. `qt` ha il **segno della quantità fatturata** (una riga fatturata con quantità negativa si riprende con `qt` negativo) e al più la quantità fatturata in valore assoluto. Il cloud **non sottrae** le note già fatte: una seconda nota è ammessa e l'avviso spetta alla cassa, che legge `credited` e `remaining` (`creditLinesFor` rifiuta oltre `remaining`, salvo `allowBeyondRemaining: true` dopo la conferma dell'operatore). Una nota con totale non sopra zero è `422` (`total`/`incorrect`: anche una parziale che riprende solo righe negative).
- **Operatore.** La creazione richiede `operatorId` (24 esadecimali, inviato in `X-Operator-Id`) con il permesso `documents.w`: `StoreOperatorNotAllowedException` per ogni motivo, **non riprovare**. La lettura della fattura richiede solo la chiave di negozio.
- **Controlli locali** (`ArgumentError` senza il valore, nessuna richiesta): `timestampId` (1-64 caratteri `A-Z a-z 0-9 . _ : -`, non fatto di soli punti), `fromDocumentId` e `operatorId` (24 esadecimali), `creditLines` (1-500 righe, `index` da 0 a 499 una sola volta, `qt` finito, non zero, al più 1.000.000 in valore assoluto), `notes` (tagliata ai bordi, 1-200 unità UTF-16 come il cloud, senza caratteri di controllo o nascosti; a capo e tabulazioni sono ammessi) e `prefixSuffix` (1-50 unità UTF-16). La libreria **non legge la fattura da sola**: segno e limiti rispetto alla fattura li giudica il cloud (`422` `creditLines.N.qt`/`exceedsInvoiced`, `creditLines.N.index`/`incorrect`). L'anno di `date` (2000-2100 e finestra delle fatture) e i decimali di `qt` (al più 6) li giudica il cloud. `date` (`DateTime`) è inviata in UTC al millisecondo; fuori dalla finestra delle date delle fatture è `422` (`date`/`outOfRange`). `loadStock: false` non riporta la merce in magazzino (default `true`).
- **Fattura elettronica.** `sendStatus` è `null` (l'azienda non ha un hub), `queued` (in coda di invio), `notQueued` (la coda non ha risposto o l'hub non è del gruppo: rimandare la nota **non** la rimette in coda, il nuovo invio all'hub si fa dal backoffice) o lo stato raggiunto. Se la fattura elettronica ha errori **e** l'azienda invia con un hub la risposta è `422` (un dettaglio per campo e codice della regola): **non** si crea nulla né si consuma un numero; senza hub la nota si emette comunque.
- **Limiti.** Corpo al più 64 KB (con questi controlli non si raggiunge); le scritture condividono il limite di **600 al minuto** per chiave delle vendite. La nota **non è una vendita**: non crea né tocca vendite.
- **Dati personali.** Fatture e note portano clienti, nomi dei prodotti, note e importi: nessun `toString` li mostra (una nota: solo `id` e `sendStatus`; una fattura: `id` e conteggi; una riga: `index`), nessun errore cita il corpo e i messaggi di rete hanno il percorso `/v1/store-context/invoices/{id}` e `/v1/store-context/credit-notes`.

### La coda in uscita per le note di credito

La libreria **non ritenta mai** una scrittura. L'applicazione tiene la richiesta in una coda in uscita, **con il corpo completo e il `timestampId` deciso una volta sola** (anche la `date`, se la manda: il server riempie il giorno se manca e anche così la ripetizione è sicura).

1. **Stessa richiesta, stesso `timestampId`, sempre**: dopo qualunque esito incerto (rete, timeout, `5xx`, `429` con `retryAfter`, `503`, o `StoreUnexpectedResponseException` come un `201` con corpo illeggibile) si rimanda **identica** oppure si mette da parte; **mai** un `timestampId` nuovo (sarebbe una seconda nota fiscale). Il cloud non crea mai una seconda nota, anche dopo giorni.
2. **`200` (`existed`) vuol dire «già fatto»**: chiudere l'elemento e registrare la nota della risposta, come per un `201`.
3. **`409` con `timestampId reused` (`StoreConflictException.isTimestampIdReused`)**: lo stesso `timestampId` è stato usato con un corpo **diverso**: errore dell'applicazione, nulla è stato creato. **Mettere da parte** l'elemento e **avvisare** con il `requestId`: decide il backoffice. **Mai** forzarlo con un nuovo `timestampId`.
4. **`422`**: dato da correggere (righe oltre il fatturato, totale non sopra zero, data fuori finestra, errori della fattura elettronica con hub). Nulla è stato creato e nessun numero consumato. **Mai** cambiare il `timestampId` in automatico per forzarlo: la richiesta corretta, decisa da un operatore, è un'altra richiesta con un `timestampId` nuovo.
5. **`403 OPERATOR_NOT_ALLOWED`**: «operatore non autorizzato», non riprovare. **`404`**: la fattura non è di questo punto vendita. **`403 STORE_DISABLED`**: tenere tutto e riprovare più tardi. **`401`**: nuova attivazione; poi si rimanda con lo **stesso** `timestampId` (la chiave è del punto vendita: la ripetizione è sicura).
6. Rimuovere l'elemento solo dopo `201` o `200`, nella stessa transazione locale che registra `id`, `displayNumber` e `sendStatus` della nota.

## Chiusure e turni

La chiusura fiscale del giorno, i turni di cassa e i turni di lavoro (§4.14) sono nello spazio `client.cashDesk` (`StoreCashDesk`): un solo spazio per tre chiamate che hanno la stessa regola della chiave, lo stesso limite e gli stessi conflitti. Sono **solo scritture**, nella forma del vecchio sistema (stessi nomi e tipi dei campi; il backoffice e le statistiche li leggono così): nessuna lettura è aperta al negozio. Gruppo, azienda e punto vendita sono quelli della chiave: `groupId`, `companyId`, `placeId`, `companyData` e `placeData` nel corpo sono scartati in silenzio dal cloud.

| Chiamata | Risultato |
|---|---|
| `createClosure(Json)` (`POST`) | `StoreClosureResult`: `created` (`201`) o `existed` (`200`) e `closure` (`StoreClosure`: `id`, `date`, `amount`, `raw`) |
| `saveShift(shiftId, Json)` (`PUT`) | `StoreShiftResult`: `created` (`201`, nuovo) o `existed` (`200`, aggiornato o identico) e `shift` (`StoreShift`: `id`, `start`, `end`, `closed`, `movementsCount`, `raw`) |
| `saveWorkshift(workshiftId, Json)` (`PUT`) | `StoreWorkshiftResult` come sopra, con `workshift` (`StoreWorkshift`: `id`, `start`, `end`, `open`, `name`, `raw`) |

- **Idempotenza sulla chiave naturale**, nessuna `Idempotency-Key` e nessun `X-Operator-Id` (l'operatore è `userId` nel corpo: se non è un utente che il negozio legge, la voce si salva senza operatore e la scrittura non è rifiutata). La chiave è il `timestampId` della chiusura o l'`{shiftId}`/`{workshiftId}` del percorso: 1-64 caratteri `A-Z a-z 0-9 . _ : -`, **mai solo punti** (`.` e `..` nel percorso sono collassati dai client HTTP, quindi la libreria li rifiuta prima della richiesta), del punto vendita. Si decide **una volta sola** e si conserva insieme al corpo.
- **La chiusura è immutabile.** Si manda la stessa richiesta (stessa chiave, stesso corpo) quante volte serve, anche dopo giorni: `200` vuol dire «già fatto». Lo stesso `timestampId` con un corpo **diverso** è `409` (`StoreConflictException.isTimestampIdReused`): errore dell'applicazione, nulla è scritto; **mettere da parte e avvisare** con il `requestId`, mai cambiare la chiave per forzarlo.
- **Un turno si manda mentre è aperto.** Il `PUT` **sostituisce**: la cassa lo rimanda a ogni cambiamento (movimenti, conteggio) e alla chiusura, sempre con la stessa chiave. Un turno di cassa è chiuso quando `closed` è `true`, oppure quando `closed` è assente e c'è un `end` (`closed: false` con un `end` resta aperto); un turno di lavoro è aperto finché `end` è `null`. Una volta chiuso **non cambia più**: lo stesso corpo è `200`, uno diverso è `409` (`StoreConflictException.isRecordImmutable`, `closed`/`immutable` per il turno di cassa, `end`/`immutable` per il turno di lavoro): la voce è chiusa con un corpo diverso, **non rimandare nulla**, mettere da parte e avvisare, **mai** un'altra chiave.
- **Scritture concorrenti su un turno aperto.** Il cloud **non** le rifiuta e non fa confronto-e-scambio: vince l'ultima che arriva. `409 immutable` vuol dire solo «la voce è chiusa e il corpo è diverso». Per questo la coda tiene **una sola richiesta in volo per chiave** (vedi sotto).
- **Esito incerto** (rete, timeout, `5xx`, `429` con `retryAfter`, `503`, un `2xx` con corpo illeggibile): la scrittura può esserci; si rimanda **identica**. È sicuro a ogni passo. Con `503` (indice non disponibile) **nulla è scritto**.
- **Controlli locali** (`ArgumentError` senza il valore, nessuna richiesta): chiave (formato sopra) e, per la chiusura, `timestampId`, `date`, `userId` (24 esadecimali) e `amount` (numero); per il turno di cassa `start` e `userId`; per il turno di lavoro `start`; un `id` nel corpo (se c'è e non è `null`) uguale a quello del percorso; corpo fatto solo di valori JSON (numeri finiti, chiavi testuali, nessun ciclo) e al più 262.144 byte. Un `DateTime` a qualunque profondità è inviato in UTC al millisecondo; il corpo controllato è una **copia profonda** e la mappa del chiamante non è mai modificata. Il resto lo giudica il cloud (`422` con i campi: `end`/`incorrect` se prima di `start`, `end`/`required` per `closed: true` senza `end`, `date`/`maximum` oltre 24 ore nel futuro, liste e testi oltre i limiti, chiavi come `$x` o `a.b`). Le date di testo si mandano ISO in UTC (`...Z`) o senza ora: con un fuso (`+02:00`) il cloud risponde `422`.
- **Limiti.** Corpo al più 256 KB (`413`); le scritture condividono i **600 al minuto** per chiave delle vendite (`429` con `Retry-After`, prima di leggere il corpo). Mai ritentate dalla libreria.
- **Dati personali.** Non scrivere mai `raw` nei log: porta importi e l'`userId` dichiarato. Operatore, conteggi e importi non compaiono in nessun `toString` (solo `id`, `closed`/`open`, numero dei movimenti) né negli errori; i messaggi di rete hanno il percorso `/v1/store-context/closures` e `/v1/store-context/shifts/{id}` (`workshifts`).

### La coda in uscita per chiusure e turni

Come per vendite e note di credito, l'applicazione tiene la richiesta in una coda locale, **con il corpo completo e la chiave decisa una volta sola**.

1. Chiusura: si accoda quando la stampante fiscale ha chiuso il giorno e si manda; rimuovere l'elemento solo dopo `201` o `200`, nella stessa transazione che registra `closure.id`.
2. Turni: **una sola richiesta in volo per chiave**. L'ultimo stato di un turno **sostituisce** i precedenti nella coda (stessa chiave): non serve consegnare ogni versione intermedia. Dopo un esito incerto (timeout, rete, `5xx`) si rimanda **l'ultimo** corpo di quella chiave (non uno più vecchio) prima di ogni altra cosa della stessa chiave: una scrittura vecchia arrivata in ritardo può sovrascrivere lo stato intermedio solo fino all'invio successivo, e il corpo di chiusura non è mai sovrascrivibile, quindi lo stato **finale di chiusura** va sempre inviato. Dopo `201` o `200` si toglie l'elemento; un turno chiuso consegnato è definitivo.
3. `409 reused`/`immutable` persistente, `422`: non si ritenta in automatico; mettere da parte con il `requestId` e avvisare. `403 STORE_DISABLED`: tenere tutto e riprovare più tardi. `401`: nuova attivazione, poi si rimanda con le **stesse** chiavi.

## Stato dei tavoli

Il server di negozio salva nel cloud il **conto aperto di ogni tavolo** (il cloud è il **backup** da cui il POS ripristina i tavoli) e lo cancella alla chiusura (§4.12). Le chiamate sono nello spazio `client.tableStates` (`StoreTableStates`); **per scrivere si usa la coda ordinata `StoreTableStatesSync`**, le chiamate singole servono per il ripristino e per gli strumenti.

| Chiamata | Risultato |
|---|---|
| `save(tableId, savedAt:, checkout:)` | `StoreTableStateSaveResult`: `saved` o `stale` (**`stale` non è un errore**: c'è già un conto uguale o più nuovo, non si è scritto nulla) |
| `delete(tableId)` | `void` (`204`, anche se il tavolo non c'è: ripetere è sicuro) |
| `page({limit, cursor})` | `StorePage<StoreTableState>`; `limit` 1-20; una pagina può avere **meno** elementi di `limit` e avere comunque `next`: decide solo `next` |
| `restoreAll()` | `StoreTableStatesRestore` con **tutti** i conti (vedi sotto) |

- **Un conto per tavolo, non tutti insieme.** Il vecchio sistema cancellava e ricreava **tutti** i conti del punto vendita a ogni sincronizzazione (`sync-status`); qui ogni tavolo è una scrittura propria, con la sua chiave. **Un solo scrittore per punto vendita: non chiamare mai il `sync-status` del vecchio sistema** insieme a queste chiamate (cancellerebbe i conti scritti qui).
- **`PUT` dopo ogni operazione sul tavolo, `DELETE` alla chiusura** (conto pagato, tavolo eliminato o unito a un altro): un conto chiuso e non cancellato **riapre un tavolo già pagato** al ripristino.
- **`savedAt`** è l'istante in cui la cassa ha salvato il conto, in millisecondi, **secondo l'orologio del POS**: deve **crescere a ogni salvataggio dello stesso tavolo** (monotono per tavolo; con un orologio che torna indietro il cloud risponde `stale` e non salva) e non può superare di **più di 5 minuti** l'ora del cloud (`422`, `savedAt`/`maximum`). Non è `savedTimestamp` del conto.
- **Tetto di 200 conti** per punto vendita: un tavolo nuovo oltre il tetto è `409` (`StoreConflictException.isTableStatesLimit`), non si salva nulla; un tavolo che ha già il conto si aggiorna sempre. Quasi sempre sono conti dimenticati: si cancellano con `delete`. `StoreConflictException.isTableStateConflict`: la chiave del tavolo è di un conto di un altro punto vendita; ripetere non serve, **si segnala con l'`X-Request-Id`** (`requestId`) e un `delete` dello stesso tavolo libera la chiave.
- **Controlli prima della richiesta** (`ArgumentError`, il valore non compare mai nel messaggio, nessuna richiesta): `tableId` (`^[a-z0-9]{1,40}(-[0-9]{1,3})?$`, per un sottotavolo `<id>-<n>`), `savedAt` intero da 1, conto fatto di soli valori JSON senza le chiavi `_id`, `companyId`, `placeId`, `groupId`, `floodCloud`, con `table.originalTable.id` **uguale** al `tableId`, `products` e `returnedGoods` liste, `customer` oggetto o `null`, corpo al più 8 MiB. Il conto è copiato in profondità e congelato prima di essere inviato. Profondità, numero di valori, testi e liste del §4.12 li giudica il cloud (`422`, `StoreValidationException`). **Il cloud scarta senza dirlo** ciò che si ricava dal catalogo e `device`: conviene non mandarli.
- **Il conto è ricostruibile, non completo.** Al ripristino le righe non hanno ciò che viene dal catalogo (listini, disponibilità, centri di stampa...): il POS **deve ricostruirle** rileggendo il catalogo con l'`_id` della riga, e trattare con i dati conservati quella di un prodotto che non esiste più.

### Il ripristino

`restoreAll()` legge **tutte** le pagine fino a `next == null` e restituisce **solo se ogni pagina è riuscita**: un errore a metà (rete, `5xx`, pagina malformata) viene lanciato e **non restituisce nulla**, così i tavoli locali si sostituiscono soltanto con un risultato completo (regola 4). Un cursore restituito uguale a quello appena usato, più di 500 pagine o più di 2000 conti (l'ultima pagina compresa) sono `StoreUnexpectedResponseException`. Se una pagina da 20 supera `maxBodyBytes` (esistono conti da 5 MB) lo **stesso cursore** è riletto **una volta** con 5 conti per pagina, e il resto prosegue a quella misura; se fallisce ancora non restituisce nulla. Il risultato ha `entries` (tutti i conti, **duplicati compresi**: il vecchio sistema può aver lasciato più conti dello stesso tavolo) e `latestByTable` (per ogni tavolo quello con il `savedAt` maggiore). **Conservare `checkout.savedTimestamp`** (`StoreTableState.savedTimestamp`): senza di esso il server di negozio rifiuta i salvataggi successivi del tavolo. Un conto letto si può riscrivere con `save` senza errori.

### La coda ordinata (`StoreTableStatesSync`)

Il cloud **non conserva lapidi**: un `PUT` vecchio che arriva dopo il `DELETE` dello stesso tavolo **fa ricomparire il tavolo** (regola 2). Per questo le chiamate di un punto vendita vanno **una alla volta e in ordine**, e `StoreTableStatesSync` lo garantisce: una sola richiesta in volo, FIFO stretto, l'operazione successiva parte solo dopo l'esito definitivo della corrente.

```dart
final outbox = MyOutbox(database); // implementa StoreTableStatesOutbox
final sync = StoreTableStatesSync(
  client: client,
  outbox: outbox,
  onRejected: (r) => log('tavolo ${r.tableId}: ${r.reason.name} ${r.error.requestId}'),
  onError: (e, st) => log(e is StoreApiException ? '${e.statusCode} ${e.code} ${e.requestId}' : '$e'),
);
sync.start();

// Percorso semplice (il cambio del tavolo non è in un database):
await sync.put(tableId, savedAt: clock.nowMs(), checkout: bill); // dopo ogni operazione
await sync.delete(tableId);                                       // alla chiusura

// Percorso transazionale (consigliato): l'applicazione costruisce l'operazione,
// la scrive nella STESSA transazione locale che cambia il tavolo, poi sveglia la coda.
final op = StoreTableStatePut(tableId, savedAt: clock.nowMs(), checkout: bill); // controlla e copia
await database.transaction((tx) async {
  await tx.updateTable(tableId, bill);
  await tx.insertOutbox(jsonEncode(op.toJson())); // dopo il commit l'operazione c'è, o nessuna delle due
});
sync.wake(); // dopo il commit: la coda legge con outbox.oldest()
```

- **La coda deve essere persistente.** `StoreTableStatesOutbox` (`append`, `oldest`, `removeOldest(operation)`) è dell'applicazione: `StoreMemoryTableStatesOutbox` serve solo a test ed esempi. Con due passaggi separati (cambio del tavolo, poi `put`) un arresto nel mezzo perde il salvataggio o la cancellazione: per questo c'è il percorso transazionale, con `StoreTableStateOperation.toJson`/`fromJson` come forma da salvare. L'operazione è controllata quando la si costruisce: una non valida lancia `ArgumentError` e non entra mai nella coda. Il conto accodato è un dato personale: archiviarlo come tale.
- **Un'istanza per coda, chiamate mai concorrenti.** Una sola `StoreTableStatesSync` legge una data coda. La libreria chiama `append`, `oldest` e `removeOldest` **una alla volta**, nell'ordine delle chiamate: l'implementazione non ha bisogno di blocchi contro la libreria. `removeOldest(operation)` riceve l'operazione che `oldest` ha dato: **verificare che la testa sia proprio quella e lanciare un errore altrimenti** (la libreria lo segnala e non va avanti, così non si perde l'elemento sbagliato).
- **Una testa illeggibile blocca la coda.** Se `oldest` lancia (per esempio il testo salvato è corrotto) la libreria lo segnala con `onError` e **riprova più tardi con attesa crescente, senza mai saltare l'elemento** (saltare un `DELETE` o un `PUT` romperebbe l'ordine). L'applicazione deve **avvisare un operatore** quando `onError` ripete lo stesso errore (`state.lastError`) e sapere come **rimuovere a mano la testa danneggiata** dal proprio database.
- **Consegna almeno una volta**: se il processo muore dopo la risposta e prima di `removeOldest`, dopo il riavvio l'operazione riparte (è sicuro: `PUT` ripetuto `stale`, `DELETE` ripetuto `204`).
- **Nessun accorpamento**: i `PUT` consecutivi dello stesso tavolo partono tutti (il cloud risponde `stale` ai superati). Ordine prima di tutto.
- **Dopo un `PUT` incerto, 30 secondi prima di un'operazione diversa.** Il cloud garantisce che un `PUT` che non ha fatto il commit entro 20 secondi dal suo arrivo non scrive nulla. Ma se la risposta si perde (errore di rete, timeout, `408`, `5xx`, `2xx` illeggibile) il `PUT` potrebbe essere ancora in corso nel cloud: un `DELETE` dello stesso tavolo mandato subito potrebbe essere **superato** e il `PUT` farebbe ricomparire il tavolo. Quindi, prima di mandare **qualsiasi operazione diversa**, la coda aspetta che siano passati almeno **30 secondi** (`StoreTableStatesSync.uncertainPutWait`: 20 s del cloud più un margine) dal **primo invio** di quel `PUT`. I tentativi dello stesso `PUT` non sono rallentati da questa regola. Vale solo per i `PUT` (un `DELETE` ripetuto è sempre sicuro) e non dopo un riavvio del processo (la testa è comunque lo stesso `PUT`, che riparte).
- **Le chiamate dei callback** (`onStateChanged`, `onCompleted`, `onRejected`, `onError`) non fermano mai la coda: se uno lancia, l'errore va a `onError` (se lancia anche questo, è solo contato in `state.callbackFailures`) e l'operazione non viene mai rimandata per questo.
- **`wake()`**: dopo la scrittura transazionale; non fa nulla se la coda è ferma o in pausa. **`flush()`** completa con `true` quando la coda è vuota e con `false` se è ferma (in pausa o fermata); **`stop()`** aspetta la richiesta in volo e ne applica l'esito (l'operazione resta nella coda fino all'esito); un `start()` chiamato mentre uno `stop()` finisce parte appena lo stop è terminato.

| Esito | Che cosa fa la coda |
|---|---|
| `200 saved`, `200 stale`, `204` | rimuove, passa alla successiva (`onCompleted`) |
| errore di rete, timeout, `408`, `5xx`, `503`, `200` con corpo illeggibile | **tiene** e ripete **la stessa operazione** con attesa crescente (1-30 s, casuale); per un `PUT` vale poi l'attesa di 30 s sopra |
| `429` | **tiene**, aspetta `Retry-After` (1 s-15 min, più fino al 50% casuale) e rimanda **la stessa operazione per prima** |
| `401`, chiave di formato non valido, qualsiasi `403` tranne `STORE_DISABLED` (anche `OPERATOR_NOT_ALLOWED`) | **pausa, senza scartare nulla**: salvare la nuova chiave e chiamare `resume()` (`state.blocked`) |
| `403 STORE_DISABLED` e **ogni risposta che la libreria non conosce** (`404`, `405`, `400`, redirect, `409` sconosciuto) | **pausa, senza scartare nulla**, riprova da sola ogni 5 minuti (e a ogni `onError`); `resume()` anticipa |
| un **`PUT`** con `409 tableStatesLimit` (`limitReached`) | **definitivo**: il conto **non è nel backup**; tolto dalla coda, riportato da `onRejected`. Cancellare i conti dimenticati; il prossimo `PUT` del tavolo è un nuovo tentativo |
| un **`PUT`** con `409 tableStateConflict` (`keyHeldElsewhere`) | **definitivo**: ripetere non serve; **chiamare l'assistenza con il `requestId`** |
| un **`PUT`** con `413` (`tooLarge`), `422` (`invalid`), `415` (`other`) | **definitivo**: errore di integrazione o orologio sbagliato (`savedAt` oltre 5 minuti avanti): riportato da `onRejected`, **mai in silenzio** |
| un **`DELETE`** rifiutato in qualunque modo | **mai tolto**: pausa come sopra (un `DELETE` perso riapre un tavolo già pagato) |

Un rifiuto definitivo di un `PUT` **non ferma** le operazioni successive dello stesso tavolo: un `PUT` successivo è un nuovo tentativo con un `savedAt` più nuovo e un `DELETE` libera la chiave. Limite del cloud: **300 scritture al minuto per chiave**, rispettato con `429`/`Retry-After` (nessun rallentamento lato client).

## QR dei tavoli e pagamenti dal tavolo

Per i punti vendita con Flood Pay e il pagamento con QR (`doc/Store-API.md` §4.19 e §4.20). Nessuna dipendenza: SHA-256 e HMAC-SHA-256 sono nella libreria (vettori FIPS 180-4 e RFC 4231 nei test).

### QR variabile (modalità `dynamic`)

```dart
var state = await client.tableQr.read();           // a ogni avvio e a ogni evento tableQrKey.rotated
if (state is StoreTableQrKeyMissing) {
  final made = await client.tableQr.createKey();   // idempotente: 201 se creata, 200 se c'era
  state = StoreTableQrDynamic(made.key);
}
if (state case StoreTableQrDynamic(:final key)) {
  // Offline, per ogni conto aperto salvato con `tableStates.save`:
  final url = key.dynamicUrl(tableId: 't12', billId: checkout['timestampId']! as String);
  // url = <baseUrl>/<codice di 34 caratteri>: è ciò che si mette nel QR.
}
```

- `StoreTableQrKey.dynamicCode` / `dynamicUrl` / `verifyDynamicCode` sono funzioni pure e offline (stessa regola e stessi vettori del cloud, `backend/test/fixtures/table-qr-vectors.json`). `tableId` è l'id del tavolo nella configurazione delle sale (`table.originalTable.id` del conto) e, come `billId`, deve essere `^[A-Za-z0-9_-]{1,64}$`; un sottotavolo (`<tavolo>-<n>`, trattino e 1-3 cifre in fondo) non ha codice. Un `StoreTableQrInputException` significa **nessun codice da mostrare**: non mostrare nulla. Il codice vale solo dopo che il `PUT` del conto è stato salvato e finché lo stesso conto resta aperto.
- `StoreTableQrOff`: nessun codice. `StoreTableQrStatic`: gli URL dei QR fissi li calcola il cloud (una pagina per volta, `read(cursor: ...)`); la cassa li ristampa, il segreto non esce mai.
- La cassa riceve (`secret`) la **chiave dinamica** derivata dal cloud, mai la chiave `K` del punto vendita: con essa fa solo i codici variabili, non i fissi né i riferimenti dei conti. La libreria la usa così com'è.
- **La chiave è una credenziale.** Vive solo in memoria nell'oggetto `StoreTableQrKey`: la libreria non lo salva, non lo scrive in `toString`, errori o log. `wipe()` azzera **solo la copia della libreria**, non le stringhe già create (corpo della risposta, JSON decodificato, l'ingresso di `fromEncoded`, i risultati di `exportSecret()`): per questo `exportSecret()` si chiama **una volta** e il testo va subito al deposito sicuro. `baseUrl` è accettato solo `https`, senza query, frammento o credenziali. All'applicazione resta di: conservarlo nel **deposito sicuro del sistema operativo** (`key.exportSecret()` per salvarlo, `StoreTableQrKey.fromEncoded(...)` per ricaricarlo), non scriverlo mai in file, database, backup, log o crash report, **cancellarlo** (`key.wipe()` e dal deposito) alla revoca della chiave di negozio (`401`) e quando il punto vendita passa a `static`, ricalcolare i codici dei conti aperti dopo `tableQrKey.rotated` (`StoreTableQrEventTypes.keyRotated`: rileggere `tableQr.read()`; senza segreto nell'evento). Dopo `tableQr.tableRegenerated` (`StoreTableQrEventTypes.tableRegenerated`, modalità `static`) si rileggono gli URL dei QR fissi. `createKey()` risponde `409` (`StoreConflictException`, `hasDetail('mode', 'incorrect')`) se il punto vendita non è `dynamic` con Flood Pay e pagamento QR accesi.

### Pagamenti dal tavolo (§4.20)

```dart
await client.tablePayments.setCapability(true);       // dopo OGNI attivazione, solo se sai applicare i pagamenti
final pending = await client.tablePayments.allPending();   // a ogni avvio, dopo gli eventi
final p = await client.tablePayments.get(paymentId);
await client.tablePayments.reportApplied(p.id);       // dopo aver riscritto lo stato del tavolo
await client.tablePayments.reportRejected(p.id, StoreTablePaymentRejection.billClosed);
```

Gli eventi `tablePayment.held|confirmed|released` (`StoreTablePaymentEventTypes`) hanno `resourceKind` `tablePayment`: `event.tablePayment` legge `current` come `StoreTablePayment` (`null` se non è un evento di pagamento o `current` è `null`, `FormatException` se `current` è malformato; `event.tryTablePayment` dà `null` anche in quel caso. **Con `null` o `current` malformato si rilegge il pagamento con `get(event.resourceId)`**; gli altri tipi e generi si ignorano come sempre). **Si decide su `payment.status`, non sul tipo**: un `held` letto dopo la conferma ha `status` `confirmed`. `needsApplying`, `isHeld` e `isGone` lo riassumono.

Regole del contratto (§4.20) che restano **all'applicazione**:

1. Dichiarare la capacità solo se si sanno applicare i pagamenti, a ogni attivazione; ritirarla (`setCapability(false)`) quando non si possono più applicare (rilascia subito le trattenute vive).
2. Applicare al conto di `billId` e `tableId`: nel `payments[]` del conto **`cloudPaymentId` = `payment.id`**, `amount` = `payment.amountEuro` (euro, mancia esclusa); la **mancia** è una riga con id prodotto **`000-tip`** (`payment.tipEuro`); per un pagamento per righe, le quantità di `payment.lines` si associano alle righe del conto per `timestampId`.
3. **Mai due volte**: prima di applicare cercare nel conto un pagamento con lo stesso `cloudPaymentId`; se c'è, passare direttamente all'esito (lo stesso pagamento arriva più volte: evento ripetuto, elenco dopo un riavvio).
4. **Prima riscrivere lo stato del tavolo** (`tableStates.save`, con il pagamento dentro), **solo dopo** `reportApplied`. Se il processo si ferma tra i due passi, il pagamento resta `confirmed`: al riavvio lo si trova già nel conto e si manda solo l'esito.
5. Il tavolo è pagato solo quando il resto è zero. **Non rifiutare mai** per «tavolo occupato da un operatore» né per un importo oltre il resto: si applica appena possibile e si **segnala la differenza all'operatore**. `reportRejected` è solo per ciò che rende **impossibile** applicarlo (`billClosed`, `billSplit`, `linesChanged`, `notApplicable`): ogni rifiuto costringe l'integratore a rimborsare un cliente che ha già pagato.
6. **Avvisare l'operatore delle trattenute vive** (`isHeld`) e dei pagamenti `confirmed` non ancora applicati prima di chiudere il conto: chiuderlo li rende impossibili (`billClosed`).
7. `released` (e `expired`) si **rilegge, non si applica**: non è stato incassato; togliere l'avviso e rileggere il pagamento o il conto.
8. Un solo esito per pagamento: dopo `StoreConflictException.isOutcomeAlreadySet` rileggere il pagamento (`get`) e allineare la cassa a ciò che il cloud ha registrato; `isNotConfirmed` vuol dire che non era mai stato incassato. Un `overdue` (confermato da più di 10 minuti) va applicato o rifiutato subito.
9. Le scritture (capacità ed esiti insieme) sono 120 al minuto per chiave: `StoreRateLimitedException` con `retryAfter`, la libreria non ritenta; ripetere lo stesso esito è sicuro. `503`: ritentare con attesa crescente.

## Magazzino (sola lettura)

Il server di negozio legge la **giacenza** e i **movimenti del proprio punto vendita** (§4.15), nello spazio `client.warehouse` (`StoreWarehouse`). **La libreria non scrive nel magazzino**, e la scelta è voluta: il cloud muove le giacenze da solo quando registra le vendite, i resi, gli annullamenti e le note di credito che la cassa gli manda; i movimenti manuali (carico, scarico, rettifica, trasferimento) si fanno dal backoffice. Le API del negozio hanno anche le scritture manuali, ma questa libreria **non le avvolge** di proposito.

| Chiamata | Risultato |
|---|---|
| `stockPage({limit = 100, cursor, storageId, productId})`, `stock(...)` | giacenza per prodotto: `StoreStockItem` con `storages` `{storageId, quantity, min, max}` (un deposito assente non ha il prodotto: giacenza zero) |
| `movementsPage({limit = 50, cursor, dateFrom, dateTo, type, storageId, productId, origin})`, `movements(...)` | movimenti, i più recenti prima, senza righe e senza cliente |
| `getMovement(movementId)` | `StoreWarehouseMovementDetail`: righe (prodotto, barcode, quantità, valore), `author` con i soli id, annullamento e movimenti fratelli (trasferimento) |

- Le versioni senza `Page` sono stream che seguono il cursore; un cursore ripetuto dal cloud ferma lo stream con `StoreUnexpectedResponseException`.
- Giacenza: non c'è `updatedSince` (le scritture di magazzino non cambiano la data del prodotto): per aggiornare la copia locale si rilegge tutto con `stock()`. `storageId` deve essere un deposito del punto vendita, altrimenti `StoreValidationException`.
- Filtri dei movimenti: `dateFrom` incluso e `dateTo` escluso (dopo `dateFrom`), `type` in `L`, `D`, `LT`, `DT`, `DC`, `LC`, `LP`, `DP` (produzione), `origin` in `sale`, `document`, `manual`, `legacy`. Un valore non valido solleva `ArgumentError` prima della richiesta.
- **Modulo Magazzino.** Senza il modulo attivo nel gruppo ogni chiamata risponde `403 FEATURE_DISABLED`, anche in lettura: `StoreForbiddenException` con `isFeatureDisabled` vero. Non si ritenta: la funzione non è disponibile per quel gruppo.
- Un movimento di un altro punto vendita o gruppo è `StoreNotFoundException`. Le letture non sono mai ritentate dalla libreria; `429`: attendere `retryAfter`.
- **Dati personali.** I movimenti hanno note, numeri di documento e gli id dell'operatore: nessun `toString` o messaggio d'errore li mostra, e non vanno nei log. Mai prezzi, sconti, IVA, costi o dati del fornitore.

## Lotti, matricole e scansione

Per i gruppi con le funzioni `warehouse` e `stockTracking` (altrimenti `StoreForbiddenException.isFeatureDisabled`). Sono solo letture sul **proprio** punto vendita; i carichi di prodotti tracciati si fanno dal backoffice.

```dart
final lots = await client.catalog.lots(productId);          // StoreProductLots
final serials = await client.catalog.serials(productId);    // List<StoreSerialInStock>
final scan = await client.catalog.scan(scannedText);        // StoreScanResult
```

`StoreProduct.tracking` dice come e' tracciato il prodotto (`none`, `lot`, `lotExpiry`, `serial`). I barcode dei lotti non sono nel prodotto: `lots` li da' nel campo `barcode` di ogni lotto.

**Lettura offline.** `parseGs1(testo, DateTime.now())` legge i codici GS1 (GS1-128, DataBar, DataMatrix, QR, forma con parentesi) con le stesse regole e gli stessi codici d'errore del cloud; restituisce `Gs1Data`, `Gs1Failure` oppure `null` (e' un normale barcode). Il tempo e' un parametro, cosi' i test sono deterministici.

**Scelta del lotto della riga.** `chooseLot(scanned: ..., lots: lots, now: ...)` applica la precedenza del cloud e restituisce `choice.lot` da mettere nella riga (`line['lot'] = choice.lot!.toJson()`): lotto GS1 conosciuto -> `{id}`; codice GS1 sconosciuto -> `{code, expiry}` (mai un rifiuto); barcode di un lotto -> `{id}`; altrimenti nessun lotto (sceglie l'operatore o il cloud per scadenza/ingresso).

**Matricole.** Prima di inviare, `serialProblemOf(quantity: qt, serials: serials, conversionRatio: ...)` dice se la riga di un prodotto `serial` ha tante matricole quante le unita' vendute (`serialsRequired`, `serialQuantity`): e' l'unico rifiuto che il cloud fa per lotti e matricole. Nei resi i prodotti possono portare `serials`.

Resta all'applicazione: decidere che cosa fare di un lotto **scaduto** (`StoreLotChoice.expired`, `StoreProductLot.expired`: avvisare, chiedere conferma o proseguire; la libreria non rifiuta mai), far scegliere il lotto all'operatore quando nessun codice lo indica, normalizzare le matricole in Unicode NFC, non scrivere le matricole nei log.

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
