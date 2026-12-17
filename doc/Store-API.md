# Flood Cloud — API per il server di punto vendita

Documento per chi sviluppa il **server di punto vendita**: descrive solo le chiamate che il server di negozio può fare al cloud con la propria **chiave di negozio**. Si aggiorna a ogni passo che apre una nuova chiamata al negozio (registro in fondo).

- **Stato:** attivazione, contesto, configurazione completa di gruppo, azienda e punto vendita, paesi e province, utenti del punto vendita, catalogo del punto vendita (lettura di prodotti, categorie, reparti, marche e gruppi di attributi; scrittura di prodotti, categorie e marche), contatti, gruppi di contatti e carte fedeltà avanzate (§4.10: lettura e scrittura, senza eliminazioni), vendite (§4.11: creazione idempotente, rettifica, resi, annullo, eliminazione dei preventivi e letture del proprio punto vendita), stato dei tavoli (§4.12: salvataggio, ripristino e cancellazione del conto aperto di un tavolo), ordini delle integrazioni (§4.16: lettura, creazione o sostituzione, presa in carico ed eliminazione degli ordini del proprio punto vendita), QR dei tavoli (§4.19: chiave dei soli QR variabili calcolati dalla cassa, URL dei QR fissi), pagamenti dei tavoli (§4.20: capacità, lettura ed esito dei pagamenti degli integratori di piattaforma).
- **Libreria Dart:** chi scrive il server di negozio in Dart può usare il pacchetto `flood_store_sdk` (cartella `store-sdk/` del repository, dipendenza git al tag `store-sdk-vX.Y.Z`). Gestisce attivazione, contesto, configurazione di gruppo, azienda e punto vendita, paesi e utenti con le letture condizionate dei §4.3–4.8, catalogo con letture e scritture (§4.9), contatti, gruppi di contatti e carte fedeltà (§4.10), vendite (§4.11), stato dei tavoli con la coda ordinata e il ripristino completo (§4.12), note di credito (§4.13), chiusure, turni di cassa e turni di lavoro (§4.14), magazzino in sola lettura (§4.15: giacenze e movimenti; le scritture manuali non sono nella libreria), eventi in tempo reale con le regole del §4.18, ordini (§4.16) e prenotazioni (§4.17); le altre aree arriveranno nei prossimi rilasci. Questo documento resta il contratto: la libreria lo segue, e si può sempre chiamare il cloud direttamente.
- **Non è qui:** le API del backoffice (`doc/API.md`) e le API pubbliche per gli integratori (`doc/Public-API.md`).

## 1. Convenzioni

- **Indirizzo di base:** `https://<host>/v1`. L'host di ogni ambiente viene comunicato a parte; si usa solo HTTPS, con verifica del certificato obbligatoria.
- **Formato:** JSON UTF-8 (`Content-Type: application/json`), body non compresso.
- **Risposte:** `{ "data": … }`; le liste aggiungono `page`.
- **Errori:** `{ "error": { "code": "…", "message": "…", "details": [ … ] } }`. Si decide in base a `code` e allo stato HTTP, mai al testo di `message`.
- **Date:** ISO 8601 in UTC. **Importi:** interi in centesimi, **tranne i prezzi del catalogo (§4.9), i saldi delle carte fedeltà (§4.10) e gli importi delle vendite (§4.11), che sono in unità di valuta decimali** (per esempio `12.2` euro, non `1220`). **Identificativi:** stringhe, da trattare come opache.
- **`X-Request-Id`:** ogni risposta lo porta; va scritto nei log del server di negozio e indicato nelle segnalazioni.
- **Cache:** ogni risposta è `Cache-Control: no-store`.

## 2. Come funziona l'accesso

Ogni punto vendita ha **una sola chiave attiva**. La chiave identifica il punto vendita, non una persona: per ottenerla non serve alcun login.

1. Dal backoffice un amministratore di piattaforma o un rivenditore genera il **codice di attivazione** del punto vendita (scheda del punto vendita, "Impostazioni rivenditore"). Il codice vale **24 ore**, per **un solo uso**, e si vede una sola volta.
2. Il tecnico installatore lo digita sul server di negozio.
3. Il server di negozio lo scambia con la chiave: `POST /v1/store-activations` (§4.1).
4. Da quel momento ogni richiesta porta l'header `Authorization: Bearer fc_sk_…`.

Una nuova attivazione dello stesso punto vendita **revoca subito** la chiave precedente. La chiave non scade: vale finché non viene revocata.

### Regole per chi scrive il server di negozio

- Conservare la chiave nel **deposito sicuro del sistema operativo** (Keychain, DPAPI, Android Keystore, libsecret), mai in chiaro su file o database.
- Non scrivere mai la chiave nei log e non mandarla ai dispositivi del negozio (casse, palmari).
- Mandarla solo nell'header `Authorization`, mai nell'URL o nel body.
- Su `403 STORE_DISABLED` **non cancellare la chiave** (§5).
- Considerare la chiave persa solo su `401`.

### Regole per le credenziali ricevute

Le chiamate dei §4.3, §4.5 e §4.7 consegnano al server di negozio **credenziali in chiaro** (pagamenti, integrazioni, casse automatiche, `legacyApiKey`, PIN degli utenti). Chi le riceve ne è responsabile:

- **Conservazione:** cifrate a riposo, mai in chiaro su file o database; mai in backup non cifrati.
- **Log:** mai nei log, nei crash report o negli strumenti di monitoraggio degli errori (Sentry compreso). Non si scrivono nei log nemmeno i corpi delle risposte dei §4.3–4.5 e §4.7, né gli header `ETag` e `If-None-Match`.
- **Dispositivi del negozio:** a una cassa o a un palmare va solo la credenziale che serve a quel dispositivo, mai la risposta intera e mai `legacyApiKey`.
- **Su `401`:** insieme alla chiave di negozio si cancellano anche le credenziali conservate.
- **Compromissione:** revocare la chiave di negozio ferma le nuove letture ma **non invalida le credenziali già scaricate**. Se un server di negozio è stato compromesso va segnalato subito: le credenziali vanno cambiate presso i fornitori.

## 3. Prima configurazione: la sequenza

È ciò che il server di negozio fa la prima volta, dal codice digitato dal tecnico fino ad avere tutta la configurazione. Nessun utente fa login in questa fase.

```mermaid
sequenceDiagram
    autonumber
    actor T as Tecnico installatore
    participant S as Server di negozio
    participant C as Flood Cloud

    T->>S: digita il codice di attivazione
    S->>C: POST /v1/store-activations { activationCode }
    C-->>S: 201 { key, keyId, groupId, companyId, placeId }
    Note over S: salva subito la chiave nel deposito sicuro
    S->>C: GET /v1/store-context
    C-->>S: 200 { groupId, companyId, placeId, … }
    par configurazione completa
        S->>C: GET /v1/store-context/group
        C-->>S: 200 + ETag
    and
        S->>C: GET /v1/store-context/company
        C-->>S: 200 + ETag
    and
        S->>C: GET /v1/store-context/place
        C-->>S: 200 + ETag
    and
        S->>C: GET /v1/store-context/countries
        C-->>S: 200 + ETag
    end
    loop finché page.next non è null
        S->>C: GET /v1/store-context/users?cursor=…
        C-->>S: 200 + ETag, una pagina di utenti con PIN
    end
    Note over S: conserva configurazione, utenti e credenziali cifrate, e gli ETag
    S-->>T: punto vendita configurato
```

| Passo | Chiamata | Cosa fa il server di negozio | Se fallisce |
|---|---|---|---|
| 1 | — | Chiede al tecnico il codice di attivazione, generato dal backoffice (vale 24 ore, un solo uso). | — |
| 2 | `POST /v1/store-activations` (§4.1) | Manda il codice, senza credenziali. | `401`: codice non valido o scaduto, se ne chiede un altro. Risposta persa o `5xx`: **non riprovare**, serve un nuovo codice. |
| 3 | — | Salva la chiave `fc_sk_…` nel deposito sicuro **prima di ogni altra cosa**: non si può richiedere di nuovo. | Se il salvataggio fallisce serve un nuovo codice. |
| 4 | `GET /v1/store-context` (§4.2) | Verifica che la chiave funzioni e legge gli identificativi di gruppo, azienda e punto vendita. | Stati del §5. |
| 5 | `GET /v1/store-context/group` (§4.3), `/company` (§4.4), `/place` (§4.5), `/countries` (§4.6) | Legge la configurazione completa dei tre oggetti e l'elenco dei paesi; le chiamate sono indipendenti e si possono fare in parallelo. | Si ripete la sola chiamata fallita. |
| 6 | `GET /v1/store-context/users` (§4.7) | Legge gli utenti del punto vendita, una pagina alla volta finché `page.next` non è `null`. | Si riprende dall'ultima pagina letta. |
| 7 | — | Conserva configurazione e utenti, con credenziali e PIN cifrati (§2), e l'`ETag` di ciascuna risposta. Il punto vendita è configurato. | — |

**Agli avvii successivi** si riparte dal passo 4 con la chiave già salvata. **Durante il funzionamento** si ripetono le chiamate dei passi 5 e 6 con `If-None-Match` (§4.8): `304` significa che nulla è cambiato.

**Una sola chiamata per oggetto.** Il punto vendita si legge solo con `GET /v1/store-context/place`: la risposta è completa e non servono altre chiamate.

## 4. Chiamate disponibili

### 4.1 Attivazione — `POST /v1/store-activations`

Scambia il codice di attivazione con la chiave. È l'unica chiamata **senza credenziale**.

- **Limiti:** 10 richieste al minuto per indirizzo IP; body di al più 2 KB.
- **Body:**
  ```json
  {
    "activationCode": "7KQ2-M9XD-4TPA-H3WN",
    "installation": { "appVersion": "2.0.1", "platform": "windows" }
  }
  ```
  - `activationCode` (obbligatorio): come lo digita una persona. Maiuscole e minuscole sono equivalenti, trattini e spazi sono facoltativi, `O` vale `0`, `I` e `L` valgono `1`.
  - `installation` (facoltativo): `appVersion` e `platform`, stringhe di al più 64 caratteri (lettere, cifre, spazio e `. _ + -`). Servono alla diagnostica.
  - Ogni altra proprietà è rifiutata con `422`.
- **Risposta:** `201`, con `Location: /v1/store-context`
  ```json
  {
    "data": {
      "key": "fc_sk_…",
      "keyId": "6650…",
      "groupId": "665f…",
      "companyId": "665f…",
      "placeId": "665f…"
    }
  }
  ```
  `key` arriva **solo in questa risposta**: il cloud non la conserva in chiaro e non può rimandarla.
- **Errori:**

  | Stato | `code` | Significato |
  |---|---|---|
  | `401` | `INVALID_CREDENTIALS` | Codice non valido. La risposta è identica per codice errato, scaduto, già usato o punto vendita non operativo: il server di negozio mostra un solo messaggio ("codice non valido o scaduto"). |
  | `413` | `PAYLOAD_TOO_LARGE` | Body oltre 2 KB. |
  | `415` | `UNSUPPORTED_MEDIA_TYPE` | Content type diverso da JSON, o body compresso. |
  | `422` | `VALIDATION_ERROR` | Body malformato; `details` indica il campo. |
  | `429` | `RATE_LIMITED` | Troppe richieste: riprovare dopo i secondi di `Retry-After`. |

**Attenzione alla risposta persa.** Il codice si consuma al primo scambio riuscito. Se il server di negozio non riceve la risposta (rete caduta, errore `5xx`), il codice può essere già consumato: **non va riprovato in automatico**, serve un nuovo codice dal backoffice. Per questo la chiave va salvata nel deposito sicuro **prima** di ogni altra operazione.

### 4.2 Contesto — `GET /v1/store-context`

Dice a quale gruppo, azienda e punto vendita appartiene la chiave. Serve a verificare la chiave all'avvio e a conoscere l'azienda attuale del punto vendita.

- **Autenticazione:** chiave di negozio.
- **Risposta:** `200`
  ```json
  {
    "data": {
      "groupId": "665f…",
      "companyId": "665f…",
      "placeId": "665f…",
      "keyId": "6650…",
      "activatedAt": "2026-11-13T10:00:00.000Z"
    }
  }
  ```
  `companyId` può cambiare nel tempo (il punto vendita può essere spostato su un'altra azienda dello stesso gruppo): va riletto a ogni avvio.
- **Errori:** quelli del §5.

### 4.3 Configurazione del gruppo — `GET /v1/store-context/group`

Tutta la configurazione del gruppo del punto vendita, comprese le chiavi delle integrazioni. Nessun parametro: il gruppo è quello della chiave.

- **Autenticazione:** chiave di negozio. **Header di risposta:** `ETag`, un valore opaco che cambia quando cambia la configurazione; con `If-None-Match` uguale la risposta è `304` senza corpo: si può usare per sapere se la configurazione è cambiata. La risposta non è mai compressa e non va conservata nei log.
- **Risposta:** `200`. Campi di primo livello:
  ```json
  {
    "data": {
      "id": "665f…", "name": "Gruppo Rossi", "description": null,
      "status": "active", "trashed": false, "trashedAt": null, "demo": false,
      "features": { "…": true },
      "languages": ["it", "en"],
      "statsSettings": { "openingTime": "06:30", "compressProductsCategories": false, "timeSlots": [{ "from": "00:00", "to": "06:00" }] },
      "integrations": {
        "yellgo": { "enabled": true, "apiKey": "…" }
      },
      "legacyApiKey": "…",
      "priceLists": [], "taxes": [], "currencies": [], "measureUnits": [], "warehouseRules": [], "fidelityCardRules": [],
      "cardTypes": [], "pointsCollections": [], "prizeCatalogues": [], "productFavorites": [], "promotions": [],
      "createdAt": "2024-01-15T10:00:00.000Z", "updatedAt": "2026-11-13T09:30:00.000Z"
    }
  }
  ```
  `integrations` ha una voce per ogni integrazione prevista, con l'interruttore (`enabled`) e la chiave in chiaro (`apiKey`, `null` se manca). I cataloghi sono elenchi con gli stessi nomi e la stessa forma delle rispettive risorse del backoffice (`doc/API.md`). Sono quelli **dell'intero gruppo**: promozioni, tipi di carta e gruppi preferiti arrivano anche se riguardano altri punti vendita, e il server di negozio usa quelli che valgono per il proprio.
- **`legacyApiKey` è temporaneo:** serve finché le chiamate al vecchio servizio non sono migrate; poi verrà rimosso. Vale per **tutto il gruppo**, non per il solo punto vendita: va protetto come la credenziale più delicata, non va usato per altro né inoltrato ai dispositivi del negozio.
- **Cosa non arriva mai:** tutto ciò che riguarda le API pubbliche del gruppo, il rivenditore e l'infrastruttura.
- **Errori:** quelli del §5.

### 4.4 Configurazione dell'azienda — `GET /v1/store-context/company`

Tutta la configurazione dell'azienda **attuale** del punto vendita (se il punto vendita passa a un'altra azienda, la chiamata restituisce la nuova). Nessun parametro.

- **Autenticazione:** chiave di negozio. **Header di risposta:** `ETag`, la versione del documento (forte); `If-None-Match` uguale dà `304` senza corpo.
- **Risposta:** `200`. Campi di primo livello:
  ```json
  {
    "data": {
      "id": "665f…", "groupId": "665f…", "name": "Rossi S.r.l.",
      "vatNumber": "01234567890", "fiscalCode": null,
      "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
      "currency": "EUR", "email": null, "phone": null, "status": "active",
      "trashed": false, "trashedAt": null, "expirationDate": null,
      "createdAt": "2024-01-15T10:00:00.000Z", "updatedAt": "2026-11-13T09:30:00.000Z",
      "eInvoicing": { "…": "…" },
      "invoiceNumbering": { "position": "prefix", "values": [{ "name": "FE", "cash": false }], "lastInvoiceNumber": 12, "discountLines": false, "cervedLookup": false },
      "bankAccounts": [], "mealVoucherIssuers": [],
      "customerApp": { "…": "…" },
      "media": { "…": "…" }
    }
  }
  ```
  I nomi e la forma dei campi sono quelli del backoffice (`doc/API.md`, sezione "Aziende").
- **Errori:** quelli del §5.

### 4.5 Configurazione del punto vendita — `GET /v1/store-context/place`

Tutta la configurazione del proprio punto vendita, **con le credenziali di integrazioni e dispositivi in chiaro** e le impostazioni del rivenditore. Nessun parametro.

- **Autenticazione:** chiave di negozio. **Header di risposta:** `ETag`, la versione del documento (forte); `If-None-Match` uguale dà `304` senza corpo. La risposta non è mai compressa e non va conservata nei log.
- **Risposta:** `200`. Contiene l'anagrafica (`name`, `address`, contatti, listini), `license`, `openingHours`, i blocchi delle impostazioni (cassa, stampe, pagamenti, sale, prenotazioni, asporto e consegna, self ordering, kiosk, appuntamenti, display, fidelity, tabacchi, media), `devices`, `printStations`, `rooms`, `storages`, `integrations` e `dealerSettings`. I nomi e la forma dei campi sono quelli del backoffice (`doc/API.md`, sezioni "Punti vendita" e "Impostazioni del punto vendita"), con una differenza: dove il backoffice ha l'indicatore `<nome>Set`, qui c'è `<nome>` con il valore della credenziale, oppure `null` se manca. Estratto:
  ```json
  {
    "data": {
      "id": "665f…", "groupId": "665f…", "companyId": "665f…", "name": "Bar Roma",
      "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
      "priceListId": "665f…", "invoiceSeries": "FE",
      "license": { "plan": "advanced", "expirationDate": "2030-01-01T00:00:00.000Z", "status": "active", "sentry": false },
      "openingHours": { "timezone": "Europe/Rome", "week": { "…": "…" }, "special": { "…": "…" } },
      "integrations": {
        "dojo": { "status": true, "apiKey": "…" },
        "floodPay": { "status": true, "stripe": { "publicKey": "…", "privateKey": "…", "webhookPrivateKey": null } }
      },
      "devices": {
        "items": [{ "id": "d1", "type": "desk", "name": "Cassa", "automaticCashUsername": "…", "automaticCashPassword": "…" }],
        "editable": true
      },
      "dealerSettings": { "sentry": false, "serverIp": "10.0.0.1", "connectorAddress": "" }
    }
  }
  ```
  I valori assenti o non validi arrivano come `null`, `false` o `[]`.
- **Integrazioni Satispay e TS Hospitality:** `integrations.satispay` contiene `status`, `keyId` (la chiave del punto vendita, `null` se non attivato) e `type`; **non c'è più `activationCode`** (dal passo IN il codice di attivazione monouso non si salva: il backoffice lo scambia con Satispay e il server salva solo `keyId`). `integrations.tsh` porta le credenziali in chiaro, `testMode`, `propertyId`, `categoriesMap` (categoria del prodotto → id della categoria di addebito) e `categories` (la copia dell'elenco di TS Hospitality, `{ id, name }`, scritta dal server con la sincronizzazione del backoffice).
- **Errori:** quelli del §5.

### 4.6 Paesi e province — `GET /v1/store-context/countries`

L'elenco dei paesi con le loro province, lo stesso per tutta la piattaforma. Serve per indirizzi e anagrafiche. Nessun parametro: eventuali parametri nella query sono ignorati.

- **Autenticazione:** chiave di negozio. **Header di risposta:** `ETag`; con `If-None-Match` uguale la risposta è `304` senza corpo.
- **Risposta:** `200`, tutto in una sola risposta (al più 400 paesi), in ordine di nome:
  ```json
  {
    "data": [
      { "code": "IT", "name": "Italia", "areas": [{ "code": "MI", "name": "Milano" }, { "code": "RM", "name": "Roma" }] }
    ],
    "page": { "limit": 1, "next": null }
  }
  ```
  `code` è il codice del paese, `areas` le sue province (codice e nome). `page.next` è sempre `null`: non c'è paginazione.
- **Errori:** quelli del §5.

### 4.7 Utenti del punto vendita — `GET /v1/store-context/users`

Gli utenti che operano sul punto vendita, con il loro **PIN in chiaro**. La password non arriva mai, in nessuna forma.

- **Chi c'è nell'elenco:**
  - i dipendenti (`E`) e gli amministratori di punto vendita (`PA`) assegnati a questo punto vendita;
  - gli amministratori dell'azienda (`CA`) dell'azienda attuale del punto vendita;
  - gli amministratori del gruppo (`SA`).

  Non ci sono mai gli amministratori di piattaforma, i rivenditori, gli utenti nel cestino e quelli di altri punti vendita. Gli utenti **disattivati** ci sono, con `status: "disabled"`: il server di negozio non deve farli accedere.
- **Autenticazione:** chiave di negozio. La risposta non è mai compressa e non va conservata nei log.
- **Parametri della query:** solo questi due; ogni altro parametro dà `422`.

  | Parametro | Valori | Significato |
  |---|---|---|
  | `limit` | 1–200, default 50 | Utenti per pagina. |
  | `cursor` | il valore di `page.next` della pagina precedente | Va passato così com'è, senza interpretarlo. Un cursore non valido dà `422`. |
- **Risposta:** `200`, in ordine di nome utente. Si chiede la pagina successiva finché `page.next` non è `null`.
  ```json
  {
    "data": [
      {
        "id": "665f…", "username": "mario.rossi", "firstName": "Mario", "lastName": "Rossi",
        "email": "mario@esempio.it", "phone": null,
        "role": "E", "status": "active", "trashed": false, "trashedAt": null,
        "groupId": "665f…", "companyIds": ["665f…"], "placeIds": ["665f…"],
        "language": "it", "theme": "system", "hiddenInStats": false, "pinOnlyLogin": false, "description": null, "hasAvatar": false,
        "pin": "1234",
        "serviceIds": [],
        "permissions": { "…": "…" },
        "pos": { "enabled": true, "grants": { "discount": true, "cashEnabled": true, "handheldEnabled": true }, "options": { "productsColorStyle": "line" } },
        "shiftTime": { "…": "…" },
        "createdAt": "2025-03-01T09:00:00.000Z", "updatedAt": "2026-11-13T09:30:00.000Z"
      }
    ],
    "page": { "limit": 50, "next": null }
  }
  ```
  - `pin`: il PIN come stringa (3–6 cifre), oppure `null` se l'utente non ne ha uno.
  - `role`: `E`, `PA`, `CA` o `SA`.
  - `pos`: abilitazione, permessi (`grants`) e preferenze (`options`) dell'app di cassa e del palmare.
  - I nomi e la forma degli altri campi sono quelli della scheda utente del backoffice (`doc/API.md`, sezione "Gestione utenti").
- **Header di risposta:** `ETag` per ogni pagina, un valore opaco; con `If-None-Match` uguale la risposta è `304` senza corpo. Per sapere se qualcosa è cambiato va ricontrollata ogni pagina.
- **Il PIN è una credenziale:** valgono le regole del §2 (cifrato a riposo, mai nei log, ai dispositivi solo ciò che serve).
- **Errori:** quelli del §5; `422 VALIDATION_ERROR` per parametri non ammessi.

### 4.8 Quando rileggere

Le chiamate dei §4.3–4.7 sono pensate per essere interrogate periodicamente: con `If-None-Match` uguale all'ultimo `ETag` la risposta è `304` senza corpo e non si perde nulla. Si rileggono comunque all'avvio e dopo ogni `403 STORE_DISABLED` risolto. Contano nel limite di 600 richieste al minuto della chiave (§5).

### 4.9 Catalogo del punto vendita — `/v1/store-context/catalog/…`

Il catalogo che il server di negozio scarica e, per i prodotti, le categorie e le marche, modifica. Tutte le chiamate usano la **chiave di negozio**; il punto vendita, l'azienda e il gruppo sono sempre quelli della chiave: **nessun parametro li sceglie** (un parametro che non è nelle tabelle qui sotto dà `422`).

> **Prezzi.** I prezzi del catalogo sono in **unità di valuta decimali** (`"net": 10`, `"gross": 12.2` per 12,20 euro), come li usa il POS, e non in centesimi come gli altri importi di questo documento. `net` è l'imponibile, `gross` l'importo con IVA.

- **Che cosa si vede.** Le voci **disponibili nel proprio punto vendita** o per **tutti** i punti vendita. Una voce di un altro punto vendita non esiste per il negozio (`404`). Dei dati per punto vendita (`places`, postazioni di stampa `printStations`/`counterPrintStations`, `stock`) si vedono **solo quelli del proprio punto vendita**.
- **Forma dei dati.** Le stesse rappresentazioni del backoffice (`doc/API.md`, "Catalogo") viste dal punto vendita; nei prodotti **non ci sono** `costs`, `suppliers` e `simpleCost` (costi e fornitori sono dati dell'intero gruppo) e `warnings` non nomina gli altri prodotti. I campi che dipendono dalle funzioni del gruppo (`cash`, `warehouse`, `rooms`, `media`…) ci sono solo se il gruppo le ha. `editable` dice se il negozio può modificare la voce **per intero**; `placeEditable` se può modificare almeno i dati del proprio punto vendita.
- **Una voce "per tutti" con un solo punto vendita.** Se il gruppo ha **un solo punto vendita fuori dal cestino** (il cloud lo verifica in modo prudente: nel dubbio valgono le regole di due punti vendita), una voce per tutti (`places`/`placeIds` vuoto) è interamente del negozio (`editable: true`) e se ne può anche creare una. Con due o più punti vendita una voce per tutti è in sola lettura per i campi comuni (`403 FORBIDDEN` con il nome del campo) e non se ne può creare. La regola si valuta a ogni richiesta: appena nasce un secondo punto vendita, la richiesta successiva torna alle regole di due punti vendita. **Attenzione:** una voce creata "per tutti" quando il gruppo ha un solo punto vendita **diventa visibile e disponibile anche al secondo punto vendita** quando nasce (e per quest'ultimo è in sola lettura nei campi comuni).

#### Letture

Nessuna lettura chiede l'operatore. Ogni elenco è a pagine con cursore (`page.next`, da passare così com'è come `cursor`; un cursore non valido dà `422`): il catalogo non arriva mai in una sola risposta.

| Chiamata | Query ammessa | Note |
|---|---|---|
| `GET /v1/store-context/catalog/products` | `limit` 1–**50** (default 25), `cursor`, `family` (`products`, `services`, `tgm`, `modifiers`; senza, tutte), `updatedSince` | Prodotti **interi**, dal meno recente al più recente per data di modifica (`updatedAt`). |
| `GET /v1/store-context/catalog/products/{productId}` | — | Il prodotto con l'`ETag` della sua versione (l'`If-Match` della scrittura successiva) e i `warnings` dei duplicati. |
| `GET /v1/store-context/catalog/categories` | `limit` 1–**100** (default 50), `cursor`, `updatedSince` | Dal meno recente al più recente. Ogni categoria ha anche `parentId`, `depth`, `parentHidden`, `cyclic`. |
| `GET /v1/store-context/catalog/categories/tree` | — | Albero compatto (`{ id, name, parentId, position, enabled, children }`), con `ETag` debole e `304`. `409 CONFLICT` (`categories`/`tooMany`) in un gruppo con troppe categorie. |
| `GET /v1/store-context/catalog/categories/{categoryId}` | — | La categoria con l'`ETag`. |
| `GET /v1/store-context/catalog/departments` | `limit` 1–**100** (default 50), `cursor` | Reparti per nome. `403 FEATURE_DISABLED` se il gruppo non ha la funzione `cash`. |
| `GET /v1/store-context/catalog/brands` | `limit` 1–**100** (default 50), `cursor`, `updatedSince` | Marche dal meno recente al più recente per data di modifica, **disattivate comprese** (`enabled: false`). Solo quelle del proprio punto vendita o per tutti. |
| `GET /v1/store-context/catalog/brands/{brandId}` | — | La marca con l'`ETag` della sua versione. |
| `GET /v1/store-context/catalog/attribute-groups` | `limit` 1–**100** (default 50), `cursor`, `updatedSince` | Gruppi di attributi (ognuno con i propri attributi) dal meno recente al più recente. |
| `GET /v1/store-context/catalog/attribute-groups/{attributeGroupId}` | — | Il gruppo con l'`ETag`. |

I gruppi di attributi sono **di sola lettura** per il negozio: li scrivono solo l'amministratore di piattaforma, il rivenditore e l'amministratore del gruppo dal backoffice. Listini, aliquote e gruppi preferiti non sono qui: arrivano con la configurazione del gruppo (§4.3).

**`updatedSince`** è un istante ISO 8601 (`2026-11-23T10:00:00.000Z`, oppure solo la data). Restituisce ogni voce **modificata da quell'istante in poi (compreso)**, **anche quelle disattivate (`enabled: false`) e quelle nel cestino (`trashed: true`)**, perché il negozio le tolga dalla propria copia. Senza `updatedSince` i prodotti nel cestino non ci sono (quelli disattivati sì).

**Primo scaricamento.**
1. `GET /store-context/group` (§4.3): listini, aliquote, gruppi preferiti, lingue, funzioni.
2. `GET /store-context/catalog/categories` a pagine, fino a `page.next: null`; poi, se serve, `…/categories/tree`.
3. `GET /store-context/catalog/departments` a pagine.
4. `GET /store-context/catalog/products?limit=50` a pagine, senza `updatedSince` e senza `family` (o una famiglia alla volta).
5. Si conserva il **più grande `updatedAt`** visto tra prodotti e categorie (per ciascuno dei due elenchi).

**Aggiornamento incrementale.** Si ripetono le chiamate dei punti 2 e 4 con `updatedSince=<il più grande updatedAt conservato>`. La voce con quello stesso `updatedAt` torna: si confronta per `id`. Per ogni voce ricevuta: se `trashed` è `true` o `enabled` è `false` la si toglie dalle vendite, altrimenti la si sostituisce. Un prodotto modificato mentre si leggono le pagine passa in fondo all'elenco: si legge una volta in più, mai si perde. Una rilettura completa periodica (per esempio notturna) resta la rete di sicurezza: le voci scritte da programmi che non aggiornano la data di modifica non compaiono nell'incrementale.

**Esempio — un prodotto** (`GET /v1/store-context/catalog/products?limit=1`):
```json
{
  "data": [
    {
      "id": "665f…", "family": "products", "type": "product", "isModifier": false, "enabled": true,
      "code": "ACQ", "name": { "it": "Acqua" }, "shortName": { "it": "Acqua" }, "description": { "it": "" }, "shortDescription": { "it": "" },
      "favorite": false, "generic": false, "toCheck": false, "noDiscount": false,
      "brandId": null, "categoryIds": ["665f…"], "attributeIds": [], "position": null, "productionValue": null,
      "availability": { "pos": true, "warehouse": true },
      "tracking": "none",
      "integrations": { "floodOrders": false, "yellgo": false, "leggimenu": false },
      "validFrom": null, "validTo": null,
      "loadUnit": "pz", "unloadUnit": "pz", "conversionRatio": 1,
      "colors": { "text": "#000000", "background": "#ffffff" },
      "barcodes": [{ "value": "8000000000001", "loadQuantity": null, "saleQuantity": 1 }],
      "prices": [
        {
          "id": "price-1", "priceListId": "list-1", "currency": "EUR", "taxId": "tax-001",
          "tax": { "rate": 22, "department": 1, "description": "Ordinaria", "vatNature": null },
          "net": 10, "gross": 12.2, "discount": 0,
          "validFrom": null, "validTo": null, "dailyFrom": null, "dailyTo": null, "weekDays": [], "fromQuantity": 1, "maxSaleQuantity": null
        }
      ],
      "places": [{ "placeId": "665f…", "favorite": true, "favoriteHandheld": false, "position": null, "productionCenterId": null }],
      "stock": { "665f…": { "665f…": { "quantity": 4, "min": 1, "max": 9, "location": "A1" } } },
      "shipping": { "width": null, "height": null, "depth": null, "weight": null },
      "components": [], "menu": [], "modularPriceRule": null,
      "editable": true, "placeEditable": true, "trashed": false, "trashedAt": null,
      "createdAt": "2024-03-01T09:00:00.000Z", "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 1, "next": "eyJ2ZXIiOjEs…" }
}
```

`tracking` (dal passo LT1) è `none`, `lot`, `lotExpiry` o `serial`: come il prodotto è tracciato per lotti, scadenze o matricole (`none` se non lo è). Il negozio lo legge soltanto: non lo scrive (il corpo di scrittura della chiave di negozio non lo accetta) e `barcodes` non contiene mai i barcode dei lotti.

`stock` ha come chiavi l'id del **proprio** punto vendita e, sotto, gli id dei depositi. I campi `requiredModifierIds`, `modifierIds`, `excludedModifierIds` e `modifierCategoryIds` ci sono se il gruppo ha le varianti.

**Esempio — una categoria** (`GET /v1/store-context/catalog/categories`):
```json
{
  "data": [
    {
      "id": "665f…", "name": { "it": "Bevande" }, "description": { "it": "" }, "enabled": true, "position": 1, "productionValue": null,
      "availability": { "pos": true }, "noDiscount": false, "requiresLegalAge": false,
      "integrations": { "floodOrders": false, "yellgo": false, "leggimenu": false },
      "backgroundColor": "#000000", "textColor": "#000000",
      "places": [{ "placeId": "665f…", "position": 1, "productionCenterId": null }],
      "editable": true,
      "createdAt": "2024-03-01T09:00:00.000Z", "updatedAt": "2026-11-20T09:00:00.000Z",
      "parentId": null, "parentHidden": false, "depth": 0, "cyclic": false
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
**Esempio — una marca** (`GET /v1/store-context/catalog/brands`): `{ "id": "665f…", "name": { "it": "Acme" }, "description": { "it": "" }, "enabled": true, "placeIds": ["665f…"], "editable": true, "createdAt": "…", "updatedAt": "…" }` (con la funzione `media` c'è anche `image`, che il negozio può leggere ma non scrivere). **Esempio — un gruppo di attributi** (`GET /v1/store-context/catalog/attribute-groups`): `{ "id": "665f…", "name": { "it": "Taglie" }, "attributes": [{ "id": "a1b2…", "name": { "it": "S" } }, { "id": "c3d4…", "name": { "it": "M" } }], "editable": false, "createdAt": null, "updatedAt": "…" }`.

**Esempio — l'albero:** `{ "data": [{ "id": "665f…", "name": "Bevande", "parentId": null, "parentHidden": false, "position": 1, "enabled": true, "children": [] }] }`. **Esempio — un reparto:** `{ "id": "665f…", "code": 5, "taxId": "tax-001", "tax": { "rate": 22, "department": 1, "vatNature": null, "description": null }, "noDiscount": false, "secondaryFiscalPrinter": false, "name": { "it": "Reparto 1" }, "description": { "it": "" }, "enabled": true, "placeIds": [], "editable": false, "createdAt": "…", "updatedAt": "…" }`.

#### Scritture

Si possono **creare, modificare, duplicare, cestinare e ripristinare i prodotti** (le varianti sono prodotti) e **creare, modificare ed eliminare le categorie e le marche**. **Non** esistono: l'eliminazione definitiva di un prodotto, lo svuotamento del cestino, le scritture su reparti e gruppi di attributi. Il cambio dei prezzi è una modifica del prodotto (`prices`).

| Chiamata | Header richiesti | Corpo | Risposta |
|---|---|---|---|
| `POST /v1/store-context/catalog/products` | `X-Operator-Id`, `Idempotency-Key` | il prodotto (stesso corpo della creazione del backoffice, `doc/API.md`, "Prodotti") | `201`, `Location`, `ETag` |
| `PATCH /v1/store-context/catalog/products/{productId}` | `X-Operator-Id`, `If-Match` | i campi da cambiare (JSON Merge Patch sui testi e sulle liste come nel backoffice) | `200`, `ETag` |
| `POST …/products/{productId}/duplicate` | `X-Operator-Id`, `Idempotency-Key` | nessuno | `201` con il nuovo prodotto, `Location`, `ETag` |
| `POST …/products/{productId}/trash` | `X-Operator-Id`, `If-Match` | nessuno | `200` con il prodotto, `ETag` |
| `POST …/products/{productId}/restore` | `X-Operator-Id`, `If-Match` | nessuno | `200` con il prodotto, `ETag` |
| `POST /v1/store-context/catalog/categories` | `X-Operator-Id`, `Idempotency-Key` | la categoria (come nel backoffice, "Categorie") | `201`, `Location`, `ETag` |
| `PATCH …/categories/{categoryId}` | `X-Operator-Id`, `If-Match` | i campi da cambiare | `200`, `ETag` |
| `DELETE …/categories/{categoryId}` | `X-Operator-Id` | nessuno | `204`; `409` se qualcosa la usa; nessuna eliminazione a cascata, niente cicli |
| `POST /v1/store-context/catalog/brands` | `X-Operator-Id`, `Idempotency-Key` | la marca: `name` (obbligatorio, per lingua), `description`, `enabled`, `placeIds` | `201`, `Location`, `ETag` |
| `PATCH …/brands/{brandId}` | `X-Operator-Id`, `If-Match` | i campi da cambiare | `200`, `ETag` |
| `DELETE …/brands/{brandId}` | `X-Operator-Id` | nessuno | `204`; `409` se un prodotto la usa |

**Campi che il negozio non scrive.** I corpi di scrittura sono quelli del backoffice **senza** questi campi: nei prodotti `simpleCost`, `suppliers`, `image` e `gallery`; nelle categorie `image` e `icon`; nelle marche `image` (costi e fornitori sono dati dell'intero gruppo, che il negozio non legge; la libreria delle immagini non è sua). Una di queste chiavi dà `422` (`unknown`, come ogni chiave sconosciuta) e non viene scritto nulla. La **duplicazione** copia invece nel nuovo prodotto costi e fornitori del prodotto d'origine, senza mostrarli.

Le regole sono **quelle del backoffice** (stessi controlli, stessi codici): i campi che dipendono dalle funzioni del gruppo, i riferimenti che devono esistere, la **concorrenza** (`If-Match` con l'`ETag` letto: `412` se la voce è cambiata, `422` se manca o non è un tag forte), l'`Idempotency-Key` in creazione (un UUID; la stessa chiave con lo stesso corpo risponde di nuovo come la prima volta, con un corpo diverso `409`; le chiavi sono **legate alla chiave di negozio** e valgono 24 ore), i limiti di dimensione (corpo del prodotto fino a 256 KB, della categoria fino a 128 KB: oltre `413`; non JSON `415`). In scrittura il negozio può cambiare **per intero** una voce solo se `editable` è `true`; una voce condivisa con altri punti vendita (o per tutti, con due o più punti vendita) accetta soltanto i campi del proprio punto vendita (`places`, `printStations`, `counterPrintStations`, `stock` per i prodotti; per le marche nessuno: una marca condivisa o per tutti è in sola lettura) e per gli altri risponde `403 FORBIDDEN` con `details: [{ field, issue: "notAllowed" }]`. Un negozio non può dichiarare un punto vendita diverso dal proprio (`403`).

**Esempio — cambio di prezzo:**
```
PATCH /v1/store-context/catalog/products/665f…
Authorization: Bearer fc_sk_…
X-Operator-Id: 665f…
If-Match: "ofQyXEWYuR1LURZT2EB4zAb4gmcNZ2kptw2o6mGKnOE"
Content-Type: application/json

{ "prices": [{ "id": "price-1", "priceListId": "list-1", "currency": "EUR", "taxId": "tax-001", "gross": 12.5 }] }
```
→ `200` con il prodotto aggiornato e il nuovo `ETag`.

**Marche.** Valgono le stesse regole del backoffice per un amministratore di quel punto vendita: una marca **solo del proprio punto vendita** si modifica ed elimina per intero; una per tutti o condivisa con altri punti vendita è in sola lettura (`403`), salvo il caso del gruppo con un solo punto vendita (sopra); una marca usata da un prodotto non si elimina (`409`). Il corpo non ha `image` (`422`, `unknown`). La creazione deve nominare in `placeIds` il proprio punto vendita (con due o più punti vendita nel gruppo; `403` altrimenti).

**Esempio — creazione di un prodotto** (con un solo punto vendita nel gruppo `places` può mancare; con più punti vendita deve nominare il proprio):
```
POST /v1/store-context/catalog/products
X-Operator-Id: 665f…
Idempotency-Key: <UUID generato dal server di negozio>
{ "name": { "it": "Pane" }, "places": [{ "placeId": "665f…" }] }
```
→ `201`, `Location: /v1/store-context/catalog/products/665f…`, `ETag`.

#### L'operatore delle scritture

Ogni scrittura porta l'header **`X-Operator-Id`**: l'id (24 caratteri esadecimali) dell'utente che sta operando in cassa. Il cloud **lo verifica prima di leggere il corpo**:

- l'utente deve essere uno di quelli che il negozio riceve da `GET /store-context/users` (§4.7): dipendente o amministratore del punto vendita, amministratore dell'azienda del punto vendita, amministratore del gruppo; non un amministratore di piattaforma o un rivenditore, non un utente nel cestino né di altri punti vendita o gruppi;
- deve essere **attivo**;
- deve avere, nella propria matrice dei permessi, il permesso di **scrittura del modulo della chiamata**: i **prodotti** (`permissions.products.w`, il modulo "Prodotti" della scheda utente) per il catalogo di questo paragrafo, i **contatti** (`permissions.contacts.w`) per i contatti e le carte fedeltà (§4.10).

Se anche una sola condizione manca (header assente o malformato, utente sconosciuto, di un altro punto vendita, disattivato, senza permesso) la risposta è **sempre la stessa**: `403`, `{ "error": { "code": "OPERATOR_NOT_ALLOWED", "message": "Operator not allowed" } }`, senza dire quale. Il server di negozio non deve interpretarla come "utente inesistente": mostra "operatore non autorizzato".

L'operatore è **dichiarato dal negozio, non autenticato dal cloud**: il cloud non ha un segreto dell'utente (il PIN lo controlla il negozio). Non concede nulla che la chiave di negozio non possa già fare; nel registro delle attività l'attore resta il negozio (con l'id della chiave) e l'operatore compare a parte (`operatorId`). Il server di negozio resta responsabile di verificare il PIN dell'operatore prima di mandare la scrittura. Chi possiede la chiave di negozio può indicare **qualunque operatore attivo del punto vendita che abbia il permesso**: `operatorId` nel registro è quindi un'indicazione, **non una prova** di chi ha agito, e la chiave va protetta di conseguenza (§2).

**Limite delle scritture.** Oltre al limite generale della chiave (§5), le scritture del catalogo (e quelle di contatti e carte, §4.10: lo stesso limite) hanno un limite proprio di **120 al minuto per chiave**: `429 RATE_LIMITED` con `Retry-After`. Contano anche le scritture con operatore rifiutato; le letture no.

#### Voci che escono dall'aggiornamento incrementale

L'aggiornamento con `updatedSince` **non** segnala: una voce che esce dal perimetro del punto vendita (per esempio il suo punto vendita è tolto dalla disponibilità) e una **categoria eliminata**. Non compaiono più né in elenco né come cestinate. Per toglierle dalla propria copia serve la **rilettura completa periodica** (ricostruire l'elenco e scartare gli id non più presenti).


#### Lotti, matricole e scansione (passo LT6) — `…/catalog/products/{productId}/lots`, `…/serials`, `…/catalog/scan`

Tre letture per le casse dei gruppi che tracciano lotti, scadenze e matricole (D-42). Sono **solo letture**: i carichi di prodotti tracciati si fanno dal backoffice (§4.15). Valgono per il **proprio** punto vendita (quello della chiave: mai un parametro) e **non mostrano mai** giacenze o matricole di altri punti vendita. Richiedono le funzioni `warehouse` **e** `stockTracking` del gruppo (altrimenti `403 FEATURE_DISABLED`, controllato **prima** della validazione della query), contano solo nel limite generale della chiave (§5) e non aprono nulla di ciò che il backoffice espone con i permessi di un utente. Il prodotto segue la stessa visibilità del dettaglio del catalogo (§4.9): un prodotto che non esiste, è di un altro gruppo o non è per il proprio punto vendita è `404`.

| Chiamata | Query | Risposta |
|---|---|---|
| `GET /v1/store-context/catalog/products/{productId}/lots` | `includeEmpty` (`true`/`false`, predefinito `false`) | `200` `{ "data": [lotto…], "unassigned": [slot…] }` |
| `GET /v1/store-context/catalog/products/{productId}/serials` | `number` (matricola esatta, 1–64 caratteri, normalizzata NFC) | `200` `{ "data": [matricola…] }` |
| `GET /v1/store-context/catalog/scan` | `code` (obbligatorio, 1–256 caratteri) | `200` `{ "data": <esito della scansione> }` |

**Lotti.** Solo per un prodotto con `tracking` `lot` o `lotExpiry` (altrimenti `422` `VALIDATION_ERROR` con `details: [{ "field": "productId", "issue": "notLotTracked" }]`). Ordine di consumo: per `lotExpiry` scadenza crescente (i lotti senza scadenza in fondo), per `lot` ingresso più vecchio per primo. Senza `includeEmpty=true` si elencano solo i lotti con giacenza diversa da zero in almeno un deposito del punto vendita. Con `includeEmpty=true` si elencano anche i lotti che hanno giacenza solo in altri punti vendita (di essi si vedono codice e scadenza, mai le quantità).
```
GET /v1/store-context/catalog/products/665f…/lots
200 { "data": [
  { "id": "665f…", "code": "OLD", "expiry": "2020-01-01", "expired": true, "barcode": null,
    "stock": [ { "storageId": "665f…", "quantity": 3 } ] },
  { "id": "665f…", "code": "A-1", "expiry": "2099-01-01", "expired": false, "barcode": "LTLATER",
    "stock": [ { "storageId": "665f…", "quantity": 5 }, { "storageId": "665f…", "quantity": 1 } ] } ],
  "unassigned": [ { "storageId": "665f…", "quantity": 2 } ] }
```
`expiry` è `YYYY-MM-DD` o `null`; `expired` è `true` se la scadenza è **prima di oggi** (il giorno di `Europe/Rome`, come i report dei lotti del backoffice) e dice solo come stanno le cose: **il cloud non rifiuta mai una vendita per un lotto scaduto**, decide la cassa. `barcode` è il codice a barre del lotto (etichetta) o `null`. `stock` elenca i depositi **del proprio punto vendita** che hanno giacenza nel lotto (in unità di carico, può essere negativa dove la giacenza è scesa sotto ciò che i lotti contengono), vuoto per un lotto elencato con `includeEmpty`. `unassigned` è la parte di giacenza di ogni deposito che non appartiene ad alcun lotto (totale meno lotti), solo dove è diversa da zero. Come per il backoffice, `unassigned` è **fratello** di `data`, non un lotto.

**Matricole in giacenza.** Solo per un prodotto con `tracking` `serial` (altrimenti `422` con `{ "field": "productId", "issue": "notSerialTracked" }`). Le matricole presenti nei depositi del proprio punto vendita, ordinate per numero, al più 300 (il massimo di un prodotto); `number` tiene quella uguale (maiuscole e minuscole distinte).
```
200 { "data": [ { "number": "SN-001", "storageId": "665f…", "insertDate": "2026-01-02T00:00:00.000Z" } ] }
```
`insertDate` è l'istante di ingresso nel deposito (ISO 8601), `null` se non noto.

**Scansione.** Risolve ciò che legge lo scanner con la **stessa risoluzione del backoffice** (`GET /v1/groups/{groupId}/products/scan`, `doc/API.md`: stesso lettore GS1, stessi campi e stessi codici d'errore `422` `code` / `gs1Malformed`, `gs1Unsupported`, `gs1Duplicate`, `gs1Length`, `gs1Charset`, `gs1CheckDigit`, `gs1Date`, con l'AI in `meta`). Il prodotto è cercato tra quelli del proprio catalogo (§4.9); un codice di nessun prodotto, o di un prodotto che il punto vendita non raggiunge, è un esito normale `product: null`, mai `404`. Il nome del prodotto è nella prima lingua del gruppo. `serialInStock` (`{ "placeId", "storageId" }` oppure `null`) c'è solo per un prodotto con matricole e **solo se la matricola è in giacenza nel proprio punto vendita** (`placeId` è sempre il proprio); una matricola di un altro punto vendita dà `null`, come una non in giacenza. Il negozio non ha una matrice di permessi: il permesso di lettura del magazzino che il backoffice chiede a un utente è qui la funzione `warehouse` del gruppo, la stessa che apre `GET …/warehouse/stock` (§4.15). Il codice di un lotto GS1 si cerca tra i lotti del prodotto senza distinguere maiuscole e minuscole; per un lotto sconosciuto c'è `lotUnknown: true` e la cassa lo invia comunque nella riga di vendita con il solo `code` (il cloud lo mette nella giacenza senza lotto con l'anomalia `lotUnknown`).
```
GET /v1/store-context/catalog/scan?code=(01)09501101530003(10)A-1(21)SN-001
200 { "data": { "kind": "gs1", "product": { "id": "665f…", "code": "P-1", "name": "Prodotto", "tracking": "serial" }, "ambiguous": false,
  "gs1": { "gtin": "09501101530003", "lot": "A-1", "serial": "SN-001" },
  "lotIgnored": true, "serial": "SN-001", "serialInStock": { "placeId": "665f…", "storageId": "665f…" } } }
```

**Il catalogo (§4.9).** Il prodotto letto dal negozio porta già `tracking` (`none`, `lot`, `lotExpiry`, `serial`) e **non** porta mai i codici a barre dei lotti in `barcodes` (si leggono con `lots`, nel campo `barcode` di ogni lotto, e si riconoscono con la scansione: il lotto compare in `lot`).

### 4.10 Contatti, gruppi di contatti e carte fedeltà avanzate — `/v1/store-context/contacts`, `…/contact-groups`, `…/fidelity-cards`

Le anagrafiche dei clienti e le carte fedeltà che il server di negozio scarica per la cassa e, per i contatti e le carte, modifica. Tutte le chiamate usano la **chiave di negozio**; il gruppo è sempre quello della chiave e **nessun parametro lo sceglie** (un parametro che non è nelle tabelle qui sotto dà `422`).

- **Di tutto il gruppo.** Contatti, gruppi di contatti e carte **non sono per punto vendita**: il negozio vede e scrive quelli di tutto il gruppo (come un amministratore di azienda o di punto vendita nel backoffice). Un contatto o una carta di un altro gruppo non esiste per il negozio (`404`).
- **Stessa rappresentazione del backoffice** (`doc/API.md`, "Contatti e gruppi di contatti" e "Carte fedeltà avanzate"). Un contatto ha l'anagrafica di persona e azienda, listino, fatturazione elettronica, note, servizi, account (`email` e `phone`; **mai** `password` né `tokens`) e `fidelityCards` con il dettaglio delle carte avanzate. Un elemento di un elenco di contatti è il dettaglio **senza** `warnings`.
- **Saldi** delle carte (`balance`) in **unità di valuta decimali** (`12.5` per 12,50 euro), come i prezzi del catalogo.
- **Le liste non portano la versione.** Per scrivere con `If-Match` serve l'`ETag` del dettaglio: `GET …/contacts/{contactId}` o `GET …/fidelity-cards/{cardId}`, letto subito prima della scrittura. L'`ETag` di un contatto non cambia con i punti di una carta semplice, quello di una carta non cambia con credito e punti.

#### Contatti

| Chiamata | Header richiesti | Corpo o query | Risposta |
|---|---|---|---|
| `GET /v1/store-context/contacts` | — | `limit` 1–**50** (default 25), `cursor`, `sort` (`displayName` predefinito, `lastName`, `companyName`, `email`, `updatedAt`, anche con `-`; i testi si ordinano come la risposta li mostra, un contatto senza il valore prima in crescente e ultimo in decrescente), `q`, `kind` (`customers`, `suppliers`, `others`, `all`), `contactGroupId`, `trashed` (`true`/`false`), `updatedSince` | `200`, pagina di contatti **interi** |
| `GET /v1/store-context/contacts/{contactId}` | — | — | `200`, `ETag`, con `warnings` (codice, codici fiscali e P.IVA usati anche da altri contatti) |
| `POST /v1/store-context/contacts` | `X-Operator-Id`, `Idempotency-Key` | il contatto (stesso corpo della creazione del backoffice: serve almeno `person.firstName` o `company.name`) | `201`, `Location`, `ETag` |
| `PATCH /v1/store-context/contacts/{contactId}` | `X-Operator-Id`, `If-Match` | i campi da cambiare (gli oggetti si fondono campo per campo, le liste si mandano intere) | `200`, `ETag` |
| `POST /v1/store-context/contacts/{contactId}/trash` | `X-Operator-Id`, `If-Match` | nessuno | `200` con il contatto cestinato (`trashed: true`) |
| `POST /v1/store-context/contacts/{contactId}/fidelity-cards/{code}/points-adjustments` | `X-Operator-Id`, `Idempotency-Key` | `{ "delta": intero ≠ 0 (|delta| ≤ 1.000.000), "reason": "testo fino a 200, facoltativo" }` | `200` `{ "data": { "code": "…", "points": n } }` con il saldo dopo |

- **Ricerca.** `q` (fino a 100 caratteri, testo letterale) cerca **dentro** nome, cognome e ragione sociale (con due parole, nome e cognome in qualunque ordine) e **uguale** a codice contatto, codice fiscale, P.IVA, codice di una carta o e-mail. Il `code` della carta nel percorso della rettifica è quello mostrato in `fidelityCards[].code`.
- **Collegare e scollegare il codice di una carta.** Si modifica il contatto mandando `fidelityCards` con **l'elenco completo dei codici** che deve avere (`[ { "code": "…" } ]`, al più 20): i codici nuovi si aggiungono con zero punti, quelli che mancano si tolgono, gli altri restano com'erano (punti compresi). Il codice può essere quello di una carta semplice o di una **carta avanzata** esistente: più contatti possono avere lo stesso codice (una famiglia). I punti di una carta semplice non si scrivono mai così: si usa la rettifica.
- **Rettifica dei punti.** Solo per le carte **semplici** del contatto (codice e punti nel contatto): per il codice di una carta avanzata la risposta è `409` (`details`: `code` / `advancedCard`) e si usano le rettifiche della carta. Mai sotto zero: `409` (`points` / `insufficient`). La stessa `Idempotency-Key` con lo stesso corpo non applica la rettifica due volte. Se la prima richiesta non arriva a una risposta (il server si ferma o fallisce dopo la scrittura), la chiave resta **in sospeso per 24 ore**: le ripetizioni ricevono `409` `Idempotency-Key`/`pending` e i punti non si applicano mai una seconda volta; prima di fare altro si rilegge il contatto e se ne controllano i punti. Per la stessa operazione non si usa mai una chiave nuova.
- **Opposizione alla profilazione** (`profilingOptOut`, passo ST13b). Il contatto ha un campo booleano `profilingOptOut` (falso se assente) che lo esclude dal CRM del gruppo (elenchi, scheda, conteggi per persona, compleanni). Il negozio può mandarlo nel corpo di `POST …/contacts` e di `PATCH …/contacts/{contactId}` **solo con `true`**: registra che il cliente rifiuta la profilazione alla cassa. **`false` è sempre `422`** (`details`: `profilingOptOut` / `forbidden`, nulla si scrive), anche se il contatto ha già `true` e anche se il negozio l'aveva impostato lui: **togliere l'opposizione spetta solo al backoffice** (un utente con `contacts:write`). Una `PATCH` che non manda il campo lo lascia com'è. Le letture dei contatti (`GET …/contacts` e `GET …/contacts/{contactId}`) lo mostrano. Dal passo ST13c, impostare `true` cancella anche **tutti i tag del CRM** del contatto (manuali e conquistati), che non tornano togliendo l'opposizione; il negozio non vede né gestisce i tag.
- **Cestino.** Il negozio può **mettere un contatto nel cestino** (`409` se lo è già), **non** può ripristinarlo né eliminarlo per sempre. Un contatto nel cestino non si modifica (`409`). **Nessun'altra unicità** dei codici carta tra contatti; `account.email` e `account.phone` sono unici nel gruppo (`409`, `details` `taken`).
- **Primo scarico e aggiornamento.** Primo scarico: `GET …/contacts?limit=50` e poi `page.next` come `cursor` finché è `null` (senza `updatedSince`: i contatti **non** nel cestino). Si salva l'istante **di inizio** dello scarico. Aggiornamento: `GET …/contacts?updatedSince=<quell'istante>` a pagine, dal meno recente al più recente per `updatedAt`: ci sono i contatti nuovi, modificati e **cestinati** (`trashed: true`, da togliere dalla copia locale). Un contatto **eliminato per sempre** dal backoffice non compare: serve la rilettura completa periodica.

#### Gruppi di contatti

Sola lettura. Nessuna route per crearli, modificarli o eliminarli.

| Chiamata | Query ammessa | Risposta |
|---|---|---|
| `GET /v1/store-context/contact-groups` | `limit` 1–100 (default 50), `cursor`, `sort` (`name` predefinito, `updatedAt`, anche con `-`), `q` (testo nel nome), `updatedSince` | `200`, pagina di `{ id, name, priceListId, discountPercent, createdAt, updatedAt }` |

Con `updatedSince` i gruppi cambiati da quell'istante, dal meno recente. Un gruppo eliminato non compare né come cestinato: il primo scarico e la rilettura completa periodica (l'elenco è breve) sono il modo di toglierlo dalla copia locale.

#### Carte fedeltà avanzate

Le carte **avanzate** hanno un tipo, uno stato, un credito prepagato e i punti per raccolta; il legame con i clienti è il **codice** nel contatto. Il negozio le legge e le scrive per intero **tranne l'eliminazione**, che non esiste.

| Chiamata | Header richiesti | Corpo o query | Risposta |
|---|---|---|---|
| `GET /v1/store-context/fidelity-cards` | — | `limit` 1–100 (default 50), `cursor`, `sort` (`code` predefinito, `createdAt`, `updatedAt`, anche con `-`), `code`, `cardTypeId`, `enabled`, `updatedSince` | `200`, pagina di carte **intere** |
| `GET /v1/store-context/fidelity-cards/{cardId}` | — | — | `200`, `ETag` |
| `GET …/fidelity-cards/{cardId}/movements` | — | `limit` 1–100 (50), `cursor` | `200`, movimenti dal più recente |
| `POST /v1/store-context/fidelity-cards` | `X-Operator-Id`, `Idempotency-Key` | `code` (1–64), `cardTypeId`, `enabled` (vero se manca), `initialBalance` (> 0, 2 decimali, solo con un tipo prepagato), `initialPoints` `[ { collectionId, points } ]` (solo raccolte del tipo), `contactIds` (al più 20: contatti a cui dare il codice) | `201`, `Location`, `ETag` |
| `PATCH …/fidelity-cards/{cardId}` | `X-Operator-Id`, `If-Match` | `cardTypeId` e/o `enabled`; il codice non cambia mai (`422`) | `200`, `ETag` |
| `POST …/fidelity-cards/{cardId}/adjustments` | `X-Operator-Id`, `Idempotency-Key` | `balanceDelta` (≠ 0, 2 decimali), `pointsDeltas` `[ { collectionId, delta } ]` (interi ≠ 0, una sola volta per raccolta), `reason` (fino a 200); almeno uno tra credito e punti | `200` con la carta aggiornata |

- **La carta.** `id`, `code`, `cardTypeId`, `cardType` (`{ id, name, enabled, prepaid, pointsCollect }`), `enabled`, `balance` (`null` se non è un numero), `points` (`[ { collectionId, name, points, active } ]`: i punti **per raccolta**), `totalPoints` (somma delle raccolte attive), `contacts` (`[ { id, displayName } ]`, i primi 20 contatti non cestinati che hanno il codice) e `contactsCount` (quanti in tutto), `createdAt`, `updatedAt`.
- **Ricerca per codice.** `?code=<codice>` dà le carte che hanno **esattamente** quel codice (testo letterale, **maiuscole e minuscole contano**, gli spazi ai lati di un codice memorizzato dal legacy sono ignorati: `?code=ABC` trova anche `" ABC "`). Non c'è una ricerca per testo libero: la cassa legge il codice dal lettore.
- **Movimenti.** Ogni creazione con valori iniziali, ogni rettifica e ogni vendita scrive movimenti (`type` `manually`, `import`, `sale`, `canceled_sale`) con `balance` e `points` con segno e `operator` (`{ kind: "user", id, name }`). I movimenti scritti dal negozio hanno come utente **l'operatore** dichiarato in `X-Operator-Id` e `operator.store: true` (il campo manca nei movimenti scritti dal backoffice: il backoffice li mostra come fatti dalla cassa).
- **Creazione.** Il codice deve essere nuovo nel gruppo (`409`, `details` `code` / `taken`) e non contenere `|`. Credito e punti iniziali sono movimenti `manually`. I `contactIds` ricevono il codice (un contatto che non esiste o è nel cestino dà `422` `contactIds.<i>`). Una creazione con la stessa `Idempotency-Key` e lo stesso corpo risponde come la prima volta e non scrive due volte; **la chiave di una richiesta di esito ignoto resta tenuta per 24 ore** (creazione e rettifica muovono denaro: non si riprova con una chiave nuova, ma con la stessa).
- **Modifica.** `cardTypeId` (un tipo del gruppo) ed `enabled`: attivare e disattivare una carta. Verso un tipo non prepagato una carta con credito > 0 è `409` (`balance` / `notEmpty`): prima si azzera il credito con una rettifica.
- **Rettifiche.** Il credito solo con un tipo prepagato, i punti solo su raccolte del tipo (`422` `notAllowed`). È un'operazione atomica: credito e punti non scendono mai sotto zero (`409`, `details` `balance` / `insufficient` o `points.<collectionId>` / `insufficient`) e con la stessa `Idempotency-Key` e lo stesso corpo non si applica due volte. La risposta ha i saldi dopo la rettifica.

**Scarico delle carte per la cache della cassa — regola per il server di negozio (decisione dell'utente del 2026-11-25).** `updatedSince` filtra per la data di modifica della **carta**, che cambia alla creazione e alla modifica di tipo e stato, **non** quando cambiano credito e punti (vendite, ricariche e rettifiche). Quindi l'aggiornamento incrementale porta le carte **nuove, attivate/disattivate o con un altro tipo**, ma **non** dice che un saldo è cambiato. Per ora il modo corretto è:

1. **primo scarico** `GET …/fidelity-cards?limit=100` a pagine; poi `GET …/fidelity-cards?updatedSince=<istante di inizio dello scarico precedente>` per le carte nuove o cambiate di tipo o stato;
2. **mai fidarsi del saldo della copia locale per un pagamento con il credito o un riscatto**: alla cassa si rilegge la carta con `GET …/fidelity-cards?code=<codice letto>` (una chiamata) e si usa quel saldo; dopo ogni scrittura la risposta ha già il saldo aggiornato;
3. **rilettura completa periodica** dell'elenco per riallineare i saldi della copia locale (per i soli fini di visualizzazione).

#### Operatore e limiti delle scritture

Valgono le regole del §4.9 ("L'operatore delle scritture"): `X-Operator-Id` su **ogni scrittura** (contatti, carte, rettifiche), verificato prima di leggere il corpo; le **letture non lo chiedono**. Per queste chiamate l'operatore deve avere il permesso di **scrittura sui contatti** (`permissions.contacts.w`, il modulo "Contatti" della scheda utente: non quello dei prodotti). Se manca, o per qualunque altro motivo, la risposta è sempre `403 OPERATOR_NOT_ALLOWED`. Le scritture di contatti e carte contano nello **stesso limite di 120 scritture al minuto per chiave** delle scritture del catalogo (§4.9): `429 RATE_LIMITED` con `Retry-After`.

**Segnalazioni del cloud (nessun rifiuto).** Il negozio non vede mai un errore per questi motivi, ma gli amministratori del gruppo trovano un avviso nel registro delle attività: un **credito** aggiunto a una carta (creazione con `initialBalance` o `balanceDelta` positivo) **sopra una soglia** per singola operazione o per somma giornaliera della chiave; un codice di **carta avanzata già di altri contatti** collegato a un contatto. Le **letture dei contatti** sono tracciate con il solo numero di contatti letti. Un uso normale (per esempio il primo scarico, o la ricarica di una carta prepagata di importo comune) non ne risente; un credito oltre le soglie si completa comunque. Le chiavi si revocano subito dal backoffice se sono state rubate.

**Esempio — rettifica del credito di una carta:**
```
POST /v1/store-context/fidelity-cards/665f…/adjustments
Authorization: Bearer fc_sk_…
X-Operator-Id: 665f…
Idempotency-Key: <UUID generato dal server di negozio>
Content-Type: application/json

{ "balanceDelta": -4.5, "pointsDeltas": [{ "collectionId": "1a2b…", "delta": 5 }], "reason": "cassa" }
```
→ `200` con `{ "data": { "id": "665f…", "code": "ABC-1", "balance": 5.5, "totalPoints": 55, … } }`.

**Non esistono** per il negozio: l'eliminazione definitiva di un contatto o di una carta, il ripristino di un contatto dal cestino, il cestino multiplo, la scrittura dei gruppi di contatti, l'importazione e l'esportazione dei file.

### 4.11 Vendite — `/v1/store-context/sales`

Il server di negozio invia le vendite che la cassa ha fatto (anche **giorni dopo**, se è stato offline), le rettifica, registra i resi e gli annulli e, per un preventivo che la cassa rielabora, lo elimina. Tutte le chiamate usano la **chiave di negozio**; l'azienda e il punto vendita sono **sempre quelli della chiave** (nessun parametro o campo del corpo li sceglie). **Il negozio vede e scrive solo le vendite del proprio punto vendita**: una vendita di un altro punto vendita o di un altro gruppo non esiste (`404`), anche se la si conosce.

**Principi.**

- **Il cloud non rifiuta mai una vendita per una regola di business.** Una carta non attiva, un credito che non basta, un deposito di cassa mancante, un prodotto sconosciuto, un operatore che non è più attivo, totali che non tornano, un reso oltre la quantità venduta: la vendita si salva e il cloud registra un'**anomalia** che gli amministratori vedono nel backoffice. Si rifiuta soltanto un corpo malformato (`422`), una chiave non valida (`401`, `403`), un corpo troppo grande (`413`) e il limite di richieste (`429`).
- **Idempotenza sulle chiavi naturali, senza `Idempotency-Key`** (la cassa può restare offline per giorni): la vendita è identificata dal suo `timestampId` **e dal punto vendita**, il reso dal suo `timestampId`, l'annullo dallo stato. Rimandare la stessa operazione dà `200` con l'esito della prima, senza scrivere altro.
- **Operatore nel corpo** (`operatorId`), niente `X-Operator-Id`: è accettato solo se è uno degli utenti che il negozio legge da `GET /v1/store-context/users` (gli utenti del suo punto vendita, di un amministratore di azienda o di gruppo: stessa regola delle altre scritture); allora è salvato nella vendita e nei movimenti. Se non lo è (anche se è un utente di un altro punto vendita o un amministratore di piattaforma) la vendita si salva lo stesso, senza operatore, con l'anomalia `operatorUnknown`; se è nell'insieme ma non attivo, `operatorInactive`.
- **Importi in unità di valuta decimali** (`12.2`, non `1220`): fino a 6 decimali per i prezzi unitari, 2 per totali e pagamenti. Date in ISO 8601 UTC.
- **`If-Match` facoltativo** su rettifica, reso, annullo ed eliminazione: se c'è, deve essere l'`ETag` della vendita (`412` se è cambiata, `422` se non è un `ETag` nostro); se manca, vale l'ultima scrittura. **La ripetizione viene riconosciuta prima del confronto:** un reso con un `timestampId` già registrato o un annullo di una vendita già annullata rispondono `200` con il primo esito anche con un `If-Match` ormai vecchio, senza scrivere nulla. Dopo un `412` su un reso o un annullo si rilegge la vendita prima di fare altro e si ripete sempre con lo **stesso** `timestampId`, mai con uno nuovo.
- **Dimensione:** il corpo di una scrittura delle vendite è al più **1 MB** (`413` oltre).
- **Limite proprio: 600 scritture al minuto per chiave** (creazioni, rettifiche, resi, annulli, eliminazioni), separato da quello del catalogo e dei contatti; le letture contano solo nel limite generale di 600 richieste al minuto. Alla risposta `429` si aspettano i secondi di `Retry-After` e si **rimanda la stessa richiesta** (è idempotente): non serve un invio a lotti.
- **Una vendita che arriva quando il punto vendita non è più operativo** (disattivato, licenza scaduta) riceve `403 STORE_DISABLED` come ogni altra chiamata: si inserisce dal backoffice.

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `POST /v1/store-context/sales` | la vendita (sotto) | `201` + `Location` + `ETag`, o `200` se esisteva già |
| `GET /v1/store-context/sales?…` | **una** ricerca: `timestampId=…`, oppure `receiptNumber=…` e/o `reportNumber=…` (con `serialNumber=…` facoltativo, mai da solo: senza uno dei due numeri è `422`), oppure `contactId=…`; `limit` 1–**10** (default 10) | `200`, `data` lista (dal più recente), `page` `{ limit, next: null }` |
| `GET /v1/store-context/sales/{saleId}` | — | `200` + `ETag` |
| `PATCH /v1/store-context/sales/{saleId}` | rettifica (sotto) | `200` + `ETag` |
| `POST /v1/store-context/sales/{saleId}/refunds` | il reso | `201` + `Location` (`…/refunds/{timestampId}`) + `ETag`, o `200` con gli stessi header se già registrato |
| `POST /v1/store-context/sales/{saleId}/cancellation` | l'annullo | `201` + `Location` + `ETag`, o `200` con gli stessi header se la vendita era già annullata |
| `DELETE /v1/store-context/sales/{saleId}` | — | `204`; solo vendite **non fiscali** |
| `PUT …` | — | `405` con `Allow` |

#### Creazione

Il corpo è per **elenco chiuso di proprietà**: una proprietà sconosciuta è `422` (`unknown`). Unica eccezione, l'**oggetto prodotto di ogni riga** (vedi sotto).

| Campo | Note |
|---|---|
| `timestampId` | 1–64 caratteri `A-Z a-z 0-9 . _ : -`, mai fatto di soli punti (`.`, `..`: `422`). Chiave di idempotenza insieme al punto vendita. Lo stesso vale per il `timestampId` di un reso. |
| `date` | ISO UTC. Una data oltre 24 ore nel futuro si salva e dà l'anomalia `dateInFuture`. |
| `receiptType` | `receipt`, `invoice`, `charge` o `partitioned`. `partitioned` è la vendita madre di un **tavolo diviso**: porta i prodotti veri (il magazzino si muove come per ogni vendita), mentre le parti sono scontrini fiscali con una riga libera "Pasto completo"; **non ha effetti sulla fidelity** (i punti maturano sulle parti) e il backoffice la esclude dagli elenchi e dai ricavi come prima. Se porta un `fidelityCardCode`, un credito usato > 0 o una riga `000-r-*`, la vendita si salva lo stesso e il cloud registra l'anomalia `partitionedLoyalty` (mai applicata: la fidelity la portano le parti fiscali). Una vendita `invoice` crea anche **la fattura** (documento numerato dal cloud, §«Fattura dalla vendita» qui sotto). |
| `nonFiscal` | `true` per un preventivo (non fiscale). Predefinito `false`. |
| `operatorId` | id dell'utente che ha fatto la vendita, o `null`. |
| `cashDesk` | `{ deviceId, name, serialNumber, driver }` della cassa; mai indirizzi o credenziali. |
| `customer` | `{ "contactId": "…" }` o `null`. La copia del cliente la costruisce il server dal contatto del gruppo (mai dal corpo). Un contatto che non esiste: vendita senza cliente + anomalia `customerMissing`. |
| `fidelityCardCode`, `lotteryCode` | testi o `null`. |
| `products` | da 1 a 500 righe (vedi sotto). **Righe + modificatori + selezioni dei menu ≤ 500**: oltre, `422` (`products` / `tooMany`). |
| `totals` | `{ taxable, tax, total, taxableBeforeDiscount?, totalBeforeDiscount?, discount?: { adjustment: "discount"/"surcharge", kind, percentage, value } }` |
| `payments` | `{ cash, electronic, cheque, tickets, fidelityCredit, unpaid, paymentTypeId, posTerminalId, specific: [{ type, name, amount }] (≤ 20), ticketDetails: [{ id, name, amount, quantity }] (≤ 50; `id` è l'id testuale dell'emittente dei buoni pasto, come in `ticketsSuppliers` dell'azienda) }`; ogni importo è facoltativo (`0`). `fidelityCredit` è il credito della carta usato per pagare e **non può essere negativo** (`422` `payments.fidelityCredit` / `minimum`, anche nella rettifica): un valore negativo aggiungerebbe credito invece di toglierlo. |
| `fiscalReceiptInfo` | `{ date, report, number, amount }` (numero del rapporto giornaliero e dello scontrino) o `null`: si può mandare dopo con la rettifica. |
| `table`, `delivery`, `reservation`, `appointment`, `hotel`, `fullMeal` | oggetti facoltativi con le sole proprietà dell'esempio; qualunque altra è `422`. |
| `note`, `checkoutStartedAt` | nota (≤ 2000) e istante di inizio dell'incasso. |
| `invoice` | solo con `receiptType: "invoice"` (altrimenti `422`, `invoice` / `incorrect`): `{ "type": "TD01"…, "xml": { … } }`. `type` è uno tra `TD01`, `TD02`, `TD03`, `TD06`, `TD24`, `TD25`, `TD26` (assente: `TD24` se la fattura riepiloga vendite non pagate, altrimenti `TD01`); `xml` è l'oggetto FatturaPA parziale che la cassa già costruisce (campi sconosciuti accettati entro i limiti delle righe, **ma il cloud ne salva soltanto le sezioni che la fattura elettronica legge**: tipo di sconto/maggiorazione, ordine di acquisto, trasporto, esigibilità IVA e pagamento; ogni altro campo viene scartato). **Ogni valore è controllato sul suo dominio**: `ScontoMaggiorazione.Tipo` ∈ {`SC`,`MG`}; `EsigibilitaIVA` ∈ {`I`,`D`,`S`} (`S` solo se il cliente ha lo split payment); `CondizioniPagamento` ∈ `TP01`–`TP03`; `ModalitaPagamento` ∈ `MP01`–`MP23`; date `YYYY-MM-DD` reali (date-ora `YYYY-MM-DDThh:mm:ss`); importi e pesi finiti, non negativi e limitati; testi con soli caratteri ammessi dalla fattura elettronica (latino di base e Latin-1, **niente caratteri di controllo né `<`, `>`, `&`**) e lunghezze dello schema. Un valore fuori dominio **si scarta** e la vendita registra l'anomalia `invoiceXmlInvalid` con i percorsi (`fields`); mai un rifiuto. **Banca e beneficiario non sono della cassa:** l'`IBAN` di un pagamento si accetta solo se è uno di quelli delle banche dell'azienda (e ABI, CAB, BIC e istituto vengono da quella banca, mai dalla cassa); altrimenti l'IBAN e i dati bancari si scartano (`invoiceIbanUnknown`). Il `Beneficiario` è sempre l'azienda. |
| `unpaidSaleIds` | solo con `receiptType: "invoice"` (altrimenti `422`, `unpaidSaleIds` / `incorrect`): fino a **500** id delle vendite non pagate che la fattura **riepilogativa** raccoglie (§«Fattura dalla vendita»). `invoice.type: "TD24"` senza `unpaidSaleIds` si salva lo stesso con l'anomalia `invoiceTypeWithoutUnpaid`. |
| `deliveryIds` | i DDT che la fattura raccoglie arriveranno con il modulo dei documenti: oggi un elenco non vuoto è `422` (`deliveryIds` / `notAllowed`), mai ignorato in silenzio. |

**Righe.** Ogni elemento di `products` è **l'oggetto prodotto completo, come oggi lo manda la cassa** (con i campi del prodotto che il cloud non conosce): non serve toglierne nulla. Limiti: solo tipi JSON, al più 6 livelli e 2000 valori per riga, testi fino a 2000 caratteri, liste fino a 200 elementi, **nessuna chiave che inizi con `$` o contenga `.`** (altrimenti `422`, `forbiddenKey`). Il cloud **salva solo un elenco di campi**, che può crescere senza cambiare le casse installate:

- dalla cassa: `qt` (quantità già moltiplicata per la quantità di vendita del barcode; **negativa per un reso nello stesso scontrino**), `price` (`price` imponibile unitario, `taxed` lordo unitario, `discount` in percentuale, `tax` aliquota, `listId`, `currency`, `taxData` con `id`, `value`, `natura`, `description`, `department`), `discountPercentage`, `timestampId` (della riga), `menuParentId`, `variantParentId`, `sent`, `sentBy`, `barcodeRead` (il barcode letto, usato per lo scarico), `halfPortion`, `generic`, `group`, `exit`, `scaleType`, `availability.scales`, `variant.status`, `modularBundle.priceRule`;
- `selectedVariants.plus|minus|info[]` ridotti a `_id`, `qt`, `price` (`price`, `taxed`, `tax`) e `modularBundleSelected.products[]` ridotti a `_id` e `qt` (la quantità **già scalata** dalla cassa);
- **dal catalogo del cloud, mai dalla cassa**: `_id`, `code`, `name`, `type`, `categories`, `departmentId`, `availability.warehouse`, `bundleProducts` e i costi (`simpleCost`, `lastAveragePrice.total.averagePrice`, `roomsSettings.percentageFee`). **Unica eccezione:** se il prodotto del catalogo è **generico** (`generic: true`), la riga tiene il `name` (testo per lingua) inviato dalla cassa, perché la cassa lo vende con una descrizione scelta alla vendita; per ogni altro prodotto il `name` inviato è ignorato (decide il catalogo, mai la cassa). Una riga **senza `_id`**, o con `freeProduct: true`, è un prodotto libero: `name`, `code` e `departmentId` si prendono dalla cassa. Un `_id` che il catalogo non ha si salva con quello che dice la cassa e dà l'anomalia `productMissing`.
- **Numeri entro limiti.** `|qt| ≤ 1.000.000` (righe, modificatori e selezioni dei menu) e `|price.*| ≤ 1.000.000.000`: un valore fuori limite **si scarta** (non si rifiuta la vendita) e il ricalcolo registra `quantityMissing` o `priceMissing` sulla riga. Un magazzino non va mai a `Infinity`: una quantità che, convertita nell'unità di giacenza, non è finita non muove quel prodotto (anomalia `invalidQuantity`).
- **Ricariche della carta prepagata.** Una riga conta come ricarica (`000-r-multi…`, `000-r-mono…`) **solo** se è un prodotto del catalogo il cui `code` ha quel prefisso: un prodotto libero o un id sconosciuto con quel codice non dà credito e registra `refillNotInCatalog`. Una ricarica maggiore dei pagamenti diversi dal credito (contanti, elettronico, assegni, buoni) registra `refillNotCovered`. Il credito aggiunto da una vendita del negozio passa dalle **stesse soglie di allerta** delle carte dei contatti (`store.creditAlert`, per operazione e per giorno: §4.10), anche quando una rettifica porta la vendita su un'altra carta avanzata; nessun rifiuto, e un errore dell'allerta non rende mai una vendita già salvata un errore.

**Esempio — richiesta:**
```
POST /v1/store-context/sales
Authorization: Bearer fc_sk_…
Content-Type: application/json

{
  "timestampId": "1732701600123-A1",
  "date": "2026-11-27T10:00:00.000Z",
  "receiptType": "receipt",
  "operatorId": "665f1a2b3c4d5e6f7a8b9c01",
  "cashDesk": { "deviceId": "dev-1", "name": "Cassa 1", "serialNumber": "99MEY012345" },
  "customer": { "contactId": "665f1a2b3c4d5e6f7a8b9c02" },
  "fidelityCardCode": "ABC-1",
  "products": [
    {
      "_id": "665f1a2b3c4d5e6f7a8b9c10",
      "name": { "it": "Pizza" },
      "qt": 2,
      "price": { "price": 10, "taxed": 12.2, "discount": 0, "tax": 22, "listId": "list-1", "currency": "EUR", "taxData": { "id": "tax-001", "value": 22, "natura": null, "description": "Ordinaria", "department": 1 } },
      "timestampId": "line-1",
      "barcodeRead": "8001234567890",
      "description": "campo che il cloud non salva"
    }
  ],
  "totals": { "taxable": 20, "tax": 4.4, "total": 24.4 },
  "payments": { "cash": 20, "fidelityCredit": 4.4 },
  "fiscalReceiptInfo": { "date": "2026-11-27T10:00:04.000Z", "report": 101, "number": 12, "amount": 24.4 }
}
```
→ `201`, `Location: /v1/store-context/sales/665f…`, `ETag: "…"`:
```
{ "data": {
  "id": "665f1a2b3c4d5e6f7a8b9c99", "timestampId": "1732701600123-A1", "date": "2026-11-27T10:00:00.000Z",
  "receiptType": "receipt", "nonFiscal": false, "fiscalState": null,
  "number": { "report": 101, "number": 12 }, "total": 24.4,
  "checks": { "status": "ok", "anomalies": 0 },
  "fidelity": { "cardCode": "ABC-1", "balance": 5.6, "points": [{ "collectionId": "1a2b…", "points": 15 }] },
  "invoice": null, "version": "…"
} }
```
`invoice` è `null` per ogni vendita che non sia una fattura (vedi sotto). `fidelity` è lo stato della carta **dopo** la vendita, da stampare sullo scontrino (`null` se la vendita non ha carta; per una carta semplice `balance` è `null` e `points` ha un solo elemento con `collectionId: null`). `checks.status` è `differences` se il ricalcolo del server (aritmetiche di righe, totali, IVA e pagamenti, con tolleranza di 0,01, e aliquota usata) non torna con la cassa; `checks.anomalies` è il numero delle anomalie registrate. **La cassa fa fede sui totali**: il cloud non li cambia mai.

**Duplicati.** Se esiste già una vendita **dello stesso punto vendita con lo stesso `timestampId`** (anche scritta dal vecchio sistema) la risposta è `200`, con la stessa forma, `Location` e l'esito della prima: nessuna vendita nuova, nessun movimento. Se il corpo è diverso dal primo, la risposta è comunque `200` e il cloud registra l'anomalia `duplicateDiffers` nella vendita esistente: **non esiste `409`** per i duplicati, perché bloccherebbe per sempre la coda di una cassa offline.

**Fattura dalla vendita (`receiptType: "invoice"`).** Nella **stessa transazione** della vendita il cloud crea il documento della fattura e risolve da solo, dal database, ciò che la cassa non deve (e non può) decidere:

- **Una fattura è sempre fiscale** (regola del 2026-11-30). Una vendita `receiptType: "invoice"` con `nonFiscal: true` si salva così come inviata, ma **non ha mai numero, documento né invio**: anomalia `nonFiscalInvoice` e `invoice: null`; non consuma il limite delle fatture del negozio.
- **Prima di numerare.** Senza cliente (nessun `customer`, o un contatto che non esiste) **non c'è né numero né documento**: la vendita si salva con l'anomalia `invoiceCounterpartMissing` e `invoice: null`. Lo stesso per una **data fuori finestra** (dal 1° gennaio dell'anno precedente, nel fuso del punto vendita, a domani alla stessa ora): anomalia `invoiceDateOutOfRange`, nessun numero, nessun documento. Il backoffice è invece rifiutato (`422`, `customer` / `incorrect`, `date` / `outOfRange`).
- **Numero e sezionale.** Il numero è progressivo per azienda, serie, sezionale e anno e **non si ripete mai**, qualunque cassa o il backoffice stiano fatturando nello stesso momento. Sezionale: quello scelto dal punto vendita se l'azienda lo ha ancora, altrimenti quello della cassa, altrimenti nessuno (se il sezionale del punto vendita è sparito la vendita non si rifiuta: anomalia `prefixSuffixMissing`). L'anno è quello della data della vendita nel fuso del punto vendita (a capodanno vale l'ora locale, non quella del server; fuso non valido: `Europe/Rome` e anomalia `timezoneInvalid`). L'ultimo numero emesso fuori da Flood (`lastInvoiceNumber`) vale solo per il primo anno, senza sezionale.
- **Cedente e cliente.** `company` e `counterpart` del documento sono **copie costruite dal database** (l'azienda del punto vendita e il contatto indicato in `customer`), mai dati del corpo; la copia del cliente non porta mai account, password, token, servizi, note, carte né altri dati interni.
- **Invio elettronico.** Solo se l'azienda ha un hub **che può portare le fatture del gruppo** — `aruba`, oppure `aruba__<dealer>` col dealer del gruppo — il documento prende un `progressivo_invio` (unico per azienda e anno su tutti i tipi) e, **dopo il commit**, il suo record viene messo nella coda di invio, **al più una volta** (la vendita registra il tentativo in `floodCloud.invoice.queuedAt` prima di scrivere il record). Con l'hub di un altro dealer: documento creato e numerato, **non** in coda (`sendStatus: "notQueued"`), nessun progressivo, anomalia `invoiceHubMismatch`. Senza hub: nessun progressivo, nessun record, `sendStatus` `null`.
- **Vendite non pagate (`unpaidSaleIds`, TD24).** Le vendite indicate passano a `status: "invoiced"` nella stessa transazione, **in modo atomico**, e i loro id si salvano nel documento (`metadata.unpaidIds`, come il legacy). Si raccoglie solo una vendita **fiscale** (non un preventivo, non un conto madre `partitioned`, non una fattura) **del proprio punto vendita**, della **stessa azienda e dello stesso cliente** della fattura, con `unpaid > 0`, non già fatturata, né annullata né resa. Le altre **non si toccano**: la fattura si crea con l'anomalia `unpaidSaleInvalid` (con gli id); dal backoffice sono un `409` (`unpaidSaleIds.<posizione>` / `invalid`) senza scrivere nulla, e il perimetro è quello del ruolo. Se due riepilogative si contendono le stesse vendite la perdente riparte (fino a tre volte): poi `409` (`unpaidSaleIds` / `race`) dal backoffice e, dalla cassa, la fattura si crea **senza raccoglierle** con l'anomalia `unpaidSaleRace`.
- **Limiti.** Ogni creazione di fattura passa da un budget proprio per chiave (`RATE_LIMIT_STORE_INVOICES_PER_STORE`, 60 al minuto: oltre, `429` con `Retry-After`) e, se le fatture di una chiave in un giorno UTC superano `STORE_INVOICE_ALERT_PER_DAY` (500), il registro delle attività scrive una sola volta l'allerta `store.invoiceAlert` (nessun rifiuto).

Nella risposta (e in ogni ripetizione della stessa vendita) `invoice` dice dove trovare il documento e il numero da stampare:
```
"invoice": { "documentId": "665f…", "number": 42, "prefixSuffix": "FE", "prefixSuffixPosition": "prefix", "year": 2026, "sendStatus": "queued" }
```
`number` e `prefixSuffix` si stampano insieme secondo `prefixSuffixPosition` (`prefix`: `FE42`; `suffix`: `42FE`; `null`: solo il numero). `sendStatus` è `queued` (nella coda di invio), `notQueued` (l'azienda invia tramite hub ma il documento **non** è in coda: la coda non ha risposto, o l'hub non è del dealer del gruppo; il backoffice lo segnala come «non in coda» e, se la coda non aveva risposto, **la stessa vendita rimandata dalla cassa lo rimette in coda**, senza duplicarlo), un altro stato dell'invio elettronico o `null` (nessun hub). Un errore della coda **non** fa fallire la vendita: resta `201`. La **stessa vendita rimandata** non crea mai un secondo documento né un nuovo numero: risponde `200` con lo stesso `invoice`. `invoice` è `null` anche quando non si è potuta fare la fattura (senza cliente, data fuori finestra, azienda non trovata). Una vendita `invoice` non si elimina mai (`409`, `receiptType` / `invoice`: anche se era un preventivo), si annulla; la nota di credito è al §4.13.

**Cosa fa il cloud nella stessa transazione.** Salva la vendita nella forma che il sistema precedente legge; scarica il magazzino (solo se il gruppo lo usa, dal deposito di cassa del punto vendita; quantità nell'unità di giacenza; giacenze negative consentite; i modificatori `plus` e le selezioni dei menu scaricano come prodotti; una riga con quantità negativa carica); applica la fidelity (credito usato e punti della carta, sul totale al netto del credito e delle ricariche). Tutto o niente.

#### Lettura

`GET …/sales/{saleId}` e gli elementi delle ricerche hanno la stessa forma:
```
{ "data": {
  "id": "665f…", "timestampId": "…", "date": "…", "receiptType": "receipt", "nonFiscal": false,
  "fiscalState": null,                       // null | "refunded" | "canceled"
  "operatorId": "665f…", "customer": { "contactId": "665f…" }, "fidelityCardCode": "ABC-1", "lotteryCode": null, "note": null,
  "products": [ { "index": 0, "productId": "665f…", "lineId": "line-1", "code": "P-1", "name": { "it": "Pizza" }, "quantity": 2,
                  "unitPrice": { "net": 10, "gross": 12.2 }, "discountPercent": 0, "taxRate": 22, "taxId": "tax-001", "barcode": null, "returned": 0 } ],
  "totals": { "taxable": 20, "tax": 4.4, "total": 24.4, "discount": { "adjustment": null, "kind": null, "percentage": 0, "value": 0 } },
  "payments": { "cash": 20, "electronic": 0, "cheque": 0, "tickets": 0, "fidelityCredit": 4.4, "unpaid": 0 },
  "fiscalReceiptInfo": { "date": "…", "report": 101, "number": 12, "amount": 24.4 },
  "refunds": [ { "timestampId": "R-1", "canceled": false, "date": "…", "products": [ { "index": 0, "productId": "665f…", "quantity": 1 } ],
                 "value": { "taxable": 10, "tax": 2.2, "total": 12.2 }, "fiscalReceiptInfo": { … } } ],
  "checks": { "status": "ok", "anomalies": 0 },
  "invoice": null,
  "version": "…"
} }
```
- `invoice` è lo stesso oggetto della risposta alla creazione (dove trovare il documento della fattura e il numero da stampare), `null` per una vendita che non è una fattura o senza documento.
- In `number` della risposta alla creazione `report` e `number` sono `null` finché la vendita non ha `fiscalReceiptInfo`.
- `index` è la **posizione stabile** della riga (le righe di una vendita non cambiano mai): è ciò che il reso usa. `returned` è la quantità già resa (da resi fatti dal nuovo sistema).
- Del cliente c'è **solo l'id** del contatto: per i dati si legge il contatto (§4.10). Le anomalie e il ricalcolo si vedono nel backoffice, qui solo il numero.
- Le ricerche per `receiptNumber`/`reportNumber` trovano la vendita da rendere o annullare (aggiungere `serialNumber` quando i numeri si ripetono tra più stampanti); `contactId` dà gli ultimi acquisti del cliente. Vale solo il proprio punto vendita, preventivi compresi.

**Lotti e matricole nelle righe (passo LT3).** In un gruppo con `stockTracking` ogni riga di una vendita (e di un reso in scontrino, `qt` negativa) può portare due campi nuovi; in un gruppo senza il tracciamento, o per un prodotto non tracciato, si **scartano senza errore** e la vendita va come prima:
- `lot`: `{ "id": "665f…" | null, "code": "L-2026-01" | null, "expiry": "2027-01-31" | null }`. La giacenza si scarica dal lotto indicato: vale prima `id`, poi `code` (maiuscole e minuscole indifferenti), poi il lotto del barcode letto (per i prodotti a lotti, il barcode di un lotto lo indica da solo), infine l'assegnazione automatica per scadenza (FEFO) o per ingresso (FIFO). Una riga di reso (`qt` negativa) rimette la merce nello stesso lotto. **Una vendita non è mai rifiutata per un lotto**: un lotto sconosciuto (o di un altro gruppo) manda la quantità alla giacenza senza lotto con l'anomalia `lotUnknown` (`lotMissing` se il lotto del barcode non esiste più); uno scarico che porta un lotto sotto zero lo permette con `lotOverdrawn`. Per i prodotti a lotti il lotto con scadenza (`lotExpiry`) o senza (`lot`) è salvato nella riga; la vendita di un lotto scaduto la decide il POS.
- `serials`: elenco di matricole (testi di 1–64 caratteri, al più 300, senza ripetizioni, unicode normalizzato). Per un prodotto **con matricole** una riga venduta (`qt` > 0) **deve** portare tante matricole quante le unità vendute: altrimenti la vendita è **rifiutata** con `422` su `products.N.serials` e `issue` `serialsRequired` (mancano) o `serialQuantity` (numero diverso dalla quantità, nell'unità di giacenza; dopo la conversione con il rapporto del prodotto). È l'**unico** rifiuto di una vendita per lotti e matricole; non vale per le righe dei componenti di un menu né per i resi. Una matricola che non è in giacenza, ripetuta o oltre il limite del prodotto non rifiuta nulla: anomalie `serialNotInStock`, `serialDuplicate`, `serialLimitReached`.
Nelle letture (`GET …/sales`, creazione, ricerche) ogni riga ha `lot` (`{ id, code, expiry }` o `null`) e `serials` (elenco, vuoto se non ce ne sono). Per scegliere il lotto della riga la cassa legge `…/catalog/products/{productId}/lots` e `…/catalog/scan` (§4.9, passo LT6): un lotto scaduto o sconosciuto non fa mai rifiutare la vendita. Nelle letture il reso ha `refunds[].products[].serials`.

Limiti LT3: al massimo 300 matricole per prodotto in una vendita (il resto si scarta con l'anomalia `serialsExcess`, una matricola ripetuta con `serialDuplicate`) e 3000 in tutta la vendita (`422` `products` `tooManySerials`). La riga salva `lot.resolvedId`, il lotto risolto alla vendita. Il reso conta le matricole in unita' di carico. `creditLines[].serials` (facoltativo) sceglie le matricole di una nota di credito parziale (`422` `creditLines.N.serials`: `serialsNotInLine`, `serialQuantity`); quelle gia' restituite da note precedenti sono escluse.

**Reso con matricole.** Nel corpo di `POST …/sales/{saleId}/refunds` ogni elemento di `products` può portare `serials`. Sono **obbligatorie** quando la riga ha ancora più matricole della quantità resa (`422` `products.N.serials` `serialsRequired`); devono essere tra quelle ancora sulla riga (`serialsNotInLine`: non della riga, già rese o ripetute) e in numero uguale alla quantità resa (`serialQuantity`). Se la riga ne ha ancora esattamente quante la quantità resa, si possono omettere: il reso le prende tutte. Le matricole rese tornano in giacenza e si conservano nel reso (`refunds[].products[].serials`); un reso senza matricole non ne restituisce. L'**annullo** non cambia: rimette in giacenza esattamente ciò che la vendita e i resi hanno mosso, lotti e matricole compresi.

#### Rettifica — `PATCH …/sales/{saleId}`

Fusione dei campi mandati (merge patch, `Content-Type: application/json`): `operatorId`, `payments` (gli importi non mandati restano), `customer` (`{ contactId }` o `null` per toglierlo), `fidelityCardCode` (o `null`), `fiscalReceiptInfo` (sostituisce tutto: serve per mandare il numero dello scontrino dopo la vendita) e `lotteryCode`. **Righe e totali non cambiano mai**: si correggono con un reso o un annullo. Una proprietà diversa è `422`; un corpo vuoto è `422`.

Il cambio di carta, di cliente o del credito usato **riconcilia la fidelity** (i punti della carta vecchia tornano indietro, la nuova li riceve). Ripetere la stessa rettifica non scrive nulla e dà lo stesso `ETag`. Una vendita già annullata o già in una fattura riepilogativa si rettifica comunque (con un'anomalia).

#### Reso — `POST …/sales/{saleId}/refunds`

```
{
  "timestampId": "R-1732790000000-A1",
  "date": "2026-11-28T09:00:00.000Z",
  "operatorId": "665f…",
  "products": [ { "index": 0, "productId": "665f…", "quantity": 1 } ],
  "value": { "taxable": 10, "tax": 2.2, "total": 12.2 },
  "fiscalReceiptInfo": { "date": "…", "report": 102, "number": 3, "amount": 12.2 }
}
```
`index` è la posizione della riga nella vendita; `productId` è facoltativo e, se c'è, deve essere quello della riga (altrimenti `422`, `products.N.productId` / `incorrect`); un `index` che non è una riga, o è una riga con quantità venduta ≤ 0 (per esempio un reso nello stesso scontrino), è `422` (`products.N.index` / `incorrect`). `quantity` > 0. `value` è facoltativo (se manca lo calcola il cloud). Il reso è **parziale e ripetibile**: ogni reso ha il proprio `timestampId`; lo stesso `timestampId` dà `200` col reso già registrato. Una quantità oltre il venduto, o un reso su una vendita annullata, **non si rifiuta**: anomalia (`refundExceedsSold`, `refundAfterCancel`). Effetti: la vendita passa a `fiscalState: "refunded"`, il magazzino carica le quantità rese e la fidelity toglie i punti **in proporzione** a quanto è stato reso in tutto. Se la riga resa è una **ricarica** valida (vedi sopra), il suo credito si **storna in proporzione alla quantità resa** (ricarica da 100 resa per intero: −100; una unità su due da 50: −50), in modo cumulativo e **mai oltre quanto la vendita aveva ricaricato** (ogni riga conta `max(0, min(reso, venduto)) × max(0, prezzo)`; il totale resta tra 0 e le ricariche della vendita: un reso non dà mai credito); il credito usato per pagare non si tocca con un reso parziale (l'annullo storna tutto). Una vendita non può avere più di **200 elementi in `refund[]`** (un annullo ne è uno): un reso ne lascia sempre uno libero; oltre, `409` (`details` `refund` / `refundsLimit`): è un limite di dimensione del documento, non una regola di business. Un reso già registrato (stesso `timestampId`) è sempre `200`. Risposta: `{ "data": { "sale": <vendita>, "refund": <il reso> } }`.

#### Annullo — `POST …/sales/{saleId}/cancellation`

Corpo: `{ "date": "…", "operatorId": "665f…", "fiscalReceiptInfo": { … } }` (`date` obbligatoria). `fiscalState` diventa `"canceled"`; l'annullo si **aggiunge** ai resi (che restano); il magazzino torna com'era prima della vendita e la fidelity è stornata del tutto, ricariche comprese. **Idempotente per stato**: su una vendita già annullata la risposta è `200`, senza scrivere. Risposta: la vendita.

#### Eliminazione — `DELETE …/sales/{saleId}`

Solo per una vendita **non fiscale** — `sType` esattamente `true`, **senza numero di scontrino** (`fiscalReceiptInfo.number` assente o `null`: un preventivo che ha ricevuto un numero è una vendita fiscale) e non in una fattura riepilogativa — cioè il **preventivo che la cassa rielabora**: storna del tutto magazzino e fidelity, ne scrive la **lapide** e la elimina (`204`). Una vendita fiscale non si elimina mai: si annulla (`409`, `details` `nonFiscal` / `fiscal`); una vendita già in una fattura riepilogativa nemmeno (`409`, `status` / `invoiced`).

**Un preventivo eliminato non torna.** La cassa dà alla vendita rielaborata un **nuovo** `timestampId`. Se però la coda offline reinvia la creazione del preventivo eliminato (la sua chiave `punto vendita + timestampId` ha la lapide; più preventivi del vecchio sistema con lo stesso `timestampId` si eliminano tutti, la lapide è una per chiave), la risposta è `200` con `{ "data": { "status": "deleted", "saleId": "…", "timestampId": "…" } }`, **senza** `Location` né `ETag`, **senza alcun effetto** (nessuna vendita, movimento o credito) e mai un errore `4xx` (bloccherebbe la coda). La cassa lo tratta come "già gestita".

#### Vendite fatte dal vecchio sistema

Un reso, un annullo, una rettifica o un'eliminazione di una vendita **scritta dal vecchio sistema** funzionano: alla prima operazione il cloud la **adotta** ricostruendo lo stato già applicato (magazzino dai suoi movimenti, fidelity dai dati salvati) e registra l'anomalia `legacyStateApproximated`. Per la fidelity di una vendita adottata il cloud usa le **formule del vecchio sistema** sui dati salvati: carta semplice `floor(totale lordo / regola)`; carta avanzata, credito usato e righe di ricarica come memorizzate, punti `floor(totale lordo / conversione)` per ogni raccolta del tipo di carta (alle condizioni di data e minimo della raccolta). Se la carta avanzata **non esisteva ancora** alla data della vendita (o non ha data di creazione) non si assume nessun effetto e si registra `legacyCardAfterSale`: non si restituisce mai credito che il vecchio sistema non aveva addebitato. Un punto vendita deve passare al nuovo sistema **tutto insieme**: non si fanno resi con il vecchio sistema su vendite create con questo.

### 4.12 Stato dei tavoli — `/v1/store-context/table-states`

Il server di negozio salva nel cloud il **conto aperto di ogni tavolo** (il cloud è anche il **backup** da cui il POS ripristina i tavoli del server locale) e lo cancella quando il tavolo si chiude o viene eliminato. Tre chiamate, tutte con la **chiave di negozio**. L'azienda e il punto vendita sono **sempre quelli della chiave** (nessun parametro o campo del corpo li sceglie): il negozio legge, scrive e cancella **solo i conti del proprio punto vendita**. Non serve alcuna funzione del gruppo (la funzione `rooms` si controlla solo nel backoffice) e non c'è `X-Operator-Id`: la sincronizzazione è automatica e l'operatore (`userId` del conto) è dichiarato dal POS, mai usato per autorizzare. Le scritture non producono eventi nel registro attività.

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `PUT /v1/store-context/table-states/{tableId}` | la busta `{ savedAt, checkout }` (sotto) | `200`, `data` `{ "status": "saved" }` o `{ "status": "stale" }` |
| `GET /v1/store-context/table-states?limit=…&cursor=…` | `limit` 1–**20** (default 20), `cursor` (dalla pagina precedente) | `200`, `data` lista di `{ tableId, savedAt, checkout }`, `page` `{ limit, next }` |
| `DELETE /v1/store-context/table-states/{tableId}` | — | `204` anche se il tavolo non c'è |
| altri metodi | — | `405` con `Allow` |

Nessuna delle tre usa `Idempotency-Key`, `If-Match` o `ETag`; il `PUT` non risponde `Location`. Ogni parametro di query non elencato è `422`.

#### Regole operative (da rispettare)

1. **Un solo scrittore per punto vendita.** Chi usa queste chiamate **non chiama più** il `sync-status` del vecchio sistema (`POST …/ms/rooms/sync-status`): quello cancella e ricrea **tutti** i conti del punto vendita con un'altra chiave. Una miscela transitoria è tollerata e il `PUT` di un tavolo elimina gli eventuali conti del vecchio sistema dello stesso tavolo, ma non va cercata.
2. **Le chiamate dello stesso punto vendita vanno serializzate e in ordine.** Il cloud **non conserva lapidi**: un `PUT` vecchio che arriva dopo il `DELETE` dello stesso tavolo **fa ricomparire il tavolo** (e il ripristino lo riporterebbe in cassa). Il server di negozio tiene **una coda** per punto vendita, manda una chiamata alla volta, aspetta la risposta e, su `429`, `5xx` o errore di rete, **rimanda la stessa chiamata prima di tutte le successive**. Mai `PUT` e `DELETE` dello stesso tavolo in parallelo. L'ordine dei `PUT` dello stesso tavolo è difeso anche da `savedAt` (sotto), ma non quello tra `PUT` e `DELETE`.
3. **`PUT` dopo ogni operazione sul tavolo, `DELETE` alla chiusura** (conto pagato, tavolo eliminato o unito a un altro): un conto chiuso non cancellato resta nel backup e al ripristino **riapre un tavolo già pagato**.
4. **Ripristino: leggere TUTTE le pagine prima di svuotare i tavoli locali.** Si segue `page.next` fino a `null` e solo dopo si sostituiscono i tavoli del server locale. Se una pagina fallisce, i tavoli locali non si toccano.
5. **Il conto è ricostruibile, non completo.** Vedi sotto: al ripristino il POS **ricostruisce dal proprio catalogo** la parte delle righe che il cloud non conserva.

#### Identificativo del tavolo (`tableId`)

È l'id del tavolo della configurazione del punto vendita (`table.originalTable.id`): lettere minuscole e cifre, da 1 a 40 caratteri (in produzione 25–32), più, per un **sottotavolo**, il numero dopo un trattino (`<idTavolo>-<n>`, `n` di 1–3 cifre). Espressione: `^[a-z0-9]{1,40}(-[0-9]{1,3})?$`, al più 44 caratteri. Un valore diverso è `422` (`tableId`), controllato **prima** di leggere il corpo. Deve essere **uguale** al `table.originalTable.id` del conto, altrimenti `422` (`checkout.table.originalTable.id` / `incorrect`).

#### Identificativo del conto (`timestampId` e QR variabile)

Il `timestampId` del conto è anche l'**id del conto per il QR variabile** (§4.19): se è un testo `^[A-Za-z0-9_-]{1,64}$` il cloud lo salva come `billId` e il conto può avere un QR variabile; altrimenti il `PUT` **riesce lo stesso** (il tavolo si salva sempre) ma il conto non è riconoscibile da un codice e la cassa non deve mostrare alcun QR per quel conto. Non cambia nulla per i conti già salvati.

#### Conto leggibile dagli integratori (passo PG3)

Dal passo PG3 un integratore di piattaforma (per esempio il pagamento al tavolo con Flood Pay) **legge il conto aperto** che hai salvato con questo `PUT`. Non cambia nulla nelle chiamate e nelle risposte del negozio: la **revisione** del conto (`floodCloud.rev`, un contatore che il cloud aumenta di uno a ogni `PUT` che scrive, da 1 alla prima scrittura del tavolo) è **interna**, non compare in nessuna risposta né in `GET …/table-states`, e un `PUT` `stale` non la muove. Perché il conto sia leggibile dall'integratore, ricorda che il cloud ne espone solo una parte, calcolata dai dati che mandi:
- **`timestampId` del conto** canonico (`^[A-Za-z0-9_-]{1,64}$`): senza, il conto risulta «non sincronizzato» e non si mostra né importo né righe.
- **`timestampId` di ogni riga** canonico (stessa espressione) e **unico** nel conto; le righe di varianti e di menu devono avere `variantParentId` / `menuParentId` che nomina una riga del conto. Una riga senza id valido, un id ripetuto, un padre mancante, un giro di padri, `qt`, `price.taxed` e `price.discount` fuori dai limiti (quantità 0–1 000 000, sconto 0–100) rendono le righe non leggibili: l'integratore vede solo il totale.
- **`finalTotalCheckout`**: il totale del conto, numero finito (euro). È **il totale che fa fede**: l'integratore lo legge in centesimi; se manca o non è un numero il conto non è leggibile.
- **`payments[]`** con `amount` (euro) e, per i pagamenti che possono restare in sospeso, `metadata.status`: un pagamento conta come pagato se lo `status` manca o è `completed`. Qualunque pagamento presente toglie all'integratore la possibilità di pagare per righe.
- **Conto diviso:** `table.subtables`, `separation`, `partition` (o `table.partition.quantity` oltre 1) e `groupsSeparation` dicono al cloud che il conto è diviso: l'integratore non lo paga.
- **Presenza:** se il server del negozio non è visto da più di 150 secondi il conto non accetta pagamenti.
Il resto del conto (cliente, operatori, note, metadati, dati dei pagamenti) non esce mai dal cloud verso l'integratore. Un conto salvato con questo `PUT` è l'unico che l'integratore può leggere; un conto rimasto dal sistema precedente risulta «non sincronizzato».

#### Scrittura — `PUT …/table-states/{tableId}`

Corpo `application/json` (`415` altrimenti), **al più 8 MB** (`413` oltre: è sopra il conto più grande visto in produzione, 5,1 MB con tutto il `device`). Un conto di un tavolo **sostituisce** quello salvato.

| Campo | Regola |
|---|---|
| `savedAt` | intero ≥ 1: l'**istante in cui il POS ha salvato il conto**, in millisecondi dall'epoca, **secondo l'orologio del POS**. Definisce l'ordine delle scritture **di quel tavolo**: deve crescere a ogni salvataggio (monotono per tavolo). Più di **5 minuti** oltre l'ora del cloud è `422` (`savedAt` / `maximum`). Non è `savedTimestamp` del conto (che il cloud non usa per l'ordine). |
| `checkout` | il conto aperto (oggetto). Sotto, cosa si conserva. |

Una proprietà della busta diversa da queste è `422`. Nel `checkout` sono **riservate** le chiavi `_id`, `companyId`, `placeId`, `groupId` e `floodCloud`: se il conto ne porta una è `422` (`checkout.<chiave>` / `notAllowed`), mai ignorata in silenzio. Il conto deve avere `table.originalTable.id` valido (`checkout.table` / `required` o `type`, `checkout.table.originalTable.id` / `required` o `pattern`), `products` e `returnedGoods` (se ci sono) in lista e `customer` (se c'è) oggetto o `null` (`type`).

**Esito.** Il cloud salva il conto solo se `savedAt` è **maggiore** di quello già salvato per il tavolo: risposta `200` `{ "data": { "status": "saved" } }`. Se quello salvato è uguale o più recente la risposta è `200` `{ "data": { "status": "stale" } }`, **non scrive nulla** (nemmeno l'eliminazione dei conti del vecchio sistema) e **non è un errore**: la coda va avanti, il conto più nuovo c'è già. Rimandare lo stesso `PUT` è quindi sicuro. In una sola transazione il cloud elimina i conti del vecchio sistema dello stesso tavolo e scrive il proprio (il documento si sostituisce, non si fonde).

**Cosa si conserva e cosa si scarta senza errore.** Il cloud conserva solo ciò che **non si può ricavare dal catalogo** e serve a ricostruire il conto (più ciò che mostra la pagina "Stato tavoli" del backoffice). Tutto il resto si **scarta in silenzio**, senza errore e senza dirlo nella risposta: conviene non mandarlo (risparmia banda). Il conto che si legge è sempre il risultato della stessa riduzione.

- **Primo livello del conto.** Si conservano, con il valore come arriva (anche `null`, anche un blocco vuoto, `table` intero), solo queste chiavi: `prehandled`, `userId`, `checkoutSessionStartedAt`, `customer`, `customerType`, `lotteryId`, `products`, `refund`, `returnedGoods`, `returnedGoodsValue`, `paymentTypeId`, `specificPayments`, `receiptType`, `giftNumber`, `cashAmount`, `electronicAmount`, `tickets`, `ticketsAmount`, `chequeAmount`, `paymentDiscountAmount`, `changeAmount`, `unpaid`, `adjustmentType`, `discountType`, `discountValue`, `discountPercentage`, `discountFinalAmount`, `updateSaleSuccess`, `upsertedSaleId`, `fidelityCard`, `timestampId`, `date`, `dateYear`, `finalTotalTaxableWithoutDiscount`, `finalTotalTaxWithoutDiscount`, `finalTotalCheckoutWithoutDiscount`, `finalTotalTaxable`, `finalTotalTax`, `finalTotalCheckout`, `fiscalReceiptInfo`, `fiscalState`, `sType`, `rw`, `saveDate`, `savedCheckoutsNote`, `orderId`, `table`, `caller`, `delivery`, `reservation`, `selfOrdering`, `appointment`, `deviceOrderingIds`, `scalesSaleNumbers`, `printOrder`, `orderPrinted`, `divisionNumber`, `fullMeal`, `orderingSequentialNumber`, `separation`, `groupsSeparation`, `partition`, `noPrint`, `posTerminalId`, `protocol17`, `satispay`, `tapToPay`, `eReceipt`, `payments`, `metadata`, `XML`, `hotel`, `transactions`, `savedTimestamp`. Si scartano **`device`** (l'intera configurazione del POS, credenziali dei provider comprese: **non viene mai salvata né restituita**), `tableFromParent`, `localSavedTimestamp` e ogni chiave sconosciuta.
- **Blocchi conservati interi, con tre eccezioni.** Si scartano `metadata.document` (una vendita intera), `transactions[].cardPan` e `payments[].metadata.mac` (il MAC del terminale di pagamento): il POS li scrive ma non li rilegge mai da un conto aperto. Il resto di `metadata`, `transactions[]` e `payments[]` resta. Il `price` delle righe resta intero (il POS ne legge parti, per esempio `taxData`, per la stampa fiscale).
- **Righe** (`products[]` e `returnedGoods[]`, e con la stessa regola `selectedVariants.plus|minus|info[]` e `modularBundleSelected.products[]`). Si conserva solo lo **stato** della riga: identità e testi mostrati `_id`, `code`, `name`, `shortName`, `type`, `departmentId`; il prezzo applicato `price`; lo stato `qt`, `returnedQt`, `timestampId`, `group`, `exit`, `sent` (**`null` resta `null`**: è una riga bloccata, diversa da `sent` assente), `sentBy`, `sentDate`, `sentProdCenter`, `halfPortion`, `menuParentId`, `variantParentId`, `separationTimestampId`, `noDiscount`, `generic`, `freeProduct`, `toCheck`, `productToCheck`, `localQuantity`, `scaleType`; la composizione scelta `selectedVariants` e `modularBundleSelected`. **Si scartano** tutti i campi del catalogo (`prices`, `availability`, `variant`, `roomsSettings`, `modularBundle`, `categories`, `printStations`, `printStationsNoRooms`, `variants*`, `selectable*`, `bundleProducts`, `lastAveragePrice`, `measure*`, descrizioni, foto, giacenze, fornitori, barcode e il resto dell'anagrafica).
- **Contenitori delle righe.** Di `selectedVariants` si conservano solo le liste `plus`, `minus` e `info`; di `modularBundleSelected` solo `products`; ogni altro membro si scarta. Le righe di quelle liste si riducono come le altre, per **3 livelli** in tutto (la riga di `products`, le righe delle sue varianti o del suo menu, le varianti dei prodotti di un menu): le righe del terzo livello perdono i contenitori.
- **Cliente** (`customer`, oggetto o `null`). Si conservano solo i campi che il POS legge: `_id`, `contactCode`, `code`, `name`, `surname`, `address`, `postcode`, `city`, `countryAreaCode`, `countryCode`, `telephone`, `email`, `companyName`, `companyCode`, `companyCode2`, `companyAddress`, `companyPostcode`, `companyCity`, `companyCountryAreaCode`, `companyCountryCode`, `companyTelephone`, `companyEmail`, `listId`, `cGroupId`, `cGroup` (solo `_id`, `name`, `priceListId`, `discountPercentage`), `discount`, `companyDiscount`, `fidelities` (di ogni carta solo `code` e `points`), `note`, `fattura_elettronica` (solo `formato_trasmissione`, `identificativo`, `codice_destinatario`, `condizioni_pagamento`, `modalita_pagamento`, `pec`, `regime_fiscale`, `riferimento_amministrazione`, `split_payment`, `richiedi_dati_ordine_acquisto`). Il resto dell'anagrafica (account, token, servizi, azienda associata, **data di nascita**, flag) si scarta.

**Conto ricostruibile.** Per questo il conto che si legge **non è il conto completo del POS**: le righe non portano ciò che viene dal catalogo. Al ripristino il POS **deve ricostruire dal proprio catalogo** la parte scartata di ogni riga (listini, disponibilità, varianti e impostazioni di sala, categorie, centri di stampa, composizione dei menu, misure, costi…), rileggendolo con l'`_id` della riga (e delle sue varianti e del suo menu), e riallineare così la riga al catalogo. Se il prodotto **non esiste più** nel catalogo (eliminato dopo l'apertura del tavolo) la riga non si ricostruisce: il POS la tratta con i dati conservati (nome, codice, prezzo). **Solo le versioni del POS che ricostruiscono le righe** devono ripristinare un conto scritto da queste chiamate: un POS di versione precedente, o un conto chiuso con il vecchio sistema, lavora con righe incomplete (per esempio lo scarico di magazzino del vecchio sistema perde i componenti e il costo). L'invio a Qodeup dopo un ripristino va verificato sulle nuove versioni.

**Limiti di sicurezza sul conto.** Si applicano al conto **intero ricevuto**, `device` e campi scartati compresi: al più **15 livelli** di annidamento (16 con la busta) e **400.000 valori**; solo tipi JSON, numeri finiti, Unicode ben formato nei testi **e nelle chiavi**, nessuna chiave che inizi con `$`, contenga `.` o il carattere NUL, o si chiami `__proto__`, `constructor` o `prototype`. Su ciò che si **conserva** valgono in più testi di al più **1.000 caratteri** e liste di al più **2.000 elementi** (il conto più grande visto in produzione ha 1.334 righe; il testo più lungo, 71 caratteri). Un problema è `422` al percorso del campo (`checkout`, `checkout.products`…) con `issue` `tooDeep`, `tooMany`, `type`, `forbiddenKey` o `format`, **mai** con il valore ricevuto.

Esempio (conto ridotto all'essenziale):

```
PUT /v1/store-context/table-states/k3v9x2q8m1b7n4c6d5f0g2h8j
Authorization: Bearer fc_sk_…
Content-Type: application/json

{
  "savedAt": 1796380000000,
  "checkout": {
    "savedTimestamp": 1796380000000,
    "userId": "665f0c2e8d1a4b0012345678",
    "table": {
      "status": "BUSY",
      "startDate": "2026-12-04T19:02:11.000Z",
      "note": "Allergia ai crostacei",
      "originalTable": { "id": "k3v9x2q8m1b7n4c6d5f0g2h8j", "roomId": "r7t1y5u9i3o8p2a6s4d0f9g1h", "name": "T12", "seats": 4 }
    },
    "products": [
      {
        "_id": "665f0c2e8d1a4b00aabbccdd", "code": "1001", "name": { "it": "Spaghetti alla carbonara" },
        "price": { "taxed": 12.5 }, "qt": 2, "exit": 1, "sent": true,
        "prices": [ { "listId": "…", "taxed": 12.5 } ],
        "selectedVariants": { "plus": [ { "_id": "665f0c2e8d1a4b00aabbccee", "name": { "it": "Pecorino extra" }, "qt": 1, "price": { "taxed": 1 } } ], "minus": [], "info": [] }
      }
    ],
    "customer": null,
    "payments": [],
    "transactions": [],
    "metadata": {},
    "finalTotalCheckout": 26,
    "device": { "…": "scartato" }
  }
}
```
```
200 OK
{ "data": { "status": "saved" } }
```
Il campo `prices` della riga e `device` non vengono salvati. Con lo stesso `savedAt` (o più vecchio) di un conto già salvato:
```
200 OK
{ "data": { "status": "stale" } }
```

**Tetto di tavoli.** Un punto vendita ha **al più 200 conti**. Con 200 conti già presenti, il `PUT` di un tavolo che non ha ancora il suo conto è `409 CONFLICT` con `details: [{ "field": "tableId", "issue": "tableStatesLimit" }]` (non si salva nulla; un tavolo che ha già il conto si aggiorna sempre). Il tetto è morbido: due tavoli nuovi scritti nello stesso istante possono superarlo di poco. In produzione il massimo oggi è 129 conti per punto vendita; se il tetto scatta è quasi sempre per conti dimenticati: si cancellano con `DELETE` (o dal backoffice, "Stato tavoli").

**Chiave del tavolo occupata.** Se la chiave interna del tavolo risulta già usata da un conto che **non è di questo punto vendita**, il `PUT` è `409 CONFLICT` con `details: [{ "field": "tableId", "issue": "tableStateConflict" }]`: quel conto estraneo **non viene toccato** e riprovare non serve. Si segnala con l'`X-Request-Id`; un `DELETE` dello stesso tavolo libera la chiave.

#### Ripristino — `GET …/table-states`

Restituisce **tutti** i conti del proprio punto vendita (anche quelli scritti dal vecchio sistema), a pagine di al più 20 (`limit`, default 20), in un ordine stabile ma non significativo (non per tavolo né per data). Si continua con `cursor=<page.next>` finché `page.next` è `null`. Un `cursor` che non è un valore di `page.next` (formato non valido) è `422`. Una pagina può avere **meno** di `limit` elementi anche se `next` non è `null` (un documento che non si può restituire, per esempio con un id di tavolo non valido, si salta): si decide solo da `next`. La risposta ha `Cache-Control: no-store` (contiene clienti e pagamenti).

Ogni elemento è `{ tableId, savedAt, checkout }`, **senza** `_id`, `companyId`, `placeId` e `floodCloud`:

- `savedAt` è quello scritto da queste chiamate; per un conto del vecchio sistema è il suo `savedTimestamp`, altrimenti l'istante di creazione del documento.
- `checkout` è il conto ridotto come sopra (un conto del vecchio sistema, con tutto il catalogo nelle righe, arriva leggero come uno nuovo; `device` e `metadata.document` non lasciano mai il database). **`savedTimestamp` è sempre dentro il `checkout`**, come numero in millisecondi: il server di negozio lo deve conservare perché senza di esso rifiuta i salvataggi successivi del tavolo.
- **Andata e ritorno garantito:** un conto letto si può riscrivere con `PUT` (`savedAt` e `checkout` come letti) senza errori.
- Il vecchio sistema può aver lasciato **più conti dello stesso tavolo** (in produzione 43 tavoli ne hanno più di uno): il ripristino li restituisce tutti, e il POS tiene quello con `savedAt` maggiore; il primo `PUT` del tavolo li elimina.

```
GET /v1/store-context/table-states?limit=20
Authorization: Bearer fc_sk_…
```
```
200 OK
Cache-Control: no-store

{
  "data": [
    {
      "tableId": "k3v9x2q8m1b7n4c6d5f0g2h8j",
      "savedAt": 1796380000000,
      "checkout": {
        "savedTimestamp": 1796380000000,
        "userId": "665f0c2e8d1a4b0012345678",
        "table": { "status": "BUSY", "originalTable": { "id": "k3v9x2q8m1b7n4c6d5f0g2h8j", "roomId": "r7t1y5u9i3o8p2a6s4d0f9g1h", "name": "T12", "seats": 4 } },
        "products": [ { "_id": "665f0c2e8d1a4b00aabbccdd", "code": "1001", "name": { "it": "Spaghetti alla carbonara" }, "price": { "taxed": 12.5 }, "qt": 2, "exit": 1, "sent": true } ],
        "customer": null,
        "payments": [],
        "finalTotalCheckout": 26
      }
    }
  ],
  "page": { "limit": 20, "next": "665f0c2e8d1a4b0099887766" }
}
```

#### Cancellazione — `DELETE …/table-states/{tableId}`

Elimina **tutti** i conti di quel tavolo del proprio punto vendita (quelli scritti da queste chiamate e quelli del vecchio sistema) e il conto che porta la chiave del tavolo di questo punto vendita anche se appartiene a un altro. `204` senza corpo, **anche se il tavolo non ha conti**: ripetere la chiamata è sicuro. Non tocca mai i conti di altri tavoli o punti vendita.

```
DELETE /v1/store-context/table-states/k3v9x2q8m1b7n4c6d5f0g2h8j
Authorization: Bearer fc_sk_…
```
```
204 No Content
```

#### Limiti e risposte specifiche

- **Limite proprio sulle scritture: 300 al minuto per chiave** (`PUT` e `DELETE` insieme, `RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE`), separato da quelli del catalogo, dei contatti e delle vendite e controllato **prima** di leggere il corpo. Le letture contano solo nel limite generale di 600 richieste al minuto. Su `429` si aspettano i secondi di `Retry-After` e si **rimanda la stessa chiamata** (è sicura) prima di ogni altra (regola 2).
- `413` corpo oltre 8 MB; `415` non JSON; `422` parametro o corpo non validi (`details` nomina i campi, mai il valore); `409` tetto di 200 tavoli o chiave occupata (sopra); `503` l'indice che garantisce un solo conto per tavolo non è disponibile o la lettura è andata oltre il tempo massimo: **nessun conto viene salvato**, si riprova con attesa crescente.
- **Scadenza della scrittura.** Un `PUT` che non ha concluso la scrittura entro **20 secondi** dal suo arrivo non scrive nulla e risponde `503`; nessuna scrittura di un conto si conclude più di 20,5 secondi dopo l'arrivo della richiesta, e una conferma dall'esito incerto non viene mai ripetuta dal cloud. Così, dopo un `PUT` dall'esito incerto (errore di rete, tempo scaduto, `5xx`), basta attendere **30 secondi** dal primo invio prima di mandare un'altra chiamata dello stesso punto vendita: un `PUT` vecchio non può più concludersi dopo il `DELETE` che lo segue (regola 2). Ripetere lo stesso `PUT` non richiede attesa.
- `401` e `403 STORE_DISABLED` come ogni chiamata del negozio (§5); un utente del backoffice che le chiama ha `403 FORBIDDEN`.
- Il cloud non conserva traccia di una scrittura se non il conto: nessun evento, nessuna lapide (regola 2).

### 4.13 Note di credito — `/v1/store-context/credit-notes` e `/v1/store-context/invoices`

Il server di negozio fa la **nota di credito di una fattura del proprio punto vendita**, totale o parziale (il reso di una fattura), e legge quella fattura per scegliere le righe. Due chiamate, con la **chiave di negozio**. Azienda e punto vendita sono **sempre quelli della chiave** (nessun campo del corpo li sceglie), cliente, righe, prezzi, sconti e aliquote sono **quelli salvati nella fattura**: il negozio non li manda. **Non è aperta nessun'altra cosa dei documenti**: né altri tipi di documento, né la nota di credito libera (senza fattura), né una fattura di un altro punto vendita o di un altro gruppo (sempre `404`).

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `GET /v1/store-context/invoices/{documentId}` | — | `200`, la fattura con le righe e quanto le sue note di credito hanno già ripreso (sotto) |
| `POST /v1/store-context/credit-notes` | il corpo sotto, più l'intestazione `X-Operator-Id` | `201` la prima volta, `200` se il `timestampId` era già stato fatto |
| altri metodi | — | `405` con `Allow` |

**Trovare la fattura di una vendita.** Il dettaglio della vendita (`GET /v1/store-context/sales/{saleId}`, §4.11) ha `invoice.documentId`: è l'`{documentId}` da leggere qui. Una vendita senza fattura ha `invoice: null`.

**`GET .../invoices/{documentId}`.** Risposta `data`: `{ id, displayNumber, date, total, lines, creditNotes }`. `displayNumber` è il numero come stampato (con il sezionale dove l'azienda lo mette); `lines` ha una voce per **ogni riga che la fattura ha venduto** (quantità diversa da zero; una riga fatturata con quantità negativa ha `invoiced`, `credited` e `remaining` negativi): `{ index, name, invoiced, credited, remaining, net, discount, taxRate }`, dove `index` è la posizione della riga nella fattura (è quello che `creditLines` nomina), `name` il nome salvato (un testo per lingua), `invoiced` la quantità fatturata, `credited` quanto hanno già ripreso le note di credito della fattura, `remaining` la differenza, `net` il prezzo unitario senza imposta, `discount` lo sconto di riga in percentuale e `taxRate` l'aliquota; `creditNotes` le note già fatte, la più recente per prima (al più 100): `{ id, displayNumber, date, total }`. Una nota di credito del legacy conta come totale. Una fattura le cui righe non si possono copiare ha `lines: []` (la nota di credito di quella fattura è `422`). `404`: id sconosciuto, di un altro gruppo, di un altro punto vendita, o un documento che non è una fattura; `422`: id non valido.

**`POST .../credit-notes`.** Intestazione `X-Operator-Id` (id dell'utente alla cassa), con le stesse regole di §4.9 ma sul permesso **`documents`** (`documents.w` nella matrice dell'operatore): `403 OPERATOR_NOT_ALLOWED` senza operatore valido (la stessa risposta per ogni motivo; il motivo va nel registro). Corpo, per allowlist (ogni altro campo è `422`, nessun operatore MongoDB):

| Campo | Obbligatorio | Significato |
|---|---|---|
| `timestampId` | sì | testo di 1–64 caratteri (`A-Za-z0-9._:-`), mai fatto di soli punti (`422`): la chiave della richiesta. La stessa richiesta rimandata **non crea mai una seconda nota**, anche dopo giorni (la cassa può essere stata offline): risponde `200` con la stessa nota. Lo **stesso `timestampId` con un corpo diverso** (anche un solo campo; la data che la cassa non manda e il server riempie non conta) non è una ripetizione: `409 timestampId reused`, e non si crea nulla. Un `timestampId` è del punto vendita: due punti vendita non si incontrano. |
| `fromDocumentId` | sì | l'id della fattura del proprio punto vendita |
| `creditLines` | no | `[ { index, qt } ]`: le righe da riprendere (`index` come sopra, `qt` con il segno della quantità fatturata, da 0 escluso alla quantità fatturata in valore assoluto: per una riga fatturata con quantità negativa `invoiced ≤ qt < 0`). Assente: nota **totale**, ogni riga venduta per intero (anche le negative) e **uguale alla fattura al centesimo**: righe e totali sono copiati come la fattura li ha salvati; una nota parziale ha gli importi ricalcolati dai prezzi salvati, e uno sconto sul documento salvato solo come importo è ripartito in proporzione all'imponibile ripreso. `422 creditLines.N.qt exceedsInvoiced` oltre la quantità **fatturata** o di segno opposto (le note già fatte **non** si sottraggono: una seconda nota è ammessa, l'avviso spetta alla cassa che legge `credited` e `remaining`); `422 creditLines.N.index incorrect` per una riga che non c'è o ripetuta. `422 total incorrect`: una nota ha il totale sopra zero (una parziale che riprende solo righe negative è rifiutata; le negative sono ammesse dentro una nota con totale positivo). |
| `date` | no | la data della nota (ISO); assente: il giorno del server. Fuori dalla finestra delle date delle fatture (come per la fattura del backoffice): `422 date outOfRange`. |
| `notes` | no | la nota; assente: `Riferimento fattura N del gg-mm-aaaa`. |
| `prefixSuffix` | no | uno dei sezionali dell'azienda (altrimenti `422 prefixSuffix incorrect`); assente: quello del punto vendita. |
| `loadStock` | no | `false` non riporta la merce in magazzino (default `true`). Con il gruppo senza il modulo magazzino si ignora. |

Risposta `data`: `{ id, displayNumber, date, total, sendStatus }` (`sendStatus`: `null` senza hub, `queued` o `notQueued` con hub). La nota è `TD04`, nella serie `credit-note` (propria), con il suo progressivo di invio e in coda come la fattura se l'azienda ha un hub. Se la fattura elettronica ha errori **e** l'azienda invia con un hub, la risposta è `422` (un dettaglio per campo e codice della regola) e **non** si crea nulla né si consuma un numero: la cassa mostra l'errore; senza hub la nota si emette comunque. **Non è una vendita**: non crea né tocca nessuna vendita, la fattura riceve `toDocumentId` e la merce torna in magazzino (con il modulo). Registro delle attività: `document.created` (attore: il negozio, con l'operatore nei metadati).

Limiti: il corpo è al più 64 KB; le scritture condividono il limite di quelle delle vendite (§4.11); in più valgono i 600 richieste al minuto per chiave di §5.

### 4.14 Chiusure, turni di cassa e turni di lavoro — `/v1/store-context/closures`, `…/shifts`, `…/workshifts`

Il server di negozio scrive nel cloud le **chiusure fiscali giornaliere**, i **turni di cassa** (fondo cassa, conteggio per taglio, movimenti) e i **turni di lavoro** del proprio punto vendita, **nella forma del vecchio sistema** (stessi nomi e tipi dei campi: il backoffice e le statistiche li leggono così). Tre chiamate di scrittura con la **chiave di negozio**; **nessuna lettura** è aperta al negozio (le pagine di consultazione sono del backoffice). Gruppo, azienda e punto vendita sono **sempre quelli della chiave**: `groupId`, `companyId`, `placeId`, `companyData` e `placeData` che la cassa manda (come faceva col vecchio sistema) si **scartano in silenzio**; il negozio non può scrivere per un altro punto vendita.

| Chiamata | Corpo | Risposta |
|---|---|---|
| `POST /v1/store-context/closures` | la chiusura (sotto) | `201` la prima volta, `200` se è la stessa richiesta già fatta |
| `PUT /v1/store-context/shifts/{shiftId}` | il turno di cassa | `201` se nuovo, `200` se aggiornato o identico |
| `PUT /v1/store-context/workshifts/{workshiftId}` | il turno di lavoro | `201` se nuovo, `200` se aggiornato o identico |
| altri metodi | — | `405` con `Allow` |

L'operatore è dichiarato nel corpo (`userId`, come nelle vendite): non serve `X-Operator-Id` e non si usa per autorizzare. Si salva, e finisce nei metadati del registro delle attività, solo se è uno degli utenti che il negozio legge (`GET /v1/store-context/users`); un altro id (di un altro gruppo, nel cestino, inesistente) **non rifiuta la scrittura** ma si salva `null` e la risposta ha `operator: null`. Il corpo è al più **256 KB** (`413`), `application/json` (`415`). Una proprietà non elencata si scarta; una chiave che è un operatore o un percorso (`$…`, `a.b`) è `422`; ogni lista e ogni testo ha un limite. Le scritture condividono il limite delle vendite (600 al minuto per chiave, §4.11): oltre, `429` con `Retry-After`, prima di leggere il corpo.

**Idempotenza (il vecchio sistema non ne aveva: un ritentativo creava un doppione).** La chiave della richiesta è il `timestampId` della chiusura o l'`{shiftId}`/`{workshiftId}` del percorso (1–64 caratteri `A-Za-z0-9._:-`, del punto vendita: due punti vendita non si incontrano). Il cloud tiene l'impronta del corpo.

- **Chiusura**: scritta una volta e **immutabile**. La stessa richiesta rimandata (anche dopo giorni) risponde `200` con la stessa chiusura e non scrive nulla; lo stesso `timestampId` con un corpo diverso è `409` (`timestampId` / `reused`).
- **Turno di cassa e turno di lavoro**: la cassa li manda **mentre sono aperti** (anche più volte, il `PUT` sostituisce) e alla chiusura. Un turno aperto si aggiorna (`200`); uno **chiuso** (`closed: true`, oppure `closed` assente e un `end`; con `closed: false` e un `end` resta aperto) non cambia più: lo stesso corpo risponde `200`, uno diverso `409` (`closed` / `immutable` per il turno di cassa, `end` / `immutable` per il turno di lavoro). Il turno di lavoro è aperto finché `end` è `null`.
- **Turno aperto: vale l'ultima scrittura arrivata.** Due scritture dello stesso turno aperto non si rifiutano: vince quella che arriva per ultima. Per questo la cassa manda **una richiesta alla volta per turno** e, dopo un esito incerto (rete, tempo scaduto, `5xx`), rimanda il corpo **più recente** di quel turno prima di ogni altra scrittura dello stesso turno: una scrittura vecchia arrivata in ritardo può sovrascrivere uno stato intermedio solo fino all'invio successivo, mentre il turno chiuso non si sovrascrive mai. `409` `immutable` vuol dire solo che il turno è già chiuso con un corpo diverso: non si rimanda, si mette da parte e si segnala.

**Chiusura (`POST`).** Obbligatori `timestampId`, `date` (ISO), `userId` (id dell'operatore) e `amount` (incasso del giorno, come lo dice la stampante fiscale). Facoltativi, tutti numeri finiti (`null` vale `0`): `settings` (la cassa: `id`, `name`, `serialNumber`, `driver`, `type`), `refoundedReceiptsTotal`, `canceledReceiptsNumber`, `canceledReceiptsTotal`, `receiptsNumber`, `receiptsTotal`, e le liste `taxDetails`, `refoundedTaxDetails`, `canceledTaxDetails` (al più 40 voci ciascuna): `{ value (aliquota), natura, tax, taxable }`. Si mantengono i nomi del vecchio sistema (`refounded…` con la grafia originale); le letture del backoffice li espongono corretti (`refunded…`). `date` oltre 24 ore nel futuro: `422` (`date` / `maximum`).

**Turno di cassa (`PUT`).** Obbligatori `start` e `userId`; facoltativi `id` (se c'è deve essere uguale a `{shiftId}`, altrimenti `422` `id` / `incorrect`), `end` (`null` finché è aperto), `closed` (assente: chiuso se c'è `end`), `settings`, `startCashFound`, `cashFound`, `endCashFound`, `cashDetails` e `details`. `cashDetails` è il conteggio per taglio `{ "500": n, …, "0.01": n }` con **solo i quindici tagli** (500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01; un altro taglio si scarta; i tagli assenti si salvano `0`). `details` (al più 200) sono i movimenti di cassa `{ date, description, type (entry | exit | other), value, print }`. `end` prima di `start` è `422` (`end` / `incorrect`); `closed: true` senza `end` è `422` (`end` / `required`); `start` o `end` oltre 24 ore nel futuro: `422` (`maximum`).

**Turno di lavoro (`PUT`).** Obbligatorio `start`; facoltativi `id` (come sopra), `end` (`null` se aperto) e `name`. Stessi controlli sulle date.

**Risposta.** `data` è la voce come la leggerebbe il backoffice (stessa forma delle pagine di consultazione, `doc/API.md`). Registro delle attività: `posClosure.created`, `posShift.created` / `posShift.updated`, `posWorkshift.created` / `posWorkshift.updated` (attore: il negozio; per chiusura e turno di cassa l'operatore è nei metadati); una ripetizione identica non scrive nel registro. Se l'indice univoco della chiave non è disponibile: `503` e **non si scrive nulla**.

### 4.15 Magazzino — `/v1/store-context/warehouse`

Il server di negozio legge la giacenza e i movimenti del **proprio punto vendita** e scrive i movimenti manuali (carico, scarico, rettifica, trasferimento tra i propri depositi). Il punto vendita è sempre quello della chiave: non si indica mai nella richiesta (`placeId` è un campo sconosciuto, `422`). Serve il **modulo Magazzino** attivo nel gruppo (altrimenti `403 FEATURE_DISABLED`, anche per le letture). Costi, fornitori, prezzi e sconti non passano da qui.

| Chiamata | Operatore | Risposta |
|---|---|---|
| `GET /v1/store-context/warehouse/stock` | no | `200`, a cursore |
| `GET /v1/store-context/warehouse/movements` | no | `200`, a cursore |
| `GET /v1/store-context/warehouse/movements/{movementId}` | no | `200` |
| `POST /v1/store-context/warehouse/movements` | `X-Operator-Id` | `201` con `Location` |
| `POST /v1/store-context/warehouse/adjustments` | `X-Operator-Id` | `201` con `Location` (`200` senza movimenti se nulla cambia) |
| `POST /v1/store-context/warehouse/transfers` | `X-Operator-Id` | `201` con `Location` |

Le tre scritture richiedono `Idempotency-Key` (UUID) e `X-Operator-Id`: l'operatore deve essere un utente del punto vendita con il permesso di scrittura del magazzino (altrimenti `403 OPERATOR_NOT_ALLOWED`; il corpo non viene letto). Lo stesso `Idempotency-Key` con lo stesso corpo rimanda la stessa risposta senza riscrivere; con un corpo diverso è `409`. **Le tre scritture spostano la giacenza, quindi la chiave è tenuta per 24 ore:** se la prima richiesta non è arrivata a una risposta (risposta persa, arresto, errore dopo la scrittura), ripeterla con la stessa chiave, anche dopo 5 minuti, non riscrive i movimenti e risponde `409` `Idempotency-Key`/`pending` finché la chiave non scade. Il server di negozio **non** genera da solo una chiave nuova: rilegge i movimenti del deposito (per data, tipo e operatore) e, solo se la prima richiesta non ha scritto nulla, riprova con una chiave nuova; altrimenti l'operazione è già fatta. La stessa regola vale per un `5xx`. Limite: **120 scritture al minuto per chiave** (`RATE_LIMIT_STORE_WAREHOUSE_WRITE_PER_STORE`), contate prima dell'operatore (`429` con `Retry-After`). Corpo massimo 128 KB, `application/json` (`415`, `413`).

**Giacenza.** `GET .../stock?limit=100&cursor=…&storageId=…&productId=…` (`limit` 1–200, default 100; ordine per id del prodotto). `storageId` deve essere un deposito del punto vendita (`422` `storageId`/`incorrect`, la stessa risposta per un deposito di un altro punto vendita o inesistente). Elenca solo i prodotti con gestione di magazzino e almeno una giacenza nei depositi del punto vendita. Non esiste `updatedSince`: le scritture di magazzino non cambiano la data di modifica del prodotto, quindi non sarebbe affidabile; si rilegge a cursore.

```json
{ "data": [ { "productId": "665f1c2e8b3a4d0012a1b2c3", "storages": [
    { "storageId": "665f1c2e8b3a4d0012a1b2d4", "quantity": 50, "min": 1, "max": 100 },
    { "storageId": "665f1c2e8b3a4d0012a1b2d5", "quantity": 3, "min": 0, "max": null } ] } ],
  "page": { "limit": 100, "next": null } }
```

**Movimenti.** `GET .../movements` (più recenti prima; `limit` 1–200, default 50, `cursor`; filtri `dateFrom`, `dateTo` (ISO, `dateTo` dopo `dateFrom`), `type` (`L`, `D`, `LT`, `DT`, `DC`, `LC`, `LP`, `DP` come nel backoffice), `storageId`, `productId`, `origin` (`sale`, `document`, `manual`, `legacy`)). Sono solo quelli del proprio punto vendita; un movimento di un altro punto vendita o gruppo è `404`. Righe senza le righe di dettaglio, con `supplierId` solo come id e **senza il cliente**. Il dettaglio (`.../movements/{movementId}`) ha la regola, lo stato di annullo (`canceled`, `reversalOf`, `cancellation`), le date di inserimento e modifica, le righe ridotte a prodotto (id, codice, nome, tipo, unità di carico), barcode, quantità e valore (mai prezzi, sconti, IVA, codici e nomi del fornitore) e, per un'operazione composta (trasferimento), i movimenti fratelli.

**Carico o scarico.** `POST .../movements`:

```json
{ "type": "L", "date": "2026-06-15T10:00:00.000Z", "storageId": "665f1c2e8b3a4d0012a1b2d4", "ruleId": "l2", "note": "Consegna",
  "lines": [ { "productId": "665f1c2e8b3a4d0012a1b2c3", "quantity": 4, "barcode": "8000000000017" } ] }
```

`type` è `L` o `D`; `ruleId` è una regola di magazzino del gruppo di quel verso (`422` `ruleId`/`incorrect`; una regola che richiede il fornitore dà `422` `supplierId`/`required`: il carico del negozio **non porta il fornitore**); `date` è facoltativa (default: ora del server); il deposito deve essere del punto vendita. Campi non ammessi (`placeId`, `companyId`, `supplierId`, `customerId`, dati del documento, prezzi, IVA, sconti, codici del fornitore): `422` con `issue: "unknown"`. Risposta: il movimento nella stessa forma del dettaglio, con `author` (operatore e chiave del negozio).

**Rettifica.** `POST .../adjustments` con `{ "date"?, "storageId", "note"?, "lines": [ { "productId", "countedQuantity" } ] }`: porta il deposito alle quantità contate, in un'unica operazione. Risposta `{ operation, movements, unchanged }`; se nulla cambia `200` con `movements: []` e `unchanged: true`.

**Trasferimento.** `POST .../transfers` con `{ "date"?, "from": { "storageId" }, "to": { "storageId" }, "note"?, "lines": [ { "productId", "quantity" } ] }`: i due depositi devono essere **diversi e del proprio punto vendita** (`422` `to.storageId`/`incorrect`). Risposta `{ operation, movements: [scarico, carico], unchanged }`.

**Registro e autore.** Ogni movimento è scritto con l'operatore come utente e `storeKeyId` della chiave; il registro delle attività riceve `warehouseMovement.created` con attore `store` e `operatorId` nei metadati. `author` porta **solo gli id** (`userId`, `storeKeyId`): il nome dell'utente non è mai esposto al negozio.

**Lotti e matricole (passo LT2).** Le route del negozio **non accettano** i campi `lots`, `newLot` e `serials` (chiavi sconosciute `422`): il negozio muove solo i totali e il server assegna i lotti da solo. Per i prodotti tracciati (gruppo con `stockTracking`):
- il **carico** di un prodotto a lotti è rifiutato: `422` `lines.N.lots` `lotRequired` (il lotto si indica dal backoffice); un prodotto con matricole non si carica né si scarica dal negozio: `422` `lines.N.serials` `serialsRequired`;
- lo **scarico** di un prodotto a lotti riesce e consuma i lotti per scadenza crescente (`lotExpiry`) o per ingresso più vecchio (`lot`); ciò che i lotti non coprono va alla giacenza senza lotto, che può diventare negativa;
- la **rettifica** di un prodotto con matricole è `422` `lines.N.serials` `serialsRequired` (il negozio non invia matricole: si corregge dal backoffice); la rettifica degli altri prodotti tracciati e il **trasferimento** seguono le stesse regole automatiche (la rettifica corregge il totale; il trasferimento sposta lotti e parte non assegnata dal deposito di partenza a quello di arrivo, in ordine di scadenza); un prodotto con matricole in un trasferimento è `422` `serialsRequired`.
La giacenza (`GET …/stock`) resta quella del totale per deposito; le quantità per lotto e le matricole del proprio punto vendita si leggono dalle route del catalogo (§4.9, «Lotti, matricole e scansione», passo LT6). Le righe dei movimenti letti dal negozio restano `product`, `barcode`, `quantity` e `value`: lotto e matricole non vi compaiono.

**Non disponibile al negozio:** annullamento di un movimento, produzione, inventari, azzeramento dei depositi, costi, fornitori, proposte di riordino e caricamento da fattura passiva (route del backoffice: `403` con la chiave di negozio).

### 4.16 Ordini delle integrazioni — `/v1/store-context/integration-orders`

Gli **ordini delle integrazioni** sono gli ordini di consegna, asporto e ordinazione al tavolo (self-ordering) che i provider (`flood`, `yellgo`, `leggimenu`…) consegnano al punto vendita. Il server di negozio, con la **chiave di negozio**, può **leggere** gli ordini del proprio punto vendita, **crearne o sostituirne** uno, **prenderlo in carico** ed **eliminarlo**. Il punto vendita è **sempre quello della chiave** (nessun parametro o campo del corpo lo sceglie): il negozio non vede né tocca gli ordini di altri punti vendita o gruppi (`404`). Nessuna funzione del gruppo richiesta, nessun `X-Operator-Id` (la sincronizzazione è automatica), nessun evento nel registro attività (conterrebbe dati dei clienti).

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `GET /v1/store-context/integration-orders?limit=…&cursor=…&received=…&canceled=…&origin=…&open=…&from=…&to=…` | `limit` 1–**100** (default 100), `cursor` (dalla pagina precedente), `received` e `canceled` (`true` o `false`), `origin` (solo `public`), `open` (solo `true`: ordini pubblici non finali), `from` e `to` (ISO 8601, sulla data di inserimento dell'ordine) | `200`, `data` lista di ordini in ordine di `id` crescente, `page` `{ limit, next }` |
| `GET /v1/store-context/integration-orders/{orderId}` | — | `200`, `data` l'ordine; `404` se non c'è |
| `PUT /v1/store-context/integration-orders/{orderId}` | l'ordine (sotto), `application/json`, al più **256 KB** | `201` se creato, `200` se sostituito, `data` l'ordine |
| `PUT /v1/store-context/integration-orders/{orderId}/receipt` | `{ "outcome"?, "reason"? }` (anche senza corpo) | `204`; `404` se l'ordine non è del punto vendita |
| `PUT /v1/store-context/integration-orders/{orderId}/status` | `{ "status", "reason"?, "eta"? }`, al più 4 KB: solo ordini delle API pubbliche (sotto) | `204`; `404`; `409` |
| `DELETE /v1/store-context/integration-orders/{orderId}` | — | `204` anche se l'ordine non c'è |
| altri metodi | — | `405` con `Allow` |

Nessuna usa `Idempotency-Key`, `If-Match` o `ETag`: il `PUT` è idempotente per costruzione. Ogni parametro di query non elencato è `422`.

#### Che cosa NON fa il cloud (limiti dichiarati)

- **Non riceve ordini dai provider e non li avvisa.** Chi consegna gli ordini ai provider o li riceve da essi resta il servizio di integrazione esistente: il cloud non chiama i provider, non notifica nessuno quando un ordine viene creato, ricevuto, annullato o eliminato dal negozio, e **non ha WebSocket**: per sapere se ci sono ordini nuovi si **interroga** l'elenco (`received=false`).
- **Il servizio di integrazione continua a scrivere sugli stessi dati.** Gli ordini dei provider arrivano nello stesso archivio e il servizio **rimuove gli ordini già ricevuti dopo circa 3 giorni**, **anche quelli scritti dal negozio**: l'archivio non è uno storico e non va usato come tale. Non c'è alcun tetto al numero di ordini di un punto vendita.
- **Un ordine scritto dal negozio nasce già ricevuto** (`received: true`, salvo diversa indicazione): è già in mano al negozio e il servizio di integrazione non deve riconsegnarlo.
- Anche gli **ordini scritti dai provider** si possono leggere, sostituire, prendere in carico ed eliminare dal negozio.

#### Identificativo dell'ordine (`orderId`)

Testo di 1–64 caratteri `A-Z a-z 0-9 _ . : -` (`^[A-Za-z0-9_.:-]{1,64}$`), controllato **prima** di leggere il corpo (`422` `orderId`). Vale per due tipi di ordine, sempre **nel proprio punto vendita**:

1. **ordine creato dal negozio**: `orderId` è l'id **scelto dal negozio** al primo `PUT` (per esempio il proprio id interno). Due punti vendita possono usare lo stesso id senza incontrarsi;
2. **ordine di un provider**: `orderId` è il suo `id` (24 caratteri esadecimali, quello restituito dall'elenco).

Il cloud cerca prima l'ordine con quell'id scelto dal negozio, poi (se l'id è di 24 caratteri esadecimali) l'ordine di un provider. Nella risposta `id` è sempre l'id del cloud; `storeOrderId` è l'id scelto dal negozio (`null` per gli ordini dei provider).

#### Lettura

```
GET /v1/store-context/integration-orders?received=false&limit=2
Authorization: Bearer fc_sk_…
```
```
200 OK
{
  "data": [
    {
      "id": "6571a4f3c2b8e90012ab34cd", "storeOrderId": null, "provider": "flood", "reference": "ORD-1042",
      "deliveryProviderReference": null, "tableId": "t12", "priceListId": null, "deliveryDate": null,
      "deliveryType": null, "deliveryProvider": null, "providedProvider": null,
      "customer": { "id": null, "fidelityCode": null, "name": "Mario Rossi", "telephone": "+39 000 0000000", "email": "mario.rossi@example.com", "address": null },
      "note": "Senza cipolla",
      "prepaid": false, "discountValue": 0,
      "products": [
        { "productId": "6571a4f3c2b8e90012ab3410", "price": 8.5, "qt": 2,
          "variants": [ { "productId": "6571a4f3c2b8e90012ab3411", "price": 0.5, "type": "p", "qt": 1 } ] }
      ],
      "payments": [],
      "received": false, "canceled": false, "receivedAt": null, "outcome": null, "reason": null,
      "insertDate": "2026-12-09T11:30:00.000Z", "updateDate": null
    }
  ],
  "page": { "limit": 2, "next": null }
}
```

Campi dell'ordine (ogni valore mancante o di tipo sbagliato è `null`; i flag e `prepaid` `false`; `discountValue` `0`; le liste vuote):

| Campo | Contenuto |
|---|---|
| `id`, `storeOrderId` | id dell'ordine nel cloud (esadecimale) e id scelto dal negozio |
| `provider`, `reference`, `deliveryProviderReference` | provider (testo, per esempio `flood`) e riferimenti |
| `tableId` | presente = ordine **al tavolo**; assente = consegna o asporto |
| `priceListId`, `deliveryDate`, `deliveryType`, `deliveryProvider`, `providedProvider` | listino, data di consegna (ISO 8601 UTC) e dati della consegna |
| `customer` | `{ id, fidelityCode, name, telephone, email, address }` (testi o `null`), `null` senza cliente. **Dati personali**: non vanno nei log né nei crash report del negozio |
| `note`, `prepaid`, `discountValue` | nota (al più 2000 caratteri), pagato in anticipo, sconto dell'ordine |
| `products` | al più 200 righe `{ productId, price, qt, variants }`: `price` **unitario IVA inclusa, in unità di valuta decimali** (non centesimi); `variants` al più 50 `{ productId, price, type (p extra, m rimozione, i informazione), qt }` |
| `payments` | al più 20 `{ id, date, channel, type, amount, products: [{ qt, name, price }], metadata: { tip, tipAmount } }` (forma libera del provider: le sole chiavi elencate, valori testo o numero, `null` se diversi) |
| `received`, `canceled` | flag: `true` o `false` |
| `receivedAt`, `outcome`, `reason` | presa in carico fatta con questa API (sotto) |
| `insertDate`, `updateDate` | creazione e ultima modifica, ISO 8601 UTC |

Il filtro `received=false` comprende gli ordini in cui il campo manca (come li lascia il servizio di integrazione); `canceled=false` allo stesso modo. Gli ordini **annullati** sono compresi e marcati (`canceled: true`): il negozio decide se scartarli. `from` e `to` si riferiscono a `insertDate`. Per leggere tutto si segue `page.next` (da passare come `cursor`) fino a `null`. Il cloud non restituisce mai il corpo originale del provider né i propri campi interni.

#### Scrittura — `PUT …/integration-orders/{orderId}`

Crea l'ordine se non c'è, lo **sostituisce** se c'è: ripetere la stessa chiamata dà lo stesso risultato. Corpo `application/json` (`415` altrimenti), al più **256 KB** (`413` oltre). Solo i campi seguenti (ogni altra chiave è `422`; `id`, `_id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `requestRaw`, `insertDate`, `updateDate`, `storeOrderId` sono `422` (`notAllowed`): li decide il cloud). Un campo `null` vale assente.

| Campo | Regola |
|---|---|
| `products` | **obbligatorio**, 1–200 righe `{ productId (id esadecimale di 24 caratteri), price (−1e9..1e9), qt (> 0, ≤ 1e6), variants? }`; `variants` al più 50 `{ productId, price (−1e9..1e9), type ("p", "m" o "i"), qt (0..1e6) }` |
| `provider` | `a-z 0-9 _ -`, 1–40; alla creazione predefinito `flood`; su un ordine esistente, se manca resta quello che ha |
| `reference`, `deliveryProviderReference` | testo ≤ 200 |
| `tableId` | `A-Z a-z 0-9 _ -`, 1–40: l'ordine è al tavolo |
| `priceListId` | testo ≤ 64 |
| `deliveryDate` | ISO 8601 |
| `deliveryType` | `a-z 0-9 _ -`, 1–40 |
| `deliveryProvider`, `providedProvider` | testo ≤ 80 |
| `customer` | `{ id ≤ 64, fidelityCode ≤ 64, name ≤ 200, telephone ≤ 40, email ≤ 254, address ≤ 500 }` |
| `note` | testo ≤ 2000; ammessi a capo e tabulazione |
| `prepaid` | `true`/`false`, predefinito `false` |
| `discountValue` | numero 0..1e9, predefinito `0` |
| `payments` | al più 20 `{ id ≤ 100, date (ISO 8601), channel ≤ 80, type ≤ 40, amount (−1e9..1e9), products (≤ 200 voci { qt 0..1e6, name ≤ 200, price −1e9..1e9 }), metadata { tip, tipAmount (−1e9..1e9) } }` |
| `received` | `true`/`false`, **predefinito `true`** |
| `canceled` | `true`/`false`, predefinito `false` |

Nei testi a riga singola sono rifiutati (`422` `format`) caratteri di controllo, separatori di riga e caratteri invisibili o di direzione del testo; `note` ammette solo l'a capo e la tabulazione. I prezzi sono in **unità di valuta decimali** (`8.5` è 8,50 euro).

**Sostituzione, non fusione.** Il corpo **sostituisce** quanto l'ordine ha di suo: un campo facoltativo non mandato **si toglie**, `received: false` e `canceled: false` tolgono il flag. Restano com'erano i dati che il negozio non scrive (per esempio il corpo originale di un provider) e quelli della presa in carico. `placeId` non si cambia mai: è il punto vendita della chiave. Per modificare un ordine si rilegge, si cambia e si rimanda **intero**.

```
PUT /v1/store-context/integration-orders/pos-2026-000123
Authorization: Bearer fc_sk_…
Content-Type: application/json

{
  "provider": "flood", "reference": "ORD-1042", "tableId": "t12",
  "customer": { "name": "Mario Rossi", "telephone": "+39 000 0000000" },
  "note": "Senza cipolla",
  "prepaid": false, "discountValue": 1,
  "products": [
    { "productId": "6571a4f3c2b8e90012ab3410", "price": 8.5, "qt": 2,
      "variants": [ { "productId": "6571a4f3c2b8e90012ab3411", "price": 0.5, "type": "p", "qt": 1 } ] }
  ],
  "payments": [ { "id": "pay-1", "date": "2026-12-09T11:35:00.000Z", "channel": "pos", "type": "cash", "amount": 16.5 } ]
}
```
```
201 Created
{
  "data": {
    "id": "6571a4f3c2b8e90012ab34ce", "storeOrderId": "pos-2026-000123", "provider": "flood", "reference": "ORD-1042",
    "deliveryProviderReference": null, "tableId": "t12", "priceListId": null, "deliveryDate": null,
    "deliveryType": null, "deliveryProvider": null, "providedProvider": null,
    "customer": { "id": null, "fidelityCode": null, "name": "Mario Rossi", "telephone": "+39 000 0000000", "email": null, "address": null },
    "note": "Senza cipolla", "prepaid": false, "discountValue": 1,
    "products": [ { "productId": "6571a4f3c2b8e90012ab3410", "price": 8.5, "qt": 2,
                    "variants": [ { "productId": "6571a4f3c2b8e90012ab3411", "price": 0.5, "type": "p", "qt": 1 } ] } ],
    "payments": [ { "id": "pay-1", "date": "2026-12-09T11:35:00.000Z", "channel": "pos", "type": "cash", "amount": 16.5,
                    "products": [], "metadata": { "tip": null, "tipAmount": null } } ],
    "received": true, "canceled": false, "receivedAt": null, "outcome": null, "reason": null,
    "insertDate": "2026-12-09T11:36:02.114Z", "updateDate": "2026-12-09T11:36:02.114Z"
  }
}
```

Se la stessa chiamata arriva due volte in contemporanea, una crea e l'altra sostituisce (`201` e `200`), mai due ordini. `409 CONFLICT` (`orderId` / `orderConflict`): l'id è già tenuto da un ordine di un altro punto vendita, che non viene toccato; si sceglie un altro id.

#### Presa in carico — `PUT …/integration-orders/{orderId}/receipt`

Segna l'ordine come **ricevuto** dal negozio. Idempotente: ripetuta, lascia `received: true`, **conserva la data della prima presa in carico** (`receivedAt`) e cambia `outcome` e `reason` solo se la nuova chiamata li indica. Corpo facoltativo (al più 4 KB; altre chiavi `422`):

| Campo | Regola |
|---|---|
| `outcome` | `applied` (ordine registrato in cassa), `discarded` (scartato), `error` (non è stato possibile registrarlo) |
| `reason` | testo a riga singola ≤ 200: il motivo, per esempio di uno scarto |

```
PUT /v1/store-context/integration-orders/6571a4f3c2b8e90012ab34cd/receipt
Authorization: Bearer fc_sk_…
Content-Type: application/json

{ "outcome": "applied" }
```
```
204 No Content
```

`404` se l'ordine non è del punto vendita (inesistente, o già rimosso dal servizio di integrazione). Vale anche per un ordine scritto dal negozio stesso.

#### Ordini delle API pubbliche (`origin: "public"`)

Arrivano dalle API pubbliche di Flood (§4.18, evento `order.created`) e hanno uno **stato** che decide il negozio. Si riconoscono da `origin`; negli altri ordini `origin` è `integration` e i campi qui sotto sono `null`.

| Campo | Contenuto |
|---|---|
| `type` | `table`, `delivery` o `pickup` |
| `status`, `version` | stato attuale; numero di scritture, da 1 |
| `seats` | coperti (solo al tavolo) |
| `addressDetails` | `{ street, postcode, city, province, country, notes, latitude, longitude }`; `customer.address` è lo stesso indirizzo in un testo unico |
| `lines` | le righe **in centesimi**: `{ productId, quantity, grossCents, note, modifiers: [{ productId, type, quantity, grossCents }] }`; `type` è `add`, `remove`, `info` |
| `shippingCents`, `discountCents`, `totalCents`, `currency` | importi dell'ordine; il totale comprende la spedizione |
| `priceMismatch` | `true` se un prezzo **unitario** non coincide con il listino in vigore: decide il negozio. Non riguarda sconto (`discountCents`), spedizione né la scelta del listino (`priceListId`): il negozio li controlla da sé |
| `eta` | stima inviata dal negozio |

**Usare `lines`, non `products`.** `products` resta nella forma del vecchio sistema, dove `variants[].qt` è la quantità **totale** della riga, mentre in `lines` quella del modificatore vale **per ogni unità**. La spedizione sta solo in `shippingCents`.

#### Stato — `PUT …/integration-orders/{orderId}/status`

```
PUT /v1/store-context/integration-orders/6571a4f3c2b8e90012ab34cd/status
Authorization: Bearer fc_sk_…
Content-Type: application/json

{ "status": "accepted", "eta": "2026-12-14T19:30:00.000Z" }
```
```
204 No Content
```

| Campo | Regola |
|---|---|
| `status` | `accepted`, `rejected`, `preparing`, `ready`, `outForDelivery`, `completed`, `canceled` |
| `reason` | testo a riga singola ≤ 200, **obbligatorio** per `rejected` (`422` `reason` / `required`); lo legge l'integratore |
| `eta` | istante ISO 8601 futuro, facoltativo (`422` `eta` / `minimum` se passato) |

| Da | A |
|---|---|
| `pending` | `accepted`, `rejected`, `canceled` |
| `accepted` | `preparing`, `ready`, `completed`, `canceled` |
| `preparing` | `ready`, `completed`, `canceled` |
| `ready` | `outForDelivery` (solo `delivery`), `completed`, `canceled` |
| `outForDelivery` | `completed`, `canceled` |

- **Idempotente:** lo stato in cui l'ordine è già risponde `204`. Con una `eta` diversa, su un ordine aperto, aggiorna solo quella.
- `409` `status` / `canceled`: l'ordine è stato **annullato** nel frattempo (se accettazione e annullo si incrociano ne vince uno solo): fermare la preparazione.
- `409` `status` / `invalidTransition`: passaggio non ammesso, rileggere l'ordine. `409` `orderId` / `notPublic`: ordine di un provider, si usa `…/receipt`. `404`: ordine non del punto vendita.
- La prima chiamata segna anche la presa in carico (`receivedAt`, `received: true`). **`PUT …/{orderId}` e `PUT …/receipt` su questi ordini rispondono `409` `orderId` / `publicOrder`.**
- `DELETE` **non elimina** un ordine pubblico: se non è finale lo porta a `canceled`. Risponde sempre `204`.
- Le scritture del negozio non generano eventi per il negozio stesso.

**Accettazione automatica:** è un'impostazione del server di negozio, che manda subito `accepted` dopo aver salvato l'ordine. Il cloud non decide mai al posto del negozio.

**Ordini aperti dopo un riallineamento:** `GET …/integration-orders?open=true` elenca gli ordini pubblici non finali.

#### Eliminazione — `DELETE …/integration-orders/{orderId}`

Elimina **fisicamente** l'ordine del proprio punto vendita (creato dal negozio o scritto da un provider; un ordine delle API pubbliche viene invece annullato, sopra). `204` senza corpo **anche se l'ordine non c'è**: ripetere la chiamata è sicuro. Non tocca mai gli ordini di altri punti vendita. Non avvisa il provider né il cliente.

```
DELETE /v1/store-context/integration-orders/pos-2026-000123
Authorization: Bearer fc_sk_…
```
```
204 No Content
```

#### Limiti e risposte specifiche

- **Limite proprio sulle scritture: 300 al minuto per chiave** (`PUT`, presa in carico, stato e `DELETE` insieme, `RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE`), separato da quelli del catalogo, delle vendite e dei tavoli e controllato **prima** di leggere il corpo. Le letture contano solo nel limite generale di 600 richieste al minuto. Su `429` si aspettano i secondi di `Retry-After` e si **rimanda la stessa chiamata** (è sicura).
- `404` ordine non del punto vendita (lettura e presa in carico); `409` `orderConflict`, `publicOrder`, `notPublic`, `canceled` o `invalidTransition`; `413` corpo oltre 256 KB; `415` non JSON; `422` parametro o corpo non validi (`details` nomina i campi, mai il valore); `503` l'indice che garantisce un solo ordine per id non è disponibile, o la scrittura ha superato il tempo massimo: **nessun ordine viene salvato**, si riprova con attesa crescente.
- `401` e `403 STORE_DISABLED` come ogni chiamata del negozio (§5); un utente del backoffice che le chiama ha `403 FORBIDDEN`.
- Il cloud non conserva traccia di una scrittura se non l'ordine: nessun evento, nessuna lapide.

### 4.17 Prenotazioni dei tavoli — `/v1/store-context/table-reservations`

Il server di negozio **salva nel cloud le prenotazioni dei tavoli del proprio punto vendita**, le **rilegge** (anche per ripristinare un server locale vuoto) e le **cancella**. Tre chiamate, tutte con la **chiave di negozio**. Il punto vendita e il gruppo sono **sempre quelli della chiave** (nessun parametro o campo del corpo li sceglie): il negozio legge, scrive e cancella **solo le prenotazioni del proprio punto vendita**. Non serve alcuna funzione del gruppo (la funzione `rooms` si controlla solo nel backoffice) e non c'è `X-Operator-Id`: la sincronizzazione è automatica.

**Limiti dichiarati (cosa il cloud NON fa).** Questo backend **salva e restituisce soltanto i dati**:
- **non invia e-mail** al cliente né notifiche di alcun genere;
- **non parla con i provider di prenotazione** (Flood online, Plateform, Cooperto, Google…): non riceve le loro prenotazioni, non le modifica e non comunica loro lo stato; restano nel servizio integrazioni del vecchio sistema (decisione dell'utente del 2026-12-09);
- **non ha websocket**: le prenotazioni delle **API pubbliche** arrivano con gli eventi (§4.18); tutte le altre si leggono con `GET`;
- **non applica la regola dei 3 giorni** del vecchio sistema (che cancellava le prenotazioni consegnate più vecchie di 3 giorni a ogni inserimento online): qui nulla si cancella da solo e **non c'è un tetto** al numero di prenotazioni di un punto vendita (lo storico cresce);
- **`provider` e `reference` non si scrivono**: sono rifiutati nel corpo (`422`). Alla creazione il cloud imposta `provider: "manually"`; su una prenotazione esistente (anche scritta da un provider) non li cambia mai. In lettura sono campi di **sola lettura**, come `received`;
- il `PUT` imposta sempre `received: true` (come i dati che il POS scrive oggi), ma **non esiste alcun flusso di consegna** né filtro `received` in lettura.

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `PUT /v1/store-context/table-reservations/{timestampId}` | il corpo sotto, `application/json`, al più **64 KB** | `201` la prima volta, `200` se il `timestampId` c'era già; `data` è la prenotazione salvata |
| `GET /v1/store-context/table-reservations?limit=…&cursor=…&from=…&to=…` | `limit` 1–**100** (default 100), `cursor` (dalla pagina precedente), `from`, `to` | `200`, `data` lista, `page` `{ limit, next }` |
| `DELETE /v1/store-context/table-reservations/{timestampId}` | — | `204` anche se non c'era nulla |
| altri metodi | — | `405` con `Allow` |

Nessuna delle tre usa `Idempotency-Key`, `If-Match` o `ETag`; il `PUT` non risponde `Location`. Ogni parametro di query non elencato del `GET` è `422`.

#### Identità: `timestampId`

L'identità di una prenotazione è il **`timestampId`** generato dal POS, nel punto vendita della chiave: `^(?!\.+$)[A-Za-z0-9_.:-]{1,64}$` (lettere, cifre, `_ . : -`, da 1 a 64 caratteri; non di soli punti). Un valore diverso è `422` (`timestampId`), controllato **prima** di leggere il corpo. Due punti vendita, anche dello stesso gruppo, possono usare lo stesso `timestampId` senza incontrarsi. Il `PUT` ripetuto con lo stesso `timestampId` **sostituisce** (non crea mai un secondo documento) ed è sicuro da rimandare.

#### Scrittura — `PUT …/table-reservations/{timestampId}`

Corpo, per allowlist: ogni altro campo è `422` con `details` che nomina il campo (`issue` `unknown`), mai il valore. Sono rifiutati in particolare `_id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `received`, `timestampId` (sta nel percorso), `insertDate`, `updateDate`, `provider` e `reference`.

| Campo | Obbligatorio | Significato |
|---|---|---|
| `dateFrom` | sì | inizio: istante UTC (`2026-12-09T19:30:00.000Z`) o data (`2026-12-09`) |
| `seats` | sì | coperti: intero 0–9999 |
| `status` | sì | `confirmed`, `unconfirmed`, `rejected`, `arrived`, `notArrived`, `deleted`, `ended`, `waitingCard`, `tableReady`, `onQueue`, `waitingList` (altro, anche `refused` o `canceled`, è `422` `enum`) |
| `duration` | no | durata in **millisecondi**, intero 0–86.400.000 |
| `tableIds` | no | ids dei tavoli (`places.rooms[].tables[].id`): al più 50 testi `[a-z0-9]` di 1–40 caratteri, senza ripetizioni; assente = nessun tavolo |
| `contact` | no | `name`, `surname`, `aggregatedName`, `telephone`, `email`: testi di al più 200 caratteri, tutti facoltativi |
| `customerId` | no | id esadecimale del contatto in anagrafica, o `null` |
| `notes` | no | al più 2.000 caratteri |
| `preferences` | no | al più 50 oggetti `{ "name": testo 1–200 caratteri, "active": booleano }` |

**Il `PUT` sostituisce ciò che il cloud possiede.** Un campo **facoltativo assente** (o un testo vuoto) si **toglie** dalla prenotazione: a differenza del vecchio sistema si può azzerare `customerId`, `notes`, `duration`… e `tableIds` assente toglie tutti i tavoli. Quindi **si manda sempre la prenotazione intera**. Resta com'è tutto ciò che non si possiede: `provider`, `reference`, le chiavi di `contact` diverse dalle cinque elencate e ogni altro campo scritto da altri.

**Se il `timestampId` esiste già** nel punto vendita come prenotazione del vecchio sistema (senza la chiave del nuovo), il `PUT` la **adotta**: la più vecchia viene aggiornata e le **altre con lo stesso `timestampId`** (duplicati lasciati dal vecchio sistema) vengono eliminate, tutto in una transazione. Non c'è altro modo di abbinare una prenotazione: **solo il `timestampId`** (niente adozione per `reference`).

Esempio:

```
PUT /v1/store-context/table-reservations/1796380000123
Authorization: Bearer fc_sk_…
Content-Type: application/json

{
  "dateFrom": "2026-12-09T19:30:00.000Z",
  "seats": 4,
  "status": "confirmed",
  "duration": 5400000,
  "tableIds": ["k3j9x2m1q8"],
  "contact": { "name": "Mario", "surname": "Rossi", "aggregatedName": "Mario Rossi", "telephone": "+39 333 1234567" },
  "customerId": null,
  "notes": "Passeggino",
  "preferences": [ { "name": "Vicino alla finestra", "active": true } ]
}
```
```
201 Created
{
  "data": {
    "id": "665f0c2e8d1a4b0012345678",
    "timestampId": "1796380000123",
    "reference": null,
    "provider": "manually",
    "status": "confirmed",
    "dateFrom": "2026-12-09T19:30:00.000Z",
    "duration": 5400000,
    "seats": 4,
    "tables": [ { "tableId": "k3j9x2m1q8" } ],
    "contact": { "name": "Mario", "surname": "Rossi", "aggregatedName": "Mario Rossi", "telephone": "+39 333 1234567", "email": null },
    "customerId": null,
    "notes": "Passeggino",
    "preferences": [ { "name": "Vicino alla finestra", "active": true } ],
    "received": true,
    "createdAt": "2026-12-09T10:00:00.000Z",
    "updatedAt": "2026-12-09T10:00:00.000Z"
  }
}
```

Il secondo invio dello stesso `timestampId` risponde `200` con la prenotazione aggiornata (`createdAt` e `provider` restano quelli della creazione). `id` è l'identificativo del cloud: da trattare come opaco.

#### Ripristino — `GET …/table-reservations`

Restituisce **tutte** le prenotazioni del proprio punto vendita (anche quelle scritte dal vecchio sistema e dai provider), a pagine di al più 100, in un ordine stabile ma non significativo (per `id` crescente, non per data). Si continua con `cursor=<page.next>` finché `page.next` è `null`; un `cursor` che non è un valore di `page.next` è `422`. `from` e `to` (stessi formati di `dateFrom`, estremi inclusi, `from` non dopo `to`, altrimenti `422` `to`) limitano ai giorni voluti. **Per un ripristino completo si leggono tutte le pagine prima di sostituire i dati locali**; se una pagina fallisce, i dati locali non si toccano. La risposta ha `Cache-Control: no-store` (contiene i dati dei clienti). Gli elementi hanno la forma dell'esempio sopra, con queste regole: `status` è il testo **così com'è** scritto (può essere `refused` o uno stato sconosciuto di al più 40 caratteri; non normalizzato); `provider`, `reference` e `received` sono **di sola lettura** (`provider` può essere `plateform`, `cooperto`, `flood`…); `tables` conserva al più 50 elementi `{ tableId, roomName?, tableName? }` (i nomi ci sono solo se li ha scritti un provider); `preferences` contiene solo oggetti piatti con valori testo o booleani (le preferenze di un provider possono avere altre forme, per esempio `{ chiave: booleano }`). Un campo mancante o di tipo sbagliato nel documento è `null`, mai un errore.

```
GET /v1/store-context/table-reservations?limit=100&from=2026-12-09
Authorization: Bearer fc_sk_…
```
```
200 OK
Cache-Control: no-store

{ "data": [ { "id": "665f0c2e8d1a4b0012345678", "timestampId": "1796380000123", "…": "come nell'esempio sopra" } ],
  "page": { "limit": 100, "next": "665f0c2e8d1a4b0012345678" } }
```

#### Cancellazione — `DELETE …/table-reservations/{timestampId}`

Elimina **tutte** le prenotazioni del proprio punto vendita con quel `timestampId` (quelle scritte da queste chiamate e quelle del vecchio sistema). `204` senza corpo, **anche se non ce n'erano**: ripetere la chiamata è sicuro. Non tocca mai prenotazioni di altri punti vendita o gruppi.

```
DELETE /v1/store-context/table-reservations/1796380000123
Authorization: Bearer fc_sk_…
```
```
204 No Content
```

#### Limiti e risposte specifiche

- **Limite proprio sulle scritture: 120 al minuto per chiave** (`PUT` e `DELETE` insieme, `RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE`), separato da quelli del catalogo, dei contatti, delle vendite e dei tavoli e controllato **prima** di leggere il corpo. La lettura conta solo nel limite generale di 600 richieste al minuto. Su `429` si aspettano i secondi di `Retry-After` e si **rimanda la stessa chiamata** (è sicura).
- **Chiamate in ordine.** Il cloud **non conserva lapidi**: un `PUT` vecchio che arriva dopo il `DELETE` della stessa prenotazione la **fa ricomparire**. Il negozio manda **una chiamata alla volta per punto vendita**, in ordine, e su `429`, `5xx` o errore di rete rimanda la stessa chiamata prima delle successive.
- `409 CONFLICT` con `details: [{ "field": "timestampId", "issue": "tableReservationConflict" }]`: la chiave interna è già usata da un documento che **non è di questo punto vendita**; quel documento non viene toccato e riprovare non serve.
- `413` corpo oltre 64 KB; `415` non `application/json`; `400` corpo che non è JSON o non è un oggetto o una lista; `422` parametro o corpo non validi (`details` nomina i campi, mai il valore); `503` l'indice che garantisce una sola prenotazione per `timestampId` non è disponibile o una lettura è andata oltre il tempo massimo: **nessuna prenotazione viene salvata**, si riprova con attesa crescente.
- `401` e `403 STORE_DISABLED` come ogni chiamata del negozio (§5); un utente del backoffice che le chiama ha `403 FORBIDDEN`.
- Il cloud non conserva traccia di una scrittura se non la prenotazione: nessun evento, nessuna lapide.

#### Prenotazioni delle API pubbliche
Le prenotazioni inviate dagli integratori con le API pubbliche di Flood hanno `origin: "public"`. Arrivano con gli eventi `tableReservation.*` (§4.18), con `status: "unconfirmed"` e `timestampId: null`: **decide il negozio**.

| Campo in più | Significato |
|---|---|
| `origin` | `"public"`, oppure `null` per tutte le altre |
| `version` | cresce solo quando l'**integratore** modifica o annulla; `null` per le altre |
| `canceledBy` | `integrator`, `store` o `null` |
| `received` | per queste vuol dire che il negozio l'ha già salvata almeno una volta |

**Primo salvataggio: `cloudId`.** Il negozio genera il suo `timestampId` e manda il `PUT` con `cloudId` = l'`id` ricevuto: il cloud associa i due **senza creare un doppione**. Senza `cloudId` nascerebbe una seconda prenotazione. Ripetere la stessa chiamata è sicuro; nei `PUT` successivi `cloudId` si può omettere. Il `timestampId` va salvato nel database locale **prima** della chiamata, così una ripetizione dopo un riavvio usa lo stesso.

**`version` è obbligatoria** per queste prenotazioni, in ogni `PUT`: è quella dell'ultima lettura. Se nel frattempo l'integratore ha cambiato qualcosa la risposta è `409` `version` / `stale` e nulla si scrive. Le scritture del negozio non la cambiano, quindi ripeterle è sicuro.

```
PUT /v1/store-context/table-reservations/1796380000456
Authorization: Bearer fc_sk_…
Content-Type: application/json

{
  "cloudId": "6571a4f3c2b8e90012ab34ef", "version": 1,
  "dateFrom": "2026-12-21T18:30:00.000Z", "seats": 4, "duration": 5400000,
  "status": "confirmed", "tableIds": ["k3j9x2m1q8"],
  "contact": { "name": "Mario", "surname": "Rossi", "aggregatedName": "Mario Rossi", "telephone": "+39 333 1234567", "email": "mario@example.com" },
  "notes": "Passeggino", "preferences": [{ "name": "Vicino alla finestra", "active": true }]
}
```
Il `PUT` sostituisce: si rimandano anche contatto, note e preferenze ricevuti, altrimenti si perdono. L'integratore vede ciò che il negozio scrive.

| Risposta | Che cosa fare |
|---|---|
| `409` `version` / `stale` | leggere gli eventi (o `GET …/table-reservations`), applicare la novità in locale e rimandare con la nuova `version` |
| `409` `status` / `canceled` | l'integratore l'ha annullata: liberare il tavolo e salvare `status: "deleted"` |
| `409` `cloudId` / `alreadyLinked` | quella prenotazione ha già un altro `timestampId`: usare quello |
| `409` `timestampId` / `tableReservationConflict` | quel `timestampId` è già di un'altra prenotazione: generarne uno nuovo |
| `422` `version` / `required` | manca `version` |
| `404` | nessuna prenotazione del punto vendita ha quel `cloudId` |

- **Rifiutare** = `status: "rejected"`; **annullare** = `status: "deleted"` oppure `DELETE`. Il `DELETE` qui non elimina: la prenotazione resta `deleted` con `canceledBy: "store"`, perché l'integratore deve poterla leggere. Non cambia quelle già in uno stato finale. Il `DELETE` **non controlla `version`**: annulla anche se l'integratore ha appena modificato la prenotazione. Per annullare solo ciò che il negozio ha visto si usa il `PUT` con `status: "deleted"` e `version`.
- Dopo un `tableReservation.updated` che cambia data, durata o coperti lo stato torna `unconfirmed`: va confermata di nuovo.
- Le scritture del negozio **non generano eventi** verso il negozio.
- Nel ripristino (`GET`) quelle mai salvate dal negozio hanno `timestampId: null`: si salvano con `cloudId`.

### 4.18 Eventi del punto vendita — `/v1/store-context/events`

Il cloud tiene per ogni punto vendita un **registro numerato** di ciò che il negozio deve sapere: ordini e prenotazioni in arrivo dalle API pubbliche di Flood, e i loro annulli. Il negozio legge da dove era rimasto, salva, e conferma.

> **Stato:** gli eventi riguardano gli ordini (§4.16) e le prenotazioni dei tavoli (§4.17) delle API pubbliche, i QR dei tavoli (§4.19) e, dal passo PG5, i pagamenti dei tavoli (`tablePayment.held|confirmed|released`, §4.20). Gli ordini e le prenotazioni dei **provider** non generano eventi: per quelli restano §4.16 e §4.17.
>
> **Un locale riceve ordini solo dopo che il suo server ha confermato una posizione almeno una volta** (`PUT …/events/position`, anche con `0`): prima, l'integratore riceve un rifiuto.

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `GET /v1/store-context/events?after=…&limit=…` | `after` **obbligatorio**, intero da 0: l'ultimo `seq` già salvato; `limit` 1–**50** (predefinito 50) | `200`, `data` eventi in ordine di `seq`, `page` `{ limit, next }` |
| `GET /v1/store-context/events/stream` | — | `200`, flusso `text/event-stream`: solo l'avviso che ci sono novità (sotto) |
| `GET /v1/store-context/events/position` | — | `200`, `data` `{ last, acknowledged }` |
| `PUT /v1/store-context/events/position` | `{ "acknowledged": intero da 0 }`, al più 1 KB | `204` |

```
GET /v1/store-context/events?after=1041
Authorization: Bearer fc_sk_…
```
```
200 OK
Cache-Control: no-store

{ "data": [ {
    "seq": 1042, "type": "order.created", "occurredAt": "2026-12-14T18:30:00.000Z",
    "resource": { "kind": "order", "id": "6571a4f3c2b8e90012ab34cd" },
    "current": { "…": "l'ordine, come in §4.16" } } ],
  "page": { "limit": 50, "next": null } }
```

- `seq` parte da 1 e cresce **senza buchi** per ogni punto vendita.
- `type`: `order.created`, `order.canceled`, `tableReservation.created`, `tableReservation.updated`, `tableReservation.canceled`, `tableQrKey.rotated`, `tableQr.tableRegenerated` (QR dei tavoli, §4.19). **Un tipo sconosciuto si ignora**, facendo comunque avanzare il cursore: ne nasceranno altri.
- `resource.kind`: `order`, `tableReservation` o `tableQr` (gli eventi dei QR dei tavoli: `resource.id` è l'id del punto vendita e `current` è sempre `null`, §4.19).
- `current`: la risorsa **com'è al momento della lettura** (un ordine come in §4.16, una prenotazione come in §4.17), non com'era quando l'evento è nato. Un `order.created` letto tardi può quindi mostrare un ordine già annullato. `null` se non esiste più o non è di questo punto vendita.
- `page.next`: il `seq` (testo) da passare come `after` per continuare; `null` se non c'è altro.
- Gli eventi si conservano **14 giorni**.

**Posizione.** `last` è l'ultimo `seq` del punto vendita (`0` se non ce ne sono); `acknowledged` l'ultimo confermato dal negozio, `null` se non ha mai confermato. Confermare significa "ho **salvato** tutto fino a qui", non "ho accettato". Un valore minore di quello già confermato non cambia nulla (`204`); uno maggiore di `last` è `422` (`acknowledged` / `maximum`).

#### Avviso in tempo reale — `GET …/events/stream`
Una connessione HTTP che resta aperta (Server-Sent Events). **Non porta dati:** dice solo che ci sono eventi da leggere con `GET …/events`. Un avviso perso o doppio è quindi innocuo.

```
GET /v1/store-context/events/stream
Authorization: Bearer fc_sk_…
Accept: text/event-stream
```
```
event: ready
data: {"last":1042,"heartbeatSeconds":15}

event: sync
data: {"last":1043}

: ping

event: close
data: {"reason":"renew","retryAfterMs":1200}
```
- `ready`: la connessione è attiva; `last` è l'ultimo `seq`. Se è maggiore del cursore, si legge subito.
- `sync`: ci sono eventi fino a `last`. Più avvisi vicini arrivano come uno solo.
- `: ping`: battito ogni 15 secondi, da ignorare. Serve a capire che la connessione è viva.
- `close`: il cloud chiude e dice perché; dopo `retryAfterMs` ci si ricollega. **La connessione dura al massimo 14 minuti: la chiusura è normale.**

| `reason` | Significato | Che cosa fare |
|---|---|---|
| `renew` | durata massima raggiunta | ricollegarsi dopo `retryAfterMs` |
| `shutdown` | il server che teneva la connessione si ferma (aggiornamento) | ricollegarsi dopo `retryAfterMs`: risponderà un altro |
| `replaced` | lo stesso negozio ha aperto una connessione più recente | se non è stato questo processo, **un altro usa la stessa chiave**: segnalarlo e attendere almeno 60 secondi |
| `unauthorized` | chiave revocata o negozio bloccato | ricollegarsi: la risposta `401` o `403 STORE_DISABLED` dice quale dei due (§5) |

Un evento o un `reason` sconosciuto si ignora (un `close` si tratta come `renew`). Una riga può arrivare spezzata in più blocchi: si accumula il testo e si elabora un evento solo alla riga vuota che lo chiude. Ogni punto vendita ha **una sola** connessione valida.

Errori prima dell'apertura: `401`, `403 STORE_DISABLED`; `429` oltre **10 aperture al minuto** per chiave; `503` `BUSY` o `SERVICE_UNAVAILABLE` con `Retry-After`.

#### Regole per il server di negozio
1. Un solo processo legge gli eventi, una lettura alla volta.
2. In **un'unica transazione locale** si applica l'evento alla risorsa `resource.id` e si salva `seq` come cursore. Un `seq` minore o uguale al cursore si scarta: lo stesso evento può arrivare più di una volta.
3. Stampe, suoni e avvisi partono da una coda locale con chiave `resource.id` + azione, scritta nella stessa transazione: così una rilettura non stampa due volte.
4. Si decide in base a `current`, non al tipo: un ordine già annullato non si stampa.
5. Dopo il salvataggio si conferma la posizione. Se la conferma fallisce si ripete, senza fermare il lavoro.
6. Si legge all'avvio, a ogni `ready`, a ogni `sync` e comunque **ogni 60 secondi, anche con lo stream aperto**: è ciò che recupera un avviso perso e che fa risultare il negozio in linea. Se arrivano avvisi durante una lettura, se ne fa al massimo un'altra alla fine.
7. Se non arriva **nessun byte per 45 secondi** la connessione è morta, anche se il socket sembra aperto: la si chiude e ci si ricollega. Prima di aprirne una nuova si chiude sempre la precedente.
8. Dopo un `close` ci si ricollega dopo `retryAfterMs` (mai meno di 60 secondi se il motivo è `replaced`); dopo un `429` si attende `Retry-After`. Dopo un errore di rete o un `5xx` si riprova con un'attesa **casuale** crescente, da 1 a 30 secondi (o `Retry-After`, se c'è); si riparte da 1 dopo 60 secondi di connessione stabile.
9. `401`: la chiave è persa, serve una nuova attivazione. `403 STORE_DISABLED`: la chiave si conserva e si riprova ogni 5 minuti.
10. Senza internet il locale continua a lavorare; al ritorno si riparte dal cursore.

#### Schema in Dart
Solo `dart:io` e `dart:convert`; `sync()` e i log sono dell'applicazione. `listen` dice **quando** ricollegarsi: il ciclo che la richiama applica le regole 8 e 9.
```dart
/// Il cloud non ha aperto lo stream: 401, 403, 429 o 5xx, con l'eventuale attesa chiesta (regole 8 e 9).
class StreamRefused implements Exception {
  StreamRefused(this.status, this.retryAfter);
  final int status;
  final Duration? retryAfter;
}

/// Termina quando il cloud chiude; restituisce il motivo e l'attesa prima di ricollegarsi.
Future<({String reason, Duration wait})> listen(Uri base, String key) async {
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 10);
  try {
    final request = await client.getUrl(base.resolve('/v1/store-context/events/stream'));
    request.headers
      ..set(HttpHeaders.authorizationHeader, 'Bearer $key')
      ..set(HttpHeaders.acceptHeader, 'text/event-stream');
    final response = await request.close().timeout(const Duration(seconds: 30));
    if (response.statusCode != HttpStatus.ok) {
      await response.drain<void>();
      final seconds = int.tryParse(response.headers.value(HttpHeaders.retryAfterHeader) ?? '');
      throw StreamRefused(response.statusCode, seconds == null ? null : Duration(seconds: seconds));
    }
    var event = '';
    var data = '';
    // Anche il ping è una riga: 45 secondi di silenzio chiudono la connessione con TimeoutException.
    final lines = response.transform(utf8.decoder).transform(const LineSplitter());
    await for (final line in lines.timeout(const Duration(seconds: 45))) {
      if (line.startsWith('event: ')) {
        event = line.substring(7);
      } else if (line.startsWith('data: ')) {
        data = line.substring(6);
      } else if (line.isEmpty) {
        if (event == 'ready' || event == 'sync') sync(); // non attende: al più una lettura in corso e una in coda
        if (event == 'close') {
          final close = jsonDecode(data) as Map<String, dynamic>;
          return (reason: close['reason'] as String, wait: Duration(milliseconds: close['retryAfterMs'] as int));
        }
        event = '';
      }
    }
    throw const HttpException('stream interrotto senza close');
  } finally {
    client.close(force: true); // chiude sempre il socket prima di ricollegarsi
  }
}
```

#### Prove di accettazione
Prima di andare in produzione il server di negozio deve superare queste prove:
1. rete staccata per 10 minuti mentre arrivano eventi: al ritorno arrivano tutti, una volta sola;
2. processo ucciso tra la lettura e il salvataggio, e tra il salvataggio e la conferma: nessun evento perso, nessuna stampa doppia;
3. connessione che resta aperta ma muta: entro 45 secondi ci si ricollega;
4. `close` con ognuno dei quattro motivi;
5. stesso evento ricevuto due volte: un solo effetto;
6. `409 eventsExpired` e database locale cancellato: riallineamento completo senza ristampare gli ordini già lavorati;
7. ordine annullato prima di essere letto: non si stampa.

#### Primo avvio, dati locali persi, eventi scaduti
`409 CONFLICT` con `details: [{ "field": "after", "issue": "eventsExpired" }]` dice che dal cursore non si può più continuare: gli eventi sono scaduti, oppure il cursore è più avanti di `last`. La procedura è la stessa del primo avvio:
1. leggere `position` e ricordare `last`, **prima** dei dati;
2. rileggere gli ordini (§4.16) e le prenotazioni (§4.17);
3. salvare `last` come cursore locale;
4. confermare la posizione con quel valore, **anche se è `0`**;
5. leggere gli eventi successivi.

#### Risposte specifiche
`409` `eventsExpired` (sopra); `413` corpo oltre 1 KB; `415` corpo non JSON; `422` `after` mancante o non valido, `limit` fuori intervallo, parametro o campo non previsto, conferma oltre `last`; `401`, `403 STORE_DISABLED` e `429` come in §5. Solo lo stream ha un limite proprio (10 aperture al minuto); tutte contano nelle 600 richieste al minuto. Queste chiamate non richiedono `X-Operator-Id`.

### 4.19 QR dei tavoli — `/v1/store-context/table-qr`

Il QR sul tavolo (o sul conto) porta il cliente al pagamento con Flood Pay. Il punto vendita lavora in **una** di due modalità, scelta nelle impostazioni del punto vendita (`integrations.floodPay.qrCodePayment.type`, §4.5): `static` o `dynamic`. Le due modalità **non convivono**. Il QR si usa solo se Flood Pay **e** il pagamento con QR sono accesi nello stesso punto vendita.

| Modalità | QR | Chi lo produce |
|---|---|---|
| `static` (fisso) | uno per tavolo, sempre lo stesso, stampato dal backoffice | il **cloud** (la cassa può ristamparli con gli URL che riceve; il segreto non esce mai) |
| `dynamic` (variabile) | uno nuovo a ogni conto aperto: il QR di un conto chiuso non vale per il tavolo riaperto | la **cassa**, anche offline, con la regola sotto |

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `GET /v1/store-context/table-qr` | `roomId`, `limit` 1–200 (predefinito 50), `cursor` (solo in `static`) | `200` (sotto) |
| `POST /v1/store-context/table-qr/key` | nessun corpo, al più 1 KB; senza `Idempotency-Key` né `X-Operator-Id` | `201` se la chiave è stata creata, `200` se c'era già |
| altri metodi | — | `405` con `Allow` |

Le risposte sono `Cache-Control: no-store` e **non compresse**. Il punto vendita è sempre quello della chiave. Non serve alcuna funzione del gruppo. Ogni parametro di query non elencato è `422`.

#### Lettura — `GET …/table-qr`

```
GET /v1/store-context/table-qr
Authorization: Bearer fc_sk_…
```

**Modalità `dynamic`, con la chiave** (la cassa la conserva e calcola da sola i codici):
```
200 OK
Cache-Control: no-store

{ "data": { "mode": "dynamic", "keyMissing": false, "kid": "oKGio6Slpqc",
            "secret": "<32 byte in base64url, 43 caratteri>",
            "baseUrl": "https://pay.example.com/t" } }
```
- `secret` è la chiave **dei soli codici variabili** (`K_dyn`): **32 byte** in base64url (43 caratteri), derivata dal cloud dalla chiave del punto vendita, che **non esce mai dal cloud**. Con `secret` la cassa calcola i codici variabili e nient'altro: **non può** fare i codici fissi né i riferimenti del conto, e dal `secret` non si ricava la chiave del punto vendita. È l'unica risposta che lo contiene; nell'esempio è omesso.
- `kid`: identificativo pubblico della chiave, 8 byte in base64url.
- `baseUrl`: l'URL a cui portano i codici, `https`, senza barra finale.

**Modalità `dynamic`, senza chiave:** `{ "data": { "mode": "dynamic", "keyMissing": true, "baseUrl": "…" } }`. Una lettura **non crea mai** la chiave: si chiama `POST …/key` (sotto) e si usa la sua risposta.

**Modalità `static`:** `data.tables` ha gli URL dei QR fissi, già calcolati dal server (mai il segreto), a pagine:
```
200 OK
{ "data": { "mode": "static", "keyMissing": false, "baseUrl": "https://pay.example.com/t",
            "tables": [ { "roomId": "r1", "roomName": "Sala", "tableId": "t1", "tableName": "Tavolo 1",
                          "url": "https://pay.example.com/t/AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA" } ] },
  "page": { "limit": 50, "next": "50" } }
```
`page.next` è la posizione (testo) da passare come `cursor`, `null` all'ultima pagina. Senza chiave: `keyMissing: true` e `url: null` (la chiave si crea dal backoffice, non dalla cassa in questa modalità).

**Flood Pay o pagamento con QR spenti:** `{ "data": { "mode": "off" } }`. Nessun codice si produce né si mostra.

#### Creazione della chiave — `POST …/table-qr/key`

Crea la chiave del punto vendita se non c'è (due chiamate insieme ne creano una sola e restituiscono entrambe la stessa) e risponde come la lettura `dynamic` con la chiave: `{ "data": { "mode": "dynamic", "keyMissing": false, "kid": "…", "secret": "…", "baseUrl": "…" } }`, `201` se l'ha creata, `200` se c'era già. Si può chiamare **solo** se il punto vendita è `dynamic` con Flood Pay e pagamento con QR accesi: altrimenti `409 CONFLICT` con `details: [{ "field": "mode", "issue": "incorrect" }]`. La chiave non si sostituisce da qui: la sostituisce il backoffice (rotazione).

#### La regola, passo per passo (modalità `dynamic`)

Con `secret` (i 32 byte decodificati dal campo `secret`: è la chiave dei codici variabili, la cassa non deriva nulla) e `kid` (gli 8 byte decodificati da `kid`):

1. **Campi.** `enc(f₁…fₙ)` è la concatenazione, per ogni campo, di `u16be(lunghezza in byte del suo UTF-8) ‖ UTF-8`: due byte big-endian di lunghezza (al più 65 535) seguiti dai byte del testo, **nessun separatore**. Esempio: `enc("ab", "c")` = `00 02 61 62 00 01 63`.
2. **Messaggio.** `m = enc("flood-table-qr", "1", "dynamic", kid_b64, tableId, billId)`, dove `kid_b64` è il `kid` **in base64url** (il testo ricevuto in `kid`), `tableId` l'id del tavolo come è nella configurazione (`table.originalTable.id` del conto, §4.12) e `billId` l'id canonico del conto (sotto).
3. **Tag.** `tag = HMAC-SHA256(secret, m)`, **troncato ai primi 16 byte**: la regola che la cassa calcola è `HMAC(secret, enc("flood-table-qr", "1", "dynamic", kid_b64, tableId, billId))[0..16)`.
4. **Codice.** `code = base64url(0x01 ‖ kid ‖ tag)`: un byte di versione `0x01`, gli 8 byte del `kid`, i 16 del tag; 25 byte, **34 caratteri** (base64url senza riempimento).
5. **URL.** `<baseUrl>/<code>`; è ciò che si mette nel QR (testo UTF-8).

**Regole.**
- Il tag **non contiene** alcuna parte stabile del tavolo: il QR di un conto non rivela né include il QR fisso.
- **Niente codici per i sottotavoli** (`<idTavolo>-<n>`): il codice è del tavolo, mai di una sua parte.
- Un `tableId` che non è `^[A-Za-z0-9_-]{1,64}$` non può avere un QR (il cloud non lo riconoscerebbe): non si mostra alcun codice.
- Il codice **non è un segreto** per chi lo vede (identifica, non autorizza; chi lo fotografa non ottiene più di quello che l'integratore già può): ma il tag non si deve poter prevedere, quindi senza il `secret` (o la chiave del punto vendita, che resta nel cloud) nessuno lo ricalcola.

**`billId` canonico.** È il `timestampId` del conto aperto così come lo salva `PUT …/table-states/{tableId}` (§4.12) e deve essere `^[A-Za-z0-9_-]{1,64}$` (nel POS è una stringa base36: cifre e lettere minuscole, in pratica i millisecondi). Il `PUT` **non** rifiuta un conto con un `timestampId` diverso (la cassa deve sempre poter salvare i suoi tavoli), ma lo salva senza `billId`: **quel conto non ha un QR variabile** e non va mostrato alcun codice. Il cloud confronta con i conti aperti che ha ricevuto con `PUT` (al più 200 per punto vendita, senza sottotavoli): il codice del conto **vale solo dopo che il suo `PUT` è stato salvato**, quindi se il cliente lo legge nei primi secondi la pagina risponde «non trovato» e riprova.

**Vettori di prova.** Il file `backend/test/fixtures/table-qr-vectors.json` contiene i casi che ogni implementazione deve riprodurre (chiave del punto vendita di prova, pubblica: i 32 byte `00 01 02 … 1f`; `kid` = `a0a1a2a3a4a5a6a7`, in base64url `oKGio6Slpqc`). I codici variabili si calcolano con la chiave derivata dalla chiave di prova con `HMAC-SHA256(K, enc("flood-table-qr-dynamic-key", "1"))`, la stessa che il cloud consegna alla cassa nel `secret` (la cassa la riceve già derivata e non la ricalcola). Alcuni:

| Modalità | `tableId` | `gen` / `billId` | Codice |
|---|---|---|---|
| dynamic | `t1` | `1700000000000` | `AaChoqOkpaanmCmh4qE90NMCQmgm21cDJA` |
| dynamic | `t1` | `1700000000001` | `AaChoqOkpaanTIOzZXGDDsyWuuH59z9SjQ` |
| dynamic | `t2` | `1700000000000` | `AaChoqOkpaanH_oKrNsoNQ5MVSgypALNSg` |
| dynamic | `Tavolo_è-9` | `42` | `AaChoqOkpaanYmewmCe6ttnY3pPF_AV2XQ` |
| static (per confronto con gli URL del server) | `t1` | `gen` 0 | `AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA` |

Il tag fisso è `enc("flood-table-qr", "1", "static", kid_b64, tableId, gen)` con `gen` scritto come testo decimale: lo calcola il server (la cassa non lo calcola, riceve gli URL).

#### Obblighi per chi scrive il server di negozio

- **Il `secret` è una credenziale.** Si conserva nel **deposito sicuro del sistema operativo** (Keychain, DPAPI, Android Keystore, libsecret), mai in chiaro su file, database o backup; **mai nei log**, nei crash report o negli strumenti di monitoraggio degli errori; i corpi di queste risposte non si registrano. Alle casse va solo ciò che serve a calcolare i codici, mai la risposta intera. Chi ne entra in possesso può fare i **codici variabili** di quel punto vendita (che comunque servono a un integratore autorizzato) e nient'altro: non i QR fissi né i riferimenti dei conti.
- **Alla revoca della chiave di negozio** (`401`, §2) si **cancella anche il `secret`**: una nuova attivazione la ricarica con `GET …/table-qr`.
- **Si rilegge `GET …/table-qr`** a ogni avvio e a ogni evento `tableQrKey.rotated` (§4.18): dopo una rotazione il vecchio `secret` non vale più, i QR dei conti aperti smettono di funzionare e vanno **ricalcolati** con la nuova chiave. Un evento `tableQr.tableRegenerated` riguarda i QR fissi (`static`): si rileggono gli URL.
- In `dynamic` senza chiave (`keyMissing: true`) si chiama `POST …/key` una volta (idempotente) e si conserva la risposta.
- Se il punto vendita passa da `dynamic` a `static`, il `secret` **non serve più**: si cancella. Una chiave il cui segreto è stato consegnato a una cassa e che poi si usa in `static` va **sostituita dal backoffice**; il backoffice lo avvisa.
- **Nessun codice per un conto senza `billId` canonico** né per un sottotavolo; **nessun codice** con `mode: "off"`.
- **Libreria Dart** `flood_store_sdk` 0.12.0: `client.tableQr` legge lo stato e crea la chiave; `StoreTableQrKey` calcola `dynamicCode` e `dynamicUrl` offline con la stessa regola, usando direttamente il `secret` ricevuto (`K_dyn`) (SHA-256 e HMAC scritti nella libreria) e rifiuta con `StoreTableQrInputException` i `tableId` non canonici, i sottotavoli e i `billId` non canonici. Il segreto resta solo in memoria e non compare in `toString`, errori o log.

#### Eventi e risposte specifiche

Gli eventi `tableQrKey.rotated` e `tableQr.tableRegenerated` (§4.18) hanno `resource.kind` `tableQr`, `resource.id` l'id del punto vendita e `current: null`: non portano segreti né tavoli, dicono solo di rileggere questa chiamata.

`401` e `403 STORE_DISABLED` come ogni chiamata del negozio (§5); `403 FORBIDDEN` a un utente del backoffice; `404 NOT_FOUND` se il punto vendita non esiste più o è nel cestino; `409 CONFLICT` (sopra); `422` parametro non valido o non previsto; `429` per il limite generale; `503 SERVICE_UNAVAILABLE` se il cloud non ha i QR configurati o non riesce ad aprire la chiave (riprova con attesa crescente). Ogni lettura che porta il segreto o gli URL è scritta nel registro del cloud con la chiave di negozio e il `kid`, mai il segreto. La libreria Dart `flood_store_sdk` non ha ancora questa funzione (passo PG6): fino ad allora si implementa la regola sopra.

### 4.20 Pagamenti dei tavoli — `/v1/store-context/table-payments`

Un integratore di piattaforma (per esempio Flood Pay: il cliente legge il QR del tavolo e paga dal telefono) **trattiene** una parte del conto, **incassa** e **conferma** al cloud. Il pagamento è registrato nel cloud, ma **lo applica il server di punto vendita**: al conto del tavolo, e poi lo dice al cloud con l'**esito**. Cinque chiamate, solo con la chiave di negozio (un utente del backoffice: `403 FORBIDDEN`); punto vendita e gruppo sono **sempre quelli della chiave**, mai un parametro. Nessun `X-Operator-Id` (le scritture sono automatiche), nessuna funzione del gruppo richiesta, ogni risposta `Cache-Control: no-store`. **Importi e quantità: centesimi interi** (diversamente dalle vendite, §4.11).

| Chiamata | Corpo o query | Risposta |
|---|---|---|
| `GET /v1/store-context/table-payments/capability` | — | `200`, `data` `{ enabled }` |
| `PUT /v1/store-context/table-payments/capability` | `{ "enabled": true \| false }`, al più 1 KB | `200`, `data` `{ enabled }` |
| `GET /v1/store-context/table-payments?pending=true` | `pending=true` **obbligatorio**; `limit` 1–**100** (predefinito 100); `cursor` (l'`id` esadecimale con cui è finita la pagina) | `200`, `data` pagamenti in ordine di `id`, `page` `{ limit, next }` |
| `GET /v1/store-context/table-payments/{id}` | — | `200`, `data` il pagamento |
| `PUT /v1/store-context/table-payments/{id}/outcome` | `{ "status": "applied" \| "rejected", "reason"? }`, al più 2 KB | `200`, `data` il pagamento con l'esito |

#### Capacità `tablePayments`

Finché il negozio non la dichiara, il cloud dice agli integratori che il locale **non accetta pagamenti** (`notAccepting`): nessuno può trattenere un importo. Il negozio la dichiara quando è pronto a ricevere e applicare i pagamenti, con `PUT …/capability` `{ "enabled": true }`.

- **Idempotente:** ripetere la stessa dichiarazione risponde `200` senza altri effetti. `GET` dice se la **chiave che chiama** l'ha dichiarata.
- **Legata alla chiave.** La capacità appartiene alla chiave di negozio che l'ha dichiarata: viene **azzerata a ogni attivazione** (anche la prima) e a ogni revoca o sostituzione della chiave. Dopo ogni attivazione il server la **dichiara di nuovo**: una dichiarazione fatta da una chiave che è finita non vale per quella che la sostituisce.
- **Ritirarla** (`{ "enabled": false }`, per esempio quando l'operatore spegne i pagamenti dal tavolo) **rilascia subito le trattenute ancora vive** del punto vendita, ciascuna con il suo evento `tablePayment.released`, e nessuna nuova trattenuta passa. I pagamenti già **confermati restano** e aspettano l'esito. Se la chiamata rispondesse `503`, la capacità è comunque ritirata: ripeterla rilascia ciò che resta.
- **Presenza.** Oltre alla capacità, il locale accetta pagamenti solo se il suo server è visto negli ultimi **150 secondi** (le letture degli eventi, §4.18, lo mantengono in linea): altrimenti `placeOffline`.
- La **revoca** della chiave, la **sostituzione** (nuova attivazione) e il punto vendita finito nel cestino o eliminato chiudono il punto vendita ai pagamenti e rilasciano le trattenute vive; le confermate restano e le legge il server successivo. Un punto vendita solo bloccato (`403 STORE_DISABLED`, §5) non rilascia nulla.

#### Il pagamento

```
GET /v1/store-context/table-payments/6571a4f3c2b8e90012ab5001
Authorization: Bearer fc_sk_…
```
```
200 OK
Cache-Control: no-store

{ "data": {
    "id": "6571a4f3c2b8e90012ab5001",
    "status": "confirmed",
    "integratorName": "Flood Pay",
    "reference": "pay-2026-000123",
    "tableId": "12",
    "billId": "lq3x9k2a",
    "amountCents": 1000,
    "tipCents": 100,
    "lines": [ { "timestampId": "lq3x9k5b", "name": "Spritz", "quantity": 2, "amountCents": 1000 } ],
    "holdExpiresAt": "2026-12-17T10:20:30.000Z",
    "method": "electronic",
    "providerReference": "PSP-8f3a21c",
    "confirmedAt": "2026-12-17T10:17:02.000Z",
    "overdue": false,
    "outcome": null,
    "createdAt": "2026-12-17T10:15:30.000Z",
    "updatedAt": "2026-12-17T10:17:02.000Z" } }
```

| Campo | Significato |
|---|---|
| `id` | identificativo del pagamento: è il **`cloudPaymentId`** con cui lo applichi al conto |
| `status` | `held` (importo trattenuto per 5 minuti, nulla incassato), `confirmed` (l'integratore ha incassato: **da applicare**), `applied` o `rejected` (l'esito che hai dato), `released` (annullato dall'integratore o dalla piattaforma), `expired` (la trattenuta è scaduta senza conferma) |
| `integratorName` | il nome dell'integratore, da mostrare all'operatore |
| `reference` | il riferimento scelto dall'integratore, da mostrare e da mettere nel pagamento della cassa |
| `tableId` | il tavolo (`table.originalTable.id` del conto, §4.12) |
| `billId` | il `timestampId` del **conto** su cui è il pagamento (§4.19): il pagamento si applica a **quel** conto e a nessun altro |
| `amountCents` | importo pagato, **mancia esclusa** |
| `tipCents` | mancia, in più dell'importo: l'integratore incassa `amountCents + tipCents` |
| `lines` | le righe pagate: `timestampId` della riga del conto, `name` (il nome come l'ha letto l'integratore, ripulito), `quantity` pagata e `amountCents` della quota; `[]` per un pagamento **per importo** |
| `holdExpiresAt` | scadenza della trattenuta (ISO 8601, UTC); una trattenuta con il tempo scaduto si legge `expired` |
| `method`, `providerReference`, `confirmedAt` | come l'integratore ha incassato (`electronic` o `voucher`), il riferimento presso il provider e quando; `null` finché non conferma |
| `overdue` | `true` se è `confirmed` da **più di 10 minuti** senza esito: l'integratore lo vede e può contattare il locale |
| `outcome` | `{ status, reason, at }` dell'esito dato; `null` finché non lo dai |
| `createdAt`, `updatedAt` | ISO 8601, UTC |

Nessun segreto, nessuna chiave di idempotenza, nessun dato di chi paga. Un pagamento che non è del proprio punto vendita (o non esiste) è sempre `404`.

- **Lettura di un pagamento** (`GET …/{id}`): una trattenuta scaduta diventa `expired` (con il suo evento) prima della risposta. `404` per un id che non esiste o di un altro punto vendita o gruppo; `422` per un id malformato o per parametri in query.
- **Consegna.** La **prima lettura** di un pagamento `confirmed` da parte del negozio (per id, nell'elenco dei pendenti o come `current` di un evento, §4.18) è la sua **consegna**: l'integratore vede `delivered: true`. È la prova che il pagamento è arrivato al negozio; non cambia nulla per te e una consegna che non si riesce a registrare non fa fallire la lettura.
- **Elenco dei pendenti** (`?pending=true`): le trattenute **vive** e i pagamenti `confirmed` **senza esito** del punto vendita, in ordine di `id`. Serve a **riprendere dopo un riavvio** o dopo una perdita di eventi: si legge a ogni avvio, dopo aver letto gli eventi. Si legge a pagine con `cursor` = `page.next`; `next` è `null` sull'ultima. Le trattenute scadute diventano `expired` prima (al più 10 conti per lettura) e non compaiono. Altri valori di `pending`, un `limit` fuori intervallo, un `cursor` malformato o qualsiasi altro parametro: `422`.

#### Eventi

Gli eventi `tablePayment.held`, `tablePayment.confirmed` e `tablePayment.released` (§4.18) hanno `resource` `{ "kind": "tablePayment", "id": <id del pagamento> }` e portano in **`current` il pagamento com'è adesso** (la rappresentazione sopra), non com'era quando l'evento è stato scritto: un evento `held` letto dopo la conferma ha `current.status` `confirmed`. Si decide sullo `status` di `current`, non sul tipo. `current` è `null` se il pagamento non è del punto vendita della chiave.

- `held`: una trattenuta nuova. Il negozio può **avvisare l'operatore** che il tavolo ha un pagamento in corso.
- `confirmed`: l'integratore ha incassato (anche dopo la scadenza della trattenuta, entro 10 minuti: la riprenota). **Va applicato.**
- `released`: la trattenuta **non è più trattenuta**. Copre l'annullo dell'integratore, la **scadenza** (`current.status` è `expired`) e il rilascio della piattaforma (accesso dell'integratore finito, capacità ritirata, chiave finita): il negozio **rilegge il pagamento** (o il conto) e toglie ciò che mostrava.

#### Esito — `PUT …/{id}/outcome`

Dopo aver **applicato** il pagamento al conto del tavolo (o aver deciso che non si può), il negozio lo dice al cloud:

```
PUT /v1/store-context/table-payments/6571a4f3c2b8e90012ab5001/outcome
Authorization: Bearer fc_sk_…
Content-Type: application/json

{ "status": "rejected", "reason": "billClosed" }
```
```
200 OK

{ "data": { "id": "6571a4f3c2b8e90012ab5001", "status": "rejected", "…": "…",
            "outcome": { "status": "rejected", "reason": "billClosed", "at": "2026-12-17T10:18:40.000Z" } } }
```

| `status` | `reason` | Effetto nel cloud |
|---|---|---|
| `applied` | **vietato** (`422` `reason` / `notAllowed`) | importo **più mancia** contano come pagati nel conto che gli integratori leggono; il pagamento è finito |
| `rejected` | **obbligatorio** (`422` `reason` / `required`), uno tra i valori sotto | il pagamento **non conta più**: l'importo e le quantità di riga tornano pagabili e **l'integratore rimborsa il cliente** |

| `reason` | Quando |
|---|---|
| `billClosed` | il conto è stato chiuso nel frattempo (non c'è più il conto con quel `billId`) |
| `billSplit` | il conto è stato diviso (sottotavoli, separazione, partizione) e il pagamento non si può applicare |
| `linesChanged` | le righe pagate non ci sono più (spostamenti, unioni, righe tolte) |
| `notApplicable` | ogni altro motivo che impedisce di applicarlo |

- **Solo da `confirmed`.** Un pagamento `held`, `released` o `expired` non è stato incassato: `409` con `details: [{ "field": "status", "issue": "notConfirmed" }]`.
- **Ripetibile.** Lo stesso esito (stesso `status` e stesso `reason`) risponde `200` senza effetti: si può rimandare dopo un errore di rete. Un esito **diverso** da quello già dato è `409` con `details: [{ "field": "status", "issue": "outcomeAlreadySet" }]`: non si cambia (se hai sbagliato, la correzione si fa con l'integratore).
- **Un solo esito per volta.** Il cloud decide gli esiti e le nuove trattenute dello stesso conto uno alla volta, quindi due richieste insieme non possono dare esiti diversi né far superare il totale.
- Errori: `404` (pagamento che non esiste o di un altro punto vendita), `413` (oltre 2 KB), `415`, `422` (corpo: proprietà sconosciute, `status` non valido, `reason` mancante, non ammesso o fuori elenco), `429`, `503` (`SERVICE_UNAVAILABLE`: il cloud non può scrivere l'esito adesso, **si riprova**).

#### Regole del contratto per il server di negozio

1. **Dichiara la capacità** solo se sa applicare i pagamenti, dopo ogni attivazione (`PUT …/capability`); la **ritira** quando smette di poterli applicare.
2. **Applica il pagamento al conto** del `billId` e del `tableId` indicati: la riga del pagamento nel conto porta **`cloudPaymentId` = l'`id` del pagamento** (`payments[].cloudPaymentId`), con l'importo nel campo `amount` come gli altri pagamenti del conto (euro, cioè `amountCents / 100`); la **mancia** è una riga del conto con id prodotto **`000-tip`**; per un pagamento per righe, le **quantità pagate per riga** sono quelle di `lines[].quantity`, associate alle righe del conto per `timestampId`.
3. **Mai due volte.** Prima di applicare, cerca nel conto un pagamento con lo stesso `cloudPaymentId`: se c'è, **non lo applicare di nuovo** e passa all'esito. Lo stesso pagamento arriva più volte (evento ripetuto, elenco dei pendenti dopo un riavvio) ed è normale.
4. **Il tavolo è pagato solo quando il resto è zero.** Un pagamento di una parte del conto lascia il tavolo aperto, con il resto da pagare.
5. **Riscrive lo stato del tavolo** (`PUT …/table-states/{tableId}`, §4.12) con il pagamento dentro, come ogni modifica del conto: è lì che il cloud e gli altri integratori leggono il conto aggiornato.
6. **Ordine: prima lo stato del tavolo, poi l'esito.** Si riscrive lo stato del tavolo con il pagamento (`cloudPaymentId`) e **solo dopo** si manda `applied`. Se il processo si ferma tra i due passi il pagamento resta `confirmed`: lo si rilegge dall'elenco dei pendenti, lo si trova già nel conto (regola 3) e si manda soltanto l'esito. Il contrario darebbe per applicato al cloud un pagamento che il conto non contiene.
7. **Non rifiutare mai per «tavolo occupato da un operatore».** Il pagamento è già stato incassato: lo si applica appena il tavolo è libero e si manda l'esito dopo. `rejected` è solo per ciò che rende **impossibile** applicarlo (`billClosed`, `billSplit`, `linesChanged`, `notApplicable`), perché ogni rifiuto obbliga l'integratore a rimborsare un cliente che ha già pagato.
8. **L'eccedenza non è un rifiuto.** Se tra la trattenuta e l'applicazione il conto è cambiato e il pagamento supera il resto, **si applica comunque** e si **segnala all'operatore** la differenza (il cloud accetta l'importo pagato, anche oltre il totale).
9. **Avvisa l'operatore delle trattenute vive prima di chiudere il conto.** Un cliente può stare pagando: chiudere il conto con una trattenuta viva (o con un pagamento `confirmed` non ancora applicato) rende quel pagamento impossibile da applicare (`billClosed`) e costringe l'integratore al rimborso. Le trattenute vive del tavolo si conoscono dagli eventi `held` e dall'elenco dei pendenti.
10. **`released` si rilegge, non si applica**: un pagamento `released` o `expired` non è stato incassato, non ha nulla da applicare né da riportare; si toglie l'avviso all'operatore e si rilegge lo stato.
11. **Un solo esito per pagamento**, mandato **dopo** averlo applicato: dopo un `409 outcomeAlreadySet` si rilegge il pagamento e si allinea la cassa a ciò che il cloud ha registrato.
12. **Un pagamento `confirmed` da più di 10 minuti** (`overdue: true`) è un segnale per l'integratore: va applicato o rifiutato subito.

#### Limiti e risposte specifiche

- **Scritture:** `PUT …/capability` e `PUT …/outcome` condividono **120 richieste al minuto per chiave** (`RATE_LIMIT_STORE_TABLE_PAYMENTS_WRITE_PER_STORE`, controllato **prima** del corpo): il negozio manda un esito per pagamento e al più una dichiarazione per avvio. Le **letture** contano solo nelle 600 richieste al minuto della chiave. Oltre: `429` con `Retry-After`.
- `401`, `403 STORE_DISABLED` e `429` come in §5; `403 FORBIDDEN` a un utente del backoffice; `404` un pagamento non del proprio punto vendita (mai distinguibile da uno che non esiste); `409` e `422` come sopra; `503` quando il cloud non può leggere o scrivere i pagamenti in quel momento (si riprova con attesa crescente). Nessuna di queste chiamate scrive nel registro attività: il pagamento conserva da sé esito e date.
- **Libreria Dart** `flood_store_sdk` 0.11.0: `client.tablePayments` copre la capacità (`capability`, `setCapability`), la lettura (`get`, `pending`, `allPending`), l'esito (`reportApplied`, `reportRejected`) e, sugli eventi, `tablePayment` e `tryTablePayment` per `tablePayment.*`. Le regole sopra restano all'applicazione, che conosce il conto del tavolo (README, «QR dei tavoli e pagamenti dal tavolo»).

## 5. Stati ed errori di ogni chiamata autenticata

| Stato | `code` | Quando | Cosa fa il server di negozio |
|---|---|---|---|
| `401` | `UNAUTHENTICATED` | Chiave assente, malformata, sconosciuta o **revocata**. Succede anche se il punto vendita è stato messo nel cestino o eliminato, o se è stata fatta una nuova attivazione. | La chiave è persa: chiede una nuova attivazione. |
| `403` | `STORE_DISABLED` | La chiave è valida ma il punto vendita non è operativo: gruppo sospeso o nel cestino, punto vendita disattivato, licenza scaduta, azienda nel cestino. | **Tiene la chiave**, avvisa l'operatore e riprova più tardi: riprende da solo dopo riattivazione, ripristino o rinnovo. |
| `403` | `FORBIDDEN` | La chiamata non è aperta al server di negozio; oppure, nel catalogo, un campo di una voce condivisa con altri punti vendita (`details` nomina il campo). | Errore di integrazione, o per i campi condivisi: si possono cambiare solo i dati del proprio punto vendita. |
| `403` | `OPERATOR_NOT_ALLOWED` | Scrittura del catalogo, di contatti e carte o di una nota di credito senza un operatore valido (§4.9, §4.10, §4.13): la stessa risposta per ogni motivo. | Mostra "operatore non autorizzato"; non riprova. |
| `403` | `FEATURE_DISABLED` | Reparti di un gruppo senza la funzione `cash`. | Non scarica i reparti. |
| `404` | `NOT_FOUND` | Risorsa inesistente o non del proprio punto vendita (vendite: una vendita di un altro punto vendita o gruppo; nel catalogo: un prodotto, una categoria di un altro punto vendita o di un altro gruppo; contatti e carte: di un altro gruppo; note di credito: una fattura di un altro punto vendita o di un altro gruppo, o un documento che non è una fattura). | Toglie la voce dalla propria copia; una voce che non esiste non si scrive. |
| `409` | `CONFLICT` | Vendite (§4.11): l'eliminazione di una vendita fiscale (o con numero di scontrino), già in una fattura riepilogativa o che è essa stessa una fattura (`receiptType` / `invoice`); resi o annullo oltre i 200 elementi di `refund[]` (`refundsLimit`). Catalogo: la voce è nel cestino o è cambiata mentre si scriveva, la categoria è usata o c'è un ciclo, `Idempotency-Key` riusata con un corpo diverso. Stato dei tavoli (§4.12): oltre 200 conti nel punto vendita per un tavolo nuovo (`tableStatesLimit`), chiave del tavolo occupata da un conto di un altro punto vendita (`tableStateConflict`). Ordini delle integrazioni (§4.16): id occupato da un ordine di un altro punto vendita (`orderConflict`). Contatti e carte (§4.10): contatto già nel cestino o cambiato mentre si scriveva, `account.email` o `account.phone` già usati, codice carta già esistente, saldo o punti che andrebbero sotto zero, rettifica dei punti di una carta avanzata dal contatto. Note di credito (§4.13): lo stesso `timestampId` con un corpo diverso (`timestampId` / `reused`). | Rilegge la voce e riprova se ha senso. |
| `412` | `PRECONDITION_FAILED` | Catalogo, contatti, carte, vendite: la voce non è più alla versione dell'`If-Match`. | Rilegge la voce (nuovo `ETag`) e riapplica la modifica. |
| `413` / `415` | `PAYLOAD_TOO_LARGE` / `UNSUPPORTED_MEDIA_TYPE` | Corpo oltre il limite (§4.9; 8 MB per il conto di un tavolo, §4.12) o non JSON. | Errore di integrazione. |
| `429` | `RATE_LIMITED` | Anche: oltre 120 scritture al minuto per chiave (catalogo, contatti e carte insieme); oltre **600 scritture di vendite al minuto** per chiave (§4.11, limite a parte); oltre **300 scritture dei tavoli al minuto** per chiave (§4.12, limite a parte); oltre **300 scritture degli ordini delle integrazioni al minuto** per chiave (§4.16, limite a parte); oltre **120 scritture dei pagamenti dei tavoli al minuto** per chiave (§4.20: capacità ed esiti insieme, limite a parte). | Aspetta `Retry-After` e rimanda la stessa richiesta (le vendite e i conti dei tavoli sono idempotenti; per i tavoli prima di ogni altra chiamata, §4.12). |
| `422` | `VALIDATION_ERROR` | Parametro, identificativo o corpo non validi (vendite: chiavi `$`/`.` o troppo profonde nell'oggetto prodotto, più di 500 tra righe, modificatori e selezioni, proprietà sconosciute, posizione di un reso che non è una riga; conti dei tavoli: `tableId` non valido, conto di un altro tavolo, chiavi riservate, `savedAt` oltre 5 minuti nel futuro, limiti strutturali; anche `simpleCost`, `suppliers`, `image`, `gallery` nei prodotti, `image`, `icon` nelle categorie e `image` nelle marche); `details` nomina i campi. Mancano `If-Match` o `Idempotency-Key`. | Errore di integrazione, o dato da correggere. |
| `429` | `RATE_LIMITED` | Oltre **600 richieste al minuto** per chiave. Contano tutte le richieste, anche quelle rifiutate. | Aspetta i secondi di `Retry-After`. |
| `503` | `SERVICE_UNAVAILABLE` | Vendite, conti dei tavoli, ordini delle integrazioni, chiusure e turni: l'indice univoco della chiave non è disponibile: **nessuna vendita, nessun conto e nessun ordine viene salvato** senza. | Riprova con attesa crescente. |
| `409` | `CONFLICT` | Chiusure, turni di cassa e di lavoro (§4.14): `timestampId` già usato con un corpo diverso (`reused`), turno già chiuso con un corpo diverso (`immutable`). | Chiusura: errore di integrazione da mettere da parte e segnalare, **mai** un nuovo `timestampId` (sarebbe una seconda chiusura dello stesso giorno); turno: la voce chiusa non si cambia. |
| `5xx` | — | Errore del cloud. | Riprova con attesa crescente; segnala `X-Request-Id`. |

Un punto vendita ripristinato dal cestino **non riottiene** la vecchia chiave: serve una nuova attivazione.

## 6. In arrivo

Chiamate non ancora disponibili al server di negozio, previste con i prossimi passi:

- al momento nessuna.

### Non disponibile al server di negozio

Queste operazioni **non** sono e non saranno aperte alla chiave di negozio: rispondono sempre `403 FORBIDDEN`.

- la sincronizzazione dei tabacchi del catalogo (la lancia solo il backoffice);
- l'eliminazione definitiva di un prodotto e lo svuotamento del cestino;
- l'eliminazione definitiva di contatti e carte fedeltà, il ripristino di un contatto dal cestino, il cestino multiplo e la scrittura dei gruppi di contatti;
- le scritture su reparti e gruppi di attributi;
- le chiamate ai provider fatte dal backoffice per configurare il punto vendita (`GET /v1/integrations`, elenco dei terminali Dojo, attivazione Satispay, sincronizzazione delle categorie TS Hospitality, coordinate) e la ricerca per P.IVA.

## 7. Registro delle modifiche

| Data | Modifica |
|---|---|
| 2026-11-23 | Prima versione: attivazione e contesto. |
| 2026-11-23 | Configurazione completa di gruppo, azienda e punto vendita (§4.3–4.5), credenziali in chiaro; `legacyApiKey` temporanea nel gruppo; regole per le credenziali ricevute (§2). |
| 2026-11-23 | Sequenza della prima configurazione (§3). Il punto vendita si legge solo con `GET /v1/store-context/place`: `GET /v1/groups/{groupId}/places/{placeId}` non è più aperta al server di negozio. |
| 2026-11-23 | Paesi e province (§4.6). |
| 2026-11-23 | Utenti del punto vendita con PIN in chiaro (§4.7). |
| 2026-11-23 | Catalogo del punto vendita (§4.9): campi non scrivibili, limite di 120 scritture al minuto, rilettura completa periodica; letture di prodotti, categorie, albero e reparti con `updatedSince`; scritture di prodotti e categorie con l'operatore dichiarato (`X-Operator-Id`, `403 OPERATOR_NOT_ALLOWED`); voci "per tutti" di un gruppo con un solo punto vendita. I prezzi del catalogo sono in unità di valuta decimali. |
| 2026-11-24 | Catalogo: marche in lettura e scrittura (senza immagine) e gruppi di attributi in sola lettura, con `updatedSince`. La sincronizzazione dei tabacchi non è disponibile al server di negozio (nuovo elenco in §6); "marche e attributi" non sono più "in arrivo". |
| 2026-11-25 | Configurazione del punto vendita (§4.5): `integrations.satispay.activationCode` non è più presente (si salva solo `keyId`); descritte `integrations.tsh.categoriesMap` e `categories`. Le nuove route del modulo delle integrazioni non sono aperte al negozio (§6). |
| 2026-11-25 | Contatti, gruppi di contatti e carte fedeltà avanzate (§4.10): scarico incrementale dei contatti e delle carte, ricerca, dettaglio, scritture con l'operatore (permesso `contacts`), rettifiche e movimenti delle carte, rettifica dei punti delle carte semplici; nessuna eliminazione. Limite noto dello scarico incrementale delle carte (saldi). |
| 2026-11-25 | Contatti e carte (§4.10): i movimenti scritti dal negozio portano `operator.store: true`; segnalazioni agli amministratori per i crediti oltre soglia e per i codici di carte avanzate già di altri contatti, traccia delle letture dei contatti (nessun rifiuto); regola dello scarico dei saldi. |
| 2026-11-27 | Vendite (§4.11): creazione idempotente sul `timestampId` (mai rifiutata per regole di business: anomalie nel backoffice), ricerche, dettaglio, rettifica, resi parziali e ripetibili, annullo, eliminazione dei soli preventivi; importi decimali; limite proprio di 600 scritture al minuto per chiave; `X-Operator-Id` non richiesto (operatore nel corpo); adozione delle vendite del vecchio sistema. |
| 2026-11-27 | Vendite (§4.11), correzioni: credito usato non negativo; `receiptType: partitioned` (madre di un tavolo diviso, senza fidelity); limiti dei numeri delle righe; ricariche solo da prodotti del catalogo, storno del credito di una ricarica con il reso, allerte `store.creditAlert`; eliminazione solo con `sType` `true` e senza numero di scontrino; la lapide di un preventivo eliminato (`200` `status: deleted`); operatore solo tra gli utenti di `GET /store-context/users`; al più 200 elementi in `refund[]`; formule del vecchio sistema nell'adozione. |
| 2026-12-02 | Contatti (§4.10), passo ST13b: nuovo campo `profilingOptOut` (opposizione alla profilazione del CRM); il negozio può solo impostarlo a `true`, `false` è `422` (`forbidden`), toglierlo spetta al backoffice. |
| 2026-12-02 | Contatti (§4.10), passo ST13c: l'opposizione alla profilazione impostata a `true` cancella anche i tag del CRM del contatto (nessuna route nuova per il negozio). |
| 2026-12-04 | Stato dei tavoli (§4.12), passo TV3: `PUT`, `GET` e `DELETE` di `/v1/store-context/table-states`: conto aperto di un tavolo in busta `{ savedAt, checkout }` con riduzione ai soli dati non ricavabili dal catalogo (conto ricostruibile: il POS ricostruisce le righe dal catalogo), `status` `saved`/`stale`, ripristino a pagine di 20 con `savedTimestamp` nel conto, tetto di 200 tavoli, limite proprio di 300 scritture al minuto, un solo scrittore per punto vendita (niente più `sync-status`), chiamate serializzate e in ordine (nessuna lapide). |
| 2026-12-04 | Note di credito (§4.13): `POST /v1/store-context/credit-notes` (la nota, totale o parziale, di una fattura del proprio punto vendita; idempotente sul `timestampId`; operatore con il permesso `documents`) e `GET /v1/store-context/invoices/{documentId}` (righe della fattura e quanto già ripreso). Nessun altro documento è aperto al negozio. |
| 2026-12-04 | Note di credito (§4.13): lo stesso `timestampId` con un corpo diverso è `409 timestampId reused`; una nota con totale non sopra zero è `422 total incorrect`. |
| 2026-12-04 | Note di credito (§4.13): la nota totale è uguale alla fattura al centesimo (righe e totali copiati come salvati); una fattura con sconto sul documento solo come importo si accetta (copiato in totale, in proporzione in parziale); una riga fatturata con quantità negativa si riprende con `qt` negativo (`invoiced ≤ qt < 0`). |
| 2026-12-04 | Chiusure, turni di cassa e turni di lavoro (§4.14): scrittura nella forma del vecchio sistema, idempotente (chiusura immutabile, turni aggiornabili finché aperti), limite delle scritture delle vendite, nessuna lettura. |
| 2026-12-04 | Stati ed errori (§5): le risposte `404` e `409` delle note di credito (§4.13) sono ora anche nella tabella comune. |
| 2026-12-09 | Magazzino (§4.15): giacenza e movimenti del proprio punto vendita in lettura; carico, scarico, rettifica e trasferimento tra i propri depositi con operatore e `Idempotency-Key`; limite di 120 scritture al minuto per chiave (`RATE_LIMIT_STORE_WAREHOUSE_WRITE_PER_STORE`); nessun costo, fornitore o prezzo. |
| 2026-12-09 | Ordini delle integrazioni (§4.16), passo OI: `GET` (elenco a pagine e singolo), `PUT` (crea o sostituisce, 256 KB, `received` predefinito `true`), `PUT …/receipt` (presa in carico idempotente con `outcome` e `reason`) e `DELETE` di `/v1/store-context/integration-orders`; solo gli ordini del proprio punto vendita, quelli scritti dai provider compresi; limite proprio di 300 scritture al minuto. Limiti dichiarati: nessuna ricezione dai provider, nessuna notifica, nessun WebSocket; il servizio di integrazione rimuove gli ordini ricevuti dopo circa 3 giorni. |
| 2026-12-09 | Prenotazioni dei tavoli (§4.17), passo PT2: `PUT`, `GET` e `DELETE` di `/v1/store-context/table-reservations`: prenotazione identificata da punto vendita della chiave e `timestampId` (adozione di quella del vecchio sistema con lo stesso `timestampId`, duplicati eliminati), corpo ad allowlist (`provider` e `reference` rifiutati), `201`/`200`/`204`, ripristino a pagine di 100 per `id`, limite proprio di 120 scritture al minuto, `409` `tableReservationConflict`. Limiti dichiarati: solo dati, nessuna e-mail, nessuna notifica, nessun provider, nessun websocket, nessuna regola dei 3 giorni, nessun tetto. |
| 2026-12-11 | Configurazione del punto vendita (§4.5): tre impostazioni nuove, nella stessa rappresentazione del backoffice: `payments.paymentDiscountAuto`, `payments.paymentTypes[].specificPayment` e `printing.ordering.notesFontSize`. |
| 2026-12-11 | Configurazione del gruppo (§4.3): `integrations` non contiene più `easyappear` (integrazione eliminata dal prodotto); restano sei voci (`yellgo`, `leggimenu`, `plateform`, `cooperto`, `qodeup`, `statmanager`). La configurazione del punto vendita (§4.5) non ha più `easyappear`. |
| 2026-12-16 | Libreria Dart `flood_store_sdk` 0.9.0: magazzino in sola lettura (§4.15), per decisione dell'utente: la merce si muove dai documenti che la cassa manda, i movimenti manuali si fanno dal backoffice. Nel §4.15: tipi `LP` e `DP`, valori di `origin`, campi del dettaglio del movimento. |
| 2026-12-16 | Libreria Dart `flood_store_sdk` 0.8.0: chiusure, turni di cassa e turni di lavoro (§4.14). Nel §4.14: chiavi di soli punti rifiutate; chiarito che sul turno aperto vale l'ultima scrittura arrivata (una richiesta alla volta per turno, dopo un esito incerto si rimanda il corpo più recente), quando un turno è chiuso e che `409 immutable` non si rimanda. Nel §5: dopo `409 reused` di una chiusura mai un nuovo `timestampId`. |
| 2026-12-16 | Libreria Dart `flood_store_sdk` 0.7.0: note di credito (§4.13), con la guida per la coda della cassa offline (sempre lo stesso `timestampId`, mai una chiave nuova dopo un esito incerto). Nel §4.13: `timestampId` di soli punti rifiutato, come per vendite e resi. |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.6.0: stato dei tavoli (§4.12) con la coda ordinata per punto vendita e il ripristino completo. Nel §4.12: scadenza di 20 secondi della scrittura di un conto e attesa di 30 secondi dopo un `PUT` dall'esito incerto. |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.5.0: vendite (§4.11) con la coda locale per la cassa offline. Nel §4.11: il dettaglio e le ricerche portano `invoice` (prima mancava, come promesso dal §4.13); la ripetizione di un reso o di un annullo è riconosciuta anche con un `If-Match` vecchio; `timestampId` fatti di soli punti rifiutati; corpo al più 1 MB; `serialNumber` mai da solo. |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.4.0: contatti, gruppi di contatti e carte fedeltà (§4.10). Nel §4.10 la rettifica dei punti di una carta semplice tiene la chiave in sospeso per 24 ore dopo una risposta persa, come le carte avanzate (prima, dopo un errore, la ripetizione poteva applicare i punti due volte). |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.3.0: catalogo (§4.9) con letture a pagine e incrementali, scritture con operatore, `Idempotency-Key` e `If-Match`. Nel §4.9 corretta la tabella delle scritture: duplicazione, cestino e ripristino restituiscono il prodotto con il suo `ETag`. |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.2.0: configurazione (§4.3–4.8) con `If-None-Match` e `304`, utenti a pagine; le credenziali delle risposte non compaiono mai nei messaggi della libreria. |
| 2026-12-15 | Libreria Dart `flood_store_sdk` 0.1.0 (`store-sdk/`): attivazione, contesto, eventi e stream con le regole del §4.18, ordini e prenotazioni. Prova di consegna: 1 000 ordini con processi del cloud uccisi a caso, 1 000 stampe, nessuna persa e nessuna doppia. |
| 2026-12-14 | Eventi del punto vendita (§4.18), passo OP1: `GET /v1/store-context/events`, `GET` e `PUT /v1/store-context/events/position`. Registro numerato senza buchi, conservato 14 giorni; per ora nessuna funzione produce eventi e non c'è lo stream. |
| 2026-12-14 | Avviso in tempo reale (§4.18), passo OP2: `GET /v1/store-context/events/stream` (SSE, senza dati), motivi di chiusura, regole di riconnessione, schema in Dart e prove di accettazione. |
| 2026-12-14 | Ordini delle API pubbliche (§4.16), passo OP3: `PUT …/integration-orders/{orderId}/status`, filtri `origin=public` e `open=true`, campi `origin`, `type`, `status`, `version`, `seats`, `addressDetails`, `lines`, importi in centesimi, `priceMismatch` ed `eta`. Su questi ordini `PUT` e `receipt` rispondono `409`, `DELETE` li annulla. Eventi `order.created` e `order.canceled` attivi (§4.18). |
| 2026-12-14 | Prenotazioni delle API pubbliche (§4.17), passo OP4: campi `cloudId` e `version` nel `PUT`, campi `origin`, `version` e `canceledBy` in lettura, `DELETE` che annulla senza eliminare. Eventi `tableReservation.created`, `.updated` e `.canceled` attivi (§4.18). |
| 2026-12-16 | Magazzino (§4.15), passo LT2: giacenza per lotto e matricola. Le route del negozio non accettano `lots`, `newLot` e `serials`; per i prodotti tracciati il carico a lotti e ogni movimento di prodotti con matricole sono `422` (`lotRequired`, `serialsRequired`), lo scarico consuma i lotti per scadenza; le righe dei movimenti del negozio non cambiano. |
| 2026-12-16 | Magazzino e vendite (§4.11, §4.15), passo LT3: le righe di vendita portano `lot` e `serials` (anche in lettura), il reso porta `serials` per riga; unico rifiuto `422` `products.N.serials` (`serialsRequired`, `serialQuantity`, `serialsNotInLine`); anomalie `lotUnknown`, `lotMissing`, `lotOverdrawn`; `lot` e `serials` si scartano per prodotti non tracciati e gruppi senza `stockTracking`. Nelle righe dei reso, `products[].serials` (sempre presente nelle letture). |
| 2026-12-16 | QR dei tavoli (§4.19), passo PG2: `GET /v1/store-context/table-qr` (modalità `off`, `static` con gli URL calcolati dal server, `dynamic` con `kid`, `secret` e `baseUrl`) e `POST …/table-qr/key`; regola di generazione del codice (HMAC-SHA256 a 16 byte, `base64url(0x01 ‖ kid ‖ tag)`), `billId` canonico del conto (§4.12), vettori di prova, obblighi di conservazione del segreto, eventi `tableQrKey.rotated` e `tableQr.tableRegenerated` (§4.18). |
| 2026-12-17 | Stato dei tavoli (§4.12), passo PG3: il conto salvato con `PUT` è leggibile dagli integratori di piattaforma (totale, righe, pagamenti, conto diviso); nessuna modifica alle chiamate; `floodCloud.rev` è interna. Elenco di ciò che il negozio deve mandare perché il conto sia leggibile. |
| 2026-12-17 | Catalogo (§4.9), passo LT6: tre letture per i gruppi con `warehouse` e `stockTracking` — `GET /v1/store-context/catalog/products/{productId}/lots` (lotti in ordine di consumo con scadenza, `expired`, barcode e giacenza per deposito del proprio punto vendita, più `unassigned`), `…/serials` (matricole in giacenza del proprio punto vendita) e `GET /v1/store-context/catalog/scan?code=` (stessa risoluzione GS1 del backoffice; `serialInStock` solo per il proprio punto vendita). Nessuna chiamata esistente cambia. |
| 2026-12-17 | Pagamenti dei tavoli (§4.20), passo PG5: `GET` e `PUT /v1/store-context/table-payments/capability` (capacità `tablePayments`, legata alla chiave, azzerata a ogni attivazione, ritirarla rilascia le trattenute vive), `GET /v1/store-context/table-payments?pending=true` (trattenute vive e confermati senza esito, a pagine di 100 con cursore), `GET …/table-payments/{id}` e `PUT …/{id}/outcome` (`applied` o `rejected` con `reason` `billClosed`, `billSplit`, `linesChanged`, `notApplicable`; `409` `outcomeAlreadySet` e `notConfirmed`). Gli eventi `tablePayment.held`, `confirmed` e `released` (§4.18) portano in `current` il pagamento. Regole del contratto per il negozio (`cloudPaymentId`, riga `000-tip`, prima lo stato del tavolo poi l'esito, mai un rifiuto per «tavolo occupato»); limite proprio di 120 scritture al minuto per chiave. Libreria Dart: passo PG6. |
| 2026-12-17 | Libreria Dart `flood_store_sdk` 0.11.0 (passo PG6): QR dei tavoli (§4.19) e pagamenti dei tavoli (§4.20). `client.tableQr` con `StoreTableQrKey` (codice e URL del QR variabile calcolati offline con la regola del §4.19, rifiuto di `tableId` non canonici, sottotavoli e `billId` non canonici, segreto solo in memoria); `client.tablePayments` (capacità, lettura, pendenti, esito) e gli eventi `tablePayment.*` con `tablePayment` e `tryTablePayment`. Nessuna modifica alle chiamate. |
| 2026-12-17 | QR dei tavoli (§4.19), passo PG7: il `secret` di `GET` e `POST /v1/store-context/table-qr` è ora la chiave dei **soli codici variabili** (`K_dyn`, derivata dal cloud), non più la chiave del punto vendita; il tag variabile è `HMAC(secret, enc("flood-table-qr", "1", "dynamic", kid, tableId, billId))[0..16)`. La cassa non può fare i codici fissi né i riferimenti dei conti. Cambia la regola e i codici variabili calcolati con la vecchia chiave non valgono più (nessun QR variabile era ancora in uso). Libreria Dart `flood_store_sdk` 0.12.0: usa il `secret` ricevuto così com'è. Vettori di prova aggiornati (`dynamicKey`). |
