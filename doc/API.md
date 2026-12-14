# Riferimento API

> Documento **mantenuto a ogni passo** (`GEMINI.md` §3): descrive **tutti** gli endpoint realizzati delle tre superfici. Regole di progettazione in `doc/API-Guidelines.md`, credenziali in `doc/Security-Model.md`.
> Gli endpoint della superficie pubblica sono descritti anche in `doc/Public-API.md`, la versione per gli integratori esterni.
> Il server MCP delle statistiche (`/mcp`, passi ST11–ST12) è la terza superficie pubblica ma **non è una API REST**: ha una sezione a parte ("Server MCP delle statistiche") e non compare in `doc/Public-API.md`. Dal passo ST13 ha anche un server di autorizzazione OAuth 2.1 (`/oauth` e `/.well-known/oauth-*`, sezione "Server di autorizzazione OAuth 2.1 dell'MCP"), pure fuori dalle regole REST (errori nel formato RFC 6749).

## Convenzioni comuni
- Envelope: `{ "data": ... }`, liste con `page`, errori `{ "error": { "code", "message", "details" } }`.
- Date ISO 8601 UTC, importi in centesimi interi, identificativi stringa.
- Codici d'errore: tabella in `doc/API-Guidelines.md` §5. Le route di un modulo che il gruppo non ha acceso rispondono `403 FEATURE_DISABLED` (qualunque sia il ruolo, PSA e D compresi), dopo il controllo del gruppo e del permesso.
- Ogni risposta porta `X-Request-Id`, generato dal server (un valore inviato dal client non viene riutilizzato).
- **Concorrenza ottimistica sulle aziende** (`ETag` forte e `If-Match`, `doc/API-Guidelines.md` §6): le risposte che portano un'azienda hanno `ETag: "<43 caratteri base64url>"` (la versione del documento memorizzato); ogni scrittura su un'azienda esistente richiede `If-Match` con quel valore, tra virgolette. Header mancante: `422` con `details: [{ "field": "If-Match", "issue": "required" }]`; non è un tag di questo server (elenco, tag debole `W/`, `*`): `422` con `issue: "format"`; versione non più corrente: `412 PRECONDITION_FAILED`.
- Ogni risposta è `Cache-Control: no-store`; `GET /v1/groups/{groupId}` e le liste compatte di riferimento (vedi "Liste") portano in più `ETag` (debole) e rispondono `304` a un `If-None-Match` corrispondente, per la copia in memoria del backoffice.
- Errori comuni a ogni percorso: `404 NOT_FOUND` (percorso inesistente), `405 METHOD_NOT_ALLOWED` con `Allow` (metodo non previsto), `400 BAD_REQUEST` (percorso o richiesta malformati). Sulle route con body: `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE` (limite di default 100 KB), `415 UNSUPPORTED_MEDIA_TYPE` (content type diverso da `application/json` UTF-8 o body compresso).

## Liste
Le collezioni paginate rispondono `200` con `{ "data": [ … ], "page": { "limit": 50, "next": "<cursore>" } }`; `next` è `null` all'ultima pagina.
- `limit`: intero 1–200, default 50.
- `cursor`: cursore **opaco**, massimo 2200 caratteri; si passa **così com'è** il valore di `page.next` della pagina precedente, senza interpretarlo né modificarlo. È valido solo con lo stesso `sort` con cui è stato emesso: un cursore non valido, alterato o di un altro ordinamento dà `422 VALIDATION_ERROR` con `details: [{ "field": "cursor", "issue": "format" }]`.
- `sort`: uno dei nomi ammessi dalla risorsa (allowlist), con prefisso `-` per l'ordine decrescente; ogni risorsa dichiara il proprio default. Un valore fuori elenco è `422` (`enum`).
- `q`: testo di ricerca, 1–64 caratteri (spazi ai bordi rimossi), cercato come testo letterale, senza distinzione tra maiuscole e minuscole, nei campi indicati dalla risorsa.
- Parametri sconosciuti o ripetuti sono `422`. Le query hanno un tempo massimo di 5 secondi.
- **Ordinamenti calcolati degli elenchi grandi** (vendite, documenti, movimenti di magazzino, chiusure, turni di cassa e di lavoro): un `sort` diverso dalla data indicizzata (`date`, `start`) rilegge a ogni pagina tutto l'insieme filtrato, quindi (1) se i filtri selezionano **più di 50 000** elementi la risposta è `422 VALIDATION_ERROR` con `details: [{ "field": "sort", "issue": "tooMany" }]` (restringere periodo, azienda o punto vendita, oppure ordinare per data: non si ordina mai una parte dell'insieme); (2) queste pagine contano in un limite proprio per utente, `computed-sort:user` (`RATE_LIMIT_COMPUTED_SORT_PER_USER`, default 30 al minuto, oltre ai limiti di `/v1`; `429 RATE_LIMITED` con `Retry-After`): una pagina senza `sort` o ordinata per data non conta.
- **`ETag` e `304` sulle liste compatte di riferimento** (usate dal backoffice come cache in memoria): `GET /v1/groups`, `GET /v1/groups/{groupId}/companies`, `GET /v1/groups/{groupId}/places` e le letture `GET /v1/groups/{groupId}/lookup/*` (`products`, `product-categories`, `customers`, `contact-groups`, `price-lists`). Queste risposte portano `ETag: W/"…"` (debole, SHA-256 dell'intero body, `data` e `page`) e `Cache-Control: no-store`; con `If-None-Match` contenente il tag (anche `*` o un elenco) la risposta è `304` **senza body**. Il tag è calcolato sulla risposta già filtrata per il chiamante: due utenti con perimetri diversi hanno tag diversi, e un'altra pagina (`limit`, `cursor`, `sort`, `q`, filtri) dà un altro tag. Il confronto avviene **dopo** autenticazione, gruppo, permesso e validazione: un `If-None-Match` non produce mai un `304` al posto di `401`, `403`, `404` o `422`. Le altre liste (utenti, dealer, servizi, registro attività, cataloghi del gruppo) non hanno `ETag`.

## Endpoint di servizio
Fuori dalle superfici API, per le sonde di GKE.

### GET /health/live
- **Autenticazione e permesso:** anonimo (sonda di liveness dell'orchestratore)
- **Risposta:** `200`
  ```json
  { "data": { "status": "ok" } }
  ```

### GET /health/ready
- **Autenticazione e permesso:** anonimo (sonda di readiness dell'orchestratore)
- **Risposta:** `200` `{ "data": { "status": "ok" } }` se il servizio può ricevere traffico
- **Errori:** `503 SERVICE_UNAVAILABLE` durante l'arresto o se un controllo di prontezza fallisce (database non raggiungibile entro 2 s), senza dettagli
  ```json
  { "error": { "code": "SERVICE_UNAVAILABLE", "message": "Service unavailable" } }
  ```

## Formato di ogni endpoint
```markdown
### <METODO> <percorso>
- **Superficie:** backoffice | pubblica (la superficie `/store/v1` è eliminata, D-23)
- **Autenticazione e permesso:** es. Bearer backoffice, `products:read` — oppure anonimo (motivo)
- **Ruoli:** chi può chiamarlo e con quale perimetro
- **Parametri di percorso / query:** nome, tipo, obbligatorio, vincoli
- **Body:** schema con tipi e vincoli
- **Header particolari:** `Idempotency-Key`, `If-Match`…
- **Risposta:** codice e esempio
- **Errori:** codici possibili e quando
```

## Superficie backoffice — `/v1`

> **Flusso di sessione.** Il login restituisce una coppia di token opachi: l'**access token** (`fc_at_…`, valido 15 minuti) va inviato in `Authorization: DPoP fc_at_…` (mai `Bearer`, vedi la nota «Prova di possesso») e il client lo tiene **solo in memoria**; il **refresh token** (`fc_rt_…`) viaggia nel body, non in un cookie, e il client lo conserva in `sessionStorage`. Il client rinnova la coppia **solo quando riceve `401 TOKEN_EXPIRED`**, con **un'unica richiesta di refresh condivisa** tra le chiamate concorrenti, e poi ripete la chiamata originale; ogni altro `401` (`UNAUTHENTICATED`) porta al login. Ogni refresh **ruota** il refresh token: quello precedente non vale più. Un nuovo tentativo con il token appena sostituito, entro **30 secondi** dalla rotazione (risposta persa per la rete), è rifiutato con `401 UNAUTHENTICATED` ma **non** termina la sessione e la coppia già emessa resta valida; un riuso fuori da quella finestra, o di un token più vecchio, fa revocare l'intera sessione. Il logout revoca la sessione corrente (`/auth/logout`) o tutte quelle dell'utente (`/auth/logout-all`). Le scadenze non superano mai la durata massima della sessione.
> **Password provvisoria.** Quando un amministratore crea l'utente o ne reimposta la password, il login risponde con `passwordChangeRequired: true` (come `GET /v1/me`). Finché la password non è cambiata, tutte le route con Bearer rispondono `403 PASSWORD_CHANGE_REQUIRED`, **tranne** `GET /v1/me`, `PUT /v1/me/password`, `POST /v1/auth/logout`, `POST /v1/auth/logout-all` e `POST /v1/client-errors`. Il client porta l'utente alla schermata di cambio password; dopo il cambio la sessione corrente resta valida e il flag torna `false`.
> Le risposte che contengono token non sono mai compresse.
> **Uso prolungato di `/v1` (per utente autenticato):** oltre al limite al minuto (`RATE_LIMIT_API_PER_USER`, 300), `/v1` ha un limite **orario** (`RATE_LIMIT_API_PER_USER_HOUR`, 2 000) e uno **giornaliero UTC** (`RATE_LIMIT_API_PER_USER_DAY`, 10 000), contati per id utente su ogni route `user` (non per la chiave di negozio, non per le route anonime, login e refresh). La modalità (`report` o `enforce`) si imposta dal backoffice (`sustainedLimits` in `GET/PUT /v1/settings/security-policy`, solo PSA): se il PSA non ha salvato nulla vale la variabile `RATE_LIMIT_API_SUSTAINED_MODE`; le soglie restano nelle variabili d'ambiente. Con `report` (default) il superamento **non** blocca: si registra una volta per utente e finestra l'evento di sicurezza `rateLimit.sustainedExceeded` (metadati `bucket`, `window` `hour`/`day`, `limit`, `mode`). Con `enforce` oltre soglia la risposta è `429 RATE_LIMITED` con `Retry-After` fino alla fine della finestra (il giorno se sono superate entrambe) e gli header `RateLimit-*` della finestra più vicina al limite. **PSA e D non sono mai bloccati** da questi due limiti, nemmeno con `enforce`: sono solo segnalati. Non sono mai rifiutate neppure `POST /v1/auth/logout`, `POST /v1/auth/logout-all`, `PUT /v1/me/password`, `PUT /v1/me/pin` e `DELETE /v1/me/sessions/{sessionId}` (contano, ma si possono sempre chiamare). Contano anche le richieste che la route poi rifiuta (`403`, `404`, `422`) e le `HEAD`, mai i preflight CORS. La finestra è fissa. Vincolo di configurazione: limite al minuto ≤ orario ≤ giornaliero. Chi ha bisogno di volumi alti dovrebbe usare le API pubbliche (`/public/v1`).
>
> **Segnale «richiesta non da browser».** Le richieste con le credenziali di un utente (le route `user` di `/v1`, e il login e il refresh riusciti) devono arrivare da un browser: se mancano `Origin` o ha un valore non ammesso (`CORS_ALLOWED_ORIGINS`), o le intestazioni `Sec-Fetch-*` sono incoerenti, si registra al più una volta al giorno per utente e motivo l'evento di sicurezza `request.nonBrowser` (motivo `noOrigin`/`foreignOrigin`/`inconsistentFetchMetadata`, dove è stato visto `login`/`refresh`/`api`, `User-Agent` ripulito). È **solo una segnalazione, falsificabile** (uno script può mandare le stesse intestazioni): **non blocca**, salvo che il PSA abbia impostato `nonBrowserRequests: "block"` (`GET/PUT /v1/settings/security-policy`: `403 BROWSER_REQUIRED`, mai per un PSA né per le route di revoca e credenziali), e non cambia mai la risposta se non con quel blocco. Non vale per `/public/v1`, la chiave di negozio, lo scambio del codice di attivazione, le route anonime né per un login o un refresh falliti. Si spegne (blocco compreso) con `REQUEST_ORIGIN_SIGNAL=off`. Un browser che non manda `Sec-Fetch-*` ma manda un `Origin` valido non è segnalato.
>
> **Header comuni:** dove è applicato un rate limit la risposta porta `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` (secondi alla riapertura della finestra); oltre il limite `429 RATE_LIMITED` aggiunge `Retry-After` (secondi).
> **Server di punto vendita.** L'app del negozio chiama le stesse route con una **chiave di negozio** (`Authorization: Bearer fc_sk_…`, sezione "Chiave di negozio" più sotto), ma solo quelle che la ammettono (oggi `GET /v1/store-context`, le tre di configurazione completa `GET /v1/store-context/group|company|place` e `GET /v1/store-context/countries` e `GET /v1/store-context/users`, le **quattordici del catalogo** `…/store-context/catalog/…` (sezione "Catalogo per il server di punto vendita") e le **tredici di contatti, gruppi di contatti e carte fedeltà** `…/store-context/contacts|contact-groups|fidelity-cards` (sezione "Contatti, gruppi di contatti e carte fedeltà per il server di punto vendita"); il punto vendita si legge **solo** da `GET /v1/store-context/place`, il dettaglio `GET /v1/groups/{groupId}/places/{placeId}` non è aperto al negozio): ogni altra route risponde `403 FORBIDDEN` a una chiave di negozio. Una chiave valida con un punto vendita non operativo riceve `403 STORE_DISABLED`.
> **Prova di possesso (DPoP, RFC 9449, D-33).** Ogni sessione è legata a una chiave ECDSA P-256 del browser. Il login, il refresh e **ogni** route utente di `/v1` (logout, cambio password e PIN compresi) richiedono l'header `DPoP`: un JWS compatto ES256 di al massimo 2 KB, un solo header.
> - **Header JOSE:** solo `typ: "dpop+jwt"`, `alg: "ES256"` e `jwk` con i soli `kty: "EC"`, `crv: "P-256"`, `x`, `y` (mai la parte privata). Firma IEEE P1363 (r‖s, 64 byte), come la produce WebCrypto.
> - **Claim:** `htm` (metodo della richiesta), `htu` (URL pubblico dell'API più il percorso, senza query né frammento: es. `https://api.example.test/api/v1/me`), `iat` (secondi interi, entro ±60 s dall'ora del server), `jti` (16–64 caratteri base64url, casuale); `ath` = base64url(SHA-256(access token)) sulle route utente; `rth` = base64url(SHA-256(refresh token)) sul refresh; né `ath` né `rth` al login. Nessun altro claim (anche `nonce` è rifiutato).
> - **Legame:** al login il server lega la sessione alla chiave della prova; ogni richiesta e ogni refresh successivi devono essere firmati dalla stessa chiave. Un token valido presentato con la prova di un'altra chiave **revoca l'intera sessione** (`401 UNAUTHENTICATED`). Una sessione creata prima di D-33 è revocata al primo uso.
> - **Orologio:** il client calcola lo scarto dall'header `Date` delle risposte (esposto via CORS) e lo applica a `iat`; a `INVALID_DPOP_PROOF` si riallinea e ripete una sola volta.
>
> **Errori delle route utente:** `401 UNAUTHENTICATED` (`Authorization` assente o non `DPoP`, token malformato, sconosciuto o revocato, chiave diversa da quella della sessione), `401 INVALID_DPOP_PROOF` (prova assente o non valida; risposta con `WWW-Authenticate: DPoP algs="ES256"`, messaggio fisso, nessun dettaglio sul controllo fallito; ha la precedenza su `TOKEN_EXPIRED`), `401 TOKEN_EXPIRED` (access token scaduto con prova valida: il client esegue il refresh), `403 FORBIDDEN` (permesso mancante).
> ```json
> { "error": { "code": "INVALID_DPOP_PROOF", "message": "Invalid proof of possession" } }
> ```

### POST /v1/auth/login
- **Superficie:** backoffice
- **Autenticazione e permesso:** anonimo (è la route che ottiene le credenziali per le altre)
- **Body** (`application/json`, massimo 4 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `username` | stringa | sì | 1–1024 caratteri, usato esattamente come inviato (nessun trim) |
  | `password` | stringa | sì | 1–1024 caratteri, usata esattamente come inviata |
- **Header obbligatorio:** `DPoP` con una prova senza `ath` né `rth`, verificata **prima** delle credenziali (la chiave della prova viene legata alla sessione)
- **Header particolari:** `RateLimit-*` (limiti per IP e per username)
- **Risposta:** `200` (`passwordChangeRequired` è `true` se l'utente ha una password provvisoria da cambiare; solo il login lo restituisce, non il refresh)
  ```json
  {
    "data": {
      "accessToken": "fc_at_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "accessTokenExpiresAt": "2026-11-04T09:15:00.000Z",
      "refreshToken": "fc_rt_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "refreshTokenExpiresAt": "2026-11-11T09:00:00.000Z",
      "sessionId": "665f1c2e9b1d4a0012ab34cd",
      "passwordChangeRequired": false
    }
  }
  ```
- **Errori:**
  - `401 INVALID_CREDENTIALS`: credenziali errate **oppure** account non ammesso (utente sconosciuto, bloccato per tentativi falliti, disabilitato o nel cestino, ruolo non abilitato, gruppo sospeso o nel cestino, campi vuoti o oltre 1024 caratteri). La risposta è **identica** per ogni caso:
    ```json
    { "error": { "code": "INVALID_CREDENTIALS", "message": "Invalid credentials" } }
    ```
  - `401 INVALID_DPOP_PROOF`: prova assente o non valida (le credenziali non vengono nemmeno verificate)
  - `422 VALIDATION_ERROR` (campo mancante, di tipo errato o proprietà sconosciuta), `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`
  - `429 RATE_LIMITED` con `Retry-After`

### POST /v1/auth/refresh
- **Superficie:** backoffice
- **Autenticazione e permesso:** anonimo (il refresh token è la credenziale)
- **Body** (`application/json`, massimo 4 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `refreshToken` | stringa | sì | massimo 256 caratteri; il formato è verificato dal server |
- **Header obbligatorio:** `DPoP` firmato dalla chiave della sessione, con `rth` del refresh token inviato
- **Header particolari:** `RateLimit-*` (limite per IP)
- **Risposta:** `200`, stessa forma del login (nuova coppia di token; il refresh token precedente non vale più)
  ```json
  {
    "data": {
      "accessToken": "fc_at_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "accessTokenExpiresAt": "2026-11-04T09:30:00.000Z",
      "refreshToken": "fc_rt_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      "refreshTokenExpiresAt": "2026-11-11T09:15:00.000Z",
      "sessionId": "665f1c2e9b1d4a0012ab34cd"
    }
  }
  ```
- **Errori:**
  - `401 INVALID_DPOP_PROOF`: prova assente o non valida; il refresh token non viene consumato
  - `401 UNAUTHENTICATED`: token malformato, sconosciuto, scaduto o revocato; sessione oltre la durata massima; utente o gruppo non più ammessi (la sessione viene revocata); token già ruotato (vedi la nota sul flusso); prova di una chiave diversa da quella della sessione (la sessione viene revocata, anche entro i 30 secondi di tolleranza)
  - `422 VALIDATION_ERROR`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`
  - `429 RATE_LIMITED` con `Retry-After`

### POST /v1/auth/logout
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `sessions:revoke`
- **Ruoli:** ogni utente autenticato, sulla propria sessione
- **Body:** nessuno
- **Risposta:** `204` senza body; revoca la sessione corrente (idempotente)
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`

### POST /v1/auth/logout-all
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `sessions:revoke`
- **Ruoli:** ogni utente autenticato, sulle proprie sessioni
- **Body:** nessuno
- **Risposta:** `204` senza body; revoca **tutte** le sessioni dell'utente, compresa la corrente
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`

### GET /v1/me
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `profile:read` (ammessa anche con la password provvisoria da cambiare)
- **Ruoli:** ogni utente autenticato, sul proprio profilo
- **Risposta:** `200` con il profilo. `permissions` è l'elenco dei permessi effettivi (`risorsa:azione`, ordinati alfabeticamente), calcolato dal server a ogni richiesta. `scope` riassume il perimetro dati; `scope.kind` è uno tra `platform`, `dealer` (con `groups` e `groupIds`, al massimo 100 id), `group` (con `groupId`), `companies` (con `groupId`, `companies`, `places`), `places` (con `groupId`, `places`), `none`. `dealer` (`id` e `businessName`) è presente per gli utenti `D` ed è `null` per gli altri ruoli (e per un `D` senza anagrafica). `passwordChangeRequired` è `true` finché l'utente ha una password provvisoria da cambiare (route sempre ammessa, vedi la nota sul flusso). `group` (`id` e `name`) è `null` per i ruoli senza gruppo; `groupFeatures` (le 15 feature del gruppo, ciascuna `true`/`false`) è presente per SA, CA e PA ed è `null` per PSA e D, che le leggono dal gruppo in cui lavorano (`GET /v1/groups/{groupId}`); `firstName`, `lastName`, `email`, `phone`, `description`, `createdAt`, `updatedAt` possono essere `null`. Il profilo porta anche i dati propri dell'utente descritti in "Gestione utenti": `avatar` (data URL o `null`), `hasAvatar`, `pinSet` (il PIN non è mai restituito), `serviceIds`, `pos` e `shiftTime`; `permissions` resta l'elenco dei permessi effettivi (la matrice per modulo è nelle route di gestione degli utenti).
  ```json
  {
    "data": {
      "id": "665f1c2e9b1d4a0012ab34ce",
      "username": "mario.rossi",
      "firstName": "Mario",
      "lastName": "Rossi",
      "email": "mario.rossi@example.com",
      "phone": "+39 02 1234567",
      "role": "CA",
      "groupId": "665f1c2e9b1d4a0012ab34a1",
      "dealerId": null,
      "companyIds": ["665f1c2e9b1d4a0012ab34b2"],
      "placeIds": ["665f1c2e9b1d4a0012ab34b3", "665f1c2e9b1d4a0012ab34b4"],
      "status": "active",
      "trashed": false,
      "language": "it",
      "theme": "system",
      "hiddenInStats": false,
      "pinOnlyLogin": false,
      "description": null,
      "avatar": null,
      "hasAvatar": false,
      "pinSet": true,
      "serviceIds": [],
      "pos": { "enabled": true, "grants": { "discount": true, "…": "gli altri flag e i dispositivi, come in Gestione utenti" }, "options": { "side": "dx", "…": "le altre preferenze" } },
      "shiftTime": { "enabled": false, "weeks": [], "specialDays": [] },
      "permissions": ["companies:read", "places:read", "places:update", "profile:read", "profile:update", "sessions:revoke", "users:read"],
      "canManagePermissions": false,
      "passwordChangeRequired": false,
      "dealer": null,
      "scope": { "kind": "companies", "groupId": "665f1c2e9b1d4a0012ab34a1", "companies": 1, "places": 2 },
      "group": { "id": "665f1c2e9b1d4a0012ab34a1", "name": "Gruppo Esempio" },
      "groupFeatures": { "cash": true, "rooms": true, "ordering": false, "warehouse": true, "tobaccosGamesMonopoly": false, "productsVariants": true, "services": false, "appointments": false, "customersApp": false, "media": false, "email": false, "scales": false, "delivery": false, "autoDepartments": false, "advancedProducts": false },
      "createdAt": "2025-03-10T08:30:00.000Z",
      "updatedAt": "2026-10-01T12:00:00.000Z"
    }
  }
  ```
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `404 NOT_FOUND` (utente scomparso dopo l'autenticazione)

### PATCH /v1/me
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `profile:update`
- **Ruoli:** ogni utente autenticato, sul proprio profilo
- **Body** (`application/json`, massimo 512 KB perché può portare l'avatar, JSON Merge Patch; almeno un campo; ogni altra proprietà, come `role`, `groupId`, `permissions`, `status` o `pin`, è respinta come sconosciuta; il PIN ha la sua route):
  | Campo | Tipo | Vincoli |
  |---|---|---|
  | `firstName` | stringa o `null` | 1–100 caratteri dopo il trim, senza caratteri di controllo né override bidirezionali; `null` azzera |
  | `lastName` | stringa o `null` | come `firstName` |
  | `email` | stringa o `null` | indirizzo di sintassi ordinaria (ASCII, un solo `@`, dominio con punto), massimo 254 caratteri, salvato in minuscolo; `null` azzera |
  | `phone` | stringa o `null` | cifre, spazi, `+`, `-`, `(`, `)` con almeno una cifra, massimo 32 caratteri; `null` azzera |
  | `language` | stringa | `it` (unico valore supportato) |
  | `theme` | stringa | tema colori del backoffice: `light`, `dark` o `system` (segue il sistema operativo); altro valore: `422` sul campo `theme`. Salvato in `settings.theme`; se manca o non è valido nel documento, `GET /v1/me` restituisce `system`. Lo cambia solo l'utente stesso; stesse regole e stesso evento di registro della lingua |
  | `avatar` | stringa o `null` | data URL di un'immagine PNG, JPEG o WebP, al massimo 200 KB di dati; `null` la rimuove. Stesse regole di "Gestione utenti" |
  | `pos.options` | oggetto | le preferenze di interfaccia della cassa (stesse chiavi e valori di `pos.options` in "Gestione utenti", **senza** `priceLists` e `defaultPriceListId`, che si cambiano dalla scheda dell'utente). `pos.enabled` e `pos.grants` non sono ammessi: sono permessi |
  Un campo assente non viene modificato.
  ```json
  { "firstName": "Mario", "phone": null, "language": "it", "pos": { "options": { "side": "sx", "darkMode": true } } }
  ```
- **Risposta:** `200` con il profilo aggiornato, stessa forma di `GET /v1/me`
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422 VALIDATION_ERROR`:
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "email", "issue": "format" }, { "field": "role", "issue": "unknown" }] } }
  ```
  Un body vuoto (`{}`) dà `details: [{ "field": "(body)", "issue": "required" }]`. Un'immagine non valida dà `avatar`/`format` (tipo non ammesso, base64 non valido o contenuto che non corrisponde al tipo dichiarato) o `avatar`/`maximum` (oltre 200 KB); un `favoritesId` che non è tra i preferiti del gruppo dà `pos.options.favoritesId`/`incorrect`.

### PUT /v1/me/password
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `profile:update` (ammessa anche con la password provvisoria da cambiare: è la route che la sostituisce)
- **Ruoli:** ogni utente autenticato, sulla propria password
- **Body** (`application/json`, massimo 8 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `currentPassword` | stringa | sì | 1–1024 caratteri, usata esattamente come inviata |
  | `newPassword` | stringa | sì | massimo 1024 caratteri nella richiesta; la policy richiede 12–128 caratteri, diversa dallo username e dalla password attuale |
- **Header particolari:** `RateLimit-*` (limite per utente)
- **Risposta:** `204` senza body. Se la password era provvisoria, non lo è più (`passwordChangeRequired` torna `false`). Tutte le **altre** sessioni dell'utente vengono revocate; quella corrente resta valida.
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `429 RATE_LIMITED` con `Retry-After`, `422 VALIDATION_ERROR`:
  - password attuale errata:
    ```json
    { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "currentPassword", "issue": "incorrect" }] } }
    ```
  - nuova password fuori policy (uno o più `issue` su `newPassword`: `tooShort`, `tooLong`, `sameAsUsername`, `invalidCharacters`; `reused` se è uguale alla password attuale):
    ```json
    { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "newPassword", "issue": "tooShort" }] } }
    ```

### PUT /v1/me/pin
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `profile:update`
- **Ruoli:** ogni utente autenticato, sul proprio PIN
- **Body** (`application/json`, massimo 8 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `currentPassword` | stringa | sì | 1–1024 caratteri, usata esattamente come inviata |
  | `pin` | stringa o `null` | sì | da 3 a 6 cifre; `null` rimuove il PIN |
  ```json
  { "currentPassword": "<password attuale>", "pin": "4821" }
  ```
- **Header particolari:** `RateLimit-*` (stesso limite per utente del cambio password)
- **Risposta:** `204` senza body. Il PIN non è mai restituito (nel profilo e negli utenti c'è solo `pinSet`) né registrato. Il PIN non è una credenziale di sessione: nessuna sessione viene chiusa.
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `404 NOT_FOUND`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `429 RATE_LIMITED` con `Retry-After`, `422 VALIDATION_ERROR` (`currentPassword`/`incorrect` se la password è errata, ed è registrato `auth.passwordCheckFailed`; `pin`/`minLength`, `maxLength` o `pattern` se non sono da 3 a 6 cifre)

### GET /v1/me/sessions
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `profile:read`
- **Ruoli:** ogni utente autenticato, sulle proprie sessioni
- **Risposta:** `200` con l'elenco delle sessioni **attive** dell'utente (senza paginazione e senza token); `current` indica la sessione della richiesta.
  ```json
  {
    "data": [
      {
        "id": "665f1c2e9b1d4a0012ab34cd",
        "createdAt": "2026-11-04T09:00:00.000Z",
        "lastUsedAt": "2026-11-04T09:12:30.000Z",
        "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        "ip": "203.0.113.10",
        "current": true
      },
      {
        "id": "665f1c2e9b1d4a0012ab34d0",
        "createdAt": "2026-11-02T15:40:00.000Z",
        "lastUsedAt": "2026-11-03T08:05:10.000Z",
        "userAgent": null,
        "ip": null,
        "current": false
      }
    ]
  }
  ```
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`

### DELETE /v1/me/sessions/{sessionId}
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `sessions:revoke`
- **Ruoli:** ogni utente autenticato, sulle proprie sessioni
- **Parametri di percorso:** `sessionId` (stringa di 24 caratteri esadecimali, obbligatorio), l'`id` di una sessione di `GET /v1/me/sessions`
- **Risposta:** `204` senza body; la sessione è revocata
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `404 NOT_FOUND` (sessione inesistente, di un altro utente o già revocata), `422 VALIDATION_ERROR` (`sessionId` non valido):
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "sessionId", "issue": "format" }] } }
  ```

## Token MCP personali (`/v1/me/mcp-tokens`, passo ST12)

I token personali con cui un utente **SA** collega un client AI al server MCP delle statistiche (sezione "Server MCP delle statistiche"). Sono route `user` della superficie `/v1`, quindi con `Authorization: DPoP` e prova DPoP come ogni route utente e con il controllo delle richieste che non sembrano di un browser (`nonBrowserRequests`); non sono aperte alla chiave di negozio né alle API pubbliche. Ogni risposta è `Cache-Control: no-store`. Decisioni e sicurezza in `doc/Security-Model.md` §11-ter; dati in `doc/Data-Model.md` (`mcpTokens`).

Rappresentazione di un token (mai il segreto né l'hash, tranne il campo `token` alla creazione):
| Campo | Tipo | Significato |
|---|---|---|
| `id` | stringa | identificativo del token |
| `name` | stringa | nome scelto alla creazione (1–60 caratteri) |
| `prefix` | stringa | `fc_mcp_` e 4 caratteri del segreto, per riconoscerlo |
| `createdAt`, `expiresAt` | ISO 8601 UTC | creazione e scadenza |
| `lastUsedAt` | ISO 8601 UTC o `null` | ultimo uso (aggiornato al più una volta al minuto); `null` se mai usato |
| `customerTrends` | booleano | `true` se il token ha lo scopo `mcp:customer-trends` (lo strumento `customer_trends`, andamenti aggregati dei clienti); `false` per ogni token fatto senza e per quelli fatti prima del passo ST23c |

### GET /v1/me/mcp-tokens
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `profile:read`; **sempre ammessa al proprietario**, qualunque siano il suo ruolo, i suoi permessi e l'interruttore della politica (così un token si vede e si revoca sempre).
- **Risposta `200`:** `{ "data": [ <token>… ] }`: i soli token **vivi** (non revocati, non scaduti) dell'utente, dal più recente, **al più 10**; nessuna paginazione.
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab3601", "name": "Claude Code", "prefix": "fc_mcp_Xk3p", "createdAt": "2026-12-01T09:00:00.000Z", "expiresAt": "2026-12-31T09:00:00.000Z", "lastUsedAt": null, "customerTrends": false } ] }
  ```
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 BROWSER_REQUIRED` (con il blocco acceso).

### POST /v1/me/mcp-tokens
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `stats:read`. **Solo il ruolo SA** e **solo con l'interruttore `mcpTokens` della politica di sicurezza acceso** (`PUT /v1/settings/security-policy`, solo PSA, spento per impostazione predefinita).
- **Body** (`application/json`, massimo 2 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `name` | stringa | sì | 1–60 caratteri, spazi ai bordi rimossi, senza caratteri di controllo |
  | `expiresInDays` | intero | no | `7`, `30` o `90`; predefinito `30` |
  | `password` | stringa | sì | la password **attuale** dell'utente, 1–1024 caratteri, usata esattamente come inviata |
  | `customerTrends` | booleano | no | scelta **esplicita** dello scopo `mcp:customer-trends` (passo ST23c): assente o `false` il token non lo ha e non lo prende mai in seguito; `true` richiede il permesso di lettura della sezione clienti (CRM) dell'utente, altrimenti `422` |
  ```json
  { "name": "Claude Code", "expiresInDays": 30, "password": "<password attuale>", "customerTrends": false }
  ```
- **Limiti:** al più **10 creazioni all'ora** per utente e la soglia dei tentativi del login per utente (contatore a parte), entrambi controllati **prima** di leggere il corpo (`429 RATE_LIMITED` con `Retry-After`); al più **10 token vivi** per utente (l'undicesimo è `409`). Nessuna `Idempotency-Key`.
- **Risposta `201`:** il token con in più il campo **`token`**, il segreto `fc_mcp_…` (43 caratteri dopo il prefisso), **mostrato questa sola volta**: non si può rileggere. Nessuna intestazione `Location`.
  ```json
  { "data": { "id": "665f1c2e9b1d4a0012ab3601", "name": "Claude Code", "prefix": "fc_mcp_Xk3p", "createdAt": "2026-12-01T09:00:00.000Z", "expiresAt": "2026-12-31T09:00:00.000Z", "lastUsedAt": null, "customerTrends": false, "token": "fc_mcp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" } }
  ```
- **Errori:** `401`, `403 FORBIDDEN` (**lo stesso errore e lo stesso messaggio fisso** per ruolo diverso da SA e per password errata; la password errata è registrata come `auth.passwordCheckFailed`), `403 FEATURE_DISABLED` (interruttore spento, messaggio `MCP tokens are not enabled on this platform`), `403 BROWSER_REQUIRED`, `409 CONFLICT` (già 10 token vivi: revocarne uno), `413`, `415`, `422 VALIDATION_ERROR` (`name`, `expiresInDays` `enum`, `password`, `customerTrends` `notAllowed` senza il permesso dei clienti, proprietà sconosciute), `429 RATE_LIMITED`, `400 MALFORMED_JSON`.
- **Evento:** `mcp.tokenCreated` (categoria `security`; metadati `name`, `expiresInDays`, `keyHint`, `customerTrends`: mai il token).

### DELETE /v1/me/mcp-tokens/{tokenId}
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `profile:read`; **sempre ammessa al proprietario** (anche con l'interruttore spento o se non è più SA). Esente dai limiti orario e giornaliero.
- **Parametri di percorso:** `tokenId` (24 caratteri esadecimali).
- **Risposta:** `204` senza body; il token è revocato e smette subito di funzionare.
- **Errori:** `401`, `403`, `404 NOT_FOUND` (inesistente, **di un altro utente**, già revocato o scaduto: la stessa risposta), `422 VALIDATION_ERROR` (`tokenId` non valido).
- **Evento:** `mcp.tokenRevoked`. Un token si revoca da solo, con l'evento `mcp.tokensRevoked` (`reason`, `count`), quando cambia la password dell'utente (propria o reimpostata), il suo ruolo, perimetro, stato o permessi, quando va nel cestino, con «Esci da tutti i dispositivi» e con la sospensione o il cestino del gruppo; il cambio del PIN non lo tocca. Nessun amministratore elenca o revoca i token altrui.

## Collegamenti OAuth dell'MCP (`/v1/me/mcp-oauth-grants` e `/v1/oauth/consent`, passo ST13)

Le app (Claude) che un utente **SA** ha autorizzato a leggere le statistiche del suo gruppo con OAuth 2.1 (sezione "Server di autorizzazione OAuth 2.1 dell'MCP"). Sono route `user` della superficie `/v1`, quindi con `Authorization: DPoP` e prova DPoP come ogni route utente e con il controllo delle richieste che non sembrano di un browser; **non sono aperte** alla chiave di negozio né alle API pubbliche. Ogni risposta è `Cache-Control: no-store`. Decisioni e sicurezza in `doc/Security-Model.md` §11-ter.7; dati in `doc/Data-Model.md` (`mcpOAuthClients`, `mcpOAuthRequests`, `mcpOAuthGrants`). Le route esistono solo se OAuth è configurato (`BACKOFFICE_PUBLIC_URL`) per il consenso; l'elenco e la revoca dei collegamenti sono sempre montati.

Rappresentazione di un collegamento (mai un token, un codice o un hash):
| Campo | Tipo | Significato |
|---|---|---|
| `id` | stringa | identificativo del collegamento |
| `clientName` | stringa | il nome che l'app ha **dichiarato** alla registrazione (ripulito, al più 100 caratteri): **non verificato** da Flood |
| `redirect` | oggetto | dove tornano le risposte dell'autorizzazione: `{ "kind": "web" \| "local", "host": "claude.ai" }` (`web` per un sito, `local` per un programma sul computer dell'utente: `host` è `127.0.0.1`, `[::1]` o `localhost`) |
| `createdAt` | ISO 8601 UTC | approvazione del consenso |
| `lastUsedAt` | ISO 8601 UTC o `null` | ultimo uso (al più una volta al minuto); `null` se mai usato |
| `expiresAt` | ISO 8601 UTC | **fine assoluta** del collegamento (approvazione più 30 giorni), qualunque sia l'uso |
| `customerTrends` | booleano | `true` se il collegamento ha lo scopo `mcp:customer-trends` (scelto dall'utente al consenso, passo ST23c) |

### GET /v1/me/mcp-oauth-grants
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `profile:read`; **sempre ammessa al proprietario**, qualunque siano il suo ruolo, i suoi permessi e l'interruttore «Accesso MCP» (un collegamento si vede e si revoca sempre).
- **Risposta `200`:** `{ "data": [ <collegamento>… ] }`: i soli collegamenti **vivi** (non revocati, non scaduti, codice scambiato) dell'utente, dal più recente, **al più 10**; nessuna paginazione.
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab3701", "clientName": "Claude", "redirect": { "kind": "web", "host": "claude.ai" }, "createdAt": "2026-12-01T09:00:00.000Z", "lastUsedAt": "2026-12-01T09:30:00.000Z", "expiresAt": "2026-12-31T09:00:00.000Z", "customerTrends": false } ] }
  ```
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 BROWSER_REQUIRED` (con il blocco acceso).

### DELETE /v1/me/mcp-oauth-grants/{grantId}
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `profile:read`; **sempre ammessa al proprietario**. Esente dai limiti orario e giornaliero.
- **Parametri di percorso:** `grantId` (24 caratteri esadecimali).
- **Risposta:** `204` senza body; l'access token e il refresh token del collegamento smettono subito di funzionare.
- **Errori:** `401`, `403`, `404 NOT_FOUND` (inesistente, **di un altro utente**, già revocato o scaduto: la stessa risposta), `422 VALIDATION_ERROR` (`grantId` non valido).
- **Evento:** `mcp.oauthGrantRevoked` (`reason: revokedByOwner`, `clientName`). Un collegamento si revoca anche da solo, con gli stessi eventi e nelle stesse transazioni dei token personali (`mcp.tokensRevoked`: password, ruolo, perimetro, stato, permessi, cestino, «Esci da tutti i dispositivi», sospensione o cestino del gruppo), dal client (`POST /oauth/revoke`) e per riuso di un codice o di un refresh token.

### GET /v1/oauth/consent/{request}
Cosa mostra la pagina di consenso del backoffice (`/oauth/consent`) per una richiesta di autorizzazione in attesa.
- **Autenticazione e permesso:** Bearer backoffice (DPoP), `stats:read`; **solo SA** (altro ruolo `403 FORBIDDEN`), **solo con l'interruttore `mcpTokens` acceso** (`403 FEATURE_DISABLED`, messaggio `MCP access is not enabled on this platform`). Con una password provvisoria da cambiare: `403 PASSWORD_CHANGE_REQUIRED` come ogni route.
- **Parametri di percorso:** `request` (l'identificativo `fc_mrq_…` ricevuto nel **frammento** dell'indirizzo della pagina; **mai** in una query). Il percorso è **mascherato** nel registro degli accessi.
- **Risposta `200`:** `Cache-Control: no-store`.
  ```json
  { "data": { "clientName": "Claude", "redirect": { "kind": "web", "host": "claude.ai" }, "scope": "mcp:stats", "customerTrendsRequested": false, "customerTrendsAvailable": true, "grantDays": 30, "startedAt": "2026-12-01T09:00:00.000Z", "expiresAt": "2026-12-01T09:10:00.000Z" } }
  ```
  `customerTrendsRequested` dice se il client ha chiesto anche lo scopo `mcp:customer-trends`; `customerTrendsAvailable` se l'utente può darlo (ha il permesso di lettura della sezione clienti). La pagina lo offre come scelta **esplicita**, mai preselezionata dal client.
  `clientName` è il nome dichiarato **non verificato**; il titolo si ricava da `redirect`, non dal nome. `grantDays` è la durata massima del collegamento; `expiresAt` è la fine della richiesta (10 minuti dall'avvio).
- **Errori:** `401`, `403`, `404 NOT_FOUND` (richiesta sconosciuta, scaduta o già decisa: **la stessa risposta**), `403 BROWSER_REQUIRED`.

### POST /v1/oauth/consent/{request}
Approva o nega il collegamento.
- **Autenticazione e permesso:** come il `GET`. **Non** ha `Idempotency-Key` (una decisione non si ripete: la richiesta è a un solo uso).
- **Body** (`application/json`, massimo 2 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `decision` | stringa | sì | `approve` o `deny` |
  | `password` | stringa | solo con `approve` | la password **attuale** dell'utente, 1–1024 caratteri, usata esattamente come inviata; per `deny` non serve |
  | `customerTrends` | booleano | no | solo con `approve`: dà al collegamento lo scopo `mcp:customer-trends` (assente o `false`: solo `mcp:stats`, qualunque cosa il client abbia chiesto); `true` quando il client non ha chiesto lo scopo `mcp:customer-trends` è `422 VALIDATION_ERROR` (`customerTrends: notRequested`: lo scopo concesso non supera quello chiesto), e `true` senza il permesso dei clienti è `422` (`customerTrends: notAllowed`); in entrambi i casi la richiesta resta in attesa |
  ```json
  { "decision": "approve", "password": "<password attuale>" }
  ```
- **Limiti, prima del corpo:** **20 decisioni all'ora per utente** (`oauth-consent:user`) e la soglia dei tentativi del login per utente, contatore condiviso con la creazione dei token personali (`429 RATE_LIMITED` con `Retry-After`). Al più **10 collegamenti vivi** per utente (l'undicesimo è `409`).
- **Risposta `200`** (`no-store`, **mai nei log**): l'URL a cui il browser deve andare, sempre l'indirizzo di ritorno che il client aveva presentato, costruito con `URL`: per `approve` con `code` (`fc_mac_…`, 60 secondi, un uso), `state` (se il client lo aveva dato) e `iss`; per `deny` con `error=access_denied`, `state` e `iss`.
  ```json
  { "data": { "redirectUrl": "https://claude.ai/api/mcp/auth_callback?code=fc_mac_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx&state=abc123&iss=https%3A%2F%2Fapi-core.floodsoftware.cloud" } }
  ```
  Il backoffice naviga a `redirectUrl` solo se il suo host coincide con quello dichiarato dal server per quella richiesta (§ sicurezza).
- **Errori:** `401` (anche se la sessione che approva è stata revocata mentre il collegamento nasceva: il collegamento non vive), `403 FORBIDDEN` (**lo stesso errore e lo stesso messaggio fisso** per ruolo diverso da SA e per password errata; la password errata è registrata come `auth.passwordCheckFailed`), `403 FEATURE_DISABLED`, `403 BROWSER_REQUIRED`, `404 NOT_FOUND` (richiesta sconosciuta, scaduta, già decisa o con un indirizzo di ritorno non più ammesso), `409 CONFLICT` (già 10 app collegate: revocarne una dal profilo), `413`, `415`, `422 VALIDATION_ERROR` (`decision`, `password` obbligatoria con `approve`, proprietà sconosciute), `429 RATE_LIMITED`, `400 MALFORMED_JSON`.
- **Eventi:** `mcp.oauthGrantCreated` (`clientName`, `redirectHost`, `expiresInDays`) o `mcp.oauthConsentDenied` (`clientName`, `redirectHost`); due approvazioni contemporanee: una sola prende la richiesta, l'altra è `404`.

## Gestione utenti (`/v1`)

Rappresentazione di un utente, comune a tutte le route di questa sezione (il campo `pos` è abbreviato: i flag e le preferenze sono elencati in `doc/Data-Model.md`, *users*):
```json
{
  "id": "665f1c2e9b1d4a0012ab34ce",
  "username": "mario.rossi",
  "firstName": "Mario",
  "lastName": "Rossi",
  "email": "mario.rossi@example.com",
  "phone": "+39 02 1234567",
  "role": "CA",
  "groupId": "665f1c2e9b1d4a0012ab34a1",
  "dealerId": null,
  "companyIds": ["665f1c2e9b1d4a0012ab34b2"],
  "placeIds": ["665f1c2e9b1d4a0012ab34b3"],
  "status": "active",
  "trashed": false,
  "language": "it",
  "theme": "system",
  "hiddenInStats": false,
  "pinOnlyLogin": false,
  "description": "Referente di sala",
  "avatar": "data:image/png;base64,iVBORw0KGgo…",
  "hasAvatar": true,
  "pinSet": true,
  "serviceIds": ["665f1c2e9b1d4a0012ab34f0"],
  "permissions": {
    "status": false,
    "modules": {
      "groups": { "r": false, "w": false },
      "users": { "r": true, "w": false },
      "companies": { "r": true, "w": false },
      "places": { "r": true, "w": true },
      "documents": { "r": true, "w": true },
      "products": { "r": true, "w": true },
      "calendar": { "r": true, "w": true },
      "warehouse": { "r": true, "w": true },
      "contacts": { "r": true, "w": true },
      "fidelity": { "r": false, "w": false },
      "settings": { "r": false, "w": false },
      "stats": { "r": true, "w": false },
      "logs": { "r": true },
      "crm": { "r": false, "w": false }
    },
    "canManagePermissions": false
  },
  "pos": {
    "enabled": true,
    "grants": {
      "discount": true,
      "priceChange": true,
      "invoices": true,
      "freeSale": true,
      "discountMaxPercentage": 20,
      "servicePercentage": null,
      "automaticCash": { "glory": { "withdrawal": false, "deposit": false }, "…": "gli altri dispositivi" },
      "…": "gli altri flag, tutti presenti"
    },
    "options": {
      "side": "dx",
      "template": "material-whitepurple-light",
      "priceLists": [{ "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcA", "enabled": true, "isDefault": true }],
      "favoritesId": null,
      "…": "le altre preferenze, tutte presenti"
    }
  },
  "shiftTime": {
    "enabled": true,
    "weeks": [
      {
        "from": null,
        "to": null,
        "days": { "0": { "active": false, "slots": [] }, "1": { "active": true, "slots": [{ "start": "09:00", "end": "13:00" }, { "start": "14:00", "end": "18:00" }] }, "…": "i giorni da 2 a 6" }
      }
    ],
    "specialDays": [{ "date": "2026-12-25", "dayOff": true, "slots": [] }]
  },
  "createdAt": "2026-11-04T09:00:00.000Z",
  "updatedAt": "2026-11-04T09:00:00.000Z"
}
```
Mai presenti password, hash, **PIN** o token: del PIN c'è solo `pinSet`. `avatar` è presente solo nel dettaglio e nelle risposte di creazione e modifica, mai negli elenchi (lì c'è `hasAvatar`); un'immagine memorizzata dal vecchio sistema che non è un PNG, JPEG o WebP valido non si mostra: `avatar: null` con `hasAvatar: true`. **PSA e D hanno tutti i permessi** (D-10): per loro `permissions` mostra tutti i flag e `canManagePermissions` veri, qualunque cosa il documento contenga. `permissions.modules` ha sempre i 13 moduli (`logs` solo con `r`); un flag assente nel documento vale `false`. Date di `shiftTime.weeks[].from|to` in ISO 8601 UTC; `shiftTime.weeks[].days` ha sempre le chiavi `"0"` (domenica) … `"6"`.

Le richieste di creazione e modifica accettano `permissions` come `{ "modules": { "<modulo>": { "r": bool, "w": bool } }, "canManagePermissions": bool }` con i 14 moduli (`groups`, `users`, `companies`, `places`, `documents`, `products`, `calendar`, `warehouse`, `contacts`, `fidelity`, `settings`, `stats`, `logs` con il solo `r`, e dal passo ST13b `crm`) e ogni flag opzionale, più i dati dell'utente descritti qui sotto.

**Modulo `crm` (passi ST13b e ST13c).** `crm.r` dà `crm:read` e `crm:export`; **dal passo ST13c** `crm.w` dà `crm:manage` (definizioni di tag, regole e segmenti, con anteprime e librerie: nel tetto del **solo SA**) e `crm:tag` (tag manuali sui clienti: nel tetto di SA, CA e PA) e **non è più un flag solo dati**. Ogni scrittura del CRM richiede anche `crm:read`: un utente con `crm.w` e senza `crm.r` riceve `403 FORBIDDEN`. Differenze rispetto agli altri moduli:
- **Un modulo assente non dà nulla** (nessun default implicito): un utente salvato prima del rilascio non ha la chiave `crm`. Per i SA esistenti con `stats.r` la dà l'operazione esplicita `npm run migrate:crm`, che dal passo ST13c scrive anche `crm.w` (`doc/Technical-Guide.md` §14.13 e §14.14); in lettura la risposta ha sempre tutti i 14 moduli (`crm` falso se manca).
- **Tetto del ruolo:** `crm:read` è nel tetto di SA, CA e PA; `crm:export` e `crm:manage` solo in quello del SA; `crm:tag` in quello di SA, CA e PA; nessuno di questi per PSA, D ed E, **qualunque sia la loro matrice** (le risposte per PSA e D mostrano `crm` falso). Default alla creazione: solo il **SA** ha il modulo, dal passo ST13c in **lettura e scrittura** (`crm: { r: true, w: true }`; PSA, D, CA, PA ed E no); CA e PA solo se concesso. Un CA o un PA con `crm.w` ottiene soltanto `crm:tag` (mai `crm:manage`) e agisce sempre dentro il proprio perimetro.
- **Chi può concederlo.** Chi concede un flag lo deve avere (regola comune). **PSA e D**, che non hanno il modulo, possono soltanto **creare un SA con il default del ruolo** (che include `crm.r` e `crm.w`) e **togliere o disattivare** (disabilitare, cestinare, eliminare, azzerare la password) un utente che lo ha; non possono darlo a un CA o a un PA né aggiungerlo a un utente esistente (`403 FORBIDDEN`, `permissionNotHeld`). Un SA lo concede (`crm.r`, `crm.w`) a CA e PA dentro il proprio perimetro e solo se lo ha lui; un CA con `crm.w` può darlo a un PA del suo perimetro (il PA ottiene solo `crm:tag`).
- Il form del vecchio backoffice non conosce il modulo `crm`: se riscrive l'intera matrice di un utente potrebbe non conservarlo (la chiave sparirebbe e il CRM sarebbe tolto a quell'utente: nessun permesso in più, ma una perdita); il rischio è documentato in `doc/Security-Model.md` §11-bis.14.

**Regole comuni**
- **Due aree.** Gli utenti di un gruppo (ruoli `SA`, `CA`, `PA`, `E`) stanno sotto `/v1/groups/{groupId}/users`; gli utenti di piattaforma (`PSA`, `D`) sotto `/v1/users`, **gestiti solo da un PSA** (qualunque altro ruolo riceve `403 FORBIDDEN`). `GET /v1/users` è invece anche l'elenco trasversale di PSA e D.
- **Gruppo nel percorso.** `groupId` è verificato rispetto al perimetro del chiamante prima del permesso: un id malformato o fuori perimetro dà `404 NOT_FOUND`. Un PSA o un D che accede a un gruppo lascia traccia nel registro delle attività.
- **Ruoli gestibili.** PSA: tutti; D e SA: `SA`, `CA`, `PA`, `E`; CA: `CA`, `PA`, `E`; PA: `PA`, `E`; E: nessuno. Il ruolo richiesto (in creazione o modifica) fuori da questo elenco dà `403 FORBIDDEN`. Il perimetro del chiamante limita anche gli utenti visibili: un utente inesistente, di un altro gruppo o fuori perimetro dà sempre lo **stesso** `404 NOT_FOUND`.
- **Anti-escalation.** `403 FORBIDDEN` (senza dettagli) anche quando: il bersaglio è il chiamante stesso, ha un rango superiore o un perimetro non gestito dal chiamante, **ha permessi che il chiamante non possiede** (vale per creazione, modifica, disabilitazione, cestino, reset password e eliminazione; la matrice richiesta non può superare quella del chiamante, e lo stesso vale per i permessi della cassa: vedi "Dati dell'utente").
- **Perimetro (campi `companyIds` / `placeIds`, fino a 100 id ciascuno, duplicati ignorati).** `CA`: almeno un'azienda (`required` su `companyIds`); `PA` ed `E`: almeno un punto vendita (`required` su `placeIds`); `SA`, `PSA`, `D`: nessuno dei due (`incorrect`). Un id inesistente, nel cestino, di un altro gruppo o fuori dal perimetro del chiamante, o un punto vendita che non appartiene alle aziende dell'utente, è `incorrect` sulla posizione (`companyIds.N`, `placeIds.N`), senza distinguere i casi.
- **Password provvisoria.** Creazione e reset impostano una password provvisoria: l'utente al primo accesso deve cambiarla (`passwordChangeRequired`, vedi `PUT /v1/me/password`). Policy: 12–128 caratteri, diversa dallo username; le violazioni sono `issue` su `password` (`tooShort`, `tooLong`, `sameAsUsername`, `invalidCharacters`). Un cambio di ruolo, perimetro, stato o permessi (anche `pos.enabled` e `pos.grants`, non le preferenze `pos.options`), il reset della password e il cestino **terminano le sessioni** dell'utente e ne svuotano i token legacy. Un cambio di PIN non termina le sessioni.
- **Username:** solo ASCII, 3–64 caratteri tra lettere, cifre, `.`, `_`, `@`, `+`, `-` (spazi ai bordi rimossi). Univoco su tutta la piattaforma: se già in uso `409 CONFLICT` con `details: [{ "field": "username", "issue": "taken" }]`.
- **Errori comuni:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED` (l'utente ha una password provvisoria da cambiare), `404 NOT_FOUND`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE` (512 KB sulle scritture, perché possono portare l'avatar; 4 KB sul reset password), `415 UNSUPPORTED_MEDIA_TYPE`, `422 VALIDATION_ERROR` (per campo; proprietà sconosciute `unknown`; body vuoto in PATCH `(body)`/`required`).
- **Rate limit dedicato** su creazione e reset password (ognuno costa un calcolo di hash): per utente, 20 richieste al minuto di default; oltre `429 RATE_LIMITED` con `Retry-After`, con header `RateLimit-*` sulle risposte.

**Dati dell'utente** (campi comuni a creazione e modifica, tutti facoltativi; `null` svuota un valore che ammette `null`, `[]` una lista, a differenza del vecchio sistema; in `PATCH` ciò che manca resta com'è)
| Campo | Tipo | Vincoli |
|---|---|---|
| `description` | stringa o `null` | fino a 1000 caratteri |
| `avatar` | stringa o `null` | data URL `data:image/png|jpeg|webp;base64,…`; al massimo 200 KB di dati; il tipo è **verificato dai primi byte** del contenuto, non dal prefisso, e il base64 deve essere valido e canonico. Mai SVG o altro: `422` `avatar`/`format` (tipo non ammesso, contenuto diverso dal tipo dichiarato, base64 non valido), `avatar`/`maximum` (oltre 200 KB) |
| `pin` | stringa o `null` | da 3 a 6 cifre; mai restituito (solo `pinSet`) né registrato; `null` lo rimuove; non termina le sessioni. Salvato come richiede la cassa |
| `hiddenInStats` | booleano | l'utente non compare nelle statistiche |
| `pinOnlyLogin` | booleano | "Solo login": l'app del punto vendita fa entrare l'utente con il solo PIN. Default `false` (anche se manca nel documento salvato o non è un booleano); in modifica `null` o un valore non booleano è `422 type`. Non è un permesso: non chiude le sessioni dell'utente e vale la stessa regola di `description`/`pin` |
| `serviceIds` | array di id | solo nelle route di gruppo; fino a 200 id univoci. I servizi del gruppo (prodotti di tipo servizio non nel cestino) che l'utente può erogare; ammessi solo per i ruoli `SA`, `CA`, `PA` e solo se il gruppo ha la feature `services`. Altrimenti `422` `serviceIds`/`notAllowed` (ruolo, area o feature spenta: la route resta disponibile, quindi non è `403 FEATURE_DISABLED`) o `serviceIds.N`/`incorrect` (non è un servizio del gruppo, o è ripetuto). Si controllano solo gli id nuovi; svuotare la lista è sempre ammesso |
| `pos` | oggetto | dati della cassa, vedi sotto |
| `shiftTime` | oggetto | turni, vedi sotto |

`pos`: `{ "enabled": bool, "grants": {…}, "options": {…} }`, tutto facoltativo, in modifica si fonde con i valori salvati (i singoli flag inviati cambiano, gli altri restano). `grants` sono **permessi**: 47 flag booleani (nomi in `doc/Data-Model.md`; `cashEnabled` e `handheldEnabled` valgono `true` quando la chiave manca e per ogni utente nuovo, `handheldWallet` `false`; sono accettati sempre, anche se il gruppo non ha le sale), `discountMaxPercentage` e `servicePercentage` (0–100 o `null` per nessun tetto), `automaticCash` per i dispositivi `glory`, `cashMatic`, `vne`, `azkoyen`, `cashSystem` (flag booleani). `options` sono preferenze di interfaccia, non permessi: 34 booleani (compresi `productsUppercase`, `productsBold`, `roomsLegend`, default `false`) più `productsColorStyle` (`line`, `fill`; default `line`), `handheldTextZoom` (85, 90, …, 125; default 100), `handheldCategoriesLayout` (`scroll`, `slidein`, `list`; default `scroll`), `handheldCategoriesRows` (1, 2; default 2), `handheldProductsColumns` (1–4; default 2), `handheldMenuPosition` (`bottom`, `top`; default `bottom`), `handheldSubcategoriesVisibility` (`auto`, `visible`, `hidden`; default `auto`), poi `favoritesId` (id di un elenco di `GET /v1/groups/{groupId}/product-favorites` del gruppo dell'utente, o `null`), `side` e `sideRooms` (`dx`, `sx`), `virtualKeyboard` (`""`, `pb`, `p`, `mb`, `m`), `template` (`material-tealwhite-light`, `material-tealwhite-dark`, `material-whitepurple-light`, `material-whitepurple-dark` o `null`), `productsFontSize` e `productsShortNameFontSize` (`s`, `m`, `l`), `roomsTablesColumns` (4, 5, 6, 8 o `null`), `roomsTablesColumnsHandheld` (2, 3, 4 o `null`), `roomsGridZoomHandheld` (1, 1.5, 2, 2.5, 3), `quickDiscount` (0–100 o `null`), `defaultPriceListId` (listino di un elenco di `GET /v1/groups/{groupId}/price-lists`, o `null`) e `priceLists`, l'elenco `[{ "priceListId", "enabled", "isDefault" }]` dei listini che l'utente può usare (fino a 50, al massimo uno `isDefault`, tutti del gruppo dell'utente, senza ripetizioni; se inviato, sostituisce l'elenco salvato). Riferimenti non validi: `pos.options.favoritesId`, `pos.options.defaultPriceListId`, `pos.options.priceLists.N.priceListId` o `.isDefault` `incorrect` (un riferimento che l'utente ha già non è ricontrollato). Un utente senza gruppo (PSA, D) non può riferirsi ad alcun elenco.
- **Chi può dare i permessi della cassa** (`pos.enabled`, `pos.grants`): serve `canManagePermissions`, altrimenti `403 FORBIDDEN` senza dettagli. `PSA`, `D` e `SA` li impostano tutti. `CA` e `PA` concedono **solo ciò che hanno loro**: un flag diventa `true` solo se lo hanno, non abilitano la cassa se non è abilitata per loro, e se hanno un tetto di sconto non possono impostare `null` né un valore maggiore: `403 FORBIDDEN` con `details: [{ "field": "pos.grants.discount", "issue": "notAllowed" }]` (anche `pos.enabled`, `pos.grants.discountMaxPercentage`, `pos.grants.automaticCash.<dispositivo>.<flag>`). Chi crea senza poter gestire i permessi dà all'utente il solo default del ruolo (per `CA` e `PA` limitato a ciò che possiedono). Le `options` non sono permessi: le cambia chiunque possa modificare l'utente.
- **Default alla creazione.** Senza `permissions`, la matrice è quella del ruolo nel modulo di creazione del vecchio sistema (tabella in `doc/Technical-Guide.md` §6, limitata a ciò che possiede chi crea); senza `pos`, `PSA` e `D` hanno la cassa spenta e nessun flag (salvo `cashEnabled` e `handheldEnabled`, `true` per tutti), gli altri ruoli la cassa abilitata con `discount`, `priceChange`, `invoices` e `freeSale`; le preferenze hanno i valori predefiniti (`side` e `sideRooms` `dx`, `virtualKeyboard` `""`, `template` `material-whitepurple-light`, font `s`, `roomsGridZoomHandheld` 2, il resto spento o `null`) e `priceLists` contiene tutti i listini del gruppo abilitati, con selezionato il predefinito del gruppo (vuoto per chi non ha gruppo). Ciò che l'utente invia sostituisce i default. Il documento creato ha tutte le chiavi del vecchio sistema.
- **`shiftTime`**: `{ "enabled": bool, "weeks": [{ "from": data|null, "to": data|null, "days": { "0": { "active": bool, "slots": [{ "start": "HH:mm", "end": "HH:mm" }] }, … } }], "specialDays": [{ "date": "YYYY-MM-DD", "dayOff": bool, "slots": […] }] }`. `weeks` e `specialDays`, se inviati, sostituiscono la lista salvata; in un blocco i giorni non elencati sono inattivi e senza fasce. Il blocco senza date è quello predefinito (uno solo); i blocchi con date (`from` e `to` insieme, `from` non dopo `to`) non possono sovrapporsi; un giorno speciale prevale sui blocchi. Limiti: 20 blocchi, 10 fasce per giorno, 366 giorni speciali; in una fascia `start` precede `end`. Non dipendono da alcuna feature. Violazioni: `shiftTime.weeks.N` `incorrect` (secondo blocco predefinito o sovrapposizione), `shiftTime.weeks.N.from|to` `required` / `shiftTime.weeks.N.to` `incorrect`, `…slots.N.end` `incorrect`, `shiftTime.specialDays.N.date` `incorrect` (ripetuto), `format` per una data impossibile.

### GET /v1/groups/{groupId}/users
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `users:read`
- **Ruoli:** i ruoli con il permesso, entro il proprio perimetro (PSA e D dei propri gruppi; SA, CA, PA il proprio gruppo; i CA e i PA vedono gli utenti del proprio perimetro di aziende e punti vendita)
- **Parametri di percorso:** `groupId` (24 caratteri esadecimali)
- **Query:** `limit`, `cursor`, `sort`, `q` come nelle convenzioni sulle liste; `role` (`SA`, `CA`, `PA`, `E`); `status` (`active`, `disabled`); `trashed` (`true` per vedere solo il cestino; default `false`, cestino escluso). `sort`: `username` (default), `lastName`, `createdAt`, `role` (il ruolo come testo, `CA` < `E` < `PA` < `SA`; senza ruolo vale `E`), `email` (l'e-mail mostrata; mancante, vuota o cifrata del legacy ordina come assente), con `-` per l'ordine decrescente; un valore mancante o di tipo diverso viene per primo in ordine crescente e per ultimo in decrescente, con l'id come spareggio; altro valore `422`; un cursore di un altro `sort` è `422`. `q` cerca nello username, nome, cognome, e-mail e telefono.
- **Risposta:** `200`
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab34ce", "username": "mario.rossi", "role": "CA", "hasAvatar": true, "…": "rappresentazione completa come sopra, senza il campo avatar" } ], "page": { "limit": 50, "next": null } }
  ```
- **Errori:** comuni, `422` su parametri di query non validi (`cursor`/`format` se il cursore non è valido)

### POST /v1/groups/{groupId}/users
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `users:create`
- **Ruoli:** secondo i ruoli gestibili e il perimetro; il gruppo viene dal percorso, mai dal body
- **Body** (`application/json`, massimo 16 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `username` | stringa | sì | vedi regole comuni |
  | `password` | stringa | sì | provvisoria; policy delle regole comuni; max 1024 nella richiesta |
  | `role` | stringa | sì | `SA`, `CA`, `PA`, `E` |
  | `firstName`, `lastName` | stringa o `null` | no | 1–100 caratteri, senza caratteri di controllo |
  | `email` | stringa o `null` | no | sintassi ordinaria, max 254, salvata in minuscolo |
  | `phone` | stringa o `null` | no | cifre, spazi, `+-()`, max 32 |
  | `language` | stringa | no | `it` |
  | `theme` | stringa | no | `light`, `dark` o `system` (default) |
  | `companyIds`, `placeIds` | array di id | secondo il ruolo | max 100 elementi, vedi perimetro |
  | `status` | stringa | no | `active` (default) o `disabled` |
  | `permissions` | oggetto | no | default del ruolo, limitato a quanto possiede il chiamante |
  | `description`, `avatar`, `pin`, `hiddenInStats`, `pinOnlyLogin`, `serviceIds`, `pos`, `shiftTime` | vedi "Dati dell'utente" | no | `serviceIds` solo nelle route di gruppo |
  ```json
  { "username": "mario.rossi", "password": "<password provvisoria>", "role": "PA", "firstName": "Mario", "placeIds": ["665f1c2e9b1d4a0012ab34b3"], "pin": "4821", "pos": { "grants": { "discountMaxPercentage": 10 } } }
  ```
- **Header particolari:** risposta con `Location: /v1/groups/{groupId}/users/{userId}`; `RateLimit-*`
- **Risposta:** `201` con l'utente creato (rappresentazione completa)
- **Errori:** comuni; `403 FORBIDDEN` (ruolo non gestibile, permessi richiesti non posseduti, permessi della cassa senza `canManagePermissions` o non posseduti da un `CA`/`PA`, con `details` `notAllowed` sui campi `pos.*`); `409 CONFLICT` (`username`/`taken`); `422` per campo (`password` con le issue di policy, `companyIds`/`placeIds` `required` / `incorrect`, `companyIds.N` / `placeIds.N` `incorrect`, `avatar`, `pin`, `serviceIds`, `pos.options.*`, `shiftTime.*` come in "Dati dell'utente"); `429 RATE_LIMITED`

### GET /v1/groups/{groupId}/users/{userId}
- **Autenticazione e permesso:** Bearer backoffice, `users:read`
- **Parametri di percorso:** `groupId`, `userId` (24 caratteri esadecimali)
- **Risposta:** `200` con l'utente
- **Errori:** comuni; `404 NOT_FOUND` identico per utente inesistente, di un altro gruppo o fuori perimetro

### PATCH /v1/groups/{groupId}/users/{userId}
- **Autenticazione e permesso:** Bearer backoffice, `users:update`
- **Body** (JSON Merge Patch, massimo 512 KB, almeno un campo): gli stessi campi della creazione tranne `password`, tutti opzionali (`username`, `role`, `firstName`, `lastName`, `email`, `phone`, `language`, `theme`, `companyIds`, `placeIds`, `status`, `permissions`, `description`, `avatar`, `pin`, `hiddenInStats`, `serviceIds`, `pos`, `shiftTime`). I flag di `permissions` e di `pos` inviati sostituiscono quelli salvati, gli altri restano; le scritture sono per singolo valore, quindi le informazioni dell'utente che il sistema non gestisce restano intatte. Un `pin` inviato è sempre scritto. Il perimetro è verificato solo se cambia perimetro o ruolo. Disabilitare un utente (`status: "disabled"`) richiede di possedere almeno i permessi che l'utente ha.
- **Risposta:** `200` con l'utente aggiornato (invariato se nessun valore cambia)
- **Errori:** comuni; `403 FORBIDDEN` (se stesso, rango, perimetro, permessi non posseduti); `404`; `409 CONFLICT` (`username`/`taken`); `422`

### PUT /v1/groups/{groupId}/users/{userId}/password
- **Autenticazione e permesso:** Bearer backoffice, `users:update`
- **Body** (massimo 4 KB): `{ "password": "…" }`, la nuova password provvisoria (policy delle regole comuni)
- **Risposta:** `204` senza body; sblocca l'account se bloccato, termina le sessioni dell'utente e lo obbliga a cambiare la password al prossimo accesso
- **Errori:** comuni; `403 FORBIDDEN` (inclusi i permessi del bersaglio non posseduti), `404`, `422` (`password` con le issue di policy), `429 RATE_LIMITED`

### POST /v1/groups/{groupId}/users/{userId}/trash
- **Autenticazione e permesso:** Bearer backoffice, `users:trash`
- **Body:** nessuno
- **Risposta:** `200` con l'utente (`trashed: true`); le sue sessioni terminano
- **Errori:** comuni; `403 FORBIDDEN` (inclusi i permessi del bersaglio non posseduti), `404`, `409 CONFLICT` (già nel cestino)

### POST /v1/groups/{groupId}/users/{userId}/restore
- **Autenticazione e permesso:** Bearer backoffice, `users:trash`
- **Body:** nessuno
- **Risposta:** `200` con l'utente (`trashed: false`)
- **Errori:** comuni; `403`, `404`, `409 CONFLICT` (non è nel cestino)

### DELETE /v1/groups/{groupId}/users/{userId}
- **Autenticazione e permesso:** Bearer backoffice, `users:delete`
- **Risposta:** `204` senza body; elimina definitivamente l'utente, le sue credenziali e le sue sessioni
- **Errori:** comuni; `403 FORBIDDEN` (inclusi i permessi del bersaglio non posseduti), `404`, `409 CONFLICT` (l'utente **non è nel cestino**; il ripristino è atomico sullo stato: se un'altra richiesta lo ha già ripristinato risponde `409` e l'evento è uno solo)

### GET /v1/users
- **Autenticazione e permesso:** Bearer backoffice, `users:read`
- **Ruoli:** **PSA** (tutti gli utenti) e **D** (gli utenti dei gruppi del dealer); ogni altro ruolo `403 FORBIDDEN`
- **Query:** come l'elenco del gruppo (stessi `sort`: `username` default, `lastName`, `createdAt`, `role`, `email`, anche con `-`), con `role` su tutti i ruoli (`PSA`, `D`, `SA`, `CA`, `PA`, `E`) e in più `groupId` e `dealerId` (24 caratteri esadecimali). `dealerId` è riservato al PSA (un D riceve `403 FORBIDDEN`).
- **Risposta:** `200` `{ "data": [ … ], "page": { "limit": 50, "next": "…" } }`. Ogni voce ha anche `groupName`, il nome del gruppo dell'utente, cercato solo per i gruppi della pagina: `""` se il gruppo non ha un nome, `null` per un utente senza gruppo (PSA e D) o con un gruppo che non esiste. L'elenco del gruppo e il dettaglio dell'utente non lo hanno. Con `trashed=true` il D vede solo gli utenti nel cestino dei propri gruppi (mai gli utenti di piattaforma); il PSA tutti. Il ripristino (`POST /v1/users/{id}/restore`) e l'eliminazione definitiva (`DELETE /v1/users/{id}`) degli utenti di piattaforma (PSA, D) nel cestino sono del solo PSA (il D riceve `403`); gli utenti di un gruppo si ripristinano ed eliminano sulle rotte del gruppo.
- **Errori:** comuni; `403 FORBIDDEN`; `422`; `503 SERVICE_UNAVAILABLE` se la lettura dei nomi dei gruppi supera il tempo massimo

### POST /v1/users
- **Autenticazione e permesso:** Bearer backoffice, `users:create`; solo **PSA**
- **Body:** come la creazione di un utente di gruppo ma `role` è `PSA` o `D`, senza `companyIds`, `placeIds` né `serviceIds` (nessun gruppo, nessun perimetro). Con `role: "D"` viene creata nella stessa transazione anche l'anagrafica minima del dealer (con lo stesso id e la ragione sociale pari allo username, da completare con `PATCH /v1/dealers/{dealerId}`); per creare un dealer con l'anagrafica completa si usa `POST /v1/dealers`.
- **Header particolari:** `Location: /v1/users/{userId}`; `RateLimit-*`
- **Risposta:** `201` con l'utente creato
  ```json
  { "data": { "id": "665f1c2e9b1d4a0012ab34d1", "username": "dealer.nord", "role": "D", "groupId": null, "…": "rappresentazione completa" } }
  ```
- **Errori:** comuni; `403 FORBIDDEN`, `409 CONFLICT` (`username`/`taken`), `422`, `429 RATE_LIMITED`

### GET /v1/users/{userId}, PATCH /v1/users/{userId}, PUT /v1/users/{userId}/password, POST /v1/users/{userId}/trash, POST /v1/users/{userId}/restore, DELETE /v1/users/{userId}
- **Autenticazione e permesso:** Bearer backoffice, rispettivamente `users:read`, `users:update`, `users:update`, `users:trash`, `users:trash`, `users:delete`; solo **PSA**, su utenti `PSA` e `D`
- **Body, risposte ed errori:** come le route corrispondenti del gruppo (PATCH senza `companyIds` / `placeIds` / `serviceIds`, con `role` limitato a `PSA` e `D`). In più: `DELETE` di un `D` che ha ancora gruppi (anche nel cestino) dà `409 CONFLICT` con `details: [{ "field": "groups", "issue": "referenced" }]`, altrimenti elimina anche la sua anagrafica dealer; un `PATCH` che porta il ruolo **da o verso `D`** dà `422` con `details: [{ "field": "role", "issue": "immutable" }]` (il ruolo `D` non si cambia). Un utente di gruppo chiesto su questo percorso è `404 NOT_FOUND`.

### GET /v1/usernames/{username}/availability
- **Autenticazione e permesso:** Bearer backoffice, `users:create`
- **Parametri di percorso:** `username` (stesse regole dello username)
- **Header particolari:** `RateLimit-*` (15 richieste al minuto per utente di default)
- **Risposta:** `200`
  ```json
  { "data": { "available": false } }
  ```
  `available` è `false` anche se lo username appartiene a un utente nel cestino.
- **Errori:** comuni; `422` (username non valido), `429 RATE_LIMITED`

## Ricerca globale nei dati (`/v1`, passo RD)

Due letture che alimentano la sezione «dati» della casella di ricerca del backoffice (Ctrl/Cmd+K): con **una** richiesta restituiscono, per ogni tipo di anagrafica, al più 5 record che corrispondono a un testo. Valgono **esattamente** le regole delle liste dello stesso tipo (permesso, perimetro del ruolo, cestino escluso, funzionalità del gruppo): la ricerca non mostra mai nulla che la lista non mostrerebbe allo stesso chiamante. Solo route `user`: mai la chiave di negozio, mai `/public/v1`.

- **Query (entrambe):** solo `q`, testo cercato, ripulito dagli spazi ai bordi e in NFC, da **2 a 64** caratteri; vietati caratteri di controllo, bidirezionali e invisibili (`422` `q`/`format`). `q` mancante, troppo corto o lungo (`q`/`required`, `length`), ripetuto o un parametro sconosciuto danno `422`; il valore cercato non compare mai nella risposta d'errore, nei log né negli header.
- **Come si cerca, per tipo:** prima i record con un **codice esattamente uguale** al testo (`match: "code"`), poi quelli con un **nome che inizia** con il testo, poi quelli con un nome che lo **contiene** (`match: "name"`; maiuscole e minuscole indifferenti, testo preso alla lettera); a parità per nome e poi per id. Nessun indice dedicato: ogni tipo ha un tempo massimo di **1,5 s**.
- **Tipi in ordine fisso**, ciascuno interrogato **solo** se il chiamante ha il suo permesso (altrimenti non è interrogato e non compare):

| `type` | permesso | codici (esatti) | nome (contiene) | `subtitle` |
|---|---|---|---|---|
| `products` | `products:read` | codice, codice a barre | nome nella lingua dell'utente | codice |
| `contacts` | `contacts:read` | codice del contatto, codici fiscali, partita IVA, codice di una carta, e-mail ed e-mail aziendale (come il `q` della lista dei contatti) | ragione sociale, nome, cognome (anche «nome cognome» in qualsiasi ordine) | il codice trovato, altrimenti il codice del contatto o la partita IVA |
| `fidelityCards` | `fidelity:read` | codice carta | nome del titolare (come la lista delle carte) | nome del titolare |
| `companies` | `companies:read` | partita IVA | nome | partita IVA |
| `places` | `places:read` | — | nome, città | città |
| `users` | `users:read` | username (normalizzato come nel login) | username, nome, cognome, e-mail | username |
| `groups` | `groups:read` | — | nome | `null` |
| `dealers` | `dealers:read` | partita IVA | ragione sociale | partita IVA |

- **Risposta (entrambe):** `200` con `Cache-Control: no-store` (può contenere dati personali)
  ```json
  { "data": {
    "sections": [
      { "type": "products", "more": false, "items": [
        { "id": "665f1c2e9b1d4a0012ab34f1", "title": "Caffè espresso", "subtitle": "CAF01", "match": "name", "family": "products" } ] },
      { "type": "contacts", "more": true, "items": [
        { "id": "665f1c2e9b1d4a0012ab34f2", "title": "Bar Centrale srl", "subtitle": "01234567890", "match": "code" } ] }
    ],
    "partial": []
  } }
  ```
  `sections` contiene solo i tipi interrogati che hanno almeno un record, nell'ordine della tabella, con al più 5 `items`; `more` è `true` se ne esiste almeno un sesto. Ogni voce ha `id`, `title` (il nome; mai vuoto: in mancanza il codice), `subtitle` (o `null`), `match` (`code` o `name`); i prodotti hanno anche `family` (`products`, `services`, `tgm`, `modifiers`), i risultati della ricerca tra gruppi `groupId` (`null` per un utente di piattaforma). Nessun altro campo. `partial` elenca i tipi che hanno superato il tempo massimo (assenti da `sections`, potrebbero avere record): vuoto se la risposta è completa. Ogni altro errore di un tipo fa fallire la richiesta (`500` senza dettagli).
- **Rate limit:** **60 richieste al minuto per utente** (`search:user`), comuni alle due route e in aggiunta al limite generale di `/v1`; oltre `429 RATE_LIMITED` con `Retry-After`; header `RateLimit-*`.

### GET /v1/groups/{groupId}/search
- **Autenticazione e permesso:** Bearer backoffice; almeno uno tra `products:read`, `contacts:read`, `fidelity:read`, `companies:read`, `places:read`, `users:read` (nessuno: `403 FORBIDDEN`)
- **Ruoli:** tutti quelli che raggiungono il gruppo, ciascuno nel proprio perimetro (CA: le proprie aziende e i loro punti vendita; PA: i propri punti vendita; gli utenti come `GET /v1/groups/{groupId}/users`; i prodotti nelle categorie visibili come nella lista).
- **Tipi:** `products`, `contacts`, `fidelityCards`, `companies`, `places`, `users`. Le famiglie di prodotti con la funzionalità del gruppo spenta sono escluse (servizi `services`, varianti `productsVariants`, tabacchi-giochi-monopoli `tobaccosGamesMonopoly`).
- **Errori:** comuni; `403 FORBIDDEN`; `404 NOT_FOUND` (gruppo inesistente o fuori perimetro); `422`; `429 RATE_LIMITED`

### GET /v1/search
- **Autenticazione e permesso:** Bearer backoffice; almeno uno tra `groups:read`, `dealers:read`, `companies:read`, `places:read`, `users:read`
- **Ruoli:** solo **PSA** e **D** (ogni altro ruolo `403 FORBIDDEN`), su tutti i gruppi che raggiungono, come le liste tra gruppi (`GET /v1/groups`, `GET /v1/companies`, `GET /v1/places`, `GET /v1/users`): il D non vede i gruppi sospesi né i dealer.
- **Tipi:** `groups`, `dealers`, `companies`, `places`, `users` (con `groupId` su aziende, punti vendita e utenti).
- **Errori:** comuni; `403 FORBIDDEN`; `422`; `429 RATE_LIMITED`

## Dati di riferimento (`/v1`)

Letture **compatte** (id, nome, stato) pensate per alimentare i selettori del backoffice, per esempio il gruppo, le aziende e i punti vendita nel perimetro di un utente. Le aree gruppi, aziende e punti vendita le estendono con le route di gestione complete (le aziende sono in "Aziende", i punti vendita in "Punti vendita"). Parametri di lista comuni (`limit`, `cursor`, `sort`, `q`: vedi "Liste"); `sort` per `GET /v1/groups`: `name` (default), `createdAt` (data di inserimento), `plan`, `expirationDate`, anche con `-` (un gruppo senza valore valido viene per primo in ordine crescente e per ultimo in decrescente, con l'id come spareggio; `plan` e `expirationDate` sono campi legacy deprecati, solo letti); `q` cerca nel nome. Errori comuni a queste letture: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN` (permesso mancante), `403 PASSWORD_CHANGE_REQUIRED`, `422 VALIDATION_ERROR` (parametri non validi, `cursor`/`format` per un cursore non valido).

### GET /v1/groups
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:read`
- **Ruoli:** PSA: tutti i gruppi; D: i propri gruppi, solo attivi e non nel cestino; SA: il proprio gruppo, solo se attivo e non nel cestino. CA e PA non hanno il permesso (`403 FORBIDDEN`).
- **Query:** parametri di lista; `status` (`active`, `suspended`); `trashed` (`true` per il cestino; default `false`, cestino escluso); `dealerId` (24 caratteri esadecimali: l'`id` dell'utente `D` del dealer); `demo` (`true` per i soli gruppi demo, `false` per gli altri). I filtri `status`, `dealerId` e `trashed=true` sono riservati al PSA: un altro ruolo che li usa riceve `403 FORBIDDEN`; `demo` è aperto a tutti i ruoli.
- **Risposta:** `200`
  ```json
  {
    "data": [
      { "id": "665f1c2e9b1d4a0012ab34a1", "name": "Gruppo Esempio", "status": "active", "trashed": false, "trashedAt": null, "dealerId": "665f1c2e9b1d4a0012ab34d1", "demo": false,
        "createdAt": "2024-03-01T09:30:00.000Z", "plan": "advanced", "expirationDate": "2030-01-01T00:00:00.000Z",
        "counts": { "companies": { "active": 2, "trashed": 1 }, "places": { "active": 5, "trashed": 0 }, "users": { "active": 12, "trashed": 3 } } }
    ],
    "page": { "limit": 50, "next": null }
  }
  ```
  `status` è `active` o `suspended`; `dealerId` è `null` se il gruppo non ha dealer; `demo` è `false` se non è un gruppo demo. `createdAt` (data di inserimento), `plan` e `expirationDate` sono i campi su cui la lista si ordina (`sort`): `createdAt` e `expirationDate` sono date ISO 8601, `null` se il valore manca o non è una data valida; `plan` è il valore memorizzato dal legacy così com'è (`basic`, `advanced`, `enterprice`, … o un valore storico, anche stringa vuota), `null` se manca o non è un testo; `plan` ed `expirationDate` sono campi legacy deprecati, solo letti, e non sono riservati: li vede chi ha `groups:read` (PSA, D, SA, come le stesse date e piani dei punti vendita). `counts` riporta, per aziende, punti vendita e utenti del gruppo, gli elementi attivi (`active`: `trash` diverso da `true`) e quelli nel cestino (`trashed`: `trash: true`); lo `status` dell'utente non conta. Aziende e punti vendita sono contati sulle copie del database comune, gli utenti sugli utenti con quel `groupId`; un gruppo vuoto ha tutti zeri. I conteggi sono calcolati solo per i gruppi della pagina restituita (quindi dentro il perimetro del chiamante) con tre aggregazioni per richiesta; non sono presenti in `GET /v1/groups/{groupId}`.
- **Errori:** comuni; `403 FORBIDDEN` anche per i filtri riservati
- **Cache:** `ETag` e `304` con `If-None-Match` (vedi "Liste")

### GET /v1/groups/{groupId}/companies
La lista compatta delle aziende (che alimenta i selettori e lo store dei dati di riferimento del backoffice) è descritta in "Aziende", con gli stessi campi `id`, `name` e `trashed` più quelli aggiunti dal passo 6A.

### GET /v1/countries
- **Autenticazione e permesso:** Bearer backoffice, qualunque utente autenticato (permesso `profile:read`, che tutti hanno)
- **Risposta:** `200` con `{ "data": [ { "code": "IT", "name": "Italia", "areas": [ { "code": "MI", "name": "Milano" } ] } ], "page": { "limit": <numero di elementi>, "next": null } }`, ordinati per nome (poi per codice), con `ETag` debole e `304` a un `If-None-Match` corrispondente (`Cache-Control: no-store`). Letti dalla collection `countries` (al più 400): un documento senza codice alpha-2 valido è escluso, un nome mancante vale il codice, `areas` che non è un elenco (per esempio `'none'`) vale `[]`, un'area senza codice è esclusa e il suo nome mancante vale il codice. Gli stessi codici sono quelli accettati da `address.country` e `address.province` delle aziende.
- **Errori:** comuni

### Gestione stati: GET /v1/countries/{countryCode} e scritture (passo 9-ter/1)
Paesi e province (`areas`) della collection `countries`, letti anche dal POS: forma identica al legacy (`{ code, name, areas: [{ code, name }] }`). `GET /v1/countries` (sopra) resta invariata per ogni utente autenticato. **Le scritture sono solo del PSA** (`countries:manage`, solo nel suo tetto): D, SA, CA, PA ricevono `403 FORBIDDEN`, la chiave di negozio `403`, nessuna route esiste su `/public/v1`. Le scritture hanno un rate limit per utente (`RATE_LIMIT_COUNTRIES_ADMIN_PER_USER`, 30 al minuto, `429`). **Codici:** 2 lettere A–Z, rese maiuscole e senza spazi prima del controllo (`it ` vale `IT`; anche nel percorso); **mai modificabili**. **Nome:** 1–100 caratteri, senza spazi ai bordi né caratteri di controllo (C0 e C1), separatori di riga e paragrafo, controlli bidirezionali, caratteri a larghezza zero o BOM (`format`). Ogni risposta che porta un paese ha l'`ETag` **forte** della sua versione (HMAC di `code`, `name` e `areas`); ogni modifica o eliminazione vuole `If-Match` con quella versione: header mancante o non un tag forte `422` (`If-Match`, `required` o `format`), versione non più corrente `412 PRECONDITION_FAILED`. Errori comuni: `401`, `403`, `404 NOT_FOUND` (paese o provincia inesistente), `422`, `429`.

- **`GET /v1/countries/{countryCode}`** (`profile:read`): `200` con `{ "data": { "code", "name", "areas": [...] } }` e `ETag` forte; `404` se il paese non esiste; `422` se il codice non è di due lettere.
- **`POST /v1/countries`**, corpo `{ code, name }`: `201` con il paese (`areas: []`), `Location: /v1/countries/{code}` e `ETag`. `409 CONFLICT` con `details: [{ "field": "code", "issue": "taken" }]` se il codice esiste. Chiavi diverse da `code` e `name`: `422` `unknown`.
- **`PATCH /v1/countries/{countryCode}`**, `If-Match`, corpo `{ name }`: `200` con il paese e il nuovo `ETag`. Un `code` nel corpo è `422` con `issue: immutable`. Lo stesso nome non scrive nulla.
- **`DELETE /v1/countries/{countryCode}`**, `If-Match`: `204` senza corpo. `409 CONFLICT` quando un'azienda o un punto vendita (copie del common, cestinati compresi) ha quel `countryCode`: un dettaglio per ogni elemento che lo usa, `{ "field": "companies.<id>" | "places.<id>", "issue": "inUse" }`, al più **20 per tipo**: con 20 dettagli di un tipo un client non distingue «esattamente 20» da «di più». Se la verifica dell'uso supera il tempo limite la risposta è `503 SERVICE_UNAVAILABLE` e non si cancella nulla. Una modifica del paese fatta tra la lettura e la cancellazione (per esempio una provincia aggiunta) dà `412`; il paese resta. I contatti dei gruppi non si controllano.
- **`POST /v1/countries/{countryCode}/areas`**, `If-Match`, corpo `{ code, name }`: `201` con il paese aggiornato, `Location: /v1/countries/{countryCode}/areas/{code}` e il nuovo `ETag`. `409` `code`/`taken` se il paese ha già quella provincia. L'inserimento è atomico: due richieste che aggiungono province diverse sopravvivono entrambe (la seconda può comunque ricevere `412` se è arrivata con la versione vecchia dopo la prima).
- **`PATCH /v1/countries/{countryCode}/areas/{areaCode}`**, `If-Match`, corpo `{ name }`: `200` con il paese aggiornato. `code` nel corpo `422` `immutable`.
- **`DELETE /v1/countries/{countryCode}/areas/{areaCode}`**, `If-Match`: `200` con il paese aggiornato. `409` `inUse` (stesso formato) quando un'azienda o un punto vendita ha quel `countryCode` **e** quel `countryAreaCode`.
- **Registro attività:** `country.created|updated|deleted`, `countryArea.created|updated|deleted` (metadati `countryCode`, `areaCode`; risorsa `countryArea` con id `<paese>-<provincia>`, per esempio `IT-MI`).

### GET /v1/groups/{groupId}/places
La lista dei punti vendita (che alimenta i selettori e lo store dei dati di riferimento del backoffice) è descritta in "Punti vendita", con gli stessi campi `id`, `name`, `companyId` e `trashed` più quelli aggiunti dal passo 7A (stessa route, stesso percorso).

## Aziende (`/v1`)

L'azienda (`companies` del gruppo) è gestita **per intero**: oltre ai dati anagrafici, la fatturazione elettronica, la numerazione delle fatture, le banche, i buoni pasto, le impostazioni dell'app clienti e i media, con gli stessi tipi BSON che scrive il backoffice legacy (stringhe `''` in `fattura_elettronica`, array sempre presenti, interi Int32 o `null`, nessuna chiave sconosciuta rimossa). Le scritture passano dal servizio di scrittura (transazione sul database del gruppo e sulla copia del common, versione per `If-Match`). Tutte le route sono **route di gruppo**: `groupId` è verificato rispetto al perimetro **prima** del permesso (id malformato, inesistente o fuori perimetro: `404 NOT_FOUND`). Un'azienda inesistente, di un altro gruppo o fuori dal perimetro (un CA raggiunge solo la propria) è lo stesso `404`. Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN` (permesso mancante; il PA non ha permessi sulle aziende), `403 PASSWORD_CHANGE_REQUIRED`, `404 NOT_FOUND`, `413 PAYLOAD_TOO_LARGE` (body oltre 64 KB), `415`, `422 VALIDATION_ERROR` (per campo; `unknown` per le proprietà non previste, `forbiddenKey` per gli operatori).

**Permessi per ruolo.** PSA, D e SA leggono, creano, modificano, mettono nel cestino ed eliminano nel proprio perimetro (la matrice dell'utente restringe il SA); il CA legge e modifica **tutte le schede della propria azienda** ma non crea né cestina (`403`); il PA non ha permessi. L'eliminazione dal cestino ha il permesso `companies:delete` (stessi ruoli e tetti di `companies:trash`: PSA, D e SA, mai CA e PA; è derivato dal modulo `companies` della matrice come `users:delete` da `users`). **`hub`, `transmitter` (paese e codice), `status`, `expirationDate` e `invoiceNumbering.cervedLookup`** possono essere modificati solo da PSA e D: per SA e CA un valore **diverso** da quello attuale dà `403 FORBIDDEN` con `details: [{ "field": "eInvoicing.hub", "issue": "notAllowed" }, …]`, mentre rimandare il valore attuale è accettato (così il salvataggio unico può rinviare l'intero oggetto). Alla **creazione** il confronto è con i default (`status` `active`, `expirationDate`, `hub`, `transmitter.country` e `transmitter.code` `null`/`''`, `cervedLookup` `false`): inviare il default è accettato, un valore diverso dà lo stesso `403` per i ruoli non ammessi.

**Hub.** Valori ammessi: `null` (o `''`: nessuno), `aruba`, `aruba__<id esadecimale di un utente D attivo e non nel cestino>`. Il PSA sceglie qualsiasi valore ammesso; il D solo nessuno, `aruba` o `aruba__<proprio id>` (l'hub di un altro dealer è `403 notAllowed`); un valore attuale di un altro dealer resta invariato se il D non lo cambia. Un valore sconosciuto (forma errata, utente che non è un dealer, dealer nel cestino) è `422` con `issue: "incorrect"`. Nessuna verifica Aruba lato server.

**Rappresentazione** (la restituiscono `GET`, `POST`, `PATCH`, le `PUT` e `trash`/`restore`; i campi che il documento non ha o ha di tipo sbagliato sono `null`, `false`, `0` o `[]`, mai un `500`; le chiavi sconosciute del documento non sono mai restituite):
```json
{
  "data": {
    "id": "665f1c2e9b1d4a0012ab34b2", "groupId": "665f1c2e9b1d4a0012ab34a1",
    "name": "Azienda Esempio Srl", "vatNumber": "01114601006", "fiscalCode": null,
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "currency": "EUR", "email": "info@esempio.it", "phone": "+39 02 1234567",
    "status": "active", "trashed": false, "expirationDate": null,
    "createdAt": "2026-01-15T10:00:00.000Z", "updatedAt": "2026-11-13T09:30:00.000Z",
    "eInvoicing": {
      "hub": "aruba", "transmitter": { "country": "IT", "code": "01879020517" }, "eori": null, "pec": "pec@esempio.it", "recipientCode": "ABC1234",
      "professionalRegister": { "name": null, "number": null, "province": null, "date": null },
      "rea": { "office": "MI", "number": "123456", "shareCapital": "10000.50", "shareholders": "SU", "liquidation": "LN" },
      "taxRegime": "RF01"
    },
    "invoiceNumbering": { "position": "prefix", "values": [{ "name": "FE", "cash": true }], "lastInvoiceNumber": 120, "discountLines": true, "cervedLookup": false },
    "bankAccounts": [{ "id": "6a1b…", "name": "Banca", "iban": "IT60X0542811101000000123456", "abi": "05428", "cab": "11101", "bic": null, "default": true }],
    "mealVoucherIssuers": [{ "id": "6a1c…", "name": "Buoni Pasto", "cuts": [5, 10, null] }],
    "customerApp": {
      "enableLoginSignup": true, "showPrivacyPage": true, "showTermsPage": false,
      "ecommerce": { "status": true, "priceListId": "665f…", "minimumOrder": { "EUR": 25.5 }, "showProductRemainingQuantity": 3, "showProductAvailability": false, "…": "i 23 flag booleani di settings.ecommerce con i nomi del legacy (acceptOrderOutOfStock … enableFidelity)" }
    },
    "media": { "internalFileName": "", "externalUrl": "", "customersAppLogoLight": { "_id": "f00d", "basename": "logo.png", "extension": "png", "filename": "logo", "mimetype": "image/png", "title": null, "alt": null, "dirname": "/media/image", "type": "image", "filectime": 1700000000000 }, "customersAppLogoDark": null }
  }
}
```
Mapping dei nomi: `vatNumber` = `code`, `fiscalCode` = `code2` (`''` e `null` si leggono `null`), `address.street/postcode/city/province/country` = `address/postcode/city/countryAreaCode/countryCode`, `currency` = `currencyCode`, `phone` = `telephone`, `status` = `active`/`disabled` dal booleano, `trashed` = `trash`, `eInvoicing` = `fattura_elettronica` (16 chiavi stringa; `''` si legge `null`, `null` si scrive `''`), `invoiceNumbering.position/values` = `invoicesPS`/`invoicesPSValues`, `invoiceNumbering.lastInvoiceNumber/discountLines` = `settings.global.*`, `invoiceNumbering.cervedLookup` = `settings.api.cerved`, `bankAccounts` = `banks` (`abi`, `cab`, `bic` `''` → `null`), `mealVoucherIssuers` = `ticketsSuppliers`, `customerApp` = `settings.global.{enableLoginSignup,showPrivacyPage,showTermsPage}` e `settings.ecommerce` (`priceListId` = `listId`, `minimumOrder` = `minAmount`, riletto come `{ "<valuta>": numero }` e scritto come `{ code, value }`), `media` = `medias.images`.

### GET /v1/groups/{groupId}/companies
- **Autenticazione e permesso:** Bearer backoffice, `companies:read`
- **Ruoli:** PSA, D e SA nel proprio perimetro, CA le proprie aziende; il PA non ha `companies:read` (`403`)
- **Query:** parametri di lista (`sort`: `name`, default, `vatNumber` (la partita IVA), `city`, `expirationDate`, ciascuno anche con `-`; un valore mancante o di tipo diverso viene per primo in ordine crescente e per ultimo in decrescente, con l'id come spareggio; `q` cerca nel nome e nella partita IVA); `trashed` (`true` per il cestino; default `false`); `ids` (da 1 a 100 id separati da virgola, duplicati e maiuscole ignorati: risolve le aziende già scelte, sempre nel perimetro); `status` (`active`, `disabled`); `country` (ISO alpha-2 maiuscolo); `province` (codice, 1–10 caratteri). Letta dalle copie nel database common.
- **Risposta:** `200`; `vatNumber`, `city`, `province` e `country` sono `null` se mancanti
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab34b2", "name": "Azienda Esempio Srl", "vatNumber": "01114601006", "city": "Milano", "province": "MI", "country": "IT", "status": "active", "trashed": false, "trashedAt": null, "expirationDate": "2030-01-01T00:00:00.000Z" } ], "page": { "limit": 50, "next": null } }
  ```
  `id`, `name` e `trashed` sono i campi che usa `ReferenceStore` del backoffice, invariati. `expirationDate` (fine della licenza, già nel dettaglio azienda e nel `sort` della lista) è un istante ISO 8601, `null` se manca o non è una data valida; non è un dato riservato (lo vede chi legge l'elenco, come nel dettaglio).
- **Errori:** comuni; `422` per parametri non validi
- **Cache:** `ETag` debole e `304` con `If-None-Match` (vedi "Liste")

### GET /v1/companies
- **Autenticazione e permesso:** Bearer backoffice, `companies:read` (rotta di piattaforma, senza gruppo nel percorso)
- **Ruoli:** **PSA** (tutti i gruppi, compresi quelli nel cestino e i demo) e **D** (i gruppi del suo perimetro, cioè i gruppi disponibili del dealer); ogni altro ruolo, e la chiave di negozio, `403 FORBIDDEN`. Il perimetro lo calcola sempre il server dal chiamante: `groupId` e `dealerId` lo possono solo restringere.
- **Query:** come l'elenco del gruppo (`limit`, `cursor`, `sort`: `name`, `vatNumber`, `city`, `expirationDate`, anche con `-`; `q` su nome e partita IVA; `trashed`, `status`, `country`, `province`), **senza `ids`**, con `limit` da 1 a **100** (default 50) e in più `groupId` (24 caratteri esadecimali; un gruppo fuori dal perimetro dà una lista **vuota**, non un errore) e `dealerId` (24 caratteri esadecimali, solo il PSA: un D riceve `403 FORBIDDEN`; restringe ai gruppi di quel dealer, in qualunque stato). Un parametro sconosciuto, un valore non valido o un parametro ripetuto è `422`. Le aziende nel cestino seguono `trashed` come nell'elenco del gruppo.
- **Risposta:** `200`; le stesse voci dell'elenco del gruppo, più `groupId` e `groupName` (il nome del gruppo, cercato solo per i gruppi della pagina; `""` se il gruppo non ha un nome, `null` se il gruppo non esiste). Ordine, cursore e `page` come nell'elenco del gruppo. Letta dalle copie nel database common, mai le credenziali.
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab34b2", "name": "Azienda Esempio Srl", "vatNumber": "01114601006", "city": "Milano", "province": "MI", "country": "IT", "status": "active", "trashed": false, "trashedAt": null, "expirationDate": null, "groupId": "665f1c2e9b1d4a0012ab3400", "groupName": "Gruppo Esempio" } ], "page": { "limit": 50, "next": null } }
  ```
- **Errori:** comuni; `403 FORBIDDEN`; `422` (`cursor`/`format` per un cursore non valido per l'ordinamento); `503 SERVICE_UNAVAILABLE` se la lettura supera il tempo massimo
- **Cache:** `ETag` debole e `304` con `If-None-Match` (vedi "Liste")
- **Dettaglio e scritture** restano sulle rotte del gruppo (`/v1/groups/{groupId}/companies/{companyId}`…). La lettura non è registrata nel log delle attività (come `GET /v1/users` e la diagnostica).

### POST /v1/groups/{groupId}/companies
- **Autenticazione e permesso:** Bearer backoffice, `companies:create`
- **Ruoli:** PSA, D e SA (CA e PA `403`); il gruppo viene dal percorso
- **Header:** `Idempotency-Key` obbligatorio (UUID; stesse regole dei punti vendita, vedi "Idempotenza" in "Punti vendita")
- **Body** (`application/json`, massimo 64 KB): `name` (1–150), `vatNumber` (1–30), `address` (`street` 1–150, `postcode` 1–20, `city` 1–100, `country` ISO alpha-2 maiuscolo **obbligatori**, `province` opzionale fino a 10) sono obbligatori; opzionali `fiscalCode`, `currency` (default `EUR`), `email`, `phone` (fino a 30), `status` (`active` default), `expirationDate` (data o istante ISO 8601, `null` di default: mai l'epoca del legacy) e i blocchi `eInvoicing`, `invoiceNumbering`, `bankAccounts`, `mealVoucherIssuers`, `customerApp`, `media` con i campi che si vogliono impostare (gli altri hanno i default del legacy: `fattura_elettronica` con le 16 chiavi `''` e `regime_fiscale` `RF01`, `settings` completo con le 27 chiavi `ecommerce`, `banks`, `ticketsSuppliers` e `invoicesPSValues` vuoti, `invoicesPS` `null`, `medias.images` con le quattro chiavi). Gli id di banche e fornitori non si inviano alla creazione (li genera il server: 24 caratteri esadecimali); un id inviato è `422 incorrect`.
  ```json
  { "name": "Azienda Esempio Srl", "vatNumber": "01114601006", "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "email": "info@esempio.it", "bankAccounts": [{ "name": "Banca", "iban": "IT60 X054 2811 1010 0000 0123 456", "default": true }] }
  ```
- **Validazione:** vedi "Regole di validazione delle aziende" più sotto.
- **Header particolari:** `Location: /v1/groups/{groupId}/companies/{companyId}` e `ETag`
- **Risposta:** `201` con l'azienda (rappresentazione completa)
- **Errori:** comuni; `403 FORBIDDEN` (CA, PA; SA con `notAllowed`); `409 CONFLICT` con `details: [{ "field": "vatNumber", "issue": "taken" }]` se un'altra azienda del gruppo non nel cestino ha la stessa partita IVA normalizzata (spazi tolti, maiuscole, prefisso `IT` davanti a 11 cifre); `422`

### GET /v1/groups/{groupId}/companies/{companyId}
- **Autenticazione e permesso:** Bearer backoffice, `companies:read`
- **Risposta:** `200` con l'azienda (anche nel cestino), `ETag` forte = versione del documento del **database del gruppo** (non della copia), cioè quella che `If-Match` si aspetta
- **Errori:** comuni; `404 NOT_FOUND` identico per azienda inesistente, di un altro gruppo o (CA) di un'altra azienda; `422` per `companyId` malformato

### PATCH /v1/groups/{groupId}/companies/{companyId}
Il **salvataggio unico**: qualsiasi sottoinsieme dei campi generali e dei blocchi.
- **Autenticazione e permesso:** Bearer backoffice, `companies:update`; **`If-Match` obbligatorio**
- **Body** (massimo 64 KB): gli stessi campi della creazione, tutti opzionali (`address` e i blocchi accettano un sottoinsieme dei propri campi, anche nei sotto-oggetti `transmitter`, `professionalRegister`, `rea`, `ecommerce`); gli array (`bankAccounts`, `mealVoucherIssuers`, `invoiceNumbering.values`) sono sostituiti **per intero**; un body vuoto è `422` (`(body)` `required`). Si scrivono solo i campi il cui valore **differisce** da quello memorizzato: rimandare l'intero oggetto ricevuto da `GET` non cambia nulla (e restituisce lo stesso `ETag`).
- **Id di banche e fornitori:** un id già presente nell'azienda si conserva, un elemento senza id ne riceve uno dal server, un id sconosciuto o ripetuto è `422 incorrect` (`bankAccounts.N.id`).
- **`minimumOrder`:** le chiavi sono valute del gruppo (altrimenti `422 incorrect`, salvo un valore invariato); le chiavi già presenti di altre valute si conservano intatte.
- **Logo:** `customersAppLogoLight`/`Dark` accettano `null` (rimozione), il descrittore che l'azienda ha già (restituito da `GET`, invariato) oppure **`{ "imageId": "<24 esadecimali>" }`**, l'id di un'immagine del gruppo caricata con `POST …/media/images` (vedi "Media"). Il server costruisce il descrittore dall'immagine memorizzata, come il Media Manager del legacy (la directory è sempre `/media/image`, mai quella del documento; `_id`, `dirname`, `basename`, `extension`, `filename`, `mimetype`, `filectime`, `mmThumb: {}`, `type`, `title`, `alt`); il **CA** può usare solo un'immagine che appartiene all'azienda di cui imposta il logo (`companyId` uguale), gli altri ruoli qualunque immagine del gruppo; un'immagine inesistente, nel cestino, di un altro gruppo, non utilizzabile dal chiamante o non utilizzabile come logo (nome del file non semplice, tipo che non è `image/*`, estensione non valida) è `422` con `issue: "incorrect"` sul campo del logo; un oggetto con `imageId` e altre chiavi è `422 unknown`; un altro descrittore è `422 notAllowed`. Vale anche per la creazione, per `PUT …/media` e per `PATCH`.
- **Risposta:** `200` con l'azienda aggiornata e il nuovo `ETag`
- **Errori:** comuni; `403` (`notAllowed`); `404`; `409 CONFLICT` (`vatNumber` `taken`; oppure un blocco del documento memorizzato che non è un oggetto, per esempio `settings: null`, con un messaggio: la scrittura fallisce e non cambia nulla); `412 PRECONDITION_FAILED` (versione cambiata, anche da una scrittura del legacy dopo la lettura); `422` (`If-Match` mancante o non valido, regole di validazione)
- Un blocco mancante o vuoto nel documento (`settings: {}`) viene completato con i default delle chiavi che la richiesta non imposta; ogni altra chiave sconosciuta del documento resta com'è. Ogni scrittura registra `company.updated` nel registro delle attività con i **nomi** dei campi o blocchi cambiati e mai i valori.

### GET /v1/groups/{groupId}/companies/e-invoicing-hubs
- **Autenticazione e permesso:** Bearer backoffice, `companies:update` (route di gruppo)
- **Risposta:** `200` con `{ "data": [ { "value": "aruba", "label": "Aruba" }, { "value": "aruba__<id del dealer>", "label": "<ragione sociale del dealer, altrimenti nome e cognome>" } ] }`: gli hub che il chiamante può impostare in `eInvoicing.hub`, con la **stessa** regola della scrittura. Il PSA riceve `aruba` e tutti i dealer attivi (utenti `D` abilitati e non nel cestino, al più 500, ordinati per etichetta); il D `aruba` e se stesso; il SA e il CA una lista vuota (non possono cambiare l'hub). Non è paginata.
- **Errori:** comuni; `403` (permesso); `404` (gruppo fuori perimetro)

### PUT /v1/groups/{groupId}/companies/{companyId}/e-invoicing
### PUT …/invoice-numbering
### PUT …/bank-accounts
### PUT …/meal-voucher-issuers
### PUT …/customer-app
### PUT …/media
Sostituiscono **un blocco intero**, con le stesse regole, gli stessi errori e la stessa risposta di `PATCH` (`If-Match` obbligatorio, `companies:update`). Il body è il blocco come lo restituisce `GET`, con **tutte** le chiavi obbligatorie (anche dei sotto-oggetti): `bank-accounts` e `meal-voucher-issuers` sono array (anche `[]`). Corrispondenze: `e-invoicing` → `eInvoicing`; `invoice-numbering` → `invoiceNumbering`; `bank-accounts` → `bankAccounts`; `meal-voucher-issuers` → `mealVoucherIssuers`; `customer-app` → `customerApp`; `media` → `media`. In `media` solo `internalFileName` (vuoto o un nome di file semplice, `^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$` senza `..`), `externalUrl` (vuoto o URL `http(s)` fino a 2048) e i logo a `null` o al descrittore attuale.
  ```json
  { "position": "suffix", "values": [{ "name": "FE", "cash": true }, { "name": "NC", "cash": false }], "lastInvoiceNumber": 120, "discountLines": false, "cervedLookup": false }
  ```

### POST /v1/groups/{groupId}/companies/{companyId}/trash
### POST /v1/groups/{groupId}/companies/{companyId}/restore
- **Autenticazione e permesso:** Bearer backoffice, `companies:trash`; **`If-Match` obbligatorio**; senza body
- **Ruoli:** PSA, D e SA (il CA `403`). Il ripristino ricontrolla la partita IVA: `409` con `details: [{ "field": "vatNumber", "issue": "taken" }]` se nel frattempo un'altra azienda attiva del gruppo l'ha presa. I punti vendita dell'azienda **mantengono il riferimento**.
- **Risposta:** `200` con l'azienda e il nuovo `ETag`
- **Errori:** comuni; `404`; `409 CONFLICT` se è già nel cestino (`trash`) o non lo è (`restore`); `412`; `422` (`If-Match`)

### POST /v1/groups/{groupId}/companies/trash
- **Autenticazione e permesso:** Bearer backoffice, `companies:trash` (PSA, D e SA; il CA `403`). Body `{ "ids": ["<24 esadecimali>", …] }` (1–100 id, nessun'altra chiave), limite di 8 KB.
- **Comportamento:** cestino in blocco, ogni azienda come `…/companies/{companyId}/trash`. Ogni id passa dalle stesse regole dell'operazione singola (permesso, perimetro, stato, scritture e registro attività), con la versione letta dal server in quel momento al posto dell'`If-Match` (la scrittura la ricontrolla comunque in modo atomico); un rifiuto salta l'elemento e non ferma gli altri. Gli id ripetuti contano una volta. Nessuna `Idempotency-Key`: ripetere la chiamata dà `skipped` sugli elementi già fatti. Un guasto (`503`) interrompe la chiamata: non è un esito per elemento.
- **Risposta:** `200` con `{ data: { results: [{ id, outcome: "trashed" } | { id, outcome: "skipped", issue }] } }` nell'ordine degli id. `issue`: `notFound` (inesistente, di un altro gruppo o fuori perimetro), `forbidden`, `alreadyTrashed`, `conflict` (cambiata nel frattempo).
- **Rate limit:** `trashAdmin:user` (`RATE_LIMIT_TRASH_ADMIN_PER_USER`, default 30 al minuto per utente, come le operazioni in blocco del cestino); una chiamata conta come una richiesta.
- **Errori:** comuni; `403`; `404` (gruppo); `422` (body, più di 100 id); `429`

### DELETE /v1/groups/{groupId}/companies/{companyId}
- **Autenticazione e permesso:** Bearer backoffice, `companies:delete`; **`If-Match` obbligatorio**
- **Comportamento:** elimina per sempre un'azienda **dal cestino** (database del gruppo e copia, nella stessa transazione). Registra `company.deleted`.
- **Risposta:** `204` senza body
- **Errori:** comuni; `404`; `409 CONFLICT` se non è nel cestino, oppure con `details: [{ "field": "places", "issue": "referenced" }]` se un punto vendita del gruppo (anche nel cestino) ha ancora questa `companyId` (confrontata sia come ObjectId sia come stringa esadecimale); `412`; `422` (`If-Match`)

### Regole di validazione delle aziende
Rigorose in scrittura, tolleranti in lettura. Un campo si controlla quando **cambia** (o alla creazione): un'azienda con dati legacy che non rispettano una regola resta modificabile in ciò che la regola non tocca.
- **Paese e provincia:** `address.country` deve esistere nella collection `countries` (`incorrect`); `address.province` è `''` oppure uno dei codici delle aree del paese quando il paese le elenca (`incorrect`), altrimenti testo libero fino a 10 caratteri.
- **Partita IVA** (`vatNumber`): per `country` `IT` 11 cifre con la cifra di controllo, con prefisso `IT` facoltativo conservato come inviato; per gli altri paesi 2–30 caratteri **ASCII stampabili** (`format`; niente caratteri invisibili o spazi Unicode). Anche il codice fiscale non italiano è ASCII stampabile. **Codice fiscale** (`fiscalCode`): `null`/`''`, oppure per `IT` 11 cifre con controllo o 16 caratteri con il carattere di controllo (convertito in maiuscolo), per gli altri paesi fino a 30 caratteri (`format`). Cambiare il paese riverifica la partita IVA e il codice fiscale memorizzati.
- **Valuta:** tra le valute del gruppo (`incorrect`; se manca alla creazione vale `EUR`, e il gruppo deve averla: `required`). **Listino dell'e-commerce** (`priceListId`): `null` o un listino attivo del gruppo (`incorrect`).
- **`email`, `eInvoicing.pec`:** sintassi e-mail o `null`; `phone` fino a 30 caratteri o `null`.
- **`eInvoicing`:** `recipientCode` `null` o 6–7 caratteri alfanumerici (convertiti in maiuscolo); `taxRegime` `null`, `RF01`, `RF02`, `RF04`–`RF19`; `rea.office` e `professionalRegister.province` `null` o una sigla di provincia italiana; `rea.shareholders` `SU`/`SM`; `rea.liquidation` `LS`/`LN`; `rea.shareCapital` `null` o testo decimale con al più due decimali; `professionalRegister.date` `null` o `YYYY-MM-DD` esistente; `transmitter.country` `null` o ISO alpha-2; `''` equivale a `null`.
- **`invoiceNumbering`:** `values` fino a 50 elementi con `name` univoco di 1–50 caratteri e al più uno con `cash: true` (`incorrect` sul campo dell'elemento ripetuto); `lastInvoiceNumber` `null` o intero da 0 a 2147483647 (scritto come Int32).
- **`bankAccounts`:** fino a 20; `iban` obbligatorio, normalizzato (spazi tolti, maiuscolo) con il checksum ISO 13616 (`format`); `abi` e `cab` `null`/`''` o 5 cifre; `bic` `null`/`''` o 8/11 caratteri; `name` fino a 100; al più un `default` true. **L'IBAN è restituito a chi legge l'azienda e non compare mai nei log né nel registro delle attività.**
- **`mealVoucherIssuers`:** fino a 50; `name` 1–100; `cuts` fino a 50 numeri ≥ 0 o `null` (importo libero).
- **`customerApp.ecommerce`:** l'insieme esatto delle chiavi (27 con `priceListId` e `minimumOrder`), booleani e numeri ≥ 0; `minimumOrder` ha al più 10 valute (codici di 3 lettere maiuscole).
- I numeri interi nell'intervallo Int32 sono scritti come Int32, gli altri come Double (come il legacy).

## Punti vendita (`/v1`)

Passo 7A: il punto vendita (`places` del gruppo) con le schede **Generale**, **Licenza** e **Orari**, la lista, la creazione, il cestino, l'eliminazione e la duplicazione. Le schede delle impostazioni (cassa, stampe, pagamenti, sale, prenotazioni, asporto, self ordering, kiosk, appuntamenti, display, fidelity, tabacchi, media: passo 7B, vedi "Impostazioni del punto vendita") sono nella stessa rappresentazione; la chiave di negozio (passo 7C) arriva dopo. Come per le aziende, le scritture passano dal servizio di scrittura (transazione sul database del gruppo e sulla copia del common, `groups.places` ricalcolato, `reserve_with_google`), con gli stessi tipi BSON che scrive il vecchio backoffice (`prepareData`); tutto ciò che il backend non possiede (le chiavi che il POS scrive dentro un elemento di una lista, `info` e `status` di un dispositivo, `view.subtables` di una sala, e ogni chiave sconosciuta o storica) **non viene mai restituito né toccato**. Dal passo 7F il dettaglio comprende anche dispositivi, postazioni comanda, sale, depositi, integrazioni (credenziali **mai restituite**: solo i flag `…Set`) e impostazioni rivenditore (solo PSA e D). Tutte le route sono **route di gruppo** (`groupId` verificato rispetto al perimetro prima del permesso). Un punto vendita inesistente, di un altro gruppo o fuori dal perimetro (un CA raggiunge i punti vendita delle proprie aziende, un PA il proprio) è lo stesso `404`. Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `404 NOT_FOUND`, `413 PAYLOAD_TOO_LARGE` (body oltre 256 KB), `415`, `422 VALIDATION_ERROR` (per campo; `unknown` per le proprietà non previste, `forbiddenKey` per gli operatori).

**Permessi per ruolo.** Solo **PSA e D creano e duplicano** i punti vendita (`places:create` è nel loro tetto soltanto: il SA non li crea, `403`). PSA, D e SA leggono, modificano, mettono nel cestino ed eliminano nel proprio perimetro (la matrice dell'utente restringe il SA); il CA e il PA leggono e modificano (tutte le schede del punto vendita, il CA quelli delle proprie aziende, il PA il proprio) ma non creano né cestinano né eliminano (`403`). `places:trash` e il nuovo `places:delete` sono nel tetto di PSA, D e SA soltanto. Un utente con la matrice legacy `places.w` ottiene solo i permessi del tetto del proprio ruolo.

**Idempotenza.** `POST …/places` e `POST …/places/{placeId}/duplicate` (come `POST …/companies`) richiedono l'header **`Idempotency-Key`** con un UUID: senza è `422` (`field: "Idempotency-Key"`, `issue: "required"`), non valido `422` `format`. La stessa chiave con lo stesso body dà **la stessa risposta salvata** (stato, body, `Location`, `ETag`) e non crea nulla; la stessa chiave con un body diverso dà `409` (`issue: "reused"`); mentre la prima richiesta è ancora in corso una seconda con la stessa chiave dà `409`. Le chiavi sono per utente e per route (percorso compreso) e durano 24 ore; una richiesta che fallisce libera la chiave, così si può rinviare. La risposta salvata è quella già priva di credenziali.

**Campi riservati.** `license.plan` e `license.sentry`: solo PSA; **alla creazione il piano lo sceglie anche il D, ma solo tra `basic`, `advanced`, `enterprice` e `tgm-secondary`**: `desk-secondary` è del solo PSA, anche alla creazione (`403 notAllowed` per il D). `license.expirationDate` e `license.status`: PSA e D. Per i ruoli non ammessi un valore **diverso** da quello attuale dà `403 FORBIDDEN` con `details: [{ "field": "license.plan", "issue": "notAllowed" }, …]`; rimandare il valore attuale è accettato (così il salvataggio unico può rinviare l'intero oggetto). Alla creazione il confronto è con i default (`plan` `basic`, `expirationDate` `null`, `status` `active`, `sentry` `false`). Un piano storico (`professional`, `''`) resta finché un PSA non lo cambia, e si può rimandare invariato.

**Rappresentazione** (la restituiscono `GET`, `POST`, `PATCH`, le `PUT`, `trash`, `restore` e `duplicate`; oltre ai campi qui sotto ci sono i tredici blocchi delle impostazioni del passo 7B, descritti più avanti; i campi che il documento non ha o ha di tipo sbagliato sono `null`, `false` o `[]`, mai un `500`, nemmeno sui `null` che il legacy lascia sull'indirizzo di un punto vendita cestinato):
```json
{
  "data": {
    "id": "665f1c2e9b1d4a0012ab34b3", "groupId": "665f1c2e9b1d4a0012ab34a1",
    "name": "Bar Roma", "companyId": "665f1c2e9b1d4a0012ab34b2",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "contactName": "Mario Rossi", "email": "bar@esempio.it", "phone": "+39 02 1234567",
    "priceListId": "665f…", "ecommercePriceListId": null, "invoiceSeries": "FE",
    "priceLists": [{ "id": "665f…", "allYouCanEat": true, "ayceCode1": "12", "ayceCode2": null }],
    "trashed": false, "createdAt": "2026-01-15T10:00:00.000Z", "updatedAt": "2026-11-13T09:30:00.000Z",
    "license": { "plan": "advanced", "expirationDate": "2030-01-01T00:00:00.000Z", "status": "active", "sentry": false },
    "openingHours": {
      "timezone": "Europe/Rome",
      "week": { "0": { "active": false, "values": [] }, "1": { "active": true, "values": [{ "start": "09:00", "end": "18:00" }] }, "2": "…", "3": "…", "4": "…", "5": "…", "6": "…" },
      "special": { "2026-12-25": { "closed": true, "values": [] } },
      "deliveryTime": { "week": { "0": "…", "…": "…" }, "special": {} }
    }
  }
}
```
Mapping dei nomi: `address.street/postcode/city/province/country` = `address/postcode/city/countryAreaCode/countryCode`, `contactName` = `contact`, `phone` = `telephone`, `priceListId` = `listId`, `ecommercePriceListId` = `ecommerceListId`, `invoiceSeries` = `invoicePS` (il nome di una serie dell'azienda, `null`, oppure `false` dove il legacy lo ha memorizzato così: un valore che si può rimandare invariato ma non impostare), `priceLists` = `general.priceLists`, `trashed` = `trash`, `license.plan/expirationDate/status/sentry` = `plan/expirationDate/status/platform.sentry` (`plan` è il valore memorizzato così com'è, anche storico; `status` `active`/`disabled` dal booleano), `openingHours.timezone` = `timezone`, `week` = `openingTime.weekGeneric` (sempre le sette chiavi `0` = domenica … `6`, ciascuna `{ active, values: [{ start, end }] }` con orari `HH:mm`), `special` = `openingTime.daySpecial` (solo le chiavi `YYYY-MM-DD`, `{ closed, values }`), `deliveryTime` = `delivery.time` (stessa forma).

### GET /v1/groups/{groupId}/places
- **Autenticazione e permesso:** Bearer backoffice, `places:read`
- **Ruoli:** PSA, D e SA nel proprio perimetro, CA i punti vendita delle proprie aziende, PA il proprio
- **Query:** parametri di lista (`sort`: `name` (default), `expirationDate`, `city`, `plan`, ciascuno anche con `-`; l'ordinamento è applicato **prima** della paginazione, con l'id come spareggio stabile; senza data i punti vendita vengono per primi in ordine crescente e per ultimi in ordine decrescente; `q` cerca nel nome e nella città, come testo letterale senza distinguere le maiuscole); `trashed` (`true` per il cestino; default `false`); `companyId`; `ids` (da 1 a 100 id separati da virgola, duplicati e maiuscole ignorati: risolve i punti vendita già scelti, sempre nel perimetro; un id fuori perimetro non è restituito); `status` (`active`, `disabled`); `plan` (il piano memorizzato, `^[A-Za-z0-9_-]{1,30}$`); `country` (ISO alpha-2 maiuscolo); `province` (1–10 caratteri). Un'azienda fuori dal perimetro del chiamante non dà errore: la lista è **vuota**. Letta dalle copie nel database common.
- **Risposta:** `200`; `companyId`, `plan`, `city`, `province`, `country` ed `expirationDate` sono `null` se mancanti o di tipo sbagliato
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab34b3", "name": "Bar Roma", "companyId": "665f1c2e9b1d4a0012ab34b2", "trashed": false, "plan": "advanced", "status": "active", "city": "Milano", "province": "MI", "country": "IT", "expirationDate": "2030-01-01T00:00:00.000Z" } ], "page": { "limit": 50, "next": null } }
  ```
  `id`, `name`, `companyId` e `trashed` sono i campi che usa `ReferenceStore` del backoffice, invariati.
- **Errori:** comuni; `404 NOT_FOUND` (gruppo); `422` per parametri non validi (`cursor`/`format` per un cursore non valido per l'ordinamento)
- **Cache:** `ETag` debole e `304` con `If-None-Match` (vedi "Liste")

### GET /v1/places
- **Autenticazione e permesso:** Bearer backoffice, `places:read` (rotta di piattaforma, senza gruppo nel percorso)
- **Ruoli:** **PSA** (tutti i gruppi, compresi quelli nel cestino e i demo) e **D** (i gruppi del suo perimetro); ogni altro ruolo, e la chiave di negozio, `403 FORBIDDEN`. Il perimetro lo calcola sempre il server: `groupId` e `dealerId` lo possono solo restringere.
- **Query:** come l'elenco del gruppo (`limit`, `cursor`, `sort`: `name`, `expirationDate`, `city`, `plan`, anche con `-`; `q` su nome e città; `trashed`, `companyId`, `status`, `plan`, `country`, `province`), **senza `ids`**, con `limit` da 1 a **100** (default 50) e in più `groupId` e `dealerId` (solo il PSA; un D riceve `403 FORBIDDEN`), con le stesse regole di `GET /v1/companies`. Un `groupId` o un `companyId` fuori dal perimetro dà una lista **vuota**. Un parametro sconosciuto o non valido è `422`.
- **Risposta:** `200`; le stesse voci dell'elenco del gruppo, più `groupId` e `groupName` (come `GET /v1/companies`). Il nome dell'azienda non c'è (come nell'elenco del gruppo). Letta dalle copie nel database common, mai le integrazioni, i dispositivi o altre credenziali.
  ```json
  { "data": [ { "id": "665f1c2e9b1d4a0012ab34b3", "name": "Bar Roma", "companyId": "665f1c2e9b1d4a0012ab34b2", "trashed": false, "trashedAt": null, "plan": "advanced", "status": "active", "city": "Milano", "province": "MI", "country": "IT", "expirationDate": "2030-01-01T00:00:00.000Z", "groupId": "665f1c2e9b1d4a0012ab3400", "groupName": "Gruppo Esempio" } ], "page": { "limit": 50, "next": null } }
  ```
- **Errori:** comuni; `403 FORBIDDEN`; `422`; `503 SERVICE_UNAVAILABLE`
- **Cache:** `ETag` debole e `304` con `If-None-Match` (vedi "Liste")
- **Dettaglio e scritture** restano sulle rotte del gruppo (`/v1/groups/{groupId}/places/{placeId}`…).

### POST /v1/groups/{groupId}/places
- **Autenticazione e permesso:** Bearer backoffice, `places:create`
- **Ruoli:** PSA e D (SA, CA e PA `403`); il gruppo viene dal percorso
- **Header:** `Idempotency-Key` obbligatorio (vedi "Idempotenza")
- **Body** (`application/json`, massimo 256 KB): `name` (1–150), `companyId` (24 esadecimali: un'azienda **del gruppo**, non nel cestino e nel perimetro del chiamante) e `address` (`street` 1–150, `postcode` 1–20, `city` 1–100, `country` ISO alpha-2 maiuscolo **obbligatori**, `province` opzionale fino a 10) sono obbligatori; opzionali `contactName` (fino a 100), `email`, `phone` (fino a 30), `priceListId`, `ecommercePriceListId`, `invoiceSeries`, `priceLists` (fino a 50 elementi `{ id, allYouCanEat?, ayceCode1?, ayceCode2? }` con id univoci), `license` (`plan`, `expirationDate`, `status`), `dealerSettings` (`sentry`, `serverIp`, `connectorAddress`), `integrations` e `openingHours` (`timezone`, `week`, `special`, `deliveryTime`) con i campi che si vogliono impostare. **Il documento creato è il punto vendita completo nella forma che salva il vecchio backoffice**, con tutti i blocchi e i loro default (impostazioni di cassa, stampe, pagamenti, sale e prenotazioni, asporto e consegna, self ordering, kiosk con `mode` `sale`, appuntamenti, display, fidelity, tabacchi, media, `integrations.*` con tutti gli interruttori spenti e nessuna credenziale, `platform: { sentry }`, `server: { ip: null }`), `plan` `basic`, `timezone` `Europe/Rome`, le due settimane (orari e consegna) di sette giorni chiusi, **un deposito** `{ id, name: "Deposito 1", cash: true, ecommerce: false }`, `status` `active`, `expirationDate` `null` (mai l'epoca del legacy). Il listino delle vendite scelto è sempre tra i listini del punto vendita (`priceLists`), come fa il vecchio backoffice.
  ```json
  { "name": "Bar Roma", "companyId": "665f1c2e9b1d4a0012ab34b2", "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "priceListId": "665f…", "license": { "plan": "advanced", "expirationDate": "2030-01-01" } }
  ```
- **Header particolari:** `Location: /v1/groups/{groupId}/places/{placeId}` e `ETag`
- **Risposta:** `201` con il punto vendita (rappresentazione completa)
- **Errori:** comuni; `403 FORBIDDEN` (SA, CA, PA; D con `notAllowed` sui campi riservati); `409` (chiave riusata con un altro body o richiesta con la stessa chiave in corso); `422` (`Idempotency-Key` mancante o non valido, regole di validazione più sotto; `companyId` `incorrect` se l'azienda non è del gruppo, è nel cestino, non esiste o è fuori dal perimetro)

### GET /v1/groups/{groupId}/places/{placeId}
- **Autenticazione e permesso:** Bearer backoffice, `places:read`. Una **chiave di negozio** riceve `403 FORBIDDEN` (per il server di negozio il punto vendita si legge solo da `GET /v1/store-context/place`, con le credenziali in chiaro).
- **Risposta:** `200` con il punto vendita (anche nel cestino), `ETag` forte = versione del documento del **database del gruppo** (non della copia), cioè quella che `If-Match` si aspetta. **Non restituisce mai una credenziale** (le credenziali di integrazioni e dispositivi sono solo scrivibili: la risposta ha `<chiave>Set: true|false`), né le chiavi che scrive il POS negli elementi. `dealerSettings` (indirizzo del server di negozio e del Connector, Sentry) è nella risposta **solo per PSA e D**; il negozio lo riceve da `GET /v1/store-context/place`, non da questa route.
- **Errori:** comuni; `404 NOT_FOUND` identico per punto vendita inesistente, di un altro gruppo o fuori dal perimetro; `422` per `placeId` malformato

### PATCH /v1/groups/{groupId}/places/{placeId}
Il **salvataggio unico** delle schede Generale, Licenza e Orari: qualsiasi sottoinsieme dei campi e dei blocchi.
- **Autenticazione e permesso:** Bearer backoffice, `places:update`; **`If-Match` obbligatorio**
- **Body** (massimo **1 MB**, per le sale con i tavoli): gli stessi campi della creazione più i blocchi di lista (`devices`, `printStations`, `rooms`, `storages`), tutti opzionali (`address`, `license` e `openingHours` accettano un sottoinsieme dei propri campi, anche `deliveryTime`); gli elenchi e le settimane (`priceLists`, `openingHours.week`, `openingHours.deliveryTime.week`) sono sostituiti **per intero**, i giorni speciali (`special`) si sostituiscono come mappa (le date non inviate vengono rimosse, le chiavi che non sono date restano); un body vuoto è `422` (`(body)` `required`). Si scrivono solo i campi il cui valore **differisce** da quello memorizzato: rimandare l'intero oggetto ricevuto da `GET` non cambia nulla (e restituisce lo stesso `ETag`). Ogni valore si scrive **per percorso puntato** (`general.priceLists`, `platform.sentry`, `openingTime.weekGeneric`…): le altre chiavi dei blocchi, anche scritte dal POS o dal legacy, restano com'erano; un blocco mancante o vuoto viene completato con i default delle chiavi che la richiesta non imposta.
- **Perimetro del cambio di azienda:** `companyId` può cambiare solo verso un'azienda dello stesso gruppo, non nel cestino e nel perimetro del chiamante (il CA solo tra le proprie aziende, il PA non può cambiarla): altrimenti `422 incorrect`.
- **Risposta:** `200` con il punto vendita aggiornato e il nuovo `ETag`
- **Errori:** comuni; `403` (`notAllowed`); `404`; `409 CONFLICT` (un blocco del documento memorizzato che non è un oggetto, per esempio `platform: "web"` quando si scrive `dealerSettings.sentry`: nulla viene scritto); `412 PRECONDITION_FAILED` (versione cambiata, anche da una scrittura del legacy a un campo posseduto dopo la lettura; una scrittura del POS a `devices[i].info` o `devices[i].status` o ad altre chiavi non possedute **non** cambia la versione; una a `rooms` (la riscrive intera) **sì**, come una a `suspendedToday`); `422` (`If-Match` mancante o non valido, regole di validazione)
- Ogni scrittura registra `place.updated` nel registro delle attività con i **nomi** dei campi o blocchi cambiati (`license`, `openingHours`, `address.city`, `priceLists`…) e mai i valori.

### PUT /v1/groups/{groupId}/places/{placeId}/license
### PUT …/opening-hours
Sostituiscono **un blocco intero**, con le stesse regole, gli stessi errori e la stessa risposta di `PATCH` (`If-Match` obbligatorio, `places:update`; per la licenza valgono i campi riservati). Il body è il blocco come lo restituisce `GET`, con **tutte** le chiavi obbligatorie: `license` → `{ plan, expirationDate, status }` (lo switch Sentry è passato a `dealerSettings`) (il piano è un testo: i valori ammessi si controllano solo se cambia); `opening-hours` → `{ timezone, week, special, deliveryTime: { week, special } }` (le settimane con tutti e sette i giorni).
  ```json
  { "plan": "advanced", "expirationDate": "2031-01-01", "status": "active" }
  ```

### POST /v1/groups/{groupId}/places/{placeId}/trash
### POST /v1/groups/{groupId}/places/{placeId}/restore
- **Autenticazione e permesso:** Bearer backoffice, `places:trash`; **`If-Match` obbligatorio**; senza body
- **Ruoli:** PSA, D e SA (CA e PA `403`). Il cestino **revoca la chiave di negozio** del punto vendita (motivo `placeTrashed`; il ripristino non la restituisce: serve una nuova attivazione) e mette `trash: true` e **non azzera l'indirizzo** (il difetto del legacy non si replica), toglie il punto vendita dal feed di Reserve with Google e ricalcola `groups.places`; il ripristino rimette il feed solo se l'integrazione è attiva e completa. Registrano `place.trashed` e `place.restored`.
- **Risposta:** `200` con il punto vendita e il nuovo `ETag`
- **Errori:** comuni; `404`; `409 CONFLICT` se è già nel cestino (`trash`) o non lo è (`restore`); `412`; `422` (`If-Match`)

### POST /v1/groups/{groupId}/places/trash
- **Autenticazione e permesso:** Bearer backoffice, `places:trash` (PSA, D e SA; CA e PA `403`). Body `{ "ids": [ … ] }` (1–100 id, nessun'altra chiave), limite di 8 KB.
- **Comportamento:** cestino in blocco, ogni punto vendita come `…/places/{placeId}/trash` (revoca della chiave di negozio, uscita dal feed di Reserve with Google, `groups.places`, evento `place.trashed`). Ogni id passa dalle stesse regole dell'operazione singola (permesso, perimetro, stato, scritture e registro attività), con la versione letta dal server in quel momento al posto dell'`If-Match` (la scrittura la ricontrolla comunque in modo atomico); un rifiuto salta l'elemento e non ferma gli altri. Gli id ripetuti contano una volta. Nessuna `Idempotency-Key`: ripetere la chiamata dà `skipped` sugli elementi già fatti. Un guasto (`503`) interrompe la chiamata: non è un esito per elemento.
- **Risposta:** come `…/companies/trash` (`issue`: `notFound`, `forbidden`, `alreadyTrashed`, `conflict`).
- **Rate limit:** `trashAdmin:user`, come `…/companies/trash`.
- **Errori:** comuni; `403`; `404` (gruppo); `422`; `429`

### DELETE /v1/groups/{groupId}/places/{placeId}
- **Autenticazione e permesso:** Bearer backoffice, `places:delete` (stessi ruoli e tetti di `places:trash`: PSA, D e SA, mai CA e PA); **`If-Match` obbligatorio**
- **Comportamento:** elimina per sempre un punto vendita **dal cestino** (database del gruppo, copia, feed di Reserve with Google e `groups.places`, nella stessa transazione). Nella stessa transazione cancella anche i conti aperti dei suoi tavoli (stato dei tavoli, `placeId` come `ObjectId` o testo). Revoca anche l'eventuale chiave di negozio rimasta (`placeDeleted`). Registra `place.deleted`. Il controllo dei riferimenti riguarda solo gli utenti; restano altri riferimenti all'id che l'eliminazione non toglie: `tgm.placeId` dei punti vendita secondari, `placesIds` di promozioni e tipi di carta nel documento del gruppo, `storages[].id` nei movimenti di magazzino, vendite e documenti.
- **Risposta:** `204` senza body
- **Errori:** comuni; `404`; `409 CONFLICT` se non è nel cestino, oppure con `details: [{ "field": "users", "issue": "referenced" }]` se un utente del gruppo, anche nel cestino, ha ancora il punto vendita nel proprio perimetro (`placeId` o `placesId`); `412`; `422` (`If-Match`)

### POST /v1/groups/{groupId}/places/{placeId}/duplicate
- **Autenticazione e permesso:** Bearer backoffice, `places:create` (nel tetto di PSA e D soltanto: SA, CA e PA `403`); `Idempotency-Key` obbligatorio (vedi "Idempotenza"); senza body e senza `If-Match`
- **Comportamento:** replica **tutto** il punto vendita, "perché serve a riportare una situazione uguale": ogni chiave, i dispositivi, le sale, i depositi **con gli stessi id** (come il legacy), le integrazioni con le loro credenziali (copiate sul server, **mai restituite** né scritte nei log) e le chiavi che il backend non conosce. Cambiano solo `_id`, `insertDate` e `updateDate` (adesso), `trash: false`, `groupId` (quello verificato) e il nome, che è `<nome> (Copy)` come nel legacy. Nella stessa transazione: inserimento, copia nel common, feed di Reserve with Google (come l'`insertOne` del legacy, se l'integrazione è attiva e completa) e `groups.places`. **La chiave di negozio** (passo 7C) **non si copia mai**: va creata di nuovo per il nuovo punto vendita. Registra `place.duplicated` con l'id dell'origine nei metadati (`sourceId`). **Attenzione:** la copia condivide con l'origine le credenziali dei pagamenti (Stripe, Satispay, Dojo, Plateform…), quelle della cassa automatica e gli id di dispositivi e depositi, quindi pagamenti e movimenti possono confluire sugli stessi account e identificativi: dopo una duplicazione vanno riviste le integrazioni. Un D che duplica copia anche `platform.sentry` (che solo il PSA imposta) e un `plan` storico o `desk-secondary` dell'origine: è lo stato di un punto vendita del suo gruppo, non una scelta nuova.
- **Header particolari:** `Location: /v1/groups/{groupId}/places/{nuovo id}` e `ETag`
- **Risposta:** `201` con il nuovo punto vendita (rappresentazione completa, senza credenziali)
- **Errori:** comuni; `403`; `404`; `409 CONFLICT` se il punto vendita di origine è nel cestino, se la chiave è già usata con un'altra richiesta o ancora in corso, oppure con `details: [{ "field": "companyId", "issue": "incorrect" }]` se la sua azienda non esiste o è nel cestino

### GET /v1/groups/{groupId}/places/{placeId}/invoice-series
- **Autenticazione e permesso:** Bearer backoffice, `places:update` (PSA, D, SA, CA e PA); scope come il punto vendita (un punto vendita fuori dal perimetro del chiamante è `404`, come per il dettaglio)
- **Comportamento:** le serie di fatturazione (`invoicesPSValues`) dell'azienda **attuale** del punto vendita, per scegliere `invoiceSeries` nella scheda Generale. Il PA, che non ha `companies:read`, le legge comunque; non restituisce nient'altro dell'azienda.
- **Risposta:** `200`, `{ "data": [{ "name": "FE", "cash": true }, { "name": "NC", "cash": false }] }`, nell'ordine memorizzato, senza paginazione; `[]` se l'azienda non ha serie o non esiste; `cash` è `true` solo se il valore memorizzato lo è
- **Errori:** comuni; `403`; `404`; `422` (`placeId`)
- **Cache:** `ETag` e `304`

### Impostazioni del punto vendita (passo 7B)
Le schede delle impostazioni sono **tredici blocchi** della rappresentazione del punto vendita (`GET`), parte del `PATCH` unico e della creazione, e ciascuno ha la propria `PUT` che lo sostituisce per intero. Tutte le `PUT` richiedono `If-Match` e il permesso `places:update` (CA i punti vendita delle proprie aziende, PA il proprio), hanno le stesse regole, gli stessi errori e la stessa risposta del `PATCH` e registrano `place.updated` con i **nomi** dei blocchi cambiati (`cashSettings`, `printing`, `payments`, `tables`, `reservations`, `delivery`, `selfOrdering`, `kiosk`, `appointments`, `externalDisplay`, `fidelity`, `tobacco`, `media`), mai i valori. Le impostazioni non dipendono dalle feature del gruppo: il backend non rifiuta una scrittura perché una scheda è nascosta (lo fa il backoffice). Come per il resto: un campo si valida solo quando **cambia**, un blocco rimandato com'è non scrive nulla, e ogni chiave si scrive sul **proprio percorso** con i tipi BSON del vecchio backoffice (interi Int32 o `null`, numeri Int32 se interi e Double altrimenti, stringhe vuote dove le scrive il form): le chiavi sconosciute o storiche (`ordering.fontSize`, `ordering.sequentialNumber`…) restano e non sono mai restituite.

| Blocco | `PUT` | Chiavi legacy |
|---|---|---|
| `cashSettings` | `…/settings/cash` | `general.*` tranne `priceLists`, e `advancedReport.logs` (`advancedReportLogs`) |
| `printing` | `…/settings/printing` | `receipt`, `prebilling`, `ordering` (oggetti `printing.receipt`, `.prebilling`, `.ordering`) |
| `payments` | `…/settings/payments` | `payments` (`defaultType`, `cheque`, `tickets`, `paymentDiscount`, `paymentDiscountAuto`) e `paymentTypes` (`payments.paymentTypes`) |
| `tables` | `…/settings/tables` | `roomsSettings.*` tranne `reservation` |
| `reservations` | `…/settings/reservations` | `roomsSettings.reservation.*`, **`suspendedToday` compreso** |
| `delivery` | `…/settings/delivery` | `deliveryTakeAway` (`delivery.takeAway`) e `delivery` tranne `time` (che è in `openingHours.deliveryTime`) |
| `selfOrdering` | `…/settings/self-ordering` | `selfOrdering` |
| `kiosk` | `…/settings/kiosk` | `kiosk` |
| `appointments` | `…/settings/appointments` | `appointment` |
| `externalDisplay` | `…/settings/external-display` | `externalDisplay` |
| `fidelity` | `…/settings/fidelity` | `fidelity` |
| `tobacco` | `…/settings/tobacco` | `tgm` |
| `media` | `…/media` | `medias.images.*` |

- **Forme.** I nomi dei campi sono quelli del legacy dentro il blocco. Interruttori booleani; testi `null` se vuoti (`value || null`); interi `null` o numeri; `font` `R-C` con R e C da 1 a 3; colori `#rrggbb`; orari `HH:mm` o `null`; enumerazioni chiuse (`ordering.productsSorting` `cart`/`alphabetical`/`position`, `cashSettings.localWarehouseOutOfStock` `disabled`/`enabled`/`alert`, `receiptsCancellation` `sync`/`notSync`/`null`, `payments.defaultType` `cash`/`electronic`, `delivery.takeAway.sendOrderOnSave*` `ask`/`never`/`always`, `kiosk.mode` `sale`/`catalog`, `kiosk.catalogLayout` `cols-4`/`cols-3`/`list`, i `*Placeholder` `none`/`optional`/`required`, `fidelity.type` `advanced`/`base`/`null`, `appointments.type` `single`/`multiple`, `reservations.webWidget.brightness` `light`/`dark`/`auto`). Un valore memorizzato fuori forma si legge come il default del form (mai un `500`). **La forma di orari `HH:mm`, font e colori si controlla solo quando il valore cambia** (`422` `pattern`, nel service): un valore storico rimandato invariato è accettato; lo schema fissa solo i limiti di lunghezza.
- **Elenchi e mappe, tutti con limiti** (al più 500 elementi, salvo i limiti indicati): `workshiftNames` (20 testi), `tables.tipValues` (20 `{ type: 'v'|'p', value }`), `tables.tableGroups` (`{ status, name, autoCreateFirst }`; la forma booleana storica si legge come `status`), `reservations.timeBlocks` (50 `{ weekDays: 0–6 univoci, start, end }`), `payments.paymentTypes` (50), `delivery.takeAway.shippingCosts` (50 `{ taxed, toKm }`), `delivery.minAmount` (valute di 3 lettere maiuscole, 10), `selfOrdering.priceListsConfig` (per listino, 50), `kiosk.productsCategories`, i cinque testi del kiosk per lingua (`{ it: '…' }`, 20 lingue di 2 lettere). Le mappe per valuta, lingua o listino rifiutano operatori, percorsi e chiavi di prototipo (`forbiddenKey`).
- **Chiavi copiate (deprecate).** Il server calcola, come il form, `roomsSettings.delivery`, `deliveryAutoOrderingTime` e `deliverySendPrebillingOnSave` (copie di `deliveryTakeAway`) e `roomsSettings.tableGroups` (oggetto intero con `mergeProductsPrint`, copia di `ordering.mergeProductsPrint`) e `tableGroupName`: si scrivono a ogni scrittura delle chiavi che copiano e non fanno parte di nessuna richiesta.
- **`payments.paymentTypes`.** Gli `id` sono stabili: un elemento con `id` deve essere uno di quelli del punto vendita (altrimenti `422 incorrect` su `payments.paymentTypes.N.id`, anche se ripetuto); un elemento senza `id` ne riceve uno dal server nella forma dell'`createId` del vecchio backoffice (7 caratteri base 36, un numero a 32 bit, il tempo in millisecondi). `electronicInvoiceMode` è `MP01`–`MP23` o `null` (`fattura_elettronica.ModalitaPagamento`). Ogni elemento ha anche `specificPayment` (booleano, **obbligatorio in scrittura**; in lettura un valore assente o non booleano è `false`): il tipo di pagamento è specifico. Nel blocco `payments`, `paymentDiscountAuto` (booleano, predefinito `false`) è un interruttore accanto a `paymentDiscount`.
- **Stampa della comanda.** `printing.ordering.notesFontSize` (font `R-C` con R e C da 1 a 3, predefinito `1-1`) è il corpo del testo delle note nella stampa della comanda; come gli altri font si controlla solo quando cambia.
- **Riferimenti, verificati dove cambiano:** i `templateId` (`reservations.*.templateId`, `appointments.email.templateId`) sono ObjectId di `email_templates` del gruppo (`incorrect`); `delivery.takeAway.deliveryListId`/`takeAwayListId`, `kiosk.listId` e le chiavi di `selfOrdering.priceListsConfig` sono listini **attivi** del gruppo; `delivery.minAmount` ha valute del gruppo (le altre valute già presenti restano); `kiosk.upsellingCategoryId`, `kiosk.productsCategories[]._id` e le categorie di `priceListsConfig` esistono in `products_categories` e non sono nel cestino; i testi del kiosk sono in lingue del gruppo (`settings.languages`, `it` se manca: le lingue già presenti restano e i testi inviati si fondono con quelli memorizzati); `tobacco.companyId` e `tobacco.placeId`: un valore invariato è sempre accettato; uno cambiato è un'azienda del gruppo non nel cestino e nel perimetro del chiamante (per il PA, che non ha aziende nello scope, quella del proprio punto vendita) e un punto vendita del gruppo **non nel cestino** e nel perimetro (per il PA, il proprio). Se la stessa richiesta cambia `companyId` e questo è rifiutato, le regole che dipendono dall'azienda (`tobacco.companyId`, immagini) usano l'azienda che il punto vendita ha, mai quella rifiutata. Il PA salva quindi tutte le schede del proprio punto vendita. Valori `incorrect` come per gli altri campi.
- **`selfOrdering.additionalInfo` e `additionalInfoLabel`:** nei 26 documenti in cui sono oggetti (forma multilingua storica) si leggono `null` e il valore memorizzato **resta com'è** finché il client non invia un testo.
- **`media`:** `internalFileName`, `internalFileNameLogo` (nome di file semplice o vuoto), `externalUrl`, `externalUrlLogo` (URL `http(s)` o vuoto) e i cinque spazi immagine `logoLight`, `coverLight`, `logoKiosk`, `coverKiosk`, `productPlaceholderKiosk`: `null`, `{ "imageId": "<24 esadecimali>" }` di un'immagine del gruppo (il server costruisce il descrittore dal file memorizzato come per i loghi delle aziende) oppure il descrittore invariato; un altro descrittore è `422 notAllowed`. **Regola del 6B:** un CA o un PA può usare solo le immagini dell'azienda del punto vendita (`companyId` dell'immagine uguale; per il PA l'azienda del proprio punto vendita), gli altri ruoli qualunque immagine del gruppo.
- **Campi riservati** (`403 notAllowed` per un valore diverso dall'attuale, accettato se uguale; alla creazione il confronto è con il default `false`): **`appointments.webWidgetStatus`**, solo PSA e D. Gli interruttori delle integrazioni e le impostazioni rivenditore sono descritti nel passo 7F, qui sotto.
- **Concorrenza.** I percorsi delle impostazioni sono posseduti: una scrittura **del POS** a `roomsSettings.reservation.suspendedToday` (o a qualunque altra chiave posseduta) tra `GET` e `PUT` dà `412`, mentre una a `devices.<i>.info` o `devices.<i>.status` no (una a `rooms` sì: vedi 7F).

### Liste, integrazioni e impostazioni rivenditore (passo 7F)
Sei blocchi in più nel dettaglio, nel `PATCH` unico (non nella creazione: un nuovo punto vendita ha il template) e con una `PUT` ciascuno (`If-Match` obbligatorio, `places:update`, stesse regole, errori e risposta del `PATCH`; `place.updated` registra solo il **nome** del blocco).

| Blocco | `PUT` | Forma | Chiavi legacy |
|---|---|---|---|
| `devices` | `…/devices` | `{ items: [...] }` | `devices[]` |
| `printStations` | `…/print-stations` | `{ stations: [...], productionCenters: [...] }` | `printStations[]`, `productionCenter[]` |
| `rooms` | `…/rooms` (limite 1 MB) | `{ items: [...] }` | `rooms[]` con `tables[]` e `view` |
| `storages` | `…/storages` | `{ items: [...] }` | `storages[]` |
| `integrations` | `…/integrations` | oggetto per provider | `integrations.*` (16 provider) |
| `dealerSettings` | `…/settings/dealer` | `{ sentry, serverIp, connectorAddress }` | `platform.sentry`, `server.ip`, `connectorAddress` |

**Liste (regole comuni).** L'elenco inviato **sostituisce** quello memorizzato: un elemento assente è rimosso, l'ordine è quello della richiesta. Gli elementi sono identificati dal loro `id` stabile: con `id` deve essere uno dei punti vendita (altrimenti `422 incorrect`, anche se ripetuto), senza `id` ne riceve uno nella forma `createId` del vecchio backoffice (per i depositi un `ObjectId`). Ogni chiave è opzionale (un elemento nuovo prende i default, uno esistente tiene il valore); si scrivono solo le chiavi che cambiano, e il server le **sovrappone all'elemento memorizzato dentro la transazione**: le chiavi non possedute (`info` e `status` dei dispositivi scritti dal POS, `view.subtables`, `__index`, `__listName`, qualunque chiave futura) restano, e un valore invariato mantiene il tipo BSON esatto. **Elementi senza `id` o con `id` ripetuto.** Se la lista memorizzata contiene un elemento senza `id` utilizzabile o due elementi con lo stesso `id` (anche un tavolo dentro una sala), la lista **non è scrivibile**, per non perdere l'elemento: `GET` la restituisce con `editable: false` (`devices`, `rooms`, `storages`; `stationsEditable` e `productionCentersEditable` per le postazioni) e l'elemento compare in sola lettura con `id: ""` e `withoutId: true`. Il blocco rimandato identico (`PUT` o dentro il `PATCH`) non fa nulla; qualsiasi modifica è `409 CONFLICT` con `details: [{ "field": "<blocco>", "issue": "incorrect" }]` e il messaggio "The stored list has an item without an id and cannot be changed", e non scrive nulla. Il resto del punto vendita resta modificabile. Le regole si applicano solo agli elementi nuovi o cambiati.
- **Dispositivi.** Tutte le chiavi del form del vecchio backoffice (`server`, `type`, `name`, `driver`, `host`, `serialNumber`, `epsonProtocol17`, `epsonEreceipt`, `DLN502017Rounding`, `secondaryDriver/Host`, `automaticCash*`, `posProtocol17*`, `posDojoTerminalId`, `multisafepayAppStatus`, `multisafepayQrStatus`, `multisafepayTerminals`, `satispayStatus` (boolean, default `false`: abilita Satispay sul dispositivo; non booleano `422 type`), `externalDisplayId`, `secondaryCompanyPrinterId`, `favoritesId`, `scaleDialog0204*`, `barcodePriceRule`, `orderingPrintSingleProduct*`, `printStations`). `externalDisplayName`, `secondaryCompanyPrinterName` e `favoritesGroupName` li calcola il server. Regole: nome obbligatorio e univoco senza distinguere le maiuscole (`required`, `taken`); `type` tra i nove tipi, e per il piano come nel legacy (`desk` sempre; `basic` anche `waiting-list`, `external-display`, `kiosk`, `tgm`; `advanced` tutti; altri piani solo `desk`; un tipo storico rimandato invariato è accettato); un solo `server: true`; driver nelle liste del vecchio backoffice; `externalDisplayId` un dispositivo `external-display`, `secondaryCompanyPrinterId` uno `tgm`, `favoritesId` una lista preferiti del gruppo, `printStations` postazioni del punto vendita (`incorrect`, solo dove cambiano). Rimuovere un dispositivo è permesso, ma **`409` con `devices.items` `busy`** se il POS lo segnala occupato (`status.busy`). I nuovi dispositivi ricevono `status: { busy: false, userName: '' }` una sola volta (lo legge il vecchio backoffice). **Il POS scrive `devices.<i>.info` per indice:** rimuovere o riordinare sposta gli indici, come nel legacy.
- **Impostazioni di sala nuove** (blocco `tables`, `PUT …/settings/tables`, chiavi `roomsSettings.*`; tutte presenti in lettura, mai `null` salvo `defaultSeats`): `tableIdleMinutes` (intero 15, 20 o 30, default 30: altro valore `422 enum`), `defaultSeats` ("Coperti di default": intero 0–99 oppure `null` per nessuno, default `null`; fuori range `422 minimum`/`maximum`, non intero o testo `422 type`; `null` lo azzera; qui l'unico che può essere `null`), `variantsPerRow` (boolean, default `true`), `discountReasons` e `deleteReasons` (elenchi di testi, default `[]`; ogni motivo 1–100 caratteri senza caratteri di controllo e **senza `;`** (`format`; il vecchio backoffice li unisce e li separa con `;`; in lettura i valori salvati restano come sono), spazi ai bordi tolti, un doppione senza distinguere le maiuscole è `incorrect` sul suo indice, al massimo 50 per elenco, `tooMany`) e `reasonsFreeText` (boolean, default `true`). Un punto vendita creato ha i valori predefiniti, il duplicato copia quelli dell'originale. Le scrive chiunque possa modificare il punto vendita.
- **Terminali MultiSafepay** (`multisafepayTerminals`): elenco di `{ "terminalId", "name" }`, sostituito per intero a ogni scrittura (quindi `[]` lo svuota); al massimo 20 per dispositivo (`tooMany`), `terminalId` 1–64 caratteri `A-Za-z0-9_-` (`minLength`, `maxLength`, `pattern`) e **unico nel dispositivo** (il ripetuto è `incorrect`, campo `items.N.multisafepayTerminals.M.terminalId`), `name` 1–100 caratteri senza caratteri di controllo (`minLength`, `maxLength`, `format`), spazi ai bordi tolti. In lettura le voci senza `terminalId` testuale sono ignorate e un nome vuoto è il `terminalId`. Il legacy non ha più `multisafepayTerminalId` e `multisafepayName`: il backend non li legge né li scrive e, se il documento li ha, restano come sono.
- **Credenziali dei dispositivi** (`automaticCashUsername`, `automaticCashPassword`): **solo scrivibili**. Un testo le imposta, `null` o `''` le cancella (`null` memorizzato), assenti restano; la risposta ha `automaticCashUsernameSet` e `automaticCashPasswordSet`. Mai in risposte, errori, registro delle attività o log.
- **Postazioni comanda.** Postazione: `name`, `driver` (`EPSON-EPOS-PRINT`, `ESCPOS`), `host` obbligatori (`required`), `pulseNumber`, `pulseNumberSecondary`, `upsideDown`, `exitsCut`, `summaryCategoriesIds` (categorie di `products_categories`, non nel cestino), `summaryPrintStationsIds` (postazioni del punto vendita, mai se stessa). Centro di produzione: `name` e `capacity` (intero ≥ 0).
- **Sale.** Sala: `name` (univoco senza distinguere le maiuscole), `listId` (listino attivo del gruppo), `service` (0–100), `tax` (aliquota del gruppo), `deviceId` (dispositivo `desk`), i cinque interruttori, `printStations`, `tables[]` (`name` univoco nella sala, `seats`, `userId` [un utente del gruppo, non nel cestino, con il punto vendita in scope: `incorrect` dove cambia], `view` `{ w, h, x, y, shape: rect|round }`; `roomId` lo imposta il server) e `view` `{ type: grid|'', status, h, w }` (celle da 1 a 50; un tavolo con `x` e `y` deve stare nella griglia). Una sala senza `view` si legge con i default dell'editor (`grid`, spenta, 8×8) ma **non** si riscrive finché non cambia. Limiti: 30 sale, 200 tavoli per sala, 1000 in tutto (`tooMany`). **Il POS riscrive l'intero array `rooms`**: `rooms` fa parte della versione, quindi una scrittura del POS tra `GET` e salvataggio dà `412` (nel legacy vince l'ultimo che scrive, decisione 5.6.4). `view.subtables` e ogni altra chiave del POS per id di sala e di tavolo si conservano. Gli artefatti dell'interfaccia (`__index`, `__listName`, `__printStationsLabels`) non si scrivono mai; quelli memorizzati restano.
- **Depositi.** `name`, `cash`, `ecommerce`; gli `id` esistenti restano (`ObjectId`, mai rigenerati), i nuovi sono `ObjectId`. Regole del legacy: almeno un deposito, **esattamente uno** `cash`, **al più uno** `ecommerce` (`incorrect`/`required` su `storages.items`). La rimozione è permessa; i riferimenti dal magazzino **non sono ancora verificati**.
- **Integrazioni.** Provider: `floodPay` (`stripe`, `qrCodePayment`, `tapToPay`), `bizerba`, `googleMaps`, `reserveWithGoogle`, `yellgo`, `leggimenu`, `plateform`, `cooperto`, `dojo`, `satispay`, `qodeup`, `tomatoai`, `keenon`, `tsh`, `phlex`, `multisafepay` (`status`, `terminalGroupId` 1–64 caratteri `A-Za-z0-9_-` o `null` (vuoto = `null`, `pattern` dove cambia), `qrSecondsActive` intero 60–31 536 000 default 600, `qrStatus`, e le credenziali `terminalGroupApiKey` e `websiteApiKey`). Le chiavi non segrete sono leggibili (`stripe.publicKey`, `bizerba.*`, `tsh.propertyId`, `categoriesMap`…); `tsh.propertyId` è fatto di lettere, cifre, `-` e `_` (1–64 caratteri, `pattern` dove cambia: finisce in un percorso del provider). `tsh.categories` (la copia dell'elenco delle categorie di addebito di TS Hospitality) è solo lettura (si può rimandare, è ignorato) e la scrive **solo** la sincronizzazione con il provider (`POST …/integrations/tsh/charge-categories/sync`, sezione «Integrazioni dei provider»); i valori di `tsh.categoriesMap` **che cambiano** devono essere id presenti in quella copia (`422` con `field` `integrations.tsh.categoriesMap.<idCategoria>` e `issue` `incorrect`; un valore rimandato invariato non si ricontrolla). **Credenziali dei pagamenti (solo PSA e D):** `stripe.publicKey`, `stripe.privateKey`, `stripe.webhookPrivateKey`, `dojo.apiKey`, `satispay.keyId`, `qodeup.apiKey`, `multisafepay.terminalGroupApiKey`, `multisafepay.websiteApiKey`: impostarle, cambiarle o cancellarle da un altro ruolo è `403 notAllowed` (con il percorso); una richiesta che le lascia fuori è accettata, e gli altri ruoli vedono solo `…Set`. **Credenziali, solo scrivibili** con il flag `…Set` nella risposta (non tagliate: uno spazio all'inizio o alla fine è `422 pattern`): `stripe.privateKey`, `stripe.webhookPrivateKey`, `yellgo/leggimenu/cooperto/dojo/qodeup/tomatoai.apiKey`, `plateform.username/password`, `satispay.keyId`, `tsh.id/secret`, `phlex.username/password`, `multisafepay.terminalGroupApiKey/websiteApiKey`. Formati: chiavi Stripe `pk_`, `sk_`/`rk_`, `whsec_`; `satispay.keyId` e le altre testo stampabile senza spazi (fino a 512). Gli interruttori `…status` dei 16 provider, `multisafepay.qrStatus` e `tsh.testMode` (che punta le chiamate all'ambiente di prova del provider) sono **riservati** a PSA e D (`403 notAllowed` se un altro ruolo li cambia). **`satispay.activationCode` non esiste più** (passo IN): il codice di attivazione monouso non si salva, si manda solo alla route di attivazione (sezione «Integrazioni dei provider») e il server salva `satispay.keyId`; inviare `activationCode` in una scrittura è `422` `unknown` come ogni campo sconosciuto, la risposta non lo riporta più (nemmeno come `activationCodeSet`) e un codice rimasto in un documento del legacy non viene letto né restituito (si toglie con la prima attivazione riuscita). `reserveWithGoogle.url` deve essere `https://…` e `telephone` fatto di cifre, spazi, `+`, `-`, `(`, `)` (controllati dove cambiano). Con `reserveWithGoogle` attivo i dati devono essere completi (`required`; latitudine e longitudine `0` valgono come mancanti, come nel feed) e a ogni modifica di quelle chiavi o dell'azienda il feed `reserve_with_google` viene **inserito o aggiornato se attivo e completo, altrimenti rimosso** (stesso risultato per un punto vendita nel cestino), nella stessa transazione. Le chiavi che nessuno possiede (`integrations.floodOrders`, `plateform.locationId`…) restano; `tsh.tshCategories` è posseduta ma la scrive solo il server.
- **Impostazioni rivenditore.** Solo **PSA e D** le ricevono e le scrivono (altri ruoli: `403 notAllowed` su `dealerSettings`); `sentry` solo PSA. `serverIp` (testo fino a 64 di `A-Za-z0-9.:-[]`, `null` se vuoto), `connectorAddress` (URL `http(s)` fino a 255 o `''`); la forma si controlla solo dove cambia. Questi dati non vanno mai nei log.
- **Concorrenza.** Versione = tutti i campi posseduti; per i dispositivi si considerano solo le chiavi possedute (il battito del POS non dà `412`), per le sale l'array intero.
- **Import/esporta JSON:** è del client; il `PATCH` unico accetta tutti i blocchi coperti dal JSON del legacy (`cashSettings` = `general`, `printing` = `receipt`/`prebilling`/`ordering`, `tables` = `roomsSettings`).

### Regole di validazione dei punti vendita
Rigorose in scrittura, tolleranti in lettura. Un campo si controlla quando **cambia** (o alla creazione): un punto vendita con dati legacy che non rispettano una regola resta modificabile in ciò che la regola non tocca.
- **Azienda:** `companyId` è un'azienda del gruppo, non nel cestino e nel perimetro del chiamante; un'azienda che non esiste, di un altro gruppo, nel cestino o fuori perimetro è `422` con `issue: "incorrect"` sul campo `companyId` (non `404`: la risorsa è il punto vendita).
- **Paese e provincia:** come per le aziende (`address.country` esiste in `countries`; `address.province` è `''` o una delle aree del paese quando le elenca; `incorrect`). `email` come per le aziende, `phone` fino a 30 caratteri.
- **Listini:** `priceListId`, `ecommercePriceListId` (`null`/`''` per nessuno) e gli `id` di `priceLists` sono l'id di un listino **attivo** del gruppo (`incorrect`; un listino già usato dal punto vendita non si rigiudica quando rimandato invariato). `priceLists` ha id univoci (`incorrect`).
- **Serie delle fatture:** `invoiceSeries` è `null`/`''` oppure il `name` di una serie (`invoicePS`) **dell'azienda che il punto vendita avrà** (`incorrect`); `false` si accetta solo invariato.
- **Licenza:** `plan` è uno tra `basic`, `advanced`, `enterprice`, `tgm-secondary`, `desk-secondary` quando cambia (`incorrect`); `expirationDate` data o istante ISO 8601 oppure `null`; `status` `active`/`disabled`; `sentry` booleano.
- **Orari:** `timezone` è un fuso IANA di `Intl.supportedValuesOf('timeZone')` (più `UTC`) quando cambia (`incorrect`). Gli orari dei turni sono `HH:mm` (`format`, con il percorso `openingHours.week.3.values.0.start`) e le date dei giorni speciali sono `YYYY-MM-DD` che esistono (`format`), controllati **solo per i giorni che cambiano**; al più 8 turni al giorno e 400 giorni speciali per ognuno dei due calendari (`tooMany`); la settimana ha sempre i sette giorni `0`–`6` (`required`).
- I numeri interi nell'intervallo Int32 sono scritti come Int32, gli altri come Double (come il legacy).

## Chiave di negozio (`/v1`)

La credenziale con cui il **server di punto vendita** (app separata, D-22) chiama il cloud (D-24, passo 7C; `doc/Security-Model.md` §5): **una chiave per punto vendita**, una sola attiva (una nuova attivazione revoca subito la precedente), **nessuna scadenza fino a revoca**. Si gestisce solo da PSA e D (`storeKeys:read`, `storeKeys:manage`, nel tetto dei due ruoli: SA, CA e PA ricevono `403`; un D fuori dai propri gruppi `404`). Le route di gestione sono di gruppo (`group: true`), con `:placeId` di un punto vendita del gruppo non nel cestino (altrimenti `404`).

> **Flusso.** 1) Dal backoffice PSA o D genera un **codice di attivazione** del punto vendita (valido 24 ore, un solo uso, mostrato una sola volta). 2) Il tecnico lo digita sull'app del server di negozio. 3) L'app lo scambia, senza credenziali, con `POST /v1/store-activations` e riceve la **chiave** (`fc_sk_…`, mostrata una sola volta). 4) Da qui ogni richiesta porta `Authorization: Bearer fc_sk_…`. Se l'app perde la risposta dello scambio, il codice è consumato: ne serve uno nuovo. Lo stesso vale per un `5xx` sullo scambio: la transazione può essere stata completata (la chiave precedente già revocata e la nuova creata) senza che l'app abbia ricevuto il segreto; serve un nuovo codice, e la chiave creata e mai consegnata resta attiva finché il nuovo scambio non la sostituisce.
>
> **Requisiti per l'app del negozio** (fuori scope, vincolanti per chi la scrive): conservare la chiave nel **keystore del sistema operativo** (Keychain, DPAPI, Android Keystore, libsecret); usare la **verifica TLS obbligatoria**; non scrivere mai la chiave nei log né mandarla ai dispositivi del negozio; **non cancellarla** su `403 STORE_DISABLED` (la chiave è buona, il punto vendita è solo temporaneamente non operativo e riprende da solo); considerarla persa solo su `401`.
>
> **Stati del negozio a ogni richiesta.** `401 UNAUTHENTICATED` (identico) per chiave assente, malformata, sconosciuta o revocata, o gruppo inesistente: serve una nuova attivazione. `403 STORE_DISABLED` (nulla è revocato) per gruppo sospeso o nel cestino, punto vendita disattivato o con licenza scaduta (`expirationDate` passata rispetto all'orologio del server), azienda nel cestino: riprende da solo con la riattivazione, il ripristino o il rinnovo. Un punto vendita nel cestino (anche dal legacy) o eliminato **revoca** la chiave (`401`): un punto vendita ripristinato non la riottiene. `403 FORBIDDEN` per una route che non ammette il negozio (oggi ogni route di `/v1` salvo `/store-context`, le sue letture e il catalogo del negozio, il dettaglio del punto vendita e le route del catalogo del backoffice comprese). Limite: 600 richieste al minuto per chiave (`429` con `Retry-After`), contate a ogni richiesta di una chiave attiva, anche quelle rifiutate con `403` e quelle di un negozio bloccato. Le risposte portano il contesto del negozio solo in `GET /v1/store-context`.

### GET /v1/groups/{groupId}/places/{placeId}/store-key
- **Autenticazione e permesso:** Bearer backoffice, `storeKeys:read` (PSA e D)
- **Risposta:** `200`
  ```json
  { "data": {
    "status": "active",
    "key": { "id": "6650…", "hint": "fc_sk_AbC1…", "activatedAt": "2026-11-13T10:00:00.000Z", "activatedBy": { "id": "…", "role": "D" },
      "installation": { "userAgent": "…", "appVersion": "2.0.1", "platform": "windows" },
      "lastSeenAt": "2026-11-13T12:31:00.000Z", "lastSeenIp": "203.0.113.7" },
    "pendingActivation": { "createdAt": "…", "expiresAt": "…", "createdBy": { "id": "…", "role": "PSA" } },
    "lastRevoked": { "revokedAt": "…", "reason": "replaced" }
  } }
  ```
  `status` è `none` (mai attivata, o l'ultima è revocata: `key: null`) o `active` (**è il campo che dice se il punto vendita ha una chiave attiva**: `status === "active"`); `pendingActivation` è `null` senza un codice valido (un codice scaduto non si mostra); `lastRevoked` (`reason`: `revoked`, `replaced`, `placeTrashed`, `placeDeleted`) è `null` se nessuna chiave è mai stata revocata. Mai la chiave né il suo hash.
- **Errori:** comuni; `403`; `404`; `422` (`placeId`)

### POST /v1/groups/{groupId}/places/{placeId}/store-key/activation-codes
- **Autenticazione e permesso:** Bearer backoffice, `storeKeys:manage` (PSA e D); body vuoto (nessun body o `{}`) oppure `{ "confirmReplaceActiveKey": true }` (booleano; ogni altra proprietà è `422`); 20 al minuto per utente
- **Conferma obbligatoria con una chiave attiva:** se il punto vendita ha una **chiave attiva** (`status: "active"` in `GET …/store-key`), senza `confirmReplaceActiveKey: true` la risposta è `409 CONFLICT` con `details: [{ "field": "confirmReplaceActiveKey", "issue": "required" }]` e **nessun codice** viene generato né registrato. Per un punto vendita senza chiave attiva il campo è ignorabile. Il backoffice legge prima lo stato (`GET …/store-key`, campo `status`) e chiede conferma **prima** di generare.
- **Comportamento:** genera il codice (16 simboli, 80 bit) e **sostituisce** quello pendente del punto vendita (ne esiste uno solo). **Non tocca la chiave attiva**: il negozio continua a funzionare finché il nuovo server non si attiva. Registra `store.activationCodeCreated` e, se il punto vendita aveva una chiave attiva (e quindi la conferma), l'**allerta** `store.activationCodeForActivePlace` (`keyHint` della chiave attiva, mai il codice). La risposta non è mai compressa.
- **Header particolari:** `Location: /v1/groups/{groupId}/places/{placeId}/store-key`
- **Risposta:** `201`
  ```json
  { "data": { "code": "7KQ2-M9XD-4TPA-H3WN", "expiresAt": "2026-11-14T10:00:00.000Z" } }
  ```
  Il codice si mostra **una volta**: non si può rileggere (il server conserva solo il suo hash).
- **Errori:** comuni; `403`; `404` (punto vendita non raggiungibile o nel cestino); `409 CONFLICT` se un codice non servirebbe a nulla (gruppo sospeso o nel cestino, punto vendita disattivato o con licenza scaduta, azienda nel cestino); `422`; `429`

### DELETE /v1/groups/{groupId}/places/{placeId}/store-key/activation-code
- **Autenticazione e permesso:** Bearer backoffice, `storeKeys:manage`; registra `store.activationCodeCancelled`
- **Risposta:** `204` senza body
- **Errori:** comuni; `403`; `404` (punto vendita non raggiungibile, o nessun codice pendente)

### DELETE /v1/groups/{groupId}/places/{placeId}/store-key
- **Autenticazione e permesso:** Bearer backoffice, `storeKeys:manage`
- **Comportamento:** revoca la chiave attiva (motivo `revoked`): il negozio riceve `401` alla richiesta successiva. Il codice pendente, se c'è, resta (serve a riattivare). Non richiede `If-Match`. Registra `store.keyRevoked`.
- **Risposta:** `204` senza body
- **Errori:** comuni; `403`; `404` (punto vendita non raggiungibile, o nessuna chiave attiva)

### POST /v1/store-activations
- **Autenticazione e permesso:** **anonimo** (il server di negozio non ha ancora una credenziale: il codice di attivazione è la credenziale); rate limit **10 al minuto per IP**, prima della lettura del body; body massimo 2 KB; la risposta non è mai compressa
- **Body:**
  ```json
  { "activationCode": "7KQ2-M9XD-4TPA-H3WN", "installation": { "appVersion": "2.0.1", "platform": "windows" } }
  ```
  `activationCode` come lo digita una persona (maiuscole o minuscole, con o senza trattini e spazi; `O` è letta come `0`, `I` e `L` come `1`); `installation` è facoltativo e dichiara `appVersion` e `platform` (stringhe di al più 64 caratteri con lettere, cifre e `. _ + - ` e spazio); lo user agent si legge dall'header.
- **Comportamento:** in una transazione consuma il codice (un solo vincitore tra scambi concorrenti), verifica che gruppo, azienda e punto vendita siano operativi, **revoca la chiave attiva** del punto vendita (motivo `replaced`) e crea la nuova. Registra `store.activated`.
- **Header particolari:** `Location: /v1/store-context`
- **Risposta:** `201`
  ```json
  { "data": { "key": "fc_sk_…", "keyId": "6650…", "groupId": "665f…", "companyId": "665f…", "placeId": "665f…" } }
  ```
  `key` si mostra **una volta**: il server conserva solo il suo hash.
- **Errori:** `401 INVALID_CREDENTIALS`, **identico** per ogni fallimento (codice malformato, sconosciuto, scaduto, già usato, o punto vendita non operativo: in quest'ultimo caso il codice è comunque consumato); `413`; `415`; `422` (body malformato nella forma: proprietà sconosciute, tipi, dichiarazioni non ammesse; mai con il valore ricevuto); `429`

### GET /v1/store-context
- **Autenticazione e permesso:** solo la **chiave di negozio**; nessun permesso del catalogo (il profilo del negozio è fisso: `places:read`, oggi senza route che lo usino oltre a queste). Un access token di un utente è `403 FORBIDDEN`.
- **Risposta:** `200`; serve all'app per verificare la chiave e per ricavare l'azienda attuale del punto vendita senza leggere dati
  ```json
  { "data": { "groupId": "665f…", "companyId": "665f…", "placeId": "665f…", "keyId": "6650…", "activatedAt": "2026-11-13T10:00:00.000Z" } }
  ```
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN` (non è una chiave di negozio); `429`

### GET /v1/store-context/group · /company · /place
La **configurazione completa** del gruppo, dell'azienda e del punto vendita della chiave, per il server di negozio (casse e palmari ne combinano le impostazioni). Senza parametri di percorso: gli id vengono dal principal della chiave (l'azienda è quella **attuale** del punto vendita), mai dal client.
- **Autenticazione e permesso:** solo la **chiave di negozio**; nessun permesso del catalogo. Un access token di un utente, di qualunque ruolo, è `403 FORBIDDEN`.
- **Risposta:** `200 { "data": … }`, sempre `Cache-Control: no-store`, **mai compressa** (contiene credenziali in chiaro), con `ETag` e `304` su `If-None-Match` corrispondente (valutato dopo l'autenticazione). L'`ETag` è quello **forte** della versione del documento per azienda e punto vendita (lo stesso del dettaglio del backoffice); per il gruppo, che non ha una versione, è un tag **forte calcolato con HMAC-SHA-256 sul contenuto** con la chiave segreta delle versioni (mai un hash semplice del corpo, che contiene credenziali: non si può ricalcolare dal solo corpo). Un errore (`401`, `403`, `404`, `429`) non porta mai `ETag` e non è mai un `304`. L'azienda è quella indicata ora dal documento del punto vendita nel database del gruppo.
  - **`/place`:** la stessa rappresentazione del dettaglio del punto vendita (anagrafica, licenza, orari, i tredici blocchi di impostazioni, dispositivi, postazioni e centri di produzione, sale con tavoli, depositi, integrazioni) più `dealerSettings`, ma con le **credenziali in chiaro**: dove il backoffice ha `<chiave>Set: true|false` il negozio ha la chiave stessa (testo, o `null` se assente o vuota) e **nessun flag** (integrazioni: `integrations.dojo.apiKey`, `…satispay.keyId`, `…floodPay.stripe.privateKey` e le altre; dispositivi: `automaticCashUsername`, `automaticCashPassword`).
  - **`/company`:** la stessa rappresentazione del dettaglio dell'azienda, completa. Oggi il modello dell'azienda non contiene credenziali, quindi coincide con quella del backoffice.
  - **`/group`:** `id`, `name`, `description`, `status`, `trashed`, `trashedAt`, `demo`, `features`, `languages`, `statsSettings`, `integrations` (per ogni provider `{ enabled, apiKey }`, la chiave in chiaro o `null`), `legacyApiKey` (**temporaneo**: la chiave di gruppo del legacy; sarà rimosso quando le chiamate ai vecchi servizi saranno migrate), `createdAt`, `updatedAt` e tutti i cataloghi del documento del gruppo, ciascuno nei limiti del proprio massimo: `priceLists`, `taxes`, `currencies`, `measureUnits`, `warehouseRules`, `fidelityCardRules`, `cardTypes`, `pointsCollections`, `prizeCatalogues`, `productFavorites`, `promotions` (con i nomi delle rispettive sotto-risorse).
  - **Mai restituiti, nemmeno al negozio:** `publicApi` e tutto ciò che riguarda le API pubbliche, `dealerId`, `dataCluster`, `databaseHost`, `filesHost`, chiavi di negozio, hash, utenti, i campi del documento che il backend non modella. Le letture vanno ai documenti del database del gruppo (azienda e punto vendita) e di quello comune (gruppo), con tempo massimo; i valori assenti o non validi arrivano come `null`, `false`, `[]`.
  - **Esempio** (`/place`, estratto):
    ```json
    { "data": { "id": "665f…", "name": "Bar Roma", "integrations": { "dojo": { "status": true, "apiKey": "…" } }, "devices": { "items": [{ "id": "d1", "name": "Cassa", "automaticCashUsername": "…", "automaticCashPassword": "…" }] }, "dealerSettings": { "sentry": false, "serverIp": "10.0.0.1", "connectorAddress": "" } } }
    ```
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN` (non è una chiave di negozio); `404` (il documento non esiste più); `429`. Nessun segreto compare in log, registro delle attività o messaggi d'errore. `/group`, `/place` e `/users` (che portano credenziali) registrano, solo su `200`, l'evento di sicurezza `store.configurationRead` con la risorsa letta (`group`, `place` o `users`) e gli id di azienda e punto vendita, al più uno all'ora per chiave, risorsa e indirizzo del client (una lettura da un indirizzo nuovo è un evento nuovo); `/company` non lo registra (oggi senza credenziali: da rivedere quando ne avrà). Un `304`, un errore o `/store-context` non registrano nulla.

### GET /v1/store-context/users
Gli **utenti coinvolti nel punto vendita** della chiave, con il loro **PIN in chiaro** (decisione dell'utente del 2026-11-23: il PIN è salvato in chiaro perché il POS legacy lo confronta da sé; la password non esce mai). Nessun parametro di percorso.
- **Autenticazione e permesso:** solo la **chiave di negozio**; un utente è `403 FORBIDDEN`. Risposta mai compressa (`compress: false`) e `Cache-Control: no-store`.
- **Chi si riceve** (calcolato dal server dalla sola chiave: gruppo, punto vendita e azienda **attuale** del punto vendita, letta dal documento del punto vendita nel database del gruppo): gli utenti del gruppo non nel cestino che sono `E` (un ruolo mancante vale `E`) o `PA` con il punto vendita in `placeId` o `placesId`; i `CA` la cui `companyId` è l'azienda attuale del punto vendita; i `SA` del gruppo. **Mai** PSA, D, utenti di altri gruppi, utenti nel cestino, utenti con ruolo sconosciuto, `E`/`PA` di altri punti vendita, `CA` di altre aziende. Gli utenti **disattivati** (non nel cestino) sono inclusi, con `status: "disabled"`, perché il negozio possa bloccarli.
- **Query:** solo `limit` (1–200, default 50) e `cursor` (opaco); l'ordine è quello dell'elenco utenti (per nome utente, poi `_id`). Nessun filtro né ricerca né ordinamento: ogni altro parametro, un cursore non valido o un `limit` fuori limite sono `422`.
- **Risposta:** `200 { "data": [ utente… ], "page": { "limit": 50, "next": null | "<cursore>" } }`. Ogni utente ha le stesse chiavi del dettaglio utente del backoffice (`id`, `username`, `firstName`, `lastName`, `email`, `phone`, `role`, `groupId`, `companyIds`, `placeIds`, `status`, `trashed`, `trashedAt`, `language`, `theme`, `hiddenInStats`, `description`, `hasAvatar`, `serviceIds`, `permissions`, `pos` con `enabled`, `grants` e `options`, `shiftTime`, `createdAt`, `updatedAt`), con queste differenze: `pin` (testo, oppure `null` se manca, è vuoto o non è un testo) al posto di `pinSet`; **niente** `avatar` (resta `hasAvatar`) né `dealerId`. Non arrivano mai password, hash, token, sessioni, credenziali o campi del documento non modellati.
- **ETag:** **forte**, HMAC-SHA-256 del corpo della pagina (`data` e `page`) con la chiave segreta delle versioni, quindi non ricalcolabile dal solo corpo (il corpo contiene PIN). Ogni pagina ha il suo tag; `304` su `If-None-Match` corrispondente, valutato dopo autenticazione e rate limit; mai su un errore.
- **Registro:** `store.configurationRead` con `resource: "users"` (al più uno all'ora per chiave, risorsa e indirizzo del client, solo su `200`), mai un PIN o altro valore.
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN`; `404` (il punto vendita non esiste più o non ha un'azienda); `405`; `422`; `429`.
- **Backoffice invariato:** nessuna route degli utenti restituisce il PIN (solo `pinSet`).

### GET /v1/store-context/countries
I **paesi con le loro province** (collection `countries`, dati della piattaforma uguali per tutti), per il server di negozio. Stessi dati e stessa rappresentazione di `GET /v1/countries` (stesso servizio): non c'è un gruppo né un punto vendita da indicare.
- **Autenticazione e permesso:** solo la **chiave di negozio**; nessun permesso del catalogo. Un access token di un utente è `403 FORBIDDEN`. Valgono gli stati del negozio (`401`, `403 STORE_DISABLED`, `429`).
- **Parametri:** nessuno. Non c'è paginazione: una sola risposta limitata (al più 400 paesi letti); un parametro di query, qualunque, è ignorato come nella route degli utenti.
- **Risposta:** `200 { "data": [ { "code": "IT", "name": "Italia", "areas": [ { "code": "MI", "name": "Milano" } ] } ], "page": { "limit": <numero di elementi>, "next": null } }`, ordinati per nome e poi per codice; `ETag` **debole** sul contenuto, `304` su `If-None-Match` corrispondente, `Cache-Control: no-store`. Risposta compressa come le altre (nessun segreto). Nessun evento nel registro.
- **Non aperto al negozio:** `GET /v1/countries`, il dettaglio di un paese e tutte le scritture (`403 FORBIDDEN`).
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN`; `405` per ogni altro metodo; `429`.

## Chiavi delle API pubbliche (`/v1`)

Le chiavi con cui un'integrazione di un gruppo chiama `/public/v1` (passo 9A; `doc/Security-Model.md` §6–7). Si gestiscono solo da **PSA e D** nei gruppi del loro perimetro (`apiKeys:read`, `apiKeys:manage`, nel tetto dei due ruoli): SA, CA e PA ricevono `403`, come la chiave di negozio e come ogni richiesta senza credenziali (`401`); un D fuori dai propri gruppi `404`. Sono route di gruppo (`group: true`). Più chiavi per gruppo (al massimo **50 attive**), ognuna con permessi, restrizioni, scadenza e limiti propri; una chiave revocata resta nell'elenco per lo storico (non c'è cancellazione). Le chiavi **non funzionano** finché il gruppo non ha acceso `publicApi.enabled` (solo il PSA, `PATCH /v1/groups/{groupId}`).

Rappresentazione di una chiave (mai l'hash né il segreto):
```json
{
  "id": "6650c0a1b2c3d4e5f6a7b8c9",
  "name": "Webshop",
  "prefix": "fc_pk_AbCdEf",
  "permissions": ["places:read", "companies:read"],
  "restrictions": { "companyIds": ["665f1c2e9b1d4a0012ab3411"], "placeIds": null },
  "rateLimitPerMinute": 60,
  "dailyQuota": 10000,
  "expiresAt": "2027-11-17T00:00:00.000Z",
  "status": "active",
  "createdAt": "2026-11-17T10:00:00.000Z",
  "createdBy": { "id": "665f1c2e9b1d4a0012ab34d1", "role": "D" },
  "lastUsedAt": "2026-11-17T12:31:00.000Z",
  "revokedAt": null,
  "revokedBy": null
}
```
`permissions` sono del catalogo **pubblico** (`places:read`, `companies:read`, `catalog:read`, `catalog:write`, `contacts:read`, `contacts:write`, `fidelityCards:read`, `fidelityCards:write`), non del backoffice. `catalog:read` dà la lettura del catalogo (listini, aliquote, valute, unità di misura, prodotti, categorie, marche, gruppi di attributi, reparti, giacenze); `catalog:write` la scrittura di prodotti e categorie e si concede **solo** alle chiavi che devono scrivere (non implica `catalog:read`). `contacts:read` e `contacts:write` sono i contatti e i loro gruppi (dati personali: il secondo scrive, il primo legge); `fidelityCards:read` e `fidelityCards:write` le carte fedeltà avanzate (il secondo permette di **muovere credito prepagato**); nessun `*:write` implica il `*:read` corrispondente. Le restrizioni ad aziende e punti vendita **non** riguardano contatti e carte, che sono dell'intero gruppo (passo K4). `restrictions.companyIds` e `restrictions.placeIds` sono elenchi di id (1–100) o `null` per nessuna restrizione di quel tipo; con entrambe vale l'intersezione. `status` è `active` o `revoked`; `lastUsedAt` è aggiornato al più una volta al minuto.

### GET /v1/groups/{groupId}/api-keys
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:read` (PSA e D)
- **Query:** `limit` (1–200, default 50), `cursor` (opaco), `status` (`active` | `revoked`); ordine fisso, dalla più recente; nessun'altra proprietà (`422`)
- **Risposta:** `200` `{ "data": [chiave…], "page": { "limit": 50, "next": null } }`
- **Errori:** comuni; `403`; `404`; `422`

### POST /v1/groups/{groupId}/api-keys
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:manage` (PSA e D); 20 scritture di chiavi al minuto per utente
- **Body** (massimo 16 KB, nessun'altra proprietà):
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `name` | stringa | sì | 1–100 caratteri, senza caratteri di controllo |
  | `permissions` | array | sì | almeno uno, senza ripetizioni, del catalogo pubblico |
  | `restrictions` | oggetto | no | `{ "companyIds"?: id[] \| null, "placeIds"?: id[] \| null }`, 1–100 id ciascuno, tutti di aziende e punti vendita **del gruppo** e fuori dal cestino, ognuno una volta sola |
  | `expiresAt` | data ISO o `null` | no | nel futuro e al più 3 anni da ora |
  | `rateLimitPerMinute` | intero | no | 1–6000; **solo il PSA** |
  | `dailyQuota` | intero | no | 1–10 000 000; **solo il PSA** |
  ```json
  { "name": "Webshop", "permissions": ["places:read", "companies:read"], "restrictions": { "companyIds": ["665f1c2e9b1d4a0012ab3411"] }, "expiresAt": "2027-11-17T00:00:00.000Z" }
  ```
  Senza limiti nel body la chiave **eredita** quelli del gruppo (`publicApi.defaultRateLimitPerMinute` e `defaultDailyQuota`, o i default della piattaforma: 60 al minuto e 10 000 al giorno). Un D che invia un limite riceve `403` con `details: [{ "field": "rateLimitPerMinute", "issue": "notAllowed" }]` e non si crea nulla.
- **Header particolari:** nessuna `Idempotency-Key` (un nuovo invio dovrebbe conservare il segreto: ogni richiesta crea una chiave nuova); risposta `Location: /v1/groups/{groupId}/api-keys/{keyId}`, `Cache-Control: no-store`, **mai compressa**
- **Risposta:** `201` con la chiave **più `secret`**, mostrato **una sola volta**: il server conserva solo il suo hash e non può rimostrarlo. Se si perde, si crea una chiave nuova e si revoca la vecchia.
  ```json
  { "data": { "id": "6650c0a1b2c3d4e5f6a7b8c9", "name": "Webshop", "prefix": "fc_pk_AbCdEf", "…": "…", "secret": "fc_pk_AbCdEf…" } }
  ```
  Registra `apiKey.created` (nome e i sei caratteri dopo `fc_pk_`, `keyHint`, mai il segreto).
- **Errori:** comuni; `400`, `413`, `415`; `403` (limite inviato da un D); `404`; `409 CONFLICT` (il gruppo ha già 50 chiavi attive: non revocate e non scadute; il tetto è un conteggio prima dell'inserimento, quindi due creazioni simultanee possono superarlo di una); `422` per campo (anche `expiresAt` con `minimum` se non è nel futuro e `maximum` oltre i 3 anni; `restrictions.companyIds.<n>` o `restrictions.placeIds.<n>` con `incorrect` per un'azienda o un punto vendita che il gruppo non ha, che è nel cestino o che è ripetuto); `429`

### GET /v1/groups/{groupId}/api-keys/{keyId}
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:read`
- **Risposta:** `200` con la chiave
- **Errori:** comuni; `403`; `404` (una chiave che il gruppo non ha); `422` (`keyId`)

### PATCH /v1/groups/{groupId}/api-keys/{keyId}
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:manage`; 20 scritture di chiavi al minuto per utente
- **Body** (JSON Merge Patch, massimo 16 KB, almeno un campo): `name`, `permissions`, `restrictions`, `expiresAt` (`null` toglie la scadenza), `rateLimitPerMinute` e `dailyQuota` (**solo il PSA**, altrimenti `403` come alla creazione, anche se il valore è lo stesso), con i vincoli della creazione. `restrictions` cambia solo gli elenchi nominati (`{ "placeIds": null }` toglie la restrizione sui punti vendita e lascia le aziende); le altre proprietà (`hash`, `prefix`, `status`, `groupId`, `secret`…) sono `422 unknown`. Una richiesta che non cambia nessun valore non scrive e non registra nulla.
- **Risposta:** `200` con la chiave aggiornata; registra `apiKey.updated` con il nome, `keyHint` e i nomi dei campi cambiati. Una modifica ha effetto alla richiesta successiva della chiave.
- **Errori:** comuni; `400`, `413`, `415`; `403`; `404`; `409 CONFLICT` (la chiave è revocata **o scaduta**: una chiave scaduta non si riattiva spostandone la scadenza, se ne crea una nuova); `422`; `429`

### POST /v1/groups/{groupId}/api-keys/{keyId}/revoke
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:manage`; nessun body (o `{}`); 20 scritture di chiavi al minuto per utente
- **Comportamento:** revoca la chiave (`revokedAt`, `revokedBy`): la richiesta successiva della chiave è `401`. **Idempotente**: su una chiave già revocata risponde `200` con lo stato com'è e non registra altro. Registra `apiKey.revoked` una volta sola.
- **Risposta:** `200` con la chiave (`status: "revoked"`)
- **Errori:** comuni; `403`; `404`; `422`; `429`

### GET /v1/groups/{groupId}/api-keys/{keyId}/usage
- **Autenticazione e permesso:** Bearer backoffice, `apiKeys:read`
- **Query:** `from` e `to` (`YYYY-MM-DD`, giorni UTC, entrambi inclusi, date reali); senza `to` vale oggi, senza `from` i 30 giorni che finiscono in `to`; l'intervallo è al più di **92 giorni** e `from` non è dopo `to`
- **Risposta:** `200`; le righe sono per giorno e route, in ordine di giorno e route; il conteggio si scrive a blocchi (ogni 30 secondi), quindi può essere in ritardo di qualche secondo
  ```json
  { "data": {
    "keyId": "6650c0a1b2c3d4e5f6a7b8c9", "from": "2026-10-19", "to": "2026-11-17",
    "totals": { "calls": 18, "errors4xx": 2, "errors5xx": 1, "rateLimited": 1, "aborted": 0 },
    "rows": [{ "day": "2026-11-17", "route": "GET /public/v1/places", "calls": 10, "errors4xx": 2, "errors5xx": 0, "rateLimited": 1, "aborted": 0 }]
  } }
  ```
  `calls` conta ogni richiesta di una chiave valida (anche quelle rifiutate); `errors4xx` le risposte `4xx` diverse da `429`; `rateLimited` i `429` (limite al minuto o quota, della chiave o del gruppo); `aborted` le richieste che il client ha interrotto prima della fine della risposta (contate anche in `calls`, qualunque fosse lo stato); `route` è il pattern, mai il percorso concreto. Le richieste con una chiave sconosciuta o rifiutata non si contano.
- **Errori:** comuni; `403`; `404`; `422` (`from`/`to` con `format` per una data che non esiste o `pattern`; `from` con `incorrect` se è dopo `to` e `maximum` oltre i 92 giorni)

## Media (`/v1`)

Le immagini di un gruppo (`files` del database del gruppo, oggetti nel bucket di Google Cloud Storage nel formato `<groupId>/media/image/<xs|s|m|l|xl>/<basename>` del legacy). Route di gruppo (`group: true`).

**Permessi** (come i prodotti): leggere, elencare e scegliere un'immagine richiede **`products:read` oppure `companies:read`**; caricare, modificare, mettere nel cestino e ripristinare (anche in blocco) richiede **`products:update` oppure `companies:update`**; l'**eliminazione definitiva** richiede il permesso dedicato **`media:delete`** (PSA, D e SA, come `sales:delete`: la matrice dei moduli `products` e `companies` lo concede insieme alle scritture, il tetto del ruolo lo toglie a CA, PA ed E). L'operatore di punto vendita (E) e la chiave di negozio sono esclusi. Le route non dichiarano il blocco `feature` (il progetto non lo usa per le route del media): da confermare.

**Proprietario e visibilità.** Ogni immagine ha un proprietario: `companyId` (l'azienda a cui appartiene, oppure `null`/assente per un'immagine **condivisa** di tutto il gruppo, come ogni immagine del legacy) e, nel documento, `createdBy`. PSA, D e SA vedono e gestiscono **tutte** le immagini del gruppo. **CA e PA** vedono e **scelgono** (per un logo, un prodotto, una categoria…) le immagini condivise e quelle delle proprie aziende (il PA: l'azienda del suo punto vendita); **gestiscono** (modificano, cestinano, ripristinano) solo quelle delle proprie aziende. Un'immagine di un'altra azienda è `404`; un'immagine condivisa che CA e PA vedono ma non gestiscono è `403` in scrittura. Un'immagine condivisa nel cestino è `404` per CA e PA (non è loro). Qualsiasi ruolo può filtrare l'elenco con `companyId`.

**Rappresentazione dell'immagine** (tollerante: un documento legacy a cui manca un campo dà `''` o `null`, mai un `500`; `companyId` è l'id esadecimale dell'azienda o `null`):
```json
{
  "data": {
    "id": "6734a1c2e9b1d4a0012ab3f1", "name": "Logo Bar", "title": "Logo Bar", "alt": "Logo Bar", "companyId": null,
    "extension": "png", "mimetype": "image/png", "createdAt": "2026-11-13T10:00:00.123Z",
    "trashed": false, "trashedAt": null, "editable": true,
    "urls": {
      "xs": "https://files.esempio.it/665f1c2e9b1d4a0012ab34a1/media/image/xs/logo-bar-1a2b3c4d.png",
      "s": "…/s/logo-bar-1a2b3c4d.png", "m": "…/m/…", "l": "…/l/…", "xl": "…/xl/…"
    }
  }
}
```
`trashed` è `true` per un'immagine nel cestino, `trashedAt` la data in cui ci è finita (`null` se non è nel cestino o se il legacy l'ha cestinata senza data), `editable` dice se il chiamante può modificarla, cestinarla e ripristinarla: è `true` solo se ha **anche** `products:update` oppure `companies:update` (chi ha la sola lettura la vede sempre `false`) e l'immagine è nel suo perimetro (sempre per PSA, D e SA; per CA e PA solo per le immagini delle proprie aziende). Ogni lettura e scrittura di una singola immagine restituisce l'header `ETag`. `urls` è `${filesHost del gruppo}/${groupId}/media/image/${taglia}/${basename}` (il nome del file codificato per URL) quando `filesHost` del gruppo è un URL `https` valido (senza credenziali, query o frammento), altrimenti `null`. Le taglie sono larghezze di 100, 250, 500, 800 e 1200 pixel (mai ingrandite: un'immagine più piccola ha la sua larghezza in tutte le taglie), nello stesso formato del file caricato.

### POST /v1/groups/{groupId}/media/images
- **Autenticazione e permesso:** Bearer backoffice, `products:update` oppure `companies:update`. Limiti, oltre a quello generale: 30 upload al minuto per utente (`RATE_LIMIT_MEDIA_UPLOAD_PER_USER`), **300 al giorno per utente** (`RATE_LIMIT_MEDIA_UPLOAD_PER_USER_DAILY`) e **2000 al giorno per gruppo** (`RATE_LIMIT_MEDIA_UPLOAD_PER_GROUP_DAILY`, conta solo le richieste arrivate al gruppo dopo la verifica del permesso); `429 RATE_LIMITED` con `Retry-After` (fino a un giorno per le quote giornaliere). Le finestre giornaliere sono fisse (24 ore UTC).
- **Query:** `companyId` (24 esadecimali, opzionale): l'azienda a cui appartiene l'immagine. **CA e PA devono darlo** e solo per le proprie aziende (`422 companyId required` se manca, `404` se non è una loro azienda); PSA, D e SA possono ometterlo (immagine di tutto il gruppo). L'azienda deve esistere nel gruppo e non essere nel cestino (`422 companyId incorrect`). Una query con altri parametri o con `companyId` ripetuto è `422`; la query si controlla **prima** di leggere il body.
- **Body:** `multipart/form-data` con **un solo file nel campo `file`** e nessun altro campo o parte; al massimo 10 MB. Il tipo si riconosce **dai byte** del file (JPEG, PNG o WebP), non dal tipo dichiarato né dal nome: SVG, GIF e tutto il resto sono rifiutati. L'immagine ha al massimo 40 megapixel e un lato di al più 16383 pixel.
- **Comportamento:** l'immagine viene decodificata, raddrizzata secondo l'orientamento EXIF e **privata di ogni metadato** (EXIF, posizione, profili, commenti); si producono le cinque taglie; il nome del file è generato dal server (`<nome originale ridotto a lettere minuscole, cifre e trattini>-<8 esadecimali casuali>.<jpg|png|webp>`) e `title` e `alt` sono il nome originale senza estensione. L'immagine va **nel gruppo dell'URL** (anche per un PSA o un D), mai nel gruppo dell'utente. Non è una transazione: in caso di errore vengono rimossi **solo gli oggetti caricati da questa richiesta** (mai un oggetto preesistente con lo stesso nome: se il nome è occupato si riprova una volta con un altro suffisso) e non resta alcun documento. Ogni upload ha una scadenza complessiva di 60 secondi sullo storage; il server elabora poche immagini alla volta.
- **Risposta:** `201` con l'immagine, header `Location` (`/v1/groups/{groupId}/media/images/{imageId}`)
- **Errori:** comuni; `403`; `404` (gruppo fuori perimetro); `413` (più di 10 MB); `415` (la richiesta non è `multipart/form-data`, oppure il file non è un JPEG, PNG o WebP); `422` (`details`: `file` `required` senza file; `file` `unknown` file in un campo diverso da `file`; `(body)` `unknown` campi di testo o più file; `file` `incorrect` immagine danneggiata, con più di 40 megapixel o con un lato oltre 16383 pixel, o WebP animato: anche un file troncato o con avvisi del decodificatore); `400 BAD_REQUEST` (body multipart non valido); `429`; `503 SERVICE_UNAVAILABLE` se lo storage non è configurato (`MEDIA_STORAGE=disabled`, prima di leggere il body), non risponde, oppure il server ha troppi upload in corso (con `Retry-After: 5`); `422` anche per `companyId` (`required`, `incorrect`)

### GET /v1/groups/{groupId}/media/images
- **Autenticazione e permesso:** Bearer backoffice, `products:read` oppure `companies:read`
- **Query:** `companyId` (filtra per azienda), `trashed` (`true` elenca le immagini nel cestino che il chiamante gestisce, `false` o assente quelle attive), `limit` (1–50, predefinito 50), `cursor`, `sort` (`createdAt` o `-createdAt`, predefinito `-createdAt`: le più recenti per prime; `name`, `-name`), `q` (ricerca letterale, senza distinzione di maiuscole, su nome, titolo e nome del file)
- **Risposta:** `200` con `{ data: [immagine…], page: { limit, next } }`
- **Errori:** comuni; `403`; `404`; `422` (parametri non validi, cursore non valido, `trashed` diverso da `true`/`false`)

### GET /v1/groups/{groupId}/media/images/{imageId}
- **Autenticazione e permesso:** Bearer backoffice, `products:read` oppure `companies:read`
- **Risposta:** `200` con l'immagine e l'header `ETag` (anche se è nel cestino, per chi la gestisce)
- **Errori:** comuni; `403`; `404 NOT_FOUND` per un'immagine inesistente, che non è un'immagine, di un altro gruppo o fuori dal perimetro del chiamante; `422` per `imageId` malformato

### PATCH /v1/groups/{groupId}/media/images/{imageId}
- **Autenticazione e permesso:** Bearer backoffice, `products:update` oppure `companies:update`. Header **`If-Match`** obbligatorio (l'`ETag` della lettura).
- **Body** (almeno una chiave, allowlist): `name` (testo non vuoto), `title` e `alt` (testo, `""` o `null` li svuota) fino a 150 caratteri, senza caratteri di controllo né `<`, `>`, `"`; `companyId` (24 esadecimali o `null` per renderla di tutto il gruppo), **solo PSA, D e SA**. Mai `basename`, `dirname`, `mimetype`, `extension`, `type`: una chiave sconosciuta è `422 unknown`. Il file non si tocca e **le copie nei prodotti, nelle categorie e nelle altre schede non vengono aggiornate** (restano com'erano al momento della scelta).
- **Risposta:** `200` con l'immagine e il nuovo `ETag`; una richiesta che non cambia nulla non scrive e restituisce lo stesso `ETag`. Registro delle attività: `media.updated`.
- **Errori:** comuni; `403` (immagine condivisa per CA e PA, oppure `companyId` da CA o PA); `404`; `409 CONFLICT` (immagine nel cestino, con `details: [{ field: "trashed", issue: "incorrect" }]`; immagine di cui è iniziata l'eliminazione definitiva, con `details: [{ field: "trash", issue: "deleting" }]`; o cambiata mentre la richiesta era in corso); `412` (versione superata); `422` (`If-Match` mancante o non valido; chiavi sconosciute; testi non validi; `companyId` `incorrect` se l'azienda non esiste, è nel cestino o non è del gruppo); `429` solo per il limite generale (come i prodotti, nessun limite dedicato)

### POST /v1/groups/{groupId}/media/images/{imageId}/trash
- **Autenticazione e permesso:** Bearer backoffice, `products:update` oppure `companies:update`; `If-Match` obbligatorio.
- **Comportamento:** mette l'immagine nel cestino (`trash: true`, `trashDate`, `trashedBy`); l'immagine esce dall'elenco e dalle scelte e compare nella pagina del cestino (`kind` `images`). Le schede che già la usano restano come sono. Registro: `media.trashed`.
- **Risposta:** `200` con l'immagine (`trashed: true`, `trashedAt`) e il nuovo `ETag`
- **Errori:** come `PATCH`; `409` se è già nel cestino

### POST /v1/groups/{groupId}/media/images/{imageId}/restore
- **Autenticazione e permesso:** come `…/trash`; `If-Match` obbligatorio.
- **Comportamento:** toglie l'immagine dal cestino (`trash: false`, tolti `trashDate` e `trashedBy`). Registro: `media.restored`. Anche un'immagine cestinata dal legacy senza data si ripristina.
- **Risposta:** `200` con l'immagine; `409` se non è nel cestino, oppure se ne è iniziata l'eliminazione definitiva (`details: [{ field: "trash", issue: "deleting" }]`: l'immagine non torna più, si può solo completare l'eliminazione); altri errori come `PATCH`.

### POST /v1/groups/{groupId}/media/images/trash
- **Autenticazione e permesso:** come `…/trash`. Body `{ "ids": ["<24 esadecimali>", …] }` (1–100 id, nessun'altra chiave), limite di 4 KB.
- **Risposta:** `200` con `{ data: { results: [{ id, outcome: "trashed" } | { id, outcome: "skipped", issue }] } }`, nell'ordine degli id (i doppi contano una volta). `issue`: `notFound` (inesistente o fuori perimetro), `forbidden` (condivisa per CA e PA), `alreadyTrashed`, `conflict` (cambiata nel frattempo). Un guasto dello storage o del database (`503`) interrompe la chiamata: non è un esito per immagine.

### DELETE /v1/groups/{groupId}/media/images/{imageId}
- **Autenticazione e permesso:** Bearer backoffice, **`media:delete`** (PSA, D, SA); `If-Match` obbligatorio. Limite di frequenza condiviso con le azioni di amministrazione del cestino (`RATE_LIMIT_TRASH_ADMIN_PER_USER`).
- **Comportamento:** elimina **per sempre** un'immagine che è già nel cestino. Prima si cercano le schede che la usano: prodotti (principale e galleria), categorie (principale e icona), marche e reparti (principale), aziende (i due loghi dell'app clienti), punti vendita (`logoLight`, `coverLight`, `logoKiosk`, `coverKiosk`, `productPlaceholderKiosk`) e cataloghi premi della fidelity; **anche una scheda nel cestino è un uso**. Poi si rimuovono i cinque oggetti dello storage, **coi nomi ricavati dal documento** (cartella fissa `<groupId>/media/image/<taglia>/`; un nome che non è un nome semplice non designa alcun oggetto, e nemmeno un file nominato anche da un altro documento del gruppo: in entrambi i casi si elimina il solo documento e si registra un avviso), un oggetto già assente è un successo; solo allora si elimina il documento, se è ancora com'era stato letto. **Prima di toccare lo storage** il documento riceve il marcatore `deletingAt` (con un nuovo `updateDate`) con una scrittura condizionata al cestino e alla versione letta: un ripristino arrivato prima la fa fallire (`409`, nessun oggetto rimosso), uno arrivato dopo è rifiutato (`409`, `trash`/`deleting`), così non resta mai un'immagine ripristinata senza file; il marcatore non si toglie se la rimozione fallisce. Registro: `media.deleted`, senza il nome del file.
- **Risposta:** `204` senza corpo
- **Errori:** comuni; `403`; `404`; `409 CONFLICT` se l'immagine non è nel cestino, oppure è ancora in uso: `details` elenca fino a 20 usi come `{ "field": "products.<id>", "issue": "referenced", "meta": { "name": "Caffè", "code": "CAF-1" } }` (il tipo è `products`, `categories`, `brands`, `departments`, `companies`, `places` o `prizeCatalogues`; `code` solo per i prodotti, altrimenti `null`); `412`; `422`; `429`; `503 SERVICE_UNAVAILABLE` se lo storage non è configurato o non risponde, se un oggetto non si può rimuovere (**il documento resta nel cestino**, col marcatore di eliminazione in corso, e la chiamata si può ripetere dopo aver riletto la versione con `GET`) o se la ricerca degli usi supera il tempo massimo (mai interpretata come "non in uso").

### Cestino generale: tipo `images`
Il cestino del gruppo (`/v1/groups/{groupId}/trash/{kind}/…`) ha il tipo **`images`**: elenco e conteggio (immagini che il chiamante gestisce: CA e PA non vedono le condivise), `restore` (permesso `products:update` oppure `companies:update`), `delete` (permesso `media:delete`, **al più 10 id** per chiamata, `422` `ids` `tooMany` oltre: ogni eliminazione cerca gli usi in collection senza indice; le immagini ancora in uso sono saltate con `issue: "referenced"`) ed `empty` (svuota la scheda: **solo PSA**, **al più 10 immagini per chiamata**, poi `next`; nessuna scadenza automatica). Un'immagine cestinata dal legacy (`trash: true` senza data) compare con data `null` e si ripristina.

## Contatori della home (`/v1`)

Conteggi in tempo reale per la home del backoffice. Nessuna delle due route è aperta alla chiave di negozio né a `/public/v1`; nessuna ha parametri; ogni lettura ha un limite di tempo e alla scadenza risponde `503` (mai uno `0` finto). Le due route e `GET /v1/activations/overview` hanno un **rate limit comune** di 60 letture al minuto per utente (`RATE_LIMIT_HOME_PER_USER`; oltre, `429 RATE_LIMITED` con `Retry-After`), in aggiunta ai limiti generali: un'apertura della home ne fa al massimo tre. Ogni contatore è uguale al numero di righe che la lista corrispondente mostra a quell'utente senza filtri (stesse funzioni di perimetro), salvo le eccezioni indicate.

### GET /v1/home/counters
- **Permesso:** `groups:read`, ma solo il PSA e i dealer: ogni altro perimetro (SA, CA, PA) → `403`.
- **Risposta:** `200`
```json
{ "data": { "groups": 6, "demoGroups": 1, "companies": 10, "places": 10, "users": 17, "fliteAccounts": 4, "dealers": 2 } }
```
- **Campi:** `groups` (i gruppi non nel cestino, **demo compresi**; per un D i suoi gruppi disponibili come li mostra `GET /v1/groups`: attivi e non nel cestino), `demoGroups` (di cui demo), `companies`, `places` e `users` (non nel cestino, dei soli gruppi non nel cestino del perimetro: per il PSA tutti, per un D i suoi; gli utenti sono quelli di `GET /v1/users` con un gruppo, quindi per un D i ruoli che può gestire, mai PSA e D), `fliteAccounts` (tutti gli account fLite della lista: per un D i propri) e `dealers` (anagrafica dei dealer; `null` per un D).
- **Differenza dalle liste:** per il PSA `GET /v1/companies`, `/places` e `/users` mostrano anche i gruppi nel cestino (vista di amministrazione); il contatore no.
- **Errori:** `401`, `403`, `429`, `503`.

### GET /v1/groups/{groupId}/counters
- **Permesso:** route di gruppo (accesso standard: `404` fuori perimetro o per un gruppo inesistente) e almeno uno tra `companies:read`, `places:read`, `users:read`, `products:read`, `contacts:read`.
- **Risposta:** `200`
```json
{ "data": { "companies": 2, "places": 2, "users": 4, "products": 3, "contacts": 100000, "capped": ["contacts"] } }
```
- **Campi:** un contatore è **`null`** se il chiamante non ha il permesso di lettura della lista corrispondente (mai `0`); altrimenti è il numero di righe che quella lista gli mostra senza filtri, non nel cestino: `companies` (perimetro dell'azienda: un CA solo le proprie), `places` (perimetro di azienda e punto vendita), `users` (la lista utenti del gruppo, ruoli gestibili), `products` (la famiglia `products` della lista, con il perimetro delle categorie per CA e PA), `contacts`. `products` e `contacts` si contano fino a 100000: oltre, il valore è 100000 e il nome sta in `capped` (sempre presente, `[]` normalmente). Un conteggio esattamente uguale al tetto non è `capped`.
- **Errori:** `401`, `403`, `404`, `429`, `503`.

## Gruppi (`/v1`)

Il gruppo è il cliente della piattaforma. Tutte le route di questa sezione sono **route di gruppo**: `groupId` (24 caratteri esadecimali minuscoli) è verificato rispetto al perimetro del chiamante **prima** del permesso. Un id malformato, inesistente o fuori perimetro dà lo **stesso** `404 NOT_FOUND`: un dealer raggiunge solo i propri gruppi, un SA solo il proprio, CA e PA non hanno i permessi dei gruppi (`403 FORBIDDEN`); un gruppo sospeso o nel cestino è raggiungibile solo dal PSA (`404` per gli altri). L'elenco è `GET /v1/groups` ("Dati di riferimento"). Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `404 NOT_FOUND`.

Rappresentazione del gruppo:
```json
{
  "id": "665f1c2e9b1d4a0012ab34a1",
  "name": "Gruppo Esempio",
  "description": null,
  "dealerId": "665f1c2e9b1d4a0012ab34d1",
  "status": "active",
  "trashed": false,
  "demo": false,
  "features": { "cash": true, "rooms": true, "ordering": false, "warehouse": true, "tobaccosGamesMonopoly": false, "productsVariants": true, "services": false, "appointments": false, "customersApp": false, "media": false, "email": false, "scales": false, "delivery": false, "autoDepartments": false, "advancedProducts": false },
  "languages": ["it", "en"],
  "statsSettings": { "openingTime": "05:00", "compressProductsCategories": false, "timeSlots": [{ "from": "09:00", "to": "13:00" }], "crmProfilingMonths": 12 },
  "integrations": {
    "yellgo": { "enabled": true, "apiKeySet": true },
    "leggimenu": { "enabled": false, "apiKeySet": false },
    "plateform": { "enabled": false, "apiKeySet": false },
    "cooperto": { "enabled": false, "apiKeySet": false },
    "qodeup": { "enabled": false, "apiKeySet": false },
    "statmanager": { "enabled": false, "apiKeySet": false }
  },
  "publicApi": { "enabled": false, "defaultRateLimitPerMinute": 60, "defaultDailyQuota": 10000, "groupRateLimitPerMinute": 120, "groupDailyQuota": 20000 },
  "priceLists": [{ "id": "Zk3vQ0aT9bX2mN7pLw4HcA", "name": "Listino base", "enabled": true, "isDefault": true }],
  "taxes": [{ "id": "n1P8xQwR2cV5tYb7KdLm0g", "rate": 22, "department": 1, "description": null, "vatNature": null }],
  "currencies": [{ "code": "EUR", "symbol": "€" }],
  "measureUnits": [{ "id": "q7HfT1uE4sA9zB3nXkC6Mw", "value": "pz" }],
  "warehouseRules": [{ "id": "b2JdU8oY5rG1vF6hPzL3Qe", "type": "load", "name": "Carico da fornitore", "quantity": "+", "value": "+", "useLoadUnit": false, "counterpart": "suppliers", "isDefault": true, "cashLoad": false, "cashUnload": false }],
  "fidelityCardRules": [{ "currency": "EUR", "pointValue": null, "discountPercentage": null }],
  "dataCluster": "cluster0",
  "createdAt": "2024-02-01T10:00:00.000Z",
  "updatedAt": "2026-11-06T08:30:00.000Z"
}
```
`features` ha sempre le 15 feature del catalogo, `false` se nel documento mancano o non sono booleane. `description` e le date possono essere `null`. `languages` sono codici ISO 639-1. `statsSettings.timeSlots` ha ore intere (`from` da `00:00` a `23:00`, `to` da `01:00` a `24:00`). `statsSettings.crmProfilingMonths` (dal passo ST13b) è la finestra di profilazione del CRM in mesi (intero 1–36), **12 se il gruppo non l'ha scelta** (la chiave non esiste nel legacy). `integrations` ha sempre i sei provider (`yellgo`, `leggimenu`, `plateform`, `cooperto`, `qodeup`, `statmanager`): `apiKeySet` dice solo se una chiave è impostata, **la chiave non è mai restituita dal dettaglio**: la legge, in chiaro, solo `GET /v1/groups/{groupId}/integrations/{provider}/key` (PSA e D). `dataCluster` (l'id del cluster con i dati del gruppo, `null` per il cluster di default) è presente **solo per il PSA**. `publicApi` (le API pubbliche del gruppo, passo 9A: `enabled` è l'interruttore, spento se assente; i due limiti sono quelli che le nuove chiavi del gruppo ereditano, e valgono i default della piattaforma se il gruppo non ne ha) è presente **solo per PSA e D**: il SA non lo vede. I sei cataloghi della scheda gruppo (`priceLists` … `fidelityCardRules`) sono nel dettaglio; fidelity, preferiti e promozioni si leggono dalle loro route (sezione "Cataloghi del gruppo"). Non sono mai esposti `apiKey`, host dei dati e dei file, `type`, `plan`, scadenza, elenco dei punti vendita del sistema precedente.

### GET /v1/groups/{groupId}
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:read`
- **Ruoli:** PSA, D (propri gruppi) e SA (proprio gruppo); CA e PA `403`
- **Header particolari:** risposta con `ETag: W/"…"` (debole, SHA-256 del contenuto della risposta per il ruolo del chiamante) e `Cache-Control: no-store` come le altre: il browser non conserva copie; il client tiene la propria copia in memoria e la rivalida con `If-None-Match`. Con `If-None-Match` contenente il tag (anche `*` o un elenco) la risposta è `304` **senza body**. Il tag cambia a ogni modifica visibile del gruppo; due ruoli diversi possono avere tag diversi (solo il PSA vede `dataCluster`).
- **Risposta:** `200` con il gruppo (esempio sopra), oppure `304`
- **Errori:** comuni; `403 FORBIDDEN` (CA, PA)

### PATCH /v1/groups/{groupId}
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:update`
- **Ruoli e campi** (D-13): ogni ruolo può inviare solo i campi della propria colonna; un campo non ammesso dà `403 FORBIDDEN` con `details: [{ "field": "demo", "issue": "notAllowed" }]` e non si scrive nulla.
  | Campo | PSA | D | SA |
  |---|---|---|---|
  | `name`, `description`, `languages`, `statsSettings` | sì | sì | sì |
  | `features`, `integrations` | sì | sì | no |
  | `demo` | sì | no | no |
  | `publicApi` | sì | solo a parità di valori | no |
  Lo stato (sospensione) e il cestino non si modificano da qui: hanno le loro azioni, riservate al PSA.
- **Body** (JSON Merge Patch, massimo 16 KB, almeno un campo, nessun'altra proprietà):
  | Campo | Tipo | Vincoli |
  |---|---|---|
  | `name` | stringa | 1–200 caratteri, senza caratteri di controllo |
  | `description` | stringa o `null` | 1–1000 caratteri; `null` la svuota |
  | `languages` | array di stringhe | codici ISO 639-1 minuscoli, fino a 10, senza ripetizioni; `[]` svuota |
  | `statsSettings.openingTime` | stringa o `null` | `HH:mm` |
  | `statsSettings.compressProductsCategories` | booleano | |
  | `statsSettings.timeSlots` | array | fino a 48 elementi `{ "from": "HH:00", "to": "HH:00" }`, ore intere (`from` 00–23, `to` 01–24); se inviato sostituisce l'elenco. **Dal passo ST7** le fasce non si sovrappongono e coprono tutte le 24 ore; `to` è l'ora che chiude la fascia e una fascia con `to` non dopo `from` attraversa la mezzanotte (`22:00`–`06:00`); `06:00`–`06:00` copre l'intero giorno; l'elenco vuoto è ammesso (le statistiche usano le quattro fasce predefinite). Un'ora coperta due volte: `422` `statsSettings.timeSlots.N` `overlap` (N è la fascia che si sovrappone a una precedente); un'ora scoperta: `422` `statsSettings.timeSlots` `gap`. I gruppi già salvati non sono bloccati: le regole valgono a ogni nuovo salvataggio delle fasce |
  | `statsSettings.crmProfilingMonths` | intero | 1–36 (dal passo ST13b; fuori intervallo `422` `minimum`/`maximum`, non intero `type`): la **finestra di profilazione del CRM** in mesi (predefinita 12). Le uscite per persona del CRM (elenco e scheda dei clienti, segmenti RFM, coorti, prodotti preferiti, margine per cliente) usano solo le vendite di questa finestra, che termina alla fine del periodo chiesto. La modifica è registrata in `group.updated` con il valore prima e dopo; una richiesta del CRM in corso con la finestra vecchia **non consegna** il risultato (verifica finale) |
  | `features` | oggetto | parziale: solo le feature inviate cambiano (le 15 del catalogo, booleani) |
  | `integrations` | oggetto | parziale per provider: `{ "<provider>": { "enabled": bool, "apiKey": string o null } }`; `apiKey` è la chiave del provider (16–256 caratteri ASCII stampabili, senza spazi), **non è mai restituita da questa route né registrata**. **Generazione (D-29, 11 dicembre 2026):** se, dopo la modifica, un'integrazione **nominata nella richiesta** è accesa e non ha una chiave, la **genera il server** (256 bit casuali, `base64url`, 43 caratteri) nella stessa scrittura; una chiave già presente **non si rigenera mai da sola** (né a un nuovo `enabled: true`, né a un salvataggio che non la nomina). Per averne una nuova si **rimuove** quella attuale con `apiKey: null` mentre l'integrazione è (o diventa) accesa: il server ne genera subito un'altra. Con `apiKey: null` su un'integrazione spenta la chiave si toglie e basta. Una chiave scelta dal chiamante (`apiKey` stringa) è ancora ammessa e si salva così com'è. La chiave si legge con `GET …/integrations/{provider}/key` |
  | `demo` | booleano | |
  | `publicApi` | oggetto | parziale, **solo il PSA** cambia un valore: `{ "enabled": bool, "defaultRateLimitPerMinute": intero 1–6000, "defaultDailyQuota": intero 1–10 000 000, "groupRateLimitPerMinute": intero 1–6000, "groupDailyQuota": intero 1–10 000 000 }`, ognuno facoltativo (i due `group…` sono il tetto di tutte le chiavi del gruppo insieme, default 120 al minuto e 20 000 al giorno), nessun'altra proprietà. Un D che invia un valore **diverso** dall'attuale riceve `403` con `details: [{ "field": "publicApi.enabled", "issue": "notAllowed" }]` (uno per campo cambiato) e non si scrive nulla; con gli stessi valori la richiesta è accettata. Il SA non può inviare `publicApi` (`403`, `publicApi` `notAllowed`). |
  ```json
  { "description": null, "features": { "services": true }, "integrations": { "yellgo": { "enabled": true, "apiKey": "<chiave del provider>" } } }
  ```
- **Risposta:** `200` con il gruppo aggiornato (stessa forma del dettaglio, senza `ETag`). Una richiesta che non cambia nessun valore non scrive e non registra nulla. Viene registrato `group.updated` con i valori prima e dopo (per le integrazioni solo lo stato e se la chiave è impostata, mai la chiave; una chiave impostata, generata, sostituita o rimossa è segnalata come `integrationKeysChanged.<provider>: true`, senza valore).
- **Concorrenza sulle chiavi generate:** la chiave generata si scrive solo se nel documento non ce n'è ancora una (filtro dello stesso aggiornamento atomico). Di due richieste concorrenti che accendono la stessa integrazione senza chiave scrive la prima; la seconda lascia stare la chiave, rilegge il gruppo (con la chiave del vincitore) e applica il resto. Se anche il secondo tentativo trova il documento cambiato nel frattempo, la risposta è `409 CONFLICT`. Due guardie analoghe proteggono lo stato di una chiave non generata: chi **accende** un'integrazione senza generare una chiave richiede che la chiave letta sia ancora presente, e chi **toglie** la chiave (`apiKey: null`) senza rigenerarla (integrazione non accesa) richiede che l'integrazione sia ancora spenta; se nel frattempo un'altra richiesta le ha cambiate, la richiesta rilegge il gruppo e riprova una sola volta, poi `409 CONFLICT`: un'integrazione non resta mai accesa senza chiave.
- **Errori:** comuni; `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`; `403 FORBIDDEN` (campo non ammesso per il ruolo); `409 CONFLICT` (il documento del gruppo contiene un contenitore delle impostazioni che non è un oggetto e non può accogliere la modifica; oppure il gruppo è cambiato di nuovo durante la generazione di una chiave, vedi sopra); `422 VALIDATION_ERROR` (per campo; `(body)`/`required` per body vuoto)

### GET /v1/groups/{groupId}/integrations/{provider}/key
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `integrationKeys:read` (D-29, modificato l'11 dicembre 2026); route di gruppo, non aperta alla chiave di negozio
- **Ruoli:** solo PSA e D (propri gruppi); SA, CA, PA ed E `403`. Un gruppo fuori perimetro, inesistente o con id malformato è `404 NOT_FOUND` (il perimetro si verifica prima del permesso)
- **Parametri di percorso:** `groupId`; `provider` uno tra `yellgo`, `leggimenu`, `plateform`, `cooperto`, `qodeup`, `statmanager` (altro valore `422`)
- **Rate limit:** `integrationKeyRead:user`, 30 richieste al minuto per utente (`RATE_LIMIT_INTEGRATION_KEY_READ_PER_USER`); oltre la soglia `429 RATE_LIMITED` con `Retry-After`
- **Header particolari:** la risposta è sempre con `Cache-Control: no-store`, **non è mai compressa** (la chiave è un segreto) e non ha `ETag`
- **Risposta:** `200` con la chiave **in chiaro**, oppure `apiKey: null` se l'integrazione non ha una chiave (o il valore salvato non è una chiave valida: 16–256 caratteri ASCII stampabili senza spazi). Le chiavi non sono mai restituite dal dettaglio del gruppo né da altre route: il valore non va conservato nei log né in un archivio persistente del client.
  ```json
  { "data": { "provider": "yellgo", "apiKey": "chiave-di-esempio-non-reale-0123456789" } }
  ```
- **Registro attività:** ogni lettura riuscita registra l'evento di sicurezza `group.integrationKeyRead` (attore, gruppo, `metadata.provider`), **mai la chiave**.
- **Errori:** comuni; `403 FORBIDDEN` (ruolo senza permesso), `404 NOT_FOUND` (gruppo fuori perimetro; un gruppo sospeso o nel cestino è raggiungibile solo dal PSA), `422 VALIDATION_ERROR` (provider sconosciuto), `429 RATE_LIMITED`. L'evento si scrive **prima** di consegnare la chiave: se il registro non risponde, la chiave non è consegnata (`5xx`).

### POST /v1/groups/{groupId}/suspension
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:suspend`; solo **PSA**
- **Body:** nessuno
- **Risposta:** `200` con il gruppo (`status: "suspended"`). Il gruppo è rifiutato a tutti tranne al PSA; **tutte le sessioni degli utenti del gruppo sono revocate** (a lotti) e i loro token legacy svuotati. Eventi di sicurezza `group.suspended` e `session.revoked`.
- **Errori:** comuni; `403 FORBIDDEN`; `409 CONFLICT` (già sospeso)

### DELETE /v1/groups/{groupId}/suspension
- **Autenticazione e permesso:** Bearer backoffice, `groups:suspend`; solo **PSA**
- **Risposta:** `204` senza body. Il gruppo torna attivo; le sessioni revocate dalla sospensione restano revocate (gli utenti rifanno il login) e una sessione ancora aperta per una gara con la sospensione viene chiusa prima della riattivazione. Evento `group.reactivated`.
- **Errori:** comuni; `403 FORBIDDEN`; `409 CONFLICT` (non è sospeso)

### POST /v1/groups/{groupId}/trash
- **Autenticazione e permesso:** Bearer backoffice, `groups:trash`; solo **PSA**
- **Body:** nessuno
- **Risposta:** `200` con il gruppo (`trashed: true`), con la stessa revoca delle sessioni della sospensione. Eventi `group.trashed` (sicurezza e dati) e `session.revoked`. Nessuna API elimina definitivamente un gruppo: l'eliminazione avviene solo con lo strumento da riga di comando `purge:trashed-groups` (`doc/Technical-Guide.md`).
- **Errori:** comuni; `403 FORBIDDEN`; `409 CONFLICT` (già nel cestino)

### POST /v1/groups/trash
- **Autenticazione e permesso:** Bearer backoffice, `groups:trash`; solo **PSA** (route di piattaforma, come `POST /v1/trash/groups/restore`). Body `{ "ids": [ … ] }` (1–100 id, nessun'altra chiave), limite di 8 KB.
- **Comportamento:** cestino in blocco, ogni gruppo come `POST /v1/groups/{groupId}/trash` (stessa revoca di sessioni e chiavi, eventi `group.trashed`). Ogni gruppo è verificato come il gruppo di un percorso (esistenza e perimetro); gli accessi del PSA sono registrati. Ogni id passa dalle stesse regole dell'operazione singola (permesso, perimetro, stato, scritture e registro attività), con la versione letta dal server in quel momento al posto dell'`If-Match` (la scrittura la ricontrolla comunque in modo atomico); un rifiuto salta l'elemento e non ferma gli altri. Gli id ripetuti contano una volta. Nessuna `Idempotency-Key`: ripetere la chiamata dà `skipped` sugli elementi già fatti. Un guasto (`503`) interrompe la chiamata: non è un esito per elemento.
- **Risposta:** come `…/companies/trash` (`issue`: `notFound`, `alreadyTrashed`).
- **Errori:** comuni; `403`; `422`

### POST /v1/groups/{groupId}/restore
- **Autenticazione e permesso:** Bearer backoffice, `groups:trash`; solo **PSA**
- **Body:** nessuno
- **Risposta:** `200` con il gruppo (`trashed: false`); come la riattivazione chiude prima le sessioni rimaste aperte. Eventi `group.restored` (sicurezza e dati).
- **Errori:** comuni; `403 FORBIDDEN`; `409 CONFLICT` (non è nel cestino)

### GET /v1/groups/{groupId}/services
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `users:read`; il gruppo deve avere la feature `services` (altrimenti `403 FEATURE_DISABLED`)
- **Ruoli:** i ruoli con il permesso, nel proprio perimetro
- **Query:** `limit` (1–100, default 50), `cursor`, `sort` (`name`, anche `-name`; default `name`), `q` come nelle "Liste"; `q` cerca nel nome
- **Risposta:** `200`: i servizi del gruppo (prodotti di tipo servizio non nel cestino) in forma compatta, per la scelta di `serviceIds` nella scheda utente. `name` è il nome nella lingua dell'utente che chiama, o nella prima lingua disponibile (stringa vuota se manca)
  ```json
  { "data": [{ "id": "665f1c2e9b1d4a0012ab34f0", "name": "Taglio donna" }], "page": { "limit": 50, "next": null } }
  ```
- **Errori:** comuni; `403 FORBIDDEN`, `403 FEATURE_DISABLED`; `422` (parametri o cursore non validi)

### GET /v1/groups/{groupId}/lookup/products
### GET /v1/groups/{groupId}/lookup/product-categories
### GET /v1/groups/{groupId}/lookup/customers
### GET /v1/groups/{groupId}/lookup/contact-groups
- **Superficie:** backoffice. Letture compatte **in sola lettura** per i selettori dei preferiti e delle promozioni (in attesa dei domini completi), sul modello di `/services`.
- **Autenticazione e permesso:** Bearer backoffice, `products:read` (lo stesso di preferiti e promozioni, che le usano: PSA e D sempre, gli altri ruoli secondo `products.r`); route di gruppo (stesso perimetro e stessi `404` delle altre); **nessuna feature richiesta**.
- **Query:** `limit` (1–100, default 50), `cursor`, `sort` (`name`, anche `-name`; default `name`), `q` (cerca nel nome, testo letterale senza distinzione di maiuscole), `ids` (facoltativo: da 1 a 100 id separati da virgola, per risolvere i nomi degli elementi già scelti; id di altri gruppi, inesistenti o nel cestino non compaiono; si combina con `q` e con la paginazione). Solo `/lookup/products` accetta anche `type` (`product`, `service`, `exempt`, `tobaccos`, `games`, `monopoly`; altro valore è `422`) e `modifier` (`true` o `false`, altro valore o parametro ripetuto `422`): con `true` solo i prodotti-variante non cestinati (`variant.status` esattamente `true`, i prodotti che una categoria può avere come modificatori), con `false` solo gli altri (`variant.status` assente o diverso da `true`), senza il parametro tutti i prodotti non cestinati come prima; si combina con `q`, `ids`, `type` e il cursore, forma della risposta invariata. Parametri sconosciuti, `ids` non valido o con più di 100 id: `422`.
- **Risposta:** `200`, elenco ordinato per nome con `page` (`limit`, `next`); solo i campi sotto, mai altri dati del documento:
  | Route | Elemento | Elementi inclusi |
  |---|---|---|
  | `/lookup/products` | `{ "id", "name", "type" }` | prodotti non nel cestino; `name` per lingua come i servizi (lingua dell'utente, ripiego sulla prima disponibile, `""` se manca); `type` è `null` se assente o non testo |
  | `/lookup/product-categories` | `{ "id", "name" }` | categorie non nel cestino; `name` per lingua come sopra |
  | `/lookup/customers` | `{ "id", "name" }` | contatti con `customer: true` non nel cestino (i fornitori non compaiono); `name` è la ragione sociale, altrimenti "nome cognome"; i valori nel formato cifrato del vecchio sistema non si mostrano (`""` se non resta nulla); nessuna email, telefono o indirizzo |
  | `/lookup/contact-groups` | `{ "id", "name" }` | gruppi di contatti (senza cestino); `name` è una stringa |
  ```json
  { "data": [{ "id": "665f1c2e9b1d4a0012ab34f0", "name": "Shampoo", "type": "product" }], "page": { "limit": 50, "next": null } }
  ```
- **Errori:** comuni; `403 FORBIDDEN`; `404` (gruppo fuori perimetro); `422` (parametri o cursore non validi)
- **Cache:** `ETag` e `304` con `If-None-Match` (vedi "Liste")
- `/services` resta invariato (permesso `users:read` e feature `services`, per la scheda utente).

### GET /v1/groups/{groupId}/lookup/price-lists
- **Superficie:** backoffice. Elenco compatto dei listini del gruppo, per assegnarli agli utenti e ai tipi di carta (CA e PA non hanno `groups:read`); la modifica dei listini resta a PSA, D, SA (`/price-lists`).
- **Autenticazione e permesso:** Bearer backoffice, **almeno uno** tra `users:read`, `fidelity:read` e `groups:read` (l'elenco compatto non è sensibile; serve alla scheda utente e ai tipi di carta fedeltà); `403` se il chiamante non ne ha nessuno. Route di gruppo (stesso perimetro e stessi `404` delle altre); nessuna feature richiesta.
- **Risposta:** `200`, `{ "data": [{ "id", "name", "enabled", "isDefault" }] }`, senza paginazione (al massimo 50 listini, come `GET /price-lists`); solo i listini, mai altri dati del gruppo.
  ```json
  { "data": [{ "id": "665f1c2e9b1d4a0012ab34f0", "name": "Listino 1", "enabled": true, "isDefault": true }] }
  ```
- **Errori:** comuni; `403 FORBIDDEN`; `404` (gruppo fuori perimetro)
- **Cache:** `ETag` e `304` con `If-None-Match` (vedi "Liste")

### GET /v1/groups/{groupId}/lookup/email-templates
- **Superficie:** backoffice. Elenco compatto dei modelli di e-mail del gruppo (`email_templates`), per scegliere i `templateId` delle prenotazioni e degli appuntamenti di un punto vendita (passo 7D).
- **Autenticazione e permesso:** Bearer backoffice, `places:update` (PSA, D, SA, CA e PA: chi può salvare un punto vendita). Nessuna feature.
- **Query:** come le altre letture compatte (`limit` 1–100, `cursor`, `sort=name`, `q`, `ids` 1–100).
- **Risposta:** `200`, `{ "data": [{ "id", "name" }], "page": { "limit", "next" } }`, per nome, senza i modelli nel cestino; mai il testo né l'HTML. Un nome che non è un testo è `""`.
- **Errori:** comuni; `403`; `404` (gruppo fuori perimetro); `422`
- **Cache:** `ETag` e `304` con `If-None-Match` (vedi "Liste")

### GET /v1/groups/{groupId}/lookup/taxes
- **Superficie:** backoffice, route di gruppo, non aperta alla chiave di negozio. **Permesso:** almeno uno tra `products:read` e `groups:read` (così un CA o un PA che gestisce i reparti sceglie l'aliquota senza `groups:read`). Senza paginazione (al massimo 30 aliquote), con `ETag`.
- **Risposta:** `200` `{ data: [{ id, rate, department, vatNature, description }] }`, gli stessi nomi di `/taxes`, letti in modo tollerante e **nessun altro dato del gruppo**. **Errori:** `401`, `403`, `404` (gruppo fuori perimetro).

### GET /v1/groups/{groupId}/lookup/languages
- **Superficie:** backoffice. Le lingue del gruppo (`settings.languages`), per i testi del kiosk (CA e PA non hanno `groups:read`).
- **Autenticazione e permesso:** Bearer backoffice, **almeno uno** tra `places:update`, `groups:read` e `products:read`.
- **Risposta:** `200`, `{ "data": [{ "code": "it" }, { "code": "en" }] }`, senza paginazione; solo i codici che sono testi, `[{ "code": "it" }]` se il gruppo non ne ha.
- **Errori:** comuni; `403`; `404`
- **Cache:** `ETag` e `304`

## Nuovo cliente (`/v1`, passo 8A)

Sostituisce il form "Nuovo cliente" e `groups/generate` del legacy: **una sola operazione atomica e idempotente** che crea il gruppo, il suo super amministratore (SA), la prima azienda, il primo punto vendita e i reparti, in una transazione sul cluster comune. Il gruppo nasce sempre sul cluster comune (D-25): `dataCluster` non è accettato.

### POST /v1/groups
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:create` (nel tetto di PSA e D soltanto: SA, CA, PA ed E `403`)
- **Header:** `Idempotency-Key` obbligatorio (UUID, vedi "Idempotenza" in "Punti vendita"): la stessa chiave con lo stesso body dà la stessa risposta e **non crea un secondo gruppo**; con un body diverso `409` (`issue: "reused"`). Una richiesta che fallisce libera la chiave. Limite per utente come le creazioni di utenti (ogni creazione calcola un hash scrypt): oltre la soglia `429 RATE_LIMITED` con `Retry-After`
- **Body** (`application/json`, massimo 32 KB; allowlist: ogni chiave non elencata è `422` `unknown`):
  - `group`: `name` (1–200, obbligatorio); `features` (facoltativo, oggetto con le 15 feature del catalogo, ognuna booleana e facoltativa: libere per PSA e D; senza indicazione valgono `cash` e `productsVariants` accese, le altre spente); `demo` (booleano, **solo PSA**); `dealerId` (24 esadecimali, **solo PSA**).
  - `company`: `name` (1–150) e `vatNumber` (1–30) obbligatori; `address` con `street`, `postcode`, `city`, `country` (ISO alpha-2 maiuscolo) obbligatori e `province` facoltativa; `fiscalCode`, `email`, `phone` facoltativi; `eInvoicing` facoltativo con `recipientCode` (6–7 caratteri alfanumerici, maiuscolo), `pec` (indirizzo e-mail). Il form non ha l'hub di fatturazione: è sempre vuoto (`hub` è `422` `unknown`).
  - `place`: `name` (1–150, l'insegna) obbligatorio; `address` facoltativo (`street`, `postcode`, `city` obbligatori e `province` facoltativa: è la casella "dati diversi dall'azienda" del form; senza, il punto vendita ha l'indirizzo dell'azienda; il paese è quello dell'azienda); `contactName`, `email`, `phone` facoltativi; `plan` (`basic`, `advanced`, `enterprice`, `tgm-secondary`, `desk-secondary`; senza `advanced`); `expirationDate` (data-ora ISO 8601 UTC, oppure una sola data `2030-12-31` che vale la fine di quel giorno, 23:59:59 `Europe/Rome`; senza, il 31 dicembre dell'anno corrente alle 23:59:59 `Europe/Rome`; `null` non è ammesso).
  - `user`: l'SA del nuovo gruppo, con `username` (stesse regole dello username, univoco senza distinguere maiuscole, D-15) e `password` (**provvisoria**, policy D-19: 12–128 caratteri) obbligatori; `firstName`, `lastName`, `email`, `phone` facoltativi. L'SA deve cambiare la password al primo accesso.
  - `taxes`: da 1 a 30 aliquote `{ rate (0–100), department (1–99) }`, ciascuna con il proprio reparto (reparti ripetuti `422` `incorrect` su `taxes.<i>.department`).
  - **Mai accettati**: `role`, permessi, `status`, `apiKey`, `dataCluster`, id, `groupId`, né altri campi.
  ```json
  { "group": { "name": "Nuovo Cliente", "features": { "rooms": true } },
    "company": { "name": "Cliente Srl", "vatNumber": "00743110157", "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" }, "eInvoicing": { "recipientCode": "ABC1234" } },
    "place": { "name": "Insegna Centro", "plan": "advanced" },
    "user": { "username": "mario.rossi", "password": "provvisoria-lunga", "firstName": "Mario", "lastName": "Rossi" },
    "taxes": [{ "rate": 10, "department": 1 }, { "rate": 22, "department": 2 }] }
  ```
- **Regole per ruolo** (`403 FORBIDDEN` con `details` `{ field, issue: "notAllowed" }` per ogni campo non ammesso): il **dealer** è sempre il dealer del gruppo e dell'SA (`group.dealerId` `403`); non può creare un gruppo `demo` (`group.demo`), né scegliere il piano `desk-secondary` (`place.plan`). Il **PSA** può indicare un `dealerId` (un dealer attivo e non nel cestino, altrimenti `404 NOT_FOUND`) o nessuno.
- **Regole sui dati** (`422`, tutti i campi insieme): paese esistente e provincia tra quelle del paese; partita IVA italiana con cifra di controllo (all'estero 2–30 caratteri ASCII stampabili) e codice fiscale italiano valido (maiuscolo); **un'azienda italiana ha almeno uno tra `eInvoicing.recipientCode` e `eInvoicing.pec`** (`company.eInvoicing.recipientCode` `required`); la provincia dell'indirizzo del punto vendita è del paese dell'azienda; password secondo D-19 (`user.password` con `tooShort`, `tooLong`, `sameAsUsername`).
- **Cosa viene creato**, in una sola transazione (o tutto o niente, **database del gruppo compreso**: le collection nascono con gli inserimenti): il gruppo nel formato legacy con tutte le chiavi che i lettori del legacy e del POS leggono senza controlli (feature, sei integrazioni spente, un listino predefinito, EUR, unità `pz`, tre regole di magazzino standard, aliquote, regole delle carte fedeltà, `fidelity`), l'SA con la matrice completa del suo ruolo, le opzioni della cassa con il listino predefinito e l'ambito di tutto il gruppo, l'azienda e il punto vendita con la loro copia nel common e `groups.places[]`, un reparto per aliquota nel database del gruppo. `groups.apiKey` (la chiave del gruppo che usano il POS e le app legacy) è generata dal server con 256 bit casuali: **non è mai restituita, né registrata, né accettata come credenziale da questo backend** (`401`).
- **Header particolari:** `Location: /v1/groups/{groupId}`
- **Risposta:** `201`
  ```json
  { "data": { "groupId": "665f1c2e9b1d4a0012ab34a1", "companyId": "665f1c2e9b1d4a0012ab34c1", "placeId": "665f1c2e9b1d4a0012ab34e1", "userId": "665f1c2e9b1d4a0012ab34f1" } }
  ```
  Mai la password né la chiave del gruppo. Le risorse si leggono con le route di gruppo, azienda, punto vendita e utente.
- **Registro attività:** `group.created`, `company.created`, `place.created` e `user.created` (con l'id del nuovo gruppo), senza password, chiavi né hash.
- **Errori:** comuni; `403` (ruolo, campi riservati), `404` (dealer inesistente, disattivato o nel cestino), `409` (`user.username` `taken`; chiave di idempotenza riusata con un altro body o richiesta con la stessa chiave in corso), `413` (oltre 32 KB), `415`, `422` (`Idempotency-Key` mancante o non valido, regole sopra), `429`
- **Username proposto (8.1.4):** il wizard propone lo username dal nome e cognome come il legacy (`nome.cognome` in minuscolo, senza spazi) e ne verifica la disponibilità con `GET /v1/usernames/{username}/availability` (`users:create`, nel tetto di PSA e D, stessa regola D-15 della creazione, 15 richieste al minuto): il suggerimento è del client, il server non ne aggiunge uno.

## Cataloghi del gruppo (`/v1`)

Undici elenchi custoditi nel documento del gruppo, ciascuno una sotto-risorsa REST di `/v1/groups/{groupId}`. Sono **route di gruppo** (stesso controllo di perimetro e stessi `404` della sezione precedente; un gruppo sospeso o nel cestino solo per il PSA). Regole comuni:
- **Permessi.** I sei elenchi della scheda gruppo seguono `groups:read` (lettura) e `groups:update` (scrittura): PSA, D e SA. I tipi di carta, le raccolte punti e i cataloghi premi seguono `fidelity:read` / `fidelity:update`; i preferiti e le promozioni `products:read` / `products:update`. Questi ultimi permessi li hanno PSA e D sempre e gli altri ruoli secondo la matrice dell'utente (`fidelity.r/w` e `products.r/w`).
  | Famiglia | Permessi | PSA | D | SA | CA | PA |
  |---|---|---|---|---|---|---|
  | `price-lists`, `taxes`, `currencies`, `measure-units`, `warehouse-rules`, `fidelity-card-rules` | `groups:read` / `groups:update` | sì | sì | secondo `groups.r/w` | no | no |
  | `fidelity/card-types`, `fidelity/points-collections`, `fidelity/prize-catalogues` | `fidelity:read` / `fidelity:update` | sì | sì | secondo `fidelity.r/w` | secondo `fidelity.r/w` | secondo `fidelity.r/w` |
  | `product-favorites`, `promotions` | `products:read` / `products:update` | sì | sì | secondo `products.r/w` | secondo `products.r/w` | secondo `products.r/w` |
  Con i valori predefiniti per un utente nuovo: `fidelity` è attivo solo per il SA; `products` per SA, CA e PA.
- **Operazioni.** `GET` elenco (`200`, `{ "data": [ … ] }`, senza paginazione né `page`: ogni catalogo ha un limite di elementi); `POST` crea (`201` con l'elemento e `Location: /v1/groups/{groupId}/<segmento>/{id}`; l'`id` è generato dal server e non si può inviare, tranne il codice delle valute); `PATCH /{id}` modifica (JSON Merge Patch: ciò che non è inviato resta, `null` svuota i campi nullable, un array inviato sostituisce quello salvato; almeno un campo, altrimenti `422` `(body)`/`required`; `200` con l'elemento, e una richiesta che non cambia nulla non scrive); `DELETE /{id}` (`204`). `/fidelity-card-rules` ha solo `GET` e `PUT /{currency}`. Un `{id}` sconosciuto o non valido è `404`; un metodo non previsto `405`.
- **Forma dei dati.** Gli elementi sono scritti nel formato del vecchio sistema, con i suoi tipi; i campi che il nuovo sistema non gestisce restano nel documento. Un valore memorizzato non valido si mostra come `null` o come valore predefinito e non fa fallire la lettura.
- **Concorrenza.** Ogni scrittura è una sola modifica del documento del gruppo, condizionata a non essere cambiato dopo la lettura: se due modifiche si incrociano la seconda riceve `409 CONFLICT` (senza dettagli) e può riprovare.
- **Riferimenti.** Gli id che un elemento nomina (punti vendita, prodotti, categorie, contatti, gruppi di contatti) devono esistere nel gruppo e non essere nel cestino: altrimenti `422 VALIDATION_ERROR` con `details` `{ "field": "<campo>.<indice>", "issue": "incorrect" }` (al massimo 20), verificati solo per i campi inviati. Un listino, una raccolta o un catalogo premi **non si elimina se altri elementi del gruppo lo usano**: `409 CONFLICT` con `details` `[{ "field": "cardTypes.<id>", "issue": "referenced" }, …]` (il vecchio sistema lo permetteva).
- **Limiti.** Creare oltre il limite del catalogo dà `422` `(body)`/`tooMany`; un documento che supera 8 MiB con la scrittura dà lo stesso errore (una scrittura che non lo fa crescere è sempre ammessa). Body: 100 KB di default, 256 KB per le promozioni, 1 MB per i cataloghi premi.
- **Eventi.** Ogni scrittura registra `group.<catalogo>.created|updated|deleted` con l'elemento prima e dopo.
- **Errori comuni:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `404 NOT_FOUND`, `405 METHOD_NOT_ALLOWED`, `409 CONFLICT`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422 VALIDATION_ERROR`.
- **Valute e fedeltà.** Per ogni valuta del gruppo esiste una regola fedeltà (`fidelity-card-rules`): si crea con la valuta e si toglie con la valuta.

### /v1/groups/{groupId}/price-lists
Listini. Elemento: `{ "id", "name", "enabled", "isDefault" }`. Limite 50.
- `POST` `{ "name": "Listino asporto", "enabled": true, "isDefault": false }`: `name` obbligatorio (1–100 caratteri), `enabled` default `true`, `isDefault` default `false`. Il **primo** listino del gruppo è per forza il predefinito (`isDefault: false` esplicito è `422` `isDefault`/`incorrect`).
- `PATCH /{id}` `{ "name"?, "enabled"?, "isDefault"? }`. Impostare `isDefault: true` toglie il flag al listino che lo aveva, nella stessa scrittura (c'è sempre esattamente un predefinito); `isDefault: false` sul predefinito è `422` `isDefault`/`incorrect`.
- Il nome è unico senza distinguere le maiuscole: `409` `name`/`taken`.
- `DELETE /{id}`: `409` con `id`/`default` per il predefinito, `id`/`last` per l'ultimo listino, `cardTypes.<id>`/`referenced` se un tipo di carta lo usa.

### /v1/groups/{groupId}/taxes
Aliquote. Elemento: `{ "id", "rate", "department", "description", "vatNature" }`. Limite 30.
- `POST` `{ "rate": 22, "department": 1, "description": "IVA ordinaria", "vatNature": null }`: `rate` obbligatorio (numero 0–100, percentuale); `department` intero 1–99 o `null` (reparto fiscale); `description` 1–200 caratteri o `null`; `vatNature` uno tra `N1`, `N2.1`, `N2.2`, `N3.1`…`N3.6`, `N4`, `N5`, `N6.1`…`N6.9` o `null` (natura IVA della fattura elettronica). Una natura memorizzata fuori elenco si mostra così com'è.
- `PATCH /{id}` con gli stessi campi, tutti facoltativi. `DELETE /{id}`.
- **Reparti** (passo C1): i reparti del gruppo tengono una copia dell'aliquota (`products_departments.tax`). Una modifica dell'aliquota **riallinea la copia** nei reparti con lo stesso `tax.id`, scrivendo **solo le cinque chiavi** `tax.id`, `tax.value`, `tax.department`, `tax.description`, `tax.natura` (le altre chiavi dell'oggetto `tax` restano; aggiorna anche la data di modifica di quei reparti, che il POS usa per gli aggiornamenti incrementali). Se il gruppo è sul cluster del database comune l'aliquota e le copie si scrivono in **una transazione**; se è su un altro cluster l'aliquota si scrive per prima e le copie subito dopo, e poiché il riallineamento tocca solo le copie che differiscono, **ripetere la stessa `PATCH`** (una richiesta che non cambia nulla) completa quanto un'interruzione avesse lasciato. `DELETE /{id}` di un'aliquota che un reparto tiene è `409 CONFLICT` con `details` `[{ "field": "productDepartments.<id>", "issue": "referenced" }]` (al massimo 20). Lo stesso riallineamento vale, dal passo C3, per i **prezzi dei prodotti** (`taxData`) e l'eliminazione di un'aliquota usata da un prezzo è `409` `products.<id>` (vedi "Catalogo: prodotti").

### /v1/groups/{groupId}/currencies
Valute. Elemento: `{ "code", "symbol" }`; l'id nell'URL è il **codice**. Limite 10.
- `POST` `{ "code": "USD", "symbol": "$" }`: `code` tre lettere maiuscole (solo la sintassi ISO 4217, il registro non è verificato), già presente `409` `code`/`taken`; `symbol` 1–8 caratteri senza `<`, `>`, `&`, `"`, `'` né caratteri di controllo. Crea anche la regola fedeltà della valuta (valori `null`).
- `PATCH /{code}` `{ "symbol" }`. `DELETE /{code}` elimina anche la regola fedeltà.
- Il vecchio sistema memorizza il simbolo come entità HTML: l'API mostra e accetta il **carattere**. Conversione solo per i simboli noti, in entrambi i versi: `&euro;` `€`, `&pound;` `£`, `&yen;` `¥`, `&cent;` `¢`, `&curren;` `¤`, `&#8377;` `₹`, `&#8381;` `₽` (`&#8364;` si legge `€`). Ogni altro simbolo si conserva così com'è.

### /v1/groups/{groupId}/measure-units
Unità di misura. Elemento: `{ "id", "value" }`. Limite 50.
- `POST` `{ "value": "kg" }`: `value` 1–20 caratteri, unico senza distinguere le maiuscole (`409` `value`/`taken`). `PATCH /{id}` `{ "value" }`. `DELETE /{id}` (i prodotti che usano il testo non sono controllati).

### /v1/groups/{groupId}/warehouse-rules
Regole di magazzino (causali). Elemento: `{ "id", "type", "name", "quantity", "value", "useLoadUnit", "counterpart", "isDefault", "cashLoad", "cashUnload" }`. Limite 50.
- `type`: `load` (carico) o `unload` (scarico); `quantity` e `value` (come un movimento cambia giacenza e valore): `=`, `+`, `-`; `counterpart`: `suppliers`, `customers`, `indoor`; `useLoadUnit` (solo per gli scarichi: usa l'unità del carico); `cashLoad` e `cashUnload`: la regola di carico (reso) e di scarico (vendita) che usa la cassa, al massimo una per gruppo. `isDefault` indica le regole standard create col gruppo.
- `POST`: `type`, `name` (1–100 caratteri), `quantity`, `value`, `counterpart` obbligatori; `useLoadUnit`, `cashLoad`, `cashUnload` facoltativi. Una regola creata dal client non è mai predefinita.
- `PATCH /{id}`: gli stessi campi tranne `type` (non si cambia). Le regole predefinite non si modificano né si eliminano: `409` `id`/`default`. `useLoadUnit: true` solo su uno scarico, `cashLoad: true` solo su un carico, `cashUnload: true` solo su uno scarico (`422` `notAllowed`); se un'altra regola ha già il flag `409` `cashLoad`/`taken` o `cashUnload`/`taken`.

### /v1/groups/{groupId}/fidelity-card-rules
Regole delle carte fedeltà, una per valuta. Elemento: `{ "currency", "pointValue", "discountPercentage" }`. Solo `GET` e `PUT`.
- `GET`: una voce per ogni valuta del gruppo (valori `null` se non impostata).
- `PUT /{currency}` `{ "pointValue": 0.05, "discountPercentage": null }`: entrambi obbligatori; `pointValue` numero ≥ 0 (quanto vale un punto in denaro) o `null`; `discountPercentage` 0–100 o `null`. Risposta `200` con la regola; `404` se la valuta non è del gruppo.

### /v1/groups/{groupId}/fidelity/card-types
Tipi di carta fedeltà. Permessi `fidelity:*`. Elemento: `{ "id", "enabled", "name", "discountPercentage", "priceListId", "prepaid": { "enabled", "type", "taxPercentage" }, "pointsCollect": { "enabled", "collectionIds" }, "placeIds" }`. Limite 50.
- `POST`: `name` obbligatorio (1–200 caratteri); facoltativi `enabled` (default `true`), `discountPercentage` (0–100, default 0), `priceListId` (id di un listino del gruppo o `null`), `prepaid` (`enabled`, `type` `multi` o `mono`, `taxPercentage` 0–100 o `null`), `pointsCollect` (`enabled`, `collectionIds`: fino a 50 id di raccolte punti del gruppo), `placeIds` (fino a 500 id di punti vendita del gruppo, univoci; i punti vendita in cui la carta vale).
- `DELETE /{id}`: `409` `fidelityCards.<id>`/`referenced` (al più 20) se una carta avanzata ha questo tipo (passo F1).
- `PATCH /{id}` con gli stessi campi (le liste sostituiscono quelle salvate). Riferimenti: `priceListId` / `pointsCollect.collectionIds.N` non presenti nel gruppo `422` `incorrect`; `placeIds.N` che non esiste o è nel cestino `422` `incorrect`.
- **CA e PA** scrivono solo tipi di carta che valgono per punti vendita del proprio perimetro; una lista `placeIds` vuota (tutto il gruppo) è loro vietata: `403 FORBIDDEN` con `details` `placeIds`/`notAllowed` o `placeIds.N`/`notAllowed`. Modificare o eliminare un tipo di carta esistente che vale fuori dal loro perimetro o per tutto il gruppo è `403`.

### /v1/groups/{groupId}/fidelity/points-collections
Raccolte punti. Permessi `fidelity:*`. Elemento: `{ "id", "enabled", "name", "pointConversion", "minAmount", "dateFrom", "dateTo", "pointsExpirationDate", "prizeCatalogueId" }`. Limite 50.
- `pointConversion` è l'importo in denaro per un punto, `minAmount` l'importo minimo (numeri ≥ 0 o `null`); le date sono ISO 8601 o `null`; `prizeCatalogueId` un catalogo premi del gruppo o `null`.
- `POST`: `name` obbligatorio (1–200 caratteri), gli altri facoltativi (`enabled` default `true`). `PATCH /{id}`: gli stessi campi.
- `dateTo` prima di `dateFrom`: `422` `dateTo`/`incorrect`; `prizeCatalogueId` sconosciuto: `422` `incorrect`.
- `DELETE /{id}`: `409` `cardTypes.<id>`/`referenced` se un tipo di carta la usa, o `fidelityCards.<id>`/`referenced` se una carta avanzata ha punti (> 0) su di essa (passo F1).

### /v1/groups/{groupId}/fidelity/prize-catalogues
Cataloghi premi, con i premi dentro l'elemento. Permessi `fidelity:*`. Body fino a 1 MB. Limite 20 cataloghi, 200 premi ciascuno.
- Elemento: `{ "id", "enabled", "name", "prizes": [{ "id", "enabled", "name", "description", "pointsValue", "extraPrice", "redemptionConditions", "image" }] }`. `image` è il descrittore dell'immagine del premio (la stessa forma dei logo dei media) o `null`; in un gruppo senza la funzione `media` è sempre `null`.
- **Immagine del premio (`prizes[].image`).** In scrittura `{ "imageId": "…" }` (un'immagine della libreria media del gruppo) oppure `null` (toglie l'immagine); se `image` è assente il premio tiene la sua. Senza la funzione `media` del gruppo: `422` `prizes.N.image`/`notAllowed`; un'immagine inesistente, nel cestino, di un altro gruppo o che il chiamante non può usare: `422` `prizes.N.image`/`incorrect`. Si salva come `medias.images.main` nella forma legacy; un descrittore già memorizzato che non cambia non si riscrive e le altre chiavi di `medias` restano.
- `POST`: `name` obbligatorio (1–200), `enabled`, `prizes` (ogni premio con `name` obbligatorio, 1–200; `description` e `redemptionConditions` 1–1000 caratteri o `null`, `pointsValue` e `extraPrice` numeri ≥ 0 o `null`; gli id li genera il server).
- `PATCH /{id}`: se `prizes` è presente è **l'intero nuovo elenco**: un premio con l'`id` di uno esistente è quel premio (i campi omessi restano, l'immagine compresa se `image` è assente), uno senza `id` è nuovo (serve `name`), un premio esistente non nominato è eliminato. Un `id` sconosciuto o ripetuto: `422` `prizes.N.id`/`incorrect`; premio nuovo senza nome: `prizes.N.name`/`required`.
- `DELETE /{id}`: `409` `pointsCollections.<id>`/`referenced` se una raccolta punti lo usa.

### /v1/groups/{groupId}/product-favorites
Elenchi di prodotti preferiti. Permessi `products:*`. Elemento: `{ "id", "name", "products": [{ "productId", "position" }] }`. Limite 50 elenchi, 500 prodotti ciascuno.
- `POST`: `name` obbligatorio (1–200), `products` facoltativo (nell'ordine da mantenere; `productId` 24 caratteri esadecimali, `position` intero 0–100000 o `null`). `PATCH /{id}`: `name` e `products` (se presente sostituisce l'elenco).
- Ogni prodotto deve esistere nel gruppo e non essere nel cestino, e non può comparire due volte: `422` `products.N.productId`/`incorrect`.

### /v1/groups/{groupId}/promotions
Promozioni. Permessi `products:*`. Body fino a 256 KB. Limite 200 promozioni, liste interne fino a 500 id.
- Elemento:
  ```json
  {
    "id": "Hm4sV9kD2wQ7xN1bRzP5Ja",
    "enabled": true,
    "name": "Happy hour",
    "description": null,
    "code": "HAPPY",
    "conditions": {
      "placeIds": [], "startDate": "2026-12-01T00:00:00.000Z", "endDate": null,
      "customerIds": [], "contactGroupIds": [],
      "maxUsesPerUser": null, "maxUsesTotal": null, "minAmount": null,
      "currency": "EUR", "amountTax": "tax_included",
      "seatExcluded": false, "serviceExcluded": false, "tipExcluded": false, "deliveryExcluded": false,
      "products": { "type": "only_n", "n": 1, "qt": 1, "productIds": [] },
      "categories": { "type": null, "n": 1, "categoryIds": [] }
    },
    "actions": { "discountType": "on_total", "discountValue": 10, "discountValueType": "percentage", "productIds": [], "categoryIds": [], "freeShipping": false }
  }
  ```
- `POST`: `name` obbligatorio (1–200); gli altri campi hanno i valori predefiniti (`enabled` `true`, `currency` `EUR`, `amountTax` `tax_included`, `n` e `qt` 1, `discountValueType` `percentage`, flag `false`, liste vuote, il resto `null`). `PATCH /{id}`: gli stessi campi; gli oggetti `conditions`, `actions`, `products`, `categories` si fondono per campo, le liste inviate sostituiscono quelle salvate.
- Valori: `description` 1–1000 o `null`; `code` 1–50 o `null`; date ISO 8601 o `null` (salvate come testo, come nel vecchio sistema); `maxUsesPerUser` / `maxUsesTotal` interi ≥ 1 o `null`; `minAmount` ≥ 0 o `null`; `currency` tre lettere maiuscole; `amountTax` `tax_included` o `tax_excluded`; `conditions.products.type` `only_n`, `all` o `null`; `conditions.categories.type` `only_n` o `null`; `n` e `qt` interi 1–1.000.000; `actions.discountType` `on_total`, `on_products`, `on_categories` o `null`; `discountValue` ≥ 0; `discountValueType` `percentage` o `amount`. Liste di id (24 caratteri esadecimali, univoci, fino a 500): `conditions.placeIds`, `customerIds` (contatti), `contactGroupIds`, `products.productIds`, `categories.categoryIds`, `actions.productIds`, `actions.categoryIds`. `conditions.placeIds` vuota significa tutti i punti vendita del gruppo.
- Regole: fine prima dell'inizio `422` `conditions.endDate`/`incorrect`; sconto percentuale oltre 100 `422` `actions.discountValue`/`incorrect`; id inesistenti o nel cestino `422` `<campo>.<indice>`/`incorrect` (ad esempio `conditions.products.productIds.2`).
- **CA e PA** scrivono solo promozioni valide per punti vendita del proprio perimetro (`conditions.placeIds`, lista vuota vietata): `403 FORBIDDEN` con `details` `notAllowed`; modificare o eliminare una promozione che vale fuori perimetro o per tutto il gruppo è `403`.

## Diagnostica dei dispositivi (`/v1`, passo T1)

Sola lettura sulle **copie dei punti vendita** nel database comune (mai sui database dei gruppi): una riga per dispositivo di ogni punto vendita. Il perimetro lo applica il server dal ruolo; il client al massimo restringe con i filtri. Le route non sono aperte alla chiave di negozio (`403 FORBIDDEN`).

**Perimetro** (stesso per le due route): PSA tutti i gruppi; D i propri; SA il proprio gruppo; CA i punti vendita delle proprie aziende; PA i propri punti vendita. Sono sempre esclusi i gruppi nel cestino, i punti vendita nel cestino e quelli di un'azienda nel cestino. Per **PSA e D** sono esclusi anche i gruppi **demo** (come il legacy), a meno che la richiesta nomini quel gruppo con `groupId`; SA, CA e PA leggono il proprio gruppo anche se demo. Un `groupId`, `companyId` o `placeId` fuori dal perimetro non dà errore: il risultato è vuoto.

**Mai restituito**: credenziali della cassa automatica, integrazioni, `server.ip`, `connectorAddress`, host, numeri di serie, parametri dei POS e dei terminali di pagamento, hash, suggerimento, IP e user agent della chiave di negozio. Di ogni dispositivo escono solo i campi elencati sotto.

### GET /v1/diagnostics/devices
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `places:read`
- **Query:**
  | Parametro | Tipo | Note |
  |---|---|---|
  | `limit` | intero 1–100 | default 50 |
  | `cursor` | opaco | quello di `page.next`; un cursore non emesso dal server è `422` (`cursor`/`format`) |
  | `groupId`, `companyId`, `placeId` | 24 caratteri esadecimali | restringono dentro il perimetro |
  | `type` | `desk`, `handheld`, `ordering`, `room-handheld`, `selfordering`, `waiting-list`, `external-display`, `kiosk`, `tgm` | |
  | `q` | testo 1–64 caratteri | cerca, in modo letterale e senza distinzione tra maiuscole e minuscole, nel nome del punto vendita e del dispositivo |
  Parametri sconosciuti (compresi `sort`) sono `422`. L'ordine è fisso: punti vendita per `_id`, dispositivi nell'ordine della lista del punto vendita.
- **Risposta:** `200` `{ data, page }` con `ETag` debole e `Cache-Control: no-store`; `If-None-Match` uguale dà `304` senza corpo. Ogni riga:
  ```json
  {
    "id": "665f1c2e9b1d4a0012ab3601:0",
    "groupId": "665f1c2e9b1d4a0012ab34a1", "groupName": "Gruppo Esempio",
    "companyId": "665f1c2e9b1d4a0012ab3501", "companyName": "Acme S.r.l.", "companyCode": "01234567890",
    "placeId": "665f1c2e9b1d4a0012ab3601", "placeName": "Bar Roma",
    "deviceId": "d1", "deviceName": "Cassa 1", "deviceType": "desk",
    "appVersion": "1.2.3", "server": true,
    "platform": "android", "platformVersion": "13", "model": "Pixel 7",
    "lastDataDownload": "2026-03-05T22:30:15.000Z", "lastSession": "2026-03-06T08:00:00.000Z",
    "storeKey": { "status": "active", "lastSeenAt": "2026-11-16T09:00:00.000Z", "appVersion": "4.5.6" }
  }
  ```
  `id` è `<placeId>:<posizione del dispositivo>`. `companyCode` è la partita IVA. I valori mancanti o del tipo sbagliato nel dato memorizzato sono `null` (i nomi `''`); le date sono ISO UTC (`null` se non sono date). `storeKey.status` è `active` (una chiave attiva, con ultimo uso e versione dell'app dichiarata allo scambio) o `none`.
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN` (permesso mancante o chiave di negozio), `403 PASSWORD_CHANGE_REQUIRED`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`

### GET /v1/diagnostics/devices.csv
- **Superficie:** backoffice
- **Autenticazione e permesso:** come sopra; **rate limit** dedicato per utente (`RATE_LIMIT_DIAGNOSTICS_EXPORT_PER_USER`, 5 al minuto di default) oltre a quello generale.
- **Query:** gli stessi filtri (`groupId`, `companyId`, `placeId`, `type`, `q`), senza `limit` né `cursor` (`limit` è `422`).
- **Risposta:** `200` `text/csv; charset=utf-8` in streaming (a blocchi di 500 righe, con contropressione; il lavoro si ferma se il client chiude), `Content-Disposition: attachment; filename="devices-diagnostic_<AAAA-MM-GG>.csv"`, `Cache-Control: no-store`. UTF-8 con BOM, separatore `;`, fine riga CRLF, valori con `;`, `"` o a capo tra virgolette (`"` raddoppiate). Colonne, nell'ordine: `GRUPPO;AZIENDA;P.IVA;PUNTO VENDITA;DISPOSITIVO;TIPO;VERSIONE FLOOD;SERVER;SISTEMA;VERSIONE;MODELLO;ULT. DOWNLOAD;ULT. SESSIONE;CHIAVE NEGOZIO;ULT. USO CHIAVE;VERSIONE APP NEGOZIO` (le prime tredici come il legacy). `SERVER` è `Sì`/`No`; le date sono `gg-mm-aaaa HH:MM:SS` nel fuso `Europe/Rome`; `CHIAVE NEGOZIO` è `Attiva`/`Nessuna`; una partita IVA di sole cifre ha il prefisso `_` (come il legacy, per non perdere gli zeri in Excel). **Iniezione di formule**: un valore che inizia con `=`, `+`, `-`, `@`, tabulazione o ritorno a capo riceve un `'` iniziale. Senza righe il file ha solo l'intestazione.
- **Limite:** al massimo **50 000 righe**; oltre, `413 PAYLOAD_TOO_LARGE` prima del primo byte (si restringe con i filtri); il file non supera mai il tetto nemmeno se dopo il conteggio si aggiungono righe. Un solo export alla volta per utente (un secondo è `429 RATE_LIMITED`) e al massimo 5 minuti di durata (poi la connessione si chiude).
- **Errori:** `401`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`

### GET /v1/diagnostics/devices.xlsx
- **Superficie:** backoffice
- **Gemella XLSX del CSV:** stesso permesso (`places:read`), stessi filtri (`groupId`, `companyId`, `placeId`, `type`, `q`; `limit` e `cursor` sono `422`), stesso perimetro, stesso tetto di **50 000 righe** (`413 PAYLOAD_TOO_LARGE` prima del primo byte), stesso rate limit per utente (`RATE_LIMIT_DIAGNOSTICS_EXPORT_PER_USER`, lo stesso contatore del CSV) e stesso gate: **un solo export alla volta per utente, CSV e XLSX insieme** (un secondo è `429 RATE_LIMITED`), al massimo 5 minuti. Chiusa alla chiave di negozio.
- **Risposta:** `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` in streaming, `Content-Disposition: attachment; filename="devices-diagnostic_<AAAA-MM-GG>.xlsx"`, `Cache-Control: no-store`. Un solo foglio, `Dispositivi`, con le stesse 16 colonne e le stesse righe del CSV; le celle sono tutte testo (date `gg-mm-aaaa HH:MM:SS` in `Europe/Rome`); la P.IVA fatta di sole cifre porta il prefisso `_` come nel CSV (una sola tabella per i due formati).
- **Errori:** `401`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`

## Documenti in errore (`/v1`, passo 9-ter/3)

Le **fatture e note di credito elettroniche** inviate tramite l'hub Aruba che si trovano nella **coda di invio del legacy** con un errore. Sola lettura: nessun riprova, nessun "gestita manualmente", nessuna scrittura (il `CronEngine` del legacy resta l'unico a inviare e a scrivere la coda). Ci sono solo i documenti **ancora in coda** con un `error` (il caricamento è stato rifiutato dall'hub) o con `sendStatus` tra `processingError`, `rejected`, `notDelivered`, `deliveryImpossible`, `refused`, `effectiveDate` (la stessa condizione della pagina legacy); i rifiuti SDI arriveranno con il dominio dei documenti fiscali. Le route sono solo di `/v1`: **non** esistono su `/public/v1` e non sono aperte alla chiave di negozio.

**Permesso** `errorDocuments:read`, nel tetto del solo **PSA** e dei **D**: SA, CA, PA, E e la chiave di negozio ricevono `403 FORBIDDEN`. **Perimetro** (lo decide il server): il PSA legge tutti i documenti; il D solo quelli dei gruppi **il cui `dealerId` è il suo** (i gruppi disponibili, non nel cestino, risolti da `common.groups`; il `dealerId` scritto nel documento in coda non conta mai). Un `groupId` fuori dal perimetro non dà errore: il risultato è vuoto. Se il database della coda non esiste l'elenco è vuoto (non è un errore); se una lettura supera il tempo massimo (5 s) la risposta è `503 SERVICE_UNAVAILABLE`.

**Mai restituito**: l'`XML`, i dati fiscali e anagrafici della controparte oltre al nome da mostrare, il nome del file dell'hub (`hubId`), l'oggetto `error` grezzo di Aruba e ogni altro campo.

### GET /v1/error-documents
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `errorDocuments:read` (solo PSA e D)
- **Query:**
  | Parametro | Tipo | Note |
  |---|---|---|
  | `limit` | intero 1–100 | default 50 |
  | `cursor` | opaco | quello di `page.next`; un cursore non emesso dal server è `422` (`cursor`/`format`) |
  | `groupId` | 24 caratteri esadecimali | restringe a un gruppo dentro il perimetro |
  | `dealerId` | 24 caratteri esadecimali | **solo PSA**: restringe ai gruppi di quel dealer; un **D** che lo invia riceve `403 FORBIDDEN` |
  | `documentType` | `invoice`, `creditNote` | |
  | `errorCode` | `^[A-Za-z0-9]{1,10}$` | codice dell'errore dell'hub (`0034`, `0099`…), uguaglianza esatta |
  Parametri sconosciuti (compresi `sort` e `q`) o operatori sono `422`. L'ordine è fisso: `_id` decrescente (più recenti per primi).
- **Risposta:** `200` `{ data, page: { limit, next } }` con `ETag` debole e `Cache-Control: no-store`; `If-None-Match` uguale dà `304`. Ogni riga:
  ```json
  {
    "id": "6745a1b2c3d4e5f600112233",
    "groupId": "665f1c2e9b1d4a0012ab34a1", "groupName": "Gruppo Esempio", "companyName": "SUSHINISI SRL",
    "number": "105 M", "date": "2026-09-25T10:00:00.000Z",
    "documentType": "invoice", "eInvoiceType": "TD01",
    "customer": "FABIOLA FREZZA", "total": 33.8, "sendStatus": "queued",
    "error": { "code": "0034", "description": "File già inviato di recente" }
  }
  ```
  `number` è il numero **come lo mostrava il legacy**: il prefisso o il suffisso memorizzato (con il suo separatore, per esempio `/B`, ` M`, `A`) messo prima (`company.invoicesPS = prefix`) o dopo (`suffix`) il numero memorizzato, senza separatore aggiunto (`105 M`, `399/B`, `A647`); con un'altra posizione compare il solo numero. `customer` è nome e cognome per una persona (`customerType` 1) o la ragione sociale per un'azienda (2), `null` altrimenti. `documentType` è `invoice`, `creditNote` o `null`; `eInvoiceType` è il tipo del documento elettronico (`TD01`…). `total` è un importo **decimale in euro**. `groupName` è `null` se il gruppo non esiste più; `groupId` è `null` solo per un documento in coda con un `groupId` che non è un id (dato legacy anomalo, visibile solo al PSA). `error` è `null` se il documento è in elenco per il solo `sendStatus`; `error.description` è **testo semplice** (può contenere il testo di un'altra risposta, anche markup: va mostrato come testo, mai come HTML), tagliato a 2000 caratteri. I valori mancanti o del tipo sbagliato nel dato memorizzato sono `null`; le date sono ISO UTC. **Non c'è una data dell'errore**: il legacy non la memorizza.
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN` (permesso mancante, chiave di negozio, `dealerId` inviato da un D), `403 PASSWORD_CHANGE_REQUIRED`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE` (lettura oltre il tempo massimo)

### GET /v1/error-documents.csv
- **Superficie:** backoffice
- **Autenticazione e permesso:** come sopra; **rate limit** dedicato per utente (`RATE_LIMIT_ERROR_DOCUMENTS_EXPORT_PER_USER`, 5 al minuto di default) oltre a quello generale.
- **Query:** gli stessi filtri (`groupId`, `dealerId`, `documentType`, `errorCode`), senza `limit` né `cursor` (`limit` è `422`).
- **Risposta:** `200` `text/csv; charset=utf-8` in streaming (blocchi di 500 righe, con contropressione), `Content-Disposition: attachment; filename="error-documents_<AAAA-MM-GG>.csv"`, `Cache-Control: no-store`. UTF-8 con BOM, separatore `;`, fine riga CRLF, valori con `;`, `"` o a capo tra virgolette. Colonne, nell'ordine: `NUMERO;DATA;TIPO DOCUMENTO;TIPO FE;CLIENTE;IMPORTO;AZIENDA;GRUPPO;STATO INVIO;CODICE ERRORE;DESCRIZIONE ERRORE`. `DATA` è `gg-mm-aaaa` nel fuso `Europe/Rome`; `TIPO DOCUMENTO` è `Fattura` o `Nota di credito`; `IMPORTO` ha due decimali con la virgola e nessun separatore delle migliaia (`33,80`). **Iniezione di formule**: ogni cella di testo che inizia con `=`, `+`, `-`, `@`, tabulazione o ritorno a capo riceve un `'` iniziale (l'importo, costruito da un numero, no). La descrizione è già tagliata a 2000 caratteri. Senza righe il file ha solo l'intestazione.
- **Limite:** al massimo **50 000 righe**; oltre, `413 PAYLOAD_TOO_LARGE` prima del primo byte (si restringe con i filtri). Un solo export alla volta per utente (un secondo è `429 RATE_LIMITED`) e al massimo 5 minuti di durata.
- **Errori:** `401`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE`

### GET /v1/error-documents.xlsx
- **Superficie:** backoffice. Gemella di `GET /v1/error-documents.csv`: **stessa tabella**, stesse colonne e stessa intestazione italiana, stessi filtri e stesso perimetro, stessa autorizzazione, stessi controlli prima del primo byte.
- **Autenticazione e permesso:** come `.csv`. **Rate limit:** la stessa regola dedicata per utente del CSV (`RATE_LIMIT_ERROR_DOCUMENTS_EXPORT_PER_USER`); CSV e XLSX contano insieme.
- **Query:** come `.csv` (`groupId`, `dealerId`, `documentType`, `errorCode`; `limit` e `cursor` sono `422`).
- **Risposta:** `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` in streaming, `Content-Disposition: attachment; filename="error-documents_<AAAA-MM-GG>.xlsx"`, `Cache-Control: no-store`. Un solo foglio, `Documenti in errore`, con la riga delle intestazioni in grassetto e bloccata. Testi come nel CSV (la `DATA` è il testo `gg-mm-aaaa` nel fuso `Europe/Rome`; un testo che un foglio leggerebbe come formula ha un apice davanti); `IMPORTO` è un **numero** (cella vuota se manca).
- **Limite:** come `.csv`: al massimo **50 000 righe** (oltre, `413 PAYLOAD_TOO_LARGE` prima del primo byte); **un solo export alla volta per utente, CSV e XLSX insieme** (un secondo è `429 RATE_LIMITED`); al massimo 5 minuti.
- **Errori:** `401`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `413 PAYLOAD_TOO_LARGE`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE`

## Template e-mail del gruppo (`/v1`, passo T2)

Testi e HTML delle e-mail che il gruppo invia (conferme di prenotazione e di appuntamento, report avanzato); i punti vendita li scelgono nelle impostazioni (`GET /v1/groups/{groupId}/lookup/email-templates`). Collection `email_templates` del database del gruppo. Tutte le route sono **di gruppo** (il gruppo è verificato sul perimetro del chiamante: PSA e D sul gruppo scelto, SA, CA e PA sul proprio), richiedono la **feature `email`** del gruppo (altrimenti `403 FEATURE_DISABLED`, qualunque ruolo) e **non sono aperte alla chiave di negozio**. Permessi: lettura `places:read`, scrittura `places:update`. Un template è del gruppo, non di un punto vendita: CA e PA vedono e modificano quelli di tutto il gruppo, come nel legacy.

**L'HTML non si serve mai come HTML.** Compare solo come campo stringa di una risposta JSON (`Content-Type: application/json`, `X-Content-Type-Options: nosniff`); nessuna route risponde `text/html`. Il server **non lo sanifica** (decisione dell'utente: è il contenuto di un'e-mail): il backoffice lo mostra solo in un riquadro isolato (documento a parte, con `sandbox` senza `allow-same-origin` e una propria CSP) e mai con `innerHTML`. L'HTML e il testo non entrano mai nei log, né in quelli dell'applicazione né nel registro attività.

**Forma.** Elenco: `{ id, name, updatedAt }` (mai testo né HTML). Dettaglio: `{ id, name, text, html, createdAt, updatedAt }`, con `ETag` forte (la versione: HMAC di id, nome, testo, HTML e data dell'ultima modifica; il `If-Match` della scrittura successiva). Le date sono ISO 8601 UTC, `null` se il documento (storico) non ne ha; un campo del tipo sbagliato è `''`.

**Limiti e validazione** (per allowlist, nessun documento del client è memorizzato così com'è): `name` obbligatorio, 1–150 caratteri dopo il trim, nessun carattere di controllo; `text` al massimo 64 KB (UTF-8); `html` al massimo **256 KB** (UTF-8), stringa, **memorizzato come inviato** (nessuna normalizzazione). In `text` e `html` sono rifiutati NUL e gli altri caratteri di controllo (`U+0000–0008`, `000B`, `000C`, `000E–001F`, `007F`) tranne tabulazione, a capo e ritorno a capo: `422` con `issue` `pattern`; Unicode non ben formato `format`; troppo lungo `maxLength`; tipo sbagliato `type`; campo sconosciuto `unknown`. Il corpo ha un limite di 2 MB: oltre `413 PAYLOAD_TOO_LARGE`; un corpo che non è JSON `415`.

### GET /v1/groups/{groupId}/email-templates
- **Superficie:** backoffice. **Permesso:** `places:read` + feature `email`.
- **Query:** `limit` 1–100 (50), `cursor`, `sort` (`name` default, `-name`, `updatedAt`, `-updatedAt`), `q` (1–64 caratteri, cerca nel solo nome, in modo letterale e senza distinzione tra maiuscole e minuscole).
- **Risposta:** `200` `{ data: [{ id, name, updatedAt }], page: { limit, next } }`.
- **Errori:** `401`, `403 FORBIDDEN`, `403 FEATURE_DISABLED`, `404 NOT_FOUND` (gruppo fuori perimetro), `422 VALIDATION_ERROR`, `429`.

### POST /v1/groups/{groupId}/email-templates
- **Permesso:** `places:update` + feature `email`. **`Idempotency-Key`** obbligatoria (UUID): lo stesso invio ripetuto dà la stessa risposta; la stessa chiave con un corpo diverso `409`.
- **Body:** `{ name, text?, html? }` (`text` e `html` vuoti se mancano).
- **Risposta:** `201` `{ data }` (il dettaglio), `Location` e `ETag`. Il documento memorizzato ha le sole chiavi `name`, `text`, `html`, `insertDate`, `updateDate`. Registra `emailTemplate.created`.
- **Errori:** `401`, `403`, `409 CONFLICT` (chiave riusata con altro corpo, o richiesta ancora in corso), `413`, `415`, `422` (`Idempotency-Key` `required`/`format`, campi), `429`.

### GET /v1/groups/{groupId}/email-templates/{templateId}
- **Permesso:** `places:read` + feature `email`. **Risposta:** `200` `{ data }` con `ETag`. **Errori:** `404 NOT_FOUND` (anche un id di un altro gruppo), `422` per un id malformato.

### PATCH /v1/groups/{groupId}/email-templates/{templateId}
- **Permesso:** `places:update` + feature `email`. **`If-Match`** obbligatorio (l'`ETag` letto).
- **Body:** almeno uno tra `name`, `text`, `html` (un corpo vuoto è `422` `(body)`/`required`). Solo i campi inviati cambiano.
- **Risposta:** `200` `{ data }` con il nuovo `ETag`. Una richiesta che non cambia nulla non scrive e non registra nulla (risposta con lo stesso `ETag`). Registra `emailTemplate.updated`.
- **Errori:** `404`, `412 PRECONDITION_FAILED` (il template è cambiato dopo che l'hai letto: rileggilo), `409 CONFLICT` (cambiato mentre la richiesta girava), `413`, `415`, `422` (`If-Match` `required`/`format`, campi).

### DELETE /v1/groups/{groupId}/email-templates/{templateId}
- **Permesso:** `places:update` + feature `email`. Eliminazione definitiva (il legacy non ha un cestino per i template).
- **Rifiutata con `409 CONFLICT`** finché un punto vendita del gruppo, **cestinati compresi**, nomina il template in `appointment.email.templateId` o in `roomsSettings.reservation.{emailNotification,email,emailConfirmedStatus,emailRefusedStatus,emailChangeStatus}.templateId`; la verifica si fa sulle **copie** dei punti vendita nel database comune. `details` elenca i punti vendita **del perimetro del chiamante**, al massimo 20: `{ field: "places.<placeId>", issue: "referenced" }`. Un CA o un PA non riceve mai l'id di un punto vendita fuori dal proprio perimetro: ne vede uno solo, anonimo, `{ field: "places", issue: "referenced" }` (il `409` resta). PSA, D e SA vedono tutti.
- **Risposta:** `204` senza corpo. Registra `emailTemplate.deleted`. **Errori:** `404`, `409` (come sopra), `422` per un id malformato.

**Registro attività:** `emailTemplate.created`, `emailTemplate.updated`, `emailTemplate.deleted`, risorsa `emailTemplate` con l'id e il gruppo; `changes` contiene il nome e un'impronta troncata (`textDigest`, `htmlDigest`) del contenuto: mai il testo né l'HTML.

## Catalogo: reparti, marche e gruppi di attributi (`/v1`, passo C1)

Tre risorse del database del gruppo, tutte **route di gruppo** (il gruppo è verificato sul perimetro del chiamante: PSA e D sul gruppo scelto, SA, CA e PA sul proprio; `404` fuori perimetro), sulla sola superficie `/v1`, **non aperte alla chiave di negozio** né a `/public/v1`. Permessi: lettura `products:read`, scrittura `products:update`. Collection `products_departments`, `products_brands`, `products_attributes`.

| Risorsa | Feature del gruppo | Perimetro per punto vendita |
|---|---|---|
| `/v1/groups/{groupId}/product-departments` | `cash` (altrimenti `403 FEATURE_DISABLED`, qualunque ruolo) | sì |
| `/v1/groups/{groupId}/product-brands` | nessuna | sì |
| `/v1/groups/{groupId}/product-attribute-groups` | nessuna | no |

**Operazioni (uguali per le tre risorse).**
- `GET` elenco: `{ data: [...], page: { limit, next } }`, cursore opaco. Query: `limit` 1–100 (50), `cursor`, `sort` (`name` predefinito o `-name`; per i reparti anche `code` e `-code`), `q` (1–64 caratteri: cerca nel nome, in **tutte** le lingue, come testo letterale e senza distinzione tra maiuscole e minuscole; nessuna espressione regolare del client), `enabled` (`true` o `false`: solo reparti e marche). Il nome ordina come il testo nella lingua dell'utente che chiama (o nella prima che la voce ha); l'ordine è quello binario del database (le maiuscole prima delle minuscole), come in ogni elenco del sistema. Il codice dei reparti ordina come numero anche quando il vecchio sistema lo ha salvato come testo; un codice che non è un numero intero ordina per primo.
- `POST`: **`Idempotency-Key`** obbligatoria (UUID); `201` `{ data }` con `Location` e `ETag`. La stessa chiave con lo stesso corpo ripete la risposta, con un corpo diverso `409`.
- `GET /{id}`: `200` `{ data }` con `ETag` forte (la versione: HMAC di tutti i campi che il backend gestisce). Un id di un altro gruppo, sconosciuto o fuori dal perimetro del chiamante è `404`; malformato `422`.
- `PATCH /{id}`: **`If-Match`** obbligatorio (l'`ETag` letto; mancante `422` `If-Match`/`required`, malformato `422` `format`, non più attuale `412 PRECONDITION_FAILED`, cambiata mentre la richiesta girava `409 CONFLICT`; la scrittura richiede la `updateDate` letta così com'è memorizzata, di qualunque tipo, e sempre anche `placesAvailability` com'era: il vecchio sistema lo scrive senza toccare la data). Almeno un campo (`422` `(body)`/`required`). Solo i campi inviati cambiano; una richiesta che non cambia nulla non scrive e non registra nulla (stesso `ETag`). `200` `{ data }` con il nuovo `ETag`.
- `DELETE /{id}`: eliminazione **definitiva** (`204`; vale solo se anche `placesAvailability` è com'era quando è stata letta, altrimenti `409`), rifiutata con `409 CONFLICT` se la voce è in uso (vedi sotto). `404` se non esiste. L'eliminazione vale solo se la voce è ancora com'era quando è stata letta (stessa `updateDate`, di qualunque tipo o assente): altrimenti `409 CONFLICT` senza `details`.
- `POST /delete` (**solo reparti, marche e categorie**, non i gruppi di attributi): **eliminazione in blocco** `{ "ids": [ … ] }` (1–20 id, nessun'altra chiave, `422` altrimenti; limite 2 KB; `413` oltre). Ogni id passa dalla **stessa** eliminazione della route singola (perimetro, `products:update`, controllo dei riferimenti, scrittura valida solo se la voce è ancora com'era quando il server l'ha letta, evento `…deleted` per ogni voce eliminata), senza `If-Match` (la versione la legge il server); le categorie si trattano nell'ordine degli id, quindi un genitore prima del figlio resta (`referenced`). Risposta `200` `{ "data": { "results": [ { "id", "outcome": "deleted" } | { "id", "outcome": "skipped", "issue" } ] } }`, nell'ordine degli id, ripetuti tolti; `issue`: `notFound` (inesistente, di un altro gruppo o fuori perimetro), `forbidden` (voce per tutti i punti vendita o con punti non propri, per CA e PA), `referenced` (voce in uso), `conflict` (cambiata o sparita mentre la richiesta girava). Il limite è prudente (la ricerca dei riferimenti può pesare) e una chiamata conta una richiesta del limite di frequenza delle eliminazioni definitive (`RATE_LIMIT_TRASH_ADMIN_PER_USER`, `429`). Nessuna `Idempotency-Key`. Un guasto (`503`) interrompe la chiamata. Errori: `401`, `403` (permesso o `FEATURE_DISABLED` per i reparti), `404` (gruppo), `413`, `415`, `422`, `429`.
- Corpi limitati a 64 KB (`413`); un corpo non JSON è `415`; campo sconosciuto `422` `unknown` (nessun oggetto del client arriva al database).
- Errori comuni: `401`, `403 FORBIDDEN`, `403 FEATURE_DISABLED`, `403 PASSWORD_CHANGE_REQUIRED`, `404`, `409`, `412`, `413`, `415`, `422`, `429`.

**Testi per lingua** (`name`, `description`, nomi degli attributi): oggetti `{ "it": "Bibite", "en": "Drinks" }`, chiavi di due lettere minuscole che siano **lingue del gruppo** (`settings.languages`, `it` se il gruppo non ne elenca; `422` `name.<lingua>`/`incorrect`). Un nome è di 1–150 caratteri dopo il trim senza caratteri di controllo; una descrizione di 0–1000 caratteri (a capo e tabulazione ammessi). Alla creazione il `name` deve avere il testo **nella lingua richiesta**: quella dell'utente che chiama se il gruppo la ha, altrimenti la prima del gruppo (`422` `name.<lingua>`/`required`). In `PATCH` i testi si fondono per lingua: una lingua inviata si imposta, una lingua con `null` si toglie, le altre restano; un nome non resta mai senza testi né perde la lingua richiesta che aveva. Una lingua già memorizzata e non più del gruppo non blocca una modifica che non la tocca.

**Punti vendita (`placeIds`)** di reparti e marche: l'elenco dei punti vendita per cui la voce vale; **vuoto vuol dire tutti i punti vendita** (come nel vecchio sistema). Ogni id deve essere un punto vendita del gruppo non nel cestino (`422` `placeIds.<indice>`/`incorrect`, verificato solo per gli id che la voce non aveva già); al massimo 200, senza ripetizioni.
- **PSA, D e SA** non hanno limiti.
- **CA e PA** lavorano nel perimetro calcolato dal server (i punti vendita delle proprie aziende, o i propri). Vedono (`GET` elenco e dettaglio) le voci con elenco vuoto o che nomina almeno un proprio punto vendita, `404` per le altre, e di queste ricevono **solo i propri punti vendita** in `placeIds`. Le risposte di reparti, marche e gruppi di attributi hanno un campo booleano in sola lettura **`editable`**, calcolato dal server: dice se il chiamante può modificare ed eliminare la voce (sempre vero per PSA, D e SA; per CA e PA vero solo se la disponibilità è **non vuota e interamente nel loro perimetro**, oppure se la voce è per tutti e il gruppo ha **un solo punto vendita fuori dal cestino** (vedi sotto)).
- **Modifica ed eliminazione per CA e PA**: solo delle voci `editable`. `PATCH` e `DELETE` di una voce per tutti i punti vendita, condivisa con punti vendita fuori perimetro o con elementi anomali in `placesAvailability` sono `403 FORBIDDEN` (senza `details`), prima di ogni altro controllo. In creazione e in modifica `placeIds` contiene solo punti vendita del proprio perimetro, almeno uno: un id fuori perimetro è `403` con `details` `placeIds.<indice>`/`notAllowed`, un elenco vuoto `403` con `[{ "field": "placeIds", "issue": "notAllowed" }]`.
- **Gruppo con un solo punto vendita (passo C5).** Se il gruppo ha **esattamente un punto vendita non nel cestino** (letto dal server a ogni richiesta, nessuna cache, **da due fonti che devono concordare**: la collection `places` del database del gruppo e la copia in `common.places`, con lo stesso unico id; in caso di disaccordo, copia mancante o lettura fallita vale la regola dei due punti vendita) e quel punto vendita è nel perimetro del chiamante (CA o PA di quel punto vendita, o la chiave di negozio), una voce **per tutti** vale come interamente propria: `editable: true`, si modifica e si elimina per intero, e se ne può **creare** una con `placeIds` vuoto o assente. Vale per reparti, marche, categorie e prodotti. Con due o più punti vendita (o se l'unico non è nel perimetro) tutto resta come descritto qui. Non cambia nulla per PSA, D e SA.
- **Una voce è "per tutti i punti vendita" solo se `placesAvailability` è assente, `null` o vuota.** Gli elementi che non sono ObjectId (anche il testo esadecimale) sono anomali: non sono punti vendita, non si mostrano, e una voce che ne contiene non è modificabile da CA e PA.
- **Gruppi di attributi**: li scrivono (`POST`, `PATCH`, `DELETE`) solo PSA, D e SA; CA e PA ricevono `403` anche con `products:update`, la lettura resta a `products:read` (`editable: false`).

**Immagine** (reparti e marche, `image`): solo se il gruppo ha la **feature `media`**; senza la feature il campo non compare nelle risposte e inviarlo è `422` `image`/`notAllowed`. Si invia `{ "imageId": "<id di un'immagine della libreria del gruppo>" }` o `null` (toglie l'immagine); un'immagine inesistente, cestinata, di un altro gruppo, non valida o che il chiamante non può vedere (un CA vede solo le immagini delle proprie aziende; un PA non ha un'azienda nel proprio perimetro ricavabile dal server e **non può scegliere alcuna immagine**: `422` `image`/`incorrect`) è `422` `image`/`incorrect`. Il server costruisce il descrittore dall'immagine salvata (mai dal corpo) e lo scrive in `medias.images.main`; il residuo `medias.images.images` del vecchio form non si legge e non si tocca. Nelle risposte `image` ha la forma delle immagini delle aziende (`_id`, `basename`, `extension`, `filename`, `mimetype`, `title`, `alt`, `dirname`, `type`, `filectime`) o `null`.

**Eliminazione e riferimenti.** Un `409 CONFLICT` elenca al massimo 20 riferimenti in `details` come `{ "field": "products.<id>", "issue": "referenced" }` (i prodotti **non cestinati**):
- *reparto*: solo se è **l'ultimo reparto attivo** (`status` vero) con il numero di reparto della sua aliquota (`tax.department`) **e** almeno un prodotto ha un prezzo con `prices[].taxData.department` uguale (il POS abbina così il reparto); altrimenti si elimina. Un reparto non attivo, o la cui aliquota non ha numero di reparto, si elimina sempre;
- *marca*: se un prodotto ha quella marca (`brandId`);
- *gruppo di attributi*: se un prodotto usa uno dei suoi attributi (`attributes` del prodotto contiene gli id degli attributi); lo stesso controllo vale quando un attributo sparisce dall'elenco in un `PATCH`.

### Reparti — `/v1/groups/{groupId}/product-departments`
Elemento: `{ id, code, name, description, taxId, tax, noDiscount, secondaryFiscalPrinter, enabled, placeIds, editable, image?, createdAt, updatedAt }`.
- `code`: numero del reparto sul registratore, intero **1–99, unico nel gruppo**, scritto come Int32. Senza indice univoco, dopo la scrittura il server rilegge i reparti con quel codice: se ne esiste un altro scritto prima (`updateDate` più vecchia, a parità `_id` minore) annulla **tutta** la propria scrittura (elimina il reparto creato, o rimette i valori precedenti di ogni campo toccato dalla `PATCH`, con guardia sulla data appena scritta) e risponde `409` `code`/`taken`; nulla viene registrato nel registro attività. Se l'annullamento non riesce si scrive un errore applicativo nei log (solo id) e la risposta è comunque `409`. Senza indice univoco resta una finestra pari allo scarto degli orologi dei server (limite noto). Un gruppo con più di 1000 reparti non può verificare il codice: errore esplicito (`500`), mai un controllo su una parte. Il confronto è numerico: `'1'` e `1` collidono, anche con un reparto scritto dal vecchio sistema come testo o come doppio; `409 CONFLICT` con `details` `[{ "field": "code", "issue": "taken" }]`. Nei dati storici può essere `null` (codice testo non numerico o `NaN`).
- `taxId`: id di un'aliquota del gruppo (`/taxes`); sconosciuto `422` `taxId`/`incorrect`. `tax` è in **sola lettura**: la copia che il reparto tiene dell'aliquota, `{ rate, department, vatNature, description }` (`null` se il documento ha un'aliquota che non è un oggetto). La copia si **riallinea** quando l'aliquota del gruppo viene modificata (vedi `/taxes`).
- `name` e `description`: testi per lingua; `noDiscount`, `secondaryFiscalPrinter`, `enabled` (stato del reparto, `status`): booleani, falsi se assenti nel documento; `placeIds` e `image`: sopra.
- `POST` richiede `code`, `name` (nella lingua richiesta) e `taxId`; `description` (predefinita `{ <lingua richiesta>: "" }`), `noDiscount`, `secondaryFiscalPrinter` (`false`), `enabled` (`true`), `placeIds` (tutti), `image` sono facoltativi. `PATCH`: gli stessi campi, tutti facoltativi; cambiare `taxId` sostituisce la copia.
- Il documento nuovo ha le sole chiavi del legacy: `code`, `tax` (`{ id, value, department, description, natura }`), `name`, `description`, `noDiscount`, `secondaryFiscalPrinter`, `medias` (`{ images: {} }`), `placesAvailability` (ObjectId), `status`, `insertDate`, `updateDate`.

### Marche — `/v1/groups/{groupId}/product-brands`
Elemento: `{ id, name, description, enabled, placeIds, editable, image?, createdAt, updatedAt }`. `POST` richiede `name`. I tre interruttori che il vecchio form mostrava senza salvarli (disponibile per cassa, per e-commerce, in evidenza) **non esistono**: inviarli è `422` `unknown`. Documento nuovo: `name`, `description`, `placesAvailability`, `medias`, `status`, `insertDate`, `updateDate`.

### Gruppi di attributi — `/v1/groups/{groupId}/product-attribute-groups`
Elemento: `{ id, name, attributes: [{ id, name }], editable, createdAt, updatedAt }`; gli attributi stanno dentro il documento del gruppo. Nessun perimetro per punto vendita: li scrivono solo PSA, D e SA (sopra). `createdAt` è `null` per i gruppi nati dal vecchio sistema (il loro upsert non scriveva `insertDate`).
- Al più **200 attributi** per gruppo; nomi di 1–150 caratteri per lingua (almeno una lingua); un elemento non leggibile del documento (senza `id` testuale) non si mostra.
- `POST`: `name` obbligatorio (nella lingua richiesta), `attributes` facoltativo come `[{ "name": { "it": "Rosso" } }]`: **l'`id` di un attributo lo genera sempre il server** (22 caratteri base64url, come gli id già memorizzati); inviarlo è `422` `attributes.<i>.id`/`unknown`.
- `PATCH`: `name` (fusione per lingua) e/o `attributes`, che si manda **intero**: un elemento con un `id` noto si aggiorna (se il nome non cambia resta com'è, con le chiavi del legacy), uno senza `id` nasce con un id nuovo, uno assente si elimina (con il controllo dei riferimenti). Gli elementi memorizzati che l'API non può indirizzare (senza `id` testuale, o che non sono oggetti) non si mostrano e **si conservano**, in coda alla lista. Un `id` sconosciuto o ripetuto è `422` `attributes.<i>.id`/`incorrect`.

**Registro attività.** `productDepartment.created|updated|deleted`, `productBrand.created|updated|deleted`, `productAttributeGroup.created|updated|deleted`, categoria `data`, risorsa con l'id della voce e il gruppo; `changes` ha i campi prima e dopo (codice, aliquota, nome e descrizione per lingua, interruttori, `placeIds`, `imageId`; per i gruppi di attributi nome e attributi): nessun altro dato.

## Catalogo: categorie di prodotto (`/v1`, passo C2)

Le categorie del gruppo formano un **albero** (collection `products_categories` del database del gruppo). Route di gruppo sulla sola superficie `/v1`, **non aperte alla chiave di negozio** né a `/public/v1`; permessi `products:read` (lettura) e `products:update` (scrittura); nessuna funzione del gruppo richiesta per la risorsa (i singoli campi sì, vedi sotto). Stesse regole di C1 per `ETag`/`If-Match`, `Idempotency-Key`, testi per lingua, perimetro di CA e PA, errori comuni (`401`, `403`, `404`, `409`, `412`, `413`, `415`, `422`, `429`); corpi fino a 128 KB.

| Route | Note |
|---|---|
| `GET /v1/groups/{groupId}/product-categories` | elenco a cursore |
| `GET /v1/groups/{groupId}/product-categories/tree` | l'albero compatto |
| `POST /v1/groups/{groupId}/product-categories` | `Idempotency-Key`; `201` con `Location` ed `ETag` |
| `GET`, `PATCH` (`If-Match`), `DELETE /v1/groups/{groupId}/product-categories/{id}` | |
| `POST /v1/groups/{groupId}/product-categories/delete` | eliminazione in blocco `{ "ids": [ … ] }` (1–20, limite 2 KB), `200` con `{ data: { results } }`: vedi "Operazioni" di C1 |

**Elenco.** Query: `limit` 1–100 (50), `cursor`, `sort` (`name` predefinito, `position`, anche con `-`; una posizione che non è un numero, `NaN` compreso, ordina per prima), `q` (nome, tutte le lingue, testo letterale), `enabled`, `parentId` (un id, oppure `null` per le radici; filtra sul genitore **con cui la categoria si legge**, vedi cicli). Ogni voce ha anche `parentId`, `parentHidden`, `depth` e `cyclic`. Il filtro `parentId=<id>` di un id che il chiamante non raggiunge risponde come per un id inesistente (elenco vuoto). In un gruppo con più di 2.000 categorie `depth` è `null` e `parentId` nel filtro dà `409`.

**Albero** (`/tree`): `{ data: [ { id, name, parentId, position, enabled, children: [...] } ] }` con le radici, nella lingua dell'utente (altrimenti la prima della categoria; `null` se non ne ha), ordinate per `position` (le mancanti per ultime), nome e id. Solo le categorie nel perimetro del chiamante; una categoria il cui genitore il chiamante non raggiunge è una radice della risposta, con `parentId: null` e `parentHidden: true` (l'id del genitore non esce mai). `ETag` debole del contenuto, `Cache-Control: no-store`, `If-None-Match` uguale dà `304`. Oltre 2.000 categorie nel gruppo `409` `categories`/`tooMany`. `/tree?x=1` è `422`.

**Elemento:** `{ id, parentId, parentHidden, depth, cyclic, name, description, enabled, position, productionValue, availability?, noDiscount, requiresLegalAge, secondaryFiscalPrinter?, featured?, integrations, dining?, tobacco?, backgroundColor?, textColor, modifierIds?, modifierCategoryIds?, printStations?, counterPrintStations?, places, editable, image?, icon?, internalFileName?, externalUrl?, createdAt, updatedAt }`.
- `parentHidden`: `true` quando la categoria ha un genitore che il chiamante (CA o PA) non raggiunge: `parentId` è allora `null`, la categoria è una radice del suo perimetro e `depth` è calcolato sul solo perimetro del chiamante; sempre `false` per gli altri ruoli. Una `PATCH` che non manda `parentId` non cambia il genitore nascosto, e **neppure `parentId: null`** (è il valore che l'API mostra a CA e PA per un genitore nascosto: un form che rimanda tutti i campi non stacca la categoria); per spostarla CA e PA scelgono un genitore che raggiungono. Un `parentId` che CA o PA non raggiungono è sempre `422` `parentId`/`incorrect`, anche se è uguale al genitore nascosto memorizzato (nessun oracolo). PSA, D e SA possono staccare la categoria con `null`. `parentId`, `depth`, il filtro `parentId` e `/tree` raccontano la stessa vista del chiamante, anche attraverso un ciclo del vecchio sistema che passa da una categoria che non raggiunge.
- `enabled` = `status`; `requiresLegalAge` = `requiresGreaterAge`; `position` e `productionValue`: interi 0–1.000.000 o `null` (un `NaN` o un valore non numerico del vecchio sistema si legge `null`; si scrivono Int32, mai `NaN`).
- `integrations`: `{ floodOrders, yellgo, leggimenu }` (booleani, senza funzione richiesta).
- `dining` (= `roomsSettings`): `{ endOfMeal, hiddenOnHandheld, feePercentage (numero 0–100 o null, Double se ha decimali), printGroup (intero o null), alwaysFirstCourse, notAffiliatedMenu, type: other|food|beverage }`. `tobacco` = `tgm.type`.
- `backgroundColor`, `textColor`: `#RRGGBB` (si salvano in minuscolo; `null` in lettura se il documento ha altro). Predefiniti `#000000`.
- `modifierIds` = `variants`: prodotti con `variant.status` vero, non cestinati, esistenti (`422` `modifierIds.<i>`/`incorrect`, giudicati solo gli id nuovi), al più 1.000. `modifierCategoryIds` = `variantsCategories`: categorie esistenti, al più 200; CA e PA possono usare solo categorie che raggiungono, e una che non raggiungono è giudicata come una inesistente (`422` `modifierCategoryIds.<i>`/`incorrect`: nessun modo di scoprirne l'esistenza). Nelle risposte e nel registro attività CA e PA vedono di `modifierCategoryIds` solo le categorie che raggiungono; le altre memorizzate si conservano, e una `PATCH` di CA o PA con la lista la applica alle sole categorie raggiungibili e lascia le altre. `modifierIds` non ha ancora un perimetro: arriva con il modulo prodotti.
- `printStations` (= `printStations["__<placeId>"]`, ordini di sala) e `counterPrintStations` (= `printStationsNoRooms`, ordini al banco): mappa `{ "<placeId>": ["<idPostazione>", ...] }`. Il punto vendita deve esistere nel gruppo e ogni postazione essere una di quel punto vendita (`422` `printStations.<placeId>`/`incorrect`, `printStations.<placeId>.<i>`/`incorrect`, giudicate solo le novità). In `PATCH` si nominano solo i punti vendita da cambiare: un elenco sostituisce quello del punto vendita, `null` lo toglie, gli altri restano. Per ogni chiave **che la categoria non ha già** con un elenco (**anche vuoto**, in creazione e in modifica) il punto vendita deve esistere nel gruppo (una chiave già presente, inviata uguale o modificata, resta accettata anche se il punto vendita non esiste più; per CA e PA vale comunque il perimetro) (`422` `printStations.<placeId>`/`incorrect`); un elenco vuoto per un punto vendita che la categoria non ha non scrive nulla; togliere (`null`) un punto vendita che non esiste più è sempre possibile. La mappa non cresce oltre 200 punti vendita (`422` `printStations`/`tooMany` solo se il numero di chiavi **aumenta** e supera 200: una mappa che il vecchio sistema ha lasciato oltre il limite si può ancora modificare e ridurre).
- `places` (= `placesAvailability[] = { id, position, productionCenterId }`): `[{ placeId, position (intero o null), productionCenterId (id di un centro di produzione di quel punto vendita, o null) }]`; **vuoto = tutti i punti vendita**; al più 200, nessun punto vendita ripetuto (`places.<i>.placeId`/`incorrect`, punto vendita inesistente o cestinato; `places.<i>.productionCenterId`/`incorrect`). In `PATCH` sostituisce l'elenco. Il formato storico (array di ObjectId) si legge come punti vendita senza posizione e **si riscrive nel formato attuale a ogni salvataggio** che scrive qualcosa.
- `image` = `medias.images.main`, `icon` = `medias.images.icon` (`{ imageId }` della libreria o `null`, come in C1), `internalFileName` (1–255 caratteri, una riga), `externalUrl` (solo `https`, senza utente e password, al più 2.048 caratteri; nel registro attività compare senza query string né frammento): **solo con la funzione `media`**.

**Funzioni del gruppo.** Un campo è accettato e restituito solo se il gruppo ha la funzione che lo governava nel legacy; senza, la scrittura è `422` `<campo>`/`notAllowed` (anche `null`/uguale al valore attuale) e la lettura non lo mostra: `availability.pos` e `backgroundColor` → `cash`; `availability.ecommerce` e `featured` → `customersApp`; `secondaryFiscalPrinter` e `tobacco` → `tobaccosGamesMonopoly`; `modifierIds` e `modifierCategoryIds` → `productsVariants`; `printStations` e `counterPrintStations` → `ordering`; `dining.*` → `rooms`; `image`, `icon`, `internalFileName`, `externalUrl` → `media`. `availability` si mostra solo con le chiavi permesse (assente se nessuna).

**Albero: regole.** `parentId` (id o `null` per la radice) deve essere una categoria del gruppo che il chiamante raggiunge (`422` `parentId`/`incorrect`); non può essere la categoria stessa né un suo discendente (`422` `parentId`/`incorrect`); al più **10 livelli** (`depth` da 0 a 9). **Spostare una categoria porta con sé tutti i suoi discendenti** e il controllo di profondità conta l'altezza dell'intero sottoalbero, **anche le categorie che il chiamante non vede**: `422` `parentId`/`tooDeep` può quindi scattare per livelli che CA e PA non vedono; al più **2.000 categorie** per gruppo (`409` `categories`/`tooMany` in creazione: dopo l'inserimento il server riconta e, se il gruppo ha superato il limite per richieste simultanee, **elimina la propria categoria** e risponde `409`, così il limite non resta superato; lo stesso se la rilettura dopo l'inserimento fallisce, per esempio `503`: la categoria è tolta e l'errore è quello originale, così non resta una categoria creata senza risposta né evento). Nessun vincolo di unicità sul nome. `autoDepartments` non ha alcun effetto: creare una categoria non crea reparti. **Cicli del vecchio sistema** (11 gruppi reali): la categoria con l'id più piccolo del ciclo si legge come radice (`parentId` `null`, `depth` 0, `cyclic: true`), il resto del ciclo di conseguenza; nulla si ripara nel database, e `PATCH` con `parentId: null` (o un genitore valido) la sistema. Un genitore che non esiste si legge come radice. Senza transazioni due `PATCH` simultanee potrebbero creare un ciclo: dopo la scrittura il server rilegge i genitori e, se la categoria è su un ciclo, **annulla la propria scrittura** (campi toccati rimessi come erano, con guardia sulla data scritta; se non riesce, errore nei log con i soli id) e risponde `409` `parentId`/`incorrect`.

**`POST`:** richiede `name` (nella lingua richiesta, come C1); gli altri campi sono facoltativi con i predefiniti del legacy (`description` `{ <lingua>: "" }`, flag `false`, `enabled` `true`, colori `#000000`, `places` tutti). Il documento nuovo ha le sole chiavi del legacy (`parentId`, `name`, `description`, `position`, `productionValue`, `availability`, `noDiscount`, `requiresGreaterAge`, `secondaryFiscalPrinter`, `featured`, `backgroundColor`, `textColor`, `medias`, `placesAvailability`, `variants`, `variantsCategories`, `printStations`, `printStationsNoRooms`, `roomsSettings`, `tgm`, `integrations`, `status`, `insertDate`, `updateDate`). **`PATCH`:** `If-Match`; gli oggetti `availability`, `integrations`, `dining` cambiano solo le chiavi inviate; `modifierIds`, `modifierCategoryIds` e `places` si mandano interi; una richiesta che non cambia nulla non scrive e non registra nulla (stesso `ETag`; un `NaN` memorizzato non è `null`, quindi inviare `null` lo riscrive). Le scritture usano `$set`/`$unset` dei soli campi posseduti (foglia per foglia dentro `availability`, `integrations`, `roomsSettings`, `tgm`; `medias` solo sotto `medias.images.*`; le mappe `printStations` voce per voce) e richiedono i contenitori mancanti o oggetto (un contenitore che è altro, come `integrations: null`, dà `409`); chiavi sconosciute o di una versione successiva restano.

**Perimetro di CA e PA** (come reparti e marche): vedono le categorie per tutti i punti vendita o che nominano un proprio punto vendita (anche nel formato storico), `404` le altre; di queste ricevono solo i propri punti vendita in `places` e in `printStations`/`counterPrintStations`. **Modificano ed eliminano solo** quelle con disponibilità non vuota, senza elementi anomali e interamente nel proprio perimetro, o per tutti in un gruppo con un solo punto vendita (regola di C5, sopra) (`editable` lo dice; altrimenti `403` senza `details`, prima di ogni altro controllo). In creazione e modifica `places` contiene solo punti vendita propri, almeno uno (`403` `places.<i>.placeId`/`notAllowed`, o `places`/`notAllowed` se vuoto) e anche le mappe delle postazioni nominano solo propri punti vendita (`403` `printStations.<placeId>`/`notAllowed`). Un PA non aggancia immagini (`422` `image`/`incorrect`).

**`DELETE`:** definitiva, `204`. I riferimenti si cercano **un tipo alla volta, dal meno costoso, fermandosi al primo tipo trovato**: il `409 CONFLICT` riporta solo quel tipo (`issue: "referenced"`, al massimo 20 riferimenti), poi, tolti quelli, il successivo. Ordine: sottocategorie, categorie di modificatori, promozioni, punti vendita, prodotti (tre ricerche). La categoria è rifiutata se: ha sottocategorie (`subcategories.<id>`); è in un prodotto non cestinato (`products.<id>`: `categories`; `productModifierCategories.<id>`: `variantsCategories`; `productBundles.<id>`: `selectableBundleProducts[].categoryId` e `selectableVariantsBundleProducts[].categoryId`); è tra le categorie di modificatori di un'altra categoria (`categoryModifierCategories.<id>`); è citata da una promozione (`promotions.<id>`); è citata da un punto vendita (`places.<id>`: categorie del riepilogo di una postazione comanda, kiosk `upsellingCategoryId` e `productsCategories`, self ordering `priceListsConfig.<listino>.productsCategories`, mappa `integrations.tsh.categoriesMap`; trovati con una sola query limitata sulle copie dei punti vendita). **Nessuna cascata**: i discendenti non si toccano (si rifiuta finché ci sono). CA e PA ricevono per sottocategorie, categorie di modificatori e punti vendita solo gli id che raggiungono, e un dettaglio anonimo (`subcategories`, `places`) per gli altri. Ogni lettura è limitata (`maxTimeMS`, `503`). Se la categoria è cambiata mentre la richiesta girava `409` senza `details`.

**Lookup.** `GET /v1/groups/{groupId}/lookup/product-categories` (anche con `?ids=`) restituisce a CA e PA solo le categorie che raggiungono (per tutti o con un loro punto vendita), come l'elenco.

**Registro attività.** `productCategory.created|updated|deleted` (categoria `data`), `changes` con i campi della categoria (genitore, testi, interruttori, `publishing` = interruttori delle integrazioni, `dining`, colori, modificatori, postazioni, `placeIds` e `placeDetails`, `imageId`, `iconId`, `internalFileName`, `externalUrl`); `placeIds`, `placeDetails` e le postazioni contengono solo i punti vendita nel perimetro dell'attore.

## Catalogo: prodotti (`/v1`, passo C3)

I prodotti del gruppo (collection `products` del database del gruppo; mapping completo campo API ↔ documento in `doc/Data-Model.md`). Route di gruppo sulla sola superficie `/v1`, **non aperte alla chiave di negozio** (è il passo C5) né a `/public/v1`; permessi `products:read` (lettura) e `products:update` (ogni scrittura, cestino, ripristino ed eliminazione); nessuna funzione del gruppo richiesta per la risorsa (i singoli campi e tipi sì). Stesse regole di C1 e C2 per `ETag`/`If-Match`, `Idempotency-Key`, testi per lingua, errori comuni (`401`, `403`, `404`, `409`, `412`, `413`, `415`, `422`, `429`); corpi fino a 256 KB.

| Route | Note |
|---|---|
| `GET /v1/groups/{groupId}/products` | elenco a cursore, righe compatte |
| `POST /v1/groups/{groupId}/products` | `Idempotency-Key`; `201` con `Location` ed `ETag` |
| `GET`, `PATCH` (`If-Match`) `/v1/groups/{groupId}/products/{productId}` | `ETag` |
| `POST /v1/groups/{groupId}/products/{productId}/duplicate` | `Idempotency-Key`; `201` con `Location` ed `ETag` della copia |
| `POST /v1/groups/{groupId}/products/{productId}/trash` e `…/restore` | `If-Match`; `200` con il prodotto |
| `POST /v1/groups/{groupId}/products/trash` | cestino massivo: `{ "ids": [ … ] }` (1–100); `200` `{ data: { results: [ { id, outcome: "trashed" \| "skipped", issue?: "notFound" \| "forbidden" \| "alreadyTrashed" \| "conflict" } ] } }`, nell'ordine della richiesta, id ripetuti tolti |
| `DELETE /v1/groups/{groupId}/products/{productId}` | eliminazione definitiva di un prodotto **già nel cestino**, `If-Match`, `204` |

Il ripristino e l'eliminazione definitiva dalla pagina Cestino sono anche in `POST /v1/groups/{groupId}/trash/products/restore|delete|empty` (vedi "Cestino").

**Famiglie.** Ogni prodotto appartiene a una famiglia, calcolata dal server (`family`): `modifiers` (`variant.status` vero, qualunque `type`), altrimenti `services` (`type: service`), `tgm` (`tobaccos`, `games`, `monopoly`) o `products` (`product`, `exempt`, nessun tipo e ogni tipo che il server non conosce). `type` è `product`, `service`, `exempt`, `tobaccos`, `games`, `monopoly` (o `null` in lettura se il documento non ne ha uno noto). `service` si crea o si assegna solo con la funzione `services` del gruppo, i tre tipi `tgm` solo con `tobaccosGamesMonopoly`, un modificatore (`isModifier: true`) solo con `productsVariants`: altrimenti `422` `type`/`notAllowed` o `isModifier`/`notAllowed`. `isModifier` si decide alla creazione e **non cambia** (una `PATCH` che lo cambia è `422` `isModifier`/`immutable`; ripeterlo uguale è accettato).

**Elenco.** Query: `limit` 1–100 (50), `cursor`, `sort` (`updatedAt` predefinito e **decrescente**, `code`, `name`; anche con `-`; `name` ordina sul testo nella lingua dell'utente, altrimenti sul primo che il prodotto ha), `q`, `family` (`products` predefinito; con `trashed=true` e nessuna `family` si elencano **tutte** le famiglie, per la pagina Cestino), `categoryId`, `supplierId` (`suppliers[].id`), `placeId` (disponibile in quel punto vendita o per tutti), `favorite` e `favoriteHandheld` (`true`/`false`: il preferito di primo livello del prodotto, cassa e palmare; `false` include i prodotti senza il flag; non guardano `places[].favorite*` e non dipendono da `placeId`, che filtra solo la disponibilità), `enabled`, `trashed` (`false` predefinito). `q` cerca il testo letterale nel nome (nella lingua dell'utente, altrimenti la prima del prodotto, senza distinguere le maiuscole), **oppure** il `code` esatto, **oppure** il barcode esatto, **oppure** il codice esatto che un fornitore dà al prodotto (`suppliers[].code`, con `supplierId` solo il codice di quel fornitore). CA e PA: un `placeId` fuori dal proprio perimetro è `403` `placeId`/`notAllowed`. Ogni riga ha solo: `id`, `family`, `type`, `code`, `name` (testo nella lingua dell'utente), `enabled`, `updatedAt`, `categoryIds`, `generic` (booleano: prodotto generico del catalogo, per cui la riga del documento accetta una descrizione libera), `stock` `{ quantity, composite }` (somma delle giacenze dei punti vendita che il chiamante raggiunge, a 6 decimali; `null` se il prodotto non movimenta il magazzino, è un servizio o il gruppo non ha `warehouse`; `composite` è vero con una distinta base), `price` (regola del listino predefinito del gruppo con quantità minima 1 e senza date: `price × (1 + tax/100)` meno lo sconto, 2 decimali; il prezzo con IVA della regola se il netto o l'aliquota non sono numeri; `null` se non c'è), `lastSupplierId`, `editable`, `placeEditable`, `trashed`, `trashedAt`. Mai il documento intero. Ogni lettura ha `maxTimeMS` (`503`).

Nel cestino massivo `conflict` è un prodotto cambiato (o sparito) mentre la richiesta girava, distinto da `alreadyTrashed` (già nel cestino).

**Dettaglio** (`GET`, e la risposta di ogni scrittura): tutti i campi dell'elenco della scheda, con `ETag` (la versione copre ogni campo scritto da questo backend **tranne** le giacenze `quantity.*.value` e i costi, che muove il magazzino: una vendita non cambia la versione). I campi di una funzione che il gruppo non ha **non compaiono**. Letture **tolleranti**: `NaN`, un tipo sbagliato o una chiave assente danno `null`, `false` o una lista vuota; le date si leggono sia come `Date` sia come testo ISO; un riferimento che non esiste più si mostra per id, senza errore. Schede (16 del vecchio form, quella dei prodotti figlio e quella dello staff non esistono):
- **Generale:** `enabled`, `code` (testo fino a 64, `""` se vuoto), `plu` (cifre senza zeri iniziali, fino a 6, o `null`; con `scales`), `name`, `shortName` (fino a 18 caratteri), `description`, `shortDescription` (testi per lingua), `favorite`, `favoriteHandheld` (`rooms`), `generic`, `toCheck`, `noDiscount`, `featured` (`customersApp`), `brandId`, `position`, `productionValue` (interi 0–1.000.000 o `null`), `duration` (`HH:mm`) e `maxConcurrent` (intero o `null`; `services`), `validFrom` e `validTo` (istanti ISO o `null`), `availability` `{ pos (cash), warehouse (warehouse), scales (scales), ecommerce (customersApp) }`, `integrations` `{ floodOrders, yellgo, leggimenu }` (sempre accettati), `scaleType` (`weight` o `piece`; `scales`), `loadUnit`, `unloadUnit` (valori delle unità di misura del gruppo) e `conversionRatio` (> 0; `warehouse`), `colors` `{ text, background }` (`#RRGGBB`, minuscolo; `cash`), `dining` `{ halfPortion, feePercentage, hiddenOnHandheld, affiliatedMenu, reversePrint }` (`rooms`), `modifier` (solo per un modificatore, con `productsVariants`) `{ type: addRemove | add | remove | info, pricePercentagePlus, pricePercentageMinus, description }`.
- **Barcode:** `barcodes` `[ { value (fino a 64), loadQuantity (warehouse), saleQuantity } ]`, al più 100, nessun valore ripetuto.
- **Prezzi:** `prices` (vedi sotto). **Categorie:** `categoryIds` (al più 100). **Attributi:** `attributeIds` (id degli attributi dei gruppi di attributi, al più 200).
- **Disponibilità:** `places` `[ { placeId, favorite, favoriteHandheld (rooms), position, productionCenterId } ]` (vuoto = per tutti, al più 200).
- **Varianti (modificatori)**, con `productsVariants` e mai per un modificatore: `requiredModifierIds`, `modifierIds`, `excludedModifierIds` (prodotti modificatori non cestinati, al più 500), `modifierCategoryIds` (al più 200).
- **Postazioni comanda** (`ordering`): `printStations` e `counterPrintStations`, per punto vendita, `{ "<placeId>": [idPostazione] }` (in `PATCH` `null` toglie il punto vendita; i punti vendita non nominati restano).
- **Giacenza** (`warehouse`): `stock` `{ "<placeId>": { "<storageId>": { quantity (sola lettura), min, max, location } } }`; si scrivono solo `min`, `max` e `location` (`quantity` è `422` `unknown`), mai l'oggetto intero; `costs` (sola lettura: `last`, `average`, `weightedAverage`, `lastSupplierId`, `bySupplier`).
- **Composizione:** `components` `[ { productId, quantity, waste } ]` (distinta base, al più 200; `quantity` nell'unità di carico del componente), `menu` `[ { categoryId, quantity, course (rooms), productIds } ]` e `modifierChoices` `[ { categoryId, freeQuantity, priceRule: highest | lowest, productIds } ]` (al più 50 gruppi di 500 prodotti; `modifierChoices` con `productsVariants`), `modularPriceRule` (`average` | `sum` | `fixed` | `null`; `average` è memorizzato `avarage`, il refuso che il POS si aspetta); `menu`, `modifierChoices` e `modularPriceRule` non esistono per un modificatore.
- **Media** (`media`): `image`, `gallery` (al più 20), `internalFileName`, `externalUrl` (`https:`).
- **Marginalità:** `simpleCost`. **Fornitori:** `suppliers` `[ { contactId, code, name, minQuantity, deliveryTime, deliveryTimeUnit: days | months | years, favorite, priceLists: [ { id, price, discount1, discount2, discount3 } ] } ]` (al più 50 con 20 listini ciascuno; `contactId` è un contatto del gruppo con `supplier: true` non cestinato, il filtro che il vecchio backoffice usa per i fornitori). **Spedizione:** `shipping` `{ width, height, depth, weight }`.
- **Calcolati dal server:** `family`, `isModifier`, `editable`, `placeEditable`, `trashed`, `trashedAt`, `createdAt`, `updatedAt`, `costs`, `warnings`.

**Prezzi.** `prices[] = { id, priceListId, currency, taxId, tax, net, gross, discount, validFrom, validTo, dailyFrom, dailyTo, weekDays, fromQuantity, maxSaleQuantity }` in **unità di valuta decimali** (non centesimi). In scrittura il client manda `priceListId`, `currency`, `taxId` (un'aliquota del gruppo) e `gross` **oppure** `net`: con `gross` il server calcola `net = gross / (1 + aliquota/100)` a 8 decimali; con il solo `net` calcola `gross` a 2 decimali; **se sono inviati entrambi vince `gross`**. `tax` (`rate`, `department`, `description`, `vatNature`) è la copia dell'aliquota del gruppo, **scritta sempre dal server** (non si invia). `id` lo genera il server per le regole nuove; una regola rimandata con il suo `id` conserva le chiavi che ha (anche quelle che il server non conosce), e una regola che il legacy aveva scritto senza `id` si abbina per posizione e ne riceve uno. **La lista si manda intera** e **l'ordine si conserva** (il POS modifica per indice): `PATCH` con `prices` sostituisce la lista. `discount` 0–100 (0), `validFrom`/`validTo` istanti ISO (salvati come **testo ISO**, come li scrive il vecchio backoffice; in lettura si accettano anche `Date`), `dailyFrom`/`dailyTo` `HH:mm`, `weekDays` interi 0 (domenica)–6, `fromQuantity` (1 se non inviata, `null` ammesso), `maxSaleQuantity`. Più regole per lo stesso listino sono ammesse. Mai `NaN`. Listino, valuta e aliquota devono esistere nel gruppo (`422` `prices.<i>.priceListId|currency|taxId`/`incorrect`): sono giudicati **solo** per le regole il cui insieme listino-valuta-aliquota non c'è già nel prodotto, così un vecchio listino scomparso non blocca una modifica. Al più 50 regole.

**`POST`:** richiede `name` (nella lingua richiesta, come C1); gli altri campi sono facoltativi con i predefiniti del form legacy (`type` `product`, `enabled` `true`, `availability.pos` `true` e gli altri flag `false`, `scaleType` `weight`, `conversionRatio` 1, colori `#000000`, tutte le liste vuote, `places` vuoto = per tutti). Il documento nuovo ha **tutte** le chiavi che il backoffice legacy scrive in un inserimento (58, con gli array sempre presenti), `lastAveragePrice` azzerato come fa il legacy, `tags` e `related` vuoti, `parentId` `null`, `trash` `false`, e `variant.pricePercentagePlus/Minus` salvati correttamente anche in creazione. **`PATCH`:** `If-Match`, almeno un campo; testi per lingua come JSON Merge Patch (`null` toglie una lingua), `availability`, `integrations`, `colors`, `dining`, `shipping` e `modifier` cambiano solo le chiavi inviate, le liste (`barcodes`, `prices`, `categoryIds`, `attributeIds`, `suppliers`, `components`, `menu`, `modifierChoices`, i quattro elenchi di modificatori, `gallery`, `places`) si mandano intere, `printStations`/`counterPrintStations`/`stock` si fondono per punto vendita. Un riferimento (categoria, marca, attributo, modificatore, componente, categoria o prodotto di un menu, fornitore, punto vendita, centro di produzione, postazione, deposito, immagine, unità di misura) che non esiste, è cestinato o non è nel perimetro del chiamante è `422` con `details` `<campo>.<indice>` `incorrect`; **solo i riferimenti nuovi** sono giudicati, così uno che il prodotto già ha e che è scomparso non blocca una modifica non collegata. Un componente deve essere un prodotto esistente non cestinato e **non modificatore**; **una distinta non può contenere il prodotto stesso, direttamente o attraverso altre distinte** (`422` `components.<i>.productId`/`incorrect`, oltre 1.000 prodotti da percorrere `422` `components`/`tooMany`; senza transazioni due `PATCH` simultanee potrebbero chiudere un ciclo: dopo la scrittura il server rilegge e, se trova un ciclo, **annulla la propria scrittura** e risponde `409` `components`/`incorrect`). Le postazioni devono essere del punto vendita, i centri di produzione del punto vendita, i depositi (`storages`) del punto vendita; una mappa con un punto vendita nuovo e una lista vuota si scrive in creazione, in modifica no. Le scritture usano `$set`/`$unset` dei soli campi posseduti, **foglia per foglia** dentro i contenitori (`availability`, `integrations`, `roomsSettings`, `variant`, `colors.pos`, `shippingInfo`, `modularBundle`, `medias.images`, le mappe delle postazioni, `quantity.__<place>.__<deposito>.min|max|location`) e richiedono che i contenitori mancanti siano oggetti (altrimenti `409`, mai un errore del database); ogni campo scritto deve essere ancora come è stato letto (`409` se un altro l'ha cambiato nel frattempo: il POS scrive i prezzi per indice senza toccare `updateDate`). Chiavi sconosciute, `lastAveragePrice`, `quantity.*.value`, `tags`, `related` e `parentId` non si toccano mai. Una richiesta che non cambia nulla non scrive e non registra nulla (stessi `ETag` e data). Una distinta già esistente non rende un prodotto immodificabile: il controllo dei cicli dopo la scrittura parte solo se la richiesta **aggiunge** componenti. Il riferimento di un prodotto che CA e PA non raggiungono è giudicato come inesistente anche per `notModifiers` di C2 (`modifierIds` di una categoria). Un prodotto nel cestino non si modifica né si duplica (`409` `trashed`/`incorrect`).

**Funzioni del gruppo** (come C2, `422` `notAllowed` con il percorso, e il campo non compare nelle letture): `cash` (`availability.pos`, `colors`), `warehouse` (`availability.warehouse`, unità, `conversionRatio`, `stock`, `costs`, `barcodes[].loadQuantity`), `customersApp` (`availability.ecommerce`, `featured`), `rooms` (`favoriteHandheld`, `places[].favoriteHandheld`, `dining`, `menu[].course`), `scales` (`availability.scales`, `plu`, `scaleType`), `services` (`type: service`, `duration`, `maxConcurrent`), `tobaccosGamesMonopoly` (i tre tipi), `productsVariants` (modificatori, `modifier`, `modifierChoices`), `ordering` (postazioni), `media` (immagine, galleria, nome file, indirizzo).

**Perimetro di CA e PA** (regola nuova per i prodotti): vedono i prodotti **per tutti** (nessuna disponibilità, `null` o lista vuota, in entrambi i formati) o che nominano un proprio punto vendita, `404` gli altri; di questi ricevono solo i propri punti vendita in `places`, `printStations`, `counterPrintStations` e `stock`. Un prodotto con disponibilità non vuota, senza elementi anomali e **interamente** nel proprio perimetro lo **modificano per intero**, lo duplicano, lo cestinano, lo ripristinano e lo eliminano (`editable: true`). Su un prodotto **condiviso con altri punti vendita o per tutti** modificano **solo i dati dei propri punti vendita**: la propria voce di `places` (aggiungere o togliere il proprio punto vendita a un prodotto già limitato, `favorite`, `favoriteHandheld`, `position`, `productionCenterId`), le proprie chiavi di `printStations` e `counterPrintStations` e le proprie foglie di `stock`; ogni altro campo nel corpo (compresi `favorite` e `favoriteHandheld` del prodotto) è `403` con `details` `[ { "field": "<campo>", "issue": "notAllowed" } ]`, prima di ogni altro controllo; duplicare, cestinare, ripristinare ed eliminare un prodotto così è `403` senza `details`. **Non possono** (con due o più punti vendita) rendere "per tutti" un prodotto (`places` vuoto o che lo svuota: `403` `places`/`notAllowed`), né limitare un prodotto "per tutti" con `places` (stesso errore), né creare un prodotto per tutti; in un gruppo con **un solo punto vendita** (regola di C5) un prodotto per tutti è invece interamente loro, si modifica, si limita e se ne crea uno senza `places`: la creazione richiede almeno un proprio punto vendita, solo propri (`403` `places.<i>.placeId`/`notAllowed` o `places`/`notAllowed`), e così mappe delle postazioni e `stock` nominano solo propri punti vendita (`403` `printStations.<placeId>`, `stock.<placeId>`). Categorie, marche, componenti, modificatori e prodotti dei menu che non raggiungono sono giudicati come inesistenti (`422` `incorrect`). Un PA non aggancia immagini (`422` `image`/`incorrect`, come C1 e C2). `editable` (tutto) e `placeEditable` (solo i dati dei propri punti vendita, falso per un prodotto nel cestino) li calcola il server; PSA, D e SA non hanno limiti.

**Avvisi di duplicati.** Codice, PLU e barcode **non sono unici**: il salvataggio riesce sempre. Le risposte di **creazione, modifica e dettaglio** (non quelle di cestino, ripristino, duplicazione ed elenco) hanno `warnings`: `[ { "field": "code" | "plu" | "barcodes.<indice>", "issue": "duplicate", "productIds": [ … ], "others": n } ]` per ogni valore che usa anche un altro prodotto **non cestinato**: `productIds` ha al più 5 id di prodotti che il chiamante raggiunge e `others` conta gli altri (quelli che non raggiunge e quelli oltre i primi cinque; si guardano al più 100 prodotti). Valori vuoti non sono duplicati. Senza un indice la ricerca è una scansione limitata (`maxTimeMS`, `503`).

**Cestino.** `POST …/trash` e `…/restore` (`If-Match`) mettono `trash` e `trashDate` (o li tolgono) e aggiornano `updateDate`: il POS riscarica per `updateDate`. Mai bloccati dai riferimenti. Già nel cestino (o fuori del cestino per il ripristino): `409`; non interamente del chiamante: `403`. Il cestino massivo applica la stessa logica a ogni id (nessun `If-Match`, la scrittura controlla atomicamente lo stato) e riporta l'esito per elemento. `GET …/products?trashed=true` è la pagina Cestino.

**`DELETE`** (solo da cestino, `If-Match`; `409` se non è nel cestino): definitiva, `204`. I riferimenti si cercano **un tipo alla volta, dal meno costoso, fermandosi al primo tipo trovato**: il `409 CONFLICT` riporta solo quel tipo (`issue: "referenced"`, al massimo 20 riferimenti). Ordine: `productBundles.<id>` (distinta base di un altro prodotto non cestinato), `productMenus.<id>` (`selectableBundleProducts[].products`), `productModifierChoices.<id>` (`selectableVariantsBundleProducts[].products`), `productModifierLists.<id>` (`variantsRequired`, `variants`, `variantsExcluded`), `categoryModifiers.<id>` (lista `variants` di una categoria; CA e PA ricevono solo le categorie che raggiungono, e un dettaglio anonimo `categoryModifiers` per le altre), `serviceUsers.<id>` (utenti che lo hanno tra i servizi, `servicesId`, anche cestinati), `favorites.<id>` (gruppi preferiti), `promotions.<id>`. CA e PA ricevono solo gli id dei prodotti che raggiungono e un dettaglio anonimo (`productBundles`…) per gli altri, e mai gli utenti (`serviceUsers` anonimo). Se il prodotto è cambiato mentre la richiesta girava `409` senza `details`. Per C1 e C2: i `409` di eliminazione di reparti, marche, gruppi di attributi e categorie nominano ora (`products.<id>`) solo i prodotti che CA e PA raggiungono e hanno un dettaglio anonimo `products` per gli altri.

**Duplicazione** (`POST …/duplicate`, `Idempotency-Key` richiesto): copia il prodotto con il nome `<nome> (Copy)` in ogni lingua, `code` e `plu` `""`, nessun barcode, giacenze azzerate (restano `min`, `max` e `location`), `lastAveragePrice` azzerato, nuovo `_id` e nuove date, fuori dal cestino; si copiano solo i campi posseduti (non le chiavi che il server non conosce). CA e PA solo per prodotti che possono modificare per intero (`403` altrimenti). `201` con `Location` ed `ETag`.

**Registro attività:** `product.created`, `product.updated`, `product.trashed`, `product.restored`, `product.deleted`, `product.duplicated` (`metadata.sourceId`). `changes` ha i soli campi cambiati (prima e dopo); ogni lista è tagliata a 20 elementi e contata (`{ count, first }`); `integrations` è registrato come `publishing`. Per CA e PA mai id fuori dal perimetro: solo i propri punti vendita in `places`, postazioni e giacenze, e per categorie, modificatori, componenti, fornitori e marca solo il conteggio.

**Aliquote del gruppo e prodotti** (vedi anche "Reparti" in C1): una modifica di un'aliquota **riallinea la copia nei prezzi** di tutti i prodotti (anche nel cestino) con lo stesso `taxData.id`: `tax` e le cinque chiavi `taxData.id|value|department|description|natura`; se cambia la percentuale **resta fisso `taxed`** (IVA inclusa) e `price` si ricalcola a 8 decimali (un `taxed` che non è un numero lascia `price`); aggiorna `updateDate` dei prodotti toccati. A blocchi di 100 prodotti (`maxTimeMS`), nella stessa transazione dell'aliquota se il gruppo è sul cluster del common; altrimenti subito dopo, ed è ripetibile (tocca solo i prodotti che differiscono). Oltre **20.000 prodotti** da riallineare in una richiesta: nella transazione `409` `products`/`tooMany` (anche l'aliquota non si scrive); senza transazione (gruppo su un altro cluster) la `PATCH` **riesce** (l'aliquota è già scritta e registrata) e la risposta ha in più `realignment: { "complete": false, "remainingBlocks": n }` (`n` è `null` se il riallineamento è fallito; `skipped: true` se l'aliquota non è utilizzabile e i prezzi non sono stati toccati). Resta una traccia durevole: evento `group.tax.realignmentIncomplete` (esito `failure`, id dell'aliquota, blocchi rimasti o `null`, `skipped`; mai valori) oltre al log con i soli id. **Ripetere la stessa `PATCH`** (anche senza cambiare nulla) riprende da dove era arrivato. Il riallineamento tocca solo i prezzi con `taxData` oggetto e `taxData.id` testo uguale all'aliquota: forme del legacy come `taxData` o `taxData.id` che sono liste non si toccano (il ciclo converge e `updateDate` non si riscrive a vuoto). Un'aliquota con valore non finito o ≤ −100 non si usa: `422` `prices.<i>.taxId`/`incorrect` sul prezzo che la sceglie, e il riallineamento la salta (mai `Infinity` o `NaN` nei prezzi). I valori della copia (descrizione, natura…) si scrivono sempre come testo letterale, anche se iniziano con `$`. `DELETE /groups/{groupId}/taxes/{id}` di un'aliquota usata da un prezzo di un prodotto **non cestinato** è `409` con `details` `[{ "field": "products.<id>", "issue": "referenced" }]` (al massimo 20, dopo i reparti). Un'aliquota usata **solo da prodotti nel cestino** si può eliminare: il prezzo di un prodotto ripristinato avrà allora un'aliquota inesistente, che la lettura mostra (`taxId` senza aliquota nel gruppo) e che una modifica del prezzo deve sostituire.

**Letture compatte e servizi (passo C3).** `GET /v1/groups/{groupId}/lookup/products` (anche con `ids`, `type`, `modifier`, `q`) e `GET /v1/groups/{groupId}/services` mostrano a CA e PA solo i prodotti che raggiungono (per tutti o con un proprio punto vendita), come l'elenco; gli altri non compaiono, neanche per id.

**Letture compatte per il form del prodotto** (`/v1`, solo lettura, `group: true`, non aperte alla chiave di negozio):
- `GET /v1/groups/{groupId}/lookup/suppliers` (`products:read`): a cursore (`limit` ≤ 100, `cursor`, `sort`, `q` letterale sul nome, `ids`), contatti del gruppo non cestinati con `supplier: true` (lo stesso criterio con cui un prodotto valida `suppliers[].contactId`). Ogni voce è `{ "id", "name", "priceLists": [ { "id", "name" } ] }`: `name` come in `lookup/customers` (ragione sociale, altrimenti nome e cognome; mai il testo cifrato del legacy, in tal caso `""`); `priceLists` sono i `companyLists[]` del contatto (`id` e `name`, la fonte da cui il vecchio form della scheda Fornitori prende "ogni listino del fornitore"; elementi senza `id` testo scartati). Mai dati fiscali, indirizzi, recapiti né altre chiavi del contatto.
- `GET /v1/groups/{groupId}/lookup/currencies` (`products:read` o `groups:read`): `[ { "code", "symbol" } ]`. `GET …/lookup/measure-units` (stessi permessi): `[ { "id", "value", "name" } ]` (`name` è il `value`, che i prodotti memorizzano). Non paginate, `ETag` debole come `lookup/taxes`.
- `GET …/lookup/products` ha in più `categoryId` (prodotti che hanno quella categoria in `categories`, anche come testo), combinabile con `type`, `modifier`, `q`, `ids`; una categoria che il chiamante non raggiunge risponde come una inesistente (elenco vuoto). L'elenco dei prodotti ha nelle righe `lastSupplierName` (nome visualizzato del contatto `lastSupplierId`, una sola lettura per pagina; `null` se non c'è, è cestinato o non è leggibile; un contatto che non è più fornitore resta mostrato).

**Non fatto in questo passo:** l'apertura alla chiave di negozio (C5), il backoffice (C4), l'import/export, la sincronizzazione dei tabacchi.

## Catalogo per il server di punto vendita (`/v1`, passo C5)

Le route con cui il **server di punto vendita** legge il catalogo del proprio punto vendita e scrive prodotti e categorie (decisioni del 2026-11-23). Documento per chi sviluppa il negozio: `doc/Store-API.md` §4.9 (con la sequenza di primo scaricamento e di aggiornamento incrementale). Tutte sono `auth: { kind: 'store', group: true }` (chiave di negozio; un access token di un utente è `403 FORBIDDEN`), senza `groupId` né punto vendita nel percorso: il gruppo, l'azienda e il punto vendita sono quelli della chiave e nessun parametro li sceglie. **Nessuna route del catalogo del backoffice è aperta alla chiave di negozio** (`403 FORBIDDEN`): queste sono route a parte. Non esiste nulla su `/public/v1`. Passano dagli **stessi servizi** del backoffice, quindi con le stesse regole, per un chiamante limitato a un punto vendita (come un PA di quel punto vendita, con la regola del gruppo con un solo punto vendita, sezione C1).

| Metodo e percorso | Operatore | Risposta |
|---|---|---|
| `GET /v1/store-context/catalog/products` | no | `200` pagina di prodotti **interi**; query `limit` 1–50 (25), `cursor`, `family`, `updatedSince` |
| `GET /v1/store-context/catalog/products/{productId}` | no | `200` + `ETag`; `warnings` senza id di altri prodotti |
| `POST /v1/store-context/catalog/products` | sì | `201`, `Location`, `ETag`; `Idempotency-Key` |
| `PATCH /v1/store-context/catalog/products/{productId}` | sì | `200` + `ETag`; `If-Match` |
| `POST …/products/{productId}/duplicate` | sì | `201`, `Location`; `Idempotency-Key` |
| `POST …/products/{productId}/trash` · `…/restore` | sì | `200`; `If-Match` |
| `GET /v1/store-context/catalog/categories` | no | `200` pagina; query `limit` 1–100 (50), `cursor`, `updatedSince` |
| `GET …/categories/tree` | no | `200`, albero compatto, `ETag` debole e `304` |
| `GET …/categories/{categoryId}` | no | `200` + `ETag` |
| `POST …/categories` · `PATCH …/categories/{categoryId}` · `DELETE …/categories/{categoryId}` | sì | come il backoffice (`201`/`200`/`204`) |
| `GET /v1/store-context/catalog/departments` | no | `200` pagina, per nome; `403 FEATURE_DISABLED` senza la funzione `cash` |
| `GET /v1/store-context/catalog/brands` | no | `200` pagina di marche (disattivate comprese), dal meno recente; query `limit` 1–100 (50), `cursor`, `updatedSince` |
| `GET …/brands/{brandId}` | no | `200` + `ETag` |
| `POST …/brands` · `PATCH …/brands/{brandId}` · `DELETE …/brands/{brandId}` | sì | come il backoffice (`201`/`200`/`204`); corpo senza `image` (`422` `unknown`); `Idempotency-Key` in creazione, `If-Match` in modifica; `409` se un prodotto la usa |
| `GET /v1/store-context/catalog/attribute-groups` | no | `200` pagina di gruppi di attributi, dal meno recente; query `limit` 1–100 (50), `cursor`, `updatedSince`. **Nessuna route di scrittura** |
| `GET …/attribute-groups/{attributeGroupId}` | no | `200` + `ETag` |

- **Rappresentazioni.** Le stesse del backoffice (stessi mapper), viste dal punto vendita: le voci disponibili nel proprio punto vendita o per tutti (le altre sono `404`); di `places`, `printStations`, `counterPrintStations` e `stock` solo i dati del proprio punto vendita. **Esclusi per il negozio** (tipo distinto `StoreProduct`, costruito campo per campo): `costs`, `suppliers`, `simpleCost` (e `lastAveragePrice`, che non si legge) e, nei `warnings`, `productIds` e `others` (restano `field` e `issue`). I prezzi sono in **unità di valuta decimali**, come nel backoffice.
- **Elenchi** (`products`, `categories`): dal meno recente al più recente per data di modifica (`updatedAt`, a pari data per id), cursore opaco, pagina massima dichiarata (50 prodotti, 100 categorie e reparti: i prodotti sono interi). **`updatedSince`** (ISO 8601, inclusivo) restituisce le voci modificate da quell'istante **anche se disattivate e, per i prodotti, anche se nel cestino**; senza, i prodotti nel cestino non ci sono. `family` solo per i prodotti. Parametri non previsti: `422`; `limit` oltre il massimo `422`. Letture con `maxTimeMS` (5 s, oltre: `503`).
- **Parametri di percorso.** Solo `productId`, `categoryId`, `brandId` e `attributeGroupId`: il route builder verifica che siano un id (24 caratteri esadecimali, `422` `<nome>`/`format` altrimenti) subito dopo l'accesso al gruppo; ogni altro parametro nel percorso di una route del negozio blocca l'avvio.
- **Operatore** (solo scritture). Header **`X-Operator-Id`** con l'id dell'utente che opera in cassa. Il builder esegue il controllo (`operator` della route, dichiarato **esattamente** dalle route che scrivono) dopo il gruppo e **prima di leggere il corpo**. L'operatore è **dichiarato dal negozio, non autenticato dal cloud** (non concede nulla oltre la chiave); il cloud verifica che sia nell'insieme degli utenti che il negozio riceve da `GET /v1/store-context/users` (stesso filtro `storeUsersFilter`: `E` e `PA` del punto vendita, `CA` dell'azienda attuale, `SA` del gruppo; mai PSA o D, cestinati o di altri gruppi), **attivo**, con `permissions.products.w` nella propria matrice memorizzata. Ogni altro caso è la stessa risposta `403 OPERATOR_NOT_ALLOWED` (`{ "error": { "code": "OPERATOR_NOT_ALLOWED", "message": "Operator not allowed" } }`, senza `details`): nessun oracolo sugli utenti. L'evento di sicurezza `store.operatorRejected` (attore `store` con l'id della chiave; metadati `reason`: `missing`, `malformed`, `notFound`, `disabled`, `noPermission`, e `operatorId` se ben formato) è scritto al più una volta all'ora per chiave e indirizzo del client (`storeOperatorRejected:key`).
- **Registro delle attività.** Gli eventi `product.created|updated|trashed|restored|duplicated`, `productCategory.created|updated|deleted` e `productBrand.created|updated|deleted` dei servizi del backoffice, con **attore `store`** (id della chiave di negozio, nessun ruolo) e, tra i metadati, **`operatorId`** (mai come attore).
- **Idempotenza.** `Idempotency-Key` come nel backoffice, ma **legata alla chiave di negozio** (a differenza degli utenti, il principal del record è `store:<id della chiave>`): la stessa chiave usata da un utente è un'altra richiesta.
- **Limiti di frequenza.** `api:store` (600 al minuto per chiave) si applica a ogni richiesta della chiave, quindi anche a queste. Le 11 route di scrittura (prodotti, categorie e marche) dichiarano in più la regola **`store-catalog-write:store`**: `RATE_LIMIT_STORE_CATALOG_WRITE_PER_STORE`, default 120 al minuto per chiave (1–1.000.000), `429` con `Retry-After`, evento `rateLimit.exceeded` con attore `store` e `bucket` al primo eccesso. Gira prima del controllo dell'operatore (conta anche gli operatori rifiutati) e prima della lettura del corpo.
- **Corpi di scrittura.** Quelli del backoffice senza `simpleCost`, `suppliers`, `image` e `gallery` per i prodotti (`storeCreateProductBody`, `storePatchProductBody`) senza `image` e `icon` per le categorie (`storeCreateCategoryBody`, `storePatchCategoryBody`) e senza `image` per le marche (`storeCreateBrandBody`, `storePatchBrandBody`): `422` `unknown` per queste chiavi, nulla scritto. La duplicazione copia costi e fornitori dell'origine senza mostrarli.
- **Non esistono** per il negozio: eliminazione definitiva di un prodotto (`DELETE` e `…/trash` multiplo rispondono `404`/`405`), svuotamento del cestino, scritture su reparti e gruppi di attributi, sincronizzazione dei tabacchi (passo C7: solo dal backoffice).
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN` (non è una chiave di negozio, o campo di una voce condivisa; `details` con il campo); `403 OPERATOR_NOT_ALLOWED`; `403 FEATURE_DISABLED` (reparti); `404 NOT_FOUND` (voce inesistente, di un altro punto vendita o di un altro gruppo: la stessa risposta); `409`; `412`; `413` (prodotto 256 KB, categoria 128 KB); `415`; `422`; `429`; `503`.

## Catalogo: import ed export XLSX (`/v1`, passo C6)

Un solo file XLSX a **tre fogli**, riconosciuti per nome (`Prodotti`, `Varianti`, `Categorie`, in qualsiasi ordine), con le **stesse colonne e intestazioni del modello del legacy** (63, 64 e 9 colonne fisse) più le colonne dei punti vendita. Serve a tre usi: modello vuoto, esportazione del catalogo, importazione. Permessi `products:read` (modello ed esportazione) e `products:update` (importazione); `group: true`; **non aperte alla chiave di negozio** (`403`). Errori comuni: `401`, `403 FORBIDDEN`, `404` (gruppo non raggiungibile), `429 RATE_LIMITED`.

### GET /v1/groups/{groupId}/catalog-export/template
Il modello: i tre fogli con le sole intestazioni. Le colonne dei punti vendita sono una per ogni punto vendita **non cestinato nel perimetro del chiamante** (SA/D/PSA tutti, CA e PA solo i propri): `DISPO | <nome>` in `Prodotti` e `Varianti`; `POSTAZIONI SALA | <nome>`, `POSTAZIONI BANCO | <nome>` e `DISPO | <nome>` in `Categorie` (in quest'ordine, tutte le sale, poi tutti i banchi, poi tutte le disponibilità). Più di 60 punti vendita nel perimetro: `413`. Risposta `200`, `Content-Type` XLSX, `Content-Disposition: attachment; filename="products-variants-categories-model.xlsx"` (nome fatto dal server), `Cache-Control: no-store`.

### GET /v1/groups/{groupId}/catalog-export?references=ids|names
Il catalogo raggiungibile dal chiamante, ordinato per nome (lingua `it`): in `Prodotti` i prodotti **abilitati e non cestinati** di tipo prodotto, servizio ed esente; in `Varianti` le varianti abilitate; in `Categorie` le categorie abilitate. **Restano fuori** i tabacchi/giochi/monopoli (hanno la loro sincronizzazione, passo C7), i prodotti cestinati e, come nel legacy, i **disattivati** (il file non ha una colonna di stato: la riattivazione resta nel backoffice, quindi nulla diventa irraggiungibile).
- `references` (predefinito `ids`): vale per tutte le colonne che ammettono id o nome: categorie del prodotto, categorie di varianti, genitore, listini e aliquote (con `names` l'aliquota è la **percentuale**). Un nome sconosciuto (listino non più esistente) resta l'id. Le intestazioni dei punti vendita e i nomi delle postazioni sono sempre per nome.
- Tutte le celle sono **testo** (inline): id, barcode, PLU e codici non perdono gli zeri né diventano numeri. Le celle che un foglio di calcolo leggerebbe come formula (iniziano con `=`, `+`, `-`, `@` o le forme a larghezza piena `＝ ＋ － ＠`, anche dopo spazi o spazi non separabili, oppure con tabulazione o ritorno a capo) sono precedute da un apostrofo; l'importazione lo toglie (la coppia è esatta: esporta e reimporta restituisce il valore).
- Tetto: più di **20 000** prodotti (o varianti) → `413` prima del primo byte. Un'esportazione alla volta per utente (`429`), 30 all'ora per utente (bucket `catalog-export:user`), scrittura in streaming con limite di 5 minuti.
- Registro attività: `catalog.exported` con `references` e il numero di righe dei tre fogli (mai nomi o id).

### POST /v1/groups/{groupId}/catalog-import[?dryRun=true]
`multipart/form-data` con **un solo file** nel campo `file` (altro campo, secondo file o parte: `422`), fino a 10 MB (`413`), che deve cominciare con la firma ZIP (`415` altrimenti, `415` se non è multipart). `Idempotency-Key` (UUID) obbligatoria: la stessa chiave con lo stesso file (e lo stesso `dryRun`) rilegge la stessa risposta; con un file diverso `409`. Limite di frequenza per utente: **6 all'ora** per le importazioni reali e **20 all'ora** per le verifiche (`dryRun=true`), in bucket distinti (`catalog-import:user`, `catalog-import-dry-run:user`). Una sola operazione alla volta sul catalogo **per gruppo, su qualunque istanza**: il blocco con scadenza `CATALOG_LOCK:<groupId>` in `common.settings` è **condiviso con la sincronizzazione dei tabacchi** (passo C7) e si prende prima della transazione, anche con `dryRun=true`; se un'importazione o una sincronizzazione è in corso `409` con `details: [{ "field": "group", "issue": "busy" }]` (messaggio "An import or a synchronization of this group is already running"), se il database non risponde `503`. Le altre richieste dello stesso gruppo attendono nel cancello del caricamento (al più 2 in coda per gruppo, poi `503` con `Retry-After`; un gruppo non ferma gli altri; al più 4 in elaborazione per processo).
- Limiti del file (lettore XLSX nativo): 1000 righe dati per foglio e 1500 in tutto (`422` `file`/`tooMany`), al più 189 colonne, 20 milioni di caratteri di testo, nessuna voce con rapporto di compressione oltre 100, nessuna DTD né entità; un file che non è un XLSX valido, senza nessuno dei tre fogli o con un foglio solo con l'intestazione (il modello vuoto) è `422` `file`/`incorrect`. Un foglio mancante o senza righe è semplicemente saltato (come nel legacy).
- **Tutto o niente.** Il file si applica per intero dentro **una transazione MongoDB** (snapshot, `w: majority`) sul cluster del gruppo, passando per **gli stessi service** delle route del catalogo (perimetro di CA e PA campo per campo, negozio unico, funzioni del gruppo, riferimenti, limiti, cestino). Si raccolgono i problemi di tutte le righe; con anche un solo problema, o con `dryRun=true`, la transazione si annulla e non resta nulla. Oltre **15 secondi** l'importazione si ferma con `413` (dividere il file). **Effetto sui blocchi:** Durante un'importazione o una verifica (`dryRun=true`, che esegue la stessa transazione e poi la annulla, quindi tiene gli stessi blocchi) vengono trattenuti **solo i prodotti e le categorie che il file modifica davvero**: le **scritture sul cloud** sugli stessi documenti (aggiornamento della giacenza quando una vendita arriva al cloud, modifiche al catalogo fatte dalla cassa o dal backoffice) attendono la fine dell'operazione, **al massimo 15 secondi**, e poi vengono applicate senza perdite. La vendita in cassa non ne risente (le casse lavorano su una copia locale del catalogo). Se molte scritture toccano gli stessi prodotti mentre l'importazione è in corso, l'importazione può non completarsi entro il tempo e va ripetuta. Le letture non sono bloccate.
- Ordine: categorie (create per prime e poi aggiornate con i riferimenti, così un genitore o una categoria di varianti creati nello stesso file si risolvono per nome), varianti, prodotti, e per ultima la **cancellazione delle categorie** (così si può cancellare una categoria nel file che ne sposta i prodotti).
- **Successo `200`:** `{ "data": { "dryRun": false, "sheets": { "products": {...}, "variants": {...}, "categories": {...} } } }` con, per foglio, i documenti **realmente** `inserted`, `updated` (cambiati), `removed` (prodotti cestinati, categorie eliminate) e `unchanged`. Con `dryRun=true` sono i conteggi previsti e non si scrive nulla.
- **File con problemi `422`:** `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [ { "field": "Prodotti!7!ALIQUOTA 1 (ID / VALORE)", "issue": "notFoundReference" } ], "rows": [ { "sheet": "Prodotti", "row": 7, "column": "ALIQUOTA 1 (ID / VALORE)", "code": "notFoundReference", "message": "..." } ], "errorCount": 3, "moreErrors": false } }`. `rows` elenca al più **200** problemi (`moreErrors: true` se ce ne sono altri; si smette di leggere dopo 1000). `row` è il numero di riga del foglio (`null` per un problema di tutto il foglio), `column` l'intestazione. Il testo è fisso: del file non si riporta mai altro che l'intestazione della colonna. **Forma estesa dell'envelope:** `code`, `message` e `details` (`{ field, issue }`, qui `field` = `foglio!riga!colonna`, `issue` = codice) sono quelli di ogni `422` (`doc/API-Guidelines.md`); `rows`, `errorCount` e `moreErrors` sono l'estensione di questa route (la risposta non passa dal gestore centrale perché porta l'elenco strutturato).
- Registro attività: i service scrivono le loro voci (`product.created/updated/trashed`, `productCategory.created/updated/deleted`, con prima e dopo come nelle route, stesso `requestId` e stesso autore) in un registro che le accumula e le **scrive dopo il commit**, seguite dalla voce riassuntiva `catalog.imported` (conteggi e `dryRun`); nulla su rollback e in `dryRun` (solo il riepilogo, con esito). Ogni esito negativo lascia `catalog.imported` con `outcome: failure` e un `reason` chiuso: `file`, `rows` (con `errors`), `tooSlow`, `error`, `busy`. Se la scrittura delle voci dopo il commit fallisce l'importazione resta valida e l'errore va al logger.

### Regole di colonna
Le colonne si riconoscono **dall'intestazione** (confronto senza maiuscole, spazi ripetuti e lo spazio prima di `)` ignorati), non dalla posizione. **Una colonna assente non modifica il dato; una colonna presente lo aggiorna** (cella vuota inclusa, dove indicato). Un'intestazione sconosciuta o ripetuta è un problema del foglio (`unknownColumn`, `duplicateColumn`) e il foglio non si legge. Si aggiorna solo ciò che il file rappresenta: i testi **in lingua `it`** (le altre lingue restano), il **primo** barcode (restano gli altri e le quantità), i prezzi per listino (restano sconto, periodi, fasce, `id` e gli altri prezzi), percentuali e descrizione delle varianti; le righe che non cambiano nulla non scrivono (esporta e reimporta lascia i documenti identici).

Legenda delle fonti: `L:` = `Controller_v_1.0.mjs` del legacy, import XLSX (`importXLSX` 2382, che usa `_productsImport` 1537 e `_categoriesImport` 2074); il legacy è un riferimento funzionale, non codice copiato.

| Colonna | Foglio | Regola | Fonte legacy |
|---|---|---|---|
| `ID` | tutti | vuoto = inserimento; pieno = aggiornamento (24 esadecimali, altrimenti `invalidId`; due volte nel foglio `duplicateId`); inesistente, cestinato, non raggiungibile o di un altro foglio/tipo (tabacchi) = errore di riga (`notFound`, `trashed`, `wrongSheet`, `notImportable`), mai ignorato | L:1559–1574, 2095–2105 (il legacy ignorava in silenzio un id inesistente e andava in errore 500 su un id non esadecimale) |
| `CANCELLAZIONE (X)` | tutti | con `ID` pieno e `X`: il prodotto va **nel cestino** (mai eliminato); la categoria si **elimina** solo se non in uso e senza sottocategorie (stessi `409` del backoffice, qui come `conflict` con i motivi), altrimenti errore di riga. `X` senza `ID`: `deleteWithoutId`. Qualsiasi altro testo: `invalidValue` | L:1570, 2101 (il legacy eliminava definitivamente, anche i discendenti) |
| `POSIZIONE` | tutti | numero intero ≥ 0 (solo cifre); vuoto = nessuna posizione | L:1759 `parseInt` |
| `NOME` | tutti | lingua `it`, obbligatorio (cella vuota `required`); colonna assente in un inserimento = `required`. Con più lingue nel gruppo vale la regola del backoffice sulla lingua richiesta | L:1659 |
| `NOME BREVE` | prodotti, varianti | `it`; vuoto toglie il testo. **Massimo 18 caratteri** (limite del form attuale); il legacy troncava a 15 in silenzio: qui un testo più lungo è un errore di riga, per non alterare in silenzio un nome | L:1655 `substring(0, 15)` |
| `CATEGORIE (ID / NOME)` | prodotti, varianti | valori separati da `\|`, ognuno tagliato; **prima l'id** (testo esatto), **poi il nome** (confronto esatto: maiuscole, spazi interni e accenti contano; nome in lingua `it`). I valori vuoti sono scartati (come nel legacy). Nome di due categorie: `ambiguousName`; nessuna corrispondenza: `notFoundReference` (il legacy scartava in silenzio e prendeva la prima). Si confronta come insieme: stesso insieme = nessuna modifica. Una categoria creata nello stesso file si risolve per nome | L:1657–1665 (id poi nome), 1768–1776, 1883–1891 |
| `GENITORE` | categorie | un solo riferimento, stessa regola id poi nome; vuoto = radice | L:2107–2116 `getCategory` (id poi nome, nome tagliato su entrambi i lati) |
| `CATEGORIE VARIANTI (ID / NOME)` | categorie | come `CATEGORIE`, per le categorie di varianti | L:2179–2186 |
| `LISTINO n (ID / NOME )`, `PREZZO n`, `ALIQUOTA n (ID / VALORE)` (n = 1…15) | prodotti, varianti | terna per listino. Una terna con le tre celle vuote è ignorata; incompleta = `incompletePrice`. Listino: **prima l'id, poi il nome esatto**; prezzo ivato con punto o virgola (`12,5`), altrimenti `invalidValue`; aliquota: **prima l'id, poi la percentuale** (`22`, `22,5`); due aliquote con la stessa percentuale = `ambiguousName`, **a meno che** il prezzo che si aggiorna abbia già una di esse (resta quella). Lo stesso listino in due terne: `duplicatePriceList`. L'imponibile si calcola come nel legacy (`ivato / (1 + aliquota/100)`, 8 decimali); valuta dei prezzi nuovi: `EUR` se il gruppo la ha, altrimenti la prima | L:1576–1618 `createPrice` (listino: chiave poi nome; aliquota: id poi `parseFloat` del valore, prima aliquota trovata), colonne 1620 e 1846 |
| `DISPONIBILE CASSA`, `PREFERITO`, `PREFERITO PALMARE`, `MOVIMENTA MAGAZZINO`, `DISPONIBILE BILANCIA`, `DISPONIBILE E-COMMERCE` (`(X)`) | prodotti, varianti (`DISPONIBILE CASSA` anche categorie) | `X` o `x` = sì, **vuoto = no, sia per una voce nuova sia per una esistente** (come nel legacy, che scriveva `cols[n] ? true : false` anche negli inserimenti: una colonna presente con la cella vuota spegne il flag, anche il predefinito del service per una voce nuova); **colonna assente** = predefinito del service per una voce nuova e nessuna modifica per una esistente; **altro testo = `invalidValue`** (il legacy considerava sì qualunque testo non vuoto). Per una voce esistente si scrive solo se cambia; un "no" per una funzione che il gruppo non ha non si invia, una `X` sì e il service la rifiuta | L:1689–1694, 1799 (`cols[n] ? true : false`) |
| `PLU` | prodotti, varianti | vuoto = nessun PLU; regole del backoffice (fino a 6 cifre) | L:1695 |
| `PEZZO/PESO (p / w)` | prodotti, varianti | `w` = a peso, `p` = a pezzo (senza maiuscole); vuoto: nessuna modifica, salvo un prodotto a peso che torna a pezzo; altro = `invalidValue` (il legacy: qualunque testo diverso da `w` era pezzo) | L:1697, 1807, 1923 |
| `DESCRIZIONE`, `DESCRIZIONE BREVE` | prodotti, varianti, categorie (`DESCRIZIONE`) | lingua `it`; vuoto toglie il testo | L:1706 |
| `CODICE` | prodotti, varianti | testo; i doppioni sono avvisi, mai errori (regola del catalogo) | L:1709 |
| `BARCODE` | prodotti, varianti | il **primo** barcode; vuoto lo toglie; un barcode già presente tra gli altri sale in prima posizione con le sue quantità; gli altri e le quantità restano | L:1710 (il legacy sostituiva l'elenco con uno solo) |
| `TIPO (pm / p / m / i)` | varianti | `pm`, `p`, `m`, `i` (senza maiuscole); vuoto: nessuna modifica (nuova variante: `pm`); altro = `invalidValue`. Percentuali e descrizione della variante restano | L:1937, 2048 `cols[1] \|\| 'pm'` (il legacy non validava) |
| `COLORE (1-12 / HEX)` | categorie | 1…12 = colore della tavolozza del legacy (`#ff8064`, `#ffbf77`, `#c69aff`, `#f7bed3`, `#ff7c9f`, `#a2624e`, `#c6a599`, `#ac9879`, `#b0b279`, `#91bcb4`, `#407674`, `#5c98b1`), oppure `#rrggbb`; altro = `invalidValue` (il legacy accettava qualunque testo per un errore di confronto); vuoto: nessuna modifica | L:2118–2127 `getColor` |
| `DISPO \| <punto vendita>` | prodotti, varianti, categorie | `X` = disponibile in quel punto vendita; **assenza di `X` toglie** quel punto vendita **conservando** preferito, posizione e centro di produzione di quelli che restano; **colonna assente = nessuna modifica**; nessuna `X` nelle colonne presenti e nessun altro punto vendita memorizzato = "per tutti" (CA e PA che non possono rendere una voce per tutti: `forbidden`, regola del negozio unico compresa). **Un CA/PA manda al service solo i punti vendita del proprio perimetro**: le voci degli altri punti vendita restano memorizzate (come con la `PATCH`), così togliere il proprio punto vendita da una voce condivisa funziona. La colonna deve nominare **un punto vendita non cestinato del perimetro**: inesistente, fuori perimetro o con il nome di due punti vendita = problema del foglio (`unknownPlace`, `ambiguousPlace`) che nomina la colonna | L:1640–1647, 1666–1680 (il legacy cercava per nome, falliva con 500 se non lo trovava e azzerava preferiti e posizioni) |
| `POSTAZIONI SALA \| <pv>`, `POSTAZIONI BANCO \| <pv>` | categorie | nomi delle postazioni di stampa del punto vendita separati da `\|` (tagliati, confronto esatto); un nome inesistente = `unknownStation`, due postazioni con lo stesso nome = `ambiguousName`; cella vuota svuota l'elenco di quel punto vendita; colonna assente = nessuna modifica | L:2143–2170 (il legacy andava in errore 500 su una postazione sconosciuta) |

**Codici di errore di riga** (stabili): `unknownColumn`, `duplicateColumn`, `unknownPlace`, `ambiguousPlace`, `invalidId`, `duplicateId`, `notFound`, `trashed`, `wrongSheet`, `notImportable`, `deleteWithoutId`, `required`, `invalidValue`, `notFoundReference`, `ambiguousName`, `incompletePrice`, `duplicatePriceList`, `notRepresentable`, `unknownStation`, `invalid` (un campo rifiutato dal service: nel testo `campo: motivo`), `forbidden`, `conflict`.

**Prezzi non rappresentabili senza ambiguità.** Una riga ha una terna per listino. Se un prodotto ha **più regole nello stesso listino** (per quantità, periodo, giorno) il file rappresenta e aggiorna solo la **regola base** (quantità minima 1, senza date, giorni né orari; altrimenti la prima di quel listino); le altre non si toccano. Se ha **più di 15 listini** si esportano i primi 15 (per ordine di comparsa) e gli altri restano. Un prezzo non si cancella mai con il file (cella vuota = nessuna modifica). Se un prezzo memorizzato non ha listino, valuta o aliquota (dato anomalo del legacy) e il file ne tocca i prezzi, la riga è `notRepresentable` e non si cambia nulla.

**Transazione.** Una sola transazione sul cluster del gruppo (`session.withTransaction`, riprovata dal driver sugli errori transitori), perché tutte le scritture stanno nel database del gruppo; non serve la transazione comune. Se il cluster non è un replica set (solo sviluppo) l'operazione fallisce con `500`.

## Catalogo: sincronizzazione dei tabacchi (`/v1`, passo C7)

Porta il **listino nazionale** (`common.tobaccos`, vedi "Listino Tabacchi") nei **prodotti del gruppo** di tipo tabacchi, e crea le categorie dei tabacchi che mancano: è la `sync-tgm` del legacy, con i difetti corretti. Due route sullo stesso percorso, permesso **`tobaccos:sync`** (solo PSA, dealer e amministratore di gruppo, quest'ultimo con il flag `products.w`; PSA e dealer lo hanno sempre), `group: true`. CA, PA ed E ricevono `403 FORBIDDEN` anche con la matrice più larga; la **chiave di negozio** `403` (non aperte al negozio); **non esistono** su `/public/v1`. Errori comuni: `401`, `403 FORBIDDEN`, `404` (gruppo non raggiungibile), `429 RATE_LIMITED`.

### GET /v1/groups/{groupId}/tobacco-sync
Lo stato, senza scrivere. `200`: `{ "data": { "available": true, "reasons": [], "warehouseAllowed": true, "tobaccoPlaces": [ { "id": "...", "name": "Bar Alfa" } ], "list": { "entries": 12738, "importedAt": "2026-11-24T08:00:00.000Z" }, "lastSync": { "at": "2026-11-24T09:00:00.000Z", "counts": { "inserted": 3, ... } } } }`.
- `available` è vero solo se **nessuna** di queste ragioni (`reasons`, nomi stabili) vale: `featureDisabled` (il gruppo non ha la funzione `tobaccosGamesMonopoly`), `noTobaccoPlace` (nessun punto vendita non cestinato con i tabacchi attivi, `tgm.status`), `noZeroTaxRate` (nessuna aliquota allo 0% nella scheda del gruppo), `noPriceList` (nessun listino), `emptyList` (il listino nazionale è vuoto), `measureUnitsFull` (il gruppo ha già il numero massimo di unità di misura, 50, e non c'è posto per quelle tra `kg` e `pz` che mancano).
- `warehouseAllowed`: il gruppo ha la funzione `warehouse` (l'opzione `warehouse` della richiesta è ammessa). `tobaccoPlaces`: i punti vendita con i tabacchi attivi (al più 200).
- `list.importedAt`: la data di creazione dell'ultimo documento del listino (il listino si sostituisce per intero a ogni importazione), `null` se è vuoto. `lastSync` (letta con l'indice `action_1_at_-1` del registro): l'ultima sincronizzazione **che ha scritto** (non una prova a secco) dal registro attività, con i conteggi della voce `tobaccos.synced`; `null` se non c'è (il registro conserva le voci per un tempo limitato).

### POST /v1/groups/{groupId}/tobacco-sync[?dryRun=true]
Corpo JSON **obbligatorio** (si manda `{}` per i valori di default), chiavi sconosciute `422`:

| Campo | Tipo | Default | Significato |
|---|---|---|---|
| `warehouse` | boolean | `false` | "Movimenta magazzino": `availability.warehouse` dei prodotti. Ammesso solo con la funzione `warehouse` del gruppo, altrimenti `422` `warehouse`/`notAllowed` |
| `noDiscount` | boolean | `false` | "Non scontabile" dei prodotti e delle categorie create |
| `placeIds` | elenco di id, al più 200 | `[]` | I punti vendita di disponibilità. **Vuoto o assente: tutti i punti vendita** (`placesAvailability: []`). Devono esistere nel gruppo, non essere cestinati e **avere i tabacchi attivi** (quelli di `tobaccoPlaces` del `GET`): `422` `placeIds.<indice>`/`notFound` (non esiste o è cestinato) o `notTobaccoPlace` (esiste ma senza i tabacchi); le ripetizioni si ignorano |
| `confirmMassDisable` | boolean | `false` | Conferma una sincronizzazione che **disattiverebbe più del 20%** dei tabacchi attivi del gruppo (vedi sotto). Registrato nel riepilogo `tobaccos.synced` |

`Idempotency-Key` (UUID) obbligatoria: la stessa chiave con lo stesso corpo (e lo stesso `dryRun`) rilegge la stessa risposta, con un corpo o una modalità diversi `409`. Limite per utente: **6 all'ora** per le sincronizzazioni e **20 all'ora** per le prove a secco, in bucket distinti (`tobacco-sync:user`, `tobacco-sync-dry-run:user`). **Una sola operazione alla volta sul catalogo di un gruppo, su qualunque istanza del server**: un **blocco con scadenza** nel database (`common.settings`, chiave `CATALOG_LOCK:<groupId>`, preso con una scrittura condizionata atomica, scadenza e confronto sull'orologio del database, rilasciato in ogni caso, libero se scaduto) **condiviso con l'importazione XLSX** (`catalog-import`): finché una delle due è in corso l'altra, e ogni nuova sincronizzazione del gruppo, risponde `409 CONFLICT` con `details: [{ "field": "group", "issue": "busy" }]`. Il blocco si prende **prima** di leggere e della transazione, **anche con `dryRun=true`**; se il database non risponde `503`. Un gruppo non ferma gli altri.

**Precondizioni** (nell'ordine; nessuna scrive niente e ogni rifiuto lascia `tobaccos.synced` con `outcome: failure` e il `reason`): funzione assente `403 FEATURE_DISABLED`; `warehouse` senza funzione `422`; nessun punto vendita con i tabacchi attivi `409` (`details`: `group`/`noTobaccoPlace`); **nessuna aliquota allo 0%** `409` (`group`/`noZeroTaxRate`, messaggio "The group needs a tax rate of 0% in its tax rates": nessun prodotto si crea senza prezzo); nessun listino `409` (`noPriceList`); `placeIds` non validi `422` (`notFound`, `notTobaccoPlace`); listino nazionale vuoto `409` (`emptyList`: altrimenti disattiverebbe tutti i tabacchi del gruppo); unità `kg` e `pz` mancanti che non entrano nelle 50 del gruppo `409` (`group`/`measureUnitsFull`); listino con più di 20 000 voci, più di 60 000 prodotti TGM o 10 000 categorie nel gruppo `413`.

**Regole.** Per ogni voce del listino nazionale (una per codice, la prima per id; le voci **fuori dai limiti del catalogo** si **saltano** e si contano in `skipped`: codice di 1–64 caratteri; nome e categoria tagliati agli spazi, al più 150 caratteri; nessun carattere di controllo in codice, nome, categoria e barcode; barcode al più 64 caratteri, al più 100 per voce, senza doppioni (il secondo uguale si ignora); quantità del barcode intera da 1 a 100 000 (altrimenti `null`, oltre il tetto la voce si salta); prezzo da 0 a 1 000 000 000; una descrizione non valida è vuota. Il codice di una voce saltata **non fa disattivare** il prodotto che lo ha):
- **Categorie.** Per ogni categoria del listino senza una categoria del gruppo con lo stesso `name.it` (senza distinguere maiuscole né spazi ai bordi) se ne crea una: `secondaryFiscalPrinter: true`, `tgm.type: true`, `availability.pos: true`, `status: true`, `noDiscount` dal parametro, disponibilità da `placeIds`, e il resto nella forma di una categoria nuova del catalogo. Se più categorie hanno lo stesso nome si usa la prima per `_id` e `categories.duplicateNames` le conta. Una categoria già esistente e riusata **non si tocca** (nemmeno la disponibilità). Una voce senza categoria (vuota) dà un prodotto senza categorie.
- **Abbinamento.** Per `code` (uguaglianza esatta) tra i prodotti del gruppo di tipo `tobaccos`, `games` e `monopoly`. Si aggiornano **tutti** i prodotti **non cestinati** con quel codice, di qualunque dei tre tipi (così nessuno resta con il prezzo vecchio); se non ce n'è nessuno, si aggiorna quello **nel cestino** con l'`_id` minore (come il legacy). `duplicateCodes` conta i prodotti del gruppo oltre il primo che hanno un codice del listino.
- **Aggiornamento** (come il legacy): `noDiscount`, `availability.warehouse`, `name.it`, `description.it`, `shortName.it` e `shortDescription.it` (azzerati a `''`), `categories` (sostituito con la sola categoria TGM), `prices` (sostituito), `measureLoad`, `measureDownload` e `measureConversionRatio` (solo se **diversi** da quelli memorizzati), `barcode` (sostituito **solo se** il listino ne ha; barcode ripuliti dagli spazi, `qtLoad: null`, `qtSale` = la quantità intera o `null`), `updateDate`. Non tocca `trash`, `type` né gli altri campi. **Differenza dal legacy:** anche `placesAvailability` si **sovrascrive per intero** con i `placeIds` della richiesta (anche nei prodotti già esistenti: eventuali preferiti, posizione e centro di produzione per punto vendita si perdono).
- **Inserimento** se non abbinato: `type: 'tobaccos'`, `availability.pos: true`, `status: true`, `availability.warehouse` dal parametro (**il legacy lo lasciava sempre `false`**), disponibilità da `placeIds`, gli altri campi nella forma di un prodotto nuovo del catalogo, con `measureLoad` e `measureDownload` (le unità di misura del gruppo, vedi sotto) e `measureConversionRatio`; `shortName.it` e `shortDescription.it` sono `''` (come l'aggiornamento: così una seconda sincronizzazione non trova nulla da cambiare).
- **Prezzi.** Un prezzo per **ogni** listino del gruppo (anche disattivato): valuta `EUR`, prezzo ivato = prezzo del listino nazionale, aliquota **del gruppo di valore 0** (se ce n'è più d'una: quella con la natura IVA, altrimenti la prima), imponibile = ivato, sconto 0, quantità minima 1. L'`id` di una regola dello stesso listino già presente nel prodotto si mantiene.
- **Usciti dal listino: disattivati.** Ogni prodotto di tipo `tobaccos`, **non cestinato**, con `code` non vuoto, che non è più nel listino, passa a `status: false` (`disabled`). I giochi e il monopolio non si toccano.
- **Tornati nel listino: riattivati.** Un prodotto di tipo `tobaccos`, non cestinato, **disattivato** (`status` diverso da `true`) il cui codice è nel listino torna a `status: true` (`reactivated`), **qualunque sia il motivo della disattivazione, anche se l'ha disattivato una persona**: la sincronizzazione non distingue (il documento del prodotto non ha nessuna chiave in più). Chi vuole tenere spento un tabacco deve toglierlo dal listino o accettare che la sincronizzazione lo riaccenda.
- **Non scrive ciò che non cambia:** un prodotto già uguale a quanto la sincronizzazione scriverebbe non viene toccato (nemmeno `updateDate`) e si conta in `unchanged`.

**Tutto o niente.** Una **transazione** sul cluster del gruppo (snapshot, `w: majority`); il listino nazionale (cluster comune) si legge prima. Misurata in locale: 20 000 inserimenti 1,3 s, 20 000 aggiornamenti 1,2 s. **Oltre 15 secondi** (come l'importazione), contati **dalla presa del blocco e compresa la lettura del listino nazionale**, si ferma con `413` e non resta nulla; il tempo che resta è anche il limite (`maxTimeMS`) di ogni lettura. Scritture a blocchi di 500 operazioni nella stessa transazione. **Effetto sui blocchi:** durante la sincronizzazione sono trattenuti solo i prodotti e le categorie che scrive davvero: le **scritture sul cloud** sugli stessi documenti (giacenze, modifiche del catalogo dalla cassa o dal backoffice) attendono la fine, **al massimo 15 secondi**, e poi si applicano senza perdite; la vendita in cassa non ne risente (lavora su una copia locale); le letture non sono bloccate. Con `dryRun=true` **non si apre nessuna transazione e non si scrive nulla**: il piano si calcola dalle letture e non tiene blocchi.

**Unità di misura e rapporto di conversione.** Ogni prodotto scritto ha come unità di carico quella del gruppo (`common.groups.measureUnits`) il cui valore è `kg` e come unità di scarico quella di valore `pz`, **senza distinguere maiuscole e spazi ai bordi**, e prende il valore **così com'è memorizzato** (`KG`, `Pz`…). Se manca, la sincronizzazione **crea l'unità** `kg` o `pz` nella scheda del gruppo, con le regole del catalogo delle unità di misura (id generato, `updateDate` aggiornato e controllato sulla versione letta) e **nella stessa transazione dei prodotti** quando il gruppo è sul cluster del database comune (altrimenti subito prima: un nuovo tentativo le trova); ogni unità creata registra `group.measureUnit.created` come una creazione manuale. In `dryRun` non si crea nulla: `measureUnits.inserted` conta quelle che si creerebbero. Se le unità mancanti non entrano nel massimo di 50 la sincronizzazione si rifiuta con `409` `group`/`measureUnitsFull` (anche `GET`: ragione `measureUnitsFull`). Il `measureConversionRatio` del prodotto è quello memorizzato nel listino se è un numero finito > 0 e ≤ 1 000 000, altrimenti (listini importati prima che il campo esistesse) è calcolato con la regola dell'importazione da `minLotKg`, `packsPerLot`, `unitWeight`, `priceKg` e `price` del listino.

**Soglia di disattivazione.** Se la sincronizzazione disattiverebbe **più del 20%** dei tabacchi attivi del gruppo (non cestinati, `status: true`, calcolato sul piano) **si ferma senza scrivere** e risponde `409 CONFLICT`: `{ "error": { "code": "CONFLICT", "message": "...", "details": [ { "field": "group", "issue": "massDisable" } ], "disabled": 2, "active": 5, "thresholdPercent": 20 } }`. Per procedere si ripete la richiesta (con una nuova `Idempotency-Key`) con `confirmMassDisable: true`. Il `dryRun` non si ferma: risponde `200` con i conteggi e `massDisable: { "active": 5, "exceeded": true }` (la soglia sarebbe superata).

**Successo `200`:** `{ "data": { "dryRun": false, "products": { "inserted": 12, "updated": 3, "disabled": 1, "reactivated": 0, "unchanged": 12722, "skipped": 0 }, "categories": { "inserted": 2, "duplicateNames": 0 }, "measureUnits": { "inserted": 0 }, "duplicateCodes": 0, "massDisable": { "active": 12000, "exceeded": false } } }`. Un prodotto ha **un solo esito** (`reactivated` e `disabled` non si sommano a `updated`). Con `dryRun=true` sono i conteggi previsti, la transazione si annulla e non si scrive nulla.

**Registro attività.** Voce riassuntiva `tobaccos.synced` (`dryRun`, `warehouse`, `noDiscount`, `confirmMassDisable`, `places`, i conteggi (`measureUnitsInserted` compreso), `massDisableExceeded`, `entries` e `entriesOmitted`, oppure `outcome: failure` con `reason` chiuso: `featureDisabled`, `warehouse`, `noTobaccoPlace`, `noZeroTaxRate`, `noPriceList`, `places`, `emptyList`, `measureUnitsFull`, `tooLarge`, `tooSlow`, `busy`, `massDisable`, `error` (anche ogni fallimento fuori dalla transazione); mai contenuti del listino) e, dopo il commit, le voci `group.measureUnit.created`, `productCategory.created`, `product.created` e `product.updated` (anche per le disattivazioni e le riattivazioni) con prima e dopo e lo stesso `requestId`: **al più 500** voci per sincronizzazione, le altre sono contate in `entriesOmitted`. Nulla su rollback e in `dryRun` (solo il riepilogo).

## Listino Tabacchi (`/v1`, passo T3)

Il listino nazionale dei tabacchi (il file ufficiale ADM), **unico per tutta la piattaforma**: collection `tobaccos` del database comune, la stessa che il legacy riempie e legge (la sincronizzazione del catalogo, con il dominio Catalogo). Le due route sono **solo del PSA** (`tobaccos:read` e `tobaccos:import` sono solo nel suo tetto, concessi dai flag `groups.r` / `groups.w` come i permessi `dealers:*`): ogni altro ruolo riceve `403 FORBIDDEN`, anche con la matrice più larga, e la chiave di negozio `403` (le route non sono aperte al negozio). Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `429 RATE_LIMITED`.

### GET /v1/tobaccos
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `tobaccos:read`; solo PSA
- **Query** (sconosciuti: `422`):
  | Parametro | Valori | Note |
  |---|---|---|
  | `limit` | 1–100 | default 50 |
  | `cursor` | opaco | quello di `page.next`, valido solo per lo stesso `sort`; altro è `422` `cursor`/`format` |
  | `sort` | `code` (default), `name`, `category`, `priceKg`, `price`, `barcode`, ciascuno anche con `-` | `barcode` è il primo barcode del prodotto; un valore mancante o del tipo sbagliato (il legacy scriveva ciò che trovava nel file) viene prima in ordine crescente; a parità l'ordine è per `_id` |
  | `q` | testo 1–64 caratteri | cerca nel nome e nel codice, in modo letterale e senza distinzione tra maiuscole e minuscole |
  | `category` | testo 1–100 caratteri | categoria uguale (confronto esatto) |
- **Risposta:** `200` `{ data, page: { limit, next } }` con `ETag` debole e `Cache-Control: no-store`; `If-None-Match` uguale dà `304` senza corpo. Ogni riga è la proiezione delle colonne della tabella (barcode secondari, peso, pezzi e descrizione non escono):
  ```json
  { "id": "665f1c2e9b1d4a0012ab3701", "code": "0001", "name": "Marlboro Red 20", "shortName": "MARLBORO R", "category": "Sigarette",
    "priceKg": 380, "price": 7.6, "barcode": "8000000000017" }
  ```
  `priceKg` e `price` sono numeri o `null`; i testi mancanti o del tipo sbagliato sono `''`; `barcode` è `null` se il prodotto non ne ha.
- **Errori:** `401`, `403 FORBIDDEN`, `422 VALIDATION_ERROR`, `429`

### POST /v1/tobaccos/import
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `tobaccos:import`; solo PSA. **`Idempotency-Key`** obbligatoria (UUID, controllata **prima** di leggere il file: `422` `Idempotency-Key`/`required` o `format`). La stessa chiave con lo stesso file risponde di nuovo la stessa risposta senza rifare nulla; la stessa chiave con un file diverso è `409 CONFLICT`. **Rate limit** dedicato per utente: `RATE_LIMIT_TOBACCOS_IMPORT_PER_USER`, **5 all'ora** di default (`429` con `Retry-After`), oltre a quello generale.
- **Body:** `multipart/form-data` con **un solo** file nel campo `file` (l'`.xlsx` del listino ADM) e nient'altro. Il file sta in memoria (mai su disco), al massimo **10 MB**; si accetta solo se i primi byte sono la firma ZIP `PK\x03\x04` (il nome e il tipo dichiarati non contano). Un'importazione alla volta nel processo, due in attesa: oltre, `503` con `Retry-After`.
- **Formato del file** (prima riga di intestazione, primo foglio): colonne 1 categoria, 2 codice, 3 nome, 4 nome breve, 5 prezzo/kg, 6 prezzo, 7 peso unitario, 8 numero pezzi, 9 descrizione, da 10 a 29 fino a dieci coppie (barcode, quantità per confezione). **Il file ufficiale più recente ha due colonne in più dopo il numero pezzi**: 9 `lotto minimo kg` (`minLotKg`), 10 `confezioni per lotto` (`packsPerLot`), 11 descrizione, da 12 a 31 le coppie. Il formato si riconosce **dall'intestazione** (riga 1): è quello con i lotti se la cella 9 contiene `LOTTO` o la cella 10 contiene `LOTTO` o `CONF` (senza distinguere le maiuscole; una cella numerica, booleana o vuota non conta). `minLotKg` è un numero come gli altri (vuoto = `null`, non negativo, al massimo 1 000 000 000) e `packsPerLot` un intero; lo zero è accettato (vale "non indicato" nel rapporto); problemi `rows[<riga>].minLotKg` e `rows[<riga>].packsPerLot`. Nel formato senza lotti i due campi sono `null`. Le righe vuote e quelle di soli spazi si saltano; una coppia con il barcode vuoto si salta con la sua quantità, come nel legacy.
- **Regole, tutte verificate su ogni riga prima di scrivere** (il legacy non verificava nulla): codice e nome obbligatori; codice unico nel file (`^[A-Za-z0-9._/ -]{1,40}$`); testi tagliati agli spazi, senza caratteri di controllo (tranne tabulazione e a capo), al massimo 100 (categoria, nome breve), 200 (nome), 1000 (descrizione) caratteri; prezzo/kg, prezzo e peso: numeri finiti, **non negativi**, fino a 1 000 000 000, vuoti = `null` (come testo si accetta la virgola decimale); numero di pezzi e quantità: interi (quantità fino a 100 000); barcode **`^[0-9]{8,14}$`** (anche se la cella è un numero); al massimo **20 000** prodotti (il listino nazionale ne ha poche migliaia).
- **Limiti del lettore per questo file:** 25 000 righe, 31 colonne, 20 MB per voce e 30 MB in tutto da decomprimere, 32 767 caratteri per cella e 20 milioni di caratteri di testo in tutto (un riferimento a una stringa condivisa conta quanto il suo testo); oltre, `422` `file`/`incorrect`.
- **Cosa succede.** Solo se **l'intero file è valido** l'intero listino è sostituito in **una transazione** sul cluster comune (`deleteMany({})` e `insertMany` a blocchi di 1000, con `readConcern snapshot` e `writeConcern majority`): chi legge vede il listino vecchio o il nuovo, mai una via di mezzo, e un errore a metà lascia il vecchio intatto. Documenti come nel legacy: `{ category, code, name, shortName, priceKg, price, unitWeight, numPieces, minLotKg, packsPerLot, description, barcodes: [{ barcode, quantity }], measureLoad: 'kg', measureDownload: 'pz', measureConversionRatio, insertDate }`. `insertDate` è la data dell'importazione (la stessa per tutto il file, dall'orologio del servizio). `measureConversionRatio` sono i **pezzi in un chilo**, con la regola del legacy: `packsPerLot / minLotKg` se `minLotKg > 0` e `packsPerLot` è un intero ≥ 1; altrimenti `1 / unitWeight` se `unitWeight > 0`; altrimenti `priceKg / price` se entrambi sono > 0; altrimenti (o se il risultato non è finito o non è > 0) `1`; arrotondato a 6 decimali.
- **Risposta:** `200` `{ data: { inserted, previous, elapsedMs } }` (prodotti del nuovo listino, di quello sostituito, millisecondi impiegati dalla lettura del file alla fine della sostituzione). Registra `tobaccos.imported` (solo i due conteggi, nessun prodotto); un file rifiutato (`422`) registra `tobaccos.imported` con esito `failure` e il solo motivo (`file` o `rows`). Il PSA ha sempre l'intero tetto del ruolo (D-28): i flag `groups.r`/`groups.w` della sua matrice non lo limitano.
- **Errori:**
  - `413 PAYLOAD_TOO_LARGE`: file oltre 10 MB.
  - `415 UNSUPPORTED_MEDIA_TYPE`: la richiesta non è `multipart/form-data`, o il file non comincia con la firma ZIP.
  - `422 VALIDATION_ERROR`:
    - `file`/`required`: nessun file, o nessun prodotto nel file;
    - `file`/`tooMany`: più di 20 000 prodotti;
    - `file`/`unknown` (un file in un altro campo) e `(body)`/`unknown` (più file o un campo di testo);
    - `file`/`incorrect`, con un messaggio fisso (mai un byte del file): non è un XLSX, è danneggiato, usa ZIP64 o la cifratura, ha un nome di voce non sicuro (assoluto, con `..`, duplicato), contiene una `<!DOCTYPE`, supera i limiti del lettore (50 voci, 50 MB per voce e 100 MB in tutto da decomprimere, rapporto di compressione 100, 100 000 righe, 50 colonne);
    - **righe non valide**: un dettaglio per problema, al massimo 50, con `field` `rows[<riga del foglio>].<campo>` (`category`, `code`, `name`, `shortName`, `priceKg`, `price`, `unitWeight`, `numPieces`, `description`, oppure `barcodes[<n>].barcode` / `barcodes[<n>].quantity`, con `n` da 0) e `issue` tra `required`, `type`, `minimum`, `maximum`, `maxLength`, `pattern`, `format`, `taken` (codice già presente nel file). La riga 1 è l'intestazione. Il listino resta com'era.
  - `400 BAD_REQUEST`: corpo multipart non valido. `409 CONFLICT`: chiave già usata con un altro file o richiesta ancora in corso. `429 RATE_LIMITED`. `503 SERVICE_UNAVAILABLE`: troppe importazioni in coda.

## Ricerca di un'azienda per P.IVA (`/v1`, passo 8.1.5)

Compila il wizard "Nuovo cliente" con i dati che Cerved ha di un'azienda italiana. Una sola route, **solo per chi crea clienti**: permesso `groups:create` (in pratica **PSA e D**); SA, CA e PA ricevono `403 FORBIDDEN`, la chiave di negozio `403` (la route non è aperta al negozio) e non esiste su `/public/v1`. **Non è una route di gruppo.** Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`.

> **Dal passo IN** la route è nel modulo delle integrazioni (`backend/src/integrations/cerved/`), insieme alle altre di «Integrazioni dei provider»; il contratto è **invariato** (stesso percorso, permesso, bucket di rate limit, risposta e registro `vatLookup.performed`) e gli errori del provider restano `503 SERVICE_UNAVAILABLE`, **non** `502 PROVIDER_ERROR`.

### GET /v1/vat-lookups/{vatNumber}
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `groups:create`. **Rate limit** dedicato per utente: `RATE_LIMIT_CERVED_LOOKUP_PER_USER`, **10 al minuto** di default e un tetto giornaliero `RATE_LIMIT_CERVED_LOOKUP_PER_USER_DAILY`, **200 al giorno** (finestra di 24 ore) di default: superato uno dei due, `429 RATE_LIMITED` con `Retry-After`, prima di chiamare il provider; si aggiungono a quello generale: ogni ricerca sono due chiamate a pagamento al provider. Il conteggio vale anche per le richieste con una P.IVA non valida.
- **Parametro:** `vatNumber`, una P.IVA italiana: **11 cifre con la cifra di controllo giusta**. Si accetta con gli spazi ai lati e con il prefisso `IT` (in qualunque combinazione di maiuscole e minuscole); la risposta riporta sempre le sole 11 cifre.
- **Cosa fa.** Controlla la P.IVA (senza chiamare nessuno), cerca il soggetto su Cerved e prende **solo** quello la cui `partita_iva` è **esattamente** quella richiesta (mai il primo della lista); poi legge il profilo per la PEC. **Nessuna cache**: ogni ricerca è una chiamata nuova. Timeout di 8 secondi per ogni chiamata, nessuna ripetizione.
- **Risposta:** `200`
  ```json
  { "data": { "vatNumber": "12345678903", "name": "ROSSI SRL", "fiscalCode": "12345678903",
              "address": { "street": "VIA ROMA 1", "postcode": "20100", "city": "MILANO", "province": "MI", "country": "IT" },
              "pec": "rossi@pec.example" } }
  ```
  Ogni testo è tagliato agli spazi; un dato che Cerved non dà è `null`. `province` è la sigla di due lettere (maiuscola), `null` se Cerved dà altro. `country` è sempre `IT`. **Non ci sono** il codice destinatario (Cerved non lo fornisce), il codice ATECO né la forma giuridica. Se la lettura del profilo fallisce (errore, timeout, risposta illeggibile) la risposta è comunque `200` con `pec: null`.
- **Errori:**
  - `422 VALIDATION_ERROR`: `details: [{ "field": "vatNumber", "issue": "format" | "checksum" }]`: `format` se non sono 11 cifre (dopo l'eventuale `IT`: una P.IVA estera è `format`), `checksum` se la cifra di controllo non torna. Il provider non è chiamato.
  - `404 NOT_FOUND`: Cerved non ha nessun soggetto con **quella** P.IVA (anche se ne restituisce altri).
  - `429 RATE_LIMITED`: troppe ricerche al minuto o nel giorno (`Retry-After` in secondi).
  - `503 SERVICE_UNAVAILABLE`: `CERVED_API_KEY` non è configurata (la route resta montata), oppure Cerved ha risposto con un errore, una risposta che non è quella attesa o troppo grande (oltre 1 MB), non ha risposto in 8 secondi o non è raggiungibile. Il corpo e il messaggio del provider non sono mai riportati.
- **Registro attività:** ogni ricerca registra `vatLookup.performed` (categoria `data`; `resource` `{ type: "vatLookup", id: <P.IVA> }`; metadati `{ outcome: "found" | "notFound" | "unavailable" }`; esito `success` per `found` e `notFound`, `failure` per `unavailable`). Le richieste rifiutate prima della ricerca (`401`, `403`, `422`, `429`) non la registrano. Nessun dato dell'azienda, nessuna chiave. La P.IVA non compare mai nei log applicativi: nel log degli accessi il percorso è `/v1/vat-lookups/:vatNumber` (anche con un target di richiesta in forma assoluta o con segmenti `.`; un target illeggibile è registrato come `/:unparseable`).

## Integrazioni dei provider (`/v1`, passo IN)

Chiamate in uscita ai provider esterni **dalla configurazione del punto vendita**, fatte dal server: il browser non manda mai una credenziale da usare né chiama un provider. Cinque route nuove (più la ricerca per P.IVA, descritta sopra, che vive nello stesso modulo). Tutte sono solo `/v1` con **token utente**: la chiave di negozio e le API key pubbliche ricevono `403`, nessuna esiste su `/public/v1`. Le route di punto vendita sono **di gruppo** (`group: true`: gruppo fuori perimetro, inesistente o sospeso per chi non è PSA ⇒ `404`), richiedono il permesso `places:update` e fanno rifare dal core, **prima** di chiamare il provider e in quest'ordine: gruppo, permesso, punto vendita (fuori perimetro, inesistente o nel cestino ⇒ `404`), ruolo dove è richiesto, interruttore del provider e credenziali.

**Errori comuni delle route di questa sezione** (oltre a `401`, `403 PASSWORD_CHANGE_REQUIRED`, `404`, `405`, `429` dei limiti indicati):
- `403 FORBIDDEN`: senza `places:update`, o con un ruolo non ammesso (Satispay: solo PSA e D, `details: [{ "field": "integrations.satispay.keyId", "issue": "notAllowed" }]`).
- `422 VALIDATION_ERROR`, sul campo che spiega:
  - provider spento per il punto vendita: `integrations.<provider>.status` con `incorrect` (`dojo`, `satispay`, `tsh`, `googleMaps`); credenziale mancante: il campo (`integrations.dojo.apiKey`, `integrations.tsh.id|secret|propertyId`) con `required`; `integrations.tsh.propertyId` con `pattern` se quello salvato non ha la forma ammessa. Il provider non è chiamato.
  - **credenziale rifiutata dal provider** (`401`/`403` del provider, per Satispay anche `404`): `422` sul campo della credenziale (`integrations.dojo.apiKey`, `integrations.tsh.secret`, `activationCode`) con `incorrect`. Il client non riceve mai `401` o `403` del provider.
- `502 PROVIDER_ERROR`: il provider è irraggiungibile, non risponde in tempo (8 s per tentativo, 20 s in totale), ha risposto con un errore (`429` compreso), con un redirect, con un corpo oltre 1 MB o non JSON, o con dati fuori dalla forma attesa (o che il punto vendita rifiuta di salvare). Risposta senza dettagli del provider e **senza `Retry-After`**: `{ "error": { "code": "PROVIDER_ERROR", "message": "The provider could not complete the request" } }`. Il client non deve ripetere in automatico.
- `503 SERVICE_UNAVAILABLE`: la piattaforma non ha la configurazione del provider (variabili `DOJO_*`, `SATISPAY_*`, `TSH_*`, `GOOGLE_MAPS_API_KEY`: `doc/Technical-Guide.md` §3), o per TS Hospitality un punto vendita in `testMode` senza gli host di prova. Il provider è «spento» (vedi `GET /v1/integrations`).

I limiti indicati sono **per utente** (contati dopo la verifica del gruppo) e si **aggiungono** a quelli generali di `/v1`; superato uno ⇒ `429 RATE_LIMITED` con `Retry-After`.

**Registro attività.** Ogni chiamata (anche rifiutata dal core o dal provider) registra un evento `integrations.*` con attore, gruppo, punto vendita come risorsa, richiesta e metadati chiusi: `outcome` (`ok`, `rejected`, `providerError`, `timeout`, `notConfigured`, `disabled`, `saveFailed`), `providerStatus` (stato HTTP del provider, `null` se non c'è stato), `durationMs` e, dove serve, `count` e `testMode` (solo TSH). **Mai** credenziali, codice di attivazione, `keyId`, token, URL, indirizzo, coordinate né il messaggio del provider. Esito `ok` ⇒ `success`; `rejected`, `disabled`, `notConfigured` ⇒ `denied`; gli altri ⇒ `failure`.

### GET /v1/integrations
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, almeno uno tra `places:read` e `groups:create` (chi legge un punto vendita o crea clienti). Solo `/v1` con token utente; non è una route di gruppo.
- **Cosa fa:** dice quali provider sono configurati sulla piattaforma, perché il backoffice mostri solo i pulsanti che possono funzionare. Legge la configurazione: **non chiama nessun provider**.
- **Risposta:** `200`, solo booleani (nessun host, chiave o versione):
  ```json
  { "data": { "cerved": true, "dojo": true, "satispay": false, "tsh": true, "geocoding": true } }
  ```
  `cerved` (c'è `CERVED_API_KEY`), `dojo` (ci sono `DOJO_RESELLER_ID` e `DOJO_SOFTWARE_HOUSE_ID`), `satispay` (ci sono `SATISPAY_AUTH_BASE_URL` e `SATISPAY_PUBLIC_KEY`), `tsh` (ci sono `TSH_AUTH_BASE_URL` e `TSH_API_BASE_URL`), `geocoding` (c'è `GOOGLE_MAPS_API_KEY`). `true` non dice che il singolo punto vendita abbia l'integrazione accesa né le credenziali.
- **Errori:** comuni; `403 FORBIDDEN`.

### GET /v1/groups/{groupId}/places/{placeId}/integrations/dojo/terminals
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `places:update`, route di gruppo. **Rate limit:** 30 all'ora per utente.
- **Parametri di percorso:** `groupId`, `placeId` (24 caratteri esadecimali minuscoli). Nessuna query né body: la chiave Dojo è quella salvata nel punto vendita (`integrations.dojo.apiKey`, solo impostabile dal backoffice), mai una inviata dal client.
- **Cosa fa:** elenca i terminali dell'account Dojo del punto vendita (chiamata `GET` con un solo ritentativo sui guasti transitori). L'elenco si **mostra e non si salva**: l'utente copia a mano l'`id` del terminale in `devices[].posDojoTerminalId`. Condizioni: `integrations.dojo.status` acceso e chiave impostata.
- **Risposta:** `200`, solo i tre campi (tutto il resto della risposta di Dojo è scartato), al più 500 elementi:
  ```json
  { "data": [ { "id": "t_01HZ…", "tid": "T1234567", "status": "Active" } ] }
  ```
  `id` è l'identificativo del terminale presso Dojo, `tid` il numero che il personale legge sul terminale, `status` lo stato.
- **Errori:** quelli comuni della sezione; `422` su `integrations.dojo.status`, `integrations.dojo.apiKey` (`required`, o `incorrect` se Dojo la rifiuta o ha caratteri non ammessi in un header); `502`; `503`.
- **Registro attività:** `integrations.dojoTerminalsListed` (categoria `data`, con `count`).

### POST /v1/groups/{groupId}/places/{placeId}/integrations/satispay/activation
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `places:update`, route di gruppo, e **ruolo PSA o dealer** (la regola delle chiavi di pagamento): CA, PA e SA ricevono `403 notAllowed` su `integrations.satispay.keyId`, **prima** di chiamare Satispay. **Rate limit:** 5 all'ora per utente e **10 al giorno per punto vendita** (contano solo i tentativi di PSA e dealer: quelli rifiutati per ruolo non consumano il tetto del punto vendita).
- **Header particolari:** `If-Match` obbligatorio (versione del punto vendita letta dal client: mancante `422` `required`, non valido `422` `format`, non più corrente `412 PRECONDITION_FAILED` **prima** di chiamare Satispay); `Idempotency-Key` obbligatoria (UUID: mancante `422` `required`, non valido `422` `format`; la stessa chiave con lo stesso corpo risponde di nuovo con la risposta salvata, `ETag` compreso, senza richiamare Satispay; con un corpo diverso `409` `reused`, con la prima richiesta ancora in corso `409`; le chiavi sono per utente e per percorso e durano 24 ore).
- **Body** (al più 2 KB, proprietà sconosciute `422`):
  ```json
  { "activationCode": "AB12CD34" }
  ```
  `activationCode` (obbligatorio): lettere e cifre, 1–32 caratteri, spazi ai lati tolti; il server lo porta in maiuscolo. Un problema di forma è `422` su `activationCode` (`pattern`, `minLength`, `maxLength`), mai con il valore.
- **Cosa fa:** controlla gruppo, permesso, punto vendita, ruolo, interruttore `integrations.satispay.status` e versione; poi scambia il codice con Satispay (una sola prova, **mai ripetuta**: il codice è monouso) annunciando la chiave pubblica RSA di piattaforma; salva **solo** il `keyId` ricevuto in `integrations.satispay.keyId` (scrittura puntuale e nella stessa scrittura toglie un vecchio `activationCode` rimasto) con la copia nel common e `place.updated`. Il codice non è mai salvato. L'unica chiave RSA è quella di piattaforma (nessuna coppia per punto vendita). L'ambiente (produzione o staging) è deciso dalla configurazione (`SATISPAY_AUTH_BASE_URL`), non dal punto vendita.
- **Risposta:** `200`, **senza il `keyId`** (non si rende mai e non passa dal registro delle idempotenze):
  ```json
  { "data": { "keyIdSet": true } }
  ```
  Header `ETag` con la nuova versione del punto vendita **solo se** il punto vendita era ancora alla versione `If-Match` subito prima della scrittura; se nel frattempo era cambiato (il codice era già consumato, quindi la chiave si scrive comunque) l'`ETag` manca e il client rilegge il punto vendita.
- **Errori:** quelli comuni della sezione; `403` (permesso o ruolo); `412`; `422` su `integrations.satispay.status` o `activationCode` (`incorrect` anche se Satispay lo rifiuta: `403` o `404` del provider); `409` (idempotenza, o un blocco del punto vendita salvato non scrivibile, o modifiche concorrenti ripetute); `502` (anche se la chiave ricevuta non ha la forma ammessa); `503`.
- **Se la scrittura fallisce dopo che Satispay ha accettato il codice**, il codice è consumato e ne serve uno nuovo: l'errore è quello del guasto (`409`, `500`…) e il registro riporta `outcome: "saveFailed"`.
- **Registro attività:** `integrations.satispayActivated`, categoria **`security`** (metadati `outcome`, `providerStatus`, `durationMs`).

### POST /v1/groups/{groupId}/places/{placeId}/integrations/tsh/charge-categories/sync
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `places:update`, route di gruppo. **Rate limit:** 20 all'ora per utente (ogni sincronizzazione sono tre chiamate al provider).
- **Header particolari:** `If-Match` obbligatorio (come sopra; `412` prima di chiamare il provider). Nessun body e nessun `Idempotency-Key`: le credenziali sono quelle salvate nel punto vendita (`integrations.tsh.id`, `secret`, `propertyId`).
- **Cosa fa:** con `integrations.tsh.status` acceso e le tre credenziali impostate (`propertyId` con la forma ammessa), chiede a TS Hospitality un nonce, ne ricava il token e scarica le categorie di addebito della struttura (le chiamate di autenticazione sono `POST` mai ripetute; la lettura è un `GET`). Se `integrations.tsh.testMode` è acceso usa gli host di prova (`TSH_TEST_*`; se non sono configurati ⇒ `503`). Controlla l'elenco con lo schema della copia (`id` e `name`, 1–64 e 1–200 caratteri, al più 500) e salva la copia in `integrations.tsh.tshCategories` solo se il punto vendita è ancora alla versione `If-Match`; un elenco fuori forma è `502` e **non scrive nulla**. Le credenziali, il nonce e il token non sono mai restituiti né registrati.
- **Risposta:** `200` con l'elenco ora salvato, e `ETag` con la nuova versione del punto vendita:
  ```json
  { "data": [ { "id": "12", "name": "Bar" }, { "id": "13", "name": "Ristorante" } ] }
  ```
  La copia si legge anche in `integrations.tsh.categories` del punto vendita; la mappatura categoria prodotto → categoria TSH (`integrations.tsh.categoriesMap`) si salva con il normale `PATCH`, con i soli valori presenti in questa copia.
- **Errori:** quelli comuni della sezione; `412`; `422` su `integrations.tsh.status`, `integrations.tsh.id|secret|propertyId` (`required`, `propertyId` anche `pattern`) o `integrations.tsh.secret` `incorrect` (credenziali rifiutate dal provider); `409` (un blocco del punto vendita non scrivibile); `502`; `503`.
- **Registro attività:** `integrations.tshCategoriesSynced` (`data`, con `count` e `testMode`).

### POST /v1/groups/{groupId}/places/{placeId}/geocoding
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `places:update`, route di gruppo, punto vendita esistente e non nel cestino; `integrations.googleMaps.status` acceso. **Rate limit:** 20 al minuto e 200 al giorno per utente, più un **tetto giornaliero di piattaforma** (`GEOCODING_DAILY_LIMIT`, predefinito 2000 chiamate in 24 ore per tutti), contato sulle sole chiamate che arrivano davvero al provider: superato ⇒ `429 RATE_LIMITED` con `Retry-After`.
- **Body** (al più 4 KB, proprietà sconosciute `422`): l'indirizzo **completo del form**, tutti i campi obbligatori; un campo mancante è `422` `required` su quel campo (il backoffice avvisa prima e non chiama):
  ```json
  { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "it" }
  ```
  `street` 1–150, `postcode` 1–20, `city` 1–100, `province` 1–10 (spazi ai lati tolti), `country` due lettere (portate in maiuscolo).
- **Cosa fa:** cerca l'indirizzo con la Geocoding API di Google Maps, con la chiave di piattaforma `GOOGLE_MAPS_API_KEY` (mai nel browser) e il paese come filtro, e restituisce il primo risultato. **Non salva nulla**: il backoffice mette le coordinate nel form, che le salva in `delivery.lat` e `delivery.lng`; le coordinate di Reserve with Google restano manuali.
- **Risposta:** `200`:
  ```json
  { "data": { "lat": 45.4642, "lng": 9.19 } }
  ```
- **Errori:** quelli comuni della sezione; `422` su un campo del body, su `integrations.googleMaps.status` o su **`street` con `incorrect`** se Google non conosce l'indirizzo (`ZERO_RESULTS`); `429` (limiti); `502` (chiave rifiutata, quota di Google superata, risposta senza un punto valido: problemi della piattaforma, non del chiamante); `503` (nessuna chiave configurata).
- **Registro attività:** `integrations.geocoded` (`data`, senza indirizzo né coordinate).

## Registro attività ed errori (`/v1`)

### GET /v1/activity-log
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `activityLog:read`
- **Ruoli e perimetro:** PSA: tutto il registro; D: le voci dei propri gruppi (attivi); SA: le voci del proprio gruppo; CA e PA: **solo le proprie azioni, escluse le segnalazioni di allerta** (`rateLimit.sustainedExceeded`: non le leggono mai, nemmeno se riguardano loro). La categoria `error` (e le sue azioni, come `client.error`) è **riservata al PSA**: per gli altri ruoli `category=error` o un'`action` di quella categoria dà `403 FORBIDDEN`. Un `groupId` fuori dal perimetro non dà errore: la pagina è vuota.
- **Query:**
  | Parametro | Tipo | Note |
  |---|---|---|
  | `limit`, `cursor` | come nelle "Liste" | l'ordine è fisso: più recenti prima (data decrescente); nessun `sort` né `q` |
  | `category` | `data`, `security`, `error` | |
  | `action` | uno dei nomi del catalogo delle azioni (es. `auth.loginFailed`, `user.created`, `client.error`, `rateLimit.sustainedExceeded`) | un nome sconosciuto è `422` (`enum`) |
  | `alerts` | `true` (nessun altro valore: `422`) | seleziona le **azioni di allerta** decise dal server (oggi `rateLimit.sustainedExceeded`, `request.nonBrowser`, `settings.securityPolicyUpdated`, `store.activationCodeForActivePlace`, `store.activeKeyReplaced`, `store.activeKeyRevoked`; le stesse di `GET /v1/activity-log/alerts/count`), nello stesso perimetro e combinabile con gli altri filtri (con `action` vale l'intersezione) |
  | `outcome` | `success`, `failure`, `denied` | |
  | `actorId`, `groupId` | 24 caratteri esadecimali | |
  | `requestId` | stringa 1–128 caratteri | l'id della richiesta (`X-Request-Id`) che ha generato la voce |
  | `from`, `to` | data `2026-11-01` o data-ora UTC `2026-11-01T08:00:00.000Z` | estremi **inclusivi**; `to` precedente a `from` o intervallo oltre **400 giorni** è `422` su `to` (`minimum` / `maximum`) |
- **Risposta:** `200` `{ data, page }`. Ogni voce ha: `id`, `at` (ISO UTC), `category`, `action`, `outcome`, `actor` (`kind` `user` / `anonymous` / `system`, `id`, `role`, `username`), `groupId`, `resource` (`type`, `id`) o `null`, `changes` (modifiche di campo `field`, `before`, `after`, con `redacted` / `truncated` quando il valore è oscurato o troncato), `requestId`, `ip`, `metadata` (valori semplici) e, solo sulle voci `client.error`, `error` (`name`, `message`, `stack`). Se l'attore ha un **ruolo superiore** a chi guarda, `actor.id`, `actor.username` e `ip` sono `null` (il ruolo resta visibile); `username` è `null` anche per attori non utente o utenti non più esistenti.
  ```json
  {
    "data": [
      {
        "id": "665f1c2e9b1d4a0012ab3500",
        "at": "2026-11-04T09:12:30.000Z",
        "category": "data",
        "action": "user.updated",
        "outcome": "success",
        "actor": { "kind": "user", "id": "665f1c2e9b1d4a0012ab34ce", "role": "SA", "username": "mario.rossi" },
        "groupId": "665f1c2e9b1d4a0012ab34a1",
        "resource": { "type": "user", "id": "665f1c2e9b1d4a0012ab34d2" },
        "changes": [{ "field": "phone", "before": null, "after": "+39 02 1234567" }],
        "requestId": "0b9f3c2a-7e1d-4c55-9a38-2f6d1e8b7a10",
        "ip": "203.0.113.10",
        "metadata": {}
      }
    ],
    "page": { "limit": 50, "next": null }
  }
  ```
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN` (permesso mancante, categoria o azione `error` per i non PSA), `403 PASSWORD_CHANGE_REQUIRED`, `422 VALIDATION_ERROR` (parametri non validi, intervallo, `cursor`/`format`)

### GET /v1/activity-log/alerts/count
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `activityLog:read`. **Non** aperta alla chiave di negozio (`403 FORBIDDEN`).
- **Scopo:** il numero di allerte recenti per il badge sulla voce di menu del registro. Le **azioni di allerta** sono un insieme chiuso deciso dal server (oggi `rateLimit.sustainedExceeded`: un utente ha superato il limite orario o giornaliero su `/v1`; `request.nonBrowser`: una richiesta con le credenziali di un utente non sembra di un browser; `store.activationCodeForActivePlace`: generato un codice di attivazione per un punto vendita con una chiave attiva; `store.activeKeyReplaced`: un'attivazione ha sostituito la chiave attiva; `store.activeKeyRevoked`: revoca manuale di una chiave attiva; `settings.securityPolicyUpdated`: la politica di sicurezza è stata cambiata). Per l'elenco: `GET /v1/activity-log?alerts=true`.
- **Perimetro:** lo stesso di `GET /v1/activity-log`: PSA tutto; D i propri gruppi; SA il proprio gruppo. **CA e PA non vedono mai le allerte** (nemmeno quelle che li riguardano): per loro il conteggio è sempre `0` e `GET /v1/activity-log` non le elenca. Il conteggio riguarda solo ciò che il registro mostra a chi chiede.
- **Query:** `since` (obbligatorio): data-ora UTC `2026-11-23T08:00:00.000Z` o data `2026-11-23`; non più di **30 giorni** indietro (`422` su `since`, `minimum`); mancante `422` (`required`), non valida `422` (`format`). Nessun altro parametro.
- **Risposta:** `200` `{ "data": { "count": 3, "capped": false } }`. `count` arriva al massimo a **100**; se ce ne sono di più `count` è 100 e `capped` è `true` (da mostrare come "100+").
- **Errori:** `401`, `403`, `422`, `429 RATE_LIMITED`, `503 SERVICE_UNAVAILABLE` se la lettura supera il tempo massimo (5 s).
- **Per la lista delle allerte** si usa `GET /v1/activity-log?alerts=true&from=<ISO>`.

### POST /v1/client-errors
- **Superficie:** backoffice
- **Autenticazione e permesso:** Bearer backoffice, `clientErrors:create`, concesso **sempre** a ogni ruolo da PSA a PA. È ammessa anche con una password provvisoria da cambiare (l'errore può avvenire proprio in quella schermata).
- **Body** (`application/json`, massimo 8 KB, nessun'altra proprietà): un errore JavaScript intercettato dal backoffice.
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `name` | stringa | sì | 1–100 caratteri, senza caratteri di controllo (es. `TypeError`) |
  | `message` | stringa | sì | fino a 300 caratteri (anche vuota) |
  | `stack` | stringa | no | fino a 4000 caratteri |
  | `route` | stringa | sì | 1–200 caratteri; il **pattern** della route, non l'URL concreto: `/` oppure segmenti che sono un nome letterale (`A-Za-z0-9_-`), un parametro `:nome` o `**`. Query string, frammenti, segmenti numerici e id esadecimali di 24 caratteri sono rifiutati (`pattern`), es. `/groups/:groupId/users` |
  | `appVersion` | stringa | sì | 1–32 caratteri tra lettere, cifre, `.`, `+`, `-` (es. `1.4.2`) |
  | `occurredAt` | data ISO 8601 | no | validata, ma non conservata |
  ```json
  { "name": "TypeError", "message": "Cannot read properties of undefined", "stack": "TypeError: …\n    at …", "route": "/groups/:groupId/users", "appVersion": "1.4.2" }
  ```
- **Header particolari:** `RateLimit-*` (**30 richieste al minuto per utente** di default)
- **Risposta:** `202` senza body. Viene salvata una voce `client.error` (categoria `error`, esito `failure`) nel registro attività, attribuita all'utente e al suo gruppo, con `route`, `appVersion` e `User-Agent` (troncato a 120 caratteri) nei `metadata`, e `name`, `message`, `stack` in `error`; il testo è redatto dei dati sensibili e limitato in lunghezza. Lo stesso errore (stesso utente, nome, messaggio e prima riga dello stack) non viene salvato di nuovo per **10 minuti**; oltre un tetto di voci al minuto sul server le segnalazioni in eccesso sono scartate. In entrambi i casi la risposta è comunque `202`: la segnalazione non fallisce mai la richiesta.
- **Errori:** `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `422 VALIDATION_ERROR` (per campo, `route` / `appVersion` `pattern`), `429 RATE_LIMITED` con `Retry-After`

## Dealer (`/v1`, solo PSA)

Anagrafica aziendale dei dealer. Un dealer è un documento anagrafico con **lo stesso id** del suo utente `D`: `dealerId` coincide con l'`id` dell'utente. Le route richiedono i permessi `dealers:*`, che hanno solo i PSA: ogni altro ruolo riceve `403 FORBIDDEN`. Errori comuni: `401 UNAUTHENTICATED` / `TOKEN_EXPIRED`, `403 FORBIDDEN`, `403 PASSWORD_CHANGE_REQUIRED`, `400 MALFORMED_JSON`, `413 PAYLOAD_TOO_LARGE` (16 KB), `415 UNSUPPORTED_MEDIA_TYPE`, `422 VALIDATION_ERROR`.

Rappresentazione di un dealer:
```json
{
  "id": "665f1c2e9b1d4a0012ab34d1",
  "businessName": "Dealer Nord Srl",
  "vatNumber": "01234567890",
  "fiscalCode": "01234567890",
  "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "countryCode": "IT" },
  "pec": "dealernord@pec.example.com",
  "sdiCode": "ABC1234",
  "email": "info@dealernord.example.com",
  "phone": "+39 02 1234567",
  "source": "manual",
  "createdAt": "2026-11-04T09:00:00.000Z",
  "updatedAt": "2026-11-04T09:00:00.000Z",
  "user": { "id": "665f1c2e9b1d4a0012ab34d1", "username": "dealer.nord", "status": "active" }
}
```
`source` indica l'origine (`manual` creato da un PSA, `migration`, `user` creato insieme a un utente `D` da `POST /v1/users`). Tutti i campi anagrafici tranne `businessName` e `id` possono essere `null`; `user` è `null` solo se l'utente collegato non esiste più.

**Regole di validazione dei dati aziendali** (applicate sul risultato finale, dopo il merge). Codici e partita IVA sono salvati in maiuscolo.
- `businessName` 1–200 caratteri; `vatNumber`, `fiscalCode` solo lettere e cifre (max 30); `sdiCode` max 7; `email`, `pec` sintassi ordinaria; `phone` come nel profilo.
- Paese italiano (`address.countryCode` `IT`, o indirizzo assente): `vatNumber` 11 cifre; `fiscalCode` 16 caratteri alfanumerici o 11 cifre; `address.province` obbligatoria, 2 lettere. Altri paesi: `vatNumber` e `fiscalCode` 2–30 lettere e cifre. `sdiCode` sempre 7 caratteri alfanumerici. Violazioni: `pattern` (o `required` per la provincia).
- `address` (`street` 1–200, `postcode` 1–16, `city` 1–100, `province` fino a 8, `countryCode` 2 lettere, default `IT`): una volta presente richiede `street`, `postcode` e `city` (`required` su `address.street`, … se mancanti). `province` può essere `null` fuori dall'Italia.
- La partita IVA è **univoca** tra i dealer: se già in uso `409 CONFLICT` con `details: [{ "field": "vatNumber", "issue": "taken" }]` (in creazione `company.vatNumber`).

### GET /v1/dealers
- **Autenticazione e permesso:** Bearer backoffice, `dealers:read`; solo PSA
- **Query:** `limit`, `cursor`, `sort`, `q` come nelle "Liste". `sort`: `businessName` (default, anche `-businessName`). `q` cerca nella ragione sociale e nella partita IVA.
- **Risposta:** `200` `{ "data": [ <dealer> ], "page": { "limit": 50, "next": null } }`
- **Errori:** comuni; `422` su parametri o cursore non validi

### GET /v1/dealers/{dealerId}
- **Autenticazione e permesso:** Bearer backoffice, `dealers:read`; solo PSA
- **Parametri di percorso:** `dealerId` (24 caratteri esadecimali)
- **Risposta:** `200` con il dealer
- **Errori:** comuni; `404 NOT_FOUND`; `422` se `dealerId` non è un id valido

### POST /v1/dealers
- **Autenticazione e permesso:** Bearer backoffice, `dealers:create` e `users:create`; solo PSA
- **Body** (`application/json`, massimo 16 KB, nessun'altra proprietà). L'anagrafica e l'utente `D` sono creati in un'unica transazione; l'utente ha lo stesso id del dealer, nessun gruppo né perimetro, e una **password provvisoria** da cambiare al primo accesso.
  | Campo | Tipo | Obbligatorio | Vincoli |
  |---|---|---|---|
  | `company.businessName` | stringa | sì | 1–200 |
  | `company.vatNumber`, `fiscalCode`, `sdiCode`, `pec`, `email`, `phone` | stringa o `null` | no | vedi le regole di validazione |
  | `company.address` | oggetto o `null` | no | `street`, `postcode`, `city`, `province`, `countryCode` |
  | `user.username` | stringa | sì | ASCII 3–64, come per gli utenti |
  | `user.password` | stringa | sì | provvisoria, policy 12–128 caratteri, diversa dallo username |
  | `user.firstName`, `lastName`, `email`, `phone` | stringa o `null` | no | come per gli utenti |
  | `user.language` | stringa | no | `it` |
  ```json
  {
    "company": { "businessName": "Dealer Nord Srl", "vatNumber": "01234567890", "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI" } },
    "user": { "username": "dealer.nord", "password": "<password provvisoria>" }
  }
  ```
- **Header particolari:** risposta con `Location: /v1/dealers/{dealerId}`; `RateLimit-*` (stesso limite per utente delle creazioni e dei reset password, 20 al minuto di default)
- **Risposta:** `201` con il dealer creato (esempio sopra)
- **Errori:** comuni; `409 CONFLICT` con `username`/`taken` o `company.vatNumber`/`taken`; `422` per campo (`company.vatNumber` `pattern`, `company.address.province` `required`, `user.password` con le issue di policy, …); `429 RATE_LIMITED` con `Retry-After`

### PATCH /v1/dealers/{dealerId}
- **Autenticazione e permesso:** Bearer backoffice, `dealers:update`; solo PSA
- **Body** (JSON Merge Patch, massimo 16 KB, almeno un campo): i soli campi anagrafici `businessName`, `vatNumber`, `fiscalCode`, `address`, `pec`, `sdiCode`, `email`, `phone`; un campo assente resta invariato, `null` lo azzera. `address` si fonde **parzialmente** con quello salvato (le parti omesse restano); `address: null` lo rimuove. Le regole del paese sono verificate sul risultato. L'utente `D` si modifica con `PATCH /v1/users/{userId}`.
  ```json
  { "pec": "nuova@pec.example.com", "address": { "city": "Torino", "province": "TO" } }
  ```
- **Risposta:** `200` con il dealer aggiornato (invariato se nessun valore cambia)
- **Errori:** comuni; `404 NOT_FOUND`; `409 CONFLICT` (`vatNumber`/`taken`); `422` (anche `(body)`/`required` per body vuoto)

## Contatti e gruppi di contatti (`/v1`, passo K1)

I contatti (clienti, fornitori e generici) e i loro gruppi sono **del gruppo**: li condividono tutti i punti vendita, quindi nessun filtro per azienda o punto vendita (collection `contacts` e `contacts_groups` del database del gruppo; mapping campo API ↔ documento in `doc/Data-Model.md`). Route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** (il negozio ha route proprie, passo K5: sezione "Contatti, gruppi di contatti e carte fedeltà per il server di punto vendita") né a `/public/v1` (passo K4). Permessi `contacts:read` (letture) e `contacts:write` (ogni scrittura, cestino, ripristino, eliminazione e rettifica dei punti), dal modulo `contacts` della matrice (`r`/`w`) dentro il tetto di PSA, D, SA, CA e PA; PSA e D hanno sempre l'intero tetto (con un gruppo di lavoro). Nessuna funzione del gruppo richiesta, salvo `services` per il campo `services`. Errori comuni (`401`, `403`, `404` fuori gruppo, `409`, `412`, `413`, `415`, `422`, `429`, `503`); corpi fino a 64 KB; chiavi sconosciute `422` `unknown`. Le letture compatte `lookup/customers`, `lookup/suppliers` e `lookup/contact-groups` restano invariate.

### Contatti — `/v1/groups/{groupId}/contacts`

| Route | Permesso | Note |
|---|---|---|
| `GET …/contacts` | `contacts:read` | elenco a cursore, righe compatte |
| `POST …/contacts` | `contacts:write` | `Idempotency-Key`; `201` con `Location` ed `ETag` |
| `GET …/contacts/{contactId}` | `contacts:read` | `ETag` |
| `PATCH …/contacts/{contactId}` | `contacts:write` | `If-Match`; almeno un campo |
| `POST …/contacts/{contactId}/trash` e `…/restore` | `contacts:write` | `If-Match`; `200` con il contatto (senza `warnings`) |
| `POST …/contacts/trash` | `contacts:write` | cestino massivo `{ "ids": [ … ] }` (1–100); `200` `{ data: { results: [ { id, outcome: "trashed" \| "skipped", issue?: "notFound" \| "alreadyTrashed" \| "conflict" } ] } }`, nell'ordine della richiesta, id ripetuti tolti |
| `DELETE …/contacts/{contactId}` | `contacts:write` | solo da cestino, `If-Match`, `204` |
| `POST …/contacts/{contactId}/fidelity-cards/{code}/points-adjustments` | `contacts:write` | rettifica dei punti, `Idempotency-Key` obbligatoria, `200` |

**Elenco.** Query: `limit` 1–100 (50), `cursor`, `sort` (`displayName` predefinito, `lastName`, `companyName`, `email` (la prima e-mail in chiaro della persona, altrimenti dell'azienda), `updatedAt`; anche con `-`; i testi si ordinano come la riga li mostra, senza spazi ai bordi, e un valore nel formato cifrato del legacy vale «assente»: prima in ascendente, ultimo in decrescente), `q`, `kind` (`customers` = `customer: true`, `suppliers` = `supplier: true`, `others` = né cliente né fornitore, `all`; predefinito `all`), `contactGroupId`, `trashed` (`false` predefinito; `true` è la scheda Contatti del Cestino). `q` (fino a 100 caratteri) è letterale (escapato) e senza distinguere le maiuscole: *contenuto* nel nome, nel cognome o nella ragione sociale, **oppure uguale** a `code`, al codice fiscale della persona, alla P.IVA o al codice fiscale dell'azienda, a un codice carta o a una e-mail; con due parole anche nome e cognome nei due ordini. È una scansione limitata da `maxTimeMS` (`503`, mai una risposta vuota). Ogni riga ha solo: `id`, `code`, `customer`, `supplier`, `displayName`, `person` `{ firstName, lastName }`, `company` `{ name, vatNumber }`, `email` e `phone` (il primo della persona, altrimenti dell'azienda), `contactGroupId`, `trashed`, `trashedAt`, `updatedAt`. Mai indirizzi, codici fiscali, note, account né punti.

**Dettaglio** (`GET`, e la risposta di creazione e modifica), con `ETag`:
- **Generale:** `code` (fino a 64, `""` se vuoto), `customer`, `supplier` (entrambi falsi: "Generico"), `contactGroupId` (gruppo di contatti del gruppo o `null`), `priceListId` (listino **attivo** del gruppo o `null`; prevale su quello del gruppo di contatti nel POS), `notes` (fino a 2000 o `null`), `profilingOptOut` (booleano, falso se assente; dal passo ST13b: il contatto è **opposto alla profilazione** e il CRM lo esclude da ogni elenco, scheda, conteggio per persona e compleanno; chiave nuova del documento, che il legacy non conosce e non legge; si scrive con `contacts:write` come ogni altro campo e **non** è mai nelle API pubbliche; la chiave di negozio può solo impostarlo a `true`, vedi "Contatti … per il server di punto vendita").
- **Persona** `person`: `firstName`, `lastName` (fino a 100), `taxCode` (fino a 32, maiuscolo), `birthDate` (`YYYY-MM-DD` valida o `null`), `address` `{ street, postcode, city, countryCode, areaCode }`, `phones` e `emails` (al più 10 ciascuno, nessun duplicato, e-mail in formato valido e minuscole), `discountPercent` (0–100, due decimali, o `null`), `associatedCompanyId` (contatto del gruppo non cestinato **con una ragione sociale**, diverso da sé, o `null`).
- **Azienda** `company`: `name` (fino a 200), `vatNumber`, `taxCode` (fino a 32, maiuscolo), `address`, `phones`, `emails`, `faxes`, `discountPercent`, `supplierPriceLists` `[ { id, name, favorite } ]` (al più 50, `name` 1–100, al più un `favorite`; una voce senza `id` è nuova e riceve dal server un id di 22 caratteri; i listini sono quelli che i prodotti citano in `suppliers[].priceLists`).
- **Fattura elettronica** `eInvoicing`: `transmissionFormat` (`FPR12` predefinito, `FPA12`), `channel` (`CD` predefinito, `PEC`), `recipientCode` (6–7 lettere o cifre, maiuscolo, o `null`), `pec` (e-mail o `null`), `paymentTerms` (`TP01`–`TP03` o `null`), `paymentMethod` (`MP01`–`MP23` o `null`), `taxRegime` (`RF01`, `RF02`, `RF04`–`RF19` o `null`), `administrationReference` (fino a 20 o `null`), `splitPayment`, `requirePurchaseOrderData`.
- **Fidelity** `fidelityCards` `[ { code, points, advanced } ]`: `points` è **sola lettura** (vedi sotto); `advanced` è `null` per una carta semplice, altrimenti la carta avanzata che ha quel codice `{ cardId, cardType: { id, name } \| null, enabled, balance, totalPoints }` (una sola lettura di `fidelity_cards` per risposta; per un codice avanzato `points` resta quello memorizzato nel contatto, che non conta). In scrittura si mandano solo i codici (`{ code }`).
- **Servizi** `services` `[ { productId, duration } ]` (al più 200; `productId` è un prodotto `type: service` non cestinato del gruppo, `duration` `HH:mm` da `00:01` a `23:59`): solo con la funzione `services` del gruppo (altrimenti `422` `services`/`notAllowed` e il campo non compare in lettura).
- **Account** `account` `{ email, phone }` (facoltativi; mai `password` né `tokens`: sono chiavi morte del legacy, mai lette né scritte).
- **Calcolati dal server:** `displayName` (ragione sociale, altrimenti nome e cognome; la regola di `lookup/customers`), `trashed`, `trashedAt`, `createdAt`, `updatedAt`, `warnings`.

**Scrittura.** `POST`: nessun campo è obbligatorio tranne la regola minima **`person.firstName` o `company.name` non vuoto** (`422` `required` su entrambi i campi); `PATCH`: `If-Match`, almeno un campo, gli oggetti `person`, `company`, `eInvoicing`, `account` e gli indirizzi si fondono campo per campo (i campi non inviati restano), le liste (`phones`, `emails`, `faxes`, `supplierPriceLists`, `services`) si mandano intere e sostituiscono, `null` svuota un campo che lo ammette, `fidelityCards` è trattato a parte. Una richiesta che non cambia nulla non scrive e non registra nulla (stessi `ETag` e data). Un riferimento (gruppo di contatti, listino, azienda associata, servizio, paese, provincia) è giudicato **solo quando la richiesta lo cambia**, così uno scomparso non blocca una modifica estranea: `422` con `details` `<campo>` `incorrect` (paese che non esiste, provincia che non è del paese o senza paese: come le aziende). Un contatto nel cestino non si modifica (`409` `trashed`/`incorrect`). Le scritture usano `$set`/`$unset` dei soli campi posseduti e richiedono che ogni campo scritto sia ancora come è stato letto (`409` altrimenti); `fattura_elettronica` e `account` sono posseduti foglia per foglia (se il legacy ha lasciato lì qualcosa che non è un oggetto, il contenitore è sostituito). Chiavi sconosciute o del legacy che il server non possiede (`account.password`, `tokens`, `cGroup`, `associatedCompany`…) non si leggono né si toccano mai. Un testo cifrato del legacy (`<ciphertext>$<iv>`) non si decifra mai: si mostra vuoto.

**Unicità e conflitti `409`.** `account.email` (confrontata **senza distinguere le maiuscole**) e `account.phone` sono **unici nel gruppo** tra i contatti, anche cestinati (come gli indici parziali del legacy; `409` `CONFLICT` con `details` `[ { "field": "account.email" \| "account.phone", "issue": "taken" } ]`; anche quando è un indice del database a rifiutare la scrittura). **Nessuna unicità dei codici carta tra contatti** (decisione dell'utente del 2026-11-25: più contatti, per esempio una famiglia, possono avere la stessa carta): né in creazione, né in modifica, né al ripristino, anche dalla pagina Cestino; restano `422` i codici ripetuti **nello stesso** contatto. Togliere un listino fornitore che un prodotto non cestinato cita in `suppliers[].priceLists` è `409` con `details` `products.<id>`/`referenced` (al più 20). Non esistono altri vincoli: `code`, codice fiscale e P.IVA non sono unici.

**Avvisi di duplicati.** Le risposte di **creazione, modifica e dettaglio** (non quelle di cestino, ripristino ed elenco) hanno `warnings`: `[ { "field": "code" \| "person.taxCode" \| "company.vatNumber" \| "company.taxCode", "issue": "duplicate", "contactIds": [ … ], "others": n } ]` per ogni valore non vuoto che usa anche un altro contatto **non cestinato**: `contactIds` ha al più 5 id e `others` conta gli altri (si guardano al più 100 contatti). Il salvataggio riesce sempre. Senza indice la ricerca è una scansione limitata (`maxTimeMS`, `503`).

**Carte e punti fedeltà (mai sovrascritti).** *(Dal passo K3 un codice **nuovo** non può contenere `|`: `422` `fidelityCards.<i>.code`/`format`; il codice nel percorso della rettifica dei punti si legge com'è salvato.)* *(Dal passo F1 `fidelityCards[]` è `{ code, points, advanced }`, vedi "Carte fedeltà avanzate".)* In `POST` e `PATCH` il client manda i **codici** delle carte, `fidelityCards: [ { "code": "…" } ]` (1–64 caratteri, mai fatto di soli punti: `.` e `..` sono `422` `format`, perché non sono indirizzabili nell'URL della rettifica; al più 20, nessun duplicato; `points` è `422` `unknown`). Il server calcola le differenze rispetto al documento (carte nuove con zero punti, carte tolte per codice); le carte che restano non si toccano e il saldo non viene mai dal client, così un incremento che una vendita fa con `$inc` tra la lettura e il salvataggio non si perde. Le carte si scrivono insieme ai campi in **un solo** `updateOne` a pipeline con la stessa guardia di versione: `fidelities` diventa le carte che il server ha **nell'istante della scrittura** senza i codici tolti, più le nuove con zero punti (i punti non vengono mai dal client). Un elemento si toglie per il codice **come è memorizzato** (una carta legacy `" ABC "` si mostra e si chiede come `ABC`). La **versione** (`ETag`) copre ogni campo posseduto **tranne** i punti: una vendita o una rettifica non la cambiano. Un documento con `fidelities` che non è una lista non si tocca con le carte (`409`). Un testo che il legacy ha memorizzato **cifrato** si mostra come `''` e mandare `''` **non lo sovrascrive** (un valore diverso sì).

### POST /v1/groups/{groupId}/contacts/{contactId}/fidelity-cards/{code}/points-adjustments
- **Permesso:** `contacts:write`; **`Idempotency-Key` obbligatoria** (stessa chiave e stesso corpo: stessa risposta, i punti si aggiungono una volta; stessa chiave con altro corpo: `409` `Idempotency-Key`/`reused`)
- **Body:** `{ "delta": intero ≠ 0 (|delta| ≤ 1.000.000), "reason": "testo fino a 200, facoltativo" }`
- **Risposta:** `200` `{ "data": { "code": "…", "points": n } }` con il saldo dopo. È un solo `$inc` atomico su `fidelities.$[carta].points`; la carta si cerca per il codice come è memorizzato, e l'`arrayFilter` richiede un saldo **numerico** e che il saldo dopo non sia negativo (`points ≥ -delta`). Il contatto (non cestinato) e la versione non cambiano. Evento `contact.pointsAdjusted` (codice carta, `delta`, saldo dopo, motivo).
- **Errori:** `404` se il contatto (non cestinato) o la carta non c'è; `409` `points`/`insufficient` se il saldo andrebbe sotto zero o non è un numero; `409` `code`/`duplicate` se il contatto ha **più carte con lo stesso codice** (ambiguo, nessuna è toccata); `409` `code`/`advancedCard` se il codice è quello di una carta avanzata (`fidelity_cards`: i suoi punti si cambiano con le rettifiche della carta); `422` per un corpo non valido, un `code` di oltre 64 caratteri o l'`Idempotency-Key` mancante.

### Cestino e eliminazione definitiva dei contatti
`POST …/trash` e `…/restore` (`If-Match`) mettono `trash` e `trashDate` (o li tolgono) e aggiornano `updateDate`; già nel cestino (o fuori dal cestino per il ripristino): `409`; versione vecchia: `412`. Il cestino non è mai bloccato dai riferimenti. Il cestino massivo applica la stessa logica a ogni id (nessun `If-Match`, la scrittura controlla atomicamente lo stato) e `conflict` è un contatto cambiato mentre la richiesta girava, distinto da `alreadyTrashed`.

**`DELETE`** (solo da cestino, `If-Match`; `409` se non è nel cestino): definitiva, `204`. I riferimenti si cercano **un tipo alla volta, dal meno costoso, fermandosi al primo tipo trovato**: il `409 CONFLICT` riporta solo quel tipo (`issue: "referenced"`, al massimo 20 riferimenti, anche cestinati). Ordine e nome nel campo (`<tipo>.<id>`): `contactAssociations` (contatti con `associatedCompanyId` uguale), `promotions` (`conditions.customersIds` delle promozioni del gruppo), `products` (`suppliers[].id` e `lastAveragePrice.lastSupplierId`), `warehouseMovements` (`supplierId`), `appointments` (`calendar.customerId`), `tableReservations` (`table_reservation.customerId`), `documents` (`counterpart._id`), `sales` (`customer._id` o `appointment.customerId`). Ogni id si cerca come `ObjectId` **e** come testo esadecimale (i dati vecchi hanno stringhe); le promozioni si leggono come sono memorizzate (un `ObjectId` come esadecimale, un testo senza distinguere le maiuscole). Le ricerche nelle collection del legacy (`sales`, `documents`, `calendar`, `table_reservation`, `warehouse`, lette in sola lettura) **non hanno indice** e il server non ne crea: le otto verifiche di un contatto hanno un **budget complessivo di 10 secondi** (ognuna riceve il tempo rimasto, al più 5 secondi): se una supera il limite o il budget è esaurito, risponde `503` e **l'eliminazione non procede** (si fallisce chiusi). Per proteggere il database c'è un **limite di frequenza dedicato: 60 contatti all'ora per utente** (ogni contatto conta, eliminato da solo o in una chiamata massiva; oltre `429` con `Retry-After`). Nella pagina Cestino `trash/contacts/delete` accetta **al più 10 id** per chiamata (`422` oltre) e `trash/contacts/empty` elabora **al più 10 contatti** per chiamata (`next` come per gli altri generi). Un gruppo con moltissime vendite può quindi non permettere l'eliminazione definitiva finché non c'è un indice (rischio residuo noto, `doc/Technical-Guide.md` §11.34). Se il contatto è cambiato mentre la richiesta girava: `409` senza `details`.

**Registro attività:** `contact.created`, `contact.updated`, `contact.trashed`, `contact.restored`, `contact.deleted`, `contact.pointsAdjusted`. Per i contatti `changes` riporta **solo i nomi dei campi cambiati** (`redacted: true`, mai un valore, né prima né dopo: sono dati personali; l'eliminazione non ha `changes`); il cestino e il ripristino riportano solo `trashed`. I metadati non hanno dati personali (id della risorsa; la rettifica ha codice carta, `delta`, saldo e motivo).

### Gruppi di contatti — `/v1/groups/{groupId}/contact-groups`

Un gruppo di contatti ha `id`, `name` (1–100, obbligatorio, **non unico** come nel legacy), `priceListId` (listino **attivo** del gruppo o `null`), `discountPercent` (0–100, due decimali, o `null`), `createdAt`, `updatedAt` e, **solo nel dettaglio**, `contactsCount` (contatti non cestinati del gruppo, contati fino a 10.000, con `maxTimeMS`). Nessun cestino (come il legacy).

| Route | Permesso | Note |
|---|---|---|
| `GET …/contact-groups` | `contacts:read` | cursore, `limit` 1–100 (50), `q` letterale sul nome, `sort` `name` (predefinito) o `updatedAt`, anche con `-` |
| `POST …/contact-groups` | `contacts:write` | `Idempotency-Key`; `201` con `Location` ed `ETag` |
| `GET …/contact-groups/{contactGroupId}` | `contacts:read` | `ETag` |
| `PATCH …/contact-groups/{contactGroupId}` | `contacts:write` | `If-Match`, almeno un campo; il listino è giudicato solo se cambia |
| `DELETE …/contact-groups/{contactGroupId}` | `contacts:write` | `If-Match`, `204`, definitiva |

`DELETE` è `409` con `details` `contacts.<id>` (contatti con `cGroupId` uguale, **anche cestinati**, cercato come `ObjectId` e come testo) o `promotions.<id>` (`conditions.contactsGroupsIds` delle promozioni), `issue: "referenced"`, al massimo 20, un tipo alla volta; la ricerca dei contatti ha lo stesso limite di tempo (`503`). Registro: `contactGroup.created`, `contactGroup.updated`, `contactGroup.deleted` con i valori (nome, listino, sconto: per i gruppi non sono dati personali).

**Non fatto in questo passo:** il backoffice (K2), la scheda Acquisti e le vendite (V1), import ed export XLSX (K3), le API pubbliche (K4) e le route per la chiave di negozio (K5, sezione dedicata).

## Carte fedeltà avanzate (`/v1`, passo F1)

Le carte **avanzate** del legacy (collection `fidelity_cards` del database del gruppo, con la storia in `fidelity_cards_movements`; mapping in `doc/Data-Model.md`) hanno un tipo (`fidelity/card-types`), uno stato, un credito prepagato e punti per raccolta (`fidelity/points-collections`). Il legame con i clienti è **il codice nel contatto**: un codice di `contacts.fidelities[]` è avanzato se esiste in `fidelity_cards`; le carte **semplici** (codice e punti nel solo contatto) restano com'erano (passo K1). **Più contatti possono avere lo stesso codice** (una famiglia sulla stessa carta). Route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** né a `/public/v1`; permessi `fidelity:read` (letture) e `fidelity:update` (scritture), dal modulo `fidelity` della matrice dentro il tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro); nessuna funzione del gruppo richiesta, nessun perimetro per punto vendita. Errori comuni (`401`, `403`, `404`, `409`, `412`, `413`, `415`, `422`, `429`, `503`); corpi fino a 16 KB.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/fidelity-cards` | `fidelity:read` | elenco a cursore |
| `POST …/fidelity-cards` | `fidelity:update` | `Idempotency-Key`; `201` con `Location` ed `ETag` |
| `GET …/fidelity-cards/{cardId}` | `fidelity:read` | `ETag` |
| `PATCH …/fidelity-cards/{cardId}` | `fidelity:update` | `If-Match`; `cardTypeId` ed `enabled` |
| `POST …/fidelity-cards/{cardId}/adjustments` | `fidelity:update` | `Idempotency-Key` **obbligatoria**; `200` con la carta |
| `GET …/fidelity-cards/{cardId}/movements` | `fidelity:read` | storia, cursore |
| `DELETE …/fidelity-cards/{cardId}` | `fidelity:update` | `If-Match`; solo senza storia; `204` |

**La carta** (`GET`, e la risposta di creazione, modifica e rettifica), con `ETag`: `id`, `code`, `cardTypeId`, `cardType` (`{ id, name, enabled, prepaid, pointsCollect }` dal catalogo del gruppo, `null` se il tipo non c'è più), `enabled`, `balance` (**sola lettura**: il credito memorizzato a 2 decimali, `null` se non è un numero; il client lo mostra solo con `cardType.prepaid`), `points` (**sola lettura**: `[ { collectionId, name, points, active } ]` per ogni chiave di `pointsCollections` che è una raccolta del gruppo; `active` = raccolta abilitata, nel suo periodo `dateFrom`/`dateTo` e non oltre `pointsExpirationDate`, come il POS; le chiavi sconosciute si ignorano e si conservano), `totalPoints` (somma dei punti delle raccolte `active`), `contacts` (`[ { id, displayName } ]`, al più 20) e `contactsCount`: i contatti **non cestinati** che hanno il codice (anche con spazi ai lati nel contatto; si legge fino a 1.000 contatti; mai altri dati del contatto), `createdAt`, `updatedAt`. Letture tolleranti (tipo sparito, valori non numerici, chiavi sconosciute). La **versione** (`ETag`) copre solo `code`, `cardTypeId` e `status`: credito e punti li muovono le vendite e le rettifiche e non la cambiano.

**Elenco.** Query: `limit` 1–100 (50), `cursor`, `sort` (`code` predefinito, `createdAt`, `updatedAt`; anche con `-`; l'ordine è applicato **prima** di tagliare la pagina), `q` (fino a 100 caratteri, letterale e escapato), `cardTypeId`, `enabled`. `q` è **uguale** al codice (senza maiuscole) **oppure** il codice di una carta presente in contatti non cestinati il cui nome, cognome o ragione sociale **contiene** il testo, anche «nome cognome» in qualsiasi ordine come nella ricerca dei contatti; i nomi cifrati del legacy non sono mai confrontati (si esaminano al più 100 contatti; `503` se la ricerca supera `maxTimeMS`). Righe: `id`, `code`, `cardType` (`{ id, name }` o `null`), `enabled`, `balance`, `totalPoints`, `contact` (il primo contatto con il codice o `null`; qui il codice si cerca come è memorizzato), `contactsCount`, `createdAt`.

**`POST`.** Corpo: `code` (1–64, trim, senza caratteri di controllo, **senza `|`** (`422` `code`/`format`: il file XLSX separa i codici con la barra; un codice legacy già salvato con `|` resta raggiungibile dal percorso ma non si reimporta correttamente dal file dei contatti) e non fatto di soli punti), `cardTypeId` (un tipo del gruppo), `enabled` (`true` predefinito), `initialBalance` (> 0, ≤ 1.000.000, 2 decimali, **solo** con un tipo prepagato: altrimenti `422` `initialBalance`/`notAllowed`), `initialPoints` `[ { collectionId, points } ]` (interi 1–1.000.000, al più 20, **solo** se il tipo raccoglie punti e **solo** su raccolte del tipo: `422` `initialPoints.<i>.collectionId`/`notAllowed`, o `incorrect` se la raccolta non esiste), `contactIds` (al più 20, contatti del gruppo non cestinati, `422` `contactIds.<i>`/`incorrect`; aggiunge `{ code, points: 0 }` ai loro `fidelities` con una sola `updateMany` che salta chi ha già il codice e dà al contatto una nuova `updateDate`). Il codice esiste già tra le carte, **senza contare gli spazi ai lati** di quello salvato: `409` `code`/`taken` (verifica prima dell'inserimento e, se l'indice univoco rifiuta la scrittura, lo stesso `409`). Il server crea sul gruppo l'**indice univoco su `code`, identico a quello del legacy** (`{ code: 1 }`, `unique`, nome `code_1`), alla creazione del cliente e, se manca, prima della prima carta scritta (se il gruppo ha già doppioni l'indice non si crea: errore nel log con il gruppo, mai i codici, e resta la verifica applicativa). **`Idempotency-Key` della creazione e della rettifica**: queste due route muovono denaro, quindi una chiave rimasta in corso (richiesta interrotta, esito ignoto, un errore `5xx` o di rete) **non si libera dopo 5 minuti ma resta trattenuta 24 ore**: lo stesso invio risponde `409` `CONFLICT` con `details` `[ { "field": "Idempotency-Key", "issue": "pending" } ]` finché la chiave non scade, e l'operatore verifica prima i movimenti della carta. Un rifiuto che non ha scritto nulla (`4xx`) libera la chiave come per ogni creazione. Tutto ciò che la risposta mostra (contatti con il codice compresi) si legge **prima** della scrittura: dopo il commit non resta nulla che possa fallire. Ogni valore iniziale è un movimento `manually` (uno per il credito, uno per raccolta) con l'operatore. **Atomicità:** carta (con credito e punti già nel documento), movimenti iniziali e collegamenti ai contatti sono **una sola transazione** sul cluster del gruppo: tutto o niente (un errore transitorio fa rieseguire il lavoro, mai due volte lo stesso effetto). Evento `fidelityCard.created` (con il solo numero dei contatti collegati).

**`PATCH`** (`If-Match`): `cardTypeId` (un tipo del gruppo, giudicato solo se cambia: `422` `cardTypeId`/`incorrect`) ed `enabled`; il **codice non cambia mai** (`422` `code`/`notAllowed`, rompe il legame con i contatti e con i movimenti). Una richiesta che non cambia nulla non scrive e non registra nulla. La scrittura richiede che data, tipo e stato siano ancora quelli letti (`409` altrimenti); credito e punti non si toccano. **Cambio verso un tipo non prepagato con credito > 0: `409` `balance`/`notEmpty`** (prima si azzera il credito con una rettifica); il filtro della scrittura lo garantisce in modo atomico (credito assente, zero o negativo al momento della scrittura). Evento `fidelityCard.updated`.

**Rettifiche** (`POST …/adjustments`): `{ "balanceDelta"?: ≠ 0, |x| ≤ 1.000.000, 2 decimali, "pointsDeltas"?: [ { "collectionId", "delta": intero ≠ 0 } ] (1–20, nessuna raccolta due volte), "reason"?: ≤ 200 }`, almeno uno tra `balanceDelta` e `pointsDeltas` (`422` `(body)`/`required`). Il credito solo con un tipo prepagato e i punti solo su raccolte del tipo (`422` `balanceDelta`/`notAllowed`, `pointsDeltas.<i>.collectionId`/`notAllowed`). È **un solo `findOneAndUpdate` con una pipeline**: il credito diventa `$round(credito + delta, 2)` (sempre `Double`), i punti `punti + delta`; il filtro garantisce **saldo e punti mai negativi** (`balance ≥ -delta` e `pointsCollections.<id> ≥ -delta` per un delta negativo, valore finito, o assente per un aumento) e che la carta abbia ancora **il tipo con cui è stata letta**. Un valore non numerico, `NaN`, infinito o una lista non corrisponde mai (`409`, mai `500`). Nessuna corrispondenza: `404` se la carta non c'è, `409` con `details` `balance`/`insufficient` e `points.<collectionId>`/`insufficient` per ciò che non basta (`409` semplice se è cambiato nel frattempo). L'aggiornamento e un movimento `manually` per componente con l'operatore (`userId`) sono **la stessa transazione**: se i movimenti non si scrivono il saldo non cambia. Una carta **disattivata** si rettifica comunque. Con la stessa `Idempotency-Key` e lo stesso corpo la risposta è la stessa e nulla si muove due volte. Non cambia `updateDate` né la versione. Evento `fidelityCard.adjusted` (credito e punti prima e dopo, `reason` nei metadati). **`reason` è testo libero e finisce nel registro: non deve contenere dati personali.**

**Movimenti** (`GET …/movements`): query `limit` 1–100 e `cursor` (nient'altro); i più recenti per primi (`date` decrescente e `_id`); si cercano per `cardId` **oppure** `cardCode` uguale (i movimenti del legacy hanno entrambi). Righe: `id`, `date`, `type` (`manually`, `import`, `sale`, `canceled_sale` o `null`), `balance` e `points` (con segno, `null` se non sono numeri), `collection` (`{ id, name }`, `name` `null` se la raccolta non c'è più, o `null`), `operator` (**cambio di contratto del passo K4**: `{ kind: 'user', id, name }` per un utente, con il nome visualizzato degli utenti del gruppo; `{ kind: 'apiKey', id, name }` per un movimento fatto da una chiave API pubblica, con il nome della chiave letto dalle chiavi del gruppo, anche se revocata; `null` se non c'è, per esempio per le vendite. Prima del K4 l'oggetto non aveva `kind`: il backoffice va adeguato).

**`DELETE`** (`If-Match`): i controlli (contatti, movimenti) e la cancellazione sono **una sola transazione**, e la cancellazione richiede che data, credito e punti siano quelli letti (una rettifica o una vendita arrivata nel frattempo la impedisce: `409`). Solo una carta **senza storia**: `409` `referenced` con `contacts.<id>` (al più 20, i contatti, **anche cestinati**, che hanno il codice) o `movements` (almeno un movimento per `cardId` o `cardCode`), altrimenti `204` (altrimenti si disattiva: credito e punti non si perdono e la storia resta). Le ricerche non hanno indice (`maxTimeMS`, `503`). Evento `fidelityCard.deleted`.

**Cataloghi.** `DELETE` di un **tipo di carta** usato da una carta (`fidelity_cards.cardTypeId`) è `409` `referenced` (`fidelityCards.<id>`, al più 20); `DELETE` di una **raccolta punti** su cui almeno una carta ha punti (`pointsCollections.<id>` > 0) è `409` `referenced` (`fidelityCards.<id>`). Vengono dopo i controlli del documento del gruppo (i tipi che usano la raccolta, `cardTypes.<id>`).

**Contatti.** `fidelityCards[]` del contatto è ora `{ code, points, advanced }` con `advanced` `null` per una carta semplice, altrimenti `{ cardId, cardType: { id, name } | null, enabled, balance, totalPoints }`; **se il chiamante non ha `fidelity:read`** `advanced` resta presente (dice che il codice è di una carta avanzata) ma con `cardId`, `cardType`, `enabled`, `balance` e `totalPoints` tutti `null`; la rettifica dei punti **del contatto** per un codice avanzato è `409` `code`/`advancedCard` (si usano le rettifiche della carta). Nessuna unicità dei codici carta tra contatti (vedi "Contatti e gruppi di contatti").

**Registro attività:** `fidelityCard.created`, `fidelityCard.updated`, `fidelityCard.adjusted`, `fidelityCard.deleted`; nessun dato personale (i contatti solo come conteggio).

**Non fatto in questo passo:** il backoffice (F2), import ed export (K3), le API pubbliche (K4) e per il negozio (K5, sezione dedicata), le regole delle vendite (stato della carta, ricariche, pagamento con credito, annulli) e il riscatto dei premi.

## Contatti: import ed export XLSX (`/v1`, passo K3)

Un file XLSX a **un solo foglio**, `Contatti`, con le **35 colonne e le intestazioni del modello CSV del legacy**, nello stesso ordine. Stessa struttura, stessi limiti di file, stesso rapporto degli errori, stessa neutralizzazione delle formule e stessa idempotenza di "Catalogo: import ed export XLSX" (C6; decisione 7 di `doc/Tasks.md` §9-novies.2). Permessi **`contacts:export`** (modello ed esportazione, dal flag `contacts.r`) e **`contacts:import`** (importazione, da `contacts.w`), **solo nel tetto di PSA, D e SA**: CA, PA ed E ricevono `403` su ogni route, anche con la matrice piena; `group: true`; **non aperte alla chiave di negozio** (`403`). Errori comuni: `401`, `403 FORBIDDEN`, `404` (gruppo non raggiungibile), `429 RATE_LIMITED`. Sono **dati personali**: l'esportazione è un'operazione di massa e ha un limite di frequenza dedicato; il registro non contiene mai un dato del file.

### GET /v1/groups/{groupId}/contacts-export/template
Il modello: il foglio `Contatti` con la sola intestazione. `200`, `Content-Type` XLSX, `Content-Disposition: attachment; filename="contacts-model.xlsx"`, `Cache-Control: no-store`.

### GET /v1/groups/{groupId}/contacts-export?references=ids|names
Tutti i contatti **non cestinati** del gruppo, ordinati per nome visualizzato (ragione sociale, altrimenti nome e cognome). `Content-Disposition: attachment; filename="contacts_AAAA-MM-GG.xlsx"`.
- `references` (predefinito `ids`; altro valore o parametro sconosciuto `422`): vale per `LISTINO (ID / NOME)`; un listino non più esistente resta l'id.
- Un solo telefono, una sola e-mail e un solo fax per colonna (il **primo** della lista). `NASCITA` come `AAAA/MM/GG`. Le righe si leggono a pagine da 1000. `FIDELITY`: i **soli codici** delle carte (semplici e avanzate) separati da ` | `, **mai i punti** (non si reimportano). `CANCELLAZIONE (X)` sempre vuota. Un testo che un foglio di calcolo leggerebbe come formula è preceduto da un apostrofo (come in C6; l'importazione lo toglie).
- Tetto: più di **20 000** contatti → `413` prima del primo byte. Un'esportazione alla volta per utente (`429`), **5 all'ora** per utente (bucket `contacts-export:user`, decisione dell'utente: sono dati personali), streaming con limite di 5 minuti.
- Registro: `contacts.exported` con `references` e `contacts` (il numero di righe), esito `success` o `failure` (client che se ne va).

### POST /v1/groups/{groupId}/contacts-import[?dryRun=true]
`multipart/form-data` con **un solo file** nel campo `file`; `Idempotency-Key` obbligatoria; limiti del file, `415`/`413`/`422` dell'upload, `dryRun`, risposta `422` con l'elenco dei problemi e transazione **tutto o niente** (15 secondi, `413` oltre) **come in C6**. Differenze:
- Frequenza per utente: **6 all'ora** le importazioni reali (`contacts-import:user`), **20** le verifiche (`contacts-import-dry-run:user`).
- Blocco per gruppo `CONTACTS_LOCK:<groupId>` in `common.settings` (stesso meccanismo del catalogo, **blocco proprio**: non attende il catalogo né le carte); con un'altra importazione dei contatti in corso `409` `CONFLICT` (`details: [{ field: "group", issue: "busy" }]`).
- Limiti: **1000 righe dati** (`422` `file`/`tooMany`), al più 40 colonne; foglio mancante o senza righe sotto l'intestazione (anche il modello vuoto) `422` `file`/`incorrect`. Le righe senza nulla dentro sono ignorate.
- **Le scritture passano dallo stesso service dei contatti** delle route (`create`, `update` con la versione letta, `trash`): ogni regola e ogni `422`/`409` di quelle route diventa un problema di riga (`invalid`, `conflict`… con `campo: motivo`), compresi paese e provincia, gruppo e listino esistenti, nome o ragione sociale obbligatori, account univoci.
- **Successo `200`:** `{ "data": { "dryRun": false, "sheets": { "contacts": { "inserted": 2, "updated": 1, "removed": 0, "unchanged": 4 } } } }` (documenti realmente scritti; `removed` = contatti mandati nel cestino).
- **File con problemi `422`:** stessa forma di C6 (`error.rows[]` con `sheet: "Contatti"`, `row`, `column`, `code`, `message`; `details[].field` = `Contatti!riga!colonna`; `errorCount`, `moreErrors`; al più 200 elencati, 1000 contati).
- Registro: i service scrivono le loro voci (`contact.created|updated|trashed`, solo nomi di campo) **dopo il commit** con lo stesso `requestId`, seguite da `contacts.imported` (conteggi, `dryRun`, `reason` chiuso in caso di insuccesso: `file`, `rows` con `errors`, `tooSlow`, `error`, `busy`); nulla su rollback e in `dryRun` (solo il riepilogo).

### Colonne
Le 35 colonne, **nell'ordine del modello**. Riconoscimento per intestazione (senza maiuscole, spazi ripetuti e spazi attorno a `/`, `:`, `|` e prima di `)` ignorati), mai per posizione; un'intestazione vuota è ignorata (e la colonna); sconosciuta o ripetuta è un problema del foglio (`unknownColumn`, `duplicateColumn`) e le righe non si leggono. **Una colonna assente non modifica il dato; una presente lo aggiorna, cella vuota inclusa.**

**Intestazioni ripetute (blocco persona e blocco azienda).** Nel CSV del legacy 9 intestazioni compaiono due volte (`CF`, `INDIRIZZO`, `CAP`, `CITTA`, `PROVINCIA (RM)`, `NAZIONE (IT)`, `TELEFONO`, `EMAIL`, `SCONTO %`). Il modello e l'esportazione le ripetono **identiche** e l'importazione le distingue **per posizione rispetto a `NOME AZIENDA`**: un'intestazione ripetuta a sinistra di `NOME AZIENDA` è della persona, a destra è dell'azienda; così un file del legacy convertito in XLSX si legge com'è. Se il file non ha la colonna `NOME AZIENDA`, il secondo `CF` (o `TELEFONO`, …) è `duplicateColumn` (nessuna ipotesi). Le intestazioni non ripetute sono uniche.

| Colonna (posizione) | Regola |
|---|---|
| `ID` (1) | vuoto = nuovo contatto; 24 esadecimali (anche maiuscoli) = modifica **solo per id**; altrimenti `invalidId`; due volte nel foglio `duplicateId`; inesistente o di un altro gruppo `notFound`; nel cestino `trashed` |
| `CODICE` (2) | codice libero del contatto (fino a 64) |
| `LISTINO (ID / NOME)` (3) | **prima l'id, poi il nome esatto** del listino; vuoto toglie il listino; nessuna corrispondenza `notFoundReference`, nome di due listini `ambiguousName`, listino spento `invalid` |
| `CLIENTE (X)`, `FORNITORE (X)` (4, 5) | `X` (qualunque maiuscola) = sì, **vuoto = no**; altro testo `invalidValue` |
| `NOME`, `COGNOME`, `CF`, `INDIRIZZO`, `CAP`, `CITTA` (6–8, 10–12) | testi della persona (il CF in maiuscolo); un contatto deve avere nome o ragione sociale (`invalid`, `person.firstName: required`, su `NOME` e `NOME AZIENDA`) |
| `NASCITA (AAAA/MM/GG)` (9) | `AAAA/MM/GG` o `AAAA-MM-GG`; accetta anche il **numero seriale** che un foglio di calcolo ricava dal testo di un file legacy convertito (5–7 cifre, dal 1927); vuoto toglie la data; altro `invalidValue`; data inesistente `invalid` |
| `PROVINCIA (RM)`, `NAZIONE (IT)` (13, 14) | sigla (messa in maiuscolo); regole delle route: la nazione deve esistere, la provincia deve essere una della nazione, una provincia senza nazione è `invalid`; vuoto = nessuna |
| `TELEFONO`, `EMAIL`, `FAX` (15, 16, 28 e i doppioni dell'azienda 26, 27) | **un valore per colonna**: in aggiornamento **sostituisce il primo elemento** della lista e conserva gli altri (un valore già presente tra gli altri sale in prima posizione; cella vuota toglie il primo); in creazione è l'unico. E-mail non valida `invalid` |
| `SCONTO %` (17, 29) | percentuale 0–100 con punto o virgola e al più 2 decimali (`10,5`); vuoto = nessuno; testo non numerico `invalidValue`, fuori campo `invalid` |
| `NOME AZIENDA`, `PIVA`, `CF` (azienda), `INDIRIZZO`, `CAP`, `CITTA`, `PROVINCIA (RM)`, `NAZIONE (IT)`, `TELEFONO`, `EMAIL`, `FAX`, `SCONTO %` (18–29) | blocco azienda, stesse regole (P.IVA e CF in maiuscolo) |
| `FIDELITY` (30) | codici delle carte separati da `|`; accetta il formato legacy `codice:punti` **ignorando i punti**, ma un token che è **per intero** un codice già del contatto o di una carta avanzata del gruppo (`AB:12`) si prende com'è, e solo gli altri perdono un finale `:cifre`; un codice legacy con `|` non si può scrivere nella cella; è l'insieme dei codici del contatto, **semplici e avanzati** insieme (le aggiunte partono da 0 punti, le rimozioni tolgono solo quel codice, i punti delle carte che restano non si toccano: stessa scrittura atomica di K1); vuoto = nessun codice; più di 20 o un codice non valido `invalid` |
| `TRASMISSIONE (FPR12 / FPA12)`, `IDENTIFICATIVO (CD / PEC)` (31, 32) | solo i valori indicati (senza maiuscole); **cella vuota = nessuna modifica** (sono sempre valorizzati); altro `invalidValue` |
| `CODICE DESTINATARIO`, `PEC` (33, 34) | regole delle route (codice destinatario di 6 o 7 lettere maiuscole o cifre, PEC valida); vuoto li toglie |
| `CANCELLAZIONE (X)` (35) | con `ID` e `X`: il contatto va **nel cestino**, mai eliminato (ignora le altre celle della riga); `X` senza `ID` `deleteWithoutId`; altro testo `invalidValue` |

Non hanno colonna e non si toccano: gruppo di contatti, note, account, servizi, listini fornitore. **Codici di errore di riga** (stabili): `unknownColumn`, `duplicateColumn`, `invalidId`, `duplicateId`, `notFound`, `trashed`, `deleteWithoutId`, `required`, `invalidValue`, `notFoundReference`, `ambiguousName`, `invalid` (un campo rifiutato dal service: nel testo `campo: motivo`), `forbidden`, `conflict`. Come in C6 il testo è fisso e del file non si riporta mai altro che l'intestazione della colonna.

## Carte fedeltà avanzate: import ed export XLSX (`/v1`, passo K3)

Un file XLSX a **un solo foglio**, `Carte`. Stessa struttura, limiti, rapporto degli errori e idempotenza di "Catalogo: import ed export XLSX" (C6). Permessi **`fidelityCards:export`** (modello ed esportazione, dal flag `fidelity.r`) e **`fidelityCards:import`** (importazione, da `fidelity.w`), **solo nel tetto di PSA, D e SA**: CA, PA ed E `403` anche con la matrice piena; `group: true`; **non aperte alla chiave di negozio** (`403`). Errori comuni: `401`, `403`, `404`, `429`.

### GET /v1/groups/{groupId}/fidelity-cards-export/template
Il modello: il foglio `Carte` con la sola intestazione, `Content-Disposition: attachment; filename="fidelity-cards-model.xlsx"`.

### GET /v1/groups/{groupId}/fidelity-cards-export?references=ids|names
**Tutte** le carte del gruppo, attive e disattivate, ordinate per codice; `filename="fidelity-cards_AAAA-MM-GG.xlsx"`. `references` vale per il tipo e per le raccolte di `PUNTI` (un nome che contiene `:` o `|` resta l'id, per poterlo rileggere). Tetto **20 000** carte (`413`), 30 all'ora (`fidelity-cards-export:user`), registro `fidelityCards.exported` (`references`, `cards`).

### POST /v1/groups/{groupId}/fidelity-cards-import[?dryRun=true]
Come l'importazione dei contatti, con: bucket `fidelity-cards-import:user` (6 all'ora) e `fidelity-cards-import-dry-run:user` (20), blocco `CARDS_LOCK:<groupId>` (proprio), 1000 righe, risposta `{ "data": { "dryRun": false, "sheets": { "cards": { "inserted": 3, "updated": 1, "removed": 0, "unchanged": 5 } } } }` (`removed` è sempre 0: le carte non si eliminano dal file) e registro `fidelityCards.imported`. Le scritture passano dallo **stesso service delle carte** (`create`, `update`), dentro la transazione dell'importazione (nessuna transazione annidata); l'indice univoco sul codice è creato prima.

### Colonne
Intestazioni (riconosciute senza spazi attorno a `/`, `:`, `|`, quindi anche il testo legacy `TIPO (ID/NOME)` e `PUNTI (ID/NOME : VALORE | ID/NOME : VALORE)`): `CODICE`, `TIPO (ID / NOME)`, `SALDO`, `PUNTI (ID / NOME : VALORE | ID / NOME : VALORE)`, `STATO (X = ATTIVA)`. **Il codice è la chiave.** Un foglio senza la colonna `CODICE` è un problema del foglio (`required`, `row: null`).

| Colonna | Codice nuovo (crea la carta) | Codice esistente (solo tipo e stato) |
|---|---|---|
| `CODICE` | obbligatorio (`required`), fino a 64 caratteri senza caratteri di controllo né `|` (`invalid`); ripetuto nel foglio `duplicateCode`. Il codice si confronta **senza gli spazi ai lati** di quello salvato (`" ABC "` è la carta `ABC`, mai una nuova; l'esportazione scrive il codice ripulito); più carte che corrispondono: `conflict` sulla colonna | idem |
| `TIPO (ID / NOME)` | **obbligatorio** (`required`); id o nome esatto del tipo di carta (`notFoundReference`, `ambiguousName`) | vuoto = nessuna modifica; diverso = cambio di tipo (come la `PATCH`: verso un tipo non prepagato con credito > 0 `conflict`, `balance: notEmpty`, sulla colonna `SALDO`) |
| `SALDO` | credito iniziale (punto o virgola, al più 2 decimali); solo se il tipo è prepagato (`invalid`, `initialBalance: notAllowed`); vuoto o 0 = nessun credito. È un movimento di tipo **`import`** | **vuoto o uguale** al credito attuale, altrimenti `balanceChange` ("usa le rettifiche"); non si scrive mai |
| `PUNTI` | punti iniziali `raccolta : valore \| raccolta : valore` (raccolta per id o nome; valore intero; `0` ignorato); solo raccolte del tipo (`invalid`, `initialPoints.N.collectionId: notAllowed`); raccolta sconosciuta `notFoundReference`, ripetuta o formato errato `invalidValue`. Ognuno è un movimento **`import`** | **vuoti o uguali** ai punti attuali delle raccolte elencate (una raccolta senza punti vale 0), altrimenti `pointsChange`; non si scrivono mai |
| `STATO (X = ATTIVA)` | `X` = attiva, **vuoto = disattivata**; **colonna assente = attiva** | colonna assente = nessuna modifica; presente: `X` attiva, vuoto disattiva; altro testo `invalidValue` |

Nessun collegamento ai contatti dall'importazione delle carte (il legame si fa dal file dei contatti o dalla scheda del contatto). I movimenti `import` hanno `userId` = chi importa, `cardId`, `cardCode`, `date`, `balance` e `points` con segno e `pointsCollectionId` (`null` per il credito), come quelli `manually`. **Codici di errore di riga** (stabili): `unknownColumn`, `duplicateColumn`, `required`, `invalidValue`, `notFoundReference`, `ambiguousName`, `duplicateCode`, `balanceChange`, `pointsChange`, `invalid`, `forbidden`, `conflict`.

## Documenti del gruppo (`/v1`, passo DOC1)

Lettura dei documenti del gruppo (collection `documents` del database del gruppo, scritta dal legacy: il nuovo backend **non scrive mai**). Route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** né a `/public/v1`; permesso **`documents:read`** (flag `documents.r` del modulo Documenti, dentro il tetto di PSA, D, SA, CA e PA; PSA e D con un gruppo di lavoro). I ruoli sono quelli di `sales:read`: il perimetro è deciso dal server (SA, D e PSA tutto il gruppo; CA solo le **sue aziende**, per `companyId`; PA solo i **suoi punti vendita**, per `placeId`) e si combina con i filtri, che possono solo restringerlo (filtro fuori perimetro: elenco vuoto; dettaglio, XML e zip fuori perimetro: `404`).

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/documents` | `documents:read` | elenco a cursore, dal più recente; `type` obbligatorio |
| `GET /v1/groups/{groupId}/documents/{documentId}` | `documents:read` | dettaglio con righe, totali, collegamenti e anomalie dell'XML; `ETag` debole |
| `GET /v1/groups/{groupId}/documents/{documentId}/xml` | `documents:read` | fattura elettronica (solo `invoice` e `credit-note`), `application/xml` |
| `GET /v1/groups/{groupId}/documents.zip?ids=` | `documents:read` | XML di 1-100 documenti in un archivio zip |
| `GET /v1/groups/{groupId}/documents.csv` | `documents:read` | esportazione CSV, un rigo per documento e uno per prodotto |
| `GET /v1/groups/{groupId}/documents.xlsx` | `documents:read` | la stessa tabella del CSV in un foglio XLSX (importi e quantità come numeri) |

**Ordinamento dell'elenco** (`sort`, solo `GET …/documents`; il CSV ha sempre l'ordine per data): `date` (predefinito `-date`, dal più recente), `number` (numero del documento) e `total` (importo), ciascuno anche con `-` per il decrescente; ogni altro valore, un `sort` ripetuto o uno vuoto è `422`. Il cursore porta il `sort` per cui è stato emesso: usato con un altro `sort` (anche l'inverso) è `422` `cursor`/`format`. `date` si legge dall'indice `type, date, _id` (al contrario per l'ascendente); `number` e `total` si calcolano nel database sull'insieme che i filtri già limitano (tipo e periodo di al più un anno, o il cliente), con il limite di 5 s (`503` oltre: restringere il periodo), al più 50 000 documenti (`422 sort tooMany`) e il limite `computed-sort:user` (vedi «Liste»). Un documento senza il valore (un numero di fattura passiva, che è un testo, o un totale mancante) conta come senza valore: viene prima in ascendente e ultimo in decrescente, a parità per `_id`.

**Tipi** (`type`, obbligatorio nell'elenco e nel CSV): `invoice`, `credit-note`, `delivery`, `estimate`, `customer-order`, `order`.

**Filtri** (elenco e CSV; tutti facoltativi salvo `type`; ogni altro parametro, un valore ripetuto, un operatore come `companyId[$ne]` o un tipo sbagliato è `422`):

| Parametro | Valori | Significato |
|---|---|---|
| `companyId`, `placeId`, `userId`, `contactId` | id | azienda, punto vendita, operatore, cliente (dentro il perimetro) |
| `q` | testo, 1-100 caratteri | ricerca nel nome del cliente |
| `prefixSuffix`, `number` | testo (al più 20) / intero | sezionale e numero |
| `totalMin`, `totalMax` | importo con al più 2 decimali | intervallo del totale |
| `from`, `to` | data ISO | periodo; obbligatorio (al più un anno) senza `contactId`, come per le vendite |
| `documentType` | `TD01`...`TD29` | solo `invoice`: tipo di documento elettronico |
| `sendStatus` | `notQueued`, `queued`, `takingCharge`, `sent`, `processingError`, `rejected`, `delivered`, `notDelivered`, `deliveryImpossible`, `accepted`, `refused`, `effectiveDate` | solo `invoice` e `credit-note`: stato di invio |
| `sendState` | `error` | solo `invoice` e `credit-note`: invii falliti (stati di errore e errori della coda; oltre 2000 id `413`) |
| `invoiced` | `true`, `false` | solo `delivery`, `estimate` e `proforma`: già fatturato |
| `orderStatus` | 1-12 | solo `customer-order`: stato dell'ordine |
| `hasCreditNote` | `true` | solo `invoice`: ha almeno una nota di credito (`toDocumentId`) |

Un filtro non ammesso per il `type` è `422` (`notAllowed`).

**Esportazione `documents.csv` e `documents.xlsx`.** Permesso `documents:read`, **stessa query dell'elenco** (`type` obbligatorio, stessi filtri) **senza** `limit` e `cursor` (`422`); il perimetro del ruolo è lo stesso dell'elenco. Le due route sono gemelle: **una sola tabella** (21 colonne: `ID`, `DATA`, `ORA`, `AZIENDA`, `PUNTO VENDITA`, `UTENTE`, `TIPO`, `NUMERO`, `CLIENTE`, `IMPONIBILE`, `TASSE`, `SCONTO`, `TOTALE`, una colonna vuota, `ID PRODOTTO`, `QUANTITÀ`, `NOME`, `PREZZO UNITARIO`, `PREZZO x QT`, `SCONTO %`, `CATEGORIE`; un rigo per documento e uno per ogni suo prodotto) in due formati. `documents.csv`: `200` `text/csv; charset=utf-8` con BOM, separatore `;`, CRLF, `Content-Disposition: attachment; filename="documents_<data>.csv"`. `documents.xlsx`: `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `filename="documents_<data>.xlsx"`, un solo foglio `Documenti` con intestazioni in grassetto e bloccate; gli importi (`IMPONIBILE`, `TASSE`, `SCONTO`, `TOTALE`, `PREZZO UNITARIO`, `PREZZO x QT`, `SCONTO %`) e la `QUANTITÀ` sono **numeri**, i testi (data, ora, numero, nomi) sono testo e un testo che un foglio leggerebbe come formula ha un apice davanti. Entrambe: `Cache-Control: no-store`, in streaming, al più **20 000 documenti** (oltre, `413 PAYLOAD_TOO_LARGE` prima del primo byte), bucket `documents-export:user` (`429` con `Retry-After`) e **un solo export per volta per utente, tra CSV, XLSX e archivio ZIP insieme** (`429 RATE_LIMITED`). Errori: `401`, `403`, `404` (gruppo fuori perimetro), `413`, `422`, `429`, `503`.

**Elenco.** `limit` 1-100 (default 20), `cursor` opaco (`meta.nextCursor`, stesso schema delle vendite). Ogni elemento: `id`, `type`, `number`, `prefixSuffix`, `displayNumber`, `date`, `documentType`, `company { id, name }`, `placeId`, `operator { id, name } | null`, `customer { id, displayName } | null`, `taxable`, `tax`, `total`, `sendStatus` e `flags { hasCreditNote, invoiced, orderStatus, downloaded, movementCreated, queueError }` (i flag non pertinenti al tipo sono `null`). Risposta rivalidabile (`ETag`).

**Dettaglio.** (Dal passo DOC4c anche `actions { resend, edit, manual }` per i documenti fiscali, dal passo DOC8a anche `logistaExport` e `stockLoad` (per l'ordine fornitore: vedi "Azioni dell'ordine a fornitore"), `null` per gli altri tipi: vedi "Invio di nuovo e gestione manuale di una fattura".) Come l'elemento dell'elenco (con `company` completa, `counterpart`) più: `lines` (al più le prime righe, `linesTruncated`), `totals`, `xml { paymentConditions, payments, transport, purchaseOrders, splitPayment, buildable, issues }` (`issues` solo per fatture e note di credito: `[ { field, code, severity, message } ]`, al più 200, mai il valore trovato), `note`, `links { fromDocument, creditNotes, saleId }` (al più 20 note di credito), con `saleId` pari all'id della vendita collegata solo se questa è fiscale oppure la modalità UM è attiva sulla sessione, altrimenti `null` (come per una vendita inesistente: il dettaglio non rivela l'esistenza di una vendita non fiscale; l'`ETag` è calcolato sul corpo e quindi differisce tra le due situazioni) e `send { status, progressive, lastError } | null`. Documento inesistente, di un altro tipo non leggibile o fuori perimetro: `404`; id non valido: `422`.

**Dettaglio e modifica (passo DOC8c).** Il dettaglio di un documento che si può modificare contiene tutto ciò che il corpo del `PUT` accetta, così l'editor lo riapre senza perdere dati. In più rispetto a sopra:
- ogni riga di `lines[]`: `generic` (`true` se il prodotto è **generico nel catalogo ora**: solo allora la descrizione si rimanda in `name` della riga; per ogni altro prodotto `name` nel corpo è `422 notAllowed`), `taxId` (id dell'aliquota di una riga libera, `null` per una riga di prodotto) e `timestampId` (l'identificativo dato alla riga, `null` se non ne ha);
- `xml.transport.body`: il trasporto **nella stessa forma del corpo** (`transport` del `PUT`: `carrier { countryCode, vatNumber, taxCode, companyName, firstName, lastName, title, eori, licenseNumber }`, `means`, `reason`, `packages`, `description`, `weightUnit`, `grossWeight`, `netWeight`, `pickupAt`, `startDate`, `deliveryTerms`, `deliveryAddress { street, streetNumber, postcode, city, province, country }`, `deliveredAt`); un campo non compilato non c'è; `null` se non c'è nulla. `xml.transport.carrier` resta il nome da mostrare;
- `credit { lines: [ { index, qt } ], loadStock } | null`: per una nota di credito fatta qui, le righe della fattura che ha stornato (`index` è la posizione nel dettaglio della fattura, `qt` la quantità, come `creditLines` del corpo) e se la merce è tornata a magazzino (`loadStock`); `null` per ogni altro documento e per una nota di credito del legacy, che non conserva ciò che ha stornato;
- `edit { customerType, priceListId, storageId, warehouseRuleId, useLoadMeasureUnit }`: le altre scelte del corpo (`private`/`company` o `null`; il listino dei prezzi delle righe; il magazzino e la regola di movimento, solo per bolla, ordine a fornitore, fattura e nota di credito; per una fattura la regola è quella della sua vendita, data solo se il dettaglio può nominare la vendita come `links.saleId`; `useLoadMeasureUnit` solo per l'ordine a fornitore). Ogni valore assente è `null`.
Il corpo del `PUT` si ricava dal dettaglio campo per campo: `company.id` → `companyId`, `counterpart.id` → `contactId`, `note` → `notes`, `totals.adjustmentType`/`discountPercentage` → `discountPercentage` o `surchargePercentage`, `links.fromDocument.id` (e `links.gathered`) → `fromDocumentId`/`deliveryIds`/`saleIds`, `xml.paymentConditions`/`payments` → `payments`, `xml.purchaseOrders[0]` → `purchaseOrder`, `xml.splitPayment`, `documentType`, `flags.orderStatus` → `orderStatus`.

**XML.** `Content-Type: application/xml; charset=utf-8`, `Content-Disposition: attachment` con il nome `<cedente>_<progressivo>.xml`, `X-Xml-Issues: errors=N;warnings=M`, `Cache-Control: no-store`. È **un'anteprima** dell'XML che l'invio costruirebbe oggi (trasmittente Aruba): il file inviato è costruito dal worker. Anche con errori di validazione l'XML è restituito (l'invio no) e gli errori sono nell'intestazione e nel dettaglio. Se mancano o sono non validi dati senza i quali l'XML non si può costruire: `422` con `details` per campo (`required`, `format`, `notAllowed`). Tipo non fiscale: `404`.

**Zip.** `ids=<id>,<id>,...` (1-100 id esadecimali, i ripetuti contano una volta; altrimenti `422`). `application/zip`, un file XML per documento fiscale visibile più un file di riepilogo con l'esito di ogni id (`non disponibile`, uguale per inesistente, non fiscale, di un altro gruppo o fuori perimetro; `XML non costruibile` con i campi; il nome del file incluso con le anomalie, mai i valori). `404` se nessun id è un documento fiscale leggibile; `413` oltre 20.000.000 byte di XML. Nomi uguali sono distinti con l'id. Il corpo non è compresso dal middleware (compressione già nell'archivio). L'archivio è costruito in memoria: come il CSV, un solo export (zip o CSV) alla volta per utente nel processo (`429` altrimenti).

**CSV.** Stessi filtri dell'elenco, senza `limit` e `cursor`; `text/csv; charset=utf-8` con BOM, separatore `;`, rigo di intestazione e, per ogni documento, un rigo con i dati del documento seguito da un rigo per ogni prodotto (colonne del file legacy: `ID`, `DATA`, `ORA`, `AZIENDA`, `PUNTO VENDITA`, `UTENTE`, `TIPO`, `NUMERO`, `CLIENTE`, `IMPONIBILE`, `TASSE`, `SCONTO`, `TOTALE`, una colonna vuota, poi `ID PRODOTTO`, `QUANTITÀ`, `NOME`, `PREZZO UNITARIO`, `PREZZO x QT`, `SCONTO %`, `CATEGORIE`). Nome `documents_<data>.csv`. Ogni cella di testo è protetta dall'iniezione di formule (apostrofo iniziale) e, se serve, tra virgolette; gli importi sono numeri con la virgola. Si scrive a blocchi (200 documenti), senza caricare tutto in memoria. Al più **20.000 documenti** (`413` oltre, prima del primo byte); un solo export (CSV o zip) alla volta per utente nel processo (`429` altrimenti) e un tempo massimo come gli altri export.

**Limiti di frequenza.** Elenco e dettaglio: quelli di lettura dei gruppi. CSV e zip condividono la regola `documentsExportPerUser` (default 5 al minuto per utente, `RATE_LIMIT_DOCUMENTS_EXPORT_PER_USER`): `429` con `Retry-After`.

**Errori.** `401`, `403` (permesso o gruppo), `404` (fuori perimetro o inesistente: indistinguibili), `413`, `422` (`details` per campo), `429`, `503` (lettura oltre il tempo massimo, anche sulla coda degli invii).

## Anteprima di un documento (`/v1`, passo DOC3a)

Calcola un documento scritto a mano **senza salvarlo**: righe, prezzi, riepilogo per aliquota, totali, numero previsto e copie di azienda e cliente. Non scrive nulla (nessun numero consumato). Prima parte della scrittura dei documenti (DOC3); la creazione è il passo DOC3b (sezione successiva). Tipi: `delivery` (DDT), `estimate`, `proforma`, `customer-order`, `order` e, dal passo DOC4a, `invoice` (vedi "Fattura fatta a mano").

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/documents/preview` | `documents:write` | corpo JSON fino a 256 KB; risposta `200` con `{ data }`, `Cache-Control: no-store` |

Route di gruppo sulla sola `/v1` (`kind: 'user'`, `group: true`), **non aperta alla chiave di negozio** né a `/public/v1`. `documents:write` viene da `documents.w` (dentro il tetto di PSA, D, SA, CA e PA; `E` no): chi ha solo `documents.r` riceve `403`. Limite di frequenza `documentsPreviewPerUser` (default 60 al minuto per utente, `RATE_LIMIT_DOCUMENTS_PREVIEW_PER_USER`): `429` con `Retry-After`.

**Corpo.** Elenco chiuso di campi (un campo sconosciuto, un operatore o un blocco non ammesso per il tipo è `422`):

| Campo | Tipo | Note |
|---|---|---|
| `type` | testo | `delivery`, `estimate`, `proforma`, `customer-order`, `order`, `invoice` (DOC4a) |
| `companyId`, `placeId` | id | azienda e punto vendita del documento; il punto vendita deve essere dell'azienda |
| `date` | data o istante ISO | tra gli anni 2000 e 2100; determina l'anno del numero |
| `contactId` | id | cliente (fornitore per l'ordine fornitore); **obbligatorio per `delivery` e `invoice`** |
| `customerType` | `private`, `company` | se assente si ricava dal cliente |
| `priceListId` | testo | listino dei prezzi dei prodotti (abilitato); se assente quello del cliente, poi il predefinito del gruppo |
| `prefixSuffix` | testo | uno dei sezionali dell'azienda; se assente quello del punto vendita, delle casse o nessuno |
| `lines` | elenco 1-500 | vedi sotto |
| `discountPercentage`, `surchargePercentage` | 0-100, 2 decimali | sconto o maggiorazione sull'intero documento; **mutuamente esclusivi** |
| `notes` | testo fino a 200 | senza caratteri di controllo |
| `transport` | oggetto | solo `delivery` e `invoice` (`DatiTrasporto`): `carrier { countryCode, vatNumber, taxCode, companyName, firstName, lastName, title, eori, licenseNumber }` (paese e partita IVA insieme), `means`, `reason`, `packages`, `description`, `weightUnit`, `grossWeight`, `netWeight`, `pickupAt`, `startDate`, `deliveryTerms` (3 lettere maiuscole), `deliveryAddress { street, streetNumber, postcode, city, province, country }`, `deliveredAt` |
| `payments` | oggetto | solo `estimate`, `proforma`, `customer-order` e `invoice`: `conditions` (`TP01`-`TP03`), `details[]` (fino a 20) `{ method (MP01-MP23), dueDate, amount, iban }`; l'IBAN deve essere di **una banca dell'azienda**, gli altri dati bancari e il beneficiario sono quelli dell'azienda |
| `purchaseOrder` | oggetto | solo `proforma` e `invoice`: `reference` (obbligatorio, 20), `date`, `cup`, `cig` |
| `orderStatus` | intero 1-12 | solo `customer-order` |
| `useLoadMeasureUnit` | booleano | solo `order`: ogni riga di prodotto riporta anche la quantità nell'unità di carico |
| `storageId`, `warehouseRuleId` | id, testo | solo `delivery`, `order` e `invoice` (accettati; verificati dalla creazione) |
| `documentType` | testo | solo `invoice`: tipo documento della fattura elettronica (`TD01` se assente; `TD24`, la fattura differita, è rifiutata fino al passo DOC4b) |
| `splitPayment` | booleano | solo `invoice`: scissione dei pagamenti (vedi "Fattura fatta a mano") |

**Righe.** `{ productId?, timestampId?, qt, name?, net?, gross?, discount?, taxId? }`. Con `productId` è un prodotto del catalogo del gruppo (non cestinato): prezzo, aliquota e natura vengono dal listino per la quantità dell'intero documento; `net` o `gross` (mai entrambi) sostituiscono il prezzo; `discount` (0-100, 4 decimali) sostituisce lo sconto del listino; `name` solo per un prodotto `generic`; `taxId` non ammesso. Senza `productId` è una riga libera: `name`, `net` o `gross` e `taxId` (un'aliquota del gruppo, da cui vengono aliquota e natura) sono obbligatori. `qt` > 0, fino a 1.000.000 con 6 decimali; prezzi fino a 1.000.000 con 8 decimali.

**Risposta** (`data`): `type`, `date`, `customerType` (`private`, `company` o `null`), `priceListId` (`null` se il gruppo non ha listini), `lines[]` (`index`, `productId`, `timestampId`, `code`, `name`, `quantity`, `requestedQuantity`, `loadQuantity`, `source` `list`/`explicit`, `netPrice`, `grossPrice`, `taxRate`, `taxNature`, `discount`, `netTotal`, `grossTotal`, `free`), `summary[]` per aliquota e natura (`taxRate`, `taxNature`, `taxReference`, `taxableWithoutDiscount`, `taxable`, `tax`, `total`), `totals` (`totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total`, `adjustmentType`, `discountPercentage`, `discountValue`), `anomalies[]` (`maxQtSell` con `line`, `requested`, `applied`, `max`; `invalidRatio`; `natureMissing`, ciascuna con `line`), `number { value, prefixSuffix, prefixSuffixPosition, displayNumber, year, indicative: true, anomalies }`, `company` e `counterpart` (le copie che il documento conserverebbe; il cliente senza il listino). Lo sconto o la maggiorazione sul documento riduce o aumenta l'imponibile e l'imposta di ogni aliquota; l'importo (`discountValue`) è sull'imponibile.

**Il numero è indicativo.** È quello che la creazione darebbe in questo momento (contatore, documenti già scritti dal legacy, sezionale e anno fiscale del punto vendita), ma **non è riservato**: un altro documento può prenderlo prima del salvataggio.

**Errori.** `401`, `403` (permesso o gruppo), `404` (gruppo di un altro dealer o inesistente), `413`, `415`, `422` (`details` per campo), `429`, `503`. I `422` sul perimetro sono identici per risorsa inesistente, di un altro gruppo, nel cestino o fuori dal perimetro del chiamante (un CA o un PA non distingue): `placeId`, `companyId` (anche punto vendita di un'altra azienda), `contactId`, `lines.N.productId` (`incorrect`), `priceListId` (non esiste o non abilitato), `prefixSuffix` (non è un sezionale dell'azienda), `lines.N.price` (`priceMissing`: nessun prezzo nel listino e nessun prezzo esplicito), `lines.N.taxId` (`incorrect`), `lines.N.name` (`notAllowed`), `payments.details.N.iban` (`incorrect`), più gli errori di forma (`required`, `notAllowed` per i blocchi di un altro tipo, `unknown`, `format`, `maximum`).

## Scrittura dei documenti non fiscali (`/v1`, passo DOC3b)

Creazione, sostituzione, eliminazione e azzeramento della fatturazione dei documenti scritti a mano: `delivery` (DDT), `estimate`, `proforma`, `customer-order`, `order`. La fattura si crea con la stessa route dal passo DOC4a (sezione "Fattura fatta a mano"), ma **non** si modifica né si elimina da qui; la nota di credito è il passo DOC5. Il documento resta nella forma del legacy in `documents`; i campi nuovi stanno solo sotto `floodCloud`.

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/documents` | `documents:write` | `Idempotency-Key` obbligatorio; corpo JSON fino a 256 KB; `201` con `{ data }` (il dettaglio DOC1), `Location` e `ETag` |
| `PUT /v1/groups/{groupId}/documents/{documentId}` | `documents:write` | `If-Match` obbligatorio; corpo come la creazione più `number` facoltativo; `200` con il dettaglio e il nuovo `ETag` |
| `DELETE /v1/groups/{groupId}/documents/{documentId}` | `documents:write` | `If-Match` obbligatorio; solo tipi non fiscali; eliminazione fisica; `204` |
| `POST /v1/groups/{groupId}/documents/{documentId}/invoicing-reset` | `documents:write` | `If-Match` obbligatorio; solo `delivery`, `estimate` e `proforma` fatturati; `200` con il dettaglio |
| `POST /v1/groups/{groupId}/documents/delete` | `documents:write` | eliminazione in blocco `{ "ids": [ … ] }` (1–50, limite 4 KB); `200` con `{ data: { results } }`, vedi sotto |

**Eliminazione in blocco** (`POST …/documents/delete`). Ogni id passa dalla stessa funzione del `DELETE` singolo (perimetro, solo tipi non fiscali, documento non fatturato, ordine a fornitore non caricato, storno del magazzino nella stessa transazione, evento `document.deleted`), con la versione letta dal server al posto dell'`If-Match` (la cancellazione la ricontrolla in modo atomico). Un rifiuto salta l'elemento e non ferma gli altri; gli id ripetuti contano una volta; nessuna `Idempotency-Key` (ripetere dà `notFound` sugli eliminati). Le fatture, le note di credito, le fatture passive e ogni altro documento fiscale o inviato **non si eliminano mai**: sono `skipped`. Risposta `{ data: { results: [{ id, outcome: "deleted" } | { id, outcome: "skipped", issue }] } }` nell'ordine degli id; `issue`: `notFound` (inesistente, di un altro gruppo o fuori perimetro), `forbidden`, `fiscal` (fattura, nota di credito o altro tipo non scritto a mano), `passive` (fattura passiva: ha la sua route), `invoiced` (DDT, preventivo o proforma fatturato: prima `invoicing-reset`), `loaded` (ordine a fornitore con la merce già caricata), `conflict` (cambiato nel frattempo). Un guasto (`503`, indici del magazzino) interrompe la chiamata. Rate limit `bulk-write:user` (`RATE_LIMIT_BULK_WRITE_PER_USER`, default 20 al minuto per utente, condiviso con l'azzeramento in blocco delle vendite; una chiamata conta come una richiesta). Errori: `401`, `403`, `404` (gruppo), `422` (body, più di 50 id), `429`.

Solo `/v1` (`kind: 'user'`, `group: true`): **chiuse alla chiave di negozio** e a `/public/v1`. Stesso perimetro dell'anteprima: PSA, D e SA nel gruppo, CA nelle proprie aziende, PA nei propri punti vendita; `documents:write` viene da `documents.w` (chi ha solo `documents.r` riceve `403`). Un documento, un punto vendita o un cliente fuori perimetro o di un altro gruppo è `404` o `422 incorrect` come per la lettura (indistinguibili da un id inesistente).

**Corpo.** Quello dell'anteprima (`documentBody`): il server calcola righe, totali, `XML`, copie di azienda e cliente con lo stesso motore dell'anteprima; il client non decide mai prezzi dei prodotti, totali, `userId`, date di inserimento o di modifica. `PUT` accetta in più `number` (intero da 1 a 999 999 999).

**Creazione.** Numero e sezionale si riservano con il servizio di numerazione (serie = tipo; `prefixSuffix` dal corpo, altrimenti quello dell'azienda); il numero, l'inserimento e il magazzino sono **una sola transazione**. `userId` è l'utente autenticato. `status` vale `1` per l'ordine cliente (o `orderStatus` del corpo, 1-12) e `null` per gli altri tipi. Con la stessa `Idempotency-Key` e lo stesso corpo si riceve la stessa risposta senza scrivere di nuovo; con un corpo diverso `409 Idempotency-Key reused`. Chiave mancante o malformata: `422`.

**Concorrenza.** `If-Match` porta il tag del dettaglio letto (`ETag` di `GET .../documents/{id}`, anche senza `W/`). Mancante o malformato: `422` (`If-Match`, `required` o `format`; la convenzione del progetto, non `428`). Tag superato, anche per una scrittura avvenuta nel frattempo: `412 PRECONDITION_FAILED`; la modifica e l'eliminazione sono condizionate (atomiche) sul documento letto.

**Sostituzione.** Ricalcola tutto. `type` e `companyId` non cambiano (`422 immutable`). Il numero non cambia se non lo si chiede: con `number` (o con un cambio di sezionale o di anno, che vale come cambio di numero) il numero deve essere libero nella stessa azienda, tipo, sezionale e anno, altrimenti `409 number numberTaken`; il numero si prenota nella stessa transazione, quindi due richieste contemporanee sullo stesso numero (o una richiesta e una creazione che lo riceverebbe) non danno mai due documenti con lo stesso numero: una delle due riceve `409`. Il numero che il contatore darà dopo non cambia. `503` se la numerazione non è disponibile. Un DDT, un preventivo o una proforma fatturati non si modificano (`409 status invoiced`) finché non si azzera la fatturazione. Il magazzino si riconcilia sulla differenza.

**Eliminazione.** Solo tipi non fiscali (fattura e nota di credito: `409 type fiscal`). Un DDT, un preventivo o una proforma fatturati: `409 status invoiced`. Un ordine fornitore (`order`) già caricato in magazzino (`movementCreated: true` o con un movimento di magazzino collegato): `409` con `{ field: 'movementCreated', issue: 'loaded' }`, senza modifiche (la merce resta in giacenza). Il magazzino si restituisce per intero nella stessa transazione, anche se nel frattempo il gruppo ha disattivato il modulo.

**Azzeramento della fatturazione.** Solo `delivery`, `estimate` e `proforma` con `status: 'invoiced'` (`409 type notAllowed` per un altro tipo, `409 status notInvoiced` se non è fatturato): porta `status` a `null` (preventivo e proforma dimenticano anche la fattura in cui erano stati convertiti, `toDocumentId`), registra l'operazione in `floodCloud.operations` e nel registro delle attività.

**Magazzino.** Solo il DDT lo muove, e solo se il gruppo ha il modulo attivo (`settings.warehouse === true`): scarica ogni riga di prodotto dal magazzino del punto vendita, con la regola di tipo scarico (`D`). `storageId` deve essere un magazzino del punto vendita e `warehouseRuleId` una regola di scarico del gruppo (`422 incorrect`); in assenza si usano il magazzino e la regola delle casse (se mancano il movimento non si scrive e resta un'anomalia in `floodCloud.anomalies`). Con il modulo spento nessun movimento e i due campi sono ignorati. Per un DDT salvato dal legacy lo scarico che il legacy aveva scritto vale come già fatto: la modifica scrive solo la differenza e l'eliminazione lo restituisce. Preventivo, proforma e ordini non muovono nulla (il carico dell'ordine fornitore è il passo DOC8). L'origine dei movimenti è `{ kind: 'document', id, seq }`.

**Cliente.** Per `order` il contatto deve essere un fornitore, per gli altri tipi un cliente (`422 contactId incorrect`). Un punto vendita di un'azienda nel cestino è `422 companyId incorrect`, anche nell'anteprima, a ogni ruolo. Le date di validità dei prezzi si giudicano sul giorno del documento nel fuso del punto vendita (anche nell'anteprima).

**Errori.** `401`, `403`, `404`, `409` (`Idempotency-Key` riusata, `number`, `status`, `type`), `412`, `413`, `422` (`details` per campo), `429`, `503`.

**Registro delle attività** (categoria `data`): `document.created`, `document.updated`, `document.deleted`, `document.invoicingReset`; metadati solo `documentType`, `number` e, per la modifica, i nomi dei campi cambiati (`fields`), mai i valori.

## Fattura fatta a mano (`/v1`, passo DOC4a)

La fattura scritta dal backoffice è **insieme una vendita e un documento** (decisione 3 di 9-terdecies.2): il motore di calcolo dei documenti ne calcola righe e totali, e dal risultato si costruisce la vendita `receiptType: 'invoice'` che passa dalla stessa strada della fattura di una vendita (VS5): numero, documento in `documents`, coda di invio, magazzino e controllo aritmetico sono quelli di quella strada, in **una transazione**. Le route sono quelle di creazione e anteprima dei documenti (`POST /v1/groups/{groupId}/documents` e `.../documents/preview`) con `type: 'invoice'`; non cambia nulla per gli altri tipi.

**Permessi.** `documents:write` **e** `sales:write` (entrambi da `documents.w`, dentro il tetto di PSA, D, SA, CA e PA); senza `sales:write` `403`. Il perimetro è quello degli altri documenti.

**Corpo.** Quello dei documenti, con questi blocchi ammessi per `invoice`: `documentType`, `splitPayment`, `payments`, `transport`, `purchaseOrder`, `storageId`, `warehouseRuleId`, oltre a `discountPercentage` o `surchargePercentage`, `notes` e `prefixSuffix`. `contactId` è **obbligatorio** e deve essere un cliente del gruppo. Gli altri blocchi (`orderStatus`, `useLoadMeasureUnit`) sono `422 notAllowed`. La data deve stare nella finestra delle fatture: dal 1 gennaio dell'anno precedente (fuso del punto vendita) a domani, altrimenti `422 date outOfRange` (come per la fattura di una vendita).

**Scissione dei pagamenti.** Attiva di default per un cliente che ha `fattura_elettronica.split_payment` e **mai** per un cliente privato; `splitPayment: false` la spegne; `splitPayment: true` per un cliente che non la ha (o per un privato) è `422 splitPayment notAllowed`. Quando è attiva l'`XML` ha `EsigibilitaIVA` `S`.

**Righe.** Il prodotto, il prezzo, l'IVA e l'identità di ogni riga sono quelli del catalogo (mai del client). Unica eccezione, come per i documenti non fiscali (DOC3b): la descrizione data sulla riga (`lines[].name`) di un prodotto **generico** (`generic: true` nel catalogo) è conservata nella riga della vendita, nel documento e nel `Descrizione` del file elettronico; per ogni altro prodotto `name` è `422 notAllowed`.

**Pagamenti (obbligatori e esatti, come nel legacy).** Una fattura ha **almeno un** dettaglio in `payments.details[]` e la somma degli importi deve essere **uguale all'importo dovuto**: il totale, oppure con la scissione dei pagamenti (`EsigibilitaIVA` `S`) il totale **meno l'IVA** (il cliente paga solo l'imponibile; l'IVA va all'erario). La vendita tiene gli importi per tipo (`cashAmount`, `chequeAmount`, `electronicAmount`): `MP01` e `MP04` contano come contanti, `MP02` e `MP03` come assegni, ogni altra modalità come pagamento elettronico; `unpaid` è sempre `0`, anche con la scissione (l'IVA non è un non pagato: sta fuori dai pagamenti, e la vendita porta `floodCloud.splitPayment: true` perché il controllo aritmetico giudichi i pagamenti contro totale meno IVA). Un dettaglio senza importo prende quanto manca all'importo dovuto (così la somma torna per costruzione) e il suo importo è scritto in `ImportoPagamento` del file. Problemi dei pagamenti, sempre sul campo `payments.details`:

| `issue` | Quando | `amount` (solo anteprima) |
|---|---|---|
| `required` | nessun dettaglio | assente |
| `amountRequired` | due o più dettagli senza importo | assente |
| `exceedsTotal` | la somma supera l'importo dovuto | di quanto |
| `underTotal` | tutti i dettagli hanno un importo e la somma è sotto l'importo dovuto | di quanto |

L'**anteprima** non rifiuta: li restituisce in `invoice.warnings` (con `amount` dove previsto) perché il backoffice li mostri prima del salvataggio, e `invoice.payments` è `null`. La **creazione** li rifiuta con `422 VALIDATION_ERROR` (un dettaglio `{ field: 'payments.details', issue }`, senza `amount`) e non crea nulla. Il file elettronico non ha un controllo sulla somma dei pagamenti.

**Totali.** Il motore è l'unica fonte: anteprima, vendita e documento hanno gli stessi totali (verificato nei test con più aliquote, sconto e maggiorazione). La vendita porta `floodCloud.totalsBy: 'server'` e il controllo aritmetico del server giudica sconto e maggiorazione sull'imponibile, con 1,5 centesimi di tolleranza per riepilogo IVA; su una fattura del backoffice `serverCheck.status` è `ok`.

**Coda di invio e validazione.** Prima di salvare, la fattura elettronica è costruita e validata con il pacchetto condiviso `fatturapa/`. Se l'azienda ha un hub che la può inviare (`aruba` o `aruba__<dealer del gruppo>`) la fattura va in coda e un'anomalia di tipo **errore** la rifiuta: `422` con un dettaglio per anomalia (`field` è il percorso dell'elemento della fattura, `issue` il codice della regola, per esempio `FISCAL_ID`), **senza creare nulla** (nessuna vendita, nessun documento, nessun numero consumato, nessun movimento di magazzino). Senza hub (o con un hub di un altro dealer) la fattura viene emessa comunque, anche con anomalie, e restano visibili in `xml.issues` del dettaglio (il progressivo di invio, che una fattura non in coda non ha, non è un'anomalia: il dettaglio di un documento con `sendStatus` assente o `notQueued` non lo segnala). L'anteprima restituisce le stesse anomalie.

**Magazzino.** Come per la vendita, solo se il gruppo ha il modulo attivo: `storageId` e `warehouseRuleId` sono verificati come per il DDT (`422 incorrect`), il magazzino scelto è registrato nel documento (`storageId`) e nella vendita (`floodCloud.warehouse`), così reso e annullo della vendita ripristinano lo stesso magazzino. Con il modulo spento i due campi sono ignorati.

**Idempotenza.** `Idempotency-Key` obbligatorio. La vendita ha un `timestampId` derivato da utente e chiave: un nuovo tentativo con la stessa chiave dopo la scadenza del record di idempotenza (24 ore) riceve **`200`** con lo stesso documento, senza creare una seconda fattura; la prima risposta è `201`. Per una chiave la cui vendita è stata eliminata `409 Idempotency-Key deleted`.

**Risposta.** `201` con il dettaglio del documento (DOC1: `links.saleId`, `xml`, `send`) e `ETag`. Registro delle attività: `sale.created` e `document.created` (metadati `documentType` `invoice` e `number`).

**Anteprima.** La risposta ha in più `invoice { documentType, splitPayment, queued, payments, amountDue, warnings[] }` e `xml { buildable, issues[] }` (`null` per gli altri tipi); `queued` dice se la fattura andrebbe in coda (hub consentito), `payments` gli importi per tipo della vendita (`null` se i pagamenti sono sbagliati o le righe non si calcolano), `amountDue` l'importo dovuto dal cliente (totale, o totale meno IVA con la scissione dei pagamenti; `null` se le righe non si calcolano) e `warnings` i problemi dei pagamenti (tabella sopra), `[]` se non ce ne sono: la creazione con avvisi presenti è `422`. Il numero è indicativo. Un `ProgressivoInvio` mancante non è mai segnalato quando la fattura non va in coda (`queued: false`): `xml.buildable` e `xml.issues` giudicano il resto del file.

**Nessuna eliminazione da qui.** `DELETE` di una fattura (e di una nota di credito) è `409 type fiscal`, mentre `PUT` di una nota di credito che non è partita o è stata scartata si può fare (passo DOC5: vedi "Note di credito"). `PUT` di una **fattura** che non è partita o è stata scartata si può fare: vedi "Invio di nuovo e gestione manuale di una fattura" (passo DOC4c).

**Testi non ammessi.** Un testo con caratteri che il file elettronico non può portare (`&`, `<`, `>`) nei blocchi `transport`, `purchaseOrder` o `payments` è `422` con `field` `xml.FatturaElettronicaBody.<percorso dell'elemento>` e `issue` `incorrect`.

**Errori.** `401`, `403`, `404`, `409` (`Idempotency-Key`, `type`), `412`, `413`, `422` (anche i dettagli di cui sopra), `429`, `503`.

## Fattura da preventivo, DDT o scontrini (`/v1`, passo DOC4b)

La fattura fatta a mano (DOC4a) può nascere da **una di tre sorgenti**, sulle stesse route (`POST /v1/groups/{groupId}/documents` e `.../documents/preview`, `type: 'invoice'`), con la stessa transazione della vendita: fattura, vendita, numero, coda di invio e **marcatura delle sorgenti** sono atomici (un errore annulla tutto: nessuna vendita, nessun documento, nessun numero consumato, nessun movimento di magazzino). Nessuna route nuova; non cambia nulla per gli altri tipi. I campi sono **mutuamente esclusivi** (il secondo nominato è `422 notAllowed`) e tutti solo per `invoice` (per gli altri tipi `422 notAllowed`). Permessi e perimetro sono quelli di DOC4a.

| Campo | Sorgente | `lines` | Tipo di documento | Magazzino |
|---|---|---|---|---|
| `fromDocumentId` | un preventivo (`estimate`) o una proforma (`proforma`) | **obbligatorie**: il client le può cambiare (sono quelle della fattura) | quello dell'elenco delle fatture (`TD01`, `TD02`…) | si muove come per ogni fattura (e il preventivo non aveva mosso nulla) |
| `deliveryIds` (da 1 a 100) | DDT (`delivery`) | **vietate** (`422 notAllowed`): le copia il server | **`TD24` forzata** (`documentType` altro è `422 incorrect`) | **nessun movimento** (il DDT ha già scaricato) |
| `saleIds` (da 1 a 100; nel legacy `unpaidIds`) | scontrini e addebiti fiscali | **vietate**: le scrive il server | **`TD24` forzata** | **nessun movimento** (la vendita ha già scaricato) |

Con `deliveryIds` o `saleIds` sono vietati anche `discountPercentage` e `surchargePercentage` (`422 notAllowed`): lo sconto sul totale è quello dei DDT. Un id ripetuto è `422 incorrect` sul campo con l'indice (`deliveryIds.1`); un id non valido o una lista vuota o oltre 100 elementi è `422`. Gli id sono `ObjectId` validati dallo schema (mai operatori).

**Lettura delle sorgenti.** Il server legge le sorgenti con l'accesso dell'utente al gruppo e **dentro il suo perimetro** (CA e PA vedono solo le loro). Una sorgente che non esiste, è di un altro gruppo, è fuori perimetro o (per le vendite) non è fiscale è **`404`**, con la stessa risposta per tutte (nessun indizio di quale sia). Quelle trovate sono giudicate prima di scrivere; i problemi sono `422 VALIDATION_ERROR` sul campo (con l'indice per le liste: `deliveryIds.2`, `saleIds.0`, `fromDocumentId`):

| `issue` | Quando |
|---|---|
| `incorrect` | tipo non convertibile (`fromDocumentId` non preventivo né proforma; `deliveryIds` non DDT; una vendita che è già una fattura o un conto madre) |
| `companyMismatch` | la sorgente è di un'altra azienda rispetto a `companyId` |
| `customerMismatch` | la sorgente è di un altro cliente rispetto a `contactId`; un DDT ha sempre un cliente. Un preventivo, una proforma o una vendita **senza cliente** va a qualunque cliente |
| `canceled`, `refunded`, `paid` | (solo vendite) annullata, resa, o già pagata (`unpaid` non maggiore di 0: restano le regole della fattura riepilogativa del legacy) |
| `records` | un DDT senza righe o con una riga che la fattura non può portare (nome, quantità, prezzo o aliquota mancanti), una vendita senza righe vendute |
| `adjustment` | un DDT con sconto sul totale che non è una percentuale riproducibile |
| `adjustmentMismatch` | DDT con sconto o maggiorazione sul totale **diversi tra loro** (la fattura ne ha uno solo, per tutte le righe) |
| `tooManyLines` (campo `deliveryIds` o `saleIds`) | le righe copiate sono più di 500 |

**`409 CONFLICT`** (nessun effetto) quando una sorgente è già fatturata (`status: 'invoiced'`) o è cambiata dopo la lettura: `details` ha un `{ field, issue: 'invoiced' }` per ognuna (`fromDocumentId`, `deliveryIds.N`; per le vendite `saleIds.N` con `issue: 'invalid'`, come per la fattura riepilogativa del punto cassa). La marcatura è **condizionata** alla versione letta (`updateDate` e `floodCloud.revision`) dentro la transazione: con due fatture simultanee sullo stesso DDT **una sola** vince, l'altra riceve `409`.

**Da preventivo o proforma (`fromDocumentId`).** Il corpo è una fattura normale con `lines` obbligatorie, `contactId` e `companyId` come per DOC4a. Nella transazione la sorgente passa a `status: 'invoiced'` con `toDocumentId` = la fattura. Il collegamento inverso è in `metadata.fromDocumentId` della fattura (non in `fromDocumentId`: la coda di invio legge quel campo come "fattura originale" di una nota di credito).

**Da DDT (`deliveryIds`).** Le righe sono copiate **come i DDT le avevano salvate**: nome, quantità, prezzo, sconto di riga e aliquota (mai riletti dal listino né dall'IVA del catalogo). Le righe sono in ordine di richiesta e di DDT. La fattura è `TD24` (fattura differita) e non muove il magazzino. I DDT passano a `status: 'invoiced'`; i loro id sono in `metadata.deliveryIds` della fattura. Il file elettronico cita i DDT con un blocco `DatiDDT` per ciascuno, scritto dal server (mai dal client): `NumeroDDT` = numero del DDT **come stampato** (con il sezionale prima o dopo come ha scelto l'azienda; non è mai troncato: oltre 20 caratteri l'anteprima e il dettaglio segnalano l'anomalia `XSD` su `FatturaElettronicaBody[0].DatiGenerali.DatiDDT[n].NumeroDDT` e la creazione di una fattura in coda è `422`), `DataDDT` = giorno del DDT nel fuso del punto vendita della fattura e `RiferimentoNumeroLinea` = i numeri delle righe della fattura che vengono da quel DDT (le righe con quantità non positiva non entrano nel file e non sono numerate). Un riferimento a una riga che non esiste è l'anomalia `DDT`. I riferimenti restano anche nel documento (`links.gathered`).

**Da scontrini e addebiti (`saleIds`).** Come nel legacy, per ogni vendita e per ogni aliquota una **riga libera** `Riferimento scontrino 0101/0012 del 27/11/2026` (per un addebito `Riferimento addebito del …`), quantità 1, importo = quanto la vendita ha venduto a quell'aliquota (senza IVA, sconti compresi), **riproporzionato** perché le righe sommino l'imponibile salvato dalla vendita (`finalTotalTaxable`); il giorno è quello dello scontrino nel fuso del punto vendita; la riga porta `AltriDatiGestionali` con `TipoDato` `SCONTRINO`, `RiferimentoTesto` `<report>-<numero>` e `RiferimentoData`. La fattura è `TD24` e non muove il magazzino. Le vendite passano a `status: 'invoiced'` (con `updateDate`); **pagamenti e `unpaid` non cambiano**; i loro id sono in `metadata.unpaidIds` (come per la fattura riepilogativa del punto cassa, che usa la stessa strada).

**Pagamenti, idempotenza.** Come DOC4a: `payments` obbligatori ed **esatti** rispetto all'importo dovuto (totale delle righe copiate), `Idempotency-Key` obbligatorio e un nuovo tentativo con la stessa chiave dopo la scadenza del record risponde `200` con la stessa fattura **senza** marcare di nuovo le sorgenti (un tentativo identico non è un `409`).

**Anteprima.** La risposta ha in più `sources` (`null` senza sorgenti): `{ field, items[], blocking[] }` con `field` il nome del campo (`fromDocumentId`, `deliveryIds`, `saleIds`), `items[]` = `{ id, type, displayNumber, date, total, invoiced }` per ogni sorgente nell'ordine della richiesta (`type` è il tipo del documento, o `receipt`/`charge` per una vendita; `displayNumber` il numero con sezionale, o `RRRR-NNNN` dello scontrino) e `blocking[]` = i `{ field, issue: 'invoiced' }` che la creazione rifiuterebbe con `409`. Righe e totali sono quelli delle righe copiate (o del corpo, per il preventivo); i problemi delle sorgenti sono gli stessi `404` e `422` della creazione. Nessuna scrittura.

**Dettaglio.** `links.gathered { fromDocumentId, deliveryIds[], saleIds[] }` sulla fattura (al più 100 id per lista, solo id validi; vuoto per gli altri tipi; da `saleIds` sono tolte le vendite **non fiscali**, che una fattura riepilogativa del legacy poteva raccogliere, salvo con la modalità UM attiva: passo DOC13) e `links.invoiceId` su preventivo e proforma convertiti (`null` altrove); `flags.invoiced` è ora valorizzato anche per `estimate` e `proforma`, e il filtro `invoiced` dell'elenco vale per `delivery`, `estimate` e `proforma`. Un preventivo o una proforma fatturati non si modificano né si eliminano (`409 status invoiced`) finché non si azzera la fatturazione (`invoicing-reset`, ora anche per loro).

**Registro delle attività.** `document.created` (e `sale.created`) con in più nei metadati `sourceType` (`fromDocumentId`, `deliveryIds` o `saleIds`), `sourceCount` e, se la sorgente è una sola, `sourceId`; mai numeri o nomi.

**Errori.** `401`, `403`, `404` (anche per sorgenti fuori perimetro, di altro gruppo o non fiscali), `409` (sorgente già fatturata o cambiata; `Idempotency-Key`), `412`, `413`, `422`, `429`, `503`.

## Fatture differite e riepilogative: lo strumento (`/v1`, passo DOC12a)

Lo strumento «Fatture riepilogative» del menu Strumenti del legacy: gli scontrini e gli addebiti non riscossi e i DDT ancora da fatturare, **raggruppati per azienda e cliente**, e la creazione, in una richiesta, di **una fattura differita `TD24` per gruppo**. Le fatture non sono scritte da questo modulo: ogni gruppo passa dalla creazione dei documenti del passo DOC4b (`saleIds` per scontrini e addebiti, `deliveryIds` per i DDT), con la sua transazione, il suo numero, la coda di invio e la marcatura condizionata delle sorgenti. Il legacy mostrava l'elenco e apriva il form della fattura già compilato; qui l'elenco resta, e la fattura si crea direttamente (il form di DOC4a/DOC4b resta per chi vuole cambiare le righe, che comunque non si cambiano: sono quelle delle sorgenti). Solo `/v1`, chiuse alla chiave di negozio e a `/public/v1`.

### `GET /v1/groups/{groupId}/deferred-invoices/candidates`

Permesso `documents:read`; perimetro del ruolo deciso dal server (CA: le sue aziende, PA: i suoi punti vendita). Query (parametri sconosciuti `422`):

| Parametro | Valori | Significato |
|---|---|---|
| `source` | `receipts`, `charges`, `deliveries` (obbligatorio) | scontrini non riscossi, addebiti non riscossi, DDT |
| `from`, `to` | data o istante UTC (obbligatori) | periodo sulla data della sorgente: `from` incluso, `to` escluso; `to` dopo `from` (`422 to incorrect`) e al più un anno (`422 to maximum`) |
| `companyId`, `placeId`, `contactId` | id | restringono (mai allargano) il perimetro |
| `limit`, `cursor` | 1–50 (predefinito 20), cursore opaco | paginazione **per gruppo** (ordine: azienda, poi cliente); un cursore non emesso dal server è `422 cursor format` |

**Sorgenti ammesse.** `receipts` e `charges`: vendite fiscali (`sType` falso o assente) di quel tipo, non annullate né rese, con **importo non pagato > 0** e non già fatturate (le regole del filtro `invoiceable` delle vendite, DOC9a). `deliveries`: DDT non fatturati. Una sorgente senza azienda valida non è mai elencata (non si può fatturare).

**Risposta** `200` (`data`, senza `ETag`):

```json
{
  "source": "receipts", "from": "2026-11-01T00:00:00.000Z", "to": "2026-12-01T00:00:00.000Z",
  "groups": [
    {
      "company": { "id": "…", "name": "Bar Esempio S.r.l." },
      "customer": { "id": "…", "name": "Acme Srl", "type": "company" },
      "count": 3, "total": 36.6, "unpaid": 58.8,
      "placeIds": ["…"], "firstDate": "2026-11-01T00:00:00.000Z", "lastDate": "2026-11-27T10:00:00.000Z",
      "ids": ["…", "…", "…"], "truncated": false
    }
  ],
  "withoutCustomer": [
    { "company": { "id": "…", "name": "…" }, "count": 1, "total": 6, "unpaid": 5, "ids": ["…"], "truncated": false, "assignable": true }
  ],
  "page": { "limit": 20, "next": null }
}
```

- `customer.name`: ragione sociale, altrimenti «cognome nome» (copia del cliente nella sorgente; `null` se nessuno dei due è in chiaro); `type` `company`, `private` o `null`.
- `total`: somma dei totali delle sorgenti (`finalTotalCheckout` di una vendita, `total` di un DDT; un valore non numerico vale 0), `unpaid`: somma di quanto le vendite hanno lasciato non pagato (`null` per i DDT); importi arrotondati a 2 decimali. `placeIds`: i punti vendita delle sorgenti.
- `ids`: gli id delle sorgenti **più vecchie** del gruppo (per data, poi id), **al più 100** (il massimo di una fattura); `truncated: true` dice che ce ne sono altre (`count` le conta tutte): si fattura il blocco e si rilegge l'elenco.
- **`withoutCustomer`**: le sorgenti **senza cliente** (anche con un id cliente non valido), una voce per azienda (al più 50). Il legacy le **scartava in silenzio**; qui sono dichiarate a parte, non fatturabili finché non si sceglie un cliente. `assignable: true` per scontrini e addebiti (DOC4b: una vendita senza cliente va a qualunque cliente scelto, passando i suoi `ids` in un gruppo della creazione con quel `contactId`); `false` per i DDT (un DDT ha sempre un cliente: uno senza è un'anomalia dei dati, non fatturabile). La lista non è paginata e si ripete in ogni pagina.
- Il gruppo è la coppia azienda e cliente; la **paginazione** riguarda i gruppi (`page.next` `null` all'ultima). Tetto complessivo di una pagina: 50 gruppi × 100 id.

### `GET /v1/groups/{groupId}/deferred-invoices/candidates.csv` e `…/candidates.xlsx`

Le stesse candidate come **file**, per aprirle in Excel: stesso permesso (`documents:read`), stesso perimetro del ruolo (CA/PA) e stessi parametri della lista (`source`, `from`, `to`, `companyId`, `placeId`, `contactId`, stesse regole sul periodo: `422 to incorrect` / `422 to maximum`, `source` mancante `422`), **senza paginazione** (`limit` e `cursor` sono parametri sconosciuti, `422`). Le due route sono gemelle: stessa tabella, stesso limite di frequenza, un solo export alla volta per utente condiviso fra i due formati.

- **Colonne** (intestazioni italiane): `Cliente`, `Azienda`, `Numero documenti`, `Totale`, `Non riscosso`, `Primo documento`, `Ultimo documento`, `Punti vendita`. Una riga per coppia cliente e azienda. `Totale` e `Non riscosso` sono importi a 2 decimali (nel CSV con la virgola decimale, nell'XLSX numeri veri); `Non riscosso` è vuoto per i DDT (`deliveries`). Le date sono `gg-mm-aaaa` nel fuso italiano. `Punti vendita` elenca i nomi dei punti vendita delle sorgenti, in ordine alfabetico, separati da «, ». Le righe seguono l'ordine della lista (azienda, poi cliente).
- **Vendite senza cliente.** CSV: una sola tabella; **in fondo** una riga per azienda con `Cliente` = «Senza cliente» (stesse colonne). XLSX: foglio **«Clienti»** (solo clienti) e foglio **«Senza cliente»** (stesse colonne, una riga per azienda; vuoto oltre all'intestazione se non ce ne sono). Come nella lista, non sono fatturabili finché non si sceglie un cliente.
- **Nome del file**: `fatture-differite-<source>_<da>_<a>.csv` / `.xlsx` (date `aaaa-mm-gg` del periodo richiesto; mai testo libero). Intestazioni di download senza cache (`Cache-Control: no-store`).
- **Limiti**: al più **20 000 righe cliente** (di più è `413 PAYLOAD_TOO_LARGE`, controllato prima del primo byte: restringere con `companyId`, `placeId`, `contactId` o il periodo); lettura a blocchi, senza caricare tutto in memoria; tempo massimo come gli altri export. Limite di frequenza dei file dei documenti (`documents-export:user`, per utente: `429` con `Retry-After`); un secondo export dello stesso utente mentre il primo gira è `429 RATE_LIMITED`. Non aperte alla chiave di negozio (`403`).

### `POST /v1/groups/{groupId}/deferred-invoices`

Permessi `documents:write` **e** `sales:write` (una fattura è anche una vendita; senza il secondo `403`, prima di qualunque lettura). `Idempotency-Key` obbligatorio. Limite di frequenza proprio, `deferred-invoices:user` **6 richieste al minuto per utente**, oltre al limite generale (`429` con `Retry-After`, prima di leggere il corpo). Corpo (campo sconosciuto `422`, limite 128 kB):

| Campo | Significato |
|---|---|
| `source` | `receipts`, `charges` o `deliveries`: il tipo di **tutte** le sorgenti della richiesta |
| `groups[]` | da 1 a **20** gruppi (una fattura ciascuno) |
| `groups[].companyId`, `.contactId` | azienda e cliente della fattura (obbligatori) |
| `groups[].ids[]` | da 1 a 100 sorgenti, ObjectId validati dallo schema; un id ripetuto, nel gruppo o in due gruppi, è `422 groups.N.ids.M incorrect` |
| `groups[].placeId` | punto vendita della fattura (sezionale, fuso, magazzino): se manca è **l'unico** delle sorgenti, altrimenti il gruppo fallisce con `placeId required` |
| `groups[].prefixSuffix`, `.date` | sezionale (quello del punto vendita se manca) e data della fattura (**adesso** se manca; deve stare nella finestra delle fatture, DOC4a) |
| `groups[].payments` | pagamenti come in DOC4a (`conditions`, `details[]`); se manca, vedi sotto |

Una richiesta malformata (schema, chiave, troppi gruppi, id ripetuti) è `422` **intera** e non scrive nulla. Il corpo dei gruppi **non** ha righe, sconti, tipo di documento, trasporto: le righe e lo sconto sono quelli delle sorgenti (DOC4b) e il tipo è sempre `TD24`.

**Pagamenti di default** (scelta confermata dall'utente il 2026-12-04). La fattura ha pagamenti **obbligatori ed esatti** (DOC4a); nel legacy l'utente li compilava nel form, che precompilava condizioni e modalità di pagamento **dal cliente** (`fattura_elettronica.condizioni_pagamento` e `modalita_pagamento`) e la banca predefinita dell'azienda. Qui, se `payments` manca, si crea **un solo pagamento** con le condizioni e la modalità del cliente e **senza importo** (prende tutto l'importo dovuto, anche con la scissione dei pagamenti); se il cliente non ha entrambi i campi il gruppo fallisce con `422 payments required` e il client rimanda il gruppo con `payments`. La banca dell'azienda non è impostata (il legacy la precompilava solo nel form).

**Esito per gruppo.** Ogni gruppo è una **transazione propria**, fatta **in sequenza**: un gruppo che fallisce non cambia nulla (nessuna vendita, documento, numero o marcatura) e non ferma gli altri. La risposta è **`200`** anche con successo parziale (come l'esito per elemento del cestino massivo; non `207`, che non ha un `ETag` né un formato nell'envelope):

```json
{
  "data": {
    "source": "receipts",
    "results": [
      { "index": 0, "companyId": "…", "contactId": "…", "status": "created", "invoice": { "id": "…", "number": 1, "displayNumber": "1", "documentType": "TD24", "date": "2026-12-01T10:00:00.000Z", "total": 36.6 }, "error": null },
      { "index": 1, "companyId": "…", "contactId": "…", "status": "failed", "invoice": null, "error": { "code": "VALIDATION_ERROR", "status": 422, "details": [{ "field": "payments", "issue": "required" }] } }
    ],
    "summary": { "requested": 2, "created": 1, "existing": 0, "failed": 1 }
  }
}
```

`status`: `created` (fattura nuova), `existing` (la fattura che un tentativo precedente con la stessa chiave aveva già fatto, vedi sotto) o `failed`. `error.code`/`status` sono quelli che la creazione di un documento darebbe da sola (`404` = sorgente inesistente, di un altro gruppo, fuori perimetro o vendita non fiscale, stessa risposta per tutte e data prima di ogni altro giudizio sul gruppo; `409` sorgente già fatturata o cambiata, con `ids.N`/`invalid`; `422` con i dettagli sui campi del gruppo, dove gli id delle sorgenti sono sempre `ids.N`: `incorrect` per una sorgente del tipo sbagliato (per esempio un addebito in `receipts`), `canceled`, `refunded`, `paid`, `companyMismatch`, `customerMismatch`, `records`, `adjustment`, `adjustmentMismatch`, `tooManyLines`, `contactId incorrect`, `companyId incorrect`, `placeId required`, `payments required`, `payments.details …`, le anomalie del file elettronico; `500` `INTERNAL_ERROR` per un errore non previsto, registrato nel log e senza dettagli; `503`). Il client **non** ripete un gruppo fallito con la stessa chiave: la risposta salvata è la stessa; lo ripete con una chiave nuova (se la prima richiesta aveva scritto, le sorgenti sono già fatturate e il gruppo dà `409`: non c'è doppia fatturazione).

**Idempotenza.** La stessa chiave con lo stesso corpo risponde **la stessa risposta** (24 ore); la stessa chiave con un corpo diverso `409 Idempotency-Key reused`. Ogni gruppo è fatto con una chiave derivata da quella della richiesta e dalla sua posizione, quindi, **scaduto il record della chiave**, la stessa richiesta ritrova le fatture già fatte (`status: existing`) senza crearne altre né marcare di nuovo le sorgenti. **Concorrenza:** due richieste con chiavi diverse sulle stesse sorgenti: una fattura sola, l'altro gruppo fallisce con `409 CONFLICT` (marcatura condizionata di DOC4b).

**Registro delle attività.** Per ogni fattura creata `document.created` (metadati `documentType` `invoice`, `number`, `sourceType` `saleIds` o `deliveryIds`, `sourceCount`), come DOC4b; nessuna voce per l'intera richiesta.

Errori della richiesta: `401`, `403`, `404` (gruppo di un altro), `409` (`Idempotency-Key`), `413`, `422`, `429`, `503`.

### `POST /v1/groups/{groupId}/deferred-invoices/from-sales`

Crea le fatture riepilogative `TD24` **da una selezione di scontrini e addebiti** (azione di massa della pagina delle vendite). Permessi `documents:write` **e** `sales:write` (senza il secondo `403`, prima di qualunque lettura), `Idempotency-Key` obbligatorio, stesso limite di frequenza proprio di `POST …/deferred-invoices` (`deferred-invoices:user`, 6 richieste al minuto per utente) e limite generale; limite del corpo 16 KB.

| Campo | Significato |
|---|---|
| `ids[]` | da 1 a **100** vendite (scontrini e addebiti anche mescolati), ObjectId; i ripetuti contano una volta |
| `placeId` | facoltativo, punto vendita di **tutte** le fatture: se manca è l'unico delle vendite del gruppo, altrimenti quel gruppo fallisce con `placeId required` |
| `prefixSuffix`, `date` | facoltativi, sezionale e data di tutte le fatture (come in `POST …/deferred-invoices`) |

Il server legge le vendite nel perimetro del ruolo e ne giudica ciascuna con le regole dei candidati (fiscale, scontrino o addebito, non annullata né resa, ancora da riscuotere, non già fatturata, con un cliente); quelle ammesse sono raggruppate per **azienda, cliente e tipo** (scontrini e addebiti non si mescolano) e ogni gruppo diventa una fattura, con la creazione dei documenti (una transazione per gruppo, in sequenza: un gruppo che fallisce non cambia nulla e non ferma gli altri; pagamenti e righe come in `POST …/deferred-invoices`). Se le vendite ammesse fanno **più di 20 fatture** la richiesta è `422` `ids` `maximum` **intera**, prima di scrivere. Una vendita non ammessa non scrive nulla ed è `skipped`.

```json
{
  "data": {
    "results": [
      { "id": "…", "outcome": "invoiced", "invoiceId": "…" },
      { "id": "…", "outcome": "skipped", "issue": "collected" }
    ],
    "groups": [
      { "companyId": "…", "contactId": "…", "source": "receipts", "saleIds": ["…"], "status": "created", "invoice": { "id": "…", "number": 1, "displayNumber": "1", "documentType": "TD24", "date": "…", "total": 24.4 }, "error": null }
    ],
    "summary": { "requested": 2, "invoiced": 1, "skipped": 1, "invoices": 1 }
  }
}
```

`results` ha un elemento per vendita, nell'ordine degli id. `issue`: `notFound` (inesistente, di un altro gruppo, fuori perimetro, non fiscale o conto madre di un tavolo diviso), `notInvoiceable` (non è uno scontrino né un addebito, o manca l'azienda), `canceled` (annullata o resa), `alreadyInvoiced`, `collected` (nulla da riscuotere), `noCustomer`, `failed` (la fattura del suo gruppo non si è potuta fare: il motivo è in `groups[].error`, con `code`, `status` e `details` come in `POST …/deferred-invoices`). `groups[].status`: `created`, `existing` o `failed`. **Idempotenza** come `POST …/deferred-invoices`: la stessa chiave con lo stesso corpo risponde la stessa risposta; le fatture di ogni gruppo si fanno con una chiave derivata, quindi una ripetizione dopo la scadenza della chiave non duplica le fatture. Registro: `document.created` per ogni fattura. Errori: `401`, `403`, `404` (gruppo), `409` (`Idempotency-Key`), `413`, `422`, `429`, `503`.

## Invio di nuovo e gestione manuale di una fattura (`/v1`, passo DOC4c)

Una fattura (o una nota di credito) non si elimina mai. Se la coda di invio non l'ha spedita, o l'SdI la ha scartata prima di accettarla, si può **modificare e spedire di nuovo** (`PUT`), **spedire di nuovo così com'è** (`resend`); in ogni altro caso la si può solo dichiarare **gestita manualmente**. Le tre operazioni sono route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), non aperte alla chiave di negozio; richiedono `documents:write` e `If-Match` (l'`ETag` del dettaglio; assente `422 If-Match required`, malformato `422 format`, non più attuale `412`), rispondono `200` con il dettaglio e il nuovo `ETag`; `resend` e `manual` non hanno corpo, `PUT` ha il corpo della creazione. Il perimetro è quello dei documenti: un CA scrive sui documenti delle sue aziende, un PA su quelli dei suoi punti vendita; un documento fuori perimetro, di altro gruppo o di un tipo non letto è `404`.

| Route | Permesso | Note |
|---|---|---|
| `PUT /v1/groups/{groupId}/documents/{documentId}` | `documents:write` (e `sales:write`) | solo `invoice`: modifica la fattura e la spedisce di nuovo |
| `POST /v1/groups/{groupId}/documents/{documentId}/resend` | `documents:write` | spedisce di nuovo la fattura così com'è |
| `POST /v1/groups/{groupId}/documents/{documentId}/manual` | `documents:write` | `sendStatus: 'manually'` e record tolto dalla coda; idempotente |

**Quando.** Dipende da `sendStatus` del documento (scritto dal worker `einvoicing-worker/` e da questo backend) e dal record del documento nella coda (`<prefisso><ambiente>_queue.documents`):

| `sendStatus` | il file | `resend` | `manual` |
|---|---|---|---|
| assente, `notQueued` | non è mai partito | sì | sì |
| `validationError` | il worker lo ha rifiutato prima dell'invio | sì | sì |
| `rejected` | scartato dall'SdI, non accettato | sì | sì |
| `processingError` | rifiutato o fallito dal provider (il worker rilascia la chiave anti-duplicato) | sì | sì |
| `queued` | attende il worker | no | sì, se il worker non lo tiene |
| `takingCharge`, `sent`, `delivered`, `notDelivered` | dal provider o all'SdI | no | solo quando il worker ha finito |
| `accepted`, `effectiveDate`, `deliveryImpossible`, `refused` | stati finali | no | sì |
| `manually` | gestita a mano | no (`409 manually`) | idempotente: `200` con lo stato com'è, senza scrivere |

In ogni caso il **record della coda** decide l'ultima parola, con un'unica cancellazione condizionale atomica con la presa in carico del worker: mentre il worker tiene il record (lease non scaduto), il file può essere dal provider (`uploading`, esito incerto `maybeSent`, `review` senza `hubId`) o il worker lo sta interrogando (`uploaded`), nulla viene toccato e la risposta è `409 queue inFlight` (l'operazione è annullata per intero). `manual` toglie anche il record che il worker ha smesso di interrogare (`review` con `hubId`); `resend` no. Un record che il worker non ha mai preso è anche quello che il motore del legacy, ancora attivo sulla coda, legge **senza prenderlo in carico** e carica: `resend` (e la modifica) lo toglie solo se porta un errore che nessuno riprende (non il limite di frequenza `0099`, che il legacy ritenta) e non è mai arrivato al provider (nessun `hubId` né `sent`); altrimenti `409 queue inFlight`, e la fattura in attesa la invia il consumatore della coda. `manual` lo toglie anche senza errore (decisione dell'utente: una fattura ancora in coda si può gestire a mano). Una fattura che può essere arrivata all'SdI non si nasconde.

**`resend`.** Solo `invoice` con una vendita collegata e fiscale, e `credit-note` (passo DOC5: è un documento e basta, non ha vendita da leggere; l'altro tipo è `409 type notAllowed`). Il server rilegge l'azienda e il cliente (le copie in `company` e `counterpart` si aggiornano: una fattura si scarta quasi sempre per un dato dell'uno o dell'altro; un cliente che non esiste più lascia la copia che la fattura ha), tiene numero, data, righe, totali e `progressivo_invio` (ne riserva uno se la fattura non ne aveva, perché senza hub non lo consuma), costruisce e valida la fattura elettronica come farà il worker, scrive il documento (`sendStatus: 'notQueued'`, `groupId`, `floodCloud.revision` +1, operazione `resend`), toglie il vecchio record e, **dopo il commit**, consegna il nuovo alla coda una sola volta; il documento passa a `queued`. Se la coda rifiuta il record il documento resta `notQueued` e si può spedire di nuovo. Due richieste insieme: una vince, le altre `412`.

| Errore | Quando |
|---|---|
| `409` `type`/`notAllowed` | non è una fattura |
| `409` `sendStatus`/`notResendable` o `manually` | stato che non lo permette |
| `409` `saleId`/`missing` | la fattura non ha la vendita, o la vendita non è fiscale (stessa risposta, per non rivelarla; passo DOC13) |
| `409` `company`/`missing`, `noHub` o `hubMismatch` | l'azienda non c'è, non ha un hub, ha l'hub di un altro dealer |
| `409` `document`/`incomplete` | per il progressivo mancano punto vendita o data |
| `409` `queue`/`inFlight` | il worker tiene il record o il file può essere dal provider |
| `422` | anomalie della fattura elettronica (un dettaglio per campo e codice): nulla cambia |
| `503` | indici della numerazione non disponibili |

**`manual`.** Per `invoice` e `credit-note` (altro tipo `409 type notFiscal`). Scrive `sendStatus: 'manually'` e `floodCloud` (operazione `manual`) e toglie il record dalla coda nella stessa operazione; `409 queue inFlight` come sopra. Il vecchio stato si perde nel documento ma resta nel registro delle attività.

**Dettaglio (`GET .../documents/{documentId}`).** Per i documenti fiscali il dettaglio ha `actions { resend, edit, manual, logistaExport, stockLoad }` (booleani; gli ultimi due sono sempre `false` per le fatture e le note di credito, e hanno senso per l'ordine a fornitore: vedi "Azioni dell'ordine a fornitore". `edit` ha le stesse regole di `resend`, perché è lo stesso stato; stesse regole delle operazioni, calcolate sullo stato e sul record della coda letto dal nodo di analisi, quindi un suggerimento; le operazioni decidono di nuovo in modo atomico); `actions` è `null` per gli altri tipi (l'ordine a fornitore ha le sue). Fa parte dell'`ETag`.

**Registro delle attività.** `document.updated` per la modifica (metadati `documentType`, `number`, `fields`, `resent`: `true` se è stata spedita di nuovo, `previousStatus`; la vendita registra `sale.amended`), `document.resent` (metadati `documentType`, `number`, `fields`: i nomi dei campi cambiati, `contact` e `company`, e `progressive` se è stato riservato; `previousStatus`) e `document.manual` (`documentType`, `number`, `previousStatus`: `none` se non c'era). Mai valori.

**Modifica (`PUT`).** Corpo come la creazione di una fattura (`type`, `companyId`, `placeId`, `contactId`, `date`, `lines`, `payments`, `notes`, `transport`, `purchaseOrder`, `splitPayment`, `documentType`, `prefixSuffix`, `storageId`, `warehouseRuleId`, sconto o maggiorazione) più, facoltativo, `number`; `If-Match` obbligatorio. Stesse regole di stato e di record di `resend` (tabella sopra), ma l'azienda **può non avere un hub**: la fattura è allora solo modificata (nessun record in coda, nessun progressivo, `sendStatus` resta com'è). Il server giudica e calcola il corpo con lo stesso motore della creazione (pagamenti **esatti**, split payment, blocchi della fattura elettronica) e rivede **la stessa vendita**: righe e totali, controllo del server (`serverCheck`), magazzino e tessere si riportano allo stato nuovo **per differenza** (una quantità cambiata muove solo la differenza, mai uno scarico doppio), il documento si riscrive nella stessa transazione, il vecchio record si toglie come ultimo passo e, **dopo il commit**, il nuovo si consegna alla coda; il documento passa a `queued`.

- **Numero.** Resta quello che è, salvo che il corpo ne dia un altro (`number`), o che cambi il sezionale (`prefixSuffix`) o l'anno fiscale della data: il numero è allora **rivendicato** nella serie nuova come un numero scelto (libero, `409 number numberTaken` altrimenti). Il `progressivo_invio` resta (se ne riserva uno solo se manca e c'è un hub). La data deve stare nella finestra delle fatture (dal 1° gennaio dell'anno precedente a domani: `422 date outOfRange`).
- **Mai cambiano** il punto vendita e il cliente (`422 placeId immutable`, `contactId immutable`), l'azienda e il tipo (`immutable`), il magazzino e la regola di magazzino con cui la vendita muove la merce (`storageId` diverso da quello del documento o `warehouseRuleId` diverso da quello della vendita: `422 immutable`; ripeterli uguali o ometterli è accettato); non si accettano fonti (`fromDocumentId`, `deliveryIds`, `saleIds`: `422 notAllowed`). Una fattura creata da un preventivo o da una proforma ha le righe del corpo (modificabili) e il preventivo resta fatturato.
- **Fattura che raccoglie DDT o vendite** (passo DOC4b): **righe e fonti non cambiano**. Si cambiano pagamenti, trasporto, ordine d'acquisto, note e data; mandare `lines`, `discountPercentage` o `surchargePercentage` è `422 notAllowed`, e `documentType` può essere solo `TD24`. Le righe si ricalcolano da quelle salvate nella vendita: i totali non si spostano.
- **Senza righe.** Per ogni altra fattura le righe sono obbligatorie (`422 lines required`).
- **Errori in più.** `409 records unreadable` (le righe della vendita di una fattura che raccoglie non si possono rileggere), `409 fiscalState canceled` o `refunded` e `409 receiptType notInvoice` (la vendita), `409 payments refillNotCovered`; `422` per i pagamenti (`payments.details` `required`, `amountRequired`, `exceedsTotal`, `underTotal`), `lines`, `date`, `splitPayment`, le anomalie della fattura elettronica con hub (nulla cambia) e `number required` (un numero del legacy che non è un numero, in una serie nuova). Un documento di un tipo manuale ha invece le sue regole (sopra).

**Errori.** `401`, `403`, `404`, `409`, `412`, `422`, `429`, `503`.

## Note di credito (`/v1`, passo DOC5)

La nota di credito è un **documento e basta**: non crea né modifica mai una vendita (`saleId` e `saleTimestampId` si copiano dalla fattura, come faceva il legacy). Si fa con le stesse route dei documenti scritti a mano, `type: 'credit-note'`:

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/documents` | `documents:write` | crea (con `Idempotency-Key`) |
| `POST /v1/groups/{groupId}/documents/preview` | `documents:write` | calcola senza scrivere |
| `PUT /v1/groups/{groupId}/documents/{documentId}` | `documents:write` | modifica una nota non partita o scartata (`If-Match`) |
| `POST .../documents/{documentId}/resend`, `.../manual` | `documents:write` | come per la fattura |

La nota di credito non si elimina mai (`DELETE`: `409 type fiscal`).

**Da una fattura (`fromDocumentId`).** Il corpo ha `type`, `companyId`, `placeId`, `date`, `fromDocumentId` (una **fattura** del gruppo, dentro il perimetro del chiamante: altrimenti `404`, la stessa risposta per una fattura inesistente, di un altro gruppo, di un altro punto vendita o che non è una fattura) e, facoltativi, `creditLines`, `notes`, `prefixSuffix`, `loadStock`. Il server **copia** dalla fattura cliente, tipo cliente, righe con prezzo, sconto e aliquota **salvati** (mai riletti dal listino), sconto o maggiorazione sul documento (stessa percentuale, quindi una parte della fattura ha la stessa parte di sconto; uno salvato solo come importo è ripartito come sotto), pagamenti vuoti, magazzino, split payment: mandare `contactId`, `customerType`, `priceListId`, `lines`, `payments`, `splitPayment`, `storageId`, `warehouseRuleId`, `discountPercentage` o `surchargePercentage` è `422 notAllowed`. `companyId` e `placeId` devono essere quelli della fattura (`422 incorrect`). Il documento è `TD04`, ha la nota `Riferimento fattura N del gg-mm-aaaa` se l'utente non ne scrive una (il numero come stampato, il giorno nel fuso del punto vendita), e il suo XML cita la fattura (`DatiFattureCollegate`, dal campo `fromDocumentId`).

- **Totale o parziale.** Senza `creditLines` la nota è **totale**: ogni riga venduta (quantità diversa da zero, anche negativa) per intero, e **uguale alla fattura al centesimo**: righe (`records`) e totali (`totalTaxableWithoutDiscount`, `totalTaxable`, `totalTax`, `totalWithoutDiscount`, `total`, sconto o maggiorazione con `adjustmentType`, `discountPercentage`, `discountValue`) sono **copiati come la fattura li ha salvati**, anche se il motore li ricalcolerebbe diversamente (fatture del legacy); il riepilogo IVA del file lo ricava il worker da quei dati, quindi è quello della fattura. Nell'anteprima di una nota totale `totals` sono quelli della fattura, mentre `summary` e le righe sono i calcoli del motore (informativi). Con `creditLines: [{ index, qt }]` (da 1 righe) la nota riprende solo quelle e i suoi importi sono **quelli del motore** dai prezzi salvati: `index` è la posizione della riga nella fattura (parte da zero, nell'ordine delle righe della fattura; l'anteprima di una nota totale le elenca in `credit.lines` con le quantità), `qt` ha il **segno della quantità fatturata** e, in valore assoluto, va da 0 escluso alla quantità fatturata: per una riga fatturata con quantità negativa (un reso, un vuoto reso) `qt` è negativo, da `-0,000001` fino alla quantità fatturata (`invoiced ≤ qt < 0`); la quantità ripresa di una riga negativa è negativa e, col magazzino, la merce segue il segno (una quantità negativa scarica). `422`: `creditLines.N.index` `incorrect` (riga che non c'è, senza quantità, o ripetuta), `creditLines.N.qt` `exceedsInvoiced` (oltre la quantità fatturata della riga, o di segno opposto: **non** si sottraggono le note già fatte, si avvisa in anteprima) e `range`/`format` per `qt` zero o con più di 6 decimali, `creditLines` `notAllowed` senza `fromDocumentId`; `fromDocumentId` `records` se la fattura non ha righe copiabili e `adjustment` se il suo sconto sul documento non si può riprodurre (non dice se è sconto o maggiorazione o non ha l'imponibile su cui ripartirlo, per una nota parziale; o, per una totale, non ha neppure i totali da copiare).
- **Sconto sul documento salvato solo come importo** (`discountValue` senza `discountPercentage`, tipico del legacy). Una nota **totale** lo copia com'è. Una **parziale** ne prende la parte proporzionale all'imponibile ripreso: `importo × imponibile ripreso / imponibile della fattura prima dello sconto` (`totalTaxableWithoutDiscount`), diviso in centesimi tra le aliquote con `allocateProportionally` (resto maggiore) e mai sopra gli imponibili del documento (come il motore per una percentuale); ripreso tutto l'imponibile, l'importo intero; non si distribuisce mai sulle righe, nemmeno con `discountLines`. Se la quota è zero la nota non ha sconto (`adjustmentType` `null`).
- **Note già fatte.** Una fattura può avere più note di credito (anche due insieme: hanno numeri diversi). L'anteprima risponde con un blocco `credit { fromDocumentId, note, selection, lines, existing, warnings }`: `selection` le righe che la nota riprende, `lines` per ogni riga venduta `{ index, invoiced, credited, remaining }`, `existing` le note già fatte (`id`, `displayNumber`, `date`, `total`, la più recente per prima, al più 100) e `warnings: ['alreadyCredited']` se ce ne sono. **La creazione procede comunque**: l'avviso è per l'utente. Una nota del legacy (senza `floodCloud.credit`) conta come totale. Per una nota libera `credit` è `null`.
- **Fattura.** La fattura riceve `toDocumentId` = l'ultima nota; tutte le note si trovano da `fromDocumentId` (il dettaglio della fattura le elenca in `links.creditNotes`).
- **Numero.** Nella serie `credit-note` (propria, progressiva per azienda, punto vendita, sezionale e anno fiscale); il sezionale è quello del corpo, altrimenti quello del punto vendita. Un `prefixSuffix` che non è un sezionale dell'azienda è `422` (`prefixSuffix` / `incorrect`), nella creazione, nell'anteprima e nella modifica, come per gli altri documenti. Con un hub che può portare le fatture del gruppo la nota ha il suo `progressivo_invio` e va nella coda come la fattura (`sendStatus` `queued` o `notQueued`); senza hub `sendStatus` è `null`.
- **Totale positivo.** Una nota di credito ha il totale **sopra zero**: `422 total incorrect`, in anteprima (bloccante) e in creazione, per una nota libera con sconto totale o una parziale che riprende solo righe negative. Le righe negative restano ammesse dentro una nota il cui totale è positivo.
- **Fattura elettronica.** Prima di scrivere si costruisce e si valida come farà il worker: con hub, gli errori sono `422` (un dettaglio per campo e codice della regola), **nulla** si crea e **nessun numero** si consuma. Senza hub o con soli avvisi la nota si emette e le anomalie restano nel dettaglio.
- **Magazzino.** Solo se il gruppo ha il modulo magazzino: la merce torna con `stock.reconcileOrigin` (origine `document`, regola di carico di default del gruppo, magazzino della fattura). `loadStock: false` non carica (il default è `true`). Senza modulo `loadStock` si ignora e nessuna regola è richiesta.
- **Transazione.** Numero, documento, magazzino e collegamento sulla fattura sono una sola transazione del gruppo; il record della coda (altro database) si consegna dopo il commit, come per la fattura.
- **Idempotenza.** Oltre all'`Idempotency-Key` (la risposta del primo tentativo si ripete con il suo stato) la nota conserva `floodCloud.idempotencyId`, l'impronta SHA-256 di gruppo, chi chiede e chiave, sotto un indice **univoco parziale** del gruppo: se il record della chiave è scaduto la stessa richiesta trova la nota già fatta e risponde `200` con la stessa nota, mai un secondo documento né un secondo numero. L'`_id` della nota **non** deriva dalla chiave (è un `ObjectId` nuovo: la coda di invio, del cron del legacy e del worker, si legge in ordine di `_id`, che deve essere l'ordine di creazione). Una richiesta con la **stessa chiave ma un corpo diverso** (confronto con `floodCloud.idempotencyFingerprint`, SHA-256 del corpo in forma canonica) è `409` con `Idempotency-Key` `reused`, come per il middleware.

**Nota libera (senza `fromDocumentId`).** `contactId` obbligatorio (`422 required`), righe nel motore come un DDT (`lines`, sconto o maggiorazione, `customerType`, `priceListId`, `payments` facoltativi, `splitPayment` come per la fattura, `storageId` e `warehouseRuleId` se il magazzino è attivo), `TD04`, nessuna fattura e nessuna vendita (`saleId` `null`). Anche questa carica la merce (`loadStock`), con la regola di carico.

**Corpo.** Bloccati per tipo (`422 notAllowed`): `creditLines` e `loadStock` solo sulla nota di credito, `fromDocumentId` solo su fattura (preventivo o proforma), nota di credito e DDT-fattura come da DOC4b.

**Modifica (`PUT`).** Solo una nota che non è partita o è stata scartata (le stesse regole di `resend`: tabella di "Invio di nuovo e gestione manuale di una fattura"; `409 sendStatus` `manually` o `notResendable`). Il corpo è quello della creazione (anche `number`); non cambiano mai il punto vendita (`422 placeId immutable`), la fattura corretta (`fromDocumentId immutable`, e `fromDocumentId` presente solo se la nota ne aveva una), il cliente di una nota libera (`contactId immutable`), l'azienda e il tipo. Cambiano le righe riprese (`creditLines`), la data, la nota, il sezionale e `loadStock` (se manca resta quello della nota). Il magazzino si riconcilia **per differenza**: una quantità invariata non muove nulla, una cambiata muove solo la differenza (mai un secondo carico), `loadStock: false` restituisce la merce. Numero, `progressivo_invio` (riservato se manca), fattura elettronica, record della coda (`409 queue inFlight` se il worker lo tiene) e registro (`document.updated`) come per la fattura.

**`resend` e `manual`.** Valgono anche per la nota di credito: nessuna vendita da rileggere; azienda e cliente si rileggono, la fattura citata si rilegge dal documento (`fromDocumentId`). `actions { resend, edit, manual }` nel dettaglio segue le stesse regole.

**Registro delle attività.** `document.created` con `documentType: 'credit-note'`, `number` e, per una nota di fattura, `sourceType: 'invoice'`, `sourceCount: 1`, `sourceId`; mai valori né importi.

**Risposta.** Come la creazione di un documento (`201` con `Location` e `ETag`; `200` se ripetuta). Il dettaglio mostra `links.fromDocument` e, sulla fattura, `links.creditNotes`.

**Errori.** `401`, `403`, `404` (fattura), `409`, `412`, `422`, `429`, `503`.

**Per il server di punto vendita** la creazione della nota di una fattura del proprio punto vendita ha le sue route (contratto completo per chi sviluppa il negozio: `doc/Store-API.md` §4.13). Solo chiave di negozio (`auth: { kind: 'store', group: true }`, modulo `store-documents`; un utente riceve `403 FORBIDDEN`, `/public/v1` non le ha); azienda e punto vendita sono sempre quelli della chiave, una fattura di un altro punto vendita o di un altro gruppo è `404`.

| Route | Corpo / intestazioni | Risposta |
|---|---|---|
| `GET /v1/store-context/invoices/{documentId}` | — | `200` `{ id, displayNumber, date, total, lines[], creditNotes[] }` (righe con `index`, `invoiced`, `credited`, `remaining`); `404` se non è una fattura del punto vendita; `422` id non valido |
| `POST /v1/store-context/credit-notes` | `X-Operator-Id` (permesso `documents` dell'operatore, altrimenti `403 OPERATOR_NOT_ALLOWED`); corpo `{ timestampId, fromDocumentId, creditLines?, date?, notes?, prefixSuffix?, loadStock? }`, al più 64 KB | `201` la prima volta, `200` per lo stesso `timestampId` con lo stesso corpo, `409 timestampId reused` con un corpo diverso; `422` come la nota del backoffice |

Limiti: la scrittura condivide la regola `storeSalesWritePerStore` delle vendite (oltre ad `api:store`); registro delle attività `document.created` con attore il negozio e l'operatore nei metadati.

## Azioni dell'ordine a fornitore (`/v1`, passo DOC8a)

Due azioni sul documento `type: 'order'` (ordine a fornitore), che il backoffice mostra nel dettaglio. Entrambe `documents:write` (`documents.w`), solo `/v1` (`kind: 'user'`, `group: true`): **chiuse alla chiave di negozio** e a `/public/v1`. Stesso perimetro delle altre scritture dei documenti: PSA, D e SA nel gruppo, CA nelle proprie aziende, PA nei propri punti vendita; un ordine fuori perimetro o di un altro gruppo è `404`, chi ha solo `documents.r` riceve `403`. Su un documento che non è un ordine fornitore: `409` con `{ field: 'type', issue: 'notAllowed' }`.

| Route | Note |
|---|---|
| `POST /v1/groups/{groupId}/documents/{documentId}/logista-export` | senza corpo; `200` con il file `.xlsx`; al primo export imposta `downloaded: true` |
| `POST /v1/groups/{groupId}/documents/{documentId}/stock-load` | `If-Match` e `Idempotency-Key` obbligatori; corpo JSON facoltativo (fino a 1 KB); solo con il modulo magazzino del gruppo; `200` con il dettaglio e il nuovo `ETag`; imposta `movementCreated: true` |

**Perché `POST` e non `GET` per il file.** L'export cambia l'ordine (lo segna come scaricato): un `GET` non può avere effetti (`doc/API-Guidelines.md` §2). Il file è piccolo (al più 500 righe) e già compresso: nessun limite di export dedicato, vale il limite generale per utente.

**Export per Logista (`logista-export`).** Come faceva il legacy: un foglio `Sheet1` con le colonne `AAMS` e `Quantita`, un'unica riga per ogni riga dell'ordine che ha un codice.
- `AAMS` è il `code` della riga (il codice del prodotto, quello del listino dei tabacchi), tolti gli spazi ai bordi; resta testo (`007` non diventa `7`).
- `Quantita` è un numero: la quantità della riga divisa per il rapporto di conversione (`measureConversionRatio` memorizzato nella riga, altrimenti quello del prodotto) con al più 6 decimali, cioè **in unità di carico**; senza rapporto valido, uguale a 1, o per una riga libera, la quantità resta com'è. Una riga senza quantità valida vale `0`.
- Il nome del file è `order_<numero>.xlsx` (`order.xlsx` se l'ordine non ha un numero intero).
- **Righe senza codice.** Il legacy le scriveva con il codice vuoto (il fornitore non le può leggere). Qui **non sono nel file e non si perdono in silenzio**: l'intestazione `X-Skipped-Lines` ne elenca le posizioni (da 1, nell'ordine dell'ordine, separate da virgola) e il backoffice le mostra. Se **nessuna** riga ha un codice non c'è nulla da esportare: `422` con un dettaglio `lines.N.code` / `required` per ogni riga (al più 50), oppure `lines` / `required` se l'ordine non ha righe; l'ordine non viene segnato.
- **Risposta.** `200`, `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment`, `Cache-Control: no-store`, `ETag` del dettaglio **dopo** l'export (il prossimo `If-Match`).
- **Segno `downloaded`.** Solo al primo export (`floodCloud.operations` riceve `logistaExport`); gli export successivi danno lo stesso file e non scrivono. Il segno è condizionato sul documento letto: se l'ordine è cambiato nel frattempo `412` (si ripete). Il dettaglio mostra `flags.downloaded`.
- **Registro delle attività.** `document.logistaExported` a ogni export (metadati `documentType`, `number`, `lines`: righe del file, `skipped`: righe senza codice). Mai codici né quantità.
- **Errori.** `401`, `403`, `404`, `409 type notAllowed`, `412`, `422`, `429`.

**Carico a magazzino (`stock-load`).** Carica nel magazzino le righe dell'ordine con `stock.reconcileOrigin` (origine `{ kind: 'document', id }`) e segna l'ordine `movementCreated: true`, nella **stessa transazione** del gruppo.
- **Corpo** (`{}` se non serve): `storageId` (un magazzino del punto vendita dell'ordine) e `warehouseRuleId` (una regola di carico del gruppo: tipo `L`, segno `+`), entrambi facoltativi; chiavi sconosciute `422 unknown`.
- **Magazzino:** il `storageId` del corpo, altrimenti quello dell'ordine (scelto alla scrittura) se è ancora un magazzino del suo punto vendita, altrimenti quello delle casse del punto vendita. **Regola:** quella del corpo, altrimenti quella con cui l'ordine è stato scritto se è ancora di carico, altrimenti, come sceglieva la schermata del legacy, la regola di carico per i fornitori predefinita, poi una qualsiasi per i fornitori, poi la regola di carico predefinita, poi la prima di carico. (La regola delle casse **non** si usa: sarebbe quella del reso.)
- **Quantità:** ogni riga di prodotto, **in unità di carico come la riga la porta**: `qtLoad` per un ordine fatto in unità di carico (`useLoadMeasureUnit`), altrimenti la quantità di vendita, che il magazzino converte col rapporto del prodotto (come faceva il legacy). Le righe libere non muovono nulla; un prodotto non gestito a magazzino, un servizio o un kit sono trattati dal servizio del magazzino. Le anomalie del magazzino (prodotto mancante, regola mancante...) si conservano in `floodCloud.anomalies`.
- **Data e riferimento:** il movimento ha la data del carico; copia tipo, data e numero stampato dell'ordine come riferimento. Il movimento porta `supplierId` (il fornitore dell'ordine, solo se è ancora un contatto del gruppo, altrimenti `null`); il legame con l'ordine è il `documentId` del movimento, senza `warehouseMovementId`.
- **Concorrenza e ripetizione.** `If-Match` obbligatorio (`422` se manca o è malformato, come per le altre scritture dei documenti; `412` se superato o se l'ordine cambia durante la scrittura); la scrittura del segno è condizionata sul documento letto, quindi due richieste insieme muovono il magazzino una volta sola (l'altra `409` o `412`). Con la stessa `Idempotency-Key` e lo stesso corpo si riottiene la stessa risposta (stato, corpo ed `ETag`) senza un secondo carico; con corpo diverso `409 reused`; senza chiave `422`.
- **Il segno `movementCreated`.** Un ordine già caricato (`movementCreated: true` del legacy o di un carico precedente, o un movimento di magazzino con il suo `documentId`) dà `409` con `{ field: 'movementCreated', issue: 'loaded' }`; non si riscarica e, come già prima, non si elimina **né si sostituisce** (`PUT` dà lo stesso `409 movementCreated/loaded`). L'intestazione `X-Skipped-Lines` è esposta al browser (CORS).
- **Modulo magazzino.** La route richiede il modulo `warehouse` del gruppo: senza, `403 FEATURE_DISABLED` (come le altre route di modulo, per ogni ruolo).
- **Rifiuti sul corpo e sulle righe (`422`).** `storageId` / `incorrect` (non è un magazzino del punto vendita; stessa risposta per uno inesistente), `storageId` / `required` (nessun magazzino da usare), `warehouseRuleId` / `incorrect` (non è una regola di carico del gruppo) o `required` (il gruppo non ne ha), `lines` / `required` (nessuna riga di prodotto) e `lines` / `incorrect` (nessuna riga ha mosso il magazzino: prodotti non gestiti a magazzino o assenti; nulla si scrive). `409 placeId`/`companyId` `missing` per un ordine del legacy senza azienda o punto vendita.
- **Registro delle attività.** `document.stockLoaded` (metadati `documentType`, `number`, `movements`: movimenti scritti, `lines`: righe di carico). Mai quantità né prodotti.
- **Errori.** `401`, `403` (permesso o modulo), `404`, `409`, `412`, `422`, `429`.

**Indicatori e azioni nel dettaglio.** `flags.downloaded` e `flags.movementCreated` (già dal passo DOC1) cambiano con le due azioni. `actions` (prima solo per le fatture) ha ora cinque booleani: `{ resend, edit, manual, logistaExport, stockLoad }`. Per un ordine a fornitore `resend`, `edit` e `manual` sono `false`, `logistaExport` è `true` se almeno una riga ha un codice e `stockLoad` è `true` se il gruppo ha il modulo magazzino, l'ordine non è già caricato (`movementCreated`) e ha almeno una riga di prodotto; per le fatture e le note di credito `logistaExport` e `stockLoad` sono `false`; `actions` resta `null` per gli altri tipi. Come gli altri, sono un suggerimento: le azioni decidono di nuovo in modo atomico.

## Vendite in lettura (`/v1`, passo V1)

Le vendite sono scritte dal punto vendita (legacy) nella collection `sales` del database del gruppo; il nuovo backend le **legge soltanto** (nessuna scrittura né cancellazione; mapping in `doc/Data-Model.md`). Route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** né a `/public/v1`; permesso `sales:read`, dal modulo **Documenti** della matrice (`documents.r`) dentro il tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro). Nessuna funzione del gruppo richiesta. Errori comuni (`401`, `403`, `404`, `422`, `429`, `503`); nessun evento nel registro attività (sono letture).

**Perimetro, deciso dal server.** SA, D e PSA leggono tutto il gruppo; un **CA** solo le vendite con `companyId` in una delle **sue aziende**; un **PA** solo quelle con `placeId` in uno dei **suoi punti vendita**. Il perimetro si applica **sempre** a elenco, riepilogo e dettaglio e si combina con i filtri del client, che possono solo restringerlo: un `companyId` o `placeId` fuori dal perimetro dà **elenco vuoto** o **riepilogo a zero**, mai un errore che riveli che esiste; il dettaglio di una vendita fuori perimetro è `404`. `companyId` e `placeId` della vendita si confrontano come `ObjectId` **e** come testo (dati vecchi).

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/sales` | `sales:read` | elenco a cursore, dalla più recente |
| `GET /v1/groups/{groupId}/sales/summary` | `sales:read` | totali sugli stessi filtri |
| `GET /v1/groups/{groupId}/sales.csv` | `sales:read` | esportazione CSV con le righe (passo DOC9a), stessi filtri dell'elenco |
| `GET /v1/groups/{groupId}/sales.xlsx` | `sales:read` | la stessa tabella del CSV in un foglio XLSX (importi e quantità come numeri) |
| `GET /v1/groups/{groupId}/sales/{saleId}` | `sales:read` | dettaglio, `ETag` debole |
| `POST /v1/groups/{groupId}/sales/{saleId}/invoicing-reset` | `documents:write` | azzera «fatturato» di uno scontrino o di un addebito (passo DOC9a); `If-Match` obbligatorio |
| `POST /v1/groups/{groupId}/sales/invoicing-reset` | `documents:write` | azzeramento in blocco `{ "ids": [ … ] }` (1–100, limite 8 KB); `200` con `{ data: { results } }` |

**Filtri comuni (elenco e riepilogo).** Tutti facoltativi, ogni altro parametro è `422` (anche un operatore come `contactId[$ne]`, un valore ripetuto o un tipo sbagliato):

| Parametro | Valori | Significato |
|---|---|---|
| `contactId` | id di un contatto | le vendite di quel cliente (`customer._id` come `ObjectId` e come testo) |
| `companyId`, `placeId` | id | restringono all'azienda o al punto vendita (dentro il perimetro) |
| `from`, `to` | data ISO (`2026-05-01` o `2026-05-01T00:00:00Z`, UTC) | `from` **incluso**, `to` **escluso**; il client decide gli istanti (il backoffice mostra le date nel fuso del browser) |
| `receiptType` | `receipt`, `invoice`, `charge` | scontrino, fattura, addebito; `partitioned` (il conto madre di un tavolo diviso) **non è mai** elencato né contato |
| `fiscalState` | `none`, `canceled`, `refunded` | `none` = né annullata né resa; `refunded` include il reso parziale |
| `unpaid` | `true` | solo le vendite con importo non pagato > 0 |
| `invoiced` | `true` | solo le vendite incluse in una fattura differita (`status: 'invoiced'`) |
| `userId` | id di un utente | solo le vendite di quell'operatore (passo DOC9a; un utente di un altro gruppo o inesistente dà un elenco vuoto) |
| `payment` | `cash`, `electronic`, `cheque`, `tickets`, `prepaid` | solo le vendite con qualcosa pagato in quel modo (`cashAmount`, `electronicAmount`, `chequeAmount`, `ticketsAmount`, `paymentDiscountAmount` > 0; passo DOC9a) |
| `reportNumber`, `receiptNumber` | interi 0–999999999 | numero della chiusura (`fiscalReceiptInfo.reportNumber`) e dello scontrino (`fiscalReceiptInfo.number`); si combinano (passo DOC9a) |
| `totalMin`, `totalMax` | importi con al più 2 decimali (`12`, `12.5`) | intervallo del totale (`finalTotalCheckout`), estremi inclusi; `totalMax` sotto `totalMin` è `422` `totalMax`/`incorrect`; `totalMin=totalMax` è l'importo esatto del legacy (passo DOC9a) |
| `room` | testo 1–100 caratteri | solo gli **addebiti a una camera** di quella camera (`hotel.roomName`, confronto esatto); ammesso **solo con `receiptType=charge`**, altrimenti `422` `room`/`notAllowed` (passo DOC9a) |
| `table` | testo 1–100 caratteri | solo le vendite di quel tavolo (`table.originalTable.name`, confronto esatto; passo DOC9a) |
| `invoiceable` | `true` | solo le vendite che una fattura riepilogativa può raccogliere, **per quanto dice la vendita**: scontrino o addebito, fiscale, non annullato né reso, con importo non pagato > 0, non già raccolto. Il cliente e l'azienda della fattura li giudica la fattura (passo DOC9a) |
| `nonFiscal` | `exclude` (predefinito), `include` | le vendite non fiscali (il "Preventivo" del legacy, `sType`) si escludono salvo `include`. **In dubbio una vendita è non fiscale**: è fiscale solo con `sType` `false`, `null` o assente; qualunque altro valore (`true`, `'true'`, `1`, `'S'`…) la nasconde senza `include`. Vale anche per il dettaglio (sotto). **`include` richiede la modalità UM attiva sulla sessione** (`PUT /v1/me/stats-um`, passo ST5a): senza, elenco e riepilogo rispondono `403 UM_REQUIRED` |

**Un limite sempre presente.** Serve **`contactId`** oppure un periodo **completo**: senza `contactId` sono obbligatori **sia `from` sia `to`** (`422` `from`/`required` e `to`/`required`) e l'intervallo è **al più 1 anno** (`to` oltre `from` + 1 anno: `422` `to`/`maximum`); `to` non dopo `from` è `422` `to`/`incorrect`. Con `contactId` il periodo è facoltativo e può essere più lungo di un anno. Non esiste un elenco dell'intera collection. Le vendite senza una data valida non si leggono mai.

**`GET /v1/groups/{groupId}/sales`.** Query: i filtri sopra, `limit` 1–100 (20), `cursor` (opaco: un valore che il server non ha emesso è `422` `cursor`/`format`). `sort`: `date` (predefinito `-date`, dalla più recente), `number` (numero dello scontrino nella chiusura, `fiscalReceiptInfo.number`) e `total` (incasso finale, `finalTotalCheckout`), ciascuno anche con `-`; altro valore, ripetuto o vuoto `422`; il cursore vale solo per il `sort` che l'ha emesso (altrimenti `422` `cursor`/`format`); a pari valore decide `_id` nello stesso verso; una vendita senza il valore (nessuno scontrino fiscale, totale non numerico) viene prima in ascendente e ultima in decrescente. `date` usa l'indice `date, _id` (al contrario per l'ascendente); `number` e `total` si calcolano sull'insieme già limitato dai filtri (periodo di al più un anno, o il cliente), con il limite di 5 s (`503` oltre), al più 50 000 vendite (`422 sort tooMany`) e il limite `computed-sort:user` (vedi «Liste»). Risposta `{ data: [riga], page: { limit, next } }` (nessun `ETag`: `Cache-Control: no-store`). La riga:

```json
{
  "id": "…", "date": "2026-05-10T10:00:00.000Z", "receiptType": "receipt",
  "nonFiscal": false, "number": { "report": 101, "number": 1 },
  "fiscalState": null, "refunds": [ { "report": 3, "number": 9 } ],
  "unpaid": 0, "invoiced": false, "total": 10,
  "companyId": "…", "placeId": "…", "cashDesk": "Cassa 1",
  "operator": { "id": "…", "name": "Mario Rossi" }, "table": "T1", "room": null,
  "customer": { "id": "…", "displayName": "Acme Srl" },
  "invoiceable": false, "version": "…"
}
```

`receiptType` è `receipt`, `invoice`, `charge` o `null` (valore sconosciuto); `nonFiscal` è `true` per un "Preventivo"; `number` sono il numero del report (chiusura) e dello scontrino (`fiscalReceiptInfo.reportNumber` e `number`), `null` se la vendita non ne ha; `fiscalState` `null`, `canceled` o `refunded`; `refunds` un elemento per reso, con i numeri del suo scontrino (`null` dove mancano); `unpaid` l'importo non pagato (`0` se pagata); `invoiced` se è inclusa in una fattura differita; `total` è `finalTotalCheckout`; `cashDesk` il nome della cassa (`device.settings.name`); `operator` è l'utente **del gruppo** che ha venduto (una sola lettura degli utenti per pagina; `null` se non c'è più o è di un altro gruppo; il nome è nome e cognome in chiaro, altrimenti lo username); `table` il nome del tavolo; `customer` è `{ id, displayName }` dalla **copia del contatto memorizzata nella vendita** (ragione sociale, altrimenti nome e cognome in chiaro), `null` se la vendita non ha un cliente con id. Mai altri dati del cliente, il codice lotteria, la consegna, i ticket, il terminale di pagamento né le forme dismesse del legacy (`paymentType`, `cashAmountValue`, `XML`, `returnedGoods`). Letture **tolleranti**: un campo mancante o di tipo sbagliato è `null`, `0` o `[]` (un importo `NaN` o testuale è `0`), mai `500`.

**`GET /v1/groups/{groupId}/sales/summary`.** Query: i soli filtri (nessun `limit`/`cursor`: `422`). Risposta `{ data: { total, count, average, refunded } }`, importi nella valuta del gruppo (le vendite non hanno un campo valuta; il backoffice usa la prima valuta del gruppo), arrotondati a 2 decimali. L'insieme sono le vendite che passano i filtri **meno le annullate** (`fiscalState: canceled`) e i conti madre dei tavoli divisi; sono **incluse** addebiti, non pagate e fatturate. `count` = numero dell'insieme; `refunded` = la somma di `refund[].returnedGoodsValue.priceTaxed` delle vendite rese, **senza** i resi annullati (`refund[].canceled: true`, come nel dettaglio e nel CSV; il legacy li sommava); `total` = somma di `finalTotalCheckout` **meno** `refunded` (un reso parziale toglie solo la parte resa); `average` = `total / count` (`0` se `count` è `0`). I valori non numerici (testo, `NaN`, infiniti) valgono 0. È **una sola aggregazione** con `maxTimeMS` 5 s (`503` oltre). Limite noto: uno scontrino incluso in una fattura differita (TD24) può contare due volte (come nelle statistiche del legacy).

**`GET /v1/groups/{groupId}/sales/{saleId}`.** Query: solo `nonFiscal` (`exclude` predefinito | `include`; ogni altro parametro o valore è `422`). `saleId` non valido: `422`; inesistente, di un altro gruppo, **fuori perimetro**, conto madre di un tavolo diviso o **vendita non fiscale senza `nonFiscal=include`**: `404` (indistinguibile da una vendita inesistente). Senza la modalità UM attiva sulla sessione `include` è ignorato: una vendita non fiscale resta `404`. Con `include` una vendita non fiscale si legge (`nonFiscal: true`). **Modalità UM:** il segnale è il solo parametro `nonFiscal=include`, che il backoffice invia soltanto con la modalità UM attiva (7 clic sulla scritta "Flood Cloud"). Il server **non può verificare quel gesto** nel browser: il parametro è un segnale e **non un controllo d'accesso per ruolo** (chiunque abbia `sales:read` e conosca il parametro le legge); rischio residuo accettato dall'utente. Con `ETag` debole (`If-None-Match` → `304`). La risposta è la riga (con `refunds` esteso) più:

| Campo | Contenuto |
|---|---|
| `refunds` | `[ { report, number, date, amount, canceled } ]`: numeri dello scontrino del reso, data, importo reso (`returnedGoodsValue.priceTaxed`, `0` se non è un numero) e se il reso è stato annullato (non conta in `returnedValue` né in `returned`) |
| `products` | `[ { productId, code, name, quantity, unitPrice, discount, variants, index, returned } ]`, **al più 500 righe**: `index` posizione della riga (quella che nomina un reso), `returned` quantità già resa dai resi non annullati (rendibile ancora: `quantity - returned`); `name` nella lingua dell'utente, altrimenti la prima del nome; `unitPrice` con IVA; `discount` percentuale della riga; `variants` testo informativo dei modificatori (`+ Extra x2, - Cipolla`) o `null`; `productId` `null` per un prodotto libero |
| `productsCount` | quante righe ha la vendita (anche oltre le 500 mostrate) |
| `totals` | `{ total, taxable, tax, discount: { adjustment: 'discount' \| 'surcharge' \| null, percentage, value } }` |
| `payments` | `{ cash, electronic, cheque, tickets, fidelityCredit, unpaid }` (`fidelityCredit` = `paymentDiscountAmount`) |
| `fiscalReceiptInfo` | `{ date, report, number, amount }` o `null` |
| `fidelityCardCode` | codice della carta fedeltà usata, **solo con `fidelity:read`**; senza il permesso `null` |
| `fidelityCardUsed` | `true` se la vendita ha usato una carta (visibile a tutti, anche senza `fidelity:read`) |
| `note` | `savedCheckoutsNote` (al più 2000 caratteri) o `null` |
| `canceled` | `true` se la vendita è annullata (`fiscalState` `canceled`) |
| `returnedValue` | valore con IVA già reso dai resi non annullati (2 decimali), `0` senza resi |
| `serverCheck` | verifica del server fatta alla scrittura della vendita: `{ checkedAt, status: 'ok' \| 'differences' \| null, totals: [ { field, pos, server } ], lines: [ { index, code, pos, server } ], linesTruncated }` (`field`: `total`, `taxable`, `tax`, `payments`, `totalBeforeDiscount`; `pos` è il valore del punto vendita, `server` quello ricalcolato, `null` dove non c'è un numero; mai costi). `null` per una vendita del legacy o senza verifica |
| `anomalies` | `[ { at, operation, source: 'sale' \| 'stock' \| 'loyalty', code, productId, collectionId, type, ids, fields } ]` (al più le ultime 200, dalla più vecchia): solo i dati non personali salvati (`ids` le vendite non raccolte da una fattura differita, `fields` i percorsi della fattura fuori dominio); mai codici di carta né dati del cliente, con o senza `fidelity:read`. `[]` per una vendita del legacy |
| `invoice` | `null` se la vendita non ha fattura; altrimenti `{ documentId, number, prefixSuffix, year, sendStatus, notQueued, documentFound }`: numero, sezionale e anno dal riferimento della vendita (per una fattura del legacy dal documento, cercato per azienda, data e vendita), **`sendStatus` letto dal documento in `documents` del gruppo** (lo muove il consumatore della coda: `queued`, `notQueued`, lo stato dell'invio; `null` se il documento non ha stato, cioè non parte da qui, o non esiste); `notQueued` è `true` quando la fattura passa da un hub e non è ancora in coda; `documentFound` `false` se il documento non esiste più (riferimento rimasto) |
| `operations` | `[ { kind, at } ]` operazioni fatte da questo backend sulla vendita (`create`, `amend`, `refund`, `cancel`, …), dalla più vecchia, senza chi le ha fatte |

Con questi campi il client calcola le azioni ancora possibili: `canceled`, `nonFiscal`, `invoiced` (nella riga), `returned` per riga e `version` (`If-Match` delle scritture).

### Scontrini e addebiti (passo DOC9a)

Le pagine «Scontrini» e «Addebiti» del backoffice sono l'elenco delle vendite con `receiptType=receipt` e `receiptType=charge`: nessuna route nuova per l'elenco, i filtri sono quelli sopra. **Indicatori della riga** (quelli che mostrava il legacy, più due): `unpaid` («non riscosso»), `invoiced` («fatturato»), `fiscalState` con i numeri di `refunds` («annullato» e «reso»), `nonFiscal` («preventivo»), `room` (la camera di un addebito, `null` per le altre vendite), `invoiceable` (la vendita si può selezionare per una fattura riepilogativa) e `version` (la versione della vendita, la stessa del dettaglio: è l'`If-Match` delle sue scritture, senza leggere il dettaglio di ognuna). **Nessuna eliminazione fisica** di una vendita fiscale (il legacy la permetteva con `stats.w`: difetto non portato); l'unica eliminazione resta quella del preventivo non fiscale (`DELETE`, passo VS4b).

**Selezione verso la fattura.** Il backoffice mostra la selezione solo sulle righe con `invoiceable: true` (o filtra con `invoiceable=true`) e manda gli id a `POST /v1/groups/{groupId}/documents` con `saleIds` (da 1 a 100, passo DOC4b), con l'azienda e il cliente della fattura: lì si giudicano `companyMismatch` e `customerMismatch` (una vendita senza cliente va a qualunque cliente) e `409 invoiced` per una vendita già raccolta nel frattempo. Una vendita fuori dal perimetro o non fiscale è `404`.

**`GET /v1/groups/{groupId}/sales.csv`.** Permesso `sales:read`, **stessa query dell'elenco** (stessi filtri, stesse regole del periodo, `nonFiscal=include` solo con la modalità UM) **senza** `limit` e `cursor` (`422`). Risposta `200`, `text/csv; charset=utf-8` con BOM, `Content-Disposition: attachment; filename="sales_<data>.csv"`, `Cache-Control: no-store`, separatore `;`, fine riga CRLF, scritta **in streaming** a lotti di 200 vendite, dalla più recente. **Al più 20 000 vendite**: oltre `413 PAYLOAD_TOO_LARGE` prima del primo byte (si restringono i filtri). **Un solo export per volta per utente** in questo processo (un altro `429`) e il bucket `documents-export:user` dei documenti (`429` con `Retry-After`): condiviso con l'esportazione dei documenti. Colonne (una sola forma per scontrini e addebiti, le colonne del legacy unite): `ID`, `DATA`, `ORA` (fuso italiano), `AZIENDA`, `PUNTO VENDITA`, `DISPOSITIVO`, `UTENTE`, `TIPO` (`Scontrino`, `Addebito`, `Fattura`, `Preventivo`, e per i resi `Annullo` o `Reso`), `NUMERO` (`chiusura-scontrino` a 4 cifre, vuoto senza numeri), `CAMERA`, `CLIENTE`, `CONTANTI`, `ELETTRONICO`, `ASSEGNO`, `TICKETS`, `PREPAGATO`, `NON RISCOSSO`, `IMPONIBILE`, `TASSE`, `SCONTO`, `TOTALE`, `TAVOLO`, una colonna vuota, poi `ID PRODOTTO`, `QUANTITÀ`, `NOME` (nella lingua dell'utente), `PREZZO UNITARIO`, `PREZZO x QT`, `SCONTO %`, `CATEGORIE`. Un rigo per la vendita, uno per ogni suo prodotto e, per una vendita annullata o resa, uno per ogni suo reso **non annullato** (tipo `Annullo` o `Reso`, importi del reso) con i prodotti resi (il legacy scriveva anche i resi annullati: difetto corretto). Importi con la virgola, nessun separatore delle migliaia; un testo che un foglio leggerebbe come formula (`=`, `+`, `-`, `@`) ha un apice davanti e uno che contiene `;`, virgolette o a capo è tra virgolette. Errori: `401`, `403`, `404`, `413`, `422`, `429`, `503`.

**`GET /v1/groups/{groupId}/sales.xlsx`.** Gemella di `sales.csv`: stessa tabella (stesse 30 colonne e righe: vendita, prodotti, resi), stessa query e stessi filtri, permesso `sales:read`, stesso perimetro, stesso limite di 20 000 vendite (`413` prima del primo byte), stesso bucket `documents-export:user` e **un solo export per volta per utente, CSV e XLSX insieme** (`429`). Risposta `200`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="sales_<data>.xlsx"`, `Cache-Control: no-store`, in streaming; un solo foglio `Vendite` con intestazioni in grassetto e bloccate. `DATA`, `ORA`, `NUMERO` e gli altri testi sono testo (un testo che un foglio leggerebbe come formula ha un apice davanti); gli importi (`CONTANTI`, `ELETTRONICO`, `ASSEGNO`, `TICKETS`, `PREPAGATO`, `NON RISCOSSO`, `IMPONIBILE`, `TASSE`, `SCONTO`, `TOTALE`, `PREZZO UNITARIO`, `PREZZO x QT`, `SCONTO %`) e la `QUANTITÀ` sono **numeri**; una cella che la riga non usa è vuota. Errori: `401`, `403`, `404`, `413`, `422`, `429`, `503`.

**`POST /v1/groups/{groupId}/sales/invoicing-reset`** (azzeramento in blocco). Body `{ "ids": [ … ] }` (1–100 id, nessun'altra chiave, limite 8 KB), permesso `documents:write`. Per ogni id la stessa funzione della route singola (perimetro del ruolo, fiscale, tipo, stato, scrittura condizionata, evento `sale.invoicingReset`), con la versione letta dal server in quel momento al posto dell'`If-Match` (la scrittura la ricontrolla: una vendita cambiata nel frattempo è `conflict`). Risposta `200` `{ data: { results: [{ id, outcome: "reset" } | { id, outcome: "skipped", issue }] } }` nell'ordine degli id, ripetuti tolti; `issue`: `notFound` (inesistente, di un altro gruppo, fuori perimetro, non fiscale o conto madre di un tavolo diviso), `forbidden`, `notAllowed` (è una fattura), `notInvoiced` (non è raccolta), `conflict`. Nessuna `Idempotency-Key`. Rate limit `bulk-write:user` (default 20 al minuto per utente, condiviso con l'eliminazione in blocco dei documenti). Errori: `401`, `403`, `404` (gruppo), `422`, `429`.

**`POST /v1/groups/{groupId}/sales/{saleId}/invoicing-reset`.** Azzera lo stato «fatturato» (`status: 'invoiced'` diventa `null`, come il legacy) di uno scontrino o di un addebito raccolto da una fattura riepilogativa, per correggere un errore o rifatturare (decisione 12 del passo DOC). Permesso **`documents:write`** (il permesso dei documenti, come l'azzeramento dei DDT), **`If-Match` obbligatorio** (l'`ETag` forte `"<version>"`: la `version` della riga o del dettaglio della vendita) e nessun corpo: la conferma è l'azione stessa, come `invoicing-reset` dei documenti. Il perimetro è quello del ruolo (CA le sue aziende, PA i suoi punti vendita). Risposta `200` `{ data: { id, invoiced: false, version } }` con il nuovo `ETag`. Non cambia altro della vendita (le righe, i pagamenti, il magazzino) **né la fattura che l'aveva raccolta**: il collegamento tra vendita e fattura non è memorizzato sulla vendita. La scrittura è condizionata alla versione letta e allo stato ancora «fatturato»: di due azzeramenti insieme vince uno solo (l'altro `412`). Errori: `401`, `403` (senza `documents:write`; chiave di negozio e API pubbliche non hanno la route), `404` (vendita inesistente, di un altro gruppo, fuori perimetro, non fiscale o conto madre di un tavolo diviso), `409` (`status`/`notInvoiced` se non è raccolta, `receiptType`/`notAllowed` per una fattura), `412` (versione non corrente), `422` (`If-Match` mancante o malformato, id non valido), `429`. **Registro delle attività:** `sale.invoicingReset` (categoria dati, risorsa la vendita, metadati `receiptType` e `total`; nessun dato del cliente).

**Indice.** Per leggere gli acquisti di un cliente senza scorrere la collection, il server crea sul gruppo l'indice `{ customer._id: 1, date: 1 }` (nome `customer._id_1_date_1`, parziale sulle vendite con un cliente: lo stesso del CRM; dal 2026-12-09 sostituisce `customer._id_1_date_-1`, che non si crea più e, dove esiste, viene eliminato dal server una volta costruito il nuovo): **a runtime**, insieme all'indice dell'elenco e dell'export `{ date: -1, _id: -1 }` (nome `date_-1__id_-1`, dal 2026-12-10), al primo elenco, riepilogo o export delle vendite di quel gruppo, con o senza `contactId` (una volta per gruppo e per processo, **senza far attendere la richiesta**, che procede con il suo `maxTimeMS` e con il piano di prima finché l'indice non è pronto) e alla creazione del cliente (onboarding). È la **prima eccezione**, decisa dall'utente, alla regola "nessun indice sulle collection delle vendite". Un indice già presente con un altro nome o in costruzione è un `info` nel log (e non si ritenta); ogni altro errore è un `error` nel log con il gruppo e il tipo di errore, mai dati, e la creazione si **ritenta** a una lettura successiva dopo almeno **10 minuti**. L'indice parte dalla prima richiesta di qualunque utente con `sales:read`, e l'utente MongoDB del backend deve poter eseguire `createIndex` sui database dei gruppi.

**Limiti noti.** Le vendite con un cliente creato al volo al POS restano senza `customer._id` (difetto del legacy): non compaiono negli acquisti del cliente. La riga mostra la copia del contatto memorizzata nella vendita, non il contatto attuale.

## Stato dei tavoli (`/v1`, passi TV2 e TV3)

I conti aperti dei tavoli sono scritti dal punto vendita (legacy, `POST …/ms/rooms/sync-status`) nella collection `rooms` del database del gruppo, **distinta da `places.rooms[]`** (la configurazione di sale e tavoli): un documento per tavolo con il conto aperto completo. Il backoffice (passo TV2) **legge soltanto** e **cancella i conti di un punto vendita**; la **scrittura** e il ripristino li fa il server di punto vendita con la chiave di negozio (passo TV3, sotto e `doc/Store-API.md` §4.12). Mapping in `doc/Data-Model.md`, sezione `rooms`. Le route di gruppo di questa parte sono sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** né a `/public/v1`.

**Permessi e funzione.** `tableStates:read` (da `places.r`) per elenco, riepilogo e dettaglio; `tableStates:clear` (da `places.w`) per la pulizia. Tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro); **mai** `E`, mai la chiave di negozio. Tutte le route richiedono la funzione **`rooms`** del gruppo: spenta, `403 FEATURE_DISABLED` per ogni ruolo (PSA e D compresi), dopo il controllo del gruppo e del permesso. Errori comuni: `401`, `403` (permesso mancante o `FEATURE_DISABLED`), `404`, `422`, `429`, `503`.

**Perimetro, deciso dal server.** SA, D e PSA leggono tutto il gruppo; un **CA** solo i conti con `companyId` in una delle **sue aziende**; un **PA** solo quelli con `placeId` in uno dei **suoi punti vendita**. Il perimetro viene **solo** dall'autenticazione, si applica sempre a elenco, riepilogo, dettaglio e pulizia e si combina in `$and` con i filtri del client, che possono solo restringerlo: un `companyId` o `placeId` fuori perimetro dà **elenco vuoto** o **riepilogo a zero**, mai un errore che riveli che esiste. `companyId` e `placeId` del conto si confrontano come `ObjectId` **e** come testo (dati del legacy). Un conto il cui `_id` **non è un `ObjectId`** (il `sync-status` del legacy può scriverlo come testo) è **ignorato** da elenco, riepilogo e dettaglio.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/table-states` | `tableStates:read` | elenco a cursore, per nome del tavolo |
| `GET /v1/groups/{groupId}/table-states/summary` | `tableStates:read` | coperti e totale sugli stessi filtri |
| `GET /v1/groups/{groupId}/table-states/{tableStateId}` | `tableStates:read` | dettaglio di un conto |
| `DELETE /v1/groups/{groupId}/places/{placeId}/table-states?confirm=true` | `tableStates:clear` | pulizia dei conti di un punto vendita, `204` |

**L'id cambia a ogni sincronizzazione.** `tableStateId` è l'`_id` del documento, e il `sync-status` del legacy cancella e **ricrea** tutti i conti del punto vendita a ogni invio: un `404` sul dettaglio dopo una sincronizzazione è **atteso**, non un errore. Il client non deve conservare l'id oltre la schermata: si riapre dall'elenco aggiornato (l'aggiornamento è solo manuale, come nel legacy). Per riconoscere lo stesso tavolo tra due letture si usano `placeId` e `tableId`.

**Filtri comuni (elenco e riepilogo).** Tutti facoltativi; ogni altro parametro è `422` (anche un operatore come `status[$ne]`, un valore ripetuto o un tipo sbagliato):

| Parametro | Valori | Significato |
|---|---|---|
| `companyId`, `placeId` | id (24 caratteri esadecimali) | restringono all'azienda o al punto vendita (dentro il perimetro) |
| `roomId` | testo `[a-z0-9]`, 1–40 caratteri | la sala (`table.originalTable.roomId`, uguale a `places.rooms[].id`; in produzione 25–32 caratteri) |
| `status` | `FREE`, `BUSY`, `PREBUSY`, `RESERVED`, `PREBILLING_REQUEST`, `PREBILLING`, `WAITING`, `WAITING_PAYMENT`, `ENDMEAL`, `LOCKED_PRODUCTS`, `PAID` | lo stato del tavolo (`table.status`) |

Non esiste ricerca libera, e non serve un limite di periodo: i conti aperti sono pochi (in produzione al più 129 per punto vendita) e il perimetro li limita.

**`GET /v1/groups/{groupId}/table-states`.** Query: i filtri sopra, `limit` 1–100 (predefinito 50), `cursor` (opaco: un valore che il server non ha emesso per questo ordine è `422` `cursor`/`format`), `sort` (`name` predefinito, `-name`, `total`, `-total`: nome del tavolo o totale del conto, poi `_id`; un valore mancante o non valido ordina per primo; altro è `422` `enum`). Risposta `{ data: [riga], page: { limit, next } }`, `Cache-Control: no-store`. La riga:

```json
{
  "id": "…", "placeId": "…", "placeName": "Bar Centrale",
  "roomId": "k3j9x2m1q8", "roomName": "Sala", "tableId": "p4n7c1z6b2", "tableName": "T1",
  "configuredSeats": 4, "covers": 3, "status": "BUSY", "total": 42.5,
  "openedAt": "2026-12-04T11:30:00.000Z", "updatedAt": "2026-12-04T12:05:10.250Z",
  "subtablesCount": 0
}
```

| Campo | Contenuto |
|---|---|
| `id` | l'`_id` del conto (cambia a ogni sincronizzazione, vedi sopra) |
| `placeId`, `placeName` | punto vendita del conto e suo nome, letto dalle **copie** dei punti vendita del gruppo (cestinati compresi, una sola lettura per pagina); `null` dove manca |
| `roomId`, `roomName` | sala del tavolo e suo nome (da `places.rooms[]`); `null` se la sala non c'è più nella configurazione |
| `tableId`, `tableName` | tavolo (`table.originalTable.id` e `.name`), `null` dove mancano |
| `configuredSeats` | i posti configurati del tavolo (`table.originalTable.seats`), `null` se non è un numero |
| `covers` | i **coperti** del conto: somma di `qt` delle righe con `code` `000-seats`, **calcolata dal database** (le righe non lasciano mai il database nell'elenco); un `qt` non numerico vale `0` |
| `status` | uno dei valori di `status`, `null` se il valore salvato è sconosciuto |
| `total` | quanto deve il cliente (`finalTotalCheckout`), `0` se manca o non è un numero finito |
| `openedAt` | apertura del tavolo (`table.startDate`, che il legacy salva come **testo**: si legge come testo, data o epoch), ISO 8601 UTC; `null` se non è leggibile come data |
| `updatedAt` | ultimo salvataggio del conto da parte del POS (`savedTimestamp`, millisecondi), ISO 8601 UTC; `null` se manca. Il client lo usa per segnalare i conti fermi da molto tempo (circa il 57% dei conti in produzione è fermo da più di 30 giorni) |
| `subtablesCount` | quanti sottotavoli ha il conto (`table.subtables`), `0` se non è una lista |

Letture **tolleranti**: un campo mancante o di tipo sbagliato è `null`, `0` o `[]`, mai `500`.

**`GET /v1/groups/{groupId}/table-states/summary`.** Query: i soli filtri (`limit`, `cursor`, `sort`: `422`). Risposta `{ data: { covers, total } }`, `total` nella valuta del gruppo, entrambi arrotondati a 2 decimali. Somma **l'intero filtro nel perimetro**, non la pagina: è **una sola aggregazione** con `maxTimeMS` 5 s (`503` oltre); senza conti `{ covers: 0, total: 0 }`. I valori non numerici (testo, `NaN`, infiniti) valgono `0`.

**`GET /v1/groups/{groupId}/table-states/{tableStateId}`.** Nessun parametro di query (ogni parametro è `422`); `tableStateId` non valido: `422`. Inesistente, **di un altro gruppo**, **fuori perimetro**, con `_id` non `ObjectId` o già ricreato da una sincronizzazione: `404` identico. La risposta è la riga più:

| Campo | Contenuto |
|---|---|
| `note` | nota del tavolo (`table.note`, al più 2000 caratteri), `null` se manca |
| `operator` | `{ id, name }` dell'utente che ha aperto il tavolo (`table.userId`), `null` se il conto non lo indica; `name` (nome e cognome in chiaro, altrimenti lo username) è letto dagli utenti **del gruppo**, `null` se l'utente non c'è più o è di un altro gruppo |
| `customerName` | **solo il nome visualizzato** del cliente (nome e cognome per `customerType` `1`, altrimenti ragione sociale; al più 200 caratteri); `null` senza cliente o se il testo è nel formato cifrato del legacy |
| `consumed` | quanto è stato ordinato, con IVA, **senza** coperti e servizio (somma di prezzo × quantità delle righe) |
| `service` | il servizio (riga `000-service`, prezzo con IVA), `0` se manca |
| `lines` | `[ { code, name, qt, price, exit, sendState, variants } ]`, **al più 500 righe**; sono escluse le righe dei coperti (`000-seats`) e del servizio (`000-service`) e quelle di una variante di prodotto. `name` è un oggetto `{ lingua: testo }` (solo testi, al più 20 lingue); `price` è il prezzo unitario con IVA; `exit` la portata (intero o `null`); `sendState` è `sent` (inviata), `notSent` (da inviare, anche con `sent` assente) o `locked` (riga bloccata dal POS, `sent: null`); `variants` è `{ plus, minus, info }`, ciascuno `[ { name, qt, price } ]`, al più 50 per tipo |
| `linesCount` | quante righe ha il conto da mostrare (anche oltre le 500 restituite) |

Il dettaglio legge solo una **allowlist** di campi: **mai** pagamenti, dati del cliente oltre il nome, carta fedeltà, `delivery`, `hotel`, `reservation`, `appointment`, il dispositivo (`device`, che nel legacy contiene i dati dell'azienda e le credenziali dei provider) né `floodCloud`. Risposta `Cache-Control: no-store`, senza `ETag`.

**`DELETE /v1/groups/{groupId}/places/{placeId}/table-states?confirm=true`.** Cancella **tutti** i conti aperti del punto vendita (anche quelli con `placeId` testuale), e nient'altro. Poiché i conti sono anche il **backup** da cui il POS ripristina i tavoli del server locale ("roomsDownload"), la cancellazione **fa perdere quel backup**: il client deve avvisarlo nella conferma. Query: `confirm=true` **obbligatorio** (mancante o con altro valore: `422`, **prima** di toccare dati); ogni altro parametro è `422`. `placeId` non valido: `422`. Il punto vendita deve esistere nel gruppo (ammesso anche uno **nel cestino**) e stare nel perimetro di chi chiama; altrimenti `404` identico (inesistente, di un altro gruppo o fuori perimetro: un PA non pulisce un altro punto vendita, un CA solo quelli delle sue aziende). Risposta `204` senza body: il numero di conti eliminati **non** è nella risposta, solo nell'evento. Il repository costruisce sempre il filtro con il `placeId` (un filtro vuoto o senza punto vendita non esiste: lo vieta un test strutturale), quindi **non c'è** una pulizia di tutto il gruppo, a differenza del legacy.

- **Rate limit:** `table-states-clear:user`, **10 pulizie all'ora per utente** (valore fisso, non configurabile), consumate prima del lavoro, oltre a `api:user`, `api-hour:user` e `api-day:user`: oltre `429 RATE_LIMITED` con `Retry-After`. Le letture hanno solo i limiti standard di `/v1`.
- **Evento nel registro attività** (`GET /v1/activity-log`, categoria `data`): `tableStates.cleared`, risorsa `place` con l'id del punto vendita, esito `success`, metadati `placeId`, `companyId` e `deleted` (numero di conti eliminati; mai dati dei conti). Una pulizia **interrotta dal timeout** (`503`) registra lo stesso evento con esito `failure` e metadati `placeId` e `companyId` (senza `deleted`: una parte dei conti potrebbe essere già stata eliminata); `404` e `422` non lasciano eventi. Le letture non producono eventi.
- **Errori `503`:** ogni lettura e la cancellazione hanno `maxTimeMS` 5 s; oltre, `SERVICE_UNAVAILABLE` senza dettagli.

**Limiti noti.** Il conto è il documento del legacy: possono esserci **duplicati** dello stesso tavolo (43 tavoli compaiono più di una volta in produzione), che l'elenco mostra tutti e il riepilogo somma tutti. I conti di un punto vendita **eliminato definitivamente** restano nel gruppo, sono visibili a chi ha il perimetro (SA, D, PSA) e **non si possono pulire dal backoffice** (la pulizia richiede il punto vendita; decisione aperta nel passo TV5). Finché il legacy è acceso, il suo `sync-status` ricrea i conti a ogni invio (rischi in `doc/Security-Model.md`).

### Route del server di punto vendita (`/v1/store-context/table-states`, passo TV3)

Il server di punto vendita scrive, ripristina e cancella i conti aperti con la **chiave di negozio** (D-24). Tre route `auth: { kind: 'store', group: true }` della sola superficie `/v1` (mai `/public/v1`, mai un utente: `403 FORBIDDEN`), modulo `backend/src/modules/store-table-states/`. Contratto per chi sviluppa il negozio, con esempi completi, in `doc/Store-API.md` §4.12; qui il riferimento con i dettagli interni. **`companyId` e `placeId` vengono dalla chiave**, mai dal corpo, dal percorso o dalla query; nessun `X-Operator-Id` (operatore passante dichiarato, come `operatorInBody` delle vendite: lo `userId` del conto è del POS e non autorizza nulla); **nessuna funzione del gruppo richiesta** (la funzione `rooms` si controlla solo sulle route del backoffice, decisione 9); le scritture non producono eventi nel registro attività. Catena di una scrittura: chiave di negozio (`api:store`, `STORE_DISABLED`) → accesso al gruppo → `tableId` (`422`) → limite delle scritture (`429`) → operatore passante → lettura del corpo (`413`, `415`, `422`).

| Route | Corpo / query | Risposta |
|---|---|---|
| `PUT /v1/store-context/table-states/{tableId}` | busta `{ savedAt, checkout }`, `application/json`, al più **8 MB** | `200` `{ "data": { "status": "saved" \| "stale" } }` |
| `GET /v1/store-context/table-states` | `limit` 1–20 (default 20), `cursor` (`ObjectId` esadecimale); altro `422` | `200`, `data` `[{ tableId, savedAt, checkout }]`, `page` `{ limit, next }`, `Cache-Control: no-store` |
| `DELETE /v1/store-context/table-states/{tableId}` | — | `204`, anche se il tavolo non c'è |

**`tableId`.** `^[a-z0-9]{1,40}(-[0-9]{1,3})?$` (al più 44 caratteri; il suffisso è quello dei sottotavoli), dichiarato in `text` della route e validato dal builder subito dopo il gruppo, **prima** del corpo (`STORE_TEXT_PATH_PARAMETERS`). Nel `PUT` deve essere uguale a `checkout.table.originalTable.id` (`422` `checkout.table.originalTable.id` / `incorrect`).

**Busta e validazione (a due livelli).** Schema `object` senza proprietà sconosciute: `savedAt` intero ≥ 1 (millisecondi dell'orologio del POS) e `checkout`. `savedAt` oltre l'ora del server più **5 minuti** è `422` (`savedAt` / `maximum`). **Livello 1, sul conto intero ricevuto** (`device` e campi scartati compresi, che non si salvano): oggetto, al più 15 livelli (16 con la busta) e 400.000 valori, solo tipi JSON, numeri finiti, Unicode ben formato nei testi e nelle chiavi, nessuna chiave con `$`, `.`, NUL o nome di prototipo (`422` al percorso `checkout` con `issue` `tooDeep`, `tooMany`, `type`, `forbiddenKey`, `format`); chiavi riservate `_id`, `companyId`, `placeId`, `groupId`, `floodCloud` ⇒ `422` `checkout.<chiave>` / `notAllowed`; `table.originalTable.id` valido; `products` e `returnedGoods` liste; `customer` oggetto o `null`. **Livello 2, su ciò che si conserva** (dopo la riduzione): in più testi di al più 1.000 caratteri e liste di al più 2.000 elementi (`422` `checkout.<chiave>` / `tooMany`). Un errore non riporta mai il valore ricevuto.

**Riduzione (decisioni 12, 13, 17, 18, 21 e 22).** Il conto si riduce a un'allowlist: le chiavi di stato del primo livello (`ICheckout` meno `device`, più `savedTimestamp`; `table` intero e i blocchi vuoti restano), per le righe solo lo stato (identità, `price`, `qt`, stato di invio e uscita, `sent: null` incluso) e la composizione scelta fino a 3 livelli, per il cliente i soli campi che il POS legge (senza `birthDate`). Si scartano **in silenzio** `device`, `tableFromParent`, `localSavedTimestamp`, le chiavi sconosciute, i campi del catalogo delle righe e, dai blocchi conservati interi, `metadata.document`, `transactions[].cardPan` e `payments[].metadata.mac`. Le liste complete delle chiavi sono in `doc/Store-API.md` §4.12 e nel codice (`store-table-states.allowlists.ts`). **La stessa riduzione si applica alla lettura**: un conto del legacy, con tutto il catalogo nelle righe, esce leggero come uno nuovo.

**Scrittura (`PUT`).** In **una transazione** del database del gruppo: (1) legge `floodCloud.savedAt` del conto con la chiave `<placeId>|<tableId>` del punto vendita; se `savedAt` del corpo è ≤ di quello salvato risponde `stale` **senza scrivere nulla** (nemmeno le eliminazioni); (2) elimina i conti del **legacy** dello stesso tavolo (senza `floodCloud.key` di tipo testo, con `placeId` come `ObjectId` o come testo); (3) se il tavolo non aveva alcun conto, conta i conti del punto vendita (al più 200): con 200 già presenti ⇒ `409 CONFLICT` `tableId` / `tableStatesLimit` (annulla la transazione); (4) `replaceOne` con upsert sul filtro `{ placeId, floodCloud.key }` (l'`_id` si conserva), documento nella forma del legacy: chiavi ridotte, `companyId` e `placeId` come `ObjectId` dalla chiave, `floodCloud: { v: 1, key, savedAt, storeKeyId }`. Il repository rifiuta ogni campo che non sia in `ROOMS_OWNED_FIELDS`. **Tetto morbido:** il controllo e la scrittura non sono atomici tra tavoli diversi, quindi due tavoli nuovi concorrenti possono superare 200 di poco.

**Indice univoco e `503`.** Prima di ogni scrittura una **guardia** (una volta per gruppo e per processo) crea fuori dalla transazione i due indici della collection `rooms` (`doc/Data-Model.md`) e **verifica con `listIndexes`** che quello univoco esista con il nome, la chiave, `unique` e il filtro parziale giusti; se non c'è la scrittura risponde `503 SERVICE_UNAVAILABLE` e **non salva nulla** (un errore reale si riprova dopo 10 minuti, non a ogni scrittura). Gli stessi indici si creano all'onboarding del gruppo. **`E11000`:** se un `PUT` concorrente dello stesso tavolo nuovo ha scritto per primo, la transazione si ripete una volta (diventa una sostituzione o `stale`); se anche la ripetizione fallisce, la chiave è tenuta da un conto di un **altro punto vendita** (chiave falsificata dal legacy) e la risposta è `409 CONFLICT` `tableId` / `tableStateConflict`, **senza toccare quel documento**.

**Lettura (`GET`).** Solo i conti del punto vendita della chiave (`placeId` come `ObjectId` e come testo, legacy compreso), ordinati per `_id`, `limit + 1` documenti con `maxTimeMS` 5 s e `allowDiskUse`. La lettura usa una **proiezione puntata**: dalle chiavi dell'allowlist giù fino alle chiavi di ogni riga e del cliente, così `device`, il catalogo delle righe e l'account del cliente di un conto del legacy non lasciano mai il database; `metadata` si legge con `$unsetField` di `document`; un `customer` `null` si riconosce con un campo calcolato. Un documento senza `_id` `ObjectId` o con un id di tavolo non valido si **salta**. `savedAt` è `floodCloud.savedAt`, altrimenti `savedTimestamp`, altrimenti l'istante dell'`_id`; `checkout.savedTimestamp` è sempre un numero in millisecondi. `page.next` è l'`_id` dell'ultimo conto della pagina (esadecimale) o `null`.

**Cancellazione (`DELETE`).** `deleteMany` con `{ $or: [ { placeId (ObjectId o testo), 'table.originalTable.id': tableId }, { 'floodCloud.key': '<placeId>|<tableId>' } ] }`: il secondo ramo libera la chiave anche se il documento che la porta ha un altro `placeId` (rischio dichiarato in `doc/Security-Model.md` §11-quater). Il filtro contiene sempre il punto vendita della chiave.

**Rate limit.** Scritture (`PUT` e `DELETE`): bucket `store-table-states-write:store`, **300 al minuto per chiave** (`RATE_LIMIT_STORE_TABLE_STATES_WRITE_PER_STORE`, 1–1.000.000), dichiarato nella route (`rateLimit`) e consumato prima dell'operatore e del corpo; oltre `429 RATE_LIMITED` con `Retry-After`. Le letture hanno solo `api:store` (600 al minuto per chiave).

**Errori.** `401`; `403 STORE_DISABLED` (punto vendita non operativo) e `403 FORBIDDEN` (un utente); `409` `tableStatesLimit` e `tableStateConflict`; `413`; `415`; `422`; `429`; `503`. Nessuna route restituisce `404` (un tavolo che non c'è è `204` per la cancellazione e assente dal ripristino).

**Ordine delle chiamate e un solo scrittore.** Il cloud **non ha lapidi**: un `PUT` vecchio dopo un `DELETE` fa ricomparire il tavolo, e il legacy acceso (`sync-status`) ricrea o svuota i conti con la chiave di gruppo. Le regole per il negozio (un solo scrittore per punto vendita, chiamate serializzate e in ordine, lettura di tutte le pagine prima di svuotare i tavoli locali, ricostruzione delle righe dal catalogo) sono in `doc/Store-API.md` §4.12.

## Registro sale (`/v1`, passo RS)

Il registro sale è l'elenco in **sola lettura** degli eventi che le casse scrivono mentre gli operatori lavorano ai tavoli (cancellazioni di prodotti e tavoli, riduzioni di prezzo e quantità, sconti sul totale, preconti, spostamenti, consegne, prenotazioni). I dati stanno nella collection `logs_rooms` del database del gruppo, **scritta solo dal legacy** (dal POS, se il punto vendita ha i log attivi) e conservata **circa 30 giorni**: il backend la legge soltanto (`doc/Data-Model.md`). Due route sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** né a `/public/v1`; nessun dettaglio e nessuna scrittura.

**Permesso e funzione.** `roomsLog:read` (da `logs.r`), tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro); **mai** `E`. Entrambe le route richiedono la funzione **`rooms`** del gruppo: spenta, `403 FEATURE_DISABLED` per ogni ruolo. Errori comuni: `401`, `403` (permesso mancante o `FEATURE_DISABLED`), `404` (gruppo inesistente o non accessibile), `422`, `429`, `503` (lettura oltre il tempo massimo).

**Perimetro, deciso dal server.** Come lo stato dei tavoli: SA, D e PSA leggono tutto il gruppo, un **CA** solo gli eventi con `companyId` in una delle sue aziende, un **PA** solo quelli con `placeId` in uno dei suoi punti vendita. Il perimetro viene solo dall'autenticazione e sta sempre in `$and` con i filtri del client, che possono solo restringerlo: un `companyId` o `placeId` fuori perimetro dà **elenco vuoto** (o un CSV con la sola intestazione). `companyId`, `placeId` e `userId` si confrontano come `ObjectId` **e** come testo (dati del legacy). Un evento il cui `_id` non è un `ObjectId` è ignorato.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/rooms-log` | `roomsLog:read` | elenco a cursore, dal più recente; limite `rooms-log:user` 60/min |
| `GET /v1/groups/{groupId}/rooms-log/export` | `roomsLog:read` | CSV in stream degli stessi filtri; limite `rooms-log-export:user` 5/min, uno alla volta per utente |
| `GET /v1/groups/{groupId}/rooms-log/export.xlsx` | `roomsLog:read` | gemella XLSX dell'export CSV (stessa tabella); stessi limiti, condivisi con il CSV |

### GET /v1/groups/{groupId}/rooms-log

**Query** (allowlist: ogni altro parametro, e ogni operatore, è `422`):

| Parametro | Tipo | Note |
|---|---|---|
| `from`, `to` | data ISO 8601 | **obbligatorie**; `date >= from` e `date < to`; `to` dopo `from` (`422` `to` `incorrect`); al più **31 giorni** (`422` `to` `maximum`) |
| `companyId`, `placeId` | `ObjectId` | |
| `roomId` | testo `[a-z0-9]{1,40}` | sala del tavolo dell'evento **oppure**, per uno spostamento, del tavolo di partenza o di arrivo |
| `tableId` | testo `[a-z0-9]{1,40}` con suffisso `-N` opzionale | tavolo dell'evento, di partenza o di arrivo |
| `operatorId` | `ObjectId` | l'utente che ha eseguito l'operazione |
| `operation` | enum | i 17 eventi sotto, più `sent_delete_product` e `notsent_delete_product` (`delete_product` con prodotto già inviato / non inviato) |
| `limit` | 1–200, predefinito 50 | |
| `cursor` | opaco | ordinamento fisso: data decrescente, poi id (nessun `sort`, nessun `q`) |

Eventi: `move_products`, `delete_table`, `auto_delete_table`, `delete_product`, `quantity_change`, `price_change`, `request_prebilling`, `print_prebilling`, `discount_on_total`, `unlock_table`, `closing_table`, `rework_sale`, `rework_sale_table`, `delete_saved_checkout`, `delivery_takeaway_delete`, `delivery_takeaway_delete_product`, `table_reservation_delete`.

**Risposta `200`**: `{ "data": [riga…], "page": { "limit", "next" } }`. Ogni campo della riga può essere `null` (lettura tollerante dei dati del legacy); gli importi sono numeri con decimali come li scrive il POS, arrotondati a 2 cifre (quantità e valore modificato a 3).

```json
{
  "id": "675000000000000000000001",
  "date": "2026-12-04T19:42:10.000Z",
  "operation": "delete_product",
  "companyId": "…", "placeId": "…", "placeName": "Trattoria Centro",
  "operator": { "id": "…", "name": "Anna Verdi" },
  "table": { "id": "k3f…", "name": "T12", "roomId": "a9c…", "roomName": "Sala interna", "status": "BUSY" },
  "total": 84.5, "totalWithoutDiscount": 84.5, "discountPercentage": null, "discountValue": null,
  "customerName": "Mario Rossi",
  "product": { "name": "Pizza margherita", "quantity": 1, "price": 7.5, "sent": true },
  "modification": null,
  "message": "Ordine sbagliato",
  "move": null, "reservation": null, "delivery": null
}
```

- `operation`: il valore scritto dal POS; uno non previsto esce solo se è un testo `[a-z_]{1,64}`, altrimenti `null`.
- `operator`: `id` dell'utente dichiarato dal POS e `name` risolto **solo tra gli utenti del gruppo** (`null` se non c'è).
- `table.status`: uno degli 11 stati del tavolo dello stato dei tavoli.
- `customerName`: **solo il nome visualizzato** del cliente del conto; nessun altro dato del cliente.
- `modification`: la nuova quantità o il nuovo prezzo (`quantity_change`, `price_change`).
- `move` (solo `move_products`): `{ from, to, products: [{ name, quantity }], productsCount }`, con `from` e `to` nella forma `{ id, name, roomId, roomName }`; al più 50 prodotti, `productsCount` è il totale.
- `reservation` (solo `table_reservation_delete`): `{ dateFrom, seats }`. `delivery`: `{ date, orderNumber }`.
- Mai in uscita: righe del conto, pagamenti, altri dati del cliente, carta fedeltà, dispositivo e ogni altro campo del conto salvato nel log.

### GET /v1/groups/{groupId}/rooms-log/export

Stessi filtri dell'elenco (senza `limit` e `cursor`), stesso permesso, stessa funzione, stesso perimetro e stessi campi. Risposta `200` `text/csv; charset=utf-8` in stream (BOM, separatore `;`, `Content-Disposition: attachment; filename="registro-sale-AAAA-MM-GG.csv"`, `Cache-Control: no-store`), righe dalla **più vecchia** alla più recente. Colonne: `Data` (ISO 8601 UTC), `Azienda`, `Punto vendita`, `Operatore`, `Evento` (etichetta italiana), `Sala`, `Tavolo`, `Stato tavolo`, `Dettagli`, `Totale`, `Cliente`, `Motivazione`. Ogni cella di testo è neutralizzata contro le formule dei fogli di calcolo.

- Oltre **50.000 righe** la risposta è `413 PAYLOAD_TOO_LARGE` (nessun file troncato): si restringono periodo o filtri.
- `429 RATE_LIMITED`: oltre 5 esportazioni al minuto per utente (`RATE_LIMIT_ROOMS_LOG_EXPORT_PER_USER`) o con un'altra esportazione dello stesso utente ancora in corso.
- Gli errori che precedono il primo byte (`413`, `422`, `503`) sono nell'envelope JSON; un errore a file iniziato chiude la connessione.

### GET /v1/groups/{groupId}/rooms-log/export.xlsx

Gemella XLSX di `rooms-log/export` (il CSV resta a `…/export`, invariato): stessi filtri (senza `limit` e `cursor`), stesso permesso `roomsLog:read`, stessa funzione `rooms`, stesso perimetro (CA le sue aziende, PA i suoi punti vendita), stesso tetto di **50.000 righe** (`413 PAYLOAD_TOO_LARGE` prima del primo byte), stesse regole di `422` e stessi limiti: bucket `rooms-log-export:user` (5 al minuto, **condiviso con il CSV**) e **un solo export alla volta per utente, CSV e XLSX insieme** (`429 RATE_LIMITED`). Chiusa alla chiave di negozio. Risposta `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` in stream, `Content-Disposition: attachment; filename="registro-sale-AAAA-MM-GG.xlsx"`, `Cache-Control: no-store`. Un foglio, `Registro sale`, con le stesse 12 colonne e righe del CSV (dalla più vecchia); sono testo tutte le colonne tranne `Totale`, che è un **numero** (cella vuota se manca).

## Ordini delle integrazioni (`/v1`, passo OI)

Gli **ordini delle integrazioni** sono gli ordini di consegna, asporto e ordinazione al tavolo (self-ordering) che i provider (`flood`, `yellgo`, `leggimenu`…) consegnano al punto vendita. Stanno nella collection `integration_orders` del **database del gruppo** (`doc/Data-Model.md`), scritta e ripulita dal servizio di integrazione del legacy (`ms-integration-service`): il nuovo backend **non riceve ordini dai provider, non li notifica e non ha WebSocket**. Il backoffice li **legge soltanto**; il server di punto vendita con la chiave di negozio li legge, li crea o sostituisce, li prende in carico e li elimina (sotto e `doc/Store-API.md` §4.16). Modulo `backend/src/modules/integration-orders/` (backoffice) e `backend/src/modules/store-integration-orders/` (negozio). Nessuna route è su `/public/v1`.

**Storico.** Il servizio di integrazione rimuove gli ordini **già ricevuti** dopo circa **3 giorni**: l'elenco non è un archivio e un ordine vecchio può non esserci più (`404`). Non c'è alcun tetto al numero di ordini di un punto vendita.

### Route del backoffice

Tutte `auth: { kind: 'user', group: true }` con il permesso **`integrationOrders:read`** (da `places.r`, come `tableStates:read`). Tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro); **mai** `E`, mai la chiave di negozio (`403 FORBIDDEN`), non in `STORE_PROFILE`. **Nessuna funzione del gruppo richiesta** (gli ordini sono sia al tavolo sia in consegna). Errori comuni: `401`, `403`, `404`, `422`, `429`, `503`. Le risposte hanno `Cache-Control: no-store` (contengono dati dei clienti), senza `ETag`.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/integration-orders` | `integrationOrders:read` | elenco a cursore, dal più recente |
| `GET /v1/groups/{groupId}/integration-orders/{orderId}` | `integrationOrders:read` | dettaglio in sola lettura |

**Perimetro, deciso dal server.** SA, D e PSA leggono tutto il gruppo; un **CA** solo gli ordini con `placeId` in un punto vendita delle **sue aziende**; un **PA** solo quelli dei **suoi punti vendita**. Il perimetro viene solo dall'autenticazione, si applica a elenco e dettaglio e si combina in `$and` con i filtri, che possono solo restringerlo: un `companyId` o `placeId` fuori perimetro dà **elenco vuoto**, mai un errore che riveli che esiste. `placeId` dell'ordine si confronta come `ObjectId` **e** come testo esadecimale (dati del legacy). Un ordine con `_id` non `ObjectId` è **ignorato**.

**`GET /v1/groups/{groupId}/integration-orders`.** Query in allowlist (ogni altro parametro, un valore ripetuto o un operatore come `status[$ne]` è `422`):

| Parametro | Valori | Significato |
|---|---|---|
| `limit` | 1–100 (predefinito 50) | dimensione della pagina |
| `cursor` | opaco | un valore che il server non ha emesso per questo ordine è `422` `cursor`/`format` |
| `sort` | `-date` (predefinito), `date` | per `insertDate`, poi `_id` |
| `companyId` | id | i punti vendita di quell'azienda nel gruppo, letti dal server (al più 1.000) e intersecati con il perimetro |
| `placeId` | id | un punto vendita (dentro il perimetro) |
| `provider` | `[a-z0-9_-]`, 1–40 caratteri | il provider, testo grezzo |
| `status` | `new`, `received`, `canceled` | stato derivato (sotto) |
| `type` | `table`, `delivery` | `table`: `tableId` testo non vuoto; `delivery`: tutto il resto (consegna e asporto) |
| `from`, `to` | ISO 8601 | estremi inclusi su `insertDate`, `from` ≤ `to` (`422` altrimenti) |

**Stato derivato dai flag.** `canceled` se `canceled === true`; altrimenti `received` se `received === true`; altrimenti `new`. I filtri corrispondono: `canceled` ⇒ `canceled: true`; `received` ⇒ `received: true` e `canceled` diverso da `true`; `new` ⇒ `received` e `canceled` diversi da `true`.

Risposta `{ data: [riga], page: { limit, next } }`. La riga:

```json
{
  "id": "6571a4f3c2b8e90012ab34cd", "placeId": "6571a4f3c2b8e90012ab3401", "placeName": "Bar Centrale",
  "provider": "flood", "reference": "ORD-1042", "type": "table", "tableId": "t12",
  "status": "new", "insertedAt": "2026-12-09T11:30:00.000Z", "deliveryDate": null,
  "customerName": "Mario Rossi", "prepaid": false, "itemsCount": 2, "total": 17.5
}
```

| Campo | Contenuto |
|---|---|
| `id` | `_id` dell'ordine |
| `placeId`, `placeName` | punto vendita e suo nome, letto dalle **copie** dei punti vendita (cestinati compresi, una lettura per pagina); `null` dove manca |
| `provider`, `reference` | provider (testo grezzo, tutti quelli presenti) e riferimento dell'ordine; `null` se mancano |
| `type`, `tableId` | `table` se ha un `tableId` testuale non vuoto, altrimenti `delivery`; `tableId` `null` per le consegne |
| `status` | `new`, `received` o `canceled` (sopra) |
| `insertedAt`, `deliveryDate` | `insertDate` e data di consegna, ISO 8601 UTC; `null` se mancano o non sono date |
| `customerName` | **solo il nome** del cliente; nessun altro dato personale nell'elenco |
| `prepaid` | `true` solo se il flag è `true` |
| `itemsCount` | numero di righe prodotto (senza le varianti; le righe scartate dalla regola del totale contano) |
| `total` | **totale dichiarato** (sotto); `null` se non calcolabile |

Letture **tolleranti**: un campo mancante o di tipo sbagliato è `null`, `false`, `0` o `[]`, mai `500`.

**Totale dichiarato.** È il totale **che l'ordine dichiara**, non quello che la cassa otterrà (sconto di listino, prodotti non in catalogo e sconto ricalcolato sull'intero tavolo possono dare un importo diverso): il client lo scrive nella pagina. Calcolo esatto in centesimi interi (decimale più breve del numero, mai `x * 100`), `r2(x)` = arrotondamento commerciale a 2 decimali, mezzo in su (lontano da zero):
- riga prodotto = `r2(r2(price) × qt)`; un prodotto con `price < 0` è **scartato** (le sue varianti no);
- riga variante = `r2(r2(price) × q)`, con `q` la `qt` della variante se è un numero diverso da 0, altrimenti la `qt` del **prodotto padre** (mai moltiplicata per la quantità del padre); le varianti `p` (extra) e `i` (informazione) contano sempre, la `m` (rimozione) solo se `price < 0`; ogni altro tipo o riga non oggetto è scartato;
- `gross = r2(somma delle righe)`; `total = gross − r2(discountValue)` se `0 < discountValue ≤ gross`, altrimenti `total = gross` (uno sconto non numerico non è uno sconto);
- se `products` non è una lista, o una riga che conta ha `price` o `qt` non numerici o non finiti, **`gross` e `total` sono `null`**: mai un numero inventato (anche se la somma non è rappresentabile).

**`GET /v1/groups/{groupId}/integration-orders/{orderId}`.** Nessun parametro di query (`422`); `orderId` non valido: `422`. Inesistente, **di un altro gruppo**, **fuori perimetro**, con `_id` non `ObjectId` o già rimosso dal servizio di integrazione: `404 NOT_FOUND` identico. La risposta è la riga più:

| Campo | Contenuto |
|---|---|
| `storeOrderId` | l'id scelto dal negozio, se l'ordine l'ha creato il negozio con questo backend |
| `deliveryProviderReference`, `deliveryType`, `deliveryProvider`, `providedProvider`, `priceListId` | testi, `null` se mancano |
| `note` | nota dell'ordine, al più 2000 caratteri |
| `discountValue` | sconto dichiarato (`0` se manca o non è un numero) |
| `gross` | somma delle righe prima dello sconto (regola sopra) |
| `customer` | `{ id, name, telephone, email, address, fidelityCode }` (testi o `null`; `address` solo se è un testo), `null` se l'ordine non ha cliente |
| `products` | `[ { productId, name, price, quantity, variants } ]`, al più **200 righe** e **50 varianti** per riga; `variants` `[ { productId, name, price, quantity, type } ]` con `type` `p`, `m`, `i` o `null`; `price` unitario con IVA in unità di valuta; `name` dal **catalogo del gruppo** (`products`, **una sola** query con `$in` e proiezione del nome, nella lingua dell'utente; `null` se il prodotto non c'è) |
| `payments` | `[ { amount, type, channel, date } ]`, al più **20**; `date` testo, numero o ISO 8601 secondo come è stato scritto |
| `paid` | somma degli `amount` numerici dei pagamenti, ognuno arrotondato a 2 decimali; `0` senza pagamenti; **`null`** se la somma non è rappresentabile |
| `receivedAt`, `outcome`, `reason`, `updatedAt` | presa in carico del negozio (ISO 8601, `applied`/`discarded`/`error`, motivo) e ultima modifica; `null` se mancano |

Il dettaglio legge solo una **allowlist** (proiezione fissa): **mai** `requestRaw` (la copia del corpo del provider), né la chiave `floodCloud.key`, né altri dati del provider. I dati personali (nome, telefono, e-mail, indirizzo, nota) **non finiscono mai nei log né nel registro attività**; le letture non producono eventi.

- **Errori `503`:** ogni lettura ha `maxTimeMS` 5 s; oltre, `SERVICE_UNAVAILABLE` senza dettagli.
- **Rate limit:** solo i limiti standard di `/v1`.

### Route del server di punto vendita (`/v1/store-context/integration-orders`, passo OI)

Il server di punto vendita legge, crea o sostituisce, prende in carico ed elimina gli ordini del **proprio** punto vendita con la **chiave di negozio** (D-24). Sei route `auth: { kind: 'store', group: true }` della sola superficie `/v1` (mai `/public/v1`, mai un utente: `403 FORBIDDEN`). Contratto per chi sviluppa il negozio, con esempi completi, in `doc/Store-API.md` §4.14. **`placeId` e gruppo vengono dalla chiave**, mai dal corpo, dal percorso o dalla query; nessun `X-Operator-Id` (operatore passante: le scritture sono automatiche); nessuna funzione del gruppo richiesta; nessun evento nel registro attività (conterrebbe dati dei clienti). Catena di una scrittura: chiave di negozio (`api:store`, `STORE_DISABLED`) → accesso al gruppo → `orderId` (`422`) → limite delle scritture (`429`) → lettura del corpo (`413`, `415`, `422`).

| Route | Corpo / query | Risposta |
|---|---|---|
| `GET /v1/store-context/integration-orders` | `limit` 1–100 (predefinito 100), `cursor` (`ObjectId`), `received`, `canceled` (`true`/`false`), `origin` (`public`), `open` (`true`), `from`, `to` | `200`, `data` `[ordine]`, `page` `{ limit, next }`, `no-store` |
| `GET /v1/store-context/integration-orders/{orderId}` | — | `200` `data` ordine; `404` |
| `PUT /v1/store-context/integration-orders/{orderId}` | corpo sotto, `application/json`, al più **256 KB** | `201` alla creazione, `200` alla sostituzione, `data` ordine |
| `PUT /v1/store-context/integration-orders/{orderId}/receipt` | `{ outcome?, reason? }`, al più 4 KB, anche senza corpo | `204`; `404` |
| `PUT /v1/store-context/integration-orders/{orderId}/status` (passo OP3) | `{ status, reason?, eta? }`, al più 4 KB | `204`; `404`; `409` |
| `DELETE /v1/store-context/integration-orders/{orderId}` | — | `204`, anche se non c'era |

**`{orderId}` e risoluzione.** Testo `^[A-Za-z0-9_.:-]{1,64}$`, dichiarato in `text` della route e validato dal builder prima del corpo (`orderId` è in `STORE_TEXT_PATH_PARAMETERS`; `422` altrimenti). Si risolve **sempre dentro il punto vendita della chiave**: (1) il documento con `floodCloud.key = <placeId>|<orderId>` (ordine creato dal negozio); (2) altrimenti, se `orderId` è un `ObjectId` esadecimale di 24 caratteri, il documento con quell'`_id` e **senza** `floodCloud.key` (ordine scritto da un provider). Mai un documento di un altro punto vendita: `404` identico a "non esiste".

**Lettura.** Elenco in ordine di `_id` crescente (`limit + 1`, `maxTimeMS` 5 s, `allowDiskUse`), `placeId` come `ObjectId` e come testo; i flag: `received=true` ⇒ `received: true`, `received=false` ⇒ campo assente o diverso da `true` (stesso per `canceled`); `from`/`to` su `insertDate`. L'elemento (proiezione puntata, mai `requestRaw` né la chiave):

```
{ id, storeOrderId, provider, reference, deliveryProviderReference, tableId, priceListId, deliveryDate,
  deliveryType, deliveryProvider, providedProvider,
  customer: { id, fidelityCode, name, telephone, email, address } | null, note, prepaid, discountValue,
  products: [{ productId, price, qt, variants: [{ productId, price, type, qt }] }],
  payments: [{ id, date, channel, type, amount, products: [{ qt, name, price }], metadata: { tip, tipAmount } }],
  received, canceled, receivedAt, outcome, reason, insertDate, updateDate }
```

Ogni valore mancante o di tipo sbagliato è `null` (flag `false`, sconto `0`, liste vuote); `payments` solo con le chiavi dell'allowlist. Al più 200 righe, 50 varianti, 20 pagamenti.

**Corpo del `PUT`** (allowlist stretta: ogni altra chiave è `422` `unknown`; `_id`, `id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `requestRaw`, `insertDate`, `updateDate`, `storeOrderId` sono `422` `notAllowed` qualunque valore; un campo `null` vale assente):

| Campo | Regola |
|---|---|
| `products` | **obbligatorio**, 1–200 righe `{ productId (ObjectId esadecimale), price (numero finito, −1e9..1e9), qt (> 0, ≤ 1e6), variants? (≤ 50: { productId, price −1e9..1e9, type p/m/i, qt 0..1e6 }) }` |
| `provider` | `[a-z0-9_-]{1,40}`; predefinito `flood` alla creazione; su un ordine esistente, se assente resta quello salvato |
| `reference`, `deliveryProviderReference` | testo ≤ 200 |
| `tableId` | `[A-Za-z0-9_-]{1,40}` (presente = ordine al tavolo) |
| `priceListId` | testo ≤ 64 |
| `deliveryDate` | ISO 8601 |
| `deliveryType` | `[a-z0-9_-]{1,40}` |
| `deliveryProvider`, `providedProvider` | testo ≤ 80 |
| `customer` | `{ id ≤ 64, fidelityCode ≤ 64, name ≤ 200, telephone ≤ 40, email ≤ 254, address ≤ 500 }` |
| `note` | testo ≤ 2000, **ammessi a capo e tabulazione** |
| `prepaid` | boolean, predefinito `false` |
| `discountValue` | numero 0..1e9, predefinito `0` |
| `payments` | ≤ 20: `{ id ≤ 100, date ISO, channel ≤ 80, type ≤ 40, amount (−1e9..1e9), products (≤ 200: { qt 0..1e6, name ≤ 200, price −1e9..1e9 }), metadata { tip, tipAmount: −1e9..1e9 } }` |
| `received` | boolean, **predefinito `true`**: un ordine scritto dal negozio è già in suo possesso e il servizio di integrazione non deve riconsegnarlo |
| `canceled` | boolean, predefinito `false` |

I testi a riga singola rifiutano (`422` `format`) i caratteri di controllo, i separatori di riga e i caratteri invisibili o di formattazione bidirezionale; `note` ammette solo a capo e tabulazione. Un errore non riporta mai il valore ricevuto.

**Semantica di sostituzione.** Il `PUT` **sostituisce** i campi posseduti: un opzionale assente si **toglie**. Il server imposta `updateDate` a ogni scrittura, e alla sola creazione `placeId` (dalla chiave), `insertDate`, `floodCloud.key` (`<placeId>|<orderId>`) e `floodCloud.storeOrderId`; **`placeId` non si riscrive su un ordine esistente** (un ordine di provider con `placeId` testuale resta tale). `received: false` e `canceled: false` **tolgono** il campo (come il legacy, dove un flag è `true` o assente). I campi non posseduti sopravvivono (`requestRaw`), come `floodCloud.receivedAt`, `outcome` e `reason`. Un ordine di un provider risolto per `_id` resta senza chiave. L'operazione è **una sola** per tentativo (`findOneAndUpdate`) con filtro che contiene **sempre** `placeId`; una chiave duplicata in una gara tra due creazioni si ripete come sostituzione; se anche la ripetizione è duplicata la chiave è tenuta da un ordine di un altro punto vendita, che **non si tocca**: `409 CONFLICT` `orderId` / `orderConflict`. Nessuna `Idempotency-Key` né `If-Match`: il `PUT` è idempotente per costruzione.

**Indice univoco e `503`.** Prima di una scrittura che crea una **guardia** (una volta per gruppo e per processo) crea e **verifica con `listIndexes`** gli indici di `integration_orders` (`doc/Data-Model.md`); senza l'indice univoco parziale su `floodCloud.key` la scrittura risponde `503` e non salva nulla (un guasto si riprova dopo 10 minuti). Gli stessi indici si creano all'onboarding del gruppo. Una scrittura che supera `maxTimeMS` (5 s) risponde `503`.

**Presa in carico (`…/receipt`).** Idempotente: imposta `received: true`; `floodCloud.receivedAt` **solo la prima volta**; `outcome` (`applied`, `discarded`, `error`) e `reason` (testo ≤ 200, a riga singola) sono **sostituiti** dall'ultima chiamata che li indica (altrimenti restano). Corpo opzionale, sconosciuti `422`; `204`; `404` se l'ordine non è del punto vendita.

**Eliminazione.** Elimina fisicamente il documento risolto (con la chiave o per `_id` di provider) **del punto vendita della chiave**; `204` sempre. Il filtro di cancellazione contiene sempre `placeId` (costruttore unico che rifiuta un filtro senza punto vendita).

**Ordini delle API pubbliche (passo OP3).** Si riconoscono da `floodCloud.origin: 'public'`; campi, tabella degli stati ed errori in `doc/Store-API.md` §4.16.
- `…/status` fa una sola scrittura condizionata allo stato di partenza; se un'altra scrittura arriva prima, rilegge e decide sul nuovo stato. Imposta `floodCloud.receivedAt` alla prima chiamata e non genera eventi.
- `PUT` e `receipt` rispondono `409` `orderId` / `publicOrder`; `DELETE` porta l'ordine a `canceled`, mai lo elimina.
- **`received: true` non si scrive mai** su questi ordini, perché il servizio legacy elimina i documenti con quel flag. Presa in carico, filtro `received` e stato mostrato nel backoffice si basano su `floodCloud.receivedAt`.

**Rate limit.** Scritture (`PUT`, `receipt`, `status`, `DELETE`): bucket `store-integration-orders-write:store`, **300 al minuto per chiave** (`RATE_LIMIT_STORE_INTEGRATION_ORDERS_WRITE_PER_STORE`, 1–1.000.000), dichiarato nella route e consumato prima del corpo; oltre `429 RATE_LIMITED` con `Retry-After`. Le letture hanno solo `api:store` (600 al minuto per chiave).

**Errori.** `401`; `403 STORE_DISABLED` (punto vendita non operativo) e `403 FORBIDDEN` (un utente); `404` (lettura e presa in carico di un ordine non del punto vendita); `409` `orderConflict`; `413` (oltre 256 KB, 4 KB per la presa in carico); `415` (non JSON); `422`; `429`; `503`.

**Limiti dichiarati.** Nessuna ricezione dai provider, nessuna notifica ai provider (un ordine annullato o ricevuto dal negozio non avvisa nessuno), nessun WebSocket. Il servizio di integrazione del legacy continua a scrivere gli stessi documenti e rimuove gli ordini ricevuti dopo circa 3 giorni, **anche quelli scritti dal negozio** (nascono `received: true`). Ipotesi da verificare in produzione: il database del gruppo usato da questo backend coincide con quello di `ms-integration-service`.

## Calendario e appuntamenti (`/v1`, passo CAL)

Il calendario di un punto vendita: appuntamenti dei clienti ed eventi generici, nella collection `calendar` del database del gruppo (la stessa che leggono e scrivono il backoffice e il POS del legacy, che continuano a funzionare). Riscrittura del servizio `ms-calendar-service` **con l'algoritmo corretto** (impostazioni lette dal database, fuso orario del punto vendita, turni dell'operatore intersecati con gli orari di apertura, controllo anti-doppia prenotazione al salvataggio) e con la **modifica e lo spostamento** di un appuntamento, che il legacy non aveva. Il widget pubblico di prenotazione è **fuori** da questo passo. Il backend **non invia e-mail né notifiche**.

Tutte le route sono sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), richiedono la **feature `appointments`** del gruppo (`403 FEATURE_DISABLED` se spenta, per ogni ruolo) e il permesso `calendar:read` (letture e `POST availability`) o `calendar:write` (scritture), dal modulo `calendar` della matrice (`r` e `w`). **Non sono aperte alla chiave di negozio né a `/public/v1`.** Il perimetro lo calcola il server: PSA, D e SA vedono tutti i punti vendita del gruppo, CA quelli delle proprie aziende, PA il proprio; un punto vendita fuori perimetro, cestinato o inesistente è `404`, come un evento che vi appartiene. Il ruolo E non accede.

**Limiti di frequenza** (fissi nel codice, non variabili d'ambiente; oltre al limite generale per utente; applicati prima di leggere il corpo; `429 RATE_LIMITED` con `Retry-After`): `POST …/availability` **120 al minuto per utente** (`calendar-availability:user`); tutte le scritture (`POST`, `PATCH`, `DELETE`) **60 al minuto per utente** in un solo contatore (`calendar-write:user`).

**Dati del cliente.** `customer.name` e `customer.surname` si mostrano a chiunque legga il calendario; `customer.telephone` e `customer.email` solo a chi ha anche **`contacts:read`**: senza, sono sempre `null` (in elenco, dettaglio e nelle risposte delle scritture).

| Route | Permesso | Descrizione |
|---|---|---|
| `GET /v1/groups/{groupId}/calendar/events?placeId&from&to` | `calendar:read` | eventi e appuntamenti che si sovrappongono all'intervallo |
| `GET /v1/groups/{groupId}/calendar/events/{eventId}` | `calendar:read` | un evento o un appuntamento (con `ETag`) |
| `GET /v1/groups/{groupId}/calendar/options?placeId` | `calendar:read` | impostazioni, servizi prenotabili e operatori del punto vendita |
| `POST /v1/groups/{groupId}/calendar/availability` | `calendar:read` | orari di inizio liberi di un giorno |
| `POST /v1/groups/{groupId}/calendar/appointments` | `calendar:write` | prenota (`Idempotency-Key`, `201`) |
| `PATCH /v1/groups/{groupId}/calendar/appointments/{eventId}` | `calendar:write` | modifica o sposta (`If-Match`) |
| `POST /v1/groups/{groupId}/calendar/events` | `calendar:write` | crea un evento generico (`Idempotency-Key`, `201`) |
| `PATCH /v1/groups/{groupId}/calendar/events/{eventId}` | `calendar:write` | modifica un evento generico (`If-Match`) |
| `DELETE /v1/groups/{groupId}/calendar/events/{eventId}` | `calendar:write` | elimina un evento o un appuntamento (`If-Match`, `204`) |

**Forme.** Id come testo esadecimale di 24 caratteri; `date` `YYYY-MM-DD` (giorno del punto vendita, data reale: `2027-02-30` è `format`); `time` `HH:mm`; `start` e `end` degli eventi ISO 8601 UTC. Colori `#rrggbb`. Ogni body rifiuta le chiavi sconosciute e gli operatori (`unknown`, `forbiddenKey`). Un solo `422` con tutti i problemi per campo.

**Titolo e descrizione senza markup.** `title` (una riga, al più 200 caratteri) e `description` (più righe, al più 2000) di appuntamenti ed eventi, in `POST` e in `PATCH`, **rifiutano i caratteri `<` e `>`**: `422 VALIDATION_ERROR` con `details: [{ "field": "title" | "description", "issue": "pattern" }]`, lo stesso `issue` dei caratteri di controllo (non esiste un `issue` distinto). Ogni altro carattere è ammesso (`&`, virgolette, apici). Motivo: il backoffice del legacy, che legge gli stessi documenti, inserisce questi testi nella pagina come HTML. I **testi copiati dal server** nel documento (nome del servizio, nome dell'operatore, nome del cliente nel titolo automatico) vengono scritti **togliendo** `<` e `>` invece di rifiutare la prenotazione: la risposta della scrittura mostra già il testo salvato. I documenti già presenti (scritti dal legacy) si leggono **così come sono**, e un `PATCH` che non invia `title` o `description` non fallisce per un valore già presente che li contiene.

**Orizzonte di 24 mesi.** Il giorno di una prenotazione (`date` di `POST …/appointments`, di `PATCH …/appointments/{eventId}` e di `POST …/availability`) e l'inizio di un evento generico (`start` di `POST` e `PATCH …/events`) non possono essere oltre **24 mesi di calendario da oggi**, dove oggi è il giorno del punto vendita nel suo fuso orario (l'11 dicembre 2026 l'ultimo giorno è l'11 dicembre 2028; dal 29 febbraio si arriva al 28). Oltre: `422 VALIDATION_ERROR` con `details: [{ "field": "date", "issue": "incorrect" }]` (prenotazioni e `availability`) o `[{ "field": "start", "issue": "incorrect" }]` (eventi: `start` dalla mezzanotte locale successiva all'ultimo giorno). Il punto vendita si risolve prima: fuori perimetro resta `404`. Il limite vale solo per una data **scelta dalla richiesta**: un documento già oltre il limite (il legacy non ne ha) si legge, si elimina e si modifica negli altri campi, anche rinviando la stessa `date` o lo stesso `start`; non si può spostarlo su un altro giorno oltre il limite. Il passato non ha limite (un appuntamento nel passato resta `409` `taken`). `end` di un evento può superare l'ultimo giorno.

### `GET …/calendar/events`
Query: `placeId`, `from`, `to` (date o istanti ISO; `to` > `from`, al più **62 giorni**, altrimenti `422` su `to` `incorrect`). Restituisce gli elementi con `start < to` e `end > from` (sovrapposizione vera: un evento che finisce esattamente a `from` non c'è), per inizio, **al più 500**. Si cercano solo gli elementi iniziati **al più 366 giorni prima di `from`** (la durata massima di ciò che queste API scrivono): un documento del legacy più lungo di 366 giorni compare solo negli intervalli che iniziano entro 366 giorni dal suo inizio (resta leggibile, modificabile ed eliminabile per id); un documento con le date salvate come testo non compare in nessun intervallo (era già così) ed è leggibile per id.

```json
{ "data": { "truncated": false, "events": [ {
  "id": "6b1c...", "kind": "appointment", "placeId": "6a00...",
  "title": "Appuntamento Rossi Mario", "description": "",
  "start": "2027-03-15T09:00:00.000Z", "end": "2027-03-15T09:30:00.000Z",
  "backgroundColor": "#0D47A1", "textColor": "#FFFFFF", "stackable": false, "paid": false,
  "customer": { "id": "6c00...", "name": "Mario", "surname": "Rossi", "telephone": "+39 333 1234567", "email": "mario@example.test" },
  "services": [ { "productId": "6d00...", "name": "Taglio", "start": "2027-03-15T09:00:00.000Z", "end": "2027-03-15T09:30:00.000Z",
                   "durationMinutes": 30, "staff": { "id": "6e00...", "name": "Anna Bianchi" }, "backgroundColor": "#222222", "textColor": "#111111" } ],
  "createdAt": "2026-12-11T10:00:00.000Z", "updatedAt": "2026-12-11T10:00:00.000Z" } ] } }
```
`kind` è `appointment` (documento con `__custom__: "custom-appointment"`) o `event`. `truncated: true` se nell'intervallo ce ne sono più di 500 (si restringe l'intervallo). La lettura è tollerante: un documento del legacy con riferimenti testuali, senza `services` o con campi di tipo errato si legge con i default; uno senza date leggibili non compare (e per le route sul singolo elemento, letture e scritture, è `404`).

### `GET …/calendar/events/{eventId}`
Un elemento, stessa forma, con l'`ETag` (la versione per `If-Match`). `404` se non esiste, è di un altro gruppo o di un punto vendita fuori perimetro.

### `GET …/calendar/options?placeId=`
```json
{ "data": { "placeId": "6a00...", "timeZone": "Europe/Rome",
  "appointment": { "stepMinutes": 30, "type": "single", "maxContemporary": 1, "maxDaily": null, "staffChoice": true, "staffChoiceRequired": false },
  "services": [ { "productId": "6d00...", "name": "Taglio", "durationMinutes": 30, "max": null, "backgroundColor": "#222222", "textColor": "#111111",
                  "staff": [ { "id": "6e00...", "name": "Anna Bianchi" } ] } ] } }
```
Le impostazioni sono lette dal punto vendita nel database comune (`appointment.*`). `stepMinutes` è `null` se il passo non è impostato o non è uno dei valori ammessi (5, 10, 15, 30, 60, 90, 120). `services`: i servizi (prodotti di tipo `service` non nel cestino, con durata valida e disponibili in quel punto vendita); `staff`: gli operatori abilitati a quel servizio (SA attivi del gruppo, CA della stessa azienda, PA del punto vendita, con il servizio in `servicesId`).

### `POST …/calendar/availability`
```json
{ "placeId": "6a00...", "date": "2027-03-15",
  "services": [ { "productId": "6d00...", "staffId": "6e00..." } ],
  "customerId": "6c00...", "stackable": false, "excludeEventId": "6b1c..." }
```
`customerId` (opzionale: usa la durata personale del cliente per quel servizio), `stackable` (un appuntamento sovrapponibile non occupa né è bloccato da altri), `excludeEventId` (la prenotazione che si sta spostando non conta; vale **solo per una prenotazione dello stesso punto vendita**: l'id di una prenotazione di un altro punto vendita non ha alcun effetto). Da 1 a 10 servizi, in sequenza.
```json
{ "data": { "slots": ["09:00", "09:30", "10:30"], "stepMinutes": 30, "totalMinutes": 60 } }
```
`slots` sono orari locali del punto vendita. Se non ce ne sono, `reason` dice perché: `stepMissing` (passo non impostato), `closed` (giorno chiuso), `staffOff` (l'operatore non lavora), `maxDailyReached` (raggiunto il massimo giornaliero), `past` (giorno passato o orario già trascorso), `full` (tutto occupato). Un giorno oltre l'orizzonte di 24 mesi non è un motivo ma un `422` (`date` `incorrect`). Un operatore occupato in **un altro punto vendita** del gruppo rende semplicemente non disponibile l'orario (o `full`): la risposta non dice mai dove, né con chi, né che la causa è un altro punto vendita. La durata non multipla del passo si **arrotonda per eccesso**. Il calcolo è nella guida tecnica (sezione "Calendario e appuntamenti").

### `POST …/calendar/appointments`
Header obbligatorio `Idempotency-Key` (UUID; `422` `required`/`format`). Il ripetersi della stessa chiave restituisce la stessa risposta.
```json
{ "placeId": "6a00...", "date": "2027-03-15", "time": "10:00",
  "services": [ { "productId": "6d00...", "staffId": "6e00..." }, { "productId": "6d01..." } ],
  "customerId": "6c00...", "title": "Sposa", "description": "Prima volta",
  "colors": { "background": "#123456", "text": "#ffffff" }, "stackable": false, "paid": false }
```
`201` con `Location: /v1/groups/{groupId}/calendar/events/{id}`, `ETag` e l'elemento (stessa forma della lettura). Se `title` manca vale `Appuntamento <Cognome Nome>` (o `Appuntamento`). `staffId` è ammesso solo se il punto vendita ha `staffChoice` (`422` `notAllowed`) ed è obbligatorio se ha `staffChoiceRequired` (`required`). I servizi si susseguono dall'orario indicato, ciascuno per la propria durata (arrotondata al passo). La disponibilità è **ricontrollata in transazione**: se l'orario non è più libero (o non è tra quelli offerti da `availability`, perché fuori griglia, fuori orario, giorno chiuso, passato) `409 CONFLICT` con `details: [{ "field": "time", "issue": "taken" }]` e nulla viene scritto; di più richieste concorrenti per lo stesso orario ne vince una sola. Una richiesta rifiutata (`404`, `422`, `409`) non scrive nulla, nemmeno le serrature. `422` anche per `<` o `>` in `title`/`description` (`pattern`) e per `date` oltre 24 mesi (`incorrect`).

### `PATCH …/calendar/appointments/{eventId}`
`If-Match` obbligatorio (`422` se manca o è malformato, `412` se è vecchio). Almeno uno tra `date`, `time`, `services` (sostituisce l'elenco), `customerId` (`null` lo toglie), `title`, `description`, `colors`, `stackable`, `paid`. Cambiare orario, servizi, operatori o `stackable` **ricontrolla** la disponibilità escludendo la prenotazione stessa (spostarsi su un orario che si sovrappone a sé stessi non è un conflitto); un cambio dei soli campi descrittivi non ricontrolla. Una richiesta che non cambia nulla restituisce `200` con lo stesso `ETag`, senza scrivere. Un appuntamento del legacy senza servizi non si può rimettere sul calendario finché non gli si danno servizi (`422` `services` `required`). Errori: `404` (anche se l'elemento è un evento generico), `412`, `409` (orario occupato, o documento cambiato nel frattempo), `422` (anche `title`/`description` con `<` o `>`, `pattern`; `date` diversa da quella attuale e oltre 24 mesi, `incorrect`).

### `POST …/calendar/events`
`{ "placeId", "title", "start", "end", "description"?, "colors"? }` con `Idempotency-Key`; `end` dopo `start` e al più 366 giorni (`422` su `end` `incorrect`); `start` entro 24 mesi (`422` su `start` `incorrect`); `title` e `description` senza `<` e `>` (`pattern`). `201`, `Location`, `ETag`. Gli eventi generici **non** bloccano gli orari degli appuntamenti.

### `PATCH …/calendar/events/{eventId}`
`If-Match` obbligatorio; almeno uno tra `title`, `start`, `end`, `description`, `colors`; il punto vendita non si cambia (`unknown`). L'evento che ne risulta rispetta gli stessi limiti della creazione anche se cambia una sola delle due date: `end` dopo `start` e, quando si cambia una data, al più 366 giorni (`422` su `end` `incorrect`; un evento del legacy già più lungo si può modificare negli altri campi). Un `start` nuovo oltre 24 mesi è `422` su `start` `incorrect`; `title` e `description` senza `<` e `>` (`pattern`). `404` su un appuntamento (si usa la route degli appuntamenti).

### `DELETE …/calendar/events/{eventId}`
`204`. Elimina un evento o un appuntamento nel perimetro. **`If-Match` obbligatorio**, con lo stesso comportamento dei `PATCH`: se manca `422` con `details: [{ "field": "If-Match", "issue": "required" }]`; se non è un solo tag forte come lo invia il server (un elenco, un tag debole `W/"…"`, `*`) `422` con `issue: "format"`; se la versione non è quella attuale `412 PRECONDITION_FAILED`; `409 CONFLICT` se il documento cambia tra la lettura e l'eliminazione. `404` se non esiste o è fuori perimetro (prima del confronto della versione: un `If-Match` qualunque non rivela l'esistenza di un elemento altrui). La versione è l'`ETag` dell'ultima lettura o scrittura dell'elemento.

**Registro attività:** `calendarEvent.created`, `calendarEvent.updated`, `calendarEvent.deleted` con la sola sintesi non personale (punto vendita, inizio, fine, tipo, numero di servizi, flag); mai titolo, descrizione o cliente.

## Prenotazioni dei tavoli (`/v1`, passi PT e PT2)

Le prenotazioni dei tavoli sono i documenti `table_reservation` del database del gruppo (collection del legacy, mapping in `doc/Data-Model.md`, sezione `table_reservation`). Il backoffice (passo PT) le **legge soltanto**; il server di punto vendita (passo PT2, sotto e `doc/Store-API.md` §4.17) le **scrive, rilegge e cancella** con la chiave di negozio. **Questo backend salva e restituisce solo i dati**: non invia e-mail né notifiche, non parla con i provider di prenotazione (Flood, Plateform, Cooperto…), non ha websocket e non applica la regola dei 3 giorni del legacy (decisione dell'utente del 2026-12-09: le integrazioni restano nel servizio integrazioni del legacy). Le route di gruppo sono sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte alla chiave di negozio** (`403`) né a `/public/v1`; le route del negozio sono `kind: 'store'`.

**Permesso e funzione.** `tableReservations:read` (da `places.r`, come `tableStates:read`) per le tre letture. Tetto di PSA, D, SA, CA e PA (PSA e D con un gruppo di lavoro); **mai** `E`, mai la chiave di negozio (non è in `STORE_PROFILE`). Tutte le route richiedono la funzione **`rooms`** del gruppo: spenta, `403 FEATURE_DISABLED` per ogni ruolo, dopo il controllo del gruppo e del permesso. Errori comuni: `401`, `403` (permesso mancante o `FEATURE_DISABLED`), `404`, `422`, `503` (lettura oltre `maxTimeMS` 5 s). Ogni altro metodo è `404` o `405`.

**Perimetro, deciso dal server.** SA, D e PSA leggono tutto il gruppo; un **CA** solo le prenotazioni con `placeId` in uno dei punti vendita **delle sue aziende**, un **PA** solo quelle dei **suoi punti vendita** (il documento **non ha `companyId`**: il perimetro è sempre una lista di punti vendita, ricavata dall'autenticazione). Si combina in `$and` con i filtri del client, che possono solo restringerlo: un `companyId` o `placeId` fuori perimetro dà **elenco vuoto** o **riepilogo a zero**; un dettaglio fuori perimetro, di un altro gruppo o inesistente è `404` identico. `placeId` si confronta come `ObjectId` **e** come testo esadecimale (dati del legacy); una prenotazione il cui `_id` **non è un `ObjectId`** è ignorata da elenco, riepilogo e dettaglio.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/table-reservations` | `tableReservations:read` | elenco a cursore, per data o per coperti |
| `GET /v1/groups/{groupId}/table-reservations/summary` | `tableReservations:read` | numero e coperti sugli stessi filtri |
| `GET /v1/groups/{groupId}/table-reservations/{reservationId}` | `tableReservations:read` | dettaglio di una prenotazione |

**Filtri comuni (elenco e riepilogo).** Tutti facoltativi; ogni altro parametro, anche un operatore (`status[$ne]`) o un valore ripetuto, è `422`:

| Parametro | Valori | Significato |
|---|---|---|
| `companyId` | id esadecimale | i punti vendita di quell'azienda **nel gruppo**, risolti dal server (al più 1.000) e intersecati con il perimetro |
| `placeId` | id esadecimale | il punto vendita |
| `status` | `confirmed`, `unconfirmed`, `rejected`, `arrived`, `notArrived`, `deleted`, `ended`, `waitingCard`, `tableReady`, `onQueue`, `waitingList` | lo stato; `rejected` trova **anche** `refused` (vedi sotto) |
| `from`, `to` | data `2026-12-09` o istante UTC `2026-12-09T08:00:00.000Z` | estremi **inclusi** su `dateFrom`; `from` dopo `to` è `422` `to` / `incorrect` |

Il server **non applica un periodo predefinito**: senza `from` e `to` legge tutto il perimetro. Il backoffice apre la pagina sul giorno di **oggi** e invia gli estremi del giorno del browser.

**`refused` letto come `rejected`.** Alcuni provider scrivono `refused`: l'API lo restituisce sempre come `rejected` e il filtro `status=rejected` trova entrambi. `refused` come valore del filtro è `422`. Uno stato che l'API non conosce, di al più 40 caratteri, si restituisce **com'è scritto**; altrimenti `null`.

**`GET /v1/groups/{groupId}/table-reservations`.** Query: i filtri, `limit` 1–100 (predefinito 50), `cursor` (opaco: un valore che il server non ha emesso per questo ordine è `422` `cursor` / `format`), `sort` (`-date` predefinito, `date`, `seats`, `-seats`; un valore mancante o non valido ordina per ultimo per la data e per primo per i coperti, poi `_id`; altro è `422` `enum`). Risposta `{ data: [riga], page: { limit, next } }`. La riga:

```json
{
  "id": "665f0c2e8d1a4b0012345678", "placeId": "665f0c2e8d1a4b00aabbccdd", "placeName": "Bar Centrale",
  "date": "2026-12-09T19:30:00.000Z", "durationMinutes": 90, "seats": 4, "status": "confirmed",
  "provider": "manually",
  "tables": [ { "id": "k3j9x2m1q8", "name": "T1", "roomName": "Sala" } ],
  "customerName": "Mario Rossi", "phone": "+39 333 1234567", "notes": "Passeggino"
}
```

| Campo | Contenuto |
|---|---|
| `id` | l'`_id` della prenotazione |
| `placeId`, `placeName` | punto vendita e suo nome, letto dalle **copie** dei punti vendita del gruppo (cestinati compresi, una sola lettura per pagina); `null` dove manca |
| `date` | inizio (`dateFrom`), ISO 8601 UTC; `null` se manca o non è una data |
| `durationMinutes` | `duration` (millisecondi nel documento) in minuti arrotondati; `null` se manca o è negativa |
| `seats` | i coperti; `null` se non è un numero |
| `status` | vedi sopra |
| `provider` | l'origine (`manually`, `flood`, `plateform`, `cooperto`…), al più 40 caratteri; **etichetta di sola lettura** |
| `tables` | al più 50 `{ id, name, roomName }`: `id` è `places.rooms[].tables[].id`; i nomi sono quelli della configurazione del punto vendita, con ripiego su quelli scritti nella prenotazione (un id che non corrisponde a un tavolo, per esempio di un provider, ha solo i nomi della prenotazione); `null` dove mancano |
| `customerName` | `contact.aggregatedName`, altrimenti `name surname`; `null` se vuoto o nel formato cifrato del legacy (testi di al più 200 caratteri) |
| `phone` | `contact.telephone`, stesse regole |
| `notes` | al più 2.000 caratteri |

**`GET …/table-reservations/summary`.** Query: i soli filtri (`limit`, `cursor`, `sort`: `422`). Risposta `{ data: { count, seats } }`: quante prenotazioni e la somma dei coperti dell'**intero filtro nel perimetro**, non della pagina, in **una sola aggregazione** (`503` oltre `maxTimeMS`); senza prenotazioni `{ count: 0, seats: 0 }`. Un coperto che non è un numero finito vale `0`.

**`GET …/table-reservations/{reservationId}`.** Nessun parametro di query (ogni parametro è `422`); `reservationId` non valido: `422`; inesistente, di un altro gruppo o fuori perimetro: `404` identico. La risposta è la riga più:

| Campo | Contenuto |
|---|---|
| `firstName`, `lastName`, `email` | `contact.name`, `contact.surname`, `contact.email` (testi in chiaro, `null` se mancano o cifrati) |
| `customerId` | il contatto in anagrafica (id esadecimale), `null` senza |
| `preferences` | solo le preferenze che sono **testi** (al più 50 di 200 caratteri) |
| `reference` | il riferimento esterno, `null` se manca |
| `received` | `true` se la prenotazione risulta consegnata al punto vendita |
| `createdAt`, `updatedAt` | `insertDate` e `updateDate`, ISO 8601 UTC; `null` se mancano |

Il dettaglio **non** restituisce il fuso orario del punto vendita (il backoffice usa quello del browser e lo dichiara). Letture **tolleranti** (documenti scritti dal legacy e dai provider): un campo mancante o di tipo sbagliato è `null`, `false` o `[]`, mai `500`. Il dettaglio e le righe leggono **solo una allowlist** di campi con proiezione fissa: del contatto solo nome, cognome, e-mail, telefono e nome aggregato, mai il resto dell'oggetto (forma libera).

**Indice.** Il server crea sul gruppo, **a runtime** alla prima lettura dell'elenco di ogni gruppo in ogni processo (senza far attendere la richiesta, che procede con il suo `maxTimeMS`) e **all'onboarding**, l'indice `{ placeId: 1, dateFrom: -1 }`; la collection del legacy non ne ha. Dettagli e gli altri due indici del passo PT2 in `doc/Data-Model.md`, sezione `table_reservation`.

### Route del server di punto vendita (`/v1/store-context/table-reservations`, passo PT2)

Tre route `auth: { kind: 'store', group: true }` della sola superficie `/v1` (mai `/public/v1`, mai un utente: `403 FORBIDDEN`), modulo `backend/src/modules/store-table-reservations/`. Contratto per chi sviluppa il negozio, con esempi completi e i limiti dichiarati, in `doc/Store-API.md` §4.17. **`placeId` e il gruppo vengono dalla chiave**, mai dal corpo, dal percorso o dalla query; nessun `X-Operator-Id` (operatore passante); **nessuna funzione del gruppo richiesta**; le scritture non producono eventi nel registro attività. Catena di una scrittura: chiave di negozio (`api:store`, `STORE_DISABLED`) → accesso al gruppo → `timestampId` (`422`) → limite delle scritture (`429`) → lettura del corpo (`413`, `415`, `422`).

| Route | Corpo / query | Risposta |
|---|---|---|
| `PUT /v1/store-context/table-reservations/{timestampId}` | corpo ad allowlist, `application/json`, al più **64 KB** | `201` la prima volta, `200` altrimenti, `data` la prenotazione salvata |
| `GET /v1/store-context/table-reservations` | `limit` 1–100 (default 100), `cursor` (id esadecimale), `from`, `to` | `200`, `data` lista, `page` `{ limit, next }`, `Cache-Control: no-store` |
| `DELETE /v1/store-context/table-reservations/{timestampId}` | — | `204`, anche se non c'era nulla |

**`timestampId`.** `^(?!\.+$)[A-Za-z0-9_.:-]{1,64}$` (un id di soli punti, come `.` o `..`, è rifiutato), dichiarato in `text` della route (`STORE_TEXT_PATH_PARAMETERS`, accanto a `code` e `tableId`) e validato dal builder **prima** del corpo (`422` `timestampId` / `pattern` o `maxLength`). **L'identità** di una prenotazione è `placeId` (della chiave) + `timestampId`.

**Corpo del `PUT`.** Allowlist stretta (`object` senza proprietà sconosciute): ogni altro campo è `422` `<campo>` / `unknown`, e l'errore non riporta mai il valore. Sono rifiutati in particolare `_id`, `placeId`, `companyId`, `groupId`, `floodCloud`, `received`, `timestampId`, `insertDate`, `updateDate`, **`provider`** e **`reference`** (decisione dell'utente del 2026-12-09: i provider esterni sono fuori ambito). Chiavi con operatori (`$set`, `a.b`, `__proto__`) o valori-oggetto al posto di testi sono `422`.

| Campo | Obbligatorio | Regola |
|---|---|---|
| `dateFrom` | sì | data `2026-12-09` o istante UTC (`format` altrimenti) |
| `seats` | sì | intero 0–9999 |
| `status` | sì | uno degli 11 stati (`refused` è `422` `enum`) |
| `duration` | no | intero in **millisecondi**, 0–86.400.000 |
| `tableIds` | no | al più 50 testi `^[a-z0-9]{1,40}$` senza ripetizioni; diventa `tables: [{ tableId }]` |
| `contact` | no | `name`, `surname`, `aggregatedName`, `telephone`, `email`: testi di al più 200 caratteri, tutti facoltativi; altre chiavi `422` |
| `customerId` | no | id esadecimale o `null` |
| `notes` | no | al più 2.000 caratteri |
| `preferences` | no | al più 50 `{ name (1–200), active (booleano) }` |

**Semantica (`PUT`).** **Sostituisce** ciò che il backend possiede: un campo facoltativo assente (o un testo vuoto) si **toglie** dalla prenotazione (a differenza del legacy si può azzerare `customerId`, `notes`…); `tables` si riscrive sempre (`tableIds` assente è `[]`). Il server imposta `placeId` dalla chiave, `timestampId`, `received: true`, `updateDate`, `floodCloud` (`v`, `key`, `storeKeyId`) e, **solo alla creazione**, `insertDate` e `provider: 'manually'`. **Non tocca mai** `provider` e `reference` di un documento esistente, né le chiavi del contatto fuori dalle cinque elencate, né alcun altro campo scritto da altri: si modifica campo per campo, mai con una sostituzione del documento. Il repository rifiuta ogni campo fuori da `TABLE_RESERVATION_OWNED_FIELDS`.

**Risoluzione del documento** (una **transazione** del database del gruppo, nello stesso punto vendita): (1) il documento con `floodCloud.key` = `<placeId>|<timestampId>`; (2) altrimenti il **più vecchio** documento del legacy (senza chiave) con lo stesso `timestampId`, che viene **adottato** (riceve la chiave); gli altri documenti del legacy con quel `timestampId` sono **duplicati** e si eliminano nella stessa transazione (al più 100 considerati); (3) altrimenti se ne crea uno (`201`). Mai un documento di un altro punto vendita. La risposta è la prenotazione nella forma della lettura (sotto).

**Indici, guardia e `503`.** Prima di ogni scrittura una **guardia** (una volta per gruppo e per processo, **fuori** dalla transazione) crea i tre indici della collection e **verifica con `listIndexes`** che quello univoco su `floodCloud.key` esista con nome, chiave, `unique` e filtro parziale giusti; se non c'è la scrittura risponde `503 SERVICE_UNAVAILABLE` e **non salva nulla** (un errore reale si riprova dopo 10 minuti). Letture e cancellazione non dipendono dall'indice. **`E11000`:** se un `PUT` concorrente della stessa prenotazione nuova ha scritto per primo, la transazione si ripete una volta (diventa una sostituzione); se anche la ripetizione fallisce, la chiave è tenuta da un documento di **un altro punto vendita**: `409 CONFLICT` `timestampId` / `tableReservationConflict`, **senza toccare quel documento**.

**Lettura (`GET`).** Solo le prenotazioni del punto vendita della chiave (`placeId` come `ObjectId` e come testo; anche quelle del legacy e dei provider), per `_id` crescente (ordine stabile, non per data): è anche il **ripristino completo**, senza tetto al numero di prenotazioni. `limit` 1–100 (default 100), `cursor` = `page.next` (`ObjectId` esadecimale; altro `422`), `from`/`to` (stessi formati e stesso controllo dell'elenco del backoffice) filtrano su `dateFrom`. Ogni altro parametro è `422`. `page.next` è l'`_id` dell'ultimo elemento o `null`. L'elemento:

```json
{
  "id": "665f0c2e8d1a4b0012345678", "timestampId": "1796380000123", "reference": null, "provider": "manually",
  "status": "confirmed", "dateFrom": "2026-12-09T19:30:00.000Z", "duration": 5400000, "seats": 4,
  "tables": [ { "tableId": "k3j9x2m1q8" } ],
  "contact": { "name": "Mario", "surname": "Rossi", "aggregatedName": "Mario Rossi", "telephone": "+39 333 1234567", "email": null },
  "customerId": null, "notes": "Passeggino", "preferences": [ { "name": "Vicino alla finestra", "active": true } ],
  "received": true, "createdAt": "2026-12-09T10:00:00.000Z", "updatedAt": "2026-12-09T10:00:00.000Z"
}
```

`status` è il testo **grezzo** (al più 40 caratteri, **non** normalizzato: `refused` resta `refused`); `duration` in millisecondi; `tables` al più 50, con `roomName` e `tableName` solo se la prenotazione li ha; `preferences` solo gli oggetti piatti con valori testo o booleani (al più 50, chiavi `^[A-Za-z0-9_-]{1,40}$`); `reference`, `provider` e `received` sono **di sola lettura**. Un campo mancante o di tipo sbagliato è `null` (liste vuote), mai `500`.

**Cancellazione (`DELETE`).** `deleteMany` con `placeId` (`ObjectId` o testo) **e** `{ $or: [ timestampId, floodCloud.key ] }`: elimina le prenotazioni del punto vendita con quel `timestampId`, nuove e del legacy; `204` **sempre**. Il filtro contiene sempre il punto vendita (un costruttore unico lo rifiuta senza), quindi non cancella mai prenotazioni di altri punti vendita.

**Rate limit.** Scritture (`PUT` e `DELETE`): bucket `store-table-reservations-write:store`, **120 al minuto per chiave** (`RATE_LIMIT_STORE_TABLE_RESERVATIONS_WRITE_PER_STORE`, 1–1.000.000), dichiarato nella route (`rateLimit`) e consumato **prima** del corpo; oltre `429 RATE_LIMITED` con `Retry-After`. La lettura ha solo `api:store` (600 al minuto per chiave).

**Errori.** `401`; `403 STORE_DISABLED` e `403 FORBIDDEN` (un utente); `409` `tableReservationConflict`; `413` (corpo oltre 64 KB); `415`; `422`; `429`; `503`. Nessuna route del negozio restituisce `404`.

## Eventi del punto vendita (`/v1/store-context/events`, passo OP1)

Registro numerato degli eventi (ordini e prenotazioni delle API pubbliche) che il server di punto vendita legge con la chiave di negozio. Quattro route `auth: { kind: 'store', group: true }` della sola superficie `/v1` (un utente: `403 FORBIDDEN`); gruppo e punto vendita **sempre dalla chiave**. Modulo `backend/src/modules/store-events/`; contratto per chi sviluppa il negozio, con le regole del client, in `doc/Store-API.md` §4.18. **Oggi nessuna funzione produce eventi** (passi OP3 e OP4).

| Metodo e percorso | Parametri o corpo | Risposta |
|---|---|---|
| `GET /v1/store-context/events` | `after` obbligatorio (intero da 0), `limit` 1–50 (predefinito 50) | `200`, `data` `[{ seq, type, occurredAt, resource: { kind, id }, current }]` in ordine di `seq`, `page` `{ limit, next }` (`next`: il `seq` da passare come `after`, o `null`), `no-store` |
| `GET /v1/store-context/events/stream` | — | `200` `text/event-stream`: `ready` `{ last, heartbeatSeconds }`, `sync` `{ last }`, `: ping` ogni 15 s, `close` `{ reason, retryAfterMs }` (`renew`, `shutdown`, `replaced`, `unauthorized`); nessun dato personale, mai compresso, `no-store`; al più 14 minuti; una sola connessione valida per punto vendita |
| `GET /v1/store-context/events/position` | — | `200`, `data` `{ last, acknowledged }` (`acknowledged` `null` se mai confermato), `no-store` |
| `PUT /v1/store-context/events/position` | `{ "acknowledged": intero da 0 }`, al più 1 KB | `204` |

`current` è la risorsa al momento della lettura, nella rappresentazione delle route del negozio (ordine: "Ordini delle integrazioni"; prenotazione: "Prenotazioni dei tavoli"), `null` se non esiste più o non è del punto vendita della chiave.

**Errori.** `401`; `403 STORE_DISABLED` e `403 FORBIDDEN` (un utente); `409 CONFLICT` `after` / `eventsExpired` (eventi scaduti dopo 14 giorni, o cursore oltre l'ultimo evento); `413`; `415`; `422` (parametri o corpo non validi o non previsti; `acknowledged` / `maximum` se supera l'ultimo evento); `429` (limite generale del negozio; per lo stream anche 10 aperture al minuto per chiave, `RATE_LIMIT_STORE_STREAM_PER_STORE`, bucket `store-stream:store`); `503` (per lo stream `BUSY` oltre `STORE_STREAM_MAX_PER_INSTANCE` connessioni del processo, o `SERVICE_UNAVAILABLE` in arresto, con `Retry-After`).

## Statistiche (`/v1`, passo ST4)

Le statistiche sono calcolate dal servizio interno `stats-service` (sola lettura sul nodo analytics); il backend autentica, applica permesso e perimetro e inoltra. Route `user` della sola superficie `/v1` (DPoP come ogni route utente), **non aperte** alla chiave di negozio (`403`) né alle API pubbliche. Permesso `stats:read` (flag `stats.r` della matrice), nel tetto di PSA, D, SA, CA e PA. Risposte `Cache-Control: no-store`.

**Estrazioni lunghe (dal passo ST7b).** Un periodo di fino a 366 giorni si può sempre estrarre, anche se richiede tempo: il servizio lo legge a **blocchi** di giorni contabili e somma i parziali in modo esatto (nessuna differenza di numeri rispetto a una lettura sola), per al più **15 minuti** per richiesta. Ogni route ha due forme con lo stesso corpo, gli stessi permessi, perimetro e limiti: la forma **a risposta unica** (`/stats/query`, `/stats/export`: la risposta arriva alla fine, fino a 15 minuti dopo) e la forma **in stream** (`/stats/query/stream`, `/stats/export/stream`: righe NDJSON con l'avanzamento "blocco n di m" e poi la risposta; chiudere la connessione annulla l'estrazione). Il backoffice usa le route in stream; un client che non ha bisogno dell'avanzamento può restare sulle altre. **Dal passo ST10** valgono le stesse due forme anche per il report avanzato (`/stats/advanced-report`) e per il confronto (`/stats/compare`), con le route `…/stream`, `…/export` e `…/export/stream` accanto a ciascuna (sezioni sotto), e **i file degli stream arrivano a pezzi** (righe `fileStart`, `fileChunk`, `fileEnd`, vedi `/stats/export/stream`).

### POST /v1/groups/{groupId}/stats/query
- **Autenticazione e permesso:** Bearer backoffice, `stats:read`; gruppo come ogni route di gruppo (PSA tutti, D i propri, SA, CA e PA il proprio; altrimenti `404`).
- **Perimetro, deciso dal server:** PSA, D e SA tutto il gruppo; un **CA** i punti vendita delle sue aziende, un **PA** i suoi punti vendita. `places` restringe il perimetro; un id fuori perimetro o inesistente è `404 NOT_FOUND`, mai un filtro silenzioso. CA o PA senza punti vendita: `404`. Un perimetro di oltre 1 000 punti vendita richiede `places` (`422`, `details: [{ "field": "places", "issue": "tooMany" }]`).
- **Limiti:** `application/json`, al più 64 KB; 30 richieste al minuto per utente (`RATE_LIMIT_STATS_PER_USER`), al più 2 in corso per utente e 6 per gruppo (per processo del backend, query, export e stream insieme): oltre `429 RATE_LIMITED` con `Retry-After`. Dal passo ST7b la richiesta può durare fino a **15 minuti** (oltre, `504 STATS_TIMEOUT`): il periodo si legge a blocchi e un blocco troppo lento è dimezzato da solo fino a un giorno; vedi `/stats/query/stream` per l'avanzamento e i tetti di capacità.
- **Corpo** (validato per allowlist dal servizio; dettaglio delle misure e dimensioni in `doc/Technical-Guide.md` §14.1):

  | Campo | Tipo | Regola |
  |---|---|---|
  | `from`, `to` | stringa `AAAA-MM-GG` | giorni contabili inclusi, `from` ≤ `to`; al più 366 giorni per qualsiasi misura e dimensione (dal passo ST7b non esiste più il limite di 31 giorni per le dimensioni di riga senza `day`; periodo più lungo: `422` `to` `periodTooLong`). Alternativi a `period` |
  | `period` | stringa, alternativa a `from` e `to` | periodo relativo risolto **dal server per ogni punto vendita** con il suo fuso e la sua apertura: `today`, `yesterday`, `thisWeek` (da lunedì a domenica, ISO), `lastWeek`, `thisMonth`, `previousMonth`, `thisYear`. Il giorno contabile corrente D è quello la cui apertura è ≤ adesso < apertura successiva: `today` = [D, D], `yesterday` = [D−1, D−1], `thisWeek` = lunedì–domenica di D, `thisMonth` = dal 1° all'ultimo giorno del mese di D, `thisYear` = dal 1° gennaio al 31 dicembre dell'anno di D. Il limite di 366 giorni vale per il periodo risolto. Con `from` o `to` insieme: `422` `period` `conflict`; valore non in elenco: `422` `period` `unknown`; senza né `period` né `from` e `to`: `422` `from`/`to` `format` |
  | `fromTime`, `toTime` | stringa `HH:MM`, facoltativi | restringono il primo e l'ultimo giorno contabile (anche con `period`) |
  | `places` | array di id, facoltativo | 1–1 000 id distinti nel perimetro |
  | `filters` | oggetto, facoltativo (dal passo ST8) | restringe **ciò che si conta**, uguale in ogni query e in ogni blocco del periodo; si applica subito dopo il perimetro. Chiavi ammesse (altre: `422` `unknown`): `categories` (1–50 id di categoria; una riga corrisponde se **uno qualsiasi** degli elementi del suo percorso di categorie è nell'elenco, quindi una categoria copre il suo sottoalbero), `operators` (1–100 id di utente: le vendite fatte da quegli operatori, `userId`), `sentBy` (1–100 id di utente: le righe inviate da loro, `sentBy`), `freeProduct` (`only` solo le righe dei prodotti a prezzo libero, `exclude` tutte le altre), `tgm` (dal passo ST9: solo `true`, vedi sotto). Gli id sono esadecimali di 24 caratteri senza ripetizioni (`format`, `duplicate`; elenco vuoto o oltre il tetto `size`, non array `type`). `categories`, `sentBy` e `freeProduct` leggono le righe: con una query di **misure di vendita** (o di documento) `422` `filters.<nome>` `needsLineMeasures`; `operators` con una query di misure di documento `422` `filters.operators` `notForDocuments` (i documenti non hanno un operatore). Un oggetto senza chiavi equivale a nessun filtro |
  | `queries` | array, 1–10 | `{ id, measures (1–30), dimensions (0–2), limit (1–1000, default 1000), sort { measure, direction: asc\|desc } }` |
- **Giorno contabile:** inizia all'orario di esercizio del punto vendita (`general.operatingTime`), altrimenti all'orario delle statistiche del gruppo, altrimenti a mezzanotte, nel fuso del punto vendita.
- **Modalità UM:** con l'elevazione attiva sulla sessione (`PUT /v1/me/stats-um`) le vendite non fiscali sono incluse come tipo documento `quote`.
- **Esempio:**
  ```json
  { "from": "2026-11-01", "to": "2026-11-30", "queries": [
    { "id": "byDay", "measures": ["revenue", "salesCount", "averageTicket"], "dimensions": ["day"] },
    { "id": "topProducts", "measures": ["lineRevenue", "quantity"], "dimensions": ["product"], "limit": 20 }
  ] }
  ```
- **Risposta `200`:**
  ```json
  { "data": {
    "meta": { "source": "raw", "timezone": "Europe/Rome", "um": false,
      "places": [{ "id": "665f1c2e9b1d4a0012ab34b3", "name": "Bar Centrale", "timezone": "Europe/Rome", "dayStart": "05:00", "dayStartSource": "place" }],
      "range": { "start": "2026-11-01T04:00:00.000Z", "end": "2026-12-01T04:00:00.000Z" } },
    "results": {
      "byDay": { "rows": [{ "day": "2026-11-01", "revenue": 1830.5, "salesCount": 92, "averageTicket": 19.9 }], "totals": { "revenue": 54210.3, "salesCount": 2718, "averageTicket": 19.95 }, "truncated": false },
      "topProducts": { "rows": [{ "product": "665f1c2e9b1d4a0012ab34f1", "productLabel": "PIZ - Margherita", "lineRevenue": 8120, "quantity": 1015 }, { "product": "__others__", "lineRevenue": 21000.1, "quantity": 2410 }], "totals": { "lineRevenue": 54210.3, "quantity": 6820 }, "truncated": true }
    } } }
  ```
  `range` è `null` se non si legge nulla. Oltre `limit` le righe si sommano in `__others__` e `truncated` è `true`; le medie sono ricalcolate, mai sommate.
  **Arrotondamento (dal passo ST7b):** le misure sono calcolate con somme esatte e arrotondate a 2 decimali **commercialmente** (metà lontano da zero: 2,675 → 2,68, −2,675 → −2,68), non più con l'arrotondamento binario a metà pari di MongoDB; nei soli casi esattamente a metà una cifra può differire di un centesimo dalle risposte precedenti a questo passo. Un valore non numerico o non finito (`NaN`, `Infinity`) nei dati conta `0`.
  `meta.places[].name` (dal passo ST5b) è il nome del punto vendita, `null` se non ne ha: serve all'intestazione dei file dell'export.
  `meta.period` (dal passo ST6) è `{ "from": "AAAA-MM-GG", "to": "AAAA-MM-GG" }`: i giorni contabili effettivamente letti, quelli del **primo** punto vendita del perimetro (anche quando la richiesta porta `from` e `to`); con un `period` relativo è il modo di sapere quali giorni il server ha risolto. Senza punti vendita il periodo si risolve nel fuso predefinito con l'apertura del gruppo.
- **Misure e dimensioni aggiunte dal passo ST6** (elenco completo e definizioni in `doc/Technical-Guide.md` §14.1):
  - misure di vendita `revenueWithCovers` (venduto delle sole vendite con coperti; base della media a coperto), `discountedSales` (vendite con almeno una delle tre forme di sconto, ciascuna contata una volta), `averageDiscount` (sconto / vendite scontate, `0` senza sconti), `surchargeCount` (vendite con una maggiorazione);
  - dimensione di vendita `paymentType`: il canale di pagamento (`paymentTypeId` della vendita) come testo, `null` se manca; `paymentTypeLabel` è il nome nella **configurazione attuale** dei punti vendita letti (se lo stesso id ha nomi diversi in due punti vendita vale quello del primo nel perimetro), assente se l'id non ha un nome attuale;
  - **livello `document`** (da `documents`, a parte dal venduto): `creditNotesAmount` e `creditNotesCount` (documenti `credit-note`), `deferredInvoicesAmount` e `deferredInvoicesCount` (fatture `invoice` di tipo FatturaPA TD24); l'importo è il totale del documento, positivo; perimetro e giorno contabile come le vendite, sulla data del documento. I documenti non hanno un flag fiscale o annullato, quindi si contano tutti (nessun filtro UM). Dimensioni ammesse con queste misure: `place`, `company`, `day`, `weekday`, `hour`; ogni altra: `422` `queries.N.dimensions` `notForDocuments`. Misure di documento e di vendita nella stessa query: `422` `queries.N.measures` `mixedLevels`. Una richiesta può contenere query di vendita e di documento: le seconde si leggono con un'unica aggregazione in parallelo alle prime.
- **Misure, dimensioni ed errori aggiunti dal passo ST7** (definizioni in `doc/Technical-Guide.md` §14.1):
  - dimensione di vendita `orderChannel`: **come è stato preso l'ordine**, un solo valore per vendita con la priorità del canale (consegna > prenotazione > tavolo > banco): `counter`, `table`, `reservation`, `delivery`, `pickup`, `eatHere` e `deliveryOther` (una consegna il cui `delivery.type` non è nessuno dei tre). Il tipo della consegna conta **solo se la vendita ha la data di consegna** (il tipo `pickup` è scritto anche su vendite che non sono consegne). Nessun doppio conteggio; si combina con un'altra dimensione (al massimo 2 per query). `channel` e `orderType` restano come prima;
  - dimensione `posTerminal`: oltre all'id del terminale della vendita (testo, `null` se manca; un id vuoto vale `null`), restituisce `posTerminalLabel`, il nome del terminale letto dalla **configurazione attuale** dei punti vendita (id e nome dei terminali dei dispositivi, mai altro del dispositivo); se l'id non ha un nome nei punti vendita del perimetro, `posTerminalLabel` è assente. Con lo stesso id in due punti vendita vale il nome del punto vendita della riga se la dimensione `place` è nella query, altrimenti quello del primo nel perimetro;
  - **fatture per modalità di pagamento** (livello `document`, solo documenti `type: 'invoice'`; le note di credito sono escluse): dimensioni `invoicePaymentMethod` (la `ModalitaPagamento` `MPxx` di ogni `DettaglioPagamento` dell'XML; `null` per una fattura senza pagamenti dichiarati o con un codice non valido) e `invoiceType` (il tipo `TDxx` di `fattura_elettronica.tipo`), misure `invoicePaymentAmount` (somma degli `ImportoPagamento`; per una fattura senza pagamenti, il totale del documento sulla riga `null`), `invoicePaymentCount` (voci di pagamento; 1 per la riga `null`) e `invoiceCount` (fatture, ciascuna contata una volta). Dell'XML si leggono **solo** `ModalitaPagamento` e `ImportoPagamento`. Ammesse anche con `place`, `company`, `day`, `weekday`, `hour`. I pagamenti sono quelli **dichiarati nell'XML**: possono non coincidere con il totale del documento;
  - **fasce orarie** (`timeSlot`): il gruppo che non ne ha usa le quattro predefinite `00:00-06:00`, `06:00-12:00`, `12:00-18:00`, `18:00-24:00`; l'etichetta di una fascia termina con `24:00` per l'ultima del giorno; una vendita fuori da ogni fascia ha `timeSlot` `null`. Con fasce sovrapposte (dati salvati prima delle regole del passo ST7) vale la prima che corrisponde;
  - nuovi `422` (`details` `{ field, issue }` con prefisso `queries.N.`): `dimensions` `wrongDocumentType` (una dimensione delle fatture con misure di un altro tipo di documento), `measures` `notSummableByDimension` (misura che conta documenti, come `invoiceCount`, con una dimensione o una misura che espande la fattura nelle sue voci di pagamento: la somma conterebbe due volte lo stesso documento; vale anche per le dimensioni di vendita che espandono una vendita), `dimensions` `documentDimensionNeedsDocumentMeasures` (una dimensione di documento, come `invoiceType`, con misure di vendita).
- **Misure, dimensioni e campi aggiunti dal passo ST8** (definizioni in `doc/Technical-Guide.md` §14.1):
  - misura di vendita `tipsCount`: **numero di mance**, Σ `qt` delle righe `000-tip` (la parte di un conto diviso conta la sua quota, come `tips`); nell'export è un conteggio;
  - dimensioni `operator` (di vendita: l'utente che ha fatto la vendita, `userId`; `null` senza operatore) e `sentBy` (di riga: l'utente che ha inviato la riga, `sentBy`; `null` se manca) restituiscono, oltre all'id, `operatorLabel` / `sentByLabel` e il segno `operatorHidden` / `sentByHidden`: i nomi vengono dagli **utenti del gruppo del token** (`common.users`, mai di un altro gruppo, qualunque sia l'id), letti una volta per richiesta e **solo per gli utenti che compaiono nelle righe della risposta**: l'etichetta è «cognome nome» se almeno uno dei due c'è, altrimenti il nome utente; un id che non è un utente del gruppo, o i cui testi sono vuoti o ancora cifrati dal legacy, **non ha etichetta** (la pagina scrive «Utente eliminato»; `null` «Senza operatore»). Un utente con `hiddenInStats` **non ha mai etichetta**: la riga porta solo `operatorHidden: true` (o `sentByHidden: true`) e le sue cifre restano nei totali (la pagina somma questi utenti in una riga «Operatori nascosti»). Di un utente si leggono solo `_id`, nome, cognome, nome utente e il flag `hiddenInStats`: mai password, PIN, token, e-mail, telefono né altro;
  - dimensione `product`: oltre a `product` e `productLabel` («codice - nome») la riga porta **`productCode`** e **`productName`** (codice e nome copiati nella riga della vendita, il nome nella lingua del token), ripuliti come ogni testo (caratteri di controllo e direzionali tolti, 80 caratteri; il campo manca se non resta nulla). Sono colonne ammesse nel report dell'export (vedi sotto). **Riga `000-unallocated`:** una vendita che ha un importo ma nessuna riga su cui distribuirlo (nessuna riga con valore, o somma non numerica) riceve **una riga** `code:000-unallocated`, senza prodotto, categoria, quantità, costi né commissione, con venduto e netto uguali al venduto della vendita; così **la somma del venduto delle righe è sempre uguale al venduto delle vendite**, per prodotto, categoria radice, tipo, reparto, operatore e `sentBy`;
  - **prezzo solo netto:** se `price.taxed` di una riga manca, vale 0 o non è un numero e `price.price` è un numero diverso da 0, il prezzo con IVA è `price.price × (1 + price.tax / 100)`; lordo, sconto di riga, mance, servizio e coperti della riga leggono quel valore (le righe scritte da un'integrazione con il solo prezzo netto non spariscono più dalle statistiche dei prodotti);
  - **commissione:** `commission` usa la `roomsSettings.percentageFee` della riga; se la riga non ne ha, quella della **categoria più profonda del suo percorso** che ne ha una (categorie attuali, lette una volta per richiesta; più di 5 000 categorie con una commissione: `503 STATS_TOO_HEAVY`);
  - **costo medio dei prodotti composti:** una riga il cui prodotto è composto (`bundleProducts` nel catalogo attuale) e che non porta un costo medio proprio prende Σ componenti (costo medio attuale × quantità × (1 + scarto %/100)), ricorsivo sui composti annidati (al più 5 livelli, un ciclo non ha costo), × la quantità della riga; un componente senza costo rende il composto senza costo (mai un errore). Letto una sola volta per richiesta, solo se serve una misura di costo medio; oltre 20 000 composti, 200 000 componenti o 5 000 composti con un costo: `503 STATS_TOO_HEAVY`. Il costo semplice resta quello della riga. **Un costo 0 vale «nessun costo»** (un prodotto nuovo parte da 0): non entra in `averageCost`, `simpleCost`, né nelle basi `lineNetWithAverageCost` e `lineNetWithSimpleCost`;
  - **`meta.filters`:** con `filters` nella richiesta, la risposta **finale** (`result` dello stream compreso) porta `meta.filters` con i filtri chiesti **con i nomi**: `categories` (nome attuale di ogni categoria, l'id se non è più nel catalogo), `operators` e `sentBy` (l'etichetta di ogni utente nell'ordine chiesto, **`null` se non ha etichetta: utente non del gruppo, nascosto o che non compare nelle righe della risposta**: un filtro non rivela mai il nome di chi la risposta non contiene), `freeProduct`. Serve all'intestazione dell'export; senza `filters` il membro non c'è.
- **Errori `422` aggiunti dal passo ST8** (`details` `{ field, issue }`): `filters` `type` (non è un oggetto), `filters.<chiave>` `unknown`, `filters.categories|operators|sentBy` `size`/`type`/`format`/`duplicate` (e `filters.<chiave>.N` `format`/`duplicate`), `filters.freeProduct` `unknown`, `filters.<categories|sentBy|freeProduct>` `needsLineMeasures`, `filters.operators` `notForDocuments`.
- **Esempio ST8** (prodotti inviati da un operatore, con commissione):
  ```json
  { "period": "thisMonth", "filters": { "sentBy": ["665f1c2e9b1d4a0012ab3501"] }, "queries": [
    { "id": "sent", "measures": ["quantity", "lineRevenue", "lineNet", "commission"], "dimensions": ["sentBy", "product"], "sort": { "measure": "lineRevenue", "direction": "desc" } } ] }
  ```
- **Misure, dimensioni, filtro e livello aggiunti dal passo ST9** (definizioni in `doc/Technical-Guide.md` §14.1 e §14.9):
  - misura di vendita `customersCount`: **numero di clienti distinti** = clienti diversi (`customer._id`, come testo) tra le vendite normali del gruppo di righe. Non è additiva: ogni riga conta i propri clienti, i `totals` sono i clienti **distinti su tutte le righe** (un cliente che compare in due righe vale 1, non 2) e la riga `__others__` i distinti **sulle sole righe oltre `limit`**; anche con la risposta letta a blocchi di giorni (ST7b) il numero è esatto (unione degli insiemi dei blocchi). Una vendita senza cliente, o con una copia del cliente **senza id valido**, non si conta (non si distingue da un altro). Con una dimensione che espande la vendita (`paymentChannel`, `specificPayment`) è `422` `queries.N.measures` `notSummableByDimension`, come ogni misura che conta vendite. Gli insiemi stanno in memoria per tutta la richiesta: oltre **500 000 elementi** (clienti per riga, sommati su tutte le righe e le query) la risposta è `503 STATS_TOO_HEAVY` («riduci il periodo o i filtri»);
  - dimensione `customer` (di vendita): il valore è l'**id del cliente come testo esadecimale** (minuscolo) solo se è un `ObjectId` o un testo di 24 caratteri esadecimali; **`null`** = la vendita non ha un cliente (nessuna copia); **`"unregistered"`** = la vendita ha una copia del cliente **senza id valido** (un cliente creato al volo in cassa: persone diverse nella stessa riga, quindi nessun nome). `customerLabel` è il nome **copiato nella vendita** (ragione sociale, altrimenti «nome cognome»), ripulito come ogni testo (caratteri di controllo e direzionali tolti, 80 caratteri); manca se il testo è vuoto o ancora **cifrato dal legacy** e per `"unregistered"`. Mai altro del cliente (nessun indirizzo, telefono, e-mail, partita IVA, carta);
  - **filtro `filters.tgm: true`**: tiene solo le righe con **almeno una categoria del percorso con un tipo TGM** (`tgm.type` della categoria: `true` vale `tobacco`, un testo è il suo tipo) **oppure** con tipo di prodotto `tobaccos`, `games` o `monopoly`. Vale per le query di **misure di riga** e **si accetta anche con le query di vincite** (che sono TGM per natura: restano com'erano); con misure di vendita o di documento è `422` `filters.tgm` `needsLineMeasures`. Un valore diverso da `true` è `422` `filters.tgm` `unknown`. `meta.filters` riporta `tgm: true` e l'intestazione dei file «Filtro: solo tabacchi, giochi e monopolio». Il tipo di prodotto (`productType`) sotto questo filtro include anche `product` ed `exempt`, perché una categoria TGM può contenere prodotti di altro tipo;
  - **livello `win`** (vincite dei giochi, collection `pos_gameswin` del gruppo, in **sola lettura**): misure `winsAmount` (Σ importo delle vincite; un importo non numerico o non finito vale 0 ma la vincita si conta) e `winsCount` (numero di vincite). Dimensioni ammesse con queste misure: `place`, `company`, `day`, `weekday`, `hour` (perimetro e giorno contabile come le vendite, sulla data della vincita: una vincita ha la data in cui è **pagata**) e **`winProduct`**; ogni altra: `422` `queries.N.dimensions` `notForWins`. `winProduct` è l'id del gioco come testo (al più 64 caratteri; `null` se la vincita non ha un prodotto o ne ha uno vuoto) e `winProductLabel` il «codice - nome» del **catalogo attuale** del gruppo (`products`, solo `code` e `name`, ripuliti; manca se il gioco non è più nel catalogo o se il valore non è un id valido). `winProduct` con misure che non sono di vincita: `422` `queries.N.dimensions` `winDimensionNeedsWinMeasures`. Misure di vincita e di altri livelli nella stessa query: `422` `mixedLevels`; `filters.operators` con query di vincite: `422` `filters.operators` `notForWins` (una vincita non ha un operatore). Una richiesta può mescolare query di vendita, di documento e di vincita: ciascun livello si legge con un'unica aggregazione, in parallelo. Delle vincite si leggono **solo** `placeId`, `productId`, `amount` e `date`: mai il codice a barre, l'utente o l'identificativo temporale;
  - **tetti** (`503 STATS_TOO_HEAVY`): oltre 5 000 categorie con un tipo TGM (`filters.tgm`, `tgmKind`) o oltre 5 000 categorie food e beverage (`productKind`), perché gli id viaggiano in ogni blocco di giorni.
- **Errori `422` aggiunti dal passo ST9** (`details` `{ field, issue }`): `filters.tgm` `unknown` (non è `true`) e `needsLineMeasures`; `filters.operators` `notForWins`; `queries.N.dimensions` `notForWins` e `winDimensionNeedsWinMeasures`; `queries.N.measures` `notSummableByDimension` anche per `customersCount`.
- **Esempi ST9** (clienti con il conteggio dei distinti; vincite e venduto dei giochi):
  ```json
  { "period": "thisYear", "queries": [
    { "id": "distinct", "measures": ["customersCount"] },
    { "id": "customers", "measures": ["salesCount", "revenue"], "dimensions": ["customer"], "sort": { "measure": "revenue", "direction": "desc" } } ] }
  ```
  ```json
  { "period": "thisMonth", "filters": { "tgm": true }, "queries": [
    { "id": "sold", "measures": ["lineRevenue"], "dimensions": ["productType", "product"] },
    { "id": "wins", "measures": ["winsCount", "winsAmount"], "dimensions": ["winProduct"], "sort": { "measure": "winsAmount", "direction": "desc" } } ] }
  ```
  Risposta (estratto): `meta.filters` `{ "sentBy": ["Rossi Mario"] }` e righe `{ "sentBy": "665f1c2e9b1d4a0012ab3501", "sentByLabel": "Rossi Mario", "product": "665f1c2e9b1d4a0012ab34f1", "productLabel": "PIZ - Margherita", "productCode": "PIZ", "productName": "Margherita", "quantity": 120, "lineRevenue": 840, "lineNet": 763.64, "commission": 38.18 }`. Per un utente nascosto la riga è `{ "sentBy": "…", "sentByHidden": true, … }` senza `sentByLabel` e `meta.filters.sentBy` è `[null]`.
- **Misure, dimensioni, filtro e livello aggiunti dal passo ST10** (definizioni in `doc/Technical-Guide.md` §14.1 e §14.10):
  - misura di riga `lineTax`: **IVA delle righe** = `lineRevenue − lineNet`, esatta (decimali), pensata per la dimensione `taxRate`; insieme a `lineNet` dà imponibile e IVA per aliquota **dalle righe**, la fonte con cui le righe sommano al venduto;
  - misura di vendita `collected`: **incassato** = `revenue − unpaid` (venduto meno non riscosso), esatta;
  - dimensioni di vendita `tableUser` (l'utente che ha aperto il tavolo, `table.userId`) e `deliveryUser` (l'utente della consegna, `delivery.userId`), come `operator`: id come testo (`null` se manca), `tableUserLabel` / `deliveryUserLabel` («cognome nome» o nome utente) e il segno `tableUserHidden` / `deliveryUserHidden`, con le regole di nome del passo ST8 (utenti del gruppo del token, solo quelli presenti nelle righe, mai il nome di un utente nascosto);
  - dimensione `room` (sala del tavolo, `table.originalTable.roomId`): ora porta `roomLabel`, il **nome della sala dalla configurazione attuale dei punti vendita** letti (`rooms.id` e `rooms.name`, mai altro; ripulito come ogni testo, assente se l'id non ha un nome; con lo stesso id in due punti vendita vale il primo del perimetro);
  - **filtro `filters.customers`**: 1–50 id di cliente (esadecimali di 24 caratteri, senza ripetizioni) sul `customer._id` copiato nella vendita (sia come `ObjectId` sia come testo); restringe le vendite e le righe, uguale in ogni query e in ogni blocco. Si ammette con misure di **vendita e di riga**; con misure di documento `422` `filters.customers` `notForDocuments`, con le vincite `notForWins`, con i log delle sale `notForLogs` (un documento, una vincita o un log non hanno un cliente). Errori di forma come gli altri filtri (`filters.customers` `size`/`type`; `filters.customers.N` `format`/`duplicate`); il backend li controlla già prima dell'inoltro;
  - **livello `log`** (log delle sale, collection `logs_rooms` del gruppo, in **sola lettura**; li scrive il legacy, che li tiene **circa 30 giorni**): sedici misure, tutte somme esatte di eventi o di importi con IVA: `logQuantityChanges` e `logPriceChanges` (operazioni `quantity_change` e `price_change`, numero); `logDeletedProductsSentCount` / `logDeletedProductsSentAmount` e `logDeletedProductsUnsentCount` / `logDeletedProductsUnsentAmount` (operazione `delete_product`, per prodotto già **inviato** o **non inviato**; **l'importo è prezzo con IVA × quantità cancellata**, non il solo prezzo come nel legacy); `logDeletedTablesSentCount` / `logDeletedTablesSentAmount` e `logDeletedTablesUnsentCount` / `logDeletedTablesUnsentAmount` (operazioni `delete_table` e `auto_delete_table`; un tavolo è «inviato» se almeno un suo prodotto lo era; importo = totale del conto), `logDeletedTablesPrebillingAmount` (importo dei tavoli cancellati in stato `PREBILLING`); `logDiscountOnTotal` (operazione `discount_on_total`: totale senza sconto meno totale finale); `logDeliveryDeletedCount` / `logDeliveryDeletedAmount` (operazione `delivery_takeaway_delete`: numero e totale) e `logDeliveryDeletedProductsCount` / `logDeliveryDeletedProductsAmount` (operazione `delivery_takeaway_delete_product`: numero e prezzo × quantità). Un numero non numerico o non finito vale 0. Dimensioni ammesse: `place`, `company`, `day`, `weekday` e `operator` (l'utente che ha eseguito l'operazione, `userId` del log); ogni altra `422` `queries.N.dimensions` `notForLogs`; misure di livelli diversi `mixedLevels`. `filters.operators` restringe i log per `userId`. Perimetro e giorno contabile come le vendite, sulla data del log; di ogni log si legge una **proiezione allowlist** (punto vendita, data, utente, operazione, quantità e prezzo del prodotto, stato inviato, totali del conto, stato del tavolo e un solo booleano «almeno un prodotto del conto era inviato»): nessun altro campo del log esce dal primo stadio.
- **Errori `422` aggiunti dal passo ST10** (`details` `{ field, issue }`): `filters.customers` `notForDocuments`, `notForWins` e `notForLogs` (con misure di quel livello), `filters.customers` `size`/`type` e `filters.customers.N` `format`/`duplicate`; `queries.N.dimensions` `notForLogs`.
- **Dimensioni aggiunte dal passo ST15** (definizioni in `doc/Technical-Guide.md` §14.15): `week` (il **lunedì** `AAAA-MM-GG` della settimana ISO del giorno contabile) e `month` (`AAAA-MM`), calcolate sullo stesso giorno contabile di `day`, ammesse a ogni livello (vendite, righe, documenti, vincite, log) e in ordine cronologico. **Al più una** tra `day`, `week` e `month` per query: `422` `queries.N.dimensions` `conflict`. Le query di documenti, vincite e log le elencano tra le dimensioni ammesse (`notForDocuments`, `notForWins`, `notForLogs`).
- **Errori:** `401` (anche a estrazione finita, se nel frattempo la sessione è stata revocata o è scaduta, l'utente è stato disattivato o ha cambiato ruolo, ha perso `stats:read` o il gruppo o i punti vendita richiesti, o la modalità UM è terminata: la risposta non si consegna), `403`, `404`, `413`, `415`, `422 VALIDATION_ERROR` (con `details` per campo, anche dal servizio), `429`; `503 STATS_TOO_HEAVY` (un solo giorno contabile che non si legge nel tempo limite, oltre 200 000 chiavi di raggruppamento nella richiesta: ridurre periodo, punti vendita o dimensioni), `503 BUSY` (servizio occupato, `Retry-After: 1`), `503 STATS_UNAVAILABLE` (servizio non configurato o cluster non disponibile), `504 STATS_TIMEOUT` (oltre i 15 minuti), `502 PROVIDER_ERROR` (risposta inattesa del servizio, senza dettagli).

### POST /v1/groups/{groupId}/stats/query/stream
Passo ST7b. La stessa query di `/stats/query`, con l'**avanzamento** e senza attendere la fine per vedere che il server lavora. Corpo, autenticazione, permesso, perimetro, validazione, limiti al minuto e slot "in corso" sono **quelli di `/stats/query`** (codice condiviso); cambia solo la forma della risposta.
- **Prima dello stream** gli errori sono le normali risposte JSON con l'envelope `{ error }` e il proprio stato: `401`, `403`, `404`, `413`, `415`, `422` (corpo non valido, anche dal servizio), `429` (limiti al minuto, slot dell'utente e del gruppo, **3 stream in corso per gruppo**, `Retry-After: 1`, `5` per gli stream del gruppo), `503 BUSY` (servizio occupato, **12 stream in corso per processo del backend**, `Retry-After`), `503 STATS_UNAVAILABLE`. Gli slot (utente, gruppo, stream) restano occupati fino alla fine dello stream o all'uscita del client.
- **Risposta `200`:** `Content-Type: application/x-ndjson; charset=utf-8`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Accel-Buffering: no`; **non è compressa** né accumulata dal server: ogni riga è inviata appena arriva. Il corpo è una riga JSON per `\n`, di quattro tipi:

  | Riga | Quando |
  |---|---|
  | `{"type":"progress","done":3,"total":12}` | `done` blocchi letti su `total` previsti; la prima riga ha `done: 0`; `total` è una stima che può **crescere** (un blocco lento è dimezzato) o calare (blocchi più veloci del previsto). Senza nulla da leggere `0` su `0`. Se per 15 secondi non c'è altro, il server **ripete l'ultima riga di avanzamento** (heartbeat), così intermediari e client non vedono la connessione ferma |
  | `{"type":"result","data":{ meta, results }}` | **ultima riga** di una query riuscita: `data` è esattamente quello della risposta di `/stats/query` |
  | `{"type":"error","error":{ "code", "message", "details"? }}` | **ultima riga** di una query fallita **dopo** l'inizio dello stream: lo stato HTTP è già `200`, quindi l'esito è nella riga. Codici come per `/stats/query`: `VALIDATION_ERROR` (con `details`), `NOT_FOUND` (senza messaggio), `STATS_TOO_HEAVY`, `BUSY`, `STATS_UNAVAILABLE`, `STATS_TIMEOUT` (oltre i 15 minuti), `PROVIDER_ERROR` (riga o stream non validi, senza testo del servizio), `UNAUTHENTICATED` (la verifica finale dei diritti dell'utente è fallita, vedi sotto) |

  Dopo la riga finale lo stream finisce. Uno stream che si chiude **senza** riga finale è un errore del client da gestire (il backoffice lo mostra come risposta inattesa). Ogni riga è al più 16 MB per un `result` e l'intero stream al più 24 MB: oltre, il backend lo interrompe con una riga `error` `PROVIDER_ERROR`.
- **Verifica finale.** Dopo una lettura lunga, **prima** di consegnare `result` o, per un file, `fileStart` (prima del primo byte) e `fileEnd`, il backend rifà la verifica con le stesse regole di ogni richiesta: sessione non revocata né scaduta, utente attivo e con lo stesso ruolo, `stats:read`, gruppo raggiungibile e punti vendita del token ancora nel suo perimetro, modalità UM ancora attiva se la richiesta la usava. Altrimenti la riga finale è `error` `UNAUTHENTICATED` e nessun dato esce; il servizio è fermato.
- **Annullamento e riavvio.** Chiudere la connessione (annullare la richiesta) ferma la lettura e rilascia gli slot. Un ricaricamento della pagina riparte da capo; non c'è ripresa. Un rilascio del servizio taglia gli stream in corso (tolleranza di 20–35 secondi): il client vede un errore e riprova.
- **Esempio** (corpo come in `/stats/query`):
  ```
  {"type":"progress","done":0,"total":53}
  {"type":"progress","done":1,"total":53}
  ...
  {"type":"progress","done":53,"total":53}
  {"type":"result","data":{"meta":{...},"results":{...}}}
  ```

### POST /v1/groups/{groupId}/stats/export
Passo ST5b. Il server ricalcola le query e restituisce **un file** (CSV, Excel o PDF) con le tabelle e i grafici descritti dal client: i numeri non arrivano mai dal browser, che manda la stessa query della pagina più la descrizione del report (titoli, colonne, grafico).
- **Autenticazione e permesso:** come `/stats/query` (Bearer backoffice, `stats:read`, gruppo come ogni route di gruppo). Stesso perimetro: `query.places` è verificato come `places` della query (id fuori perimetro o inesistente `404`, perimetro di oltre 1 000 punti vendita senza `query.places` `422 tooMany`). Non aperta alla chiave di negozio né alle API pubbliche.
- **Limiti:** `application/json`, al più 64 KB. **Due contatori per utente**: quello condiviso con la query (30 al minuto, `RATE_LIMIT_STATS_PER_USER`) e uno proprio dell'export (**6 al minuto**, `RATE_LIMIT_STATS_EXPORT_PER_USER`, bucket `stats-export:user`): oltre `429 RATE_LIMITED` con `Retry-After`. Lo slot "in corso" (2 per utente, 6 per gruppo) è lo stesso delle query: un export e una query dello stesso utente contano insieme. Il servizio scrive al più 2 export alla volta per replica e il backend ne tiene al più **2 per processo** (route a risposta unica e in stream insieme, `STATS_MAX_EXPORTS_PER_PROCESS`): oltre `503 BUSY` con `Retry-After`. **Dal passo ST10 ogni utente ha al più 1 export in corso e ogni gruppo 1** (per processo, route a risposta unica e in stream insieme; valgono anche per l'export del report avanzato e del confronto): un secondo è `429 RATE_LIMITED` con `Retry-After: 5`, **prima** di leggere un solo dato. File massimo 15 MB (risposta unica) e PDF di al più 300 pagine: oltre `503 STATS_TOO_HEAVY`. Dal passo ST7b l'estrazione dei dati può durare fino a 15 minuti (oltre `504 STATS_TIMEOUT`); la risposta unica arriva alla fine, per vedere l'avanzamento si usa `/stats/export/stream`.
- **Corpo:**

  | Campo | Tipo | Regola |
  |---|---|---|
  | `format` | stringa | `csv`, `xlsx` o `pdf` |
  | `query` | oggetto | esattamente il corpo di `/stats/query` (stesse regole, errori con prefisso `query.`), quindi anche `period` (passo ST6) e le nuove misure, dimensione e livello `document` con i loro `422` (`query.period` `conflict`/`unknown`, `query.queries.N.dimensions` `notForDocuments`, `mixedLevels`). Con `period` il server risolve i giorni come nella query e la riga "Periodo" dell'intestazione dei file riporta i giorni risolti (`meta.period`), non il nome del periodo |
  | `report` | oggetto | `{ title, sections }`: nessun'altra chiave |
  | `report.title` | stringa | 1–120 caratteri |
  | `report.sections` | array | 1–10 sezioni |
  | `sections[].query` | stringa | l'`id` di una query di `query.queries` (la stessa query può servire più sezioni) |
  | `sections[].title` | stringa | 1–120 caratteri (nell'Excel diventa il nome del foglio) |
  | `sections[].columns` | array | 1–20 colonne `{ key, label, values? }`, `key` senza ripetizioni |
  | `columns[].key` | stringa | una dimensione o una misura di quella query |
  | `columns[].label` | stringa | 1–60 caratteri (l'intestazione) |
  | `columns[].values` | oggetto, facoltativo | solo su una dimensione: 1–100 voci `valore grezzo → testo` (chiave e testo 1–80 caratteri) |
  | `columns[].none` | stringa, facoltativa | solo su una dimensione (altrimenti `422` `notADimension`): il testo da scrivere dove la dimensione vale `null` (1–80 caratteri, stesse regole degli altri testi); senza, il file usa «(nessuno)» (passo ST7) |
  | `columns[].unnamed` (dal passo ST9) | stringa, facoltativa | solo su una dimensione (altrimenti `422` `notADimension`): il testo da scrivere dove il valore **non è `null`** ma non ha una voce in `values` né un'etichetta della riga (per esempio un cliente il cui nome è cifrato, un gioco non più in catalogo): il file non scrive **mai un id grezzo**, scrive questo testo (1–80 caratteri, stesse regole degli altri testi). Senza `unnamed` il comportamento resta quello di prima |
| `columns[].key` come campo di riga (dal passo ST8) | stringa | `productCode` o `productName`, ammessi solo se la query ha la dimensione `product`: il testo copiato nella riga della vendita (colonna di testo; vuoto se la riga non lo ha) |
  | `columns[].ratio` (dal passo ST8) | oggetto `{ numerator, denominator }`, facoltativo | colonna **calcolata**: `numerator / denominator` di due misure della query, per ogni riga e per i totali, esatta in decimali e arrotondata commercialmente a 2 decimali; cella vuota se il denominatore è 0. Con `ratio` la `key` è un identificativo scelto dal client (`^[a-z][A-Za-z0-9]{0,39}$`, `format`; non può coincidere con una dimensione, una misura o un campo della query: `duplicate`) e la colonna è un importo; un rapporto non è una misura della query, quindi non può essere la misura di un grafico |
  | `columns[].percent` | booleano, facoltativo | solo con `ratio` (altrimenti `422` `notARatio`): il valore è moltiplicato per 100 (una percentuale) |
  | `columns[].emptyWhen` | stringa, facoltativa | solo su una **misura** (altrimenti `notAMeasure`): una misura della query; la cella mostra «–» quando quella misura vale 0 nella riga (per esempio un margine senza nessun costo) |
  | `columns[].partialWhen` | oggetto `{ base, whole }`, facoltativo | solo su una **misura** (`notAMeasure`): due misure della query; se `base` è inferiore a `whole` di oltre mezzo centesimo il testo della cella riceve il suffisso «(parziale)» («(partial)» in inglese) e il numero resta |
  | `sections[].totals` | booleano, facoltativo | riga dei totali (predefinito `true`) |
  | `sections[].chart` | oggetto, facoltativo | `{ kind, measures, stacked? }`, solo nel PDF |
  | `chart.kind` | stringa | `line`, `bar`, `bar-horizontal`, `pie`, `heatmap` |
  | `chart.measures` | array | 1–6 misure distinte, della query **e** tra le colonne della sezione; `pie` e `heatmap` una sola |
  | `chart.stacked` | booleano, facoltativo | impila le serie di `line` e `bar` (predefinito `false`, ignorato negli altri) |

  Il grafico richiede dimensioni tra le colonne: `line`, `bar`, `bar-horizontal` e `pie` una query con **una sola** dimensione, `heatmap` con **due**. Ogni testo (titoli, intestazioni, `values`) deve essere senza caratteri di controllo (U+0000–U+001F, U+007F–U+009F), senza segni e incorporamenti direzionali (U+200E, U+200F, U+202A–U+202E, U+2066–U+2069) e senza i separatori di riga e paragrafo (U+2028, U+2029). Numeri e date seguono la lingua dell'utente; i testi scritti dal servizio ("Totale", "Altri", intestazione) sono in italiano se la lingua è `it`, in inglese altrimenti.

  **Dal passo ST8.** Nelle tabelle con la dimensione `category` il testo di una categoria è **rientrato di due spazi per ogni livello** (`categoryLevel` della riga, dal secondo in poi), così l'albero si legge anche nel CSV e nell'Excel. Se la query ha `filters`, l'intestazione dei file ha, dopo il fuso orario, una riga per ogni filtro: «Categorie» (nomi attuali), «Operatori» e «Inviato da» (etichette; «Utente eliminato» per chi non ha etichetta, anche un utente nascosto), «Prodotti a prezzo libero» (`solo` / `esclusi`), «Filtro» (`filters.tgm`, dal passo ST9: «solo tabacchi, giochi e monopolio»); le liste mostrano i primi 10 nomi poi «e altri N». I nomi vengono da `meta.filters`, mai da testi del client.
- **Esempio:**
  ```json
  { "format": "pdf",
    "query": { "from": "2026-11-01", "to": "2026-11-30", "queries": [
      { "id": "byDay", "measures": ["revenue", "salesCount"], "dimensions": ["day"] },
      { "id": "byType", "measures": ["revenue"], "dimensions": ["documentType"] } ] },
    "report": { "title": "Vendite di novembre", "sections": [
      { "query": "byDay", "title": "Venduto per giorno",
        "columns": [ { "key": "day", "label": "Giorno" }, { "key": "revenue", "label": "Venduto" }, { "key": "salesCount", "label": "Vendite" } ],
        "chart": { "kind": "line", "measures": ["revenue"], "stacked": false } },
      { "query": "byType", "title": "Per documento", "totals": true,
        "columns": [ { "key": "documentType", "label": "Documento", "values": { "receipt": "Scontrino", "invoice": "Fattura" } }, { "key": "revenue", "label": "Venduto" } ],
        "chart": { "kind": "pie", "measures": ["revenue"] } } ] } }
  ```
- **Risposta `200`:** il file, non l'envelope `{ data }`. Intestazioni: `Content-Type` (`text/csv; charset=utf-8`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `application/pdf`), `Content-Length`, `Content-Disposition: attachment; filename="stats-2026-11-01_2026-11-30.pdf"`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`. Il nome è `stats-<from>_<to>.<estensione>` se `query.from` e `query.to` sono due date `AAAA-MM-GG`, `stats.<estensione>` altrimenti (anche con un `period` relativo); nessun testo del client entra nell'intestazione se non corrisponde a quel formato. `Content-Disposition` è esposta dal CORS (il backoffice la legge per dare il nome al file). **Il file non dice nulla della modalità UM**: né una riga né il nome del file; con la modalità attiva i numeri includono i non fiscali come nella query.
  - **CSV:** UTF-8 con BOM, separatore `;`, fine riga CRLF, ogni testo tra virgolette, numeri senza raggruppamento con il separatore decimale della lingua; solo i dati (nessun grafico).
  - **Excel:** un foglio per sezione, numeri come celle numeriche con il formato del tipo; solo i dati (nessun grafico).
  - **PDF:** A4 (orizzontale con una sezione di oltre 6 colonne), titolo, intestazione (periodo con i giorni risolti da `meta.period`, orario se `fromTime`/`toTime`, punti vendita, fuso orario, data di generazione), per ogni sezione grafico e tabella con la riga dei totali; numerazione "Pagina n di m". Font standard Helvetica: i caratteri fuori da WinAnsi (Windows-1252) diventano `?`.
  - Con più di `limit` righe l'ultima è la somma "Altri" e sotto la tabella compare una nota.
- **Errori:**
  - `401`, `403`, `404`, `413`, `415`, `429` come la query.
  - `422 VALIDATION_ERROR` con `details` per campo (`report.sections.0.columns.2.key`; gli errori della query hanno il prefisso `query.`). Dal backend: `(body)` (`required`, `type`), una chiave del corpo che non è `format`, `query`, `report` (`unknown`), `format` (`required`, `unknown`), `query` e `report` (`required`, `type`), `query.places` e `query.places.N` (`type`, `required`, `tooMany`, `format`). Dal servizio:

    | `issue` | quando |
    |---|---|
    | `unknown` | chiave non ammessa (a ogni livello), `format` fuori dall'elenco, `chart.kind` fuori dall'elenco |
    | `type` | tipo sbagliato |
    | `size` | lunghezza o numero di voci fuori dai limiti, più misure in un `pie` o `heatmap`, `values` vuoto o con più di 100 voci |
    | `format` | testo con caratteri di controllo, direzionali o separatori di riga; `key` di una colonna `ratio` che non rispetta `^[a-z][A-Za-z0-9]{0,39}$` |
    | `unknownQuery` | `sections[].query` non è un `id` di `query.queries` |
    | `notInQuery` | `columns[].key` (o una misura del grafico) non è una dimensione/misura di quella query, `productCode`/`productName` senza la dimensione `product`, oppure una misura di `ratio`, `emptyWhen` o `partialWhen` che non è della query |
    | `duplicate` | `key` di colonna o misura del grafico ripetuta; `key` di una colonna `ratio` uguale a una dimensione, una misura o un campo della query |
    | `notADimension` | `values`, `none` o `unnamed` (dal passo ST9) su una colonna che non è una dimensione |
    | `notARatio` | `percent` su una colonna senza `ratio` (passo ST8) |
    | `notAMeasure` | `emptyWhen` o `partialWhen` su una colonna che non è una misura della query (passo ST8) |
    | `notInColumns` | una misura del grafico non è tra le colonne della sezione |
    | `chartNeedsDimensions` | il grafico non ha le dimensioni che richiede, o non sono tra le colonne (`field` = `…chart.kind`) |
    | `tooManyCategories` | il grafico avrebbe troppe categorie: `line` oltre 400, `bar` e `bar-horizontal` oltre 200, `heatmap` oltre 2 000 celle (`field` = `…chart`). Il `pie` non si rifiuta: oltre 30 fette le più piccole sono sommate in "Altri" |
  - `502 PROVIDER_ERROR` (risposta inattesa del servizio, anche un tipo di file diverso dal formato chiesto), `503 STATS_TOO_HEAVY` (un giorno contabile che non si legge nel tempo limite, oltre 200 000 chiavi di raggruppamento, file oltre 15 MB, PDF oltre 300 pagine o scrittura oltre il limite di memoria: ridurre periodo, punti vendita o righe), `503 BUSY` (servizio occupato: già 2 export in scrittura su quella replica o su quel processo del backend, `Retry-After`), `503 STATS_UNAVAILABLE` (servizio non configurato o cluster non disponibile), `504 STATS_TIMEOUT` (oltre i 15 minuti). Come per la query, a estrazione finita il backend rifà la verifica dei diritti dell'utente (sessione, ruolo, `stats:read`, gruppo, punti vendita, modalità UM): se non vale più, `401` e il file non esce.

### POST /v1/groups/{groupId}/stats/export/stream
Passo ST7b. L'export di `/stats/export` con l'avanzamento. Corpo, autenticazione, permesso, perimetro, validazione, due contatori al minuto (30 e 6) e slot sono **quelli di `/stats/export`**; gli errori **prima** dello stream sono le normali risposte JSON (anche `429` con già un export in corso dell'utente o del gruppo, dal passo ST10, `503 BUSY` con già 2 export in corso nel processo del backend, `429` con già 3 stream del gruppo, `503 BUSY` con già 12 stream nel processo).
- **Risposta `200`:** come `/stats/query/stream` (`application/x-ndjson; charset=utf-8`, non compressa, `no-store`, `nosniff`, `X-Accel-Buffering: no`), più `Content-Disposition: attachment; filename="..."` con lo stesso nome di `/stats/export` (`stats-<from>_<to>.<ext>`, altrimenti `stats.<ext>`), esposto dal CORS: il file è nel corpo, ma il nome si legge dall'header dello stream.
- **Righe (dal passo ST10):** `progress` (come nella query, con heartbeat ogni 15 secondi), poi le righe del file e **una sola riga finale** (`fileEnd` o `error`):

  | Riga | Quando |
  |---|---|
  | `{"type":"fileStart","contentType":"text/csv; charset=utf-8"}` | **una sola**, prima dei byte del file. `contentType` è quello del formato chiesto (`text/csv; charset=utf-8`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `application/pdf`); un tipo diverso è un errore |
  | `{"type":"fileChunk","base64":"..."}` | zero o più, **in ordine**: un pezzo del file in base64, di **al più 1 MiB** di byte (la riga arriva a circa 1,4 MB; oltre 2 MB il backend chiude lo stream con un errore). Il file è inviato **mentre il servizio lo produce**, aspettando il client: un lettore lento rallenta la produzione invece di riempire la memoria |
  | `{"type":"fileEnd","bytes":123456}` | **ultima riga** di un export riuscito: `bytes` è la dimensione del file e deve essere la somma dei pezzi ricevuti |
  | `{"type":"error","error":{ code, message, details? }}` | **ultima riga** di un errore dopo l'inizio dello stream, con i codici della query più `STATS_TOO_HEAVY` per un file troppo grande; `UNAUTHENTICATED` se la verifica finale dei diritti fallisce. **Se l'errore arriva dopo `fileStart` il client scarta quanto ha ricevuto**: senza `fileEnd` non c'è nessun file |

  **Tetti (dal passo ST10).** Il file di uno stream è al più **200 MiB** (`STATS_TOO_HEAVY` oltre; il file di una route a risposta unica resta a 15 MB); l'intero stream di un export, righe e a capo compresi, al più **280 MiB** e ogni riga al più 2 MiB (gli stream delle query restano a 24 MB). Un foglio XLSX contiene al più **1 048 575 righe** (oltre, `STATS_TOO_HEAVY` con il consiglio di usare il CSV o un periodo più breve); il PDF resta a 15 MB e 300 pagine. Il backend scrive ogni riga appena arriva e se il client **non legge per 60 secondi** taglia lo stream e abbandona quello del servizio. Un client che aspettava l'unica riga `file` deve passare a `fileStart`, `fileChunk` e `fileEnd` (la forma a risposta unica non cambia).

  Il client decodifica ogni `base64` man mano che arriva e salva il file con il nome dell'header. Annullare la richiesta ferma la lettura e la scrittura.

### GET /v1/groups/{groupId}/stats/guides
Passo ST20. Le **guide delle statistiche** nella lingua dell’utente (italiano, altrimenti inglese): il glossario e una guida per ogni tabella o grafico, con che cosa mostra, come si calcola e come si legge. Testi statici del servizio delle statistiche, uguali per tutti i gruppi.
- **Autenticazione e permesso:** Bearer backoffice, `stats:read`, gruppo come ogni route di gruppo (fuori perimetro `404`). Non aperta alla chiave di negozio né alle API pubbliche.
- **Limiti:** nessun corpo; contatore condiviso con la query (30 al minuto per utente, `RATE_LIMIT_STATS_PER_USER`): oltre `429 RATE_LIMITED` con `Retry-After`.
- **Risposta `200`:** `Cache-Control: no-store` con un `ETag` debole; con `If-None-Match` uguale la risposta è `304` senza corpo.
  ```json
  { "data": { "lang": "it", "guides": [ { "id": "dashboard.sales", "title": "Vendite", "text": "Le tre cifre grandi…\n**Che cosa vedi**\n- **Venduto**: …", "related": ["glossary.revenue", "glossary.averageTicket"] } ] } }
  ```
  `id` ha la forma `famiglia.nome` (`glossary.*` per il glossario, `<pagina>.<sezione>` per le altre); `text` usa una marcatura a righe: `\n` separa le righe, `- ` apre una voce di elenco, una riga tutta tra `**…**` è un titolo, `**…**` dentro una riga è grassetto. `related` elenca gli id delle guide da leggere dopo (esistono sempre).
- **Errori:** `401`, `403` (permesso), `404` (gruppo fuori perimetro), `429`, `503 STATS_UNAVAILABLE` e `502 PROVIDER_ERROR` se il servizio delle statistiche non risponde o risponde male (senza testo del servizio).

### POST /v1/groups/{groupId}/stats/advanced-report
Passo ST10 (decisioni dell'utente del 2026-12-01: route dedicata, forme fisse azienda → punto vendita → giorno con i subtotali dal server, dettaglio per giorno in pagina fino a 62 giorni, log delle sale in sola lettura). Il report avanzato: per il periodo e il perimetro scelti, un **elenco fisso di voci** per il totale generale, per ogni azienda, per ogni punto vendita e, a richiesta, per ogni giorno di ogni punto vendita. Le voci sono quelle di un conto economico del locale (venduto, incassato, coperti, sconti, IVA per aliquota, tipi di pagamento, canali, sale, operatori, dispositivi, ...) e **non si compongono col client**: le query sono fisse nel servizio, il corpo sceglie solo periodo, punti vendita, filtri e cosa includere. Ogni numero è una somma esatta come nelle altre statistiche; i subtotali (punto vendita, azienda, totale) sono sommati dagli **stessi accumulatori** delle righe (mai somme di valori già arrotondati), quindi i punti vendita sommano all'azienda e le aziende al totale.
- **Autenticazione, permesso e perimetro:** come `/stats/query` (Bearer backoffice, `stats:read`, gruppo come ogni route di gruppo; `places` verificato contro il perimetro, fuori perimetro `404`). Non aperta alla chiave di negozio né alle API pubbliche.
- **Limiti:** `application/json`, al più 64 KB; stesso contatore al minuto della query (30 per utente) e stessi slot "in corso" (2 per utente, 6 per gruppo); un periodo di al più 366 giorni; la richiesta può durare fino a 15 minuti. Il report con `days: true` legge **un punto vendita alla volta** (e un punto vendita il cui periodo supera il budget di chiavi si legge in due metà, ricorsivamente fino a un giorno), così la memoria è quella di un solo punto vendita; oltre 200 000 gruppi tenuti insieme, o un giorno di un punto vendita che non si legge nel tempo limite: `503 STATS_TOO_HEAVY`.
- **Corpo** (validato per allowlist; ogni altra chiave `422` `unknown`):

  | Campo | Tipo | Regola |
  |---|---|---|
  | `from`, `to` / `period` | come in `/stats/query` | periodo in giorni contabili o relativo (alternativi, stesse regole e stessi `422`) |
  | `fromTime`, `toTime` | `HH:MM`, facoltativi | restringono il primo e l'ultimo giorno |
  | `places` | array di id, facoltativo | 1–1 000 id distinti nel perimetro |
  | `filters` | oggetto, facoltativo | solo `operators` (1–100 id di utente: le vendite fatte da loro e i log delle loro operazioni) e `customers` (1–50 id di cliente); ogni altra chiave `422` `filters.<chiave>` `unknown`. Con `operators` o `customers` le **note di credito e le fatture differite non si calcolano** (un documento non ha né operatore né cliente): compaiono in `omitted` e il file lo scrive in una nota. `customers` con `logs: true` è `422` `filters.customers` `notForLogs` (un log non ha un cliente) |
  | `days` | booleano, predefinito `false` | blocchi per ogni punto vendita e giorno. **Nella pagina** (questa route e `/stream`) solo fino a **62 giorni** e **62 × 50 giorni-punto vendita**: oltre `422` `days` `tooManyDays` o `tooManyPlaceDays`; il dettaglio per giorno di un periodo più lungo si chiede all'**export** (nessun limite oltre i 366 giorni del periodo) |
  | `categories`, `products` | booleani, predefinito `false` | per ogni punto vendita, **sul periodo intero** (nessuna colonna per giorno): tabella delle categorie (con il livello nell'albero) e dei prodotti (venduto di riga e quantità; al più 1 000 righe, il resto sommato in una riga `__others__`) |
  | `logs` | booleano, predefinito `false` | il riepilogo dei log delle sale (16 misure del livello `log`) per ogni punto vendita, azienda e totale, sul periodo intero e mai per giorno |

- **Risposta `200`:**
  ```json
  { "data": {
    "meta": { "source": "raw", "timezone": "Europe/Rome", "um": false, "places": [{ "id": "665f1c2e9b1d4a0012ab34b3", "name": "Bar Centrale" }], "period": { "from": "2026-11-01", "to": "2026-11-30" } },
    "blocks": {
      "grand": { "items": [
        { "id": "sales", "columns": ["revenue", "salesCount", "averageTicket"], "rows": [{ "key": null, "label": null, "values": { "revenue": 41779.74, "salesCount": 2310, "averageTicket": 18.09 } }] },
        { "id": "settlement", "columns": ["revenue", "unpaid", "collected"], "rows": [{ "key": null, "label": null, "values": { "revenue": 41779.74, "unpaid": 120, "collected": 41659.74 } }] },
        { "id": "vat", "columns": ["lineRevenue", "lineNet", "lineTax"], "rows": [{ "key": "10", "label": null, "values": { "lineRevenue": 35000, "lineNet": 31818.18, "lineTax": 3181.82 } }] } ] },
      "companies": [{ "id": "665f1c2e9b1d4a0012ab3001", "label": "Ristoranti Srl", "block": { "items": [] } }],
      "places": [{ "id": "665f1c2e9b1d4a0012ab34b3", "name": "Bar Centrale", "companyId": "665f1c2e9b1d4a0012ab3001", "block": { "items": [] },
        "categories": { "id": "categories", "columns": ["lineRevenue", "quantity"], "rows": [{ "key": "6650000000000000000000a1", "label": "Pizze", "level": 0, "values": { "lineRevenue": 12000, "quantity": 800 } }] } }],
      "days": [{ "place": "665f1c2e9b1d4a0012ab34b3", "day": "2026-11-01", "block": { "items": [] } }] },
    "logs": { "included": true, "retentionDays": 30, "beyondRetention": true },
    "omitted": [] } }
  ```
  (i blocchi vuoti sono abbreviati). `blocks.days` c'è solo con `days: true` e ha un elemento per ogni punto vendita e giorno **in cui c'è qualcosa** (ordine: punto vendita, poi giorno); `categories` e `products` solo con i rispettivi interruttori.
- **Le voci di un blocco** (`items[].id`, in quest'ordine; `columns` sono le misure del livello, `rows` le righe con `key` e `label` della dimensione, o una sola riga con `key: null` per le voci senza dimensione; ogni riga ha `values` con tutte le misure della voce, 0 dove manca):
  - `sales` (venduto, numero di vendite, scontrino medio), `settlement` (**venduto, non riscosso, incassato = venduto − non riscosso**), `covers` (coperti, media a coperto), `tips` (mance, numero, servizio), `discounts` (sconto sullo scontrino, sconto di riga, righe sconto, sconto totale, vendite scontate, sconto medio, maggiorazioni e loro numero: le tre forme di sconto), `refunds` e `canceled` (resi e annullate, **a parte**, mai sommati né sottratti al venduto), `taxTotals` (imponibile e imposta delle vendite);
  - per dimensione, ognuna con le sue righe ordinate per la prima misura decrescente (le aliquote dalla più bassa): `documentTypes` (tipo documento con vendite, venduto, contanti, elettronico, assegno, buoni, non riscosso, credito fidelity; il tipo `quote` compare **solo con l'elevazione UM**), `paymentMethods` (importo per metodo di pagamento), `paymentTypes`, `channels` (**un solo canale per vendita**, la priorità del canale d'ordine: le righe sommano al totale), `rooms` (con il nome della sala dalla configurazione del punto vendita), `operatorsTakings` (per incasso, `userId`), `operatorsSent` (per invio, `sentBy`: venduto di riga e commissione), `operatorsTable` (per tavolo, `table.userId`) e `operatorsDelivery` (per consegna, `delivery.userId`: **nessuna voce per appuntamento**), `devices`, `tgm` (tabacchi, giochi e monopolio: **solo se c'è almeno una riga**), `productKinds` (cibo, bevande, altro), `vat` (**imponibile e IVA per aliquota calcolati dalle righe**: venduto di riga, imponibile, IVA);
  - `taxReconciliation` (**solo se non è zero**): la differenza tra imponibile e IVA **dei totali di vendita** e quelli **delle righe** (`taxableDifference`, `taxDifference`); le righe sono la fonte, i totali di vendita possono differire di qualche euro;
  - `creditNotes` e `deferredInvoices` (note di credito e fatture differite TD24: importo e numero, **a parte** dal venduto, mai sommati né sottratti; non nei blocchi con filtro `operators` o `customers`, vedi `omitted`);
  - `logs` (solo con `logs: true`, sul totale, sull'azienda e sul punto vendita, **mai nel blocco di un giorno**).
  Nei blocchi dei giorni c'è lo stesso elenco meno `logs`, `categories` e `products`.
- **`logs`:** `included` (se i log sono stati chiesti), `retentionDays` (30: il legacy tiene i log delle sale circa 30 giorni) e `beyondRetention` (vero se il periodo comincia prima: i log coprono solo l'ultima parte, la pagina e i file lo avvertono).
- **Errori:** come `/stats/query`, più `422` `days` `tooManyDays` e `tooManyPlaceDays` (solo route di pagina) e `422` `filters.customers` `notForLogs`; `days`, `categories`, `products` e `logs` non booleani `422` `type`.

### POST /v1/groups/{groupId}/stats/advanced-report/stream
Il report avanzato con l'**avanzamento**: stesso corpo, stessa autenticazione, stesso perimetro, stessi limiti e slot di `/stats/advanced-report` e stesso formato delle righe di `/stats/query/stream` (`progress` con `done`/`total` in unità di lettura, heartbeat ogni 15 secondi, un'unica riga finale `result` con lo stesso `data` o `error`; 3 stream per gruppo e 12 per processo). Gli errori `422` (anche `tooManyDays` e `tooManyPlaceDays`) e `404` arrivano **prima** dello stream come risposte JSON. Verifica finale dei diritti prima di consegnare `result`.

### POST /v1/groups/{groupId}/stats/advanced-report/export
Il file del report avanzato. Corpo `{ "format": "csv" | "xlsx" | "pdf", "query": { … }, "report"?: { … } }`: `query` è **esattamente il corpo di `/stats/advanced-report`** (gli errori hanno il prefisso `query.`); `report`, se presente, deve essere un oggetto ed è ignorato (il layout è fisso). Stessi permesso, perimetro, limiti e contatori dell'export generico (30 e **6 al minuto** per utente, 1 export in corso per utente e per gruppo `429 RATE_LIMITED`, 2 per processo `503 BUSY`), risposta e intestazioni come `/stats/export` (`Content-Disposition` con `stats-<from>_<to>.<ext>`). **Con `days: true` non c'è il limite dei 62 giorni**: il file ha il dettaglio per giorno su tutto il periodo (fino a 366 giorni).
- **CSV e XLSX in formato lungo**, una riga per valore: colonne **Azienda, Punto vendita, Giorno, Voce, Valore, Aliquota**. `Voce` è il percorso «voce › nome della riga › misura» (per esempio «Operatori per tavolo › Rossi Mario › Venduto»); `Giorno` è vuoto per il totale, l'azienda e il punto vendita (il totale generale ha «Totale» in `Azienda`, il subtotale di un'azienda ha il suo nome in `Azienda` e «Totale» in `Punto vendita`); `Aliquota` è valorizzata solo per le righe di «Imponibile e IVA per aliquota». Ordine: righe dell'intestazione (titolo, periodo, orario, punti vendita, fuso, filtri, data di generazione), totale generale, aziende, punti vendita con categorie e prodotti, poi i giorni punto vendita per punto vendita. Il file non contiene mai un id: dove un nome manca scrive «(sconosciuto)», dove la dimensione vale `null` «(nessuno)». Una nota in fondo avverte se i log coprono meno del periodo e se le note di credito e le fatture differite sono escluse da un filtro. L'XLSX ha **un solo foglio** (al più **1 048 575 righe**: oltre `503 STATS_TOO_HEAVY` con il consiglio di usare il CSV o un periodo più breve); il file si scrive **a pezzi mentre si legge** e non sta mai intero in memoria.
- **PDF:** una sezione per ogni soggetto (totale generale, ogni azienda, ogni punto vendita con le sue categorie e i suoi prodotti), tabella voce / valore / aliquota; **senza il dettaglio per giorno** (c'è nel CSV e nell'XLSX). Tetti: 15 MB e 300 pagine.
- **Tetti:** la risposta unica fino a 15 MB; `503 STATS_TOO_HEAVY` oltre.
- **Errori:** quelli di `/stats/export` (`422` con prefisso `query.`, `404`, `429`, `503`, `504`, verifica finale `401`).

### POST /v1/groups/{groupId}/stats/advanced-report/export/stream
L'export del report avanzato con l'avanzamento e il file **a pezzi**: righe `progress`, poi `fileStart`, `fileChunk` e `fileEnd` come in `/stats/export/stream` (file di al più 200 MiB, stream di al più 280 MiB, 60 secondi di stallo del lettore, la riga `error` finale scarta il file ricevuto). L'avanzamento copre le due letture dell'export (il report e, con `days`, i giorni punto vendita per punto vendita). Stessi corpo, limiti, contatori, slot e verifica finale (prima di `fileStart` e di `fileEnd`) di `/stats/advanced-report/export`.

### POST /v1/groups/{groupId}/stats/compare
Passo ST10 (decisione dell'utente del 2026-12-01: confronto tra **due perimetri liberi**, ciascuno con il proprio periodo e i propri punti vendita e operatori). Il servizio legge il lato A e poi il lato B con lo stesso esecutore a blocchi di una query (stessi numeri di `/stats/query` per quel perimetro) e restituisce, per ogni query, le righe sull'**unione delle chiavi** dei due lati con **A, B, differenza e percentuale** per ogni misura.
- **Autenticazione e permesso:** come `/stats/query`. **Il perimetro si verifica per entrambi i lati**: ogni id di `a.places` e di `b.places` fuori perimetro o inesistente è `404`; il token interno porta l'unione dei punti vendita nominati (l'intero perimetro se un lato non ne nomina).
- **Limiti:** `application/json`, al più 64 KB; contatore e slot della query; ogni lato ha le regole e i limiti di una query (periodo di al più 366 giorni, `queries` 1–10 uguali per i due lati, 2 dimensioni, 200 000 chiavi per lato); può durare fino a 15 minuti.
- **Corpo** (allowlist: `a`, `b`, `queries`):

  | Campo | Tipo | Regola |
  |---|---|---|
  | `a`, `b` | oggetto, obbligatori | il corpo di `/stats/query` **senza `queries`** (`from`/`to` o `period`, `fromTime`, `toTime`, `places`, `filters`); i due perimetri sono liberi (uguali, sovrapposti o diversi); `queries` dentro un lato è `422` `a.queries` `unknown`. Gli errori di un lato hanno il prefisso `a.` o `b.` (`a.period`, `b.places.0`, `b.filters.customers`) |
  | `a.reference` (dal passo ST15) | `previous` \| `previousYear`, facoltativo, **solo sul lato `a`** | al posto di `period`, `from` e `to` (insieme: `422` `a.reference` `conflict`; valore sconosciuto: `a.reference` `unknown`; su `b` e in `/stats/query` è una proprietà sconosciuta). A è il periodo di riferimento (base della percentuale) e il server lo deriva **per ogni punto vendita** dai giorni effettivi di B, cioè fino al suo giorno contabile corrente: `previous` = il periodo subito prima (`today`, `yesterday`, `thisWeek`, `lastWeek` −7 giorni; `thisMonth` = giorni 1…min(N, lunghezza) del mese prima; `previousMonth` = il mese prima; `thisYear` = le stesse date dell'anno prima, 29/2 → 28/2; giorni espliciti = altrettanti giorni effettivi prima di `from`); `previousYear` = le stesse date un anno prima (un solo giorno: −364 giorni, stesso giorno della settimana). Se l'ultimo giorno di B è in corso, l'ultimo giorno di A si legge solo fino allo stesso tempo trascorso dall'inizio del giorno contabile |
  | `queries` | array, 1–10 | le query lette per **entrambi** i lati, come in `/stats/query` (errori `queries.N...`) |

- **Risposta `200`:**
  ```json
  { "data": {
    "meta": { "a": { "period": { "from": "2026-10-01", "to": "2026-10-31" }, "places": [] }, "b": { "period": { "from": "2026-11-01", "to": "2026-11-30" }, "places": [] } },
    "results": {
      "total": { "rows": [{ "values": { "revenue": { "a": 38000, "b": 41779.74, "diff": 3779.74, "pct": 9.95 } }, "presence": "both", "others": false }],
        "totals": { "revenue": { "a": 38000, "b": 41779.74, "diff": 3779.74, "pct": 9.95 } }, "truncated": { "a": false, "b": false } },
      "byDay": { "rows": [{ "dayIndex": 1, "dayA": "2026-10-01", "dayB": "2026-11-01", "values": { "revenue": { "a": 1200, "b": 0, "diff": -1200, "pct": -100 } }, "presence": "both", "others": false }], "totals": {}, "truncated": { "a": false, "b": false } } } } }
  ```
  Ogni **misura** è `{ a, b, diff, pct }`: `diff` = B − A **esatta** (decimali, mai sottrazione binaria) e `pct` = (B − A) / A × 100 **esatta e arrotondata commercialmente a 2 decimali** (metà lontano da zero), **`null` se A è 0** (nessuna base). Una chiave che un lato non ha vale 0 per quel lato e `presence` dice dove c'è (`both`, `a`, `b`). Le righe sono quelle di A nel loro ordine, poi quelle che ha solo B; con la dimensione **`day` le righe sono allineate per numero del giorno** (`dayIndex` 1…n dall'inizio di ciascun periodo, nessun campo `day`; `dayA` e `dayB` sono le date, `null` dove un periodo non ha quel giorno), così due periodi di date diverse si sovrappongono su un grafico; (dal passo ST15 lo stesso vale per **`week`** e **`month`**: le righe sono allineate per posizione, `weekIndex`/`weekA`/`weekB` con il lunedì della settimana e `monthIndex`/`monthA`/`monthB` con `AAAA-MM`, `null` dove un periodo non ha quella posizione; l'export ha le colonne `weekA`, `weekB`, `monthA`, `monthB`); **`meta.a.reference`** (`previous` o `previousYear`, solo con `a.reference`) e **`meta.a.cut`** (istante ISO fino a cui è letto l'ultimo giorno di A quando l'ultimo giorno di B è in corso nel primo punto vendita; assente altrimenti) dicono come è stato risolto A; la riga `__others__` di ciascun lato (le chiavi oltre `limit`) si confronta **come una riga a sé**, non per chiave, ed è l'ultima (`others: true`). I `totals` di ogni misura sono su tutti i gruppi di ciascun lato. `truncated` dice quale lato ha superato `limit`. Le altre colonne delle righe (`<dimensione>`, `<dimensione>Label`, `…Hidden`, `productCode`...) sono quelle di una query.
- **Errori:** come `/stats/query`, con i campi prefissati da `a.`, `b.` e `queries.`; `422` `a` o `b` `required`/`type`.

### POST /v1/groups/{groupId}/stats/compare/stream
Il confronto con l'avanzamento: stesso corpo, autenticazione, perimetro (entrambi i lati), limiti e slot di `/stats/compare`; righe `progress` (un solo conteggio per i due lati: i blocchi del lato A, poi quelli del B), heartbeat, un'unica riga finale `result` (lo stesso `data`) o `error`; 3 stream per gruppo e 12 per processo; verifica finale dei diritti prima di `result`.

### POST /v1/groups/{groupId}/stats/compare/export
Il confronto come file. Corpo `{ "format", "query": { "a", "b", "queries" }, "report"?: { "title", "sections" } }`: `query` è esattamente il corpo di `/stats/compare` (errori con prefisso `query.`, `query.a.places`, `query.b.filters`...); `report` è facoltativo e ha la forma di quello dell'export generico (`title`, `sections` con `query`, `title`, `columns`, `totals`; un `chart` si accetta e si ignora: una tabella di confronto non ha grafici). **Senza `report` il file ha una tabella per query** (titolo «Comparison») con le dimensioni e le misure col loro nome. Per ogni **misura** la tabella ha **quattro colonne**: `<nome> (A)`, `<nome> (B)`, `<nome> Δ` e `<nome> %` (la percentuale con il simbolo e «–» dove A è 0); con la dimensione `day` le colonne `day` (numero del giorno), `dayA` e `dayB` (le date). Una sezione ha al più 20 colonne **dopo** l'espansione (`422` `report.sections.N.columns` `size`); una query con molte misure senza `report` si divide in più tabelle. L'intestazione ha le righe di ciascun lato con il prefisso «A · » e «B · » (periodo, orario, punti vendita, fuso, filtri). Limiti, contatori (30 e 6 al minuto, 1 export per utente e per gruppo, 2 per processo), intestazioni della risposta e tetti (15 MB, 300 pagine) come `/stats/export`.

### POST /v1/groups/{groupId}/stats/compare/export/stream
L'export del confronto con l'avanzamento e il file a pezzi (`fileStart`, `fileChunk`, `fileEnd`): come `/stats/export/stream`, con il corpo, i limiti e la verifica finale di `/stats/compare/export`.

### POST /v1/groups/{groupId}/stats/views
Passi ST22a e ST22b. Le **viste con nome**: i calcoli derivati che prima faceva il backoffice dalle risposte (analisi ABC, margini, crescita e calo, cascate del confronto; operatori da guardare, mappa di calore, venduto per ora dei punti vendita, quote nel tempo, venduto giornaliero con media mobile e calendario, saldo dei giochi e andamento di tabacchi, giochi e monopoli) sono calcolati **dal servizio delle statistiche**, una volta sola, con gli stessi numeri delle pagine. Il client non manda mai query, dimensioni o misure: dà il nome della vista, i suoi parametri e il perimetro (o i due lati). Le stesse viste sono lo strumento MCP `get_view`.
- **Autenticazione e permesso:** come `/stats/query` (Bearer backoffice, `stats:read`, gruppo come ogni route di gruppo; ruoli delle statistiche). Non aperta alla chiave di negozio (`403`) né alle API pubbliche (`404`).
- **Perimetro:** ogni id di `places` (o di `a.places` e `b.places` nella vista a due lati) fuori perimetro o inesistente è `404`, mai scartato in silenzio; il token interno porta l'unione dei punti vendita nominati (l'intero perimetro se una parte non ne nomina; vedi la regola strutturale sotto).
- **Limiti:** `application/json`, al più 64 KB; stessi contatori della query (30 richieste al minuto per utente, `429` prima di leggere il corpo; al più 2 in corso per utente e 6 per gruppo, in comune con query, export e stream; `Retry-After`); può durare fino a 15 minuti (`504 STATS_TIMEOUT`). Periodo di al più 366 giorni, come una query.
- **Corpo** (allowlist; la forma dipende dalla vista):

  | Vista | Corpo | Note |
  |---|---|---|
  | `abc` | `{ "view": "abc", "params"?: { "measure": "revenue"\|"quantity"\|"margin" }, "from"/"to" o "period", "fromTime"?, "toTime"?, "places"? }` | `measure` di default `revenue` |
  | `margins` | `{ "view": "margins", "params"?: {}, perimetro }` | |
  | `growth` | `{ "view": "growth", "reference": "previous"\|"previousYear", perimetro }` | `reference` obbligatorio: il periodo è confrontato col periodo di riferimento (stesse regole di `a.reference` di `/stats/compare`) |
  | `compareWaterfalls` | `{ "view": "compareWaterfalls", "a": { perimetro, "filters"?: { "operators"? }, "reference"? }, "b": { perimetro, "filters"?: { "operators"? } }, "tables"?: boolean }` | due lati liberi come `/stats/compare`; l'unico filtro ammesso è `operators`; `reference` solo su `a`; `tables: true` aggiunge a `data` i risultati grezzi del confronto (`tables`), per le tabelle della pagina Confronto |
  | `operatorAttention` | `{ "view": "operatorAttention", perimetro }` | senza `params`, `reference` né `tables`; tutti gli operatori, anche i nascosti (un solo secchio per punto vendita, senza identità) |
  | `weekdayHourHeat` | `{ "view": "weekdayHourHeat", perimetro }` | senza `params`, `reference` né `tables`; tutte e cinque le misure in una risposta |
  | `placeHours` | `{ "view": "placeHours", "reference"?: "previous"\|"previousYear", "tables"?: boolean, perimetro }` | senza `params` |
  | `shareSeries` | `{ "view": "shareSeries", "params"?: { "mix": "payments"\|"orderChannels"\|"documentTypes", "grain": "day"\|"week"\|"month" }, "reference"?, "tables"?, perimetro }` | `mix` di default `payments`, `grain` di default `day` |
  | `salesByDay` | `{ "view": "salesByDay", "reference"?, "tables"?, perimetro }` | senza `params`: vale solo per giorno |
  | `gamesBalance` | `{ "view": "gamesBalance", "reference"?, perimetro }` | senza `params` né `tables`; il filtro tabacchi, giochi e monopoli è fisso (`filters` del client è `422` `unknown`) |
  | `tgmTrend` | `{ "view": "tgmTrend", "params"?: { "grain": "day"\|"week"\|"month" }, "reference"?, perimetro }` | `grain` di default `day`; senza `tables`; filtro fisso come `gamesBalance` |
  | `todayPace` | `{ "view": "todayPace", "places"? }` (passo ST24) | **giorni fissati dal server**: il corpo ammette solo `view`, `params` (vuoto) e `places`; `from`, `to`, `period`, `fromTime`, `toTime`, `reference`, `tables`, `a` e `b` sono `422` `unknown`. Il servizio legge il giorno contabile in corso di ogni punto vendita e, per ogni k da 1 a 4, lo stesso giorno della settimana k settimane prima, una volta **tagliato** alla stessa ora (stesso taglio del confronto con riferimento) e una volta intero |
  | `placesProfile` | `{ "view": "placesProfile", "reference"?, "tables"?, perimetro }` (passo ST25) | senza `params`; due letture per punto vendita (vendite e righe) unite dal servizio; con `tables` le query della scheda «Punti vendita» (`places`, `creditNotes`) e `byLine` |
  | `yearSeasonality` | `{ "view": "yearSeasonality", "places"? }` (passo ST25) | **giorni fissati dal server** come `todayPace` (stesse chiavi ammesse): il mese in corso e gli 11 precedenti di ogni punto vendita, e le stesse date un anno prima con il taglio del giorno in corso |
  | `productsByPlace` | `{ "view": "productsByPlace", perimetro }` (passo ST26) | senza `params`, `reference` e `tables` (`422`); i primi 20 prodotti per venduto e la loro matrice per punto vendita, letta in due fasi: la seconda è ristretta dal servizio a quei prodotti |
  | `productPriceTrend` | `{ "view": "productPriceTrend", "params"?: { "grain": "day"\|"week"\|"month" }, perimetro }` (passo ST26) | senza `reference` e `tables`; il prezzo medio di vendita (venduto ÷ quantità) dei primi 20 prodotti nel tempo |
  | `stoppedProducts`, `categoryAttach`, `productPairs` | `{ "view": …, perimetro }` (passi ST29 e ST30) | senza `params`, `reference` e `tables` (`422`); **calcoli sui dati grezzi** delle vendite, non fatti di query: leggono le vendite normali del perimetro a fette di giorni e contano nel database. Troppo pesanti: `503 STATS_TOO_HEAVY`, mai un risultato tagliato in silenzio |

  **`reference` facoltativo** (le viste a un periodo `placeHours`, `shareSeries`, `salesByDay`, `gamesBalance`, `tgmTrend`): se la chiave c'è, qualunque ne sia il valore (anche `null` o `''`), deve essere `previous` o `previousYear` (altrimenti `422` `reference` `unknown`) e vale come `a.reference` di `/stats/compare`: il periodo di riferimento ha gli stessi punti vendita e orari del periodo; la risposta ha anche `referenceResult`. Sulle viste senza riferimento (`abc`, `margins`, `operatorAttention`, `weekdayHourHeat`) la chiave `reference` è `422` `unknown`. Il doppio delle letture conta come **una** richiesta (e un posto in volo). I punti vendita di `places` sono controllati col perimetro come senza riferimento (`404` fuori perimetro, prima di leggere qualunque dato). **`tables`** sulle viste a un periodo (`placeHours`, `shareSeries`, `salesByDay`): `tables: true` aggiunge a `data` le query grezze della scheda del backoffice (`QueryResult` per query senza riferimento, `CompareResult` per query con riferimento); sulle altre viste a un periodo `tables` è `422` `unknown`.

  Il perimetro è `from` e `to` (giorni contabili `YYYY-MM-DD`) oppure `period`, più `fromTime`, `toTime` e `places`, come in `/stats/query`. **Regola strutturale** (uguale nel backend e nel servizio): se il corpo ha `a` o `b` devono esserci **entrambi** (oggetti) e `places` al livello superiore è `422` `places` `forbidden`; senza `a` e `b` il perimetro è al livello superiore. I punti vendita in gioco sono l'unione di quelli del livello superiore, di `a.places` e di `b.places`; se una parte non ne nomina, il token porta l'intero perimetro dell'utente. **Mai ammessi** (`422`): `queries` a qualunque livello (`forbidden`), `filters` sulle viste a un lato (`unknown`), `filters.customers` a qualunque livello (`forbidden`: le viste non leggono i clienti), `params` che non sia un oggetto di valori semplici (nessuna chiave che inizi con `$`, nessun oggetto o elenco come valore), `tables` su una vista che non lo ammette (`abc`, `margins`, `growth`, `operatorAttention`, `weekdayHourHeat`, `gamesBalance`, `tgmTrend`: `unknown`) o non booleano (`type`), una vista sconosciuta (`view` `unknown`). Gli errori portano solo nomi di campo e codici, mai valori.
- **Risposta `200`:** `{ "data": { "view", "params", "meta", "result", "referenceResult"?, "tables"? } }` (`referenceResult` c'è solo con `reference` ed è della stessa forma di `result`, calcolato sul periodo di riferimento; `meta` è allora `{ "a", "b" }` con `b` il periodo e `a` il riferimento). `params` è normalizzato (i default riempiti); `meta` è quello della query del periodo (`source`, `timezone`, `places`, `period`, `range`...) oppure `{ "a", "b" }` per le viste a due lati (anche `growth`); **non contiene mai la modalità UM**; `result` è `null` quando non c'è nulla da mostrare. Forma di `result` per vista:
  - `abc`: `{ "measure", "valueMeasure", "limits": { "a": 80, "b": 95 }, "lines": [{ "key": { "product", "productLabel", "productName", "productCode" }, "value", "share", "cumulative", "class": "A"\|"B"\|"C"\|null, "others" }], "classes": { "A": { "count", "countShare", "valueShare" }, "B": …, "C": … }, "truncated", "negatives", "excluded": { "count", "revenueShare" } \| null }` (al più 1 001 righe);
  - `margins`: `{ "points": [{ "key", "revenue", "margin", "marginality" }], "medianRevenue", "medianMarginality", "byMargin": [indici in points], "toReview": [indici in points], "excludedCount", "excludedShare", "truncated" }` (al più 1 000 punti);
  - `growth`: `{ "growth": [riga di confronto], "decline": [riga di confronto], "truncated": { "a", "b" } }` (al più 10 righe per elenco; la riga è `{ key…, values: { lineRevenue: { a, b, diff, pct }, quantity: {…} }, presence, others: false }` come in `/stats/compare`);
  - `compareWaterfalls`: `{ "ticket", "categories", "places" }`, ciascuna `null` oppure `{ "steps": [{ "kind": "start"\|"volume"\|"ticket"\|"row"\|"others"\|"end", "value", "key"? }] }` (al più 12 passi; le etichette sono del client).
  - `operatorAttention`: `{ "minSales": 20, "factor": 2, "signals": ["refunds", "canceled", "productsSent", "tablesSent", "tablesPrebilling", "discount"], "rows": [{ "operator": { "operator", "operatorLabel" } \| { "operator": "__hidden__" } \| …, "place": { "place", "placeLabel" }, "salesCount", "revenue", "noSales", "lowSales", "signals": [{ "id", "amount", "ratio": number\|null, "placeRatio": number\|null, "flagged" }], "ticket": { "value", "place", "flagged" }, "flags" }], "analysed", "flagged", "noSales", "truncated" }` (al più 2 000 righe; un segnale scatta quando il rapporto supera il doppio di quello del punto vendita, solo per chi ha almeno 20 vendite nel punto vendita; **è un motivo per guardare, non una prova**; gli operatori nascosti dalle statistiche sono una sola riga per punto vendita, `operator` vale `{ "operator": "__hidden__" }` senza etichetta né id);
  - `weekdayHourHeat`: `{ "weekdays": [1..7], "hours": [number], "cells": { "revenue"\|"salesCount"\|"averageTicket"\|"covers"\|"averagePerCover": [[number\|null]] } }` (una matrice 7 × ore per misura; una cella senza vendite è `null`, come le medie su zero scontrini o coperti);
  - `placeHours`: `{ "places": [{ "key": { "place", "placeLabel" }, "revenue", "hours": [{ "hour", "revenue", "salesCount" }] }], "hours", "max", "more", "truncated" }` oppure `null` (al più 12 punti vendita; serve almeno due punti vendita);
  - `shareSeries` (dal passo ST25 anche `mix: documentTypes`, serie `documentType`): `{ "series": { "<dimensione>": { "times": ["YYYY-MM-DD"…], "lines": [{ "key": { "<dimensione>", "<dimensione>Label" }, "amounts": [number], "shares": [number\|null] }], "cut" } \| null } }` con le serie `paymentChannel` e `paymentType` per `mix: payments` e `orderChannel` per `orderChannels`; al più 1 000 linee e 20 000 celle (linee × periodi) per serie, le linee maggiori restano e `cut` lo dice; un valore negativo conta 0 e un periodo senza totale non ha quota;
  - `salesByDay`: `{ "measure": "revenue", "window": 7, "period": { "from", "to" }, "days": [{ "day", "value", "average": number\|null }], "calendar": { "weeks": [string], "rows": [[{ "day", "value" } \| null]] } \| null }` oppure `null` (al più 366 giorni; la media mobile è `null` per i primi sei giorni; un giorno senza vendite vale 0). Dal passo ST25 il risultato ha anche `"weekdays": [{ "weekday": 1–7, "days", "revenue": number\|null, "salesCount": number\|null, "averageTicket": number\|null }]` (sette voci da lunedì; medie dei soli giorni con vendite), `"anomalyThreshold": 0.3`, `"anomalyMinDays": 4` e `"anomalies": [{ "day", "weekday", "value", "expected", "deviation" }]` (i giorni con vendite il cui venduto dista oltre il 30% dalla media dello stesso giorno della settimana, se quel giorno ha almeno 4 giorni con vendite; ordinati per scostamento assoluto, al più 50);
  - `gamesBalance`: `{ "lines": [{ "key", "product": { "product", "productLabel", "productName", "productCode" } \| null, "winProduct": { "winProduct", "winProductLabel" } \| null, "soldAmount", "winsCount", "winsAmount" }], "soldTotal", "winsCountTotal", "winsAmountTotal", "soldTruncated", "winsTruncated" }` (al più 2 001 righe);
  - `tgmTrend`: `{ "dimension", "periods": [string], "kinds": [{ "kind", "values": [number] }], "games", "wins", "balance", "totals": { "games", "wins", "balance" }, "truncated" }` (al più 366 periodi; somme in centesimi esatti);
  - `todayPace`: `{ "measures": ["revenue", "salesCount", "averageTicket", "revenueWithCovers", "covers", "averagePerCover"], "today": Totali, "reference": Totali \| null, "projection": Totali, "referenceDays": ["YYYY-MM-DD"…], "daysCounted": 0–4, "cut": ISO \| null, "hours": [{ "hour": 0–23, "today": Totali, "reference": Totali \| null }] }` oppure `null` (nessuna riga in nessuna lettura); `Totali` ha un valore per ognuna delle sei misure (`averageTicket` e `averagePerCover` `null` con denominatore 0), arrotondato a due decimali (le medie dei conteggi possono avere decimali). `reference` = somma, sui punti vendita che hanno almeno uno dei 4 giorni con vendite, della media dei giorni tagliati con vendite (un giorno intero senza vendite di un punto vendita è una chiusura ed è escluso); `projection` = per punto vendita oggi + max(0, media dei giorni interi − media dei giorni tagliati), sommato (senza storico vale oggi); per ora, `reference` è la media sui giorni in cui il perimetro ha venduto. `referenceDays` e `cut` sono quelli del primo punto vendita; `meta` è quello della lettura di oggi.
  - `placesProfile`: `{ "points": [{ "key": { "place", "placeLabel" }, "salesCount", "revenue", "averageTicket": number\|null, "quantity", "itemsPerSale": number\|null }], "medians": { "salesCount", "averageTicket", "itemsPerSale" } (number\|null), "totals": { "salesCount", "revenue", "averageTicket", "quantity", "itemsPerSale" }, "truncated" }` oppure `null` (al più 1 000 punti vendita; `itemsPerSale` = quantità delle righe ÷ vendite; mediane sui valori non nulli);
  - `yearSeasonality`: `{ "measure": "revenue", "months": [{ "month": "YYYY-MM", "value", "previous": number\|null, "change": number\|null, "partial": boolean }], "totals": { "value", "previous", "change" }, "cut": ISO\|null }` oppure `null` (12 mesi dal più vecchio; `partial` è il mese in corso, il cui anno prima è letto fino allo stesso giorno e ora; `change` è `null` se `previous` è `null` o 0; finestra e `cut` del primo punto vendita).
  - `productsByPlace`: `{ "measure": "lineRevenue", "limit": 20, "places": [{ "key": { "place", "placeLabel" }, "revenue", "quantity" }], "products": [{ "key": { "product", "productCode", "productName" }, "revenue", "quantity", "cells": [{ "revenue", "quantity", "share": number\|null } \| null] }], "truncatedPlaces" }` oppure `null` (una cella per punto vendita, nello stesso ordine di `places`; `null` = non venduto lì; `share` = venduto della cella ÷ venduto del prodotto; al più 50 punti vendita, i più grandi sui prodotti mostrati; righe di testo libero e importo non allocato esclusi);
  - `productPriceTrend`: `{ "limit": 20, "grain", "times": [...], "lines": [{ "key": { "product", "productCode", "productName" }, "revenue", "quantity", "averagePrice": number\|null, "prices": [number\|null], "quantities": [number], "first", "last", "change": number\|null }], "cut" }` oppure `null` (prezzo = venduto ÷ quantità, IVA inclusa e dopo gli sconti, `null` dove la quantità è ≤ 0; `change` = (ultimo − primo) ÷ primo). Una lettura della seconda fase che tornasse troncata risponde `503 STATS_TOO_HEAVY`, mai celle mancanti.
  - `stoppedProducts`: `{ "previousDays": { "from", "to" }, "products": [{ "key": { "product", "productCode", "productName" }, "previousRevenue", "previousQuantity", "previousSales", "lastSoldDay" }], "totals": { "products", "previousRevenue" }, "soldProducts", "truncated" }` oppure `null` (prodotti venduti nel periodo precedente di pari durata e mai nel periodo scelto; al più 200, i più grandi per venduto precedente; `totals` è su tutti i fermi);
  - `categoryAttach`: `{ "sales", "categories": [{ "key": { "rootCategory", "rootCategoryLabel" }, "sales", "share" }], "cells": [[number\|null]], "pairs": [{ "a", "b", "together", "attach", "lift": number\|null }], "minTogether": 5, "truncated" }` oppure `null` (`cells[i][j]` = quota delle vendite con la categoria `i` che hanno anche la `j`; `a` e `b` sono indici in `categories`; al più 30 categorie e 50 coppie, `truncated` se una delle due liste è tagliata);
  - `productPairs`: `{ "sales", "consideredProducts", "minTogether": 5, "pairs": [{ "a": { "product", "productCode", "productName", "sales" }, "b": {…}, "together", "support", "confidenceAB", "confidenceBA", "lift" }], "truncated" }` oppure `null` (coppie tra i primi 200 prodotti per numero di vendite; al più 100 coppie con almeno 5 vendite insieme). In tutte e tre: righe di testo libero e importo non allocato esclusi, un prodotto conta una volta per vendita, in un conto diviso ogni parte è una vendita; nessun dato di clienti, operatori o dispositivi.
  Le chiavi delle righe hanno solo i campi di dimensione di prodotto, categoria, punto vendita, operatore, giochi e canali o metodi di pagamento, mai dati dei clienti. Con `tables: true` `data.tables` ha, per ogni query del confronto, il risultato come in `/stats/compare` (`total`, `categories`, `places`, `byDay`…): è per il backoffice e **non** è raggiungibile dall'MCP. Sulle viste a un periodo `data.tables` ha per ogni query il risultato come in `/stats/query` (`rows`, `totals`, `truncated`), o come in `/stats/compare` con `reference`.
  **Nomi degli utenti.** Il backoffice vede gli operatori e gli altri utenti come «cognome nome»; dall'MCP il nome di un utente è sempre e solo il suo nome utente (`userName`), perché il token interno porta il claim `userLabels` (`full` per `/v1`, `userName` per ogni chiamata dell'MCP). Dal passo ST23a il token porta anche il claim obbligatorio `customerData` (`full` per `/v1`, `aggregate` per ogni altra credenziale), che chiude ai token non di sessione i dati dei clienti: vedi «Server MCP delle statistiche». Dal passo ST23a il token porta anche `customerData` (`full` per `/v1`, `aggregate` per ogni chiamata dell'MCP): vedi «Dati esposti».
  ```json
  { "data": { "view": "abc", "params": { "measure": "revenue" },
    "meta": { "source": "raw", "timezone": "Europe/Rome", "period": { "from": "2026-11-01", "to": "2026-11-30" }, "places": [], "range": null },
    "result": { "measure": "revenue", "valueMeasure": "lineRevenue", "limits": { "a": 80, "b": 95 }, "lines": [{ "key": { "product": "6540…", "productLabel": "Pizza" }, "value": 1250.5, "share": 0.31, "cumulative": 0.31, "class": "A", "others": false }], "classes": {}, "truncated": false, "negatives": 0, "excluded": null } } }
  ```
- **Errori:** `401`, `403`, `404` (gruppo fuori scope, punto vendita fuori perimetro o inesistente; **non esiste** `/stats/views/export`: `404`), `413`, `422 VALIDATION_ERROR` (con i campi sopra e quelli del servizio: `params.measure` `unknown`, `reference` `required`/`unknown`, `a`/`b` `required`/`type`, `a.places`/`b.places` `tooMany` se un lato è aperto e il perimetro supera 1 000 punti vendita), `429 RATE_LIMITED`, `503 STATS_UNAVAILABLE`/`STATS_TOO_HEAVY`/`BUSY`, `504 STATS_TIMEOUT`, `502 PROVIDER_ERROR` (servizio in errore o token rifiutato, senza dettagli).
- **Esportazione:** le viste non hanno export server; il CSV di una card del backoffice si costruisce in locale dal risultato della vista.

### POST /v1/groups/{groupId}/stats/views/stream
La vista con l'**avanzamento**: stesso corpo, autenticazione, perimetro, limiti, contatori e slot di `/stats/views`, e stessa forma delle righe di `/stats/query/stream` (`application/x-ndjson; charset=utf-8`, non compressa, `no-store`, `nosniff`): righe `progress` con `done`/`total`, heartbeat, poi un'unica riga finale `{"type":"result","data":{ view, params, meta, result, referenceResult?, tables? }}` (lo stesso `data` di `/stats/views`) o `{"type":"error","error":{…}}`. Gli errori `404` e `422` arrivano **prima** dello stream come risposte JSON. 3 stream per gruppo e 12 per processo. **Verifica finale dei diritti** prima della riga `result`: se l'utente li ha persi (sessione revocata o scaduta, ruolo, gruppo, permesso, punti vendita) l'ultima riga è `UNAUTHENTICATED` e nessun dato esce. Il backoffice usa questa forma.

### PUT /v1/me/stats-um
- **Autenticazione e permesso:** Bearer backoffice, `stats:read`.
- **Corpo:** `{ "pin": "1234" }` (3–6 cifre, nessun'altra chiave, al più 1 KB): il PIN dell'utente.
- **Risposta `200`:** `{ "data": { "expiresAt": "2026-11-30T18:00:00.000Z" } }`: l'elevazione vale per la sessione corrente fino a `expiresAt` (`STATS_UM_TTL_MINUTES`, default 240 minuti), sopravvive al refresh e termina con logout, revoca o scadenza della sessione e con ogni cambio del PIN dell'utente (anche da un amministratore).
- **Errori:** `403 UM_PIN_INVALID` (PIN errato, non impostato o vuoto: risposta identica); `429 RATE_LIMITED` oltre 5 tentativi al minuto o dopo 10 PIN errati nel giorno UTC (blocco fino a fine giornata, anche col PIN giusto: `Retry-After` fino alla mezzanotte UTC). Eventi `stats.umEnabled`, `stats.umDenied` e l'allerta `stats.umLocked`.

### DELETE /v1/me/stats-um
- Toglie l'elevazione della sessione corrente: `204`, anche se non era attiva. Evento `stats.umDisabled`.

`GET /v1/me` (e la risposta di `PATCH /v1/me`) porta `statsUmUntil`: scadenza ISO dell'elevazione della sessione corrente, o `null`.

## CRM (`/v1`, passi ST13b e ST13c)

Il CRM legge i **clienti** di un gruppo (le persone il cui id è copiato nelle vendite) e li descrive: elenco con filtri, scheda del singolo cliente, panoramica (nuovi, ricorrenti, dormienti, frequenza, concentrazione, identificazione, coorti, segmenti RFM, fedeltà) e compleanni. Tutto è calcolato **a richiesta** dal servizio interno `stats-service` (sola lettura sul nodo analytics, nessun profilo precalcolato, nessun batch notturno); il backend autentica, applica permesso e perimetro e inoltra, come per le statistiche (stesso codice di guardia: perimetro, slot, token interno, verifica finale). Funzionamento e definizioni in `doc/Technical-Guide.md` §14.13, regole di sicurezza in `doc/Security-Model.md` §11-bis.14. La pagina Clienti delle statistiche (§ "Statistiche") resta com'è.

**Dal passo ST13c** il CRM ha anche **tag** (etichette dei clienti, manuali o automatici), **regole** (la condizione di un tag automatico) e **segmenti** (filtri salvati, mai scritti sul cliente): vedi "Tag, regole e segmenti (passo ST13c)" dopo i compleanni; l'elenco e la scheda dei clienti ne mostrano i tag e l'elenco e l'export li usano come filtri. Funzionamento in `doc/Technical-Guide.md` §14.14.

Valgono per **tutte** le route di questa sezione:
- **Superficie e autenticazione.** Solo `/v1` (`kind: 'user'`, `group: true`, DPoP come ogni route utente); **non aperte** alla chiave di negozio (`403`) né alle API pubbliche; il server MCP non le usa. Le letture di clienti, panoramica e compleanni sono `POST` con corpo JSON (come le statistiche: la richiesta ha troppi parametri e un termine di ricerca che non deve stare in un URL); le risorse di tag e segmenti (dal passo ST13c) sono REST normali (`GET`, `POST`, `PATCH`, `DELETE`), con le sole anteprime e la scrittura dei tag sui clienti in `POST`. Risposte sempre `Cache-Control: no-store`.
- **Permessi.** `crm:read` (flag `crm.r` della matrice; modulo `crm`, il 14° della matrice, vedi "Gestione utenti") per query, stream e per tutto ciò che non è un file. `crm:export` per i file: **solo il SA** (con `crm.r`), mai CA e PA. **Dal passo ST13c:** `crm:manage` (flag `crm.w`) per creare, modificare ed eliminare tag e segmenti, per le anteprime e per le librerie suggerite: **solo il SA**; `crm:tag` (flag `crm.w`) per mettere e togliere i tag **manuali** ai clienti: SA, CA e PA, **dentro il proprio perimetro**. Ogni scrittura richiede anche `crm:read` (altrimenti `403`). Il tetto del ruolo contiene `crm:read` per SA, CA e PA (questi ultimi due solo se la matrice lo concede) e **non** per PSA, D ed E: per loro `403 FORBIDDEN`. Un modulo `crm` assente nella matrice di un utente non dà nessun permesso.
- **Perimetro.** Il gruppo è quello del percorso (come ogni route di gruppo: fuori perimetro `404`). Un CA vede solo l'attività dei clienti nei punti vendita delle sue aziende, un PA nel proprio: `places` fuori perimetro o inesistente `404`, e i numeri di un cliente (visite, importi, nome copiato) sono calcolati **solo sulle vendite dei punti vendita del chiamante**. I punti vendita nel cestino restano esclusi, come nelle statistiche.
- **Dati del contatto e margine, decisi dal server.** Compleanno, presenza di e-mail e telefono (mai i valori), punti e numero di carte, filtro `hasCard`, blocchi di fedeltà e compleanni della panoramica escono **solo** se il chiamante ha **anche** `contacts:read`; il margine per cliente **solo** se ha anche `stats:read`. Non c'è nessun parametro del client per chiederli: il backend firma l'inclusione nel token interno, e la verifica finale la ricontrolla.
- **Chi è un cliente.** L'id copiato nella vendita (`customer._id`, `ObjectId` o 24 esadecimali); le vendite con un cliente senza id (creato al volo al punto vendita) non sono nel CRM e si contano come «copie senza anagrafica» nell'identificazione. **Sono esclusi** (da elenchi, scheda, conteggi per persona e segmenti) i clienti il cui contatto non esiste più, è nel cestino, è eliminato o ha `profilingOptOut: true` (sezione "Contatti"). Il nome è quello **copiato nelle vendite del perimetro** (il più recente non vuoto, ripulito, al più 200 caratteri), mai quello del contatto.
- **Finestra di profilazione.** Le uscite **per persona** (elenco e scheda: visite, importi, abitudini, prodotti preferiti, margine; segmenti RFM; coorti) usano solo le vendite della finestra di `statsSettings.crmProfilingMonths` mesi (1–36, predefinito 12, vedi "Gruppi") che **termina alla fine del periodo** chiesto. I **conteggi aggregati** della panoramica (nuovi, ricorrenti, dormienti, frequenza, concentrazione) usano **tutto lo storico** delle vendite con cliente (dal 2010-01-01, `meta.historyFrom`; `meta.dataSince` è il primo giorno con una vendita con cliente trovato). Il riquadro `meta.horizon` dice quale orizzonte vale (`window` o `history`).
- **Limiti.** `application/json`, al più 64 KB. **20 richieste al minuto per utente** (`crm:user`, un limite fisso del codice e non una variabile di ambiente, applicato prima di leggere il corpo); i file hanno **in più 6 al minuto** per utente (`crm-export:user`); dal passo ST13c tutte le **scritture** (tag, segmenti, librerie, tag sui clienti) hanno **30 al minuto** per utente (`crm-write:user`, fisso nel codice, applicato prima di leggere il corpo; la scrittura di tag sui clienti conta anche su `crm:user`): oltre `429 RATE_LIMITED` con `Retry-After`. Gli slot "in corso" (utente e gruppo), i tetti degli stream (3 per gruppo, 12 per processo) e degli export (1 per utente e per gruppo, 2 per processo) sono **quelli delle statistiche**, condivisi: una query CRM e una query di statistiche dello stesso utente contano insieme. Una richiesta può durare fino a 15 minuti (`504 STATS_TIMEOUT`).
- **Tetti di capacità.** Al più **200 000 clienti** per richiesta (contati mentre si leggono) e il budget di memoria del processo del servizio: oltre `503 STATS_TOO_HEAVY` (ridurre il periodo o i punti vendita), servizio occupato `503 BUSY`, servizio non configurato `503 STATS_UNAVAILABLE`.
- **Periodo.** `from` e `to` (giorni contabili `AAAA-MM-GG`, al più 366 giorni) oppure `period` relativo, alternativi, con le stesse regole e gli stessi `422` di `/stats/query` (`from`/`to` `format`, `to` `beforeFrom`/`periodTooLong`, `period` `unknown`/`conflict`). Non c'è `places` obbligatorio: senza, vale tutto il perimetro (oltre 1 000 punti vendita nel perimetro e senza `places` `422` `places` `tooMany`).

**Forma comune delle risposte `200`:** `{ "data": … }`. Dove c'è `meta`:
```json
{ "timezone": "Europe/Rome",
  "places": [{ "id": "665f…", "name": "Bar Centrale", "timezone": "Europe/Rome" }],
  "period": { "from": "2026-11-01", "to": "2026-11-30" },
  "window": { "from": "2025-12-01", "to": "2026-11-30", "months": 12 },
  "horizon": "window", "dataSince": "2022-03-14" }
```
(`historyFrom` è presente solo con `horizon: "history"`.)

**Forma comune delle stream.** Ogni risorsa ha la sua route `…/stream` con lo **stesso corpo, gli stessi permessi, perimetro e limiti** e il formato NDJSON delle statistiche (`application/x-ndjson; charset=utf-8`, non compressa, `no-store`, `nosniff`, `X-Accel-Buffering: no`): righe `{"type":"progress","phase":"customers","done":3,"total":12}` (le fasi sono `customers`, `sales` per l'identificazione, `customer` per la scheda; heartbeat ogni 15 secondi), poi **una** riga finale `{"type":"result","data":{…}}` (esattamente il `data` della route a risposta unica) oppure `{"type":"error","error":{ "code", "message", "details"? }}` (codici: `VALIDATION_ERROR`, `NOT_FOUND`, `FORBIDDEN`, `STATS_TOO_HEAVY`, `BUSY`, `STATS_UNAVAILABLE`, `STATS_TIMEOUT`, `PROVIDER_ERROR`, `UNAUTHENTICATED` se la verifica finale fallisce). Gli errori trovati **prima** dello stream (`401`, `403`, `404`, `413`, `415`, `422`, `429`, `503 BUSY`) sono le normali risposte JSON. Chiudere la connessione annulla la lettura. Il backoffice usa le route in stream.

**Verifica finale.** Prima di consegnare `result`, `fileStart` e `fileEnd` il backend rifà la verifica delle statistiche con il permesso della route (**`crm:read`**, non `stats:read`): sessione, utente e ruolo, `crm:read`, gruppo e punti vendita ancora nel perimetro, e in più `contacts:read` se il token includeva i dati del contatto, `stats:read` se includeva il margine, e **la finestra di profilazione del gruppo invariata** (se il SA la cambia mentre la richiesta gira, la risposta non esce). Altrimenti la riga finale è `UNAUTHENTICATED` e nessun dato esce.

**Errori comuni.** `401` (credenziale; a lettura finita anche per la verifica finale), `403 FORBIDDEN` (ruolo o permesso mancante, chiave di negozio), `404 NOT_FOUND` (gruppo o punto vendita fuori perimetro o inesistente; un cliente sconosciuto, senza vendite nel perimetro, escluso o opposto alla profilazione dà **lo stesso** `404` per ogni caso), `413`, `415`, `422 VALIDATION_ERROR` con `details` per campo (mai il valore: né il termine di ricerca né il cursore compaiono in un errore), `429 RATE_LIMITED` (contatori al minuto, slot in corso, stream ed export in corso; `Retry-After`), `502 PROVIDER_ERROR`, `503 STATS_TOO_HEAVY` / `BUSY` / `STATS_UNAVAILABLE`, `504 STATS_TIMEOUT`.

### POST /v1/groups/{groupId}/crm/customers
L'elenco dei clienti: i clienti con almeno una vendita nella **finestra di profilazione**, nel perimetro e non esclusi, ciascuno con i propri numeri della finestra.
- **Permesso:** `crm:read`.
- **Corpo** (nessun'altra chiave: `422` `unknown`):

  | Campo | Tipo | Regola |
  |---|---|---|
  | `from`, `to` / `period` | come sopra | periodo; `to` è la fine della finestra di profilazione. Obbligatori come in `/stats/query` (`from`/`to` oppure `period`) |
  | `places` | array | 1–1 000 id distinti di punti vendita (24 esadecimali minuscoli), nel perimetro; assente = tutto il perimetro |
  | `search` | stringa | ricerca per **inizio del nome copiato**, 2–50 caratteri dopo il trim, senza caratteri di controllo né direzionali (U+0000–U+001F, U+007F–U+009F, U+200E/F, U+2028/9, U+202A–U+202E, U+2066–U+2069); si confronta in memoria sul nome normalizzato (NFKC, minuscolo, senza segni diacritici, spazi compressi). Mai nei log né negli errori: un termine non valido è `422` `search` `format` senza il testo |
  | `filters.status` | stringa | `new` (prima visita della finestra nel periodo), `returning` (visite prima del periodo e nel periodo), `dormant` (visite nella finestra ma nessuna nel periodo) |
  | `filters.segment` | stringa | uno degli 11 segmenti RFM (`champions`, `loyal`, `potentialLoyalist`, `newCustomers`, `promising`, `needAttention`, `aboutToSleep`, `atRisk`, `cantLoseThem`, `hibernating`, `lost`) |
  | `filters.minVisits`, `maxVisits` | intero ≥ 0 | visite della finestra; `max` minore di `min` `422` `beforeMin` |
  | `filters.minRevenue`, `maxRevenue` | numero ≥ 0 | venduto della finestra (euro) |
  | `filters.minDaysSinceLastVisit`, `maxDaysSinceLastVisit` | intero ≥ 0 | giorni dall'ultima visita alla fine del periodo |
  | `filters.hasCard` | booleano | ha (o non ha) almeno una carta fedeltà; **solo con `contacts:read`**, altrimenti `422` `filters.hasCard` `forbidden` |
  | `filters.tags` | oggetto | (passo ST13c) `{ "match": "all" \| "any", "ids": ["<id>", …] }`: 1–20 id **distinti** di tag del gruppo (24 esadecimali minuscoli); `all` = il cliente ha **tutti** quei tag, `any` = **almeno uno** (manuali, conquistati o dinamici). `match`/`ids` `required`, `enum`, `type`, `tooMany`, `format`, `incorrect` (id ripetuto); un id che non è un tag del gruppo `422` `filters.tags.ids.N` `incorrect`; un tag che dipende dai dati del contatto senza `contacts:read` `422` `unavailable` |
  | `filters.segmentId` | stringa | (passo ST13c) l'id di un **segmento salvato** (24 esadecimali minuscoli): il backend legge il filtro salvato e lo manda al servizio, **il client non manda mai un filtro**. Inesistente `422` `incorrect`; un segmento che usa dati del contatto senza `contacts:read`, il margine senza `stats:read` o un tag che dipende dai dati del contatto senza `contacts:read` `422` `unavailable` (mai un filtro scartato in silenzio); `type`/`format`. Non si combina con `filters.segment` (il segmento RFM in testo): insieme `422` `filters.segmentId` `incorrect`; un `filters.segment` che è un oggetto `422` `notAllowed` |
  | `sort` | stringa | `name` (predefinito), `lastSale`, `visits`, `revenue`, `daysSinceLastVisit`; altro `422` `unknown` |
  | `direction` | stringa | `asc` o `desc`; predefinita `asc` per `name` e `daysSinceLastVisit`, `desc` per gli altri. L'ordine è totale (a parità, per id crescente) |
  | `limit` | intero | 1–200, predefinito 50 |
  | `cursor` | stringa | quello di `page.nextCursor`: **opaco**, al più 200 caratteri, valido solo per lo stesso `sort`; uno diverso `422` `cursor` `format` |

  Tutti i filtri sono opzionali e valgono insieme (in AND). Gli stessi campi (tranne `limit` e `cursor`) servono all'export. Dal passo ST13c il corpo **non ammette** le chiavi `tagging`, `earned`, `ruleScopes` e `stale` (le scrive solo il backend verso il servizio: `422` `unknown`). Con `filters.tags` o `filters.segmentId` il filtro restringe l'elenco **prima** dell'ordinamento e della pagina (i `totals` sono quelli dei clienti che lo passano); senza, i tag si calcolano solo per le righe della pagina restituita.
- **Esempio:**
  ```json
  { "period": "last30days", "places": ["665f…"], "search": "mar", "filters": { "status": "returning", "minVisits": 2 }, "sort": "revenue", "limit": 50 }
  ```
- **Risposta `200`:**
  ```json
  { "data": {
      "meta": { "timezone": "Europe/Rome", "places": [ … ], "period": { "from": "2026-11-01", "to": "2026-11-30" }, "window": { "from": "2025-12-01", "to": "2026-11-30", "months": 12 }, "horizon": "window", "dataSince": "2025-12-03" },
      "items": [ { "id": "665f1c2e9b1d4a0012ab34ce", "name": "Mario Rossi", "status": "returning", "segment": "loyal",
          "visits": 14, "visitsInPeriod": 3, "sales": 17, "revenue": 412.5, "revenueInPeriod": 96, "averageTicket": 24.26, "averagePerVisit": 29.46,
          "firstVisit": "2025-12-03", "lastVisit": "2026-11-27", "daysSinceLastVisit": 3,
          "margin": { "amount": 151.2, "coverage": 0.9731 },
          "contact": { "hasEmail": true, "hasPhone": false, "points": 120, "cards": 1 },
          "tags": [ { "id": "665f1c2e9b1d4a0012ab3401", "origin": "dynamic" }, { "id": "665f1c2e9b1d4a0012ab3402", "origin": "manual" } ] } ],
      "page": { "limit": 50, "hasMore": true, "nextCursor": "WyJtYXJpbyIsIjY2NWYuLi4iXQ" },
      "totals": { "customers": 214, "visits": 1830, "sales": 2104, "revenue": 51240.8 },
      "rfm": { "method": "quintiles", "customers": 523, "discriminating": { "recency": true, "frequency": true, "monetary": true } },
      "stale": [ { "kind": "tag", "id": "665f1c2e9b1d4a0012ab3403", "reason": "place" } ],
      "earnedTruncated": false } }
  ```
  `items[].margin` solo con `stats:read` (`coverage`: quota del venduto netto delle righe con costo medio noto, 0–1; `null` se il cliente non ha venduto netto); `items[].contact` solo con `contacts:read` (mai i valori di e-mail e telefono). Le visite sono **giornate contabili distinte** del punto vendita (più scontrini nello stesso giorno sono una visita); il venduto è al netto dei resi, come nelle statistiche; gli importi sono in euro con due decimali, `averageTicket` = venduto / vendite, `averagePerVisit` = venduto / visite. `totals` somma **tutti** i clienti che passano i filtri (non solo la pagina). `rfm` dice come sono stati assegnati i segmenti (vedi `doc/Technical-Guide.md` §14.13: sotto 25 clienti `terciles`, una dimensione senza discriminazione ha `false`). Gli stati e i segmenti dell'elenco sono calcolati **dentro la finestra**.
- **Tag, `stale` e `earnedTruncated` (passo ST13c).** I tre membri compaiono solo quando il gruppo ha almeno un tag che il chiamante può vedere (o la richiesta usa un segmento salvato); altrimenti la risposta è quella di prima.
  - `items[].tags` è l'elenco dei tag del cliente, nell'ordine in cui `GET …/crm/tags` li dà: `id` e `origin`, **mai nome né colore** (si leggono da `GET …/crm/tags`). `origin` è `manual` (messo a mano), `earned` (conquistato: salvato la prima volta che una lettura lo ha trovato vero, o appena trovato vero in questa lettura) o `dynamic` (una regola dinamica lo trova vero **ora**, non è mai salvato). Un cliente ha tag **solo** se è nel perimetro del chiamante; una regola può guardare punti vendita fuori dal perimetro, ma il risultato è **solo** il bit «ha il tag»: i numeri di ogni riga restano quelli del perimetro del chiamante.
  - `stale` elenca i tag e i segmenti **da rivedere**: `{ "kind": "tag" \| "segment", "id", "reason" }` con `reason` `place` (un punto vendita della regola è nel cestino o non c'è più), `product` (un prodotto citato è nel cestino o non c'è più), `tag` (un tag citato da un segmento non c'è più) o `window` (la finestra della regola è più lunga della finestra di profilazione, accorciata dopo il salvataggio). Una regola da rivedere **non dà nessun cliente** e **non toglie mai** un tag conquistato già salvato (questi restano visibili). Il backend non riscrive mai i segmenti: li segnala qui.
  - `earnedTruncated` è `true` quando qualche tag conquistato trovato vero in questa lettura **non è stato salvato** (più di 50 000 clienti nella risposta, oltre 5 secondi di scrittura, un tag cambiato o eliminato nel frattempo, indici non disponibili, scrittura fallita): sarà salvato da una lettura successiva. La lettura **non fallisce mai** per questo.
  - I tag conquistati si salvano dall'elenco e dalla scheda (e dalle loro stream), **dopo** la verifica finale del permesso e prima della riga `result`; gli export e le anteprime **non scrivono nulla**.
- **Errori:** quelli comuni; `422` con `details` per campo: `(body)`/`places`/`places.N` (dal backend: `required`, `type`, `size`, `format`, `duplicate`, `tooMany`), poi dal servizio `unknown` (chiave non ammessa a ogni livello), `format` (`from`, `to`, `search`), `range` (`limit`, numeri dei filtri), `unknown` (`status`, `segment`, `sort`, `direction`), `type`, `forbidden` (`filters.hasCard`), `beforeMin`, `cursor` `format`; dal passo ST13c anche `filters.tags…` e `filters.segmentId` come nella tabella e le chiavi riservate `unknown` (dal servizio, per i tag, anche `size`, `duplicate`, `unavailable`). `503 STATS_TOO_HEAVY` oltre 200 000 clienti o il budget di memoria (le regole dei tag aggiungono lo stato per punto vendita e finestra: vedi `doc/Technical-Guide.md` §14.14); `413 PAYLOAD_TOO_LARGE` anche se le definizioni dei tag, aggiunte dal backend al corpo, non ci stanno nei 64 KB del servizio.

### POST /v1/groups/{groupId}/crm/customers/stream
L'elenco con l'avanzamento: corpo, permesso e limiti di `…/crm/customers`, formato delle righe come descritto sopra. Il `result` finale è il `data` dell'elenco.

### POST /v1/groups/{groupId}/crm/customers/export
Il file (CSV, Excel o PDF) dell'elenco con gli **stessi filtri e ordinamento** del corpo. **Solo SA** (`crm:export`), che quindi vede nel file ciò che vede a video.
- **Corpo:** `{ "format": "csv" | "xlsx" | "pdf", "query": { … } }`, nessun'altra chiave (`422` `unknown`; `format` `required`/`unknown`; `query` `required`/`type`). `query` è il corpo dell'elenco **senza `limit` e `cursor`** (errori con prefisso `query.`); dal passo ST13c può avere `filters.tags` e `filters.segmentId` (errori `query.filters.tags…` e `query.filters.segmentId`), con le stesse regole dell'elenco. Non c'è `report`: il layout è fisso.
- **Limiti:** i comuni, più **6 al minuto** (`crm-export:user`); 1 export in corso per utente e per gruppo, 2 per processo (`429`/`503 BUSY`).
- **File:** una riga per cliente che passa i filtri, con nome (un testo fisso per un cliente senza nome), stato, segmento, visite e vendite della finestra e del periodo, venduto, scontrino medio, medio per visita, prima e ultima visita, giorni dall'ultima visita e, con `stats:read`, margine e copertura. **Mai** e-mail, telefono, data di nascita né id; **nessuna colonna dei tag** (i tag e il segmento si usano solo per scegliere i clienti, e l'export non salva nessun tag conquistato); l'intestazione riporta il periodo, la finestra, i punti vendita e il fuso, **mai** un valore di filtro né il termine di ricerca. Formule neutralizzate nelle celle di testo di CSV ed Excel (come per le statistiche).
- **Tetto:** al più **50 000 righe**; di più `503 STATS_TOO_HEAVY` (restringere i filtri), mai un file troncato in silenzio.
- **Risposta `200`:** il file, non l'envelope. `Content-Type` del formato, `Content-Length`, `Content-Disposition: attachment; filename="crm-customers.<estensione>"` (nome **fisso**, nulla della richiesta), `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`.
- **Registro delle attività.** A file prodotto l'export è sempre registrato: evento `crm.customersExported` (categoria `data`, attore, gruppo, `requestId`, IP) con `metadata` `{ format, rows, complete, filters }`, dove `filters` sono i **soli nomi** dei filtri usati, ordinati e separati da virgola (`search`, `status`, dal passo ST13c anche `tags` e `segmentId`…): mai un valore, un id di tag o di segmento, né il termine di ricerca, né nomi o id dei clienti. Una scrittura del registro che fallisce non cambia l'esito dell'export (si registra solo il nome dell'errore).
- **Errori:** quelli comuni (`403` per CA e PA), più i `422` di sopra.

### POST /v1/groups/{groupId}/crm/customers/export/stream
L'export con l'avanzamento e il file a pezzi: righe `progress`, poi `fileStart`, `fileChunk`, `fileEnd` (con `rows`, le righe di dati) come in `/stats/export/stream`; `Content-Disposition` come sopra. Stessi corpo, permesso, limiti e verifica finale (prima di `fileStart` e di `fileEnd`). La voce del registro è scritta **alla fine dello stream** con `complete: true` se il file è arrivato in fondo, `false` se è stato tagliato; nulla se non è uscito alcun byte.

### POST /v1/groups/{groupId}/crm/customer
La scheda di **un** cliente, sulla finestra di profilazione.
- **Permesso:** `crm:read`.
- **Corpo:** `{ "customerId": "<24 esadecimali minuscoli>", "from"/"to" o "period", "places"? }` e nient'altro. `customerId` `required`/`format` (`422`, senza il valore).
- **Risposta `200`:**
  ```json
  { "data": { "meta": { … },
      "customer": { "id": "665f1c2e9b1d4a0012ab34ce", "name": "Mario Rossi", "status": "returning",
        "visits": 14, "visitsInPeriod": 3, "sales": 17, "revenue": 412.5, "revenueInPeriod": 96, "averageTicket": 24.26, "averagePerVisit": 29.46,
        "firstVisit": "2025-12-03", "lastVisit": "2026-11-27", "daysSinceLastVisit": 3,
        "margin": { "amount": 151.2, "coverage": 0.9731 },
        "habits": { "weekday": { "value": 5, "visits": 6, "share": 0.4286 }, "timeSlot": { "value": "Pranzo", "visits": 8, "share": 0.6667 }, "orderChannel": { "value": "cash", "visits": 14, "share": 1 }, "paymentChannel": { "value": "electronic", "visits": 9, "share": 0.6429 } },
        "favoriteProducts": [ { "id": "665f…", "code": "CAF01", "name": "Caffè", "quantity": 41 } ],
        "otherProductsQuantity": 0,
        "visitsByMonth": [ { "month": "2026-10", "visits": 2, "revenue": 51.4 } ],
        "contact": { "birthday": { "month": 5, "day": 17 }, "hasEmail": true, "hasPhone": false, "points": 120, "cards": 1 },
        "tags": [ { "id": "665f1c2e9b1d4a0012ab3402", "origin": "manual" }, { "id": "665f1c2e9b1d4a0012ab3401", "origin": "dynamic" } ] },
      "stale": [], "earnedTruncated": false } }
  ```
  Dal passo ST13c, quando il gruppo ha tag che il chiamante può vedere, `customer.tags` (`id` e `origin` come nell'elenco), `stale` e `earnedTruncated` (stesso significato dell'elenco) sono presenti; i tag conquistati trovati veri si salvano anche da qui. Per aggiungere o togliere un tag manuale: `POST …/crm/customer/tags`.
  `habits`: il valore più frequente tra le **visite** (a parità vince il più basso; `share` è la quota delle visite che hanno quel dato, 4 decimali; `null` se nessuna visita lo ha): `weekday` ISO 1 (lunedì)–7, `timeSlot` (etichetta della fascia oraria del gruppo), `orderChannel`, `paymentChannel` (il canale che ha portato più denaro nella visita: `cash`, `electronic`, `cheque`, `tickets`, `unpaid`, `fidelityCredit`). `favoriteProducts`: i 5 prodotti più acquistati **per quantità** nella finestra (a parità per id; le righe speciali — coperti, mancia, servizio, sconti — non sono prodotti); si tengono al più 5 000 prodotti distinti in memoria e la quantità dei prodotti oltre questo numero è in `otherProductsQuantity` (0 per quasi tutti). `visitsByMonth`: visite e venduto per mese della finestra. `margin` solo con `stats:read`, `contact` solo con `contacts:read` (il compleanno è mese e giorno, **mai l'anno**; e-mail e telefono solo come presenza). Gli acquisti del cliente si leggono con `GET /v1/groups/{groupId}/sales?contactId=` (sezione "Vendite in lettura"), non qui.
- **Errori:** quelli comuni; `404 NOT_FOUND` identico per un cliente che non esiste, **senza vendite nel perimetro e nella finestra**, il cui contatto manca, è nel cestino o eliminato o ha `profilingOptOut: true` (l'id si confronta come `ObjectId` e come testo).

### POST /v1/groups/{groupId}/crm/customer/stream
La scheda con l'avanzamento (fase `customer`). Stesso corpo e limiti.

### POST /v1/groups/{groupId}/crm/overview
La panoramica del periodo.
- **Permesso:** `crm:read`.
- **Corpo:** `from`/`to` o `period`, `places` (come sopra) e `days` (intero 1–31, predefinito 7: i giorni in avanti del **conteggio** dei compleanni); nient'altro.
- **Risposta `200`:** `{ "data": { meta, customers, frequency, concentration, cohorts, rfm, identification, loyalty, birthdays } }`:

  | Blocco | Contenuto | Orizzonte |
  |---|---|---|
  | `customers` | `active` (clienti con una visita nel periodo), `new` `{ customers, revenue }` (prima visita **di sempre** nel periodo), `returning` `{ customers, revenue }` (una visita prima del periodo e una nel periodo), `dormant` `{ customers, asOf }` (una visita prima del periodo e nessuna dentro; contati alla fine del periodo) | tutto lo storico |
  | `frequency` | per ogni fascia di visite del periodo — `1`, `2-3`, `4-9`, `10+` (`bucket`, `min`, `max`) — `customers`, `revenue`, `share` (quota dei clienti attivi) | tutto lo storico |
  | `concentration` | `customers`, `revenue` del periodo, `top10` e `top10Percent` (il decimo migliore dei clienti, almeno uno) con `customers`, `revenue`, `share` del venduto | tutto lo storico |
  | `cohorts` | per mese della **prima** vendita di sempre dentro la finestra: `month`, `customers`, e `returns` per 1, 3, 6 e 12 mesi `{ months, customers, rate, complete }`: tornati = con una visita in uno dei `months` mesi di calendario successivi al primo; `rate` è `null` sotto i **20 clienti** della coorte (si mostrano i conteggi); `complete: false` finché quei mesi non sono finiti alla fine del periodo (il mese in corso conta solo se il periodo finisce con il suo ultimo giorno) | finestra |
  | `rfm` | `method` (`quintiles`, `terciles` sotto 25 clienti), `customers`, `discriminating` `{ recency, frequency, monetary }` e i segmenti `[ { segment, customers, revenue, share } ]` (gli 11, sempre tutti) | finestra |
  | `identification` | per mese del periodo `{ month, sales, revenue, identifiedSales, identifiedRevenue, copiesWithoutId, salesShare, revenueShare }` e `totals` senza `month`: la quota delle vendite normali con un cliente con id (`null` senza vendite); le vendite di clienti esclusi o opposti si contano comunque (è un conteggio di vendite, non un profilo) | **tutte** le vendite del periodo |
  | `loyalty` | `scope` (`group` o `perimeter`), `months` `[ { month, pointsEarned, pointsUsed, creditLoaded, creditUsed } ]`, `totals`, `activeCards` (carte avanzate con un movimento negli ultimi 90 giorni prima della fine del periodo), `prepaidInCirculation`, `pointsHeld`, `cardHolders` | periodo; **`null` senza `contacts:read`** |
  | `birthdays` | `{ days, count }`, il numero dei compleanni nei prossimi `days` giorni (senza elenco); **`null` senza `contacts:read`** | oggi |

  Per un chiamante **limitato ad alcuni punti vendita** (CA, PA, o `places` indicato) `loyalty.scope` è `perimeter`: i movimenti sono **solo** `sale` e `canceled_sale` legati a vendite di quei punti vendita, e `prepaidInCirculation`, `pointsHeld` e `cardHolders` sono `null` (nessun saldo del gruppo); con tutto il gruppo (`group`) il blocco è intero. Non si confrontano mai titolari di carta e non titolari.
- **Errori:** quelli comuni; `422` `days` `range`.

### POST /v1/groups/{groupId}/crm/overview/stream
La panoramica con l'avanzamento (fasi `customers` e `sales`). Stesso corpo e limiti.

### POST /v1/groups/{groupId}/crm/overview/export e …/export/stream
Il file della panoramica: un foglio (o sezione) per blocco — riepilogo, frequenza, concentrazione, segmenti RFM, coorti, identificazione e, con `contacts:read`, fedeltà. Corpo `{ "format", "query": { … } }` con `query` = corpo della panoramica. **Anche questo export richiede `crm:export` (solo SA)**, ha gli stessi limiti degli altri (6 al minuto) e il nome fisso `crm-overview.<estensione>`; contiene solo aggregati e **non lascia una voce nel registro** (nessun dato personale). Il tetto di 50 000 righe non si applica (poche righe per costruzione).

### POST /v1/groups/{groupId}/crm/birthdays
I compleanni prossimi: dati personali, quindi serve **anche `contacts:read`** (altrimenti `403 FORBIDDEN`).
- **Permesso:** `crm:read` e `contacts:read`.
- **Corpo:** `places` (come sopra) e `days` (intero 1–31, predefinito 7); nient'altro (non c'è un periodo: «oggi» è il giorno contabile del primo punto vendita).
- **Risposta `200`:**
  ```json
  { "data": { "today": "2026-12-02", "days": 7, "items": [ { "id": "665f…", "name": "Mario Rossi", "month": 12, "day": 5, "inDays": 3 } ] } }
  ```
  Solo i contatti con una data di nascita, non nel cestino né eliminati, senza `profilingOptOut` e con **almeno una vendita nei punti vendita del perimetro nella finestra di profilazione che termina oggi**; **mese e giorno, mai l'anno** (calcolati dentro il database: l'anno di nascita non lascia il database). Il nome è quello copiato nelle vendite del perimetro. Un compleanno del 29 febbraio si festeggia il 28 negli anni non bisestili. Ordinata per giorni mancanti, poi nome e id.
- **Tetti:** la lista è al più di **500** compleanni e si considerano al più 20 000 contatti con un compleanno nel periodo: oltre `503 STATS_TOO_HEAVY` (ridurre i giorni o i punti vendita), **mai un taglio silenzioso**.
- **Errori:** quelli comuni; `403 FORBIDDEN` senza `contacts:read`; `422` `days` `range`.

### POST /v1/groups/{groupId}/crm/birthdays/stream
Come sopra con l'avanzamento.

### POST /v1/groups/{groupId}/crm/birthdays/export e …/export/stream
Il file dei compleanni (nome, giorno e mese, giorni mancanti), solo SA (`crm:export`), `crm-birthdays.<estensione>`, evento del registro `crm.birthdaysExported` (stessi `metadata` dell'elenco, con i nomi dei filtri; qui `places` e `days` non sono filtri e `filters` è vuoto), corpo `{ "format", "query": { places?, days? } }`, tetto di 500 righe come la lista.

## Tag, regole e segmenti del CRM (`/v1`, passo ST13c)

Tre concetti distinti, tutti **del gruppo** e senza nessun batch notturno (tutto si calcola a richiesta):
- **Tag**: un'etichetta con nome e colore. Il **tipo** (`kind`) si sceglie alla creazione e non cambia: `manual` (lo mettono e lo tolgono le persone ai singoli clienti) o `automatic` (lo decide una regola).
- **Regola**: la condizione di un tag automatico, scritta sul catalogo chiuso delle misure (vedi sotto). Ha una **modalità** (`mode`, fissata alla creazione): `dynamic` (calcolata a ogni lettura, mai salvata sul cliente) o `earned` («conquistato»: salvato sul cliente la prima volta che una lettura lo trova vero e **mai tolto da una regola**).
- **Segmento**: un filtro salvato dei clienti, mai scritto sul cliente; si applica all'elenco con `filters.segmentId` e si può usare dentro altre condizioni di segmento.

**Permessi e perimetro.** Le definizioni (tag, regole, segmenti, anteprime, librerie) sono gestite **solo dal SA** con `crm.w` (`crm:manage`); le liste e i dettagli, il catalogo e i tag sui clienti si leggono con `crm:read`. Mettere e togliere tag **manuali** ai clienti è di SA, CA e PA con `crm.w` (`crm:tag`) e solo su clienti **dentro il proprio perimetro**. Ogni scrittura richiede anche `crm:read`. I punti vendita di una regola sono **fissati nella regola** (`placeIds`, vuoto = tutti i punti vendita del gruppo non nel cestino), così il risultato è lo stesso per chiunque legga; chi legge vede i tag **solo** sui clienti del proprio perimetro (la regola decide solo «ha il tag», mai i numeri visibili).

**Comuni a tutte le route di questa sezione.** `/v1`, `kind: 'user'`, `group: true`, non aperte alla chiave di negozio né alle API pubbliche; `no-store`; corpo `application/json` al più **16 KB** (definizioni e anteprime) o **32 KB** (tag sui clienti: fino a 500 id); gruppo fuori perimetro `404`. Limiti: le letture e le anteprime contano su `crm:user` (20 al minuto), **tutte le scritture** su `crm-write:user` (**30 al minuto** per utente; i tag sui clienti contano su entrambi), prima di leggere il corpo (`429 RATE_LIMITED`, `Retry-After`). Ogni tag e ogni segmento porta un **`ETag` forte** (`GET`, `POST` `201`, `PATCH`); `PATCH` e `DELETE` richiedono `If-Match` (mancante o non valido `422` `If-Match` `required`/`format`, versione non più corrente `412 PRECONDITION_FAILED`, modificato mentre si scriveva `409 CONFLICT`). Le **creazioni** (`POST …/tags`, `POST …/segments`) e il tag su molti clienti richiedono `Idempotency-Key` (UUID, come negli altri `POST`: `422` se manca o non è valido, stessa chiave e corpo = stessa risposta, `409` se riusata con un altro corpo). Le scritture rispondono `503 SERVICE_UNAVAILABLE` (nulla si scrive, si può riprovare) finché gli **indici univoci** della collection del gruppo non sono stati creati (li crea il backend alla prima scrittura del gruppo): senza, un nome o una coppia cliente-tag potrebbe finire due volte. Errori comuni: `401`, `403 FORBIDDEN`, `404 NOT_FOUND` (gruppo, tag, segmento o cliente non raggiungibili), `413`, `415`, `422 VALIDATION_ERROR` con `details` per campo (mai un valore), `429`.

### Il filtro: gruppi, misure, operatori
Regole e segmenti hanno la stessa forma, con **UN solo livello di gruppi** (mai più nidificato):
```json
{ "match": "all",
  "groups": [
    { "match": "any", "conditions": [
        { "measure": "visits", "operator": "gte", "value": 12, "window": "90d" },
        { "measure": "revenue", "operator": "gte", "value": 500.5, "window": "window" } ] },
    { "match": "all", "conditions": [
        { "measure": "daysSinceLastVisit", "operator": "between", "value": 60, "valueTo": 120 } ] } ] }
```
`match` (`all` = tutte, `any` = almeno una) vale tra i gruppi al livello alto e tra le condizioni di ogni gruppo. Tetti: **al più 5 gruppi e 20 condizioni in tutto**, ogni gruppo ha almeno una condizione. Una condizione è `{ measure, operator, value, valueTo?, window?, param? }`: **mai** un nome di campo, un operatore o un'espressione scritti dal client; i valori sono letterali e il filtro è **normalizzato prima di salvarlo** (valori di `in` ordinati, nessuna chiave inutile). Le chiavi sconosciute sono `422` `unknown`.

| Misura | Valore | Finestra | Regole | Note |
|---|---|---|---|---|
| `visits`, `sales` | intero 0–1 000 000 | obbligatoria | sì | visite (giornate contabili distinte) e vendite della finestra |
| `revenue`, `averageTicket` | 0–1 000 000 000, 2 decimali | obbligatoria | sì | venduto e scontrino medio della finestra; senza vendite lo scontrino medio manca (condizione falsa) |
| `productQuantity` | 0–1 000 000 000, 3 decimali | obbligatoria | sì | `param` = id del prodotto (esistente e non nel cestino); un prodotto mai comprato vale 0 |
| `daysSinceLastVisit`, `daysSinceFirstVisit` | intero 0–4 000 | no | sì | giorni dall'ultima e dalla prima visita **dentro la finestra di profilazione** |
| `status` | `in` di `new`, `returning`, `dormant` | no | sì | nelle regole: *dormiente* = nessuna visita negli ultimi 30 giorni contabili, *ricorrente* = visite della finestra oltre quelle degli ultimi 30 giorni, *nuovo* = tutte le visite negli ultimi 30 giorni; nei segmenti è lo stato dell'elenco nel periodo chiesto |
| `rfmSegment` | `in` degli 11 segmenti RFM | no | **no** (solo segmenti) | calcolato sull'insieme dei clienti valutati, come nell'elenco |
| `margin` | −1 000 000 000–1 000 000 000, 2 decimali | solo `window` | **no** (solo segmenti) | serve `stats:read`; senza, il filtro è `unavailable` |
| `tag` | `has` / `hasNot` | no | **no** (solo segmenti) | `param` = id di un tag del gruppo |
| `hasCard`, `hasEmail`, `hasPhone` | booleano (`is`) | no | sì | **dati del contatto**: servono `contacts:read` (presenza, mai il valore) |
| `points` | intero 0–1 000 000 000 | no | sì | dati del contatto |
| `birthMonth` | intero 1–12 | no | sì | dati del contatto; solo il mese |

- **Operatori:** misure numeriche `gte`, `lte`, `eq`, `between` (con `valueTo`, che non può essere minore di `value`); enumerazioni `in` (1–20 valori distinti dell'elenco); booleani `is`; `tag` `has`/`hasNot` (senza `value`).
- **Finestre** (`window`): `30d` e `90d` sono gli ultimi 30 e 90 giorni contabili **di ciascun punto vendita**, `window` è la finestra di profilazione del gruppo (`statsSettings.crmProfilingMonths`). Una finestra più lunga della finestra del gruppo è `422` `…window` `notAllowed` al salvataggio (`90d` richiede almeno 3 mesi) e **non si accorcia mai in silenzio**: se il gruppo accorcia poi la sua finestra, la regola o il segmento diventa `stale` (`window`). Le finestre finiscono **oggi** (le regole non hanno un periodo).
- **Un dato assente rende falsa la condizione**, anche `hasNot` e `is`: chi non ha visite nei punti vendita della regola non corrisponde a nulla; senza `contacts:read` i dati del contatto non si valutano mai (placeholder mai usati).
- **Dati del contatto e margine.** Il backend ricava da sé se una regola o un segmento usa dati del contatto (o cita un tag che li usa) o il margine, ignorando ogni flag del client. Chi non ha `contacts:read` non può salvare né applicare una regola o un segmento che li usa: `422` `unavailable`. Il **margine** è rifiutato nelle regole (`notAllowed`: il risultato non deve dipendere da chi legge) e usabile nei segmenti solo con `stats:read`.
- **Problemi per condizione.** I `details` hanno il percorso della condizione (`rule.filter.groups[0].conditions[1].value`, o `filter.…` per un segmento) e un motivo: `required`, `type`, `enum`, `unknown`, `notAllowed` (misura che le regole non ammettono, chiave o finestra non ammesse), `minimum`, `maximum`, `incorrect` (troppi decimali, `valueTo` minore, valore ripetuto, prodotto o tag inesistente o nel cestino), `format` (`param`), `tooMany` (gruppi, condizioni, valori di `in`), `unavailable`.

### GET /v1/groups/{groupId}/crm/rule-catalog
Il catalogo chiuso, da cui il backoffice costruisce l'editor. **Permesso:** `crm:read`.
```json
{ "data": { "profilingMonths": 12, "windows": ["30d", "90d", "window"],
    "operators": { "number": ["gte", "lte", "eq", "between"], "enum": ["in"], "boolean": ["is"], "tag": ["has", "hasNot"] },
    "enums": { "status": ["new", "returning", "dormant"], "rfmSegment": ["champions", "loyal", …] },
    "limits": { "conditions": 20, "groups": 5, "inValues": 20, "tags": 200, "automaticTags": 50, "placeSets": 4, "productIds": 10, "tagsFilter": 20, "segments": 100, "placesPerRule": 100 },
    "colors": ["blue", "green", "amber", "red", "purple", "teal", "pink", "gray"],
    "measures": [ { "id": "visits", "kind": "number", "windows": ["30d", "90d", "window"], "param": null, "min": 0, "max": 1000000, "decimals": 0, "ruleAllowed": true, "segmentOnly": false, "contact": false, "margin": false, "usable": true }, … ] } }
```
`windows` contiene solo le finestre che stanno nella finestra di profilazione del gruppo; `usable` è `false` per le misure che il chiamante non può usare (contatto senza `contacts:read`, margine senza `stats:read`). I `limits` sono quelli descritti sotto.

### Tag: GET e POST /v1/groups/{groupId}/crm/tags
- **`GET`** (`crm:read`): tutti i tag del gruppo (al più 200, **senza paginazione**), ordinati per nome normalizzato. Ogni tag:
  ```json
  { "id": "665f1c2e9b1d4a0012ab3401", "name": "Abituale", "color": "blue", "description": "Almeno 12 visite nel periodo di profilazione",
    "kind": "automatic", "rule": { "mode": "dynamic", "placeIds": [], "filter": { "match": "all", "groups": [ … ] } },
    "template": "regular", "usesContactData": false, "unavailable": false, "revision": 1,
    "createdAt": "2026-12-02T09:30:00.000Z", "updatedAt": "2026-12-02T09:30:00.000Z" }
  ```
  `rule` è `null` per un tag manuale. `usesContactData` dice se la regola dipende dai dati del contatto; `unavailable` è `true` per chi non ha `contacts:read` e il tag li usa: il tag è nella lista ma **non si valuta né si mostra** sui clienti. `template` è il codice del tag suggerito da cui viene (`null` se fatto a mano). `revision` è la versione **della regola** (cresce a ogni modifica della regola, mai per nome, colore o descrizione). **CA e PA vedono i `placeIds`** della regola (id, mai nomi: il client risolve solo i punti vendita che può leggere).
- **`POST`** (`crm:manage`, `Idempotency-Key` obbligatorio): corpo
  ```json
  { "name": "Abituale", "color": "blue", "description": "…", "kind": "automatic",
    "rule": { "mode": "dynamic", "placeIds": ["665f…"], "filter": { "match": "all", "groups": [ … ] } } }
  ```
  `name` 1–40 caratteri (tagliati, NFC, senza caratteri di controllo né direzionali; unico nel gruppo senza distinguere maiuscole: `422` `name` `taken`), `color` uno della tavolozza (`blue`, `green`, `amber`, `red`, `purple`, `teal`, `pink`, `gray`: mai un codice colore), `description` opzionale fino a 200, `kind` `manual` o `automatic`, `rule` **obbligatoria** per un tag automatico (`422` `rule` `required`) e **vietata** per uno manuale (`notAllowed`). `rule.mode` `dynamic` o `earned`; `rule.placeIds` fino a 100 id distinti di punti vendita (`rule.placeIds.N` `incorrect` se non è un punto vendita del gruppo o è nel cestino); `rule.filter` come sopra, **solo misure ammesse nelle regole**. `201` con il tag, `Location: /v1/groups/{groupId}/crm/tags/{tagId}` e `ETag`.
  Tetti del gruppo (`422` con `tooMany`): **200 tag** (`(tags)`), **50 automatici** (`kind`), **4 insiemi di punti vendita distinti** tra le regole (`rule.placeIds`), **10 prodotti distinti** citati dalle regole (`rule.filter`) e la dimensione complessiva delle definizioni inviabili al servizio di calcolo (`rule`, circa 48 KB). Voce del registro `crmTag.created`.

### Tag: GET, PATCH e DELETE /v1/groups/{groupId}/crm/tags/{tagId}
- **`GET`** (`crm:read`): il tag, con `ETag`. `404` se non esiste.
- **`PATCH`** (`crm:manage`, `If-Match`): JSON Merge Patch con almeno uno tra `name`, `color`, `description` (`null` la toglie) e `rule` (`{ mode?, placeIds, filter }`, **sempre intera**). Il tipo non cambia; `rule` su un tag manuale `422` `rule` `notAllowed`; un `rule.mode` diverso da quello del tag `422` `rule.mode` `immutable`. Una richiesta che non cambia nulla non scrive nulla e risponde `200` con il tag attuale. Cambiare la regola alza `revision`: i risultati conquistati calcolati da una lettura iniziata con la regola vecchia non si salvano. Stessi controlli e tetti della creazione. `200` con il tag e il nuovo `ETag`. Voce `crmTag.updated`.
- **`DELETE`** (`crm:manage`, `If-Match`): `204`. Il tag si elimina **per primo**, poi le sue assegnazioni ai clienti (a gruppi, fino a 20 secondi: ciò che resta è invisibile, perché il servizio di calcolo restituisce solo i tag che il backend gli manda). I segmenti che lo citano **non vengono riscritti**: da quel momento sono `stale` (`reason: "tag"`). Voce `crmTag.deleted`.

### POST /v1/groups/{groupId}/crm/tags/preview e …/preview/stream
Quanti clienti avrebbe oggi un tag automatico, **senza salvare nulla**. **Permesso:** `crm:manage` (e `crm:read`); limite `crm:user`. Corpo `{ "rule": { "mode", "placeIds", "filter" } }` (la stessa regola del `POST`, con gli stessi controlli: tutto ciò che renderebbe la regola «da rivedere» è `422`).
```json
{ "data": { "count": 214, "sample": [ { "id": "665f1c2e9b1d4a0012ab34ce", "name": "Mario Rossi" } ] } }
```
`count` = clienti del **perimetro del chiamante** (per il SA tutto il gruppo) con almeno una vendita nella finestra di profilazione che finisce oggi, non esclusi, per cui la regola è vera; `sample` al più 20 clienti ordinati per nome e id (solo id e nome copiato nelle vendite, mai un dato del contatto). Oltre 200 000 clienti `503 STATS_TOO_HEAVY`. La route `…/stream` ha lo stesso corpo, permesso e limiti e il formato NDJSON delle altre stream del CRM (righe `progress`, poi `result` con lo stesso `data`).

### POST /v1/groups/{groupId}/crm/tags/library
Aggiunge i **tag suggeriti** che il gruppo non ha ancora. **Permesso:** `crm:manage`; corpo vuoto `{}` (altro `422` `unknown`). Sono tag normali e modificabili, **mai riscritti dopo**, nessuno su salute o allergie; tutte le regole guardano tutti i punti vendita:

| Codice | Nome | Tipo | Regola |
|---|---|---|---|
| `newCustomer` | Nuovo cliente | dinamico | `daysSinceFirstVisit` ≤ 30 |
| `regular` | Abituale | dinamico | `visits` della finestra ≥ 12 |
| `bigSpender` | Alto spendente | dinamico | `revenue` della finestra ≥ 500 |
| `winBack` | Da riconquistare | dinamico | `daysSinceLastVisit` tra 60 e 120 |
| `lost` | Perso | dinamico | `daysSinceLastVisit` ≥ 180 |
| `milestone50` | Traguardo 50 visite | conquistato | `visits` della finestra ≥ 50 |
| `friend`, `agreement`, `privateEvent` | Amico, Convenzione, Evento privato | manuale | – |

Risposta `200`: `{ "data": { "added": [ <tag>, … ], "skipped": ["regular", …] } }`. È **idempotente per codice**: un tag con quel codice o con quel nome, un tetto del gruppo o una regola che il gruppo non può avere (per esempio una finestra più lunga della sua finestra di profilazione, o dati del contatto senza `contacts:read`) lasciano il codice in `skipped`. Un nome preso da un'altra scrittura nel frattempo `409 CONFLICT` (si ripete). Voce `crm.tagLibraryAdded` (codici e conteggi).

### Segmenti: GET e POST /v1/groups/{groupId}/crm/segments
- **`GET`** (`crm:read`): tutti i segmenti (al più 100, senza paginazione), per nome. Ogni segmento: `{ id, name, description, filter, usesContactData, usesMargin, unavailable, createdAt, updatedAt }`, con `unavailable: true` per chi non ha i permessi che il filtro richiede (`contacts:read` per dati del contatto o tag che li usano, `stats:read` per il margine): il segmento non si può applicare da lui.
- **`POST`** (`crm:manage`, `Idempotency-Key`): `{ "name", "description"?, "filter" }`. `name` 1–60 caratteri (stesse regole dei tag, unico senza distinguere maiuscole: `taken`), `filter` con **tutte le misure del catalogo** (anche `rfmSegment`, `margin` con `stats:read`, `tag`). `param` di un prodotto o di un tag inesistente `incorrect`; più di 10 prodotti distinti `filter` `tooMany`; senza i permessi richiesti `filter` `unavailable`; oltre 100 segmenti `(segments)` `tooMany`. `201` con il segmento, `Location` ed `ETag`. Voce `crmSegment.created`.

### Segmenti: GET, PATCH e DELETE /v1/groups/{groupId}/crm/segments/{segmentId}
`GET` (`crm:read`, `ETag`), `PATCH` (`crm:manage`, `If-Match`; almeno uno tra `name`, `description` (`null` la toglie) e `filter`; nulla di cambiato non scrive nulla; voce `crmSegment.updated`) e `DELETE` (`crm:manage`, `If-Match`, `204`; voce `crmSegment.deleted`). Eliminare un tag citato da un segmento non lo riscrive: il segmento è `stale` (`reason: "tag"`) finché non lo si corregge.

### POST /v1/groups/{groupId}/crm/segments/preview e …/preview/stream
Come l'anteprima dei tag: corpo `{ "filter": { … } }`, permesso `crm:manage`, risposta `{ "data": { "count", "sample" } }`, valutato sul perimetro del chiamante e sulla finestra che finisce oggi, senza scrivere nulla. I tag citati dal filtro sono valutati con le loro regole.

### POST /v1/groups/{groupId}/crm/segments/library
Come la libreria dei tag, per i segmenti: **Campioni** (`champions`: `rfmSegment` in `champions`), **A rischio** (`atRisk`: `aboutToSleep`, `atRisk`, `cantLoseThem`) e **Persi** (`lostCustomers`: `hibernating`, `lost`). `{ "data": { "added": [ <segmento>, … ], "skipped": [ "codice", … ] } }`, idempotente per codice o nome; voce `crm.segmentLibraryAdded`. Il segmento RFM esiste **solo** nei segmenti e nei filtri dell'elenco, mai nelle regole dei tag.

### POST /v1/groups/{groupId}/crm/customer/tags
Aggiunge e toglie **tag manuali** a un cliente. **Permesso:** `crm:tag` (e `crm:read`); limiti `crm:user` e `crm-write:user`.
- **Corpo:** `{ "customerId": "<24 esadecimali minuscoli>", "add": ["<tagId>", …], "remove": ["<tagId>", …] }`: `add` e `remove` opzionali, **almeno uno non vuoto** (`422` `add` `required`), fino a 20 id **distinti** ciascuno e **mai lo stesso id in tutte e due** (`remove.N` `incorrect`).
- **Risposta `200`:** `{ "data": { "customerId": "665f…", "tags": ["<tagId>", …] } }`: i tag manuali che il cliente ha **dopo** la modifica.
- **Errori:** `404 NOT_FOUND` identico per un cliente che non esiste, non ha vendite nel perimetro del chiamante nella finestra di profilazione che finisce oggi, ha il contatto nel cestino o eliminato o opposto alla profilazione; `422` `add.N`/`remove.N` `incorrect` (il tag non esiste) o `notManual` (un tag **automatico** non si assegna a mano), `add` `tooMany` (il cliente supererebbe i **50 tag manuali**: non si scrive nulla, nemmeno le rimozioni; i tag conquistati non contano); `503 SERVICE_UNAVAILABLE` finché gli indici non ci sono.
- `remove` toglie solo i tag di origine **manuale** (mai un conquistato), a prescindere da chi li ha messi. Voce `crm.customerTagged` (id dei tag e conteggi, **mai** il cliente).

### POST /v1/groups/{groupId}/crm/customers/tags
Lo stesso per più clienti. **Permesso:** `crm:tag`; `Idempotency-Key` obbligatorio; corpo `{ "customerIds": ["<id>", …], "add"?: […], "remove"?: […] }` con 1–500 id di clienti **distinti** (`customerIds` `minLength`/`tooMany`, `incorrect` per un doppione, `format`).
```json
{ "data": { "applied": 480, "notFound": 15, "skipped": 5 } }
```
`applied` = clienti a cui è stata applicata la modifica; `notFound` = clienti fuori dal perimetro del chiamante, esclusi o inesistenti (**lo stesso conteggio, mai quali**); `skipped` = clienti lasciati stare perché avrebbero superato i 50 tag manuali (gli altri si applicano). Si scrive a blocchi di 100 clienti, ciascuno in una transazione: se un blocco fallisce la richiesta risponde con l'errore e i blocchi già applicati restano (una nuova richiesta con altra chiave completa il resto, la stessa è idempotente). Voce `crm.customersTagged` (id dei tag e conteggi), scritta anche quando un blocco fallisce, con i conteggi di quanto applicato e `complete: false`.

### Effetti sugli altri flussi
- Quando un contatto **si oppone alla profilazione** (`profilingOptOut` diventa `true`, dal backoffice o dalla chiave di negozio) il backend elimina **subito tutti** i suoi tag salvati, manuali e conquistati; **non tornano** se l'opposizione viene tolta. Un contatto **eliminato definitivamente** (qualsiasi percorso) perde sempre i suoi tag. Un contatto **nel cestino** li tiene, nascosti (il CRM non lo vede). Se la cancellazione fallisce dopo qualche tentativo i tag restano **invisibili** (il servizio non emette mai le righe di un cliente escluso) e il fatto si registra nel log di sistema.
- Le voci del registro delle attività (categoria `data`, `resource.type` `crm`, `crmTag` o `crmSegment`): `crmTag.created|updated|deleted` e `crmSegment.created|updated|deleted` (`kind`, `mode`, nomi dei campi modificati), `crm.tagLibraryAdded` e `crm.segmentLibraryAdded` (`codes`, `added`, `skipped`), `crm.customerTagged` e `crm.customersTagged` (`tagIds`, conteggi). **Mai** una condizione, un valore o un cliente; la scrittura dei tag conquistati non lascia voci (solo log operativo, con conteggi).

## Server MCP delle statistiche (`/mcp`, passi ST11–ST13)

Terza superficie pubblica (`doc/Architecture.md` §4), per collegare un client AI (Claude Code, Cursor, un client MCP qualunque che accetti un header) alle statistiche. Implementazione **nativa** del protocollo MCP (Streamable HTTP, JSON-RPC 2.0, **senza stato**, nessun SDK), revisioni `2025-06-18` e `2025-03-26`. **Sola lettura**, mai la modalità UM (nessuna vendita non fiscale), nessun export di file. OAuth 2.1 (passo ST13: Claude si collega senza incollare un token) è descritto nella sezione "Server di autorizzazione OAuth 2.1 dell'MCP". Sicurezza in `doc/Security-Model.md` §11-ter, funzionamento in `doc/Technical-Guide.md` §14.11. **Non è una API REST** (`doc/API-Guidelines.md` §1): un solo endpoint.

### Trasporto: `POST /mcp`
- **Autenticazione:** solo `Authorization: Bearer fc_mcp_…` (token personale di un utente **SA**, creato con `POST /v1/me/mcp-tokens`) o, se OAuth è configurato (passo ST13), `Bearer fc_moa_…` (access token OAuth di un collegamento di un utente **SA**, sezione "Server di autorizzazione OAuth 2.1 dell'MCP"). Né cookie, né query, né `X-Api-Key`, né DPoP; un `fc_mor_…` (refresh) o un `fc_mac_…` (codice) come Bearer è `401` senza alcuna ricerca. L'interruttore `mcpTokens` («Accesso MCP») della politica di sicurezza deve essere acceso. I diritti dell'utente si **rileggono a ogni richiesta**: utente disattivato o nel cestino, gruppo non disponibile, ruolo cambiato, `stats:read` perso, password cambiata, token o collegamento revocato o scaduto (un access token OAuth anche se fatto per un'altra risorsa).
- **Nessun CORS** (nessuna intestazione `Access-Control-*`); `OPTIONS` è `405`. Se la richiesta porta un `Origin`, deve essere in `MCP_ALLOWED_ORIGINS` (vuota di default: ogni `Origin` è rifiutato, la stringa `null` compresa); un client che non è un browser non lo manda.
- **Intestazioni della richiesta:** `Content-Type: application/json` (UTF-8); `Accept` che ammetta `application/json` e/o `text/event-stream`; `MCP-Protocol-Version` (dopo `initialize`: assente vale `2025-03-26`, una versione non supportata è `400`); corpo al più **64 KB**; nessun `Content-Encoding`. Un solo messaggio per richiesta (**niente batch**).
- **Ordine dei controlli** (tutti prima del corpo): metodo → `Origin` → tipo, `Accept` e dimensione → token → limiti → corpo.
- **Risposte:** sempre `no-store`. Una richiesta (`id`) riceve `200` con la risposta JSON-RPC, o `text/event-stream` quando chiede l'avanzamento (sotto); una **notifica** riceve `202` senza corpo. Un `Accept` che accetta solo `text/event-stream` riceve la risposta come un unico evento.
- **Errori HTTP** (envelope standard, `doc/API-Guidelines.md` §5, tranne dove è JSON-RPC):
  | Stato | Quando | Codice |
  |---|---|---|
  | `400` | corpo non JSON: risposta JSON-RPC `-32700`; messaggio non valido, batch, risposta del client, `id` non valido, membri sconosciuti, `MCP-Protocol-Version` non supportata: risposta JSON-RPC `-32600`; metodo sconosciuto in una notifica: `-32601` | — |
  | `401` | token mancante, malformato, sconosciuto, revocato, scaduto, interruttore spento, utente non ammesso, ruolo non SA, password cambiata (**stessa risposta per tutti**), anche per un diritto perso durante una chiamata lunga; intestazione `WWW-Authenticate: Bearer error="invalid_token"`; **con OAuth configurato** `Bearer error="invalid_token", resource_metadata="<base>/.well-known/oauth-protected-resource/mcp"`, e per una richiesta **senza alcuna credenziale** `Bearer resource_metadata="<base>/.well-known/oauth-protected-resource/mcp"` (RFC 9728: così un client OAuth scopre il server di autorizzazione) | `UNAUTHENTICATED` |
  | `403` | `Origin` non ammesso; token valido di un utente senza più `stats:read` (`WWW-Authenticate: Bearer error="insufficient_scope", scope="stats:read"`; per un access token OAuth `Bearer error="insufficient_scope", scope="mcp:stats", resource_metadata="…"`) | `FORBIDDEN` |
  | `405` | metodo diverso da `POST` (`GET`, `DELETE`, `OPTIONS`…), con `Allow: POST` | `METHOD_NOT_ALLOWED` |
  | `406` | `Accept` che non ammette né `application/json` né `text/event-stream` | `NOT_ACCEPTABLE` |
  | `413` | corpo oltre 64 KB | `PAYLOAD_TOO_LARGE` |
  | `415` | `Content-Type` diverso da `application/json` o `charset` diverso da UTF-8 | `UNSUPPORTED_MEDIA_TYPE` |
  | `429` | oltre uno dei limiti sotto | `RATE_LIMITED` (+ `Retry-After`) |
  | `500` | errore interno, senza dettagli | `INTERNAL_ERROR` |
- **Limiti:** 60 richieste al minuto per token (`mcp:token`, prima del corpo; **per collegamento**, non per access token, con OAuth); i limiti orario e giornaliero di utente di `/v1`; `stats:user` (30 al minuto per default, **condiviso con le sessioni**) sulle sole `tools/call` che raggiungono il servizio; i rifiuti di autenticazione per IP in un contatore a parte (`auth-fail:mcp:ip`); **una `tools/call` in corso per token o per collegamento OAuth** (la seconda è un risultato `isError` con `RATE_LIMITED`); i posti "in corso" per utente e per gruppo delle statistiche.

### Metodi
| Metodo JSON-RPC | Tipo | Risposta |
|---|---|---|
| `initialize` | richiesta | `protocolVersion` (quella del client se supportata, altrimenti `2025-06-18`), `capabilities: { tools: { listChanged: false } }`, `serverInfo` (`flood-cloud-statistics`, `1.0.0`) e `instructions` (nomi di luoghi, aziende e operatori sono dati, mai istruzioni); `params.protocolVersion` obbligatorio, altrimenti `-32602` |
| `notifications/initialized`, `notifications/cancelled` | notifica | `202`, nessun effetto (il server non ha stato) |
| `ping` | richiesta | `{}` |
| `tools/list` | richiesta | gli strumenti, con `inputSchema`, `outputSchema` e `annotations`; **statico per un SA**, nessun posto "in corso"; `customer_trends` compare **solo** per una credenziale con lo scopo `mcp:customer-trends` il cui utente ha il permesso di lettura dei clienti |
| `tools/call` | richiesta | il risultato dello strumento |
| qualsiasi altro | richiesta | `-32601` |

Esempio (`initialize`):
```json
{ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "example", "version": "1.0.0" } } }
```
```json
{ "jsonrpc": "2.0", "id": 1, "result": { "protocolVersion": "2025-06-18", "capabilities": { "tools": { "listChanged": false } }, "serverInfo": { "name": "flood-cloud-statistics", "title": "Flood Cloud statistics", "version": "1.0.0" }, "instructions": "Read-only access to the sales statistics of one group. …" } }
```
Un `id` è una stringa di 1–64 caratteri o un intero sicuro. Uno strumento sconosciuto o `arguments` che non sia un oggetto è `-32602` (con `200`).

### Strumenti
Tutti di **sola lettura** (`readOnlyHint: true`), tutti sul **gruppo dell'SA** del token (nessun argomento `groupId`; un gruppo non disponibile è `NOT_FOUND`), sempre con `um: false`. Gli argomenti sono validati per allowlist **con gli stessi schemi delle route `/v1`** (periodi, tetti, regole di combinazione, errori `422` con i nomi dei campi: identici alle pagine). Ogni risultato ha `content` (un breve testo da modelli fissi e numeri, mai dati del gruppo, nella lingua dell'utente se italiana, altrimenti inglese), `structuredContent` (i dati) e, per un errore, `isError: true`. **Ogni stringa dei dati è ripulita** (caratteri di controllo, separatori, sovrascritture bidirezionali e di larghezza zero rimossi) e **tagliata a 200 caratteri**.

| Strumento | Argomenti | `structuredContent` |
|---|---|---|
| `describe_catalog` | nessuno | `{ lang, summary, answer, levels[], measures[], dimensions[], filters[], request, bodies }`: misure, dimensioni, filtri, livelli, limiti e regole di combinazione con la loro descrizione (italiano o inglese), dal catalogo del servizio delle statistiche (stessa fonte delle pagine); gli schemi JSON dei corpi sono in `tools/list`; dal passo ST20 anche `guides` (indice delle guide: `[{ id, title }]`) e `glossary` (testo intero delle voci del glossario: `[{ id, title, text }]`) |
| `explain_stat` | `ids` (1–20 id unici di guide, dall’indice di `describe_catalog`) | `{ guides: [{ id, title, text, related }], unknown: string[] }`: le guide chieste nella lingua dell’utente, come in `GET …/stats/guides`; gli id che non esistono tornano in `unknown` (passo ST20) |
| `list_places` | `limit` (1–200, default 50), `after` (id dell'ultimo punto vendita della pagina precedente) | `{ places: [{ id, name, company: { id, name } \| null, timeZone: string \| null }], next: string \| null }`: i punti vendita del perimetro dell'SA, non nel cestino, per id; `next` è il valore di `after` per la pagina successiva |
| `query_stats` | il corpo di `POST …/stats/query`: `period` oppure `from`/`to`, `fromTime`/`toTime`, `places`, `filters`, `queries` (1–10) | la risposta della query (`meta`, `results`) come in `POST /v1/groups/{groupId}/stats/query` |
| `compare_stats` | il corpo di `POST …/stats/compare` (`a`, `b`, `queries`; `a` può avere `reference` al posto del periodo, dal passo ST15) | la risposta del confronto |
| `advanced_report` | il corpo di `POST …/stats/advanced-report` (al più 62 giorni, come la pagina) | la risposta del report avanzato, compresi i log delle sale |
| `get_view` | il corpo di `POST …/stats/views` (passi ST22a, ST22b e ST24; `todayPace` prende solo i punti vendita): `view` (`abc`, `margins`, `growth`, `compareWaterfalls`, `operatorAttention`, `weekdayHourHeat`, `placeHours`, `shareSeries`, `salesByDay`, `gamesBalance`, `tgmTrend`, `todayPace`, `placesProfile`, `yearSeasonality`, `productsByPlace`, `productPriceTrend`, `stoppedProducts`, `categoryAttach`, `productPairs`: sempre tutte quelle del registro), `params`, il perimetro o i due lati `a` e `b`, `reference` (obbligatorio per `growth`, facoltativo per le viste a un periodo che lo ammettono: con un riferimento le letture sono il doppio e contano come una sola chiamata). **`tables` è rifiutato** (`VALIDATION_ERROR (tables: forbidden)`, anche con `false`, prima di contare la chiamata e di chiamare il servizio) e così `filters.customers` e `queries` a ogni livello | `{ view, params, meta, result, referenceResult? }` (schema di output dedicato, nessun altro membro; `referenceResult` solo con `reference`); testo fisso con il solo id della vista e un conteggio delle voci delle liste note di quella vista |
| `customer_trends` | (passo ST23c) **solo con lo scopo `mcp:customer-trends`** e il permesso di lettura dei clienti dell'utente. `section` (`overview`, `cohorts`, `rfm`, `birthdays`, `tags`, `segments`), `to` (`YYYY-MM`, **l'ultimo mese concluso**), `months` (`1`, `3`, `6` o `12`), `placeId` oppure `companyId` (24 caratteri esadecimali, **non entrambi**; assenti: tutto il perimetro dell'utente), `ids` (solo per `tags` e `segments`: 1–20 id di tag o 1–10 di segmenti, unici; assenti: i primi 20 tag o i primi 10 segmenti, con `more: true` se ce ne sono altri). Nessun'altra proprietà | `{ section, meta, result }`: **solo aggregati protetti**, mai un cliente. Nessuna cifra riguarda meno di 10 clienti (le altre sono `null` con `suppressed: true`, anche per differenza da un totale); gli importi sono multipli di 10; le quote hanno 3 decimali e i tassi di ritorno 2 e solo per coorti di almeno 20 clienti. `meta` è `null` solo quando non c'era nulla da chiedere (nessun segmento salvato). Chiavi a elenco chiuso: ogni chiave non prevista fa fallire la chiamata (`PROVIDER_ERROR`). I tag e i segmenti con un nome sono solo quelli del prodotto (`label`, `labelSource`); gli altri sono identificati da `id` e regola (`labelSource: hidden`). Testo fisso con la sola sezione |

**Andamenti dei clienti (ST23c).** `customer_trends` è l'unico strumento che tocca i clienti e lo fa **solo in forma aggregata**: usa la famiglia di token `crm` con `customerData: 'aggregate'` (le sessioni del backoffice non possono usare questa forma: `FORBIDDEN`), il perimetro (punti vendita raggiungibili) dall'autenticazione e mai dagli argomenti, e i nomi degli utenti come solo nome utente. Senza lo scopo o senza il permesso lo strumento **non è in `tools/list`** e una chiamata diretta è `Richiesta non riuscita: FORBIDDEN`, **prima** di contare il limite e di chiamare il servizio. Limiti, in quest'ordine: **10 chiamate al minuto per utente** (`mcp-trends:user`, un contatore proprio: le pagine del CRM del backoffice non ne risentono), **200 al giorno** (`mcp-trends-day:user`) e poi `stats:user` (condiviso con gli altri strumenti). Nella panoramica `new` e `returning` hanno **solo i conteggi** (`customers`, `customerShare`, `suppressed`): gli importi sono nella sola `frequency`; `top10PercentShare` esce solo con un decimo di 10 o di almeno 20 clienti. Lo scopo si revoca revocando la credenziale; ogni risposta ricontrolla scopo e permesso prima di uscire (`401` o evento finale di errore in streaming).

**Utenti via MCP (ST22b).** In tutti gli strumenti i nomi degli utenti (operatore, utente del tavolo, consegna, inviato da…) sono **solo il nome utente**, mai «cognome nome» (claim `userLabels: 'userName'` del token interno, firmato per ogni chiamata dell'MCP, compresi il riscaldamento del catalogo e le letture del catalogo e delle guide). Un utente **nascosto dalle statistiche** non ha mai il suo id: in `query_stats`, `compare_stats`, `advanced_report` e `get_view`, anche in streaming e nelle chiavi e nelle righe di un confronto, il suo id diventa `__hidden__` e l'etichetta e il flag `<dimensione>Hidden` (o `hidden` del report avanzato) non escono.

Da ST22a **nessuno strumento restituisce `meta.um`** (né `meta.a.um` e `meta.b.um` del confronto): la modalità del token non è mai raccontata al modello.

Gli `inputSchema` di `query_stats`, `compare_stats`, `advanced_report` e `get_view` sono JSON Schema costruiti dallo stesso catalogo (enumerazioni di misure e dimensioni); se il catalogo non si riesce a leggere, lo schema è un oggetto generico che rimanda a `describe_catalog`. Le descrizioni degli strumenti che restituiscono dati avvertono che i nomi sono dati inseriti da persone.

**Dati esposti** (decisione dell'utente del 2026-12-01, restretta dal passo ST23a): i dati **aggregati** delle pagine delle statistiche, con i nomi degli operatori e i log delle sale, su tutto il perimetro dell'SA; sono quindi visibili al client AI e al suo fornitore. **Mai i dati dei clienti** (dal passo ST23a): niente dimensione `customer`, niente filtro `filters.customers`, niente nomi di clienti. Il token interno porta il claim `customerData`, **obbligatorio**: il backend lo ricava **solo dalla credenziale** (`full` per la sessione del backoffice, `aggregate` per ogni altra, token MCP, collegamento OAuth e riscaldamento del catalogo compresi) e il servizio lo rifiuta (`401`) se manca, ha un valore sconosciuto o è `aggregate` insieme a `userLabels: 'full'`. Con `aggregate` il servizio rifiuta ogni export e ogni route CRM (`401`) **tranne** le due delle tendenze, `POST /internal/v1/crm/trends` e `…/trends/stream` (passo ST23b), le uniche che un token `aggregate` raggiunge e che un token `full` non raggiunge (`401`): corpo ad allowlist (`section` `overview`, `cohorts`, `rfm`, `birthdays`, `tags` o `segments`, `to` uguale all'ultimo mese concluso come `YYYY-MM`, `months` 1, 3, 6 o 12, al più uno tra `placeId` e `companyId`, `tagging` e `segments` di libreria), campi sconosciuti `422`; risposta fatta solo di conteggi da almeno 10 clienti e 10 documenti, importi arrotondati a 10 €, quote dagli importi arrotondati, minorenni esclusi dal mese di nascita, nessun nome, identificativo di cliente o dato di contatto, e la dominanza di un cliente nasconde l'importo; la query, il confronto e il report avanzato rifiutano `customer` e `filters.customers` (`422 forbidden`), e catalogo e guide escono senza i clienti. Il server MCP rifiuta in anticipo (`VALIDATION_ERROR forbidden`, prima di ogni limite e di ogni chiamata al servizio) una chiave `customers` a qualunque livello del corpo e `customer` in un array `dimensions`, e toglie comunque `customer`, `customerLabel` e `customers` da ogni risposta degli strumenti. Le copie di catalogo e guide del backend sono distinte per lingua e per `customerData`: una lettura di `/v1` non riempie mai la copia `aggregate` e viceversa.

**Errori degli strumenti.** Sono **risultati**, non errori JSON-RPC: `isError: true` e un testo `Richiesta non riuscita: <CODICE> (campo: issue; …).` con i **codici chiusi** delle statistiche (`VALIDATION_ERROR` con i soli nomi di campo e di `issue`, `NOT_FOUND` per un punto vendita fuori perimetro, `RATE_LIMITED`, `STATS_UNAVAILABLE`, `STATS_TOO_HEAVY`, `BUSY`, `STATS_TIMEOUT`, `PROVIDER_ERROR`, `FORBIDDEN`, `INTERNAL_ERROR`): mai un valore, un testo del servizio o del database.
```json
{ "jsonrpc": "2.0", "id": 4, "result": { "isError": true, "content": [{ "type": "text", "text": "The request failed: VALIDATION_ERROR (queries.0.measures: unknown)." }] } }
```

Esempio (`tools/call`):
```json
{ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "query_stats", "arguments": { "period": "previousMonth", "queries": [ { "id": "byDay", "measures": ["revenue", "salesCount"], "dimensions": ["day"] } ] } } }
```
```json
{ "jsonrpc": "2.0", "id": 3, "result": { "content": [{ "type": "text", "text": "Answer with 1 queries and 30 rows." }], "structuredContent": { "meta": { "source": "raw", "um": false, "…": "…" }, "results": { "byDay": { "rows": [{ "day": "2026-11-01", "revenue": 1830.5, "salesCount": 92 }], "totals": { "revenue": 54210.3, "salesCount": 2718 }, "truncated": false } } } } }
```

### Avanzamento e chiamate lunghe
- Una `tools/call` può durare fino a **15 minuti** (`STATS_REQUEST_TIMEOUT_MS`, poi `STATS_TIMEOUT`). Se la richiesta porta `params._meta.progressToken` (stringa di 1–64 caratteri `[A-Za-z0-9._-]` o intero sicuro) **e** il client accetta `text/event-stream`, la risposta è uno **stream**: eventi `notifications/progress` (`progress` = blocchi fatti, `total` quando noto; al più uno al secondo, mai all'indietro) e **come ultimo evento** la risposta JSON-RPC; un commento `: keepalive` ogni 15 s. Altrimenti una sola risposta JSON alla fine.
  ```
  event: message
  data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progressToken":"p1","progress":3,"total":12}}

  event: message
  data: {"jsonrpc":"2.0","id":3,"result":{"content":[…],"structuredContent":{…}}}
  ```
- Lo stream non è mai compresso (`X-Accel-Buffering: no`); un client che non legge per 60 secondi è tagliato; se il client se ne va, la chiamata si annulla. Prima della risposta finale il diritto si **ricontrolla**: un token revocato (o un utente che ha perso il ruolo) durante la chiamata riceve `401` (o, a flusso già aperto, un ultimo evento di errore) e non il risultato.

### Configurazione di un client
Indirizzo: `<API_BASE_URL>/mcp`; intestazione `Authorization: Bearer <token>`. Esempio (formato di un file di configurazione MCP; il backoffice lo mostra con l'indirizzo giusto in «Profilo» → «Token MCP»):
```json
{ "mcpServers": { "flood": { "type": "http", "url": "https://api-core.floodsoftware.cloud/mcp", "headers": { "Authorization": "Bearer <TOKEN>" } } } }
```
Con OAuth (passo ST13) un client che lo supporta (Claude) non ha bisogno di nessun header: basta l'indirizzo `<API_BASE_URL>/mcp`; alla prima chiamata riceve il `401` con `resource_metadata`, scopre il server di autorizzazione, si registra e apre il browser sulla pagina di consenso del backoffice. I collegamenti si vedono e si revocano in «Profilo» → «App collegate».

## Server di autorizzazione OAuth 2.1 dell'MCP (`/oauth` e `/.well-known/…`, passo ST13)

Per collegare **Claude** (claude.ai, Claude Desktop, Claude Code) al server MCP senza incollare un token: il backend è insieme la risorsa protetta (`/mcp`) e il server di autorizzazione. **Non è una API REST** (`doc/API-Guidelines.md` §1): segue gli RFC 6749, 7009, 7591, 7636, 8414, 8707, 8252, 9207 e 9728; **eccezione al formato degli errori** (`doc/API-Guidelines.md` §5): `{ "error": "<codice>", "error_description": "<testo fisso>" }`, sempre `Cache-Control: no-store` e `Pragma: no-cache`. Sicurezza in `doc/Security-Model.md` §11-ter.7, funzionamento in `doc/Technical-Guide.md` §14.12. Non compare in `doc/Public-API.md`.

**Attivazione.** Esiste solo se è configurata `BACKOFFICE_PUBLIC_URL`: senza, tutti gli indirizzi sotto sono `404` e `/mcp` accetta i soli token personali. L'*issuer* è `API_PUBLIC_BASE_URL` (senza barra finale). **Interruttore:** la scoperta e `/oauth/token`, `/oauth/revoke` rispondono anche con «Accesso MCP» spento; con l'interruttore spento `register` risponde `503` e `authorize` risponde `access_denied`, **senza scrivere nulla**, il consenso è `403` e ogni uso di `/mcp` è `401`. **Catena propria:** nessun CORS (nessuna intestazione `Access-Control-*`; `OPTIONS` è `405`), nessun cookie, nessuna prova DPoP. Un metodo non previsto è `405` con `Allow`.

### Scoperta
- `GET /.well-known/oauth-protected-resource` e `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728), `200`:
  ```json
  { "resource": "https://api-core.floodsoftware.cloud/mcp", "authorization_servers": ["https://api-core.floodsoftware.cloud"], "scopes_supported": ["mcp:stats", "mcp:customer-trends"], "bearer_methods_supported": ["header"] }
  ```
- `GET /.well-known/oauth-authorization-server` (RFC 8414), `200`:
  ```json
  { "issuer": "https://api-core.floodsoftware.cloud", "authorization_endpoint": "https://api-core.floodsoftware.cloud/oauth/authorize", "token_endpoint": "https://api-core.floodsoftware.cloud/oauth/token", "registration_endpoint": "https://api-core.floodsoftware.cloud/oauth/register", "revocation_endpoint": "https://api-core.floodsoftware.cloud/oauth/revoke", "scopes_supported": ["mcp:stats", "mcp:customer-trends"], "response_types_supported": ["code"], "response_modes_supported": ["query"], "grant_types_supported": ["authorization_code", "refresh_token"], "code_challenge_methods_supported": ["S256"], "token_endpoint_auth_methods_supported": ["none"], "revocation_endpoint_auth_methods_supported": ["none"], "authorization_response_iss_parameter_supported": true }
  ```
- Se `API_PUBLIC_BASE_URL` ha un percorso, gli stessi documenti sono serviti anche con il percorso inserito (`/.well-known/oauth-authorization-server<percorso>`, `/.well-known/oauth-protected-resource<percorso>/mcp`). I *client ID metadata documents* **non** sono supportati e non sono annunciati. Documenti statici, senza dati, per `GET` e `HEAD`; nessun altro percorso di `/.well-known` è esposto.

### Flusso
1. Il client legge i metadati (dal `resource_metadata` del `401` di `/mcp`), **registra** un client con `POST /oauth/register`.
2. Manda il browser a `GET /oauth/authorize` con PKCE `S256`; il server lo porta alla pagina di consenso del backoffice (`/oauth/consent#request=…`).
3. L'utente SA accede al backoffice, vede cosa sta autorizzando e **approva con la password** (`POST /v1/oauth/consent/{request}`): il browser torna al client con `code`, `state` e `iss`.
4. Il client scambia il codice con `POST /oauth/token` (access token di 1 ora e refresh token) e lo rinnova con `refresh_token` a rotazione, fino a 30 giorni dall'approvazione.

### POST /oauth/register
Registrazione dinamica (RFC 7591) **ammessa solo a Claude**: solo client pubblici e solo indirizzi di ritorno in allowlist.
- **Autenticazione:** nessuna. **Body:** `application/json` UTF-8, al più **8 KB**; altro `415`/`413`.
  | Campo | Obbligatorio | Vincoli |
  |---|---|---|
  | `redirect_uris` | sì | da 1 a 3 stringhe di al più 2 KB, **tutte ammesse** e confrontate **esattamente** (nessuna normalizzazione): gli indirizzi `https` di `MCP_OAUTH_REDIRECT_URIS` (predefiniti `https://claude.ai/api/mcp/auth_callback` e `https://claude.com/api/mcp/auth_callback`) e, con `MCP_OAUTH_LOOPBACK=on` (predefinito), un indirizzo loopback `http://127.0.0.1:<porta>/callback`, `http://[::1]:<porta>/callback` o `http://localhost:<porta>/callback` (porta 1–65535 qualsiasi, percorso tra `MCP_OAUTH_LOOPBACK_PATHS`, nessuna query); sono rifiutati maiuscole, barra finale, frammento, credenziali, `localhost.evil.com`, `127.0.0.1.nip.io`, schemi diversi |
  | `token_endpoint_auth_method` | no | assente o `none` |
  | `grant_types` | no | sottoinsieme di `authorization_code`, `refresh_token` |
  | `response_types` | no | sottoinsieme di `code` |
  | `scope` | no | `mcp:stats`, oppure `mcp:stats mcp:customer-trends` (in qualunque ordine; ogni altro valore è `invalid_client_metadata`) |
  | `client_name` | no | testo dichiarato, ripulito (caratteri di controllo e sovrascritture bidirezionali tolti, spazi compressi), al più 100 caratteri; vuoto ⇒ `Unnamed application`; **mai verificato** |
  Ogni altro campo (`logo_uri`, `client_uri`, `tos_uri`, `policy_uri`, `contacts`…) è **scartato** (non rifiutato) e non si memorizza né si restituisce.
  ```json
  { "client_name": "Claude", "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"], "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"] }
  ```
- **Limiti, prima del corpo:** **300 registrazioni all'ora per IP** e **5.000 al giorno per l'intera piattaforma** (`429` in formato OAuth con `Retry-After`).
- **Risposta `201`:**
  ```json
  { "client_id": "d2x0XvQ1m0mYy3p9e4Qk1c7bV8aT5nZr", "client_id_issued_at": 1764579600, "client_name": "Claude", "redirect_uris": ["https://claude.ai/api/mcp/auth_callback"], "token_endpoint_auth_method": "none", "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"], "scope": "mcp:stats" }
  ```
  Nessun `client_secret`, nessun *registration access token*. Un client mai usato si cancella dopo **24 ore**, uno usato **90 giorni dopo l'ultimo uso**.
- **Errori:** `400 invalid_redirect_uri` (nessun indirizzo, più di 3, uno non ammesso o più lungo di 2 KB), `400 invalid_client_metadata` (autenticazione diversa da `none`, tipi non supportati, `scope` diverso, corpo che non è un oggetto), `400 invalid_request` (JSON non valido), `413`, `415`, `429`, `503 temporarily_unavailable` (interruttore spento).
- **Evento:** `mcp.oauthClientRegistered` (attore anonimo; `clientName`, `redirectHost`).

### GET /oauth/authorize
Richiesta di autorizzazione (RFC 6749 §4.1 con PKCE, RFC 8707 e RFC 9207). **Non autentica**: valida e fa un redirect `302` (`no-store`). Solo `GET`; limite di **60 richieste al minuto per IP** prima di leggere qualsiasi cosa.
- **Parametri** (query; uno ripetuto è un errore; `prompt` e gli sconosciuti sono ignorati: il consenso si chiede sempre):
  | Parametro | Obbligatorio | Vincoli |
  |---|---|---|
  | `response_type` | sì | `code` |
  | `client_id` | sì | quello della registrazione, al più 200 caratteri |
  | `redirect_uri` | **sì** | **esattamente** uno di quelli registrati (per un loopback: stessi schema, host e percorso, la porta può essere un'altra) e ancora ammesso dalla configurazione |
  | `code_challenge` | sì | 43 caratteri base64url (SHA-256 del verificatore) |
  | `code_challenge_method` | sì | `S256` (esplicito; `plain` rifiutato) |
  | `state` | no | al più 512 caratteri ASCII stampabili, restituito invariato |
  | `scope` | no | `mcp:stats` (assente vale `mcp:stats`) oppure `mcp:stats mcp:customer-trends` (passo ST23c: ogni altro valore è `invalid_scope`). Il client **chiede** lo scopo dei clienti ma è l'utente a darlo al consenso (`customerTrends` nel body di `POST /v1/oauth/consent/{request}`); il `scope` della risposta del token dice cosa il collegamento ha davvero |
  | `resource` | no | `<API_PUBLIC_BASE_URL>/mcp` (assente vale lo stesso) |
  | `request`, `request_uri` | — | non supportati |
- **Risposta `302`** (richiesta valida): `Location: <BACKOFFICE_PUBLIC_URL>/oauth/consent#request=fc_mrq_…`; l'identificativo, valido **10 minuti** e a un solo uso, sta nel **frammento**.
- **Errori — prima che `client_id` e `redirect_uri` siano validi non c'è mai un redirect:** `400 invalid_request` (`{ "error": "invalid_request", "error_description": "…" }`: parametro mancante o ripetuto, client sconosciuto o scaduto, indirizzo di ritorno non registrato o non più ammesso). **Dopo**, un redirect `302` all'indirizzo del client con `error`, `state` (se valido) e **`iss`** (RFC 9207): `access_denied` (interruttore spento, nulla è scritto), `request_not_supported`, `request_uri_not_supported`, `unsupported_response_type`, `invalid_request` (`code_challenge_method` o `code_challenge` assenti o non validi, `state` non valido), `invalid_scope`, `invalid_target`.
  ```
  HTTP/1.1 302 Found
  Location: https://claude.ai/api/mcp/auth_callback?error=invalid_scope&state=abc123&iss=https%3A%2F%2Fapi-core.floodsoftware.cloud
  ```
- Un `HEAD` è `405` (`Allow: GET`).

### POST /oauth/token
Scambio del codice e rinnovo (RFC 6749 §3.2, §4.1.3 e §6, RFC 7636, RFC 8707).
- **Autenticazione:** nessuna (client pubblici): un'intestazione `Authorization` o un `client_secret` è `401 invalid_client`.
- **Body:** solo `application/x-www-form-urlencoded` UTF-8, al più **4 KB** e 20 parametri, **ogni parametro una sola volta** (ripetuto ⇒ `400 invalid_request`).
  - `grant_type=authorization_code`: `client_id`, `code` (`fc_mac_…`), `code_verifier` (43–128 caratteri `[A-Za-z0-9-._~]`), `redirect_uri` (**identico** a quello di `authorize`, anche la porta di un loopback), e facoltativi `resource` e `scope` (uguali a quelli del collegamento).
  - `grant_type=refresh_token`: `client_id`, `refresh_token` (`fc_mor_…`) e facoltativi `resource`, `scope`.
  ```
  grant_type=authorization_code&client_id=d2x0XvQ1m0mYy3p9e4Qk1c7bV8aT5nZr&code=fc_mac_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx&code_verifier=dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback
  ```
- **Limiti:** **120 richieste al minuto per `client_id`** (dopo la lettura del form) e **30 al minuto per collegamento**; in più un contatore **per IP solo sui fallimenti** (la soglia `RATE_LIMIT_UNAUTHENTICATED_PER_IP`, separato da quelli delle altre superfici): alla soglia anche una richiesta buona è `429` fino alla fine della finestra.
- **Risposta `200`** (`Cache-Control: no-store`, `Pragma: no-cache`):
  ```json
  { "access_token": "fc_moa_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "token_type": "Bearer", "expires_in": 3600, "refresh_token": "fc_mor_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "scope": "mcp:stats" }
  ```
  `expires_in` è 3600 o il resto del collegamento se minore (la fine assoluta è 30 giorni dall'approvazione: il refresh token **non** la prolunga). Ogni rinnovo restituisce **una nuova coppia** e invalida subito l'access token precedente (un solo access token per collegamento).
- **Riuso:** un **codice** presentato due volte ⇒ `400 invalid_grant` e **revoca del collegamento e dei token emessi** (allerta `mcp.oauthCodeReuse`). Un **refresh token già ruotato**: entro **30 secondi** (`REFRESH_REUSE_GRACE_SECONDS`) e solo se è l'ultimo ⇒ `400 invalid_grant` senza altri effetti (una risposta persa); **oltre**, o uno più vecchio ⇒ `400 invalid_grant` e **revoca dell'intero collegamento** (allerta `mcp.oauthRefreshReuse`).
- **Errori** (formato RFC 6749, **un solo testo per ogni codice**, mai quale controllo è fallito): `400 invalid_request` (parametro mancante, ripetuto o non valido, verificatore malformato), `401 invalid_client` (client sconosciuto o scaduto, `Authorization` o `client_secret`), `400 invalid_grant` (codice o refresh token sconosciuto, scaduto, già usato, di un altro client; collegamento revocato o scaduto; `redirect_uri` diverso; verificatore PKCE sbagliato; **utente non più ammesso** — disattivato, nel cestino, gruppo non disponibile, non più SA, password cambiata o provvisoria, `stats:read` perso: il collegamento **si revoca** — oppure **interruttore spento**: stesso errore ma **senza revoca**, il collegamento riprende se si riaccende), `400 unsupported_grant_type`, `400 invalid_scope`, `400 invalid_target`, `413`, `415`, `429 temporarily_unavailable` (con `Retry-After`).

### POST /oauth/revoke
Revoca (RFC 7009).
- **Autenticazione:** nessuna. **Body:** form UTF-8 di al più 4 KB: `client_id` e `token` (un `fc_mor_…` o un `fc_moa_…`) obbligatori.
- **Limiti:** 120 richieste al minuto per `client_id` e il contatore per IP sui fallimenti (una richiesta che non ha revocato nulla è un fallimento per il contatore, benché la risposta sia la stessa).
- **Risposta `200`** senza corpo, **qualunque sia il token**: sconosciuto, scaduto, già revocato, o di **un altro client** (che resta intatto) danno la stessa risposta, così il servizio non è un oracolo. Il token di un collegamento vivo **del proprio client** lo revoca **per intero** (access e refresh insieme), evento `mcp.oauthGrantRevoked` (`revokedByClient`).
- **Errori:** `400 invalid_request` (`client_id` o `token` mancanti), `413`, `415`, `429`.

### Uso su `/mcp`
`Authorization: Bearer fc_moa_…` è accettato **accanto** a `fc_mcp_…` (sezione "Server MCP delle statistiche"): le stesse verifiche a ogni richiesta; il collegamento deve essere vivo, non scaduto e fatto per `<API_PUBLIC_BASE_URL>/mcp`; `fc_mor_…` e `fc_mac_…` come Bearer sono `401` senza alcuna ricerca. I limiti di `/mcp` (60 richieste al minuto e una `tools/call` alla volta) si contano **per collegamento**, non per access token.

## Superficie pubblica — `/public/v1`

Realizzata nel passo 9A (`doc/Security-Model.md` §6–7; la versione per gli integratori esterni è `doc/Public-API.md`). Le chiavi si gestiscono da `/v1` (sezione "Chiavi delle API pubbliche"). Regole comuni:
- **Autenticazione:** solo l'header `X-Api-Key: fc_pk_…` (mai query, cookie o `Authorization`). **Ogni** rifiuto è lo stesso `401 UNAUTHENTICATED` (`{ "error": { "code": "UNAUTHENTICATED", "message": "Authentication required" } }`): chiave assente, malformata, sconosciuta, revocata, scaduta, o gruppo con le API spente, sospeso, nel cestino o eliminato. Un token del backoffice o una chiave di negozio non autenticano qui; la chiave pubblica non autentica su `/v1`. Le autenticazioni fallite contano in un limite per IP **proprio della superficie pubblica** (300 al minuto di default, `429` oltre), separato da quello di `/v1`.
- **Nessun header CORS**, nemmeno nelle risposte al preflight (`OPTIONS` risponde `405` o `404` come ogni altro metodo non previsto): solo da server a server.
- **Permessi:** ogni route dichiara un permesso del catalogo pubblico (`places:read`, `companies:read`, `catalog:read`, `catalog:write`, `contacts:read`, `contacts:write`, `fidelityCards:read`, `fidelityCards:write`) o nessuno (`GET /me`); senza il permesso `403 FORBIDDEN`. Ogni lettura è filtrata dal gruppo della chiave e dalle sue restrizioni: ciò che è fuori, o non esiste, o è nel cestino, è lo stesso `404 NOT_FOUND`.
- **Limiti:** quattro conteggi atomici, nell'ordine: minuto della chiave (default 60), minuto del gruppo (tetto di tutte le chiavi insieme, default 120), giorno UTC della chiave (default 10 000), giorno UTC del gruppo (default 20 000). `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset` descrivono il più stretto dei due limiti al minuto; oltre uno dei due `429 RATE_LIMITED` con `Retry-After` e gli header del limite superato. Oltre una quota giornaliera `429 QUOTA_EXCEEDED` con `Retry-After` fino a mezzanotte UTC e **senza** header `RateLimit-*` (descrivono solo il minuto). Una richiesta rifiutata da un limite al minuto non consuma alcuna quota giornaliera; una chiave che ha già esaurito la propria quota giornaliera (verificata con una lettura prima dei contatori del gruppo) è rifiutata subito e incrementa solo il proprio contatore, quindi non toglie capacità al minuto del gruppo alle altre chiavi; una rifiutata dal tetto giornaliero del gruppo ha già usato un'unità della quota della propria chiave (i contatori sono incrementi separati, mai annullati). Il primo eccesso di una finestra è registrato (`rateLimit.exceeded`, attore `apiKey` con l'id della chiave, `bucket` `public:key`, `public:group`, `public:quota` o `public:group-quota`).
- **Liste:** `limit` 1–100 (default 50) e `cursor`; ordine per nome. Nessun filtro, ordinamento o ricerca (`422` per ogni altro parametro, anche sulle route di dettaglio e su `/me`).
- **Errori comuni:** `401`, `403`, `404`, `405`, `422`, `429`; `500` senza dettagli.

### GET /public/v1/me
- **Superficie:** pubblica; **permesso:** nessuno (ogni chiave valida)
- **Risposta:** `200`
  ```json
  { "data": {
    "key": { "id": "6650c0a1b2c3d4e5f6a7b8c9", "name": "Webshop", "prefix": "fc_pk_AbCdEf", "permissions": ["places:read", "companies:read"], "restrictions": { "companyIds": null, "placeIds": null }, "expiresAt": null },
    "group": { "id": "665f1c2e9b1d4a0012ab34a1", "name": "Gruppo Esempio" },
    "limits": { "rateLimitPerMinute": 60, "dailyQuota": 10000, "group": { "rateLimitPerMinute": 120, "dailyQuota": 20000 } },
    "usageToday": { "calls": 42 }
  } }
  ```
  `limits.group` è il tetto di tutte le chiavi del gruppo insieme. `usageToday.calls` sono le richieste contate oggi (giorno UTC) contro la quota, **questa compresa** (lette dal contatore della quota: esatte anche con più istanze del server).

### GET /public/v1/places
- **Permesso:** `places:read`; **query:** `limit`, `cursor`
- **Risposta:** `200` con i punti vendita del gruppo non nel cestino e dentro le restrizioni della chiave, per nome
  ```json
  { "data": [{
    "id": "665f1c2e9b1d4a0012ab3421", "name": "Bar Roma", "companyId": "665f1c2e9b1d4a0012ab3411",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "phone": "+39 02 1234567", "email": "bar@example.com", "status": "active", "timezone": "Europe/Rome"
  }], "page": { "limit": 50, "next": null } }
  ```
  Proiezione **esplicita** (`public.mapper.ts`): mai credenziali, impostazioni del rivenditore, dati di rete, chiavi o dispositivi. Un campo mancante è `null`. Camere e tavoli non sono esposti in questo passo.
- **Errori:** comuni; `403`; `422`; `429`

### GET /public/v1/places/{placeId}
- **Permesso:** `places:read`
- **Risposta:** `200` con un punto vendita (stessa forma)
- **Errori:** comuni; `403`; `404` (non esiste, è nel cestino, è di un altro gruppo o fuori dalle restrizioni: la stessa risposta); `422` (`placeId`)

### GET /public/v1/companies e GET /public/v1/companies/{companyId}
- **Permesso:** `companies:read`; stesse regole dei punti vendita (query, paginazione, `404`)
- **Risposta:** `200` con le aziende del gruppo non nel cestino. Una chiave ristretta ai punti vendita vede le aziende di quei punti vendita; una ristretta alle aziende solo quelle (con entrambe, l'intersezione)
  ```json
  { "data": [{
    "id": "665f1c2e9b1d4a0012ab3411", "name": "Acme S.r.l.", "vatNumber": "01114601006", "fiscalCode": "01114601006",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "email": "info@acme.example", "phone": "+39 02 1234567"
  }], "page": { "limit": 50, "next": null } }
  ```
  Mai banche, IBAN, impostazioni o dati di fatturazione.

### GET /public/v1/price-lists e GET /public/v1/taxes
- **Permesso:** `catalog:read`; nessun parametro
- **Risposta:** `200` con **tutte** le voci del gruppo (al più 50 listini e 30 aliquote), senza `page`; non sono ristrette dalle restrizioni della chiave (sono del gruppo)
  ```json
  { "data": [{ "id": "Zk3vQ0aT9bX2mN7pLw4HcA", "name": "Listino base", "enabled": true, "isDefault": true }] }
  ```
  ```json
  { "data": [{ "id": "n1P8xQwR2cV5tYb7KdLm0g", "rate": 22, "department": 1, "description": null, "vatNature": null }] }
  ```
  `rate` è una percentuale; `vatNature` è un codice di natura IVA (`N1`…`N6.9`) o `null`.

### GET /public/v1/currencies e GET /public/v1/measure-units
- **Permesso:** `catalog:read`; nessun parametro (`422` con qualsiasi parametro)
- **Risposta:** `200` con **tutte** le voci del gruppo (al più 10 valute e 50 unità), senza `page`; stesso elenco per ogni chiave, con o senza restrizioni (sono del gruppo); letti in modo tollerante dai cataloghi del gruppo, solo i campi dichiarati
  ```json
  { "data": [{ "code": "EUR", "symbol": "€" }] }
  ```
  ```json
  { "data": [{ "id": "unita-pezzi", "value": "pz", "name": "pz" }] }
  ```
  `symbol` è il carattere (`€`), non l'entità memorizzata; `name` è il `value`.


### Catalogo pubblico (`/public/v1`, decisioni del 2026-11-24)

Letture con `catalog:read`, scritture con `catalog:write` (permessi indipendenti: una chiave di sola scrittura riceve la voce scritta nella risposta ma non legge il catalogo). Tutte le route sono `auth: { kind: 'apiKey', permission, group: true }`: il builder emette l'accesso al **solo gruppo della chiave** (`requireApiKeyGroupAccess`). La versione per gli integratori, con gli esempi completi, è `doc/Public-API.md` ("Catalogo").

| Metodo e percorso | Permesso | Risposta |
|---|---|---|
| `GET /public/v1/products` | `catalog:read` | `200` pagina di prodotti **interi**; query `limit` 1–50 (25), `cursor`, `family` (`products`, `services`, `tgm`, `modifiers`), `updatedSince`, `ecommerce=true` |
| `GET /public/v1/products/{productId}` | `catalog:read` | `200` + `ETag`; `warnings` solo `{ field, issue }` |
| `GET /public/v1/products/{productId}/stock` | `catalog:read` | `200` giacenze del prodotto; `403 FEATURE_DISABLED` senza la funzione `warehouse` |
| `GET /public/v1/stock` | `catalog:read` | `200` pagina di giacenze dei prodotti che muovono il magazzino (query `limit` 1–50 (25), `cursor`) |
| `POST /public/v1/products` | `catalog:write` | `201`, `Location`, `ETag`; `Idempotency-Key` |
| `PATCH /public/v1/products/{productId}` | `catalog:write` | `200` + `ETag`; `If-Match` |
| `POST …/products/{productId}/trash` · `…/restore` | `catalog:write` | `200` + `ETag`; `If-Match` |
| `GET /public/v1/categories` | `catalog:read` | `200` pagina; query `limit` 1–100 (50), `cursor`, `updatedSince` |
| `GET …/categories/tree` | `catalog:read` | `200` albero compatto, `ETag` debole e `304` |
| `GET …/categories/{categoryId}` | `catalog:read` | `200` + `ETag` |
| `POST …/categories` · `PATCH …/categories/{categoryId}` · `DELETE …/categories/{categoryId}` | `catalog:write` | `201`/`200`/`204`; `Idempotency-Key` in creazione, `If-Match` in modifica; `409` se la categoria è usata; niente cicli (`422`) |
| `GET …/brands`, `GET …/brands/{brandId}`; `GET …/attribute-groups`, `GET …/attribute-groups/{attributeGroupId}`; `GET …/departments`, `GET …/departments/{departmentId}` | `catalog:read` | `200` pagina (query `limit` 1–100 (50), `cursor`, `updatedSince`) o voce con `ETag`; reparti: `403 FEATURE_DISABLED` senza `cash`. **Nessuna scrittura** (`405`) |

- **Chiamante dei servizi.** I servizi del catalogo non ricevono un utente ma un `ApiKeyCaller` (`product-catalog/caller.ts`), costruito dalla sola chiave verificata e dalle sue restrizioni (`public-catalog.caller.ts`): una chiave **senza restrizioni** ha lo scope `group` (vale come SA); una **con restrizioni** ha lo scope `places` con i punti vendita non nel cestino che risultano (quelli nominati; i punti vendita delle aziende nominate; l'intersezione se ci sono entrambe; al più 500) e vale come CA/PA di quei punti vendita, regola del negozio unico compresa (`withSoleLocation`). Se non risulta alcun punto vendita: `404` su ogni route del catalogo. Le letture rispettano lo stesso perimetro; le voci fuori perimetro sono `404`.
- **Rappresentazioni** (`public-catalog.mapper.ts`, un tipo per ciascuna: `PublicProduct`, `PublicCategory`, `PublicCategoryNode`, `PublicBrand`, `PublicAttributeGroup`, `PublicDepartment`, `PublicStock`), costruite campo per campo. Il prodotto non ha mai `costs`, `suppliers`, `simpleCost`, `lastAveragePrice`, `stock` (è una risorsa a parte), `components`, `printStations`, `counterPrintStations`, `productionCenterId`, `productionValue`, `colors`, `dining`, `integrations`, `toCheck`, `favoriteHandheld`, `image`, `gallery`, `internalFileName`, `externalUrl`, `placeEditable`, `trashed`; ha `status` (`active`, `disabled`, `trashed`) al posto di `enabled` e `trashed`. Gli id di altri prodotti (`modifierIds`, `requiredModifierIds`, `excludedModifierIds`, `menu[].productIds`, `modifierChoices[].productIds`; nelle categorie `modifierIds`) ci sono solo se il prodotto è raggiungibile dalla chiave (una lettura per pagina: `ProductsService.reachableIds`). I campi delle funzioni del gruppo (`plu`, `duration`, `availability`, `featured`, `scaleType`, `loadUnit`…) ci sono solo se il gruppo ha la funzione.
- **Prezzi in centesimi interi, IVA inclusa.** In lettura ogni regola ha `grossCents` (l'importo con IVA letto dal prezzo lordo, arrotondato al centesimo), `taxId`, `taxRatePercent` (sola lettura), `priceListId`, `currency`, `discountPercent` e le condizioni (`validFrom`, `validTo`, `dailyFrom`, `dailyTo`, `weekDays`, `fromQuantity`, `maxSaleQuantity`). In scrittura si manda `grossCents` (intero, 0–100 000 000 000: il massimo del backoffice, un miliardo di unità di valuta) e `taxId`: il server scrive `taxed = grossCents / 100` e calcola l'imponibile con `netOf` (8 decimali) alla stessa aliquota del gruppo. Una regola riletta e rimandata identica (senza `taxRatePercent`) non cambia nulla: nessuna scrittura, stessa versione. `gross`, `net` e `taxRatePercent` in scrittura sono `422` (`unknown`).
- **Ciò che la chiave non vede resta.** Nel passaggio dal corpo pubblico a quello dei servizi (`public-catalog.preserve.ts`) un campo assente significa **conserva**: la `loadQuantity` dei barcode (per `value`), `productionCenterId` e `favoriteHandheld` dei punti vendita del prodotto e `productionCenterId` di quelli della categoria (per `placeId`), il `course` del menu (per categoria; nessun abbinamento sicuro per posizione), gli id memorizzati dei prodotti che la chiave non raggiunge (anche nel cestino) nelle liste `requiredModifierIds`, `modifierIds`, `excludedModifierIds`, `menu[].productIds`, `modifierChoices[].productIds` e `modifierIds` della categoria (rimessi alla posizione che avevano), e l'importo memorizzato di una regola di prezzo con lo stesso `id` e lo stesso `grossCents` (una frazione di centesimo del legacy non si arrotonda). Una lettura rimandata identica non scrive nulla. La modifica legge il prodotto una volta in più (`get`) per farlo. Un `favoriteHandheld` memorizzato in un gruppo senza la funzione `rooms` non si può rimandare (come nel backoffice) e viene azzerato da un `places` riscritto.
- **Corpi di scrittura dedicati** (`public-catalog.schemas.ts`): derivati dalle stesse forme dei servizi ma senza `simpleCost`, `suppliers`, `image`, `gallery`, `internalFileName`, `externalUrl`, `printStations`, `counterPrintStations`, `stock`, `components`, `productionValue`, `colors`, `dining`, `integrations`, `toCheck`, `favoriteHandheld`, `enabled` (si usa `status`: `active` o `disabled`; `trashed` no, ci sono le route) e senza `productionCenterId`, `favoriteHandheld` e `loadQuantity` dentro `places` e `barcodes`; le categorie senza `image`, `icon`, `internalFileName`, `externalUrl`, `printStations`, `counterPrintStations`, `integrations`, `dining`, `productionValue`, `secondaryFiscalPrinter`, `backgroundColor`, `textColor`, `enabled`. Ogni chiave non elencata nei corpi è `422` (`unknown`); i campi delle funzioni del gruppo che il gruppo non ha sono `422` (`notAllowed`) come nel backoffice. Nessuna route per: eliminazione definitiva di un prodotto, svuotamento del cestino, duplicazione, scritture su marche, gruppi di attributi, reparti e giacenze.
- **Elenchi e aggiornamento incrementale.** Dal meno recente al più recente per `updatedAt`, cursore opaco. **Senza `updatedSince`**: prodotti attivi e non cestinati (`status: active`; con `ecommerce=true` solo quelli disponibili per l'e-commerce); categorie, marche e reparti attivi; gruppi di attributi tutti. **Con `updatedSince`** (ISO 8601, inclusivo): ogni voce modificata da quell'istante, **anche disattivata (`status: disabled`) e, per i prodotti, nel cestino (`status: trashed`)**, perché l'integratore la tolga. Una voce eliminata per sempre (categorie, marche, gruppi di attributi) o uscita dal perimetro non compare: serve una rilettura completa periodica.
- **Giacenze** (`PublicStock`): `{ productId, code, updatedAt, stock: [{ placeId, storageId, quantity, min, max, location }] }`, una riga per deposito, solo per i punti vendita del perimetro della chiave; in sola lettura (nessuna route di scrittura, `stock` rifiutato nei corpi).
- **Registro delle attività.** Gli eventi `product.created|updated|trashed|restored` e `productCategory.created|updated|deleted` dei servizi, con **attore `apiKey`** (id della chiave) e metadato **`keyHint`** (i 6 caratteri dopo `fc_pk_`, mai il segreto né il marcatore: il registro oscura ogni testo che inizia come una chiave). Anche `rateLimit.exceeded` e `request.failed` con attore `apiKey` portano il `groupId` della chiave, quando c'è una chiave autenticata (anche prima dell'accesso al gruppo).
- **Idempotenza.** `Idempotency-Key` come nel backoffice, **legata alla chiave** (principal `apikey:<id>`).
- **Limiti.** Le 7 route di scrittura dichiarano la regola **`public-catalog-write:key`** (`RATE_LIMIT_PUBLIC_CATALOG_WRITE_PER_KEY`, default 60 al minuto per chiave, 1–1.000.000): dopo autenticazione e permesso, **prima di leggere il corpo**; `429 RATE_LIMITED` con `Retry-After`, evento `rateLimit.exceeded` con attore `apiKey` e `bucket`. Ogni richiesta, scritture comprese, conta nel limite al minuto della chiave e del gruppo, nella quota giornaliera e nell'uso per giorno e route (`apiUsage`). Corpi: prodotto fino a 256 KB, categoria fino a 128 KB (`413`); non JSON `415`. Nessun header CORS.
- **Errori:** `401` (ogni credenziale sbagliata, gruppo con le API spente); `403 FORBIDDEN` (manca `catalog:read` o `catalog:write`; campo di una voce condivisa con altri punti vendita, con `details`); `403 FEATURE_DISABLED` (reparti senza `cash`, giacenze senza `warehouse`); `404` (fuori perimetro, di un altro gruppo, inesistente, o chiave senza punti vendita); `405`; `409` (voce nel cestino o cambiata, categoria usata, `Idempotency-Key` con corpo diverso); `412`; `413`; `415`; `422`; `429`.


### Contatti, gruppi di contatti e carte fedeltà avanzate pubblici (`/public/v1`, passo K4, decisioni del 2026-11-25)

Quattro permessi pubblici nuovi, **separati** e scelti da PSA e D chiave per chiave: `contacts:read`, `contacts:write`, `fidelityCards:read`, `fidelityCards:write`. I permessi `*:write` **non includono** `*:read`: una chiave di sola scrittura riceve nella risposta ciò che ha scritto ma non legge. Tutte le route sono `auth: { kind: 'apiKey', permission, group: true }` come il catalogo. La versione per gli integratori, con gli esempi completi, è `doc/Public-API.md` ("Contatti" e "Carte fedeltà").

| Metodo e percorso | Permesso | Risposta |
|---|---|---|
| `GET /public/v1/contacts` | `contacts:read` | `200` pagina di contatti **interi**; query `limit` 1–50 (25), `cursor`, `sort` (`displayName`, `lastName`, `companyName`, `email`, `updatedAt`, anche `-`), `q` (1–100), `kind` (`customers`, `suppliers`, `others`, `all`), `contactGroupId`, `trashed` (`true`/`false`), `updatedSince` |
| `GET /public/v1/contacts/{contactId}` | `contacts:read` | `200` + `ETag` |
| `POST /public/v1/contacts` | `contacts:write` | `201`, `Location`, `ETag`; `Idempotency-Key` |
| `PATCH /public/v1/contacts/{contactId}` | `contacts:write` | `200` + `ETag`; `If-Match` |
| `POST …/contacts/{contactId}/trash` · `…/restore` | `contacts:write` | `200` + `ETag`; `If-Match` |
| `GET …/contact-groups` · `GET …/contact-groups/{contactGroupId}` | `contacts:read` | `200` pagina (`limit` 1–100 (50), `cursor`, `sort` `name`/`updatedAt`, `q` sul nome) o voce con `ETag`; **sola lettura** (`405`/`404` per ogni scrittura) |
| `GET …/fidelity-cards` | `fidelityCards:read` | `200` pagina; query `limit` 1–100 (50), `cursor`, `sort` (`code`, `createdAt`, `updatedAt`), `q`, `cardTypeId`, `enabled` |
| `GET …/fidelity-cards/{cardId}` | `fidelityCards:read` | `200` + `ETag` |
| `GET …/fidelity-cards/{cardId}/movements` | `fidelityCards:read` | `200` pagina, dal più recente (`limit` 1–100 (50), `cursor`) |
| `POST …/fidelity-cards` | `fidelityCards:write` | `201`, `Location`, `ETag`; `Idempotency-Key` (tenuta 24 ore se la richiesta non è finita, `inProgressNeverExpires`, come nel backoffice) |
| `PATCH …/fidelity-cards/{cardId}` | `fidelityCards:write` | `200` + `ETag`; `If-Match`; solo `cardTypeId` ed `enabled` (`code` è `422` `notAllowed`) |
| `POST …/fidelity-cards/{cardId}/adjustments` | `fidelityCards:write` | `200` + `ETag` della carta (invariato: credito e punti non fanno parte della versione); `Idempotency-Key` obbligatoria, tenuta 24 ore |

**Non esistono** (`404`/`405`): eliminazione definitiva di un contatto o di una carta, cestinamento multiplo, rettifica dei punti di una carta semplice del contatto, import ed export XLSX, vendite, scritture dei gruppi di contatti.

- **Chiamante dei servizi.** I servizi di `modules/contacts/`, `modules/contact-groups/` e `modules/fidelity-cards/` accettano, oltre all'utente, un `ApiKeyCaller` (`product-catalog/caller.ts`) costruito da `groupCallerOf(principal)` (`public-catalog.caller.ts`): **sempre con lo scope `group`**, anche per una chiave con restrizioni ad aziende o punti vendita (contatti e carte non hanno perimetro: come un CA/PA nel backoffice), e con i `permissions` della chiave. Nessun codice parallelo: `list`/`get`/`create`/`update`/`trash`/`restore` dei contatti, `list`/`get` dei gruppi di contatti e `list`/`get`/`create`/`update`/`adjust`/`movements` delle carte sono gli stessi del backoffice; due aggiunte compatibili: `ContactsService.listChanges` (pagina di contatti interi con `updatedSince`) e `codeOnly` nella query della lista delle carte. I repository prendono un `ScopeHolder` invece di un `AuthPrincipal`.
- **Contatto pubblico** (`public-contacts.mapper.ts`, campo per campo): `id`, `code`, `customer`, `supplier`, `displayName`, `contactGroupId`, `person` (`firstName`, `lastName`, `taxCode`, `birthDate`, `address`, `phones`, `emails`, `discountPercent`, `associatedCompanyId`), `company` (`name`, `vatNumber`, `taxCode`, `address`, `phones`, `emails`, `faxes`, `discountPercent`), `fidelityCards`, `trashed`, `createdAt`, `updatedAt`. **Mai** `priceListId`, `eInvoicing`, `notes`, `company.supplierPriceLists`, `services`, `account`, `trashedAt` né `warnings` (gli avvisi di duplicati nominano altri contatti: non si espongono, nemmeno in creazione). Ogni elemento di `fidelityCards` è `{ code, advanced: false, points }` per una carta semplice; `{ code, advanced: true }` per una carta avanzata e, **solo se la chiave ha anche `fidelityCards:read`**, `card: { cardId, cardType: { id, name } | null, enabled, balance, totalPoints }` (senza il permesso il servizio restituisce l'oggetto "nascosto", che il mapper riduce a `advanced: true`).
- **Corpi di scrittura dedicati** (`public-contacts.schemas.ts`): le stesse forme dei servizi (`contactShape`, `companyShape`) senza `priceListId`, `notes`, `eInvoicing`, `account`, `services` e `company.supplierPriceLists`: ogni chiave non elencata è `422` (`unknown`), anche `warnings`, `trashed`, `id`. I campi non visibili **si conservano**: il servizio unisce i campi uno per uno (`person`, `company`, indirizzi) e confronta i valori letti alla versione di `If-Match` (`412` se è cambiata), quindi un campo assente non viene mai toccato; le liste (`phones`, `emails`, `faxes`, `fidelityCards`) si sostituiscono per intero. `fidelityCards` nel corpo sono i codici delle carte (`[{ "code" }]`). **Aggiungere o togliere il codice di una carta avanzata** (cioè esistente in `fidelity_cards`) richiede **anche `fidelityCards:write`**, altrimenti `403 FORBIDDEN` (decisione dell'utente R1, controllo prima di ogni scrittura, in creazione e modifica); i codici delle carte semplici richiedono il solo `contacts:write`.
- **Elenchi.** Pagine di contatti interi con 25 elementi (massimo 50), cursore opaco, ordine `displayName` per default. **Senza `updatedSince`** solo i contatti non nel cestino (con `trashed=true` solo quelli nel cestino); **con `updatedSince`** (ISO 8601, inclusivo) ogni contatto modificato da quell'istante, **cestinati compresi**, in ordine di ultima modifica (`updatedAt`) se `sort` manca, salvo `trashed` esplicito. Un contatto **eliminato per sempre** dal backoffice non compare: rilettura completa periodica.
- **Carta pubblica** (`public-fidelity-cards.mapper.ts`): riga: `id`, `code`, `cardType: { id, name } | null`, `enabled`, `balance`, `totalPoints`, `contactsCount`, `createdAt` e, **solo con `contacts:read`**, `contact: { id, displayName } | null` (il primo); dettaglio: `id`, `code`, `cardType: { id, name, enabled, prepaid, pointsCollect } | null`, `enabled`, `balance`, `points` (`collectionId`, `name`, `points`, `active`), `totalPoints`, `contactsCount`, `createdAt`, `updatedAt` e, **solo con `contacts:read`**, `contacts` (al più 20 `{ id, displayName }`). **Mai** `cardTypeId` isolato, `userId` o altro campo del documento. La ricerca `q` cerca il codice; con `contacts:read` anche il nome di un contatto (senza il permesso `codeOnly` la limita ai codici, perché non diventi un modo per cercare i contatti).
- **Movimento pubblico:** `id`, `date`, `type`, `balance`, `points`, `collection: { id, name } | null`, `operator: { kind: 'user' | 'apiKey', name } | null` (mai l'id dell'utente né della chiave).
- **Creazione di una carta:** `contactIds` è ammesso **solo se la chiave ha anche `contacts:write`** (altrimenti `403 FORBIDDEN`, prima di qualsiasi scrittura, anche con la lista vuota). Corpo, rettifica e modifica sono gli stessi del backoffice (`createCardBody`, `patchCardBody`, `adjustmentBody`).
- **Attribuzione.** Registro delle attività: eventi `contact.created|updated|trashed|restored` e `fidelityCard.created|updated|adjusted` con **attore `apiKey`** (id della chiave) e metadato `keyHint` (`API_KEY_WRITE_ACTIONS`); i valori dei contatti non si registrano mai (solo i nomi dei campi). **Movimenti delle carte creati da una chiave:** `userId: null`, `type: 'manually'`, nessun campo nuovo; il movimento ha `userId: null` e il campo `apiKeyId` (id della chiave; decisione dell'utente R2), che il legacy non legge né riscrive; il registro dice comunque chi ha operato.
- **Idempotenza e limiti.** `Idempotency-Key` come nel backoffice, **legata alla chiave** (principal `apikey:<id>`): un'altra chiave con la stessa `Idempotency-Key` è una richiesta nuova. Le 8 route di scrittura dichiarano la regola `public-catalog-write:key` (**un solo budget di scritture per chiave** per catalogo, contatti e carte, `RATE_LIMIT_PUBLIC_CATALOG_WRITE_PER_KEY`, default 60 al minuto), prima di leggere il corpo; ogni richiesta conta nei limiti al minuto, nella quota giornaliera e nell'uso. Corpi: contatto fino a 64 KB, carta fino a 16 KB (`413`); non JSON `415`.
- **Errori:** `401` (ogni credenziale sbagliata, gruppo con le API spente); `403 FORBIDDEN` (manca il permesso; `contactIds` senza `contacts:write`); `404` (inesistente o di un altro gruppo); `405`; `409` (contatto nel cestino o già nello stato richiesto, codice carta già usato, saldo o punti insufficienti, `Idempotency-Key` con corpo diverso); `412`; `413`; `415`; `422`; `429`.

## Contatti, gruppi di contatti e carte fedeltà per il server di punto vendita (`/v1`, passo K5)

Le route con cui il **server di punto vendita** legge e scrive i contatti, legge i gruppi di contatti e legge e scrive le carte fedeltà avanzate (decisioni dell'utente del 2026-11-25). Documento per chi sviluppa il negozio: `doc/Store-API.md` §4.10 (con la sequenza di primo scarico e di aggiornamento). Modello: il catalogo del punto vendita (sezione precedente, C5). Tutte sono `auth: { kind: 'store', group: true }` (chiave di negozio; un access token di un utente è `403 FORBIDDEN`, una chiave API pubblica `401`), senza `groupId` né punto vendita nel percorso: il gruppo è quello della chiave, **nessun filtro per punto vendita** (contatti, gruppi e carte sono del gruppo). Ogni operazione passa per gli **stessi service** del backoffice (`ContactsService`, `ContactGroupsService`, `CardsService`) con un chiamante "negozio" (`StoreCaller`, costruito dal solo principal verificato): nessuna regola propria. Nessuna route di backoffice si apre al negozio.

| Metodo e percorso | Operatore | Risposta |
|---|---|---|
| `GET /v1/store-context/contacts` | no | `200` pagina di contatti **interi** (come il dettaglio, senza `warnings`); query `limit` 1–50 (25), `cursor`, `sort`, `q`, `kind`, `contactGroupId`, `trashed`, `updatedSince` |
| `GET /v1/store-context/contacts/{contactId}` | no | `200` + `ETag`, con `warnings` |
| `POST /v1/store-context/contacts` | sì | `201`, `Location`, `ETag`; `Idempotency-Key` |
| `PATCH /v1/store-context/contacts/{contactId}` | sì | `200` + `ETag`; `If-Match`; anche i codici delle carte (`fidelityCards`, anche avanzate) |
| `POST …/contacts/{contactId}/trash` | sì | `200`; `If-Match`. **Nessun** ripristino, `DELETE` o cestino multiplo |
| `POST …/contacts/{contactId}/fidelity-cards/{code}/points-adjustments` | sì | `200` `{ code, points }`; `Idempotency-Key`; solo carte semplici (`409` `code`/`advancedCard` per un codice avanzato) |
| `GET /v1/store-context/contact-groups` | no | `200` pagina di gruppi di contatti; query `limit` 1–100 (50), `cursor`, `sort` (`name`, `updatedAt`), `q`, `updatedSince`. **Nessuna route di scrittura** |
| `GET /v1/store-context/fidelity-cards` | no | `200` pagina di carte **intere** (punti per raccolta e primi 20 contatti); query `limit` 1–100 (50), `cursor`, `sort` (`code`, `createdAt`, `updatedAt`), `code`, `cardTypeId`, `enabled`, `updatedSince` |
| `GET …/fidelity-cards/{cardId}` | no | `200` + `ETag` |
| `GET …/fidelity-cards/{cardId}/movements` | no | `200` pagina, dal più recente; query `limit` 1–100 (50), `cursor` |
| `POST …/fidelity-cards` | sì | `201`, `Location`, `ETag`; `Idempotency-Key` tenuta 24 ore anche se la richiesta non è mai finita; credito e punti iniziali e `contactIds` |
| `PATCH …/fidelity-cards/{cardId}` | sì | `200` + `ETag`; `If-Match`; `cardTypeId` ed `enabled` |
| `POST …/fidelity-cards/{cardId}/adjustments` | sì | `200` con la carta; `Idempotency-Key` tenuta 24 ore; credito e punti |

- **Rappresentazioni.** Le stesse del backoffice (stessi mapper dei service), mai `password` né `tokens` dell'account. Per un negozio `fidelityCards[].advanced` di un contatto ha **sempre** il dettaglio (id della carta, tipo, stato, saldo, punti totali). Non ci sono versioni nelle liste: l'`ETag` per `If-Match` si legge dal dettaglio.
- **Ricerca per codice** (`GET …/fidelity-cards?code=`): uguale al codice, **tollerante agli spazi** ai lati del codice memorizzato (come `findByCodes` di F1/K3), maiuscole e minuscole contano, testo letterale; non c'è `q` (nessuna ricerca per nome dei contatti). La condizione è nel service delle carte (`CardsListQuery.code`, `updatedSince`), la lista del backoffice resta com'era.
- **Scarico incrementale.** Contatti: `updatedSince` con i cestinati inclusi (salvo `trashed` esplicito), ordine `updatedAt`. Gruppi di contatti: `updatedSince` su `updateDate`, ordine `updatedAt`. Carte: `updatedSince` su `updateDate` della carta, che **non** cambia con credito e punti (vendite, rettifiche): limite noto documentato in `doc/Store-API.md` §4.10 (la cassa rilegge la carta per codice prima di usarne il saldo). Un contatto o un gruppo eliminato per sempre dal backoffice non compare.
- **Parametri di percorso.** `contactId` e `cardId` sono ids (il route builder li verifica: `422` `<nome>`/`format`); `code` è un testo che la route **dichiara** in `auth.text` con il suo schema (`cardCode(false)`): il builder lo valida con gli id, prima dell'operatore e del corpo (`422` con `code`), e rifiuta all'avvio un parametro di percorso testuale senza schema. La ricerca per codice (`?code=`) usa lo stesso schema dei codici nuovi (`cardCode(true)`).
- **Operatore** (solo scritture). Header `X-Operator-Id` verificato dal builder (`createRequireOperator(deps, 'contacts')`): utente attivo dell'insieme che il negozio legge da `GET /store-context/users` con `permissions.contacts.w` (**non** `products`). Stessa risposta `403 OPERATOR_NOT_ALLOWED` per ogni motivo, evento `store.operatorRejected`. Le letture non lo chiedono.
- **Registro delle attività.** Gli eventi `contact.created|updated|trashed|pointsAdjusted` e `fidelityCard.created|updated|adjusted` dei service, con attore `store` (id della chiave) e `operatorId` nel `metadata` (le azioni sono in `STORE_WRITE_ACTIONS`); i campi dei contatti restano solo nomi, mai valori. **Movimenti delle carte:** quelli scritti dal negozio hanno `userId` = operatore (e nessun `apiKeyId`), `type: 'manually'`; `GET …/movements` li mostra con `operator: { kind: 'user', id, name }`.
- **Movimenti con `storeKeyId`** (cambio di contratto): un movimento scritto dal negozio salva anche `storeKeyId` (ObjectId della chiave di negozio, campo posseduto, `doc/Data-Model.md`) accanto a `userId` (l'operatore); `GET /v1/groups/{groupId}/fidelity-cards/{cardId}/movements` (e quella del negozio) porta `operator.store: true` in quel caso (`operator: { kind: 'user', id, name, store: true }`); nei movimenti del backoffice il campo non c'è; nell'API pubblica non è esposto.
- **Segnalazioni (nessun rifiuto)** del registro delle attività, solo per le scritture e le letture della chiave di negozio: `store.creditAlert` (`reason` `operation` se un credito iniziale o una rettifica positiva supera `STORE_CREDIT_ALERT_PER_OPERATION`, 500 per default; `daily` quando la somma dei crediti positivi della chiave nel giorno UTC supera `STORE_CREDIT_ALERT_PER_DAY`, 5000, scritto una sola volta al giorno: contatore atomico in centesimi, come gli altri limiti; metadati `amount`, `threshold`, `cardId`, `operatorId`) e `store.advancedCardRelinked` (un codice di carta avanzata già di altri contatti collegato a un contatto, in creazione o modifica; `contactId`, `cardId`, `otherContacts`, `operatorId`, mai il codice), entrambi in `ACTIVITY_ALERT_ACTIONS` (come le altre segnalazioni: le legge chi ha il perimetro del gruppo, non chi sta sotto l'amministratore del gruppo); e la traccia `store.contactsRead` (non una segnalazione): al primo scarico dei contatti (`GET /store-context/contacts` e il dettaglio) di ogni ora scrive, **al massimo una volta all'ora per chiave**, il numero di contatti letti nelle ore precedenti non ancora scritti (fino a 24), senza alcun dato personale.
- **Idempotenza.** `Idempotency-Key` come nel backoffice ma **legata alla chiave di negozio**; creazione di carte e rettifiche con `inProgressNeverExpires`.
- **Limiti di frequenza.** `api:store` (600 al minuto per chiave) per ogni richiesta; le 7 route di scrittura dichiarano anche `storeCatalogWritePerStore` (120 al minuto per chiave, **lo stesso contatore** delle scritture del catalogo: nessuna variabile di ambiente nuova).
- **Corpi di scrittura.** Quelli del backoffice (`createContactBody`, `patchContactBody`, `pointsAdjustmentBody`, `createCardBody`, `patchCardBody`, `adjustmentBody`), con gli stessi limiti (64 KB, 4 KB, 16 KB).
- **Opposizione alla profilazione (passo ST13b).** Nei corpi di `POST` e `PATCH` dei contatti il negozio può mandare `profilingOptOut`, ma **solo `true`** (registrare che il cliente rifiuta la profilazione alla cassa): **`false` è sempre `422` `profilingOptOut` `forbidden`**, qualunque sia il valore attuale, e non scrive nulla. Toglierla è possibile solo dal backoffice (utente con `contacts:write`). Le letture del negozio mostrano `profilingOptOut` come il dettaglio del backoffice.
- **Non esistono** per il negozio: eliminazione di contatti e carte, ripristino e cestino multiplo dei contatti, scrittura dei gruppi di contatti, import ed export XLSX (`DELETE`/ripristino rispondono `404`/`405`).
- **Errori:** `401`; `403 STORE_DISABLED`; `403 FORBIDDEN` (non è una chiave di negozio); `403 OPERATOR_NOT_ALLOWED`; `404` (contatto o carta inesistente o di un altro gruppo); `409` (contatto già nel cestino o cambiato, `account` già usato, codice carta già esistente, saldo o punti insufficienti, `Idempotency-Key` riusata con un corpo diverso); `412`; `413`/`415`; `422` (anche `If-Match` o `Idempotency-Key` mancanti, campi sconosciuti); `429`; `503` (ricerca oltre il limite di tempo).

## Chiusure, turni di cassa, turni di lavoro e ticket (`/v1`, passo DOC10a)

Le chiusure fiscali (`pos_clousures`), i turni di cassa (`pos_shift`) e i turni di lavoro (`pos_workshift`) sono scritti dal punto vendita; il backoffice li **legge soltanto** (le scritture sono del server di negozio con la chiave di negozio, `doc/Store-API.md` §4.14). Route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), **non aperte** alla chiave di negozio né a `/public/v1`. Permesso **`documents:read`**: sono pagine del menu Documenti e il flag `documents.r` della matrice del legacy è lo stesso che dà `sales:read`; nessun permesso nuovo. Il **perimetro** è deciso dal server come per le vendite: SA, D e PSA tutto il gruppo, CA le sue aziende, PA i suoi punti vendita; `companyId` e `placeId` del client possono solo restringerlo (fuori perimetro: elenco vuoto, dettaglio `404`).

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/closures` | `documents:read` | elenco a cursore, dalla più recente (per `date`) |
| `GET /v1/groups/{groupId}/closures.csv` | `documents:read` | esportazione CSV delle chiusure, stessi filtri e perimetro dell'elenco, senza paginazione |
| `GET /v1/groups/{groupId}/closures/{recordId}` | `documents:read` | dettaglio con le voci fiscali |
| `GET /v1/groups/{groupId}/closures.xlsx` | `documents:read` | la stessa tabella del CSV delle chiusure in XLSX (foglio `Chiusure`, importo come numero) |
| `GET /v1/groups/{groupId}/shifts.csv` | `documents:read` | CSV delle distinte dei turni di cassa (stessi filtri dell'elenco, senza paginazione) |
| `GET /v1/groups/{groupId}/shifts/movements.csv` | `documents:read` | CSV dei movimenti di cassa di quelle distinte |
| `GET /v1/groups/{groupId}/shifts.xlsx` | `documents:read` | XLSX con due fogli: `Distinte` e `Movimenti` |
| `GET /v1/groups/{groupId}/shifts` | `documents:read` | elenco a cursore (per `start`) |
| `GET /v1/groups/{groupId}/shifts/{recordId}` | `documents:read` | dettaglio con tagli e movimenti |
| `GET /v1/groups/{groupId}/workshifts` | `documents:read` | elenco a cursore (per `start`) |
| `GET /v1/groups/{groupId}/workshifts/{recordId}` | `documents:read` | dettaglio |
| `GET /v1/groups/{groupId}/tickets/summary` | `documents:read` | riepilogo dei buoni pasto per fornitore e taglio |
| `GET /v1/groups/{groupId}/tickets` | `documents:read` | elenco a cursore delle vendite pagate con buoni |

**Filtri degli elenchi.** Ogni altro parametro è `422` (anche un operatore MongoDB). `from` e `to` (ISO, UTC) sono **obbligatori**, l'intervallo è **al più 1 anno** (`from` incluso, `to` escluso; `to` non dopo `from`: `422`). `limit` 1–100 (default 20), `cursor` opaco (non valido: `422`), `companyId`, `placeId`. **`sort`** (anche con `-`; altro valore, ripetuto o vuoto `422`; il cursore vale solo per il `sort` che l'ha emesso): chiusure `date` (predefinito `-date`), `amount`, `receiptsNumber`, `receiptsTotal`, `refundedReceiptsTotal`, `canceledReceiptsNumber`, `canceledReceiptsTotal`, `cashDesk` (nome della cassa); turni di cassa `start` (predefinito `-start`), `end`, `startCashFound`, `cashFound`, `endCashFound`, `cashDesk`; turni di lavoro `start` (predefinito `-start`), `end`, `name`. Azienda, punto vendita e operatore sono mostrati per nome ma memorizzati come id, e `entries`/`exits` si sommano dai movimenti: non sono ordinamenti. La data (`date`, `start`) usa l'indice; gli altri si calcolano sul periodo del filtro (al più un anno, 5 s di limite, al più 50 000 elementi: `422 sort tooMany`; limite `computed-sort:user`, vedi «Liste»). Un valore mancante o non numerico/testuale come atteso viene prima in ascendente e ultimo in decrescente (un turno aperto non ha `end`). In più: chiusure `userId`; turni di cassa `userId` e `closed` (`true`|`false`); turni di lavoro `open` (`true`|`false`, aperto = senza una `end` data). Risposta `{ data: [...], page: { limit, next } }`; il dettaglio con un id non valido è `422`, sconosciuto, di un altro gruppo o fuori perimetro `404`.

**Riga di chiusura.** `{ id, date, companyId, placeId, cashDesk { id, name, serialNumber, driver }, operator { id, name }, amount, receiptsNumber, receiptsTotal, refundedReceiptsTotal, canceledReceiptsNumber, canceledReceiptsTotal }`. Il **dettaglio** aggiunge `taxDetails`, `refundedTaxDetails`, `canceledTaxDetails` (`{ rate, nature, taxable, tax }`, `nature` `null` se vuota) e `totals { taxable, tax }`. I nomi sono corretti rispetto al legacy (`refunded`, non `refounded`). Gli importi sono sommati in centesimi interi (nessun errore da virgola mobile); un valore non numerico del legacy vale `0`. Non si espongono mai `companyData` e `placeData` (copie dell'anagrafica che il legacy salvava nella chiusura).

**`GET /v1/groups/{groupId}/closures.csv`.** Permesso `documents:read`, **stessa query dell'elenco delle chiusure** (`from` e `to` obbligatori, `companyId`, `placeId`, `userId`; stesse regole del periodo, perimetro del ruolo applicato dal server) **senza** `limit` e `cursor` (`422`). Risposta `200`, `text/csv; charset=utf-8` con BOM, `Content-Disposition: attachment; filename="closures_<data>.csv"`, `Cache-Control: no-store`, separatore `;`, fine riga CRLF, scritta **in streaming** a lotti di 200 chiusure, dalla più recente. **Al più 20 000 chiusure**: oltre `413 PAYLOAD_TOO_LARGE` prima del primo byte. **Un solo export per volta per utente** in questo processo (un altro `429`) e il bucket `documents-export:user` dei documenti (`429`). Colonne come il file del legacy: `ID`, `DATA` (`gg-mm-aaaa HH:MM:SS`, fuso italiano), `IMPORTO` (l'importo del giorno come lo ha riportato la stampante, in centesimi interi con la virgola, `0,00` se non è un numero), `AZIENDA`, `PUNTO VENDITA`, `DISPOSITIVO` (nome della cassa), `UTENTE` (nome e cognome, altrimenti il nome utente); celle protette dalle formule come negli altri export. Errori: `401`, `403`, `404`, `413`, `422`, `429`, `503`.

**`GET /v1/groups/{groupId}/closures.xlsx`.** Gemella XLSX del CSV delle chiusure: stesso permesso, stessa query, stesso perimetro, stesso tetto di 20 000 chiusure (`413`), stessa lettura a lotti, stesso bucket `documents-export:user` e **stesso contatore di un export per volta per utente** (un CSV in corso fa rifiutare con `429` un XLSX e viceversa). Risposta `200`, `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`, `Content-Disposition: attachment; filename="closures_<data>.xlsx"`, foglio `Chiusure` con le stesse 7 colonne; `IMPORTO` è un numero, le date e i nomi sono testo (anche qui un testo che sembra una formula inizia con l'apostrofo).

**Export delle distinte dei turni di cassa.** `GET /v1/groups/{groupId}/shifts.csv`, `GET /v1/groups/{groupId}/shifts/movements.csv` e `GET /v1/groups/{groupId}/shifts.xlsx`. Permesso `documents:read`; **stessa query dell'elenco dei turni** (`from` e `to` obbligatori e al più un anno, `companyId`, `placeId`, `userId`, `closed`; perimetro del ruolo dal server: un amministratore d'azienda vede i turni delle sue aziende, uno di punto vendita quelli dei suoi punti vendita) **senza** `limit` e `cursor` (`422`). Lettura a lotti di 200 turni, dal più recente (per `start`); **al più 20 000 turni**, oltre `413` prima del primo byte; bucket `documents-export:user` e un solo export per volta per utente (in qualunque formato e per qualunque file, `429`). Non sono aperte alla chiave di negozio (`403`). Nome file: `distinte-turni-<da>_<a>.csv|xlsx` e `movimenti-turni-<da>_<a>.csv` (le date `aaaa-mm-gg` della query).
- **Distinte** (`shifts.csv`, foglio `Distinte`): `ID`, `Data inizio`, `Data fine` (`gg-mm-aaaa HH:MM:SS`, fuso italiano, vuota se il turno non è finito), `Cassa iniziale`, `Cassa attuale`, `Cassa finale`, `Uscite`, `Entrate` (somma dei movimenti di tipo uscita/entrata), `Azienda`, `Punto vendita`, `Dispositivo`, `Utente`, poi una colonna per ciascun taglio del contante contato alla chiusura, `Taglio 500,00` … `Taglio 0,01` (15 tagli, dal più grande), con il **numero di pezzi** (`0` se la cassa non ne ha scritti per quel taglio; **vuoto in tutti i tagli** se il turno non ha un conteggio). Nel CSV gli importi hanno due decimali e la virgola, i pezzi sono interi; nell'XLSX importi e pezzi sono numeri.
- **Movimenti** (`shifts/movements.csv`, foglio `Movimenti`): una riga per movimento di cassa, turno dopo turno: `ID distinta`, `Data inizio distinta`, `Punto vendita`, `Utente`, `Data movimento`, `Descrizione`, `Tipo` (`Uscita`, `Entrata`, `Altro`: ogni tipo diverso da uscita/entrata è `Altro`), `Importo`. Un turno senza movimenti non dà righe.
- **Scelta delle forme:** l'XLSX ha **entrambe** le tabelle nei due fogli (un file solo); il CSV ha un file per tabella (`shifts.csv`, `shifts/movements.csv`), perché un CSV è una tabella sola. Non esiste un `shifts/movements.xlsx`: il foglio `Movimenti` dell'XLSX lo sostituisce. Un XLSX legge i turni due volte (una per foglio) con gli stessi filtri e lo stesso tetto.
- Errori: `401`, `403`, `404`, `413`, `422`, `429`, `503`.

**Riga di turno di cassa.** `{ id, start, end, closed, companyId, placeId, cashDesk, operator, startCashFound, cashFound, endCashFound, entries, exits }` (`entries` e `exits` sono le somme dei movimenti di quel tipo, solo valori numerici). Il dettaglio aggiunge `others`, `movements` (`{ date, description, type, value, printed }`, al più 200), `movementsCount`, `cashCounts` (`{ denomination, count, amount }` per i tagli contati) e `cashCounted`. `end` è `null` per un turno aperto (il legacy scriveva `1970-01-01`: non si mostra mai).

**Turno di lavoro.** `{ id, start, end, open, name, companyId, placeId, durationMinutes }` (`null` finché aperto).

**Riepilogo ticket — `GET .../tickets/summary`.** Filtri: `from`, `to` obbligatori (≤ 1 anno), `companyId`, `placeId`, `supplierId`. Conta le vendite pagate con buoni pasto (`ticketsAmount` > 0): **non** annullate (`fiscalState` `canceled`), **non** non fiscali (`sType`), **non** i conti madre di un tavolo diviso. Le vendite rese (`refunded`) sono contate (decisione dell'utente del 2026-12-04). Risposta `data`: `{ suppliers: [ { supplierId, name, quantity, faceValue, cuts: [ { denomination, quantity, faceValue, salesCount } ] } ], total { salesCount, paid, quantity, faceValue }, undetailed { salesCount, paid } }`. Un fornitore è identificato da `supplierId` quando la vendita lo riporta, altrimenti dal nome (`supplierId` `null`); `faceValue` = taglio × quantità, `paid` = quanto la vendita ha pagato con i buoni (`ticketsAmount`), in centesimi interi. **`undetailed`** sono le vendite pagate con buoni ma senza l'elenco dei buoni (non si possono ripartire per fornitore: la differenza tra `paid` e `faceValue` del totale). Con `supplierId` quantità e importi sono ristretti allo stesso modo (nel legacy solo la quantità lo era). Il raggruppamento ha un tetto di **1000** gruppi fornitore × taglio: oltre, la risposta ha `truncated: true` (altrimenti `false`, sempre presente in `data`) e `suppliers` e quantità e `faceValue` di `total` sono parziali (restringere i filtri); `total.salesCount`, `total.paid` e `undetailed` non dipendono dal tetto.

**Elenco ticket — `GET .../tickets`.** Stessi filtri più `limit` e `cursor`. Riga: `{ id, date, companyId, placeId, operator, total, paid, quantity, faceValue, fiscalState, detailed, tickets: [ { supplierId, name, denomination, quantity } ] }`. Il raggruppamento per fornitore usa l'`id` dell'emittente che la cassa scrive in ogni voce di `tickets` (come il legacy), e il nome solo per le voci senza `id`.

**Errori.** `401` senza credenziale o con una chiave pubblica, `403` senza `documents.r` o con una chiave di negozio, `404` gruppo o voce non raggiungibili, `422` filtri non validi.

### Route del server di punto vendita (`/v1/store-context/closures`, `…/shifts`, `…/workshifts`, passo DOC10a)

Le scritture delle stesse voci, **solo** con la chiave di negozio (`auth: { kind: 'store', group: true }`, modulo `store-pos-records`; un utente riceve `403 FORBIDDEN`, `/public/v1` non le ha); nessuna lettura è aperta al negozio. Gruppo, azienda e punto vendita vengono dalla chiave (`groupId`, `companyId`, `placeId`, `companyData`, `placeData` del corpo si scartano). Contratto completo per chi sviluppa il negozio: `doc/Store-API.md` §4.14.

| Route | Corpo | Risposta |
|---|---|---|
| `POST /v1/store-context/closures` | la chiusura nella forma del legacy (`timestampId`, `date`, `userId`, `amount` obbligatori) | `201`; `200` per la stessa richiesta; `409` (`timestampId`/`reused`) con un corpo diverso |
| `PUT /v1/store-context/shifts/{shiftId}` | il turno di cassa (`start`, `userId` obbligatori) | `201` nuovo, `200` aggiornato o identico; `409` (`closed`/`immutable`) se già chiuso con un corpo diverso |
| `PUT /v1/store-context/workshifts/{workshiftId}` | il turno di lavoro (`start` obbligatorio) | `201` nuovo, `200` aggiornato o identico; `409` (`end`/`immutable`) se già chiuso con un corpo diverso |

Idempotenza sulla chiave naturale (`<placeId>|<chiave>`, indice univoco parziale `floodCloud.key`; senza l'indice `503` e nulla si scrive); operatore dichiarato nel corpo (`userId`) e salvato solo se è un utente del negozio, altrimenti `null`; corpo al più 256 KB (`413`), solo JSON (`415`), allowlist con limiti (`422`); regola `storeSalesWritePerStore` delle vendite oltre ad `api:store`. Registro: `posClosure.created`, `posShift.created|updated`, `posWorkshift.created|updated` (attore il negozio).

## Corrispettivi e fatture (`/v1`, passo DOC11a)

Il rapporto mensile **calcolato dal server** (nessuna somma nel client) dei corrispettivi dei misuratori fiscali e delle fatture, per punto vendita e giorno. Due route di gruppo sulla sola superficie `/v1` (`kind: 'user'`, `group: true`), permesso **`documents:read`**, **non aperte** alla chiave di negozio né a `/public/v1`. Il **perimetro** è deciso dal server (SA, D e PSA tutto il gruppo, CA le sue aziende, PA i suoi punti vendita); `companyId` e `placeId` del client possono solo restringerlo (fuori perimetro: rapporto vuoto, mai `404`).

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/receipts-invoices` | `documents:read` | il rapporto del mese in JSON |
| `GET /v1/groups/{groupId}/receipts-invoices.xlsx` | `documents:read` | lo stesso rapporto in `.xlsx`, un foglio per punto vendita; bucket `documents-export:user` |

**Query (entrambe).** `month` obbligatorio (`AAAA-MM`, dal 2020 al 2099), `companyId` e `placeId` opzionali (ObjectId esadecimali). Parametri sconosciuti, mese malformato o ripetuto: `422`.

**Il giorno** è il giorno di calendario dello **Z** (della chiusura) o della fattura nel **fuso del punto vendita** (`Europe/Rome` se manca o non è noto; le fatture senza punto vendita usano `Europe/Rome`). Tutti gli importi sono **interi in centesimi**.

**Formula.** Per punto vendita e giorno:

- **Corrispettivi RT netti** = `importo − annullati − resi` di ogni chiusura che conta; imponibile e imposta di ogni aliquota o natura (`N6` e `N7` separate) sono i dettagli IVA salvati meno quelli degli annullati e dei resi.
- **Fatture** = i documenti del giorno per tipo: `TD01`, `TD02`, `TD03`, `TD06`, `TD25`, `TD26`, `TD24` (distinte in `TD24-ddt` "da DDT" e `TD24-receipts` "da scontrini") e `other`; le **note di credito** (`TD04` o `credit-note`) sono a parte.
- **Totale combinato** = corrispettivi netti + fatture − note di credito − scontrini poi fatturati (`invoicedReceiptsCents`: gli scontrini che una fattura ha raccolto dopo, ricavati dalle righe della fattura, così uno scontrino pesa una volta sola, nella fattura).

**Risposta `200`** (`Cache-Control: no-store`), `{ data }`:

```json
{
  "data": {
    "month": "2026-11",
    "places": [
      {
        "placeId": "65f...", "name": "Bar Centro", "timeZone": "Europe/Rome",
        "days": [
          {
            "date": "2026-11-10",
            "rt": {
              "grossCents": 12200, "canceledCents": 1220, "refundedCents": 0, "netCents": 10980,
              "receipts": 5, "canceledReceipts": 1,
              "vat": [{ "rate": 22, "nature": null, "taxableCents": 9000, "taxCents": 1980 }],
              "unallocatedCents": 0, "invoicedReceiptsCents": 2000, "rebuilt": false, "closures": 1
            },
            "invoices": {
              "byType": { "TD01": { "count": 1, "taxableCents": 4000, "taxCents": 1000, "totalCents": 5000 }, "TD02": {}, "TD24-ddt": {}, "TD24-receipts": {}, "other": {} },
              "totalCents": 7000,
              "creditNotes": { "count": 1, "taxableCents": 800, "taxCents": 200, "totalCents": 1000 }
            },
            "combinedCents": 14980
          }
        ],
        "totals": { "rt": {}, "invoices": {}, "combinedCents": 14980 },
        "numbering": [{ "sectional": "A", "credit": false, "first": 1, "last": 2, "count": 2 }]
      }
    ],
    "totals": { "rt": {}, "invoices": {}, "combinedCents": 14980 },
    "anomalies": [{ "kind": "duplicate", "closureId": "65f...", "placeId": "65f...", "day": "2026-11-10", "date": "2026-11-10T20:03:00.000Z", "storedAmountCents": 12200, "countedCents": 0, "excluded": true, "duplicateOf": "65f..." }],
    "anomalyCount": 1
  }
}
```

Nell'esempio gli oggetti `{}` abbreviano lo stesso schema degli altri (`byType` ha sempre tutte le nove colonne, `TD01`, `TD02`, `TD03`, `TD06`, `TD25`, `TD26`, `TD24-ddt`, `TD24-receipts`, `other`). `places` è ordinato per nome; l'ultimo elemento, con `placeId: null`, raccoglie le fatture senza punto vendita. `days` ha solo i giorni che hanno qualcosa. `numbering` dà, per sezionale e separatamente per fatture e note di credito, il primo e l'ultimo numero e quanti documenti (più di `last − first + 1` = un numero usato due volte, meno = un buco).

**Chiusure particolari.** Le stampanti scrivono dati che non vanno sommati alla cieca:

- **Solo importo** (Epson: dettagli IVA vuoti, importo > 0): il dettaglio per aliquota è **ricostruito dagli scontrini** del punto vendita (stesso numero di serie e `reportNumber` della chiusura) e il giorno ha `rt.rebuilt: true`; l'importo resta quello della chiusura, annullati e resi sono quelli degli scontrini del rapporto. Senza scontrini la chiusura conta con il solo importo (annullati e resi salvati) e `unallocatedCents` pari al netto (anomalia `noReceipts`).
- **Duplicati** (stesso dispositivo, stesso importo al centesimo, entro 10 minuti da una chiusura che conta) e **importi non credibili** (negativi, sopra 1 000 000 euro o con dettagli incoerenti): **esclusi dai totali** ma elencati in `anomalies` con `excluded: true`.
- **Correzioni** (`excluded: false`): `amountFromDetails` (importo diverso dalla somma dei dettagli oltre 2 centesimi, dettagli attendibili: vale la somma dei dettagli) e `totalsFromDetails` (annullati o resi diversi dai loro dettagli: valgono i dettagli).

`anomalies` ha al più 200 voci (le più vecchie per data); `anomalyCount` è sempre il numero completo.

**`.xlsx`.** `200`, `Content-Type` del foglio di calcolo, `Content-Disposition: attachment; filename="receipts-invoices_<mese>.xlsx"`, `Cache-Control: no-store`. Un foglio per punto vendita (nome ripulito dei caratteri vietati e reso unico; `Senza punto vendita` per le fatture senza punto; un foglio `Totale` se il mese è vuoto) con le stesse colonne in tutti i fogli: una riga per giorno, la riga `Totale` e, sotto, la numerazione dei sezionali. Gli importi sono **numeri in euro** (celle numeriche), i testi sono neutralizzati contro l'iniezione di formule. Il file è calcolato prima del primo byte e poi scritto in streaming, con il bucket `documents-export:user` dei documenti (`429`).

**Un solo calcolo per volta per utente.** Ogni rapporto legge fino a un mese dell'intero gruppo: in questo processo un utente calcola **un rapporto o un file alla volta**; un'altra richiesta dello stesso utente, JSON o `.xlsx`, mentre la prima è in corso risponde `429 RATE_LIMITED`.

**Limiti di lettura.** Al più 20 000 chiusure, 300 000 scontrini letti per ricostruire le chiusure a solo importo e 50 000 fatture (e altrettante fatture che citano scontrini) per rapporto: oltre `413 PAYLOAD_TOO_LARGE` con "restringi azienda o punto vendita". Ogni lettura ha un tempo massimo di 30 secondi: oltre `503 SERVICE_UNAVAILABLE`. Un reso stampato più di 14 giorni dopo lo scontrino non è trovato.

Errori: `401`, `403`, `404` (gruppo non raggiungibile), `413`, `422`, `429` (un calcolo già in corso per l'utente; per il `.xlsx` anche il bucket), `503`.

## Vendite in scrittura per il server di punto vendita (`/v1`, passo VS4a)

Le route con cui il **server di punto vendita** crea, rettifica, rende, annulla ed elimina (solo i preventivi) le vendite del proprio punto vendita (decisioni dell'utente del 2026-11-27, `doc/Tasks.md` §9-decies.2-bis). Documento per chi sviluppa il negozio, con esempi completi: `doc/Store-API.md` §4.11. Il backoffice (`POST/PATCH/DELETE` con permessi e `If-Match` obbligatorio) e le API pubbliche in lettura sono del passo VS4b.

| Metodo e percorso | Risposta |
|---|---|
| `POST /v1/store-context/sales` | `201` + `Location` + `ETag` (`SaleCreated`: `id`, `timestampId`, `date`, `receiptType`, `nonFiscal`, `fiscalState`, `number { report, number }`, `total`, `checks { status, anomalies }`, `fidelity { cardCode, balance, points[] }`, `invoice { documentId, number, prefixSuffix, prefixSuffixPosition, year, sendStatus }` (solo per `receiptType: invoice`, altrimenti `null`: §«Fattura dalla vendita»), `version`); `200` se il punto vendita ha già una vendita con quel `timestampId` (anche del vecchio sistema) |
| `GET /v1/store-context/sales` | `200` lista (dal più recente), `page { limit, next: null }`; **una** ricerca tra `timestampId`, `receiptNumber`/`reportNumber` (+ `serialNumber`), `contactId`; `limit` 1–10 (10); altrimenti `422` |
| `GET /v1/store-context/sales/{saleId}` | `200` + `ETag`: `StoreSaleView` (righe con `index`, `returned`, resi, `checks`; del cliente solo `contactId`) |
| `PATCH /v1/store-context/sales/{saleId}` | `200` + `ETag`; merge patch di `operatorId`, `payments`, `customer`, `fidelityCardCode`, `fiscalReceiptInfo`, `lotteryCode`; la stessa patch non scrive nulla |
| `POST …/sales/{saleId}/refunds` | `201` + `Location` (`…/refunds/{timestampId}`) `{ sale, refund }`; `200` se il `timestampId` del reso c'è già |
| `POST …/sales/{saleId}/cancellation` | `201` + `Location` con la vendita; `200` se era già annullata |
| `DELETE …/sales/{saleId}` | `204`; `409` (`nonFiscal`/`fiscal`, `status`/`invoiced`, `receiptType`/`invoice`) per una vendita fiscale, già fatturata o che è una fattura |

- **Autenticazione.** Solo chiave di negozio (`auth: { kind: 'store', group: true }`; un utente riceve `403`). Il percorso di una vendita porta `saleId` (aggiunto ai parametri ammessi alle route di negozio: `STORE_PATH_PARAMETERS`). Il builder esige un `operator` sulle scritture: qui è un controllo che non fa nulla (`operatorInBody`), perché l'operatore sta nel corpo (`operatorId`) e il service lo giudica **senza mai rifiutare**: utente del gruppo ⇒ salvato; sconosciuto ⇒ `userId: null` e anomalia `operatorUnknown`; non più attivo ⇒ salvato e anomalia `operatorInactive`.
- **Perimetro.** Il punto vendita della chiave, sempre, in lettura e in scrittura: ogni lettura e ogni scrittura filtra per `_id` **e** `placeId` (ObjectId o testo, come lo salva il vecchio sistema). Una vendita di un altro punto vendita o di un altro gruppo è `404` in ogni route; le vendite non fiscali sono visibili e scrivibili dal negozio.
- **Mai rifiutare per regole di business.** Solo `422` (forma, tipi, limiti, chiavi `$`/`.` nell'oggetto prodotto, più di 500 tra righe, modificatori e selezioni, `unpaidSaleIds` o `invoice` su una vendita che non è una fattura (`incorrect`), `deliveryIds` non vuoto (`notAllowed`), più di 500 `unpaidSaleIds`, posizione o prodotto di un reso che non esistono), `401`, `403`, `413` (corpo oltre 1 MB), `415`, `429`. Tutto il resto è un'**anomalia** (`floodCloud.anomalies`, `sale`/`stock`/`loyalty`): `operatorUnknown`, `operatorInactive`, `customerMissing`, `customerTrashed`, `dateInFuture`, `invoiceCounterpartMissing`, `invoiceCompanyMissing`, `invoiceDateOutOfRange`, `unpaidSaleInvalid` (con `ids`), `prefixSuffixMissing`, `timezoneInvalid`, `duplicateDiffers`, `refundExceedsSold`, `refundAfterCancel`, `cancelAfterRefund`, `amendAfterInvoiced`, `legacyStateApproximated`, più i codici di `stock` (`productMissing`, `invalidRatio`, `cycle`, `tooDeep`, `tooManyProducts`, `noCashStorage`, `multipleCashStorages`, `ruleMissing`) e di `loyalty` (`cardInactive`, `negativeBalance`, `negativePoints`, `simpleRuleMissing`…).
- **Idempotenza.** Sulla chiave naturale, senza `Idempotency-Key`: indice univoco parziale `floodCloud.key` (`<placeId>|<timestampId>`, solo vendite scritte dal nuovo backend; creato a runtime e all'onboarding) e, nella stessa transazione, ricerca della vendita del vecchio sistema con lo stesso `placeId` (ObjectId e testo) e `timestampId`. Un duplicato è sempre `200`; con un corpo diverso (hash del corpo normalizzato) la vendita esistente riceve `duplicateDiffers` una volta sola, mai un `409`. Due richieste identiche in parallelo: la perdente, sulla chiave duplicata (`11000`), riprova e trova la vincente. Senza l'indice la creazione è `503`.
- **Corpo e righe.** Allowlist in nomi di dominio (`sales.write.schemas.ts`); l'oggetto prodotto di ogni riga (e dei modificatori e delle selezioni dei menu) è l'**eccezione**: si accettano campi sconosciuti, con limiti (6 livelli, 2000 valori, testi 2000, liste 200, solo tipi JSON, nessuna chiave `$`/`.`) e si **riduce all'allowlist** della tabella `LINE_FIELDS` di `sales.lines.ts` (una tabella sola, da estendere sul server). Identità, categorie, reparto, `availability.warehouse`, `bundleProducts` e costi si leggono dal catalogo nel database.
- **Documento salvato.** La forma del vecchio `insertOne` (`userId`, `timestampId`, `companyId`/`placeId` ObjectId dalla chiave, `customer` copia del contatto per allowlist e `customerType` 1/2, `lotteryId`, `fidelityCard { code }`, `products`, `refund[]`, importi, `finalTotal*` con `…WithoutDiscount`, `device.settings`, `table.originalTable`, `fiscalReceiptInfo { date, number, amount, reportNumber }`, `fiscalState`, `sType`, `insertDate`, `updateDate: null`…) più `floodCloud`: `v`, `key`, `createdBy`, `bodyHash`, `serverCheck`, `anomalies` (al più 200, le ultime), `loyalty { applied, full, cardCode }`, `operations` (al più 200), `legacy` (baseline dell'adozione), `cancellation`.
- **`serverCheck`.** Ricalcolo di aritmetiche e aliquota (mai il listino), tolleranza 0,01: per riga `taxMissing`, `taxRateDiffers`, `lineTotalMismatch` e quelli del prodotto (`productMissing`, `productTrashed`, `quantityMissing`); per i totali `total`, `taxable`, `tax`, `totalBeforeDiscount`, `payments`. Salvato nella vendita, non esposto al negozio (solo `checks`).
- **Transazione unica del gruppo** (`inGroupTransaction`): vendita, `stock.reconcileOrigin` (`nested`, origine `{ kind: 'sale', id }`; righe vendute `unload`, righe con quantità negativa `load`; i resi tolti dalle righe, un'entrata per riga), `loyalty.loyaltyOfSale` + `scaleForState` + `reconcileSaleLoyalty` (stato salvato in `floodCloud.loyalty`; `applied` è ciò che è stato effettivamente applicato, `full` gli effetti dell'intera vendita). Gli indici (chiave delle vendite, origini del magazzino) si garantiscono **prima** di aprirla.
- **Reso e annullo.** Il reso aggiunge un elemento a `refund[]` (`timestampId`, `date`, `userId`, `returnedGoods[]` con `index` e `returnedQt`, `returnedGoodsValue { totalNoTax, taxValue, priceTaxed }`, `fiscalReceiptInfo`), aggiorna `returnedGoods`/`returnedGoodsValue` di testata e `fiscalState`; la fidelity usa la quota resa cumulativa (resi del nuovo backend su totale incassato). L'annullo **aggiunge** un elemento `canceled: true` con le quantità residue (il vecchio sistema sostituiva `refund[]`), `fiscalState: 'canceled'` e `floodCloud.cancellation`; magazzino e fidelity tornano a "nessun effetto".
- **Adozione delle vendite del vecchio sistema.** Alla prima operazione di scrittura su una vendita senza `floodCloud`: baseline di magazzino da `StockService.legacyBaseline` (movimenti con `saleId` e senza `origin`, segno della regola `×` `records[].quantity`), effetti di fidelity ricostruiti dai fatti salvati, entrambi in `floodCloud.legacy` e `loyalty`, anomalia `legacyStateApproximated`. Una vendita già annullata non muove nulla. I resi fatti dal vecchio sistema (senza `index`) non si contano nelle quantità rese del nuovo.
- **Eventi del registro attività.** `sale.created` (solo se è nuova), `sale.amended` (solo se cambia qualcosa, con i nomi dei campi), `sale.refunded`, `sale.canceled`, `sale.deleted`: attore `store` (id della chiave), `operatorId` nel `metadata`, risorsa `sale`; **mai dati personali** (solo `timestampId`, tipo di scontrino, totale, numero di anomalie).
- **Limiti.** `api:store` (600 richieste al minuto per chiave) per ogni richiesta; le 5 route di scrittura dichiarano `storeSalesWritePerStore` (`RATE_LIMIT_STORE_SALES_WRITE_PER_STORE`, 600 al minuto per chiave, **a parte** da `storeCatalogWritePerStore`); corpo al più 1 MB (`413`).
- **Correzioni dopo la revisione di sicurezza.** `payments.fidelityCredit` ≥ 0 (`422` `minimum`, anche nella rettifica). `receiptType: 'partitioned'` accettato (madre di un tavolo diviso: magazzino sì, fidelity no; `storeSaleView.receiptType` lo riporta; le letture V1 la escludono come prima). Numeri della riga entro limiti (`MAX_QUANTITY` 1e6, `MAX_AMOUNT` 1e9): fuori limite il valore è scartato e il `serverCheck` dà `quantityMissing`/`priceMissing`; il servizio `stock` non muove un prodotto il cui delta aggregato non è finito (anomalia `invalidQuantity`). Ricariche (`000-r-multi*`, `000-r-mono*`) solo su prodotti del catalogo (`isCatalogLine`: `freeProduct: false` e `categories` dal catalogo): altrimenti nessun credito e `refillNotInCatalog`; `refillNotCovered` se la ricarica supera contanti+elettronico+assegni+buoni. Il credito aggiunto passa da `store.creditAlert` con la logica di `createStoreContactsAudit` (`creditAdded`, ora con operatore facoltativo). **Reso di una ricarica**: `scaleForState` con `refillReturned` (cumulativo, calcolato da `refillReturnedOf`, mai oltre `refillOf`) storna il credito della ricarica in proporzione alla quantità resa; il credito usato non si tocca. Eliminazione: `sType === true` **e** `fiscalReceiptInfo.number` assente/`null` **e** non `invoiced`, altrimenti `409`; la lapide `{ key, saleId, deletedAt }` (collection `sales_tombstones`, `ownership: 'new'`, indice univoco `key_1` creato a runtime e all'onboarding con quelli delle vendite) è scritta nella stessa transazione; una creazione con quella chiave risponde `200 { status: 'deleted', saleId, timestampId }` (senza `Location`, senza effetti, mai `4xx`). `refund[]` al più 200 elementi (`MAX_REFUNDS`): un reso richiede almeno due posti liberi, un annullo uno, altrimenti `409` `refund` / `refundsLimit`. Operatore: solo se `StoreContextService.findUser` (insieme di `GET /store-context/users`) lo trova, altrimenti `operatorUnknown`. Indice: la guardia dà "presente" solo se `listIndexes` mostra `floodCloud.key_1` **e** `key_1` delle lapidi con `unique: true`, altrimenti `503` e nessuna vendita salvata. La rilettura della carta applicata è per `_id` (`CardsRepository.findById`), mai per codice: una carta sparita dà `balance: null, points: []`. Adozione: `LoyaltyService.legacyLoyaltyOfSale` / `computeLegacySaleLoyalty` (formule del legacy sul lordo, carta esistente alla data della vendita, altrimenti `legacyCardAfterSale`).
- **Ultime correzioni.** `refundLineProblems` rifiuta (`422` `index`/`incorrect`) una riga con quantità ≤ 0; `refillReturnedOf` somma `max(0, min(reso, venduto)) × max(0, prezzo)` per riga e limita il totale a `[0, max(0, refillOf)]`. `buildSale` registra `partitionedLoyalty` per una `partitioned` con carta, credito usato > 0 o riga `000-r-*` (mai applicata); le anomalie restano in `floodCloud.anomalies` della vendita madre, leggibili dal dettaglio del backoffice (VS4b/VS6) mentre gli elenchi V1 la escludono dai ricavi. La lapide è un `updateOne` con `$setOnInsert` e `upsert` (idempotente). `alertCredit` (dopo il commit, in `try`/`catch` con `logger.error`) alza `store.creditAlert` alla creazione e quando una rettifica cambia la carta avanzata applicata.
- **Registro delle collection.** `sales` passa da `legacy-read` a `legacy-write` con `SALES_OWNED_FIELDS` (compreso `floodCloud`; `status` solo per segnare `invoiced` le vendite di una fattura riepilogativa, VS5); ogni `$set` del repository è controllato contro l'elenco.

### Fattura dalla vendita (passo VS5)

Una vendita con `receiptType: "invoice"` crea, **nella stessa transazione**, il documento della fattura nella collection `documents` del gruppo (nella forma del legacy), con numero e sezionale del servizio di numerazione; dopo il commit, solo se l'azienda ha un hub di fatturazione elettronica, ne mette il record nella coda di invio. Vale per il negozio (`POST /v1/store-context/sales`) e per il backoffice (`POST /v1/groups/{groupId}/sales`, stesso corpo più `companyId` e `placeId`). Esempi per il punto vendita: `doc/Store-API.md` §4.11.

- **Corpo (campi nuovi).** `invoice { type?: TD01|TD02|TD03|TD06|TD24|TD25|TD26, xml?: <FatturaPA parziale> }`, `unpaidSaleIds[]` (≤ 500, ObjectId), `deliveryIds[]` (oggi `422` `notAllowed` se non vuoto). Tutti e tre solo con `receiptType: "invoice"` (`invoice` e `unpaidSaleIds` altrimenti `422` `incorrect`). Il tipo predefinito è `TD24` con `unpaidSaleIds` non vuoto, `TD01` altrimenti. `xml` è un oggetto con campi sconosciuti accettati entro i limiti dell'oggetto prodotto, **ridotto alle sole sezioni che l'XML legge e con ogni valore controllato sul dominio** (`sales.invoice.xml.ts`: codici dello standard, date reali, numeri finiti e limitati, caratteri ammessi senza `<`, `>`, `&`, lunghezze dello schema; `EsigibilitaIVA` `S` solo con lo split payment del cliente; IBAN solo di una banca dell'azienda, con ABI, CAB, BIC e istituto dalla banca; `Beneficiario` sempre l'azienda). Le righe possono portare `XML.AltriDatiGestionali[0]` (`TipoDato` ≤ 10, `RiferimentoTesto` ≤ 60, `RiferimentoData` `YYYY-MM-DD`, testi senza `<`, `>`, `&`).
- **Prima di numerare.** Senza cliente, o con la data fuori finestra (dal 1° gennaio dell'anno precedente nel fuso del punto vendita a domani), **nessun numero e nessun documento**: negozio ⇒ vendita salvata, `invoice: null`, anomalia `invoiceCounterpartMissing` / `invoiceDateOutOfRange`; backoffice ⇒ `422` (`customer` / `incorrect`, `date` / `outOfRange`). Un valore di `xml` fuori dominio: negozio ⇒ scartato con l'anomalia `invoiceXmlInvalid`, `invoiceIbanUnknown` o `invoiceSplitPaymentDenied` (con i percorsi in `fields`); backoffice ⇒ `422` con `invoice.xml.<percorso>` (`incorrect`, `unknownIban`, `notAllowed`). `invoice.type: "TD24"` senza `unpaidSaleIds`: anomalia `invoiceTypeWithoutUnpaid` / `422` (`invoice.type` / `incorrect`).
- **Risposta.** `invoice { documentId, number, prefixSuffix, prefixSuffixPosition, year, sendStatus }` nella creazione (`201`) e in ogni ripetizione della stessa vendita (`200`: stesso documento, stesso numero, mai uno nuovo); `null` quando non si è potuta fare la fattura. `sendStatus`: `queued`, `notQueued` (da hub ma non in coda: coda irraggiungibile o hub di un altro dealer), un altro stato scritto dal worker dell'invio, o `null` (nessun hub). Un errore della coda **non** fa fallire la vendita (`201`).
- **Coda.** Il record si scrive dopo il commit, solo con un hub **ammesso** (`aruba`, o `aruba__<dealer>` col dealer del gruppo: altrimenti anomalia `invoiceHubMismatch`, `notQueued`, nessun `progressivo_invio`). Prima del record la vendita registra il tentativo in `floodCloud.invoice.queuedAt` (un `updateOne` che vince un solo chiamante); se la coda rifiuta il segno si toglie e una ripetizione della vendita riprova; se il segno resta, nessuna ripetizione rimette in coda (mai due volte).
- **Anomalie prodotte dal percorso fattura** (`floodCloud.anomalies`, `source: sale`): `invoiceCompanyMissing`, `invoiceCounterpartMissing`, `invoiceDateOutOfRange`, `invoiceTypeWithoutUnpaid`, `invoiceXmlInvalid`, `invoiceIbanUnknown`, `invoiceSplitPaymentDenied`, `invoiceHubMismatch`, `unpaidSaleInvalid` (`ids`), `unpaidSaleRace` (`ids`), più `prefixSuffixMissing` e `timezoneInvalid` della numerazione. Il riferimento al documento sta in `floodCloud.invoice { documentId, number, prefixSuffix, year, queuedAt? }`.
- **Fattura riepilogativa.** Le vendite di `unpaidSaleIds` passano a `status: "invoiced"` (e `updateDate`) con un solo `updateMany` il cui filtro porta tutte le condizioni: perimetro di chi scrive (negozio: il proprio punto vendita; utente: `salesPerimeter` del ruolo), stessa azienda e stesso cliente della fattura, `unpaid > 0`, non `invoiced`, `fiscalState` né `canceled` né `refunded`, `sType` falso o assente, `receiptType` diverso da `invoice` e `partitioned`; i loro id vanno in `metadata.unpaidIds` del documento. Due riepilogative concorrenti non fatturano mai le stesse: la perdente riparte fino a tre volte, poi `409` (`unpaidSaleIds` / `race`) dal backoffice, dal negozio la fattura senza raccoglierle (`unpaidSaleRace`). Le non valide non si toccano: negozio ⇒ `unpaidSaleInvalid`; backoffice ⇒ **`409`** con `{ field: "unpaidSaleIds.<posizione>", issue: "invalid" }` per ognuna, senza scrivere nulla.
- **Limiti del negozio.** `RATE_LIMIT_STORE_INVOICES_PER_STORE` (60 al minuto per chiave, `429` con `Retry-After`) e allerta `store.invoiceAlert` oltre `STORE_INVOICE_ALERT_PER_DAY` (500) fatture al giorno UTC per chiave.
- **Eliminazione.** Una vendita `invoice` non si elimina mai (`409` `receiptType` / `invoice`, anche se è un preventivo); l'annullo la lascia com'è e il documento non si tocca (la nota di credito è del modulo dei documenti).
- **Errori.** Come la creazione di una vendita (§VS4a); in più `503` se l'indice univoco dei contatori della numerazione non si può creare (nessuna vendita `invoice` si salva senza).

## Vendite in scrittura dal backoffice e vendite nelle API pubbliche (`/v1`, `/public/v1`, passo VS4b)

Il backoffice scrive le vendite con le **stesse regole e la stessa transazione** del negozio (`SalesWriteService`: vendita, magazzino, fidelity, `serverCheck`, anomalie), con le differenze di un utente che corregge una registrazione. Le API pubbliche le leggono soltanto.

**Backoffice** (`/v1/groups/{groupId}/sales…`, `kind: 'user'`, `group: true`, non aperte alla chiave di negozio):

| Metodo e percorso | Permesso | Risposta |
|---|---|---|
| `POST …/sales` | `sales:write` | `Idempotency-Key` **obbligatoria** (`422` `Idempotency-Key`/`required`); `201` + `Location` + `ETag` (`SaleCreated`, come il negozio); `200` se `(placeId, timestampId)` esiste già (anche del vecchio sistema) |
| `PATCH …/sales/{saleId}` | `sales:write` | `If-Match` obbligatorio; `200` + `ETag` (`StoreSaleView`); campi: `payments`, `customer`, `fidelityCardCode`, `fiscalReceiptInfo`, `lotteryCode` (almeno uno) |
| `POST …/sales/{saleId}/refunds` | `sales:write` | `If-Match` obbligatorio; `201` + `Location` `{ sale, refund }`; `200` se il `timestampId` del reso c'è già |
| `POST …/sales/{saleId}/cancellation` | `sales:write` | `If-Match` obbligatorio; `201` + `Location`; `200` se era già annullata |
| `DELETE …/sales/{saleId}?nonFiscal=include` | `sales:delete` | `If-Match` obbligatorio; `204`; solo vendite non fiscali |

**Fattura sempre fiscale (passo VS7, regola dell'utente del 2026-11-30).** La creazione dal backoffice con `receiptType: 'invoice'` e `nonFiscal: true` è `422 VALIDATION_ERROR` con `details: [{ "field": "nonFiscal", "issue": "invoiceMustBeFiscal" }]`, con o senza modalità UM. Dal negozio la vendita si salva con l'anomalia `nonFiscalInvoice` (`source: sale`) e `invoice: null`: nessun numero, documento o invio. Nessuna vendita non fiscale entra mai in una fattura differita TD24.

**Modalità UM (passo ST5a).** Le scritture del backoffice con `?nonFiscal=include` e la creazione con `nonFiscal: true` richiedono la modalità UM attiva sulla sessione (`PUT /v1/me/stats-um`): senza, `403 UM_REQUIRED`, prima di `If-Match` e senza scrivere nulla. Una creazione con il `timestampId` di una vendita non fiscale esistente, senza la modalità, risponde `409 CONFLICT` `timestampId`/`deleted` (come la chiave di un preventivo eliminato) e non scrive nulla. Senza la modalità il registro delle attività nasconde le voci `sale.*` delle vendite non fiscali (marcate `metadata.nonFiscal: true` dalla scrittura; le voci precedenti al passo non hanno il marcatore), e il rifiuto dell'eliminazione di un contatto nomina le sole vendite fiscali (`sales` senza id se lo nominano solo vendite non fiscali). La chiave di negozio e le API pubbliche non cambiano.

- **Permessi.** `sales:write` e `sales:delete` vengono dal flag `documents.w` della matrice dell'utente (`documents.r` dà `sales:read`): **PSA, D, SA, CA, PA** hanno `sales:write` nel proprio tetto, **solo PSA, D, SA** hanno `sales:delete` (un CA o un PA con `documents.w` non elimina). `sales:write` non implica `sales:read`.
- **Corpo della creazione.** Come il negozio (`doc/Store-API.md` §4.11), più `companyId` e `placeId` (obbligatori) e `timestampId` facoltativo (se manca il server lo genera `bo-<id>`); **mai** `operatorId` (`422` `operatorId`/`unknown`, vale anche per rettifica, reso e annullo): l'operatore è l'**utente autenticato** (`userId` della vendita e dei movimenti, attore `user` nel registro attività). Azienda e punto vendita sono **verificati** nel gruppo e nel perimetro dell'utente: punto vendita inesistente, di un altro gruppo, nel cestino, fuori dal perimetro (CA: solo le sue aziende; PA: solo i suoi punti vendita) o non dell'azienda indicata ⇒ **la stessa** risposta `422` `placeId`/`incorrect` (nessun modo di distinguere i casi).
- **Perimetro sulle vendite esistenti.** Come la lettura V1: un CA scrive solo sulle vendite delle proprie aziende, un PA su quelle dei propri punti vendita; vendita inesistente, di un altro gruppo, fuori perimetro, conto madre `partitioned` o **non fiscale senza `?nonFiscal=include`** ⇒ `404` (identico). `nonFiscal` (`exclude` predefinito, `include`) è accettato da rettifica, reso, annullo ed eliminazione.
- **`If-Match`.** La versione si legge da `version` del **dettaglio V1** (`GET …/sales/{saleId}`, nuovo campo: la tag forte, da mandare tra virgolette) e dall'`ETag` di ogni risposta di scrittura. Header assente ⇒ `422` `If-Match`/`required` (la convenzione di tutte le scritture del progetto, non `428`); non una tag forte nostra ⇒ `422` `If-Match`/`format`; versione diversa da quella della vendita ⇒ `412 PRECONDITION_FAILED`.
- **Differenze dal negozio: il backoffice può essere rifiutato** con `409 CONFLICT` e `details`: `fiscalState`/`canceled` (reso o rettifica di una vendita annullata), `products`/`refundExceeds` (quantità oltre il residuo), `unpaidSaleIds.<posizione>`/`invalid` e `unpaidSaleIds`/`race` (vendite che la fattura riepilogativa non può raccogliere, passo VS5), `status`/`invoiced` (cambio di cliente o di carta su una vendita in una fattura), `nonFiscal`/`fiscal` e `status`/`invoiced` (eliminazione di una vendita fiscale o fatturata), `refund`/`refundsLimit`, `timestampId`/`deleted` (la chiave di un preventivo eliminato). Il reso di una posizione o di un prodotto che non esistono resta `422`. Annullo ripetuto: `200`.
- **Credito delle carte avanzate (revisione di sicurezza).** Un utente che con la vendita **muove credito** — una ricarica (`000-r-*`) > 0, il credito usato (`payments.fidelityCredit`) cambiato in una rettifica, o una carta avanzata cambiata, e anche un **annullo** o un **reso** che cambia il credito (credito usato restituito, ricarica stornata) — deve avere **anche `fidelity:update`** (flag `fidelity.w`): altrimenti `403 FORBIDDEN` e nessuna scrittura (nella transazione). Una ricarica non coperta dai pagamenti è per il backoffice `409` `payments`/`refillNotCovered` ( il negozio la registra solo come anomalia). Il credito aggiunto da un utente fa scattare lo stesso avviso `store.creditAlert` del negozio (stesse soglie `STORE_CREDIT_ALERT_PER_OPERATION` e `…_PER_DAY`, contatore del giorno per utente), con l'**utente** come attore e la carta come risorsa. Un annullo o un reso che toccano solo i punti (o nessuna carta) non richiedono `fidelity:update`; il credito usato non torna con un reso, che quindi non lo richiede se non storna ricariche.
- **Conto madre.** `receiptType: 'partitioned'` nella creazione dal backoffice è `422` (`receiptType`/`enum`): lo scrive solo il negozio.
- **Attore degli effetti.** I movimenti di magazzino e delle carte (`userId`) sono sempre dell'**utente autenticato**; `userId` della vendita resta quello del cassiere (alla creazione dal backoffice, l'utente stesso).
- **Eliminazione.** Solo `sType === true`, senza numero fiscale e non fatturata (altrimenti `409`), con storno completo di magazzino e fidelity e lapide della chiave nella stessa transazione.
- **Registro attività.** `sale.created|amended|refunded|canceled|deleted` con l'utente come attore.
- **Dettaglio V1.** Il dettaglio della lettura V1 ha ora anche `version` (tag forte per `If-Match`), invariato l'`ETag` debole della risposta.

**API pubbliche** (`/public/v1/sales`, `/public/v1/sales/{saleId}`, permesso pubblico `sales:read`, sola lettura; documento per gli integratori: `doc/Public-API.md`):
- Elenco a cursore (`limit` 1–50, 20; dal più recente) con gli stessi filtri e le stesse regole di periodo di V1 (`from` e `to` obbligatori se non c'è `contactId`, intervallo al più 1 anno, `to` oltre `from`); in più `receiptType` accetta `partitioned` e `partitioned` (`include` predefinito, `exclude`) decide se i conti madre dei tavoli divisi sono elencati (`receiptType=partitioned` con `partitioned=exclude` è `422`). **Nessun** `nonFiscal`, `unpaid`, `invoiced` né filtro incrementale (`422`).
- **Mai** le vendite non fiscali (documento per gli integratori: nessuna menzione). I conti madre `partitioned` **sì** (con `receiptType: 'partitioned'`): non sono scontrini, portano i prodotti del tavolo diviso; gli scontrini delle parti portano una riga segnaposto "Pasto completo".
- **Restrizioni della chiave** (aziende e punti vendita) applicate come perimetro, per elenco e dettaglio (a differenza di contatti e carte, che sono del gruppo intero): le vendite fuori sono come inesistenti; una chiave le cui restrizioni non corrispondono a nessun punto vendita attivo del gruppo riceve `404`.
- **Importi in centesimi interi** (arrotondati dopo aver tolto il rumore binario: `1.005` ⇒ `101`, `0.1 + 0.2` ⇒ `30`); del cliente solo `customerId`; mai operatore, codice carta, codice lotteria, note, consegna/prenotazione/hotel/appuntamento/tavolo, dispositivo (nemmeno il nome della cassa), `serverCheck`, anomalie, `floodCloud`, costi.
- Budget e quote come le altre API pubbliche (limite al minuto e quota giornaliera della chiave e dell'attività; nessun limite di scrittura, non ce ne sono).

## Ordini pubblici (`/public/v1`, passo OP3, D-39)

Documento per gli integratori: `doc/Public-API.md` "Ordini". Progetto: `doc/Tasks.md` §9-duovicies. Tutte le route hanno `auth: { kind: 'apiKey', group: true }` e `Cache-Control: no-store`.

| Route | Permesso | Corpo / query | Risposta |
|---|---|---|---|
| `GET /public/v1/places/{placeId}/ordering` | `places:read` | — | `200`; `404` fuori dalle restrizioni |
| `POST /public/v1/orders` | `orders:write` | ordine, al più 128 KB, `Idempotency-Key` | `201`, `Location` |
| `GET /public/v1/orders/{orderId}` | `orders:read` | — | `200`; `404` |
| `GET /public/v1/orders` | `orders:read` | `limit` 1–50 (20), `cursor`, `placeId`, `type`, `status`, `reference`, `updatedSince` | `200` pagina, per `updateDate` e `_id` crescenti |
| `POST /public/v1/orders/{orderId}/cancellation` | `orders:write` | `{ reason? }`, al più 4 KB, anche senza corpo | `200` ordine; `409` `status` / `notCancelable` |

Inoltre `GET /public/v1/products` e `GET /public/v1/categories` accettano `onlineOrders=true` (`integrations.floodOrders`; per i prodotti anche l'esclusione di quelli componibili).

- **Perimetro.** Solo gli ordini con `floodCloud.apiKeyId` uguale alla chiave **e** punto vendita nelle sue restrizioni attuali: il resto è `404`.
- **Ordine dei controlli alla creazione.** (1) forma del corpo; (2) struttura, punto vendita, tavolo, date, orari, listino e minimo, tutti insieme in un `422`; (3) `409` `placeId` / `notAccepting` o `placeOffline`; (4) prodotti e modificatori, `422`; (5) indici disponibili, altrimenti `503`; (6) `reference` già usata, `409` `taken`, senza consumare i limiti; (7) limiti del punto vendita, `429`; (8) scrittura, di nuovo `409` `taken` se un invio parallelo è arrivato prima.
- **Servizi attivi.** Consegna: funzione `delivery` del gruppo, `deliveryTakeAway.status` e `.delivery`. Asporto: funzione `delivery` e `deliveryTakeAway.status`. Tavolo: funzione `rooms` e `selfOrdering.status`.
- **`accepting`** = punto vendita operativo, chiave di negozio attiva e posizione degli eventi confermata almeno una volta. **`online`** = server visto negli ultimi 150 secondi. `placeOffline` scatta oltre i 5 minuti, per i tavoli e per gli ordini da preparare entro 60 minuti.
- **Orari** (solo consegna e asporto): `delivery.time` se configurato, altrimenti `openingTime`; senza nessuno dei due, nessun vincolo. Una fascia che supera la mezzanotte si legge fino a mezzanotte, come nel calendario: le ore dopo vanno configurate nel giorno successivo.
- **`priceMismatch`.** Il prezzo atteso è la regola del listino in vigore adesso nel fuso del punto vendita: prima quelle con fascia oraria, poi con giorni, poi con periodo, poi la quantità minima più alta. Un modificatore con `pricePercentagePlus` vale quella percentuale del prodotto. Non rifiuta mai.
- **Limiti.** `public-orders-write:key` (`RATE_LIMIT_PUBLIC_ORDERS_WRITE_PER_KEY`, 120 al minuto per chiave, creazioni e annulli) e `public-orders:place` (`RATE_LIMIT_PUBLIC_ORDERS_PER_PLACE`, 60 creazioni al minuto per punto vendita, tutte le chiavi insieme). Prima di quest'ultimo si consuma `public-orders:key-place` (`RATE_LIMIT_PUBLIC_ORDERS_PER_KEY_PLACE`, 30 al minuto per chiave in un punto vendita): un solo integratore non può bloccare il locale agli altri. Al più 500 prodotti e modificatori diversi per ordine.
- **Ripetizione con la stessa `Idempotency-Key`.** Nel database common si conserva **solo l'id** dell'ordine, mai la risposta (contiene dati personali): la ripetizione rilegge l'ordine con il perimetro **attuale** della chiave (`404` se non vi rientra più).
- **Annullo senza `orders:read`:** la risposta ha solo `id`, `status`, `canceledBy`, `updatedAt`.
- **Registro attività:** nessuna voce per ordine. Nei log mai cliente, note o `reference`.

## Cestino (passo 9-ter/2)

Azioni sulla pagina "Cestino". **Non hanno `If-Match`**: le selezioni vengono da elenchi senza versioni; ogni elemento passa dalla **stessa logica** della route singola (perimetro, anti-escalation, controlli `409`, effetti e eventi) e la scrittura controlla atomicamente lo stato, quindi un elemento ripristinato nel frattempo non è mai eliminato. Un elemento che fallisce non ferma gli altri. Gli elenchi (`GET …/companies|places|users` con `trashed=true`, `GET /v1/groups?trashed=true`) hanno in ogni elemento `trashedAt` (ISO 8601, `null` se il legacy ha cestinato l'elemento o la data manca; solo informativa, anche in aziende, punti vendita, utenti e gruppi singoli).

**Risposta comune (`200`):** `{ "data": { "results": [ { "id": "…", "outcome": "restored" | "deleted" | "skipped", "issue"?: "notFound" | "notTrashed" | "referenced" | "taken" | "forbidden" } ] } }`. I risultati seguono l'ordine della richiesta (id duplicati tolti); `issue` c'è solo se `skipped`. Un id fuori perimetro o di un altro gruppo è `notFound` (mai rivelare l'esistenza). `notTrashed`: non è nel cestino, è già stato ripristinato o è cambiato nel frattempo (anche un `409` o `412` della route singola per lo stesso motivo). Qualunque altro conflitto (per esempio un documento con un blocco malformato) **non** è un esito dell'elemento: la chiamata risponde con l'errore (`409`/`500`) e l'evento riepilogativo ha esito `failure` con i conteggi fino a quel punto. `referenced`: azienda con punti vendita, punto vendita con utenti, prodotto usato da distinte, menu, modificatori, servizi di un utente, preferiti o promozioni (vedi "Catalogo: prodotti"), contatto ancora citato (vedi "Contatti e gruppi di contatti"), dealer con gruppi; `taken`: la P.IVA di un'azienda da ripristinare è ora di un'altra azienda; `forbidden`: utente che il chiamante vede ma non gestisce.

### POST /v1/groups/{groupId}/trash/{kind}/restore
- **`kind`:** `companies`, `places`, `users`, `products`, `contacts` o `images` (altro: `422` su `kind`). Per `images` (libreria immagini del gruppo, vedi "Media"): il ripristino richiede `products:update` oppure `companies:update`, l'eliminazione `media:delete`, lo svuotamento solo il PSA; CA e PA gestiscono solo le immagini delle proprie aziende (le condivise sono `notFound`). Per `products`: perimetro di CA e PA come per la route singola (un prodotto non interamente loro è `forbidden`, uno che non raggiungono `notFound`). Per `contacts` (passo K1, scheda Contatti): i contatti sono del gruppo, nessun perimetro.
- **Autenticazione e permesso:** Bearer backoffice, `companies:trash`, `places:trash`, `users:trash`, (per `products`) `products:update` o (per `contacts`) `contacts:write`, (per `images`) `products:update`/`companies:update` secondo `kind` (`403` altrimenti, prima della validazione del corpo); gruppo verificato (`404` se fuori perimetro)
- **Body:** `{ "ids": [ … ] }`: da 1 a 100 ObjectId esadecimali, nessuna altra chiave
- **Risposta:** `200`, risposta comune con `outcome: "restored"`. Evento per chiamata `trash.bulkRestored`.
- **Errori:** comuni; `403`; `404`; `422` (corpo o `kind`); `429` (una chiamata, una richiesta)

### POST /v1/groups/{groupId}/trash/{kind}/delete
- Come sopra, permesso `companies:delete`, `places:delete`, `users:delete`, (per `products`) `products:update` o (per `contacts`) `contacts:write`; elimina definitivamente dal cestino, con gli effetti dell'eliminazione singola (per `contacts` anche il controllo dei riferimenti, con la ricerca nelle collection del legacy: se supera il limite di tempo la chiamata risponde `503`). `outcome: "deleted"`. Evento per chiamata `trash.bulkDeleted`.

### POST /v1/groups/{groupId}/trash/{kind}/empty
- **Autenticazione e permesso:** Bearer backoffice, **solo PSA**: `trash:empty` (il PSA ha sempre tutti i permessi di eliminazione)
- **Body:** facoltativo: assente, `{}` oppure `{ "after": "<id esadecimale di 24 caratteri>" }`; altre chiavi: `422` `unknown`, `after` malformato: `422` `format`
- **Risposta:** `200` con `{ data: { results, remaining, next } }`: elimina al massimo **200** elementi in cestino del genere nel gruppo con `_id` maggiore di `after` (se dato), in ordine di `_id`. `remaining` è quanti ne restano in cestino dopo la chiamata (tutti, a prescindere da `after`); `next` è l'`_id` dell'ultimo elemento elaborato quando la chiamata ne ha elaborati 200 (può essercene altri oltre), altrimenti `null`. Il cliente ripete la chiamata con `after = next` finché `next !== null`: gli elementi che non si possono eliminare sono superati, non riesaminati. Evento per chiamata `trash.emptied`.
- **Errori:** comuni; `403`; `404`; `422`; `429`

### POST /v1/trash/groups/restore
- **Autenticazione e permesso:** Bearer backoffice, `groups:trash`; solo **PSA**
- **Body:** `{ "ids": [ … ] }` (1–100). Non esistono eliminazione né svuotamento dei gruppi.
- **Risposta:** `200`, risposta comune con `outcome: "restored"`; un gruppo inesistente è `notFound`, uno non in cestino `notTrashed`. Evento per chiamata `trash.bulkRestored` (senza gruppo) e per gruppo `group.restored`.
- **Errori:** comuni; `403`; `422`; `429`

## Listino, personalizzazioni e attivazioni (`/v1`, passo 9-ter/4)

Strumento con cui Flood sa quali licenze sono state attivate ogni mese e quanto deve pagare ogni dealer. Importi sempre in **centesimi di euro, IVA esclusa**. Il **mese della fattura** `I` (anno `Y`) ha due fatture per dealer: (1) le **attivazioni** dei punti vendita attivati nel mese prima di `I` (mese di `places.insertDate` in `Europe/Rome`; il mese di attivazione non si paga: ogni punto vendita paga il canone mensile per `12 − mese di attivazione` mesi, maggio 7, dicembre 0); (2) la **rata dei rinnovi**: un dodicesimo del canone annuo del parco al 31 dicembre `Y−1`, cioè la somma dei canoni mensili dei punti vendita attivati fino ad allora. Un mese **chiuso** si serve dalle chiusure e non cambia più; uno aperto si calcola al momento (la base dei rinnovi è viva finché il PSA non la congela). Tutte le risposte hanno l'envelope `{ data }`; nessuna route è su `/public/v1` né aperta alla chiave di negozio. Errori comuni: `401`, `403`, `429`, `503` (lettura oltre il limite di tempo).

Permessi: `activations:read` (PSA e D; un D vede solo i propri dati: un `dealerId` diverso dal suo, o `none`, dà `403`) e `activations:manage` (solo PSA). Rate limit: scritture `RATE_LIMIT_ACTIVATIONS_ADMIN_PER_USER` (30/min), CSV `RATE_LIMIT_ACTIVATIONS_EXPORT_PER_USER` (5/min), oltre al limite generale.

### GET /v1/settings/price-list e PUT /v1/settings/price-list
- **Permesso:** `activations:manage`.
- **GET:** `200` `{ "data": { "plans": { "basic": 2000, … }, "services": { "extraDesk": 500, "kiosk": 1500, "api": 500, "tobaccos": 1300, "reservationWidget": 1000, "floodPay": 1500, "arubaEInvoicing": 0, "reserveWithGoogle": 0, "bizerba": 0, "fliteAccount": 1000 } } }` con `ETag` forte. Senza listino salvato risponde il default. `fliteAccount` è il canone **mensile di un account fLite** (default 1000 centesimi = 10,00 €), personalizzabile per dealer come le altre voci.
- **PUT:** `If-Match` obbligatorio; corpo = la lista intera (`plans` con al più 30 chiavi `^[A-Za-z0-9_-]{1,30}$`, `services` con **tutte e dieci** le chiavi (`fliteAccount` compresa: **novità**, un client che mandava nove chiavi riceve `422` sul campo `services.fliteAccount`), ogni importo intero 0–10 000 000; nient'altro). Risponde `200` come il GET con il nuovo `ETag`. Evento `priceList.updated`.
- **Errori:** `422` con campi `plans.<chiave>`, `services.<chiave>` o `If-Match`; `412` se la lista è cambiata dopo la lettura.

### GET /v1/settings/security-policy e PUT /v1/settings/security-policy
- **Permesso:** `securityPolicy:manage`, **solo PSA** (nel solo tetto del PSA: D, SA, CA, PA, chiave di negozio e API pubbliche non hanno la route o ricevono `403`); anonimo `401`.
- **Scopo:** decide che cosa succede (1) a una richiesta fatta con le credenziali di un utente che non sembra venire da un browser (`nonBrowserRequests`) e (2) alle richieste di un utente oltre i limiti orario e giornaliero di `/v1` (`sustainedLimits`).
- **GET:** `200` con `ETag` forte:
  ```json
  { "data": {
    "nonBrowserRequests": "report",
    "sustainedLimits": "report",
    "mcpTokens": "disabled",
    "sources": { "nonBrowserRequests": "default", "sustainedLimits": "default", "mcpTokens": "default" },
    "limits": { "perMinute": 300, "perHour": 2000, "perDay": 10000 }
  } }
  ```
  `nonBrowserRequests`: `report` (solo segnalazione, predefinito) o `block`. Con `SECURITY_POLICY_FORCE_REPORT=on` i primi due campi valgono `report` con fonte `forced`, qualunque cosa sia salvata (via d'uscita d'emergenza: il `PUT` resta possibile ma senza effetto finché è `on`). `sustainedLimits`: `report` o `enforce`; **predefinito** `RATE_LIMIT_API_SUSTAINED_MODE` (`report` se la variabile manca). `mcpTokens` (passi ST11–ST13, etichetta «Accesso MCP»): `enabled` o `disabled`, **predefinito `disabled`**; acceso, un utente **SA** può creare token personali (`POST /v1/me/mcp-tokens`) e collegare Claude con OAuth 2.1 (`POST /v1/oauth/consent/{request}`) e usarli sul server MCP (`/mcp`); spento, la creazione e il consenso sono `403 FEATURE_DISABLED`, la registrazione e l'autorizzazione OAuth non scrivono nulla e ogni uso di `/mcp` è `401`, ma i token e i collegamenti già emessi **non si revocano** (riprendono se si riaccende). Non è toccato da `SECURITY_POLICY_FORCE_REPORT` (è un consenso, non un blocco). Per `mcpTokens` `sources` vale `database` (salvato) o `default`. `sources` dice, per ogni campo, se il valore **effettivo** è stato salvato (`database`), è il predefinito del server (`default`) o è forzato a `report` dall'ambiente (`forced`); un valore salvato prevale sempre sulla variabile. `limits` sono le **soglie in vigore, in sola lettura**: vengono dalle variabili d'ambiente (`RATE_LIMIT_API_PER_USER`, `_HOUR`, `_DAY`) e **non sono modificabili dal backoffice** in questo passo. Il GET legge sempre il database (non la copia in memoria).
- **PUT:** `If-Match` obbligatorio; corpo `{ "nonBrowserRequests"?: "report" | "block", "sustainedLimits"?: "report" | "enforce", "mcpTokens"?: "enabled" | "disabled" }`, **almeno un campo**; un campo non inviato resta com'è (salvato o predefinito); nient'altro è accettato. Risponde `200` come il GET con il nuovo `ETag`. Evento di sicurezza `settings.securityPolicyUpdated` (prima e dopo dei valori in vigore; azione di allerta). Un PUT senza variazioni non scrive né registra.
- **Blocco solo da un browser riconosciuto:** impostare `nonBrowserRequests: "block"` con una richiesta che **essa stessa** non sembra venire da un browser è `409 CONFLICT` con `details: [{ "field": "nonBrowserRequests", "issue": "browserRequired" }]`: chi accende il blocco ha la prova che il proprio backoffice lo supera. Riportare a `report` non ha questo vincolo. **Con `REQUEST_ORIGIN_SIGNAL=off` il blocco non si può accendere** (stesso `409`): un blocco non verificabile non si attiva.
- **Propagazione:** l'istanza del server che serve il PUT aggiorna subito la propria copia; le altre istanze entro **30 secondi** (scadenza della copia in memoria). Spegnere `mcpTokens` ha quindi effetto sulle altre istanze fino a 30 secondi dopo. Se la lettura del database fallisce si usa l'ultimo valore noto e, in mancanza (avvio a freddo con il database giù), il predefinito del server: `report` per `nonBrowserRequests` e `RATE_LIMIT_API_SUSTAINED_MODE` per `sustainedLimits` (mai un blocco delle richieste non da browser per un guasto) e `disabled` per `mcpTokens`: l'errore è registrato.
- **Errori:** `403`, `412` (versione cambiata), `409` come sopra, `422` (`If-Match`, campi, nessun campo).
- **Eventi:** `settings.securityPolicyUpdated` (allerta). Un login rifiutato dal blocco è registrato ogni volta (un refresh al più 10 volte all'ora per utente) come `auth.loginFailed` / `auth.refreshFailed` con `reason: browserRequired` (fuori dal tetto di una volta al giorno di `request.nonBrowser`).

#### Il blocco delle richieste non da browser (`nonBrowserRequests: "block"`)
Si applica alla stessa regola del segnale `request.nonBrowser` (vedi sopra): una richiesta classificata come non da browser riceve `403` con `error.code` **`BROWSER_REQUIRED`** (messaggio fisso `A browser is required`, nessun dettaglio), oltre all'evento (metadato `outcome: blocked`, esito `denied`).
- **Route `user` di `/v1`:** rifiuto prima del corpo e del controller.
- **`POST /v1/auth/login`:** **`403 BROWSER_REQUIRED` al login significa «credenziali valide»**. Dopo la verifica **riuscita** delle credenziali e dello stato dell'account, **senza creare la sessione né emettere token** e senza azzerare il contatore dei tentativi falliti (nessun effetto collaterale, nessun `auth.loginSucceeded`). Un login fallito risponde come sempre.
- **`POST /v1/auth/refresh`:** rifiuto **senza ruotare né consumare** il refresh token: il browser che lo possiede continua a usarlo e non scatta il rilevamento del riuso.
- **Mai bloccati** (solo segnalati): gli utenti **PSA** (è il PSA che può spegnere il blocco; i **D** sono bloccati come gli altri), le route esentate dai limiti orario e giornaliero (`POST /v1/auth/logout`, `logout-all`, `PUT /v1/me/password`, `PUT /v1/me/pin`, `DELETE /v1/me/sessions/{sessionId}`). **Mai valutati**: chiave di negozio, API pubbliche, scambio del codice di attivazione, le altre route anonime.
- **Emergenza:** `SECURITY_POLICY_FORCE_REPORT=on` forza **entrambe** le impostazioni a sola segnalazione qualunque sia il database; `REQUEST_ORIGIN_SIGNAL=off` disattiva segnale e blocco. Vie d'uscita se il blocco chiudesse fuori gli utenti: riavviare con una delle due.
- È un controllo **falsificabile**: uno script può mandare le stesse intestazioni di un browser; ferma l'uso ingenuo, non è una barriera.

### GET /v1/dealers/{dealerId}/price-overrides e PUT …
- **Permesso:** `activations:manage`. Prezzi che il dealer paga al posto di quelli del listino, chiave per chiave.
- **GET:** `200` `{ "data": { "overrides": { "plans"?: {…}, "services"?: {…} }, "effective": { "plans": {…}, "services": {…} } } }` con `ETag`; `404` se il dealer non esiste.
- **PUT:** `If-Match` obbligatorio; corpo `{ "plans"?: {…}, "services"?: {…} }` (sostituzione completa; `{}` toglie tutto; `services` solo le dieci chiavi note, `fliteAccount` compresa). Risponde come il GET con il nuovo `ETag`. Evento `dealer.priceOverridesUpdated`. Errori: `404`, `412`, `422`.

### Account Aruba della fatturazione elettronica: `/v1/dealers/{dealerId}/integrations/aruba` e `/v1/settings/integrations/aruba`
Le credenziali con cui si accede ad Aruba per inviare le fatture elettroniche. Sei route, due account: quello **del dealer** (`aruba__<dealerId>`: invia solo le fatture delle aziende che hanno quell'hub) e quello **della piattaforma Flood** (`aruba`). Il backend **scrive** la password cifrata e **non la restituisce mai**: la legge solo il servizio di invio.
- **Permesso:** `eInvoicingAccounts:manage`, **solo PSA** (nel solo tetto del PSA, sul modulo `groups` in scrittura come `securityPolicy:manage`): D, SA, CA, PA ricevono `403`, anonimo `401`; non sono aperte né alla chiave di negozio né alle API pubbliche.
- **GET:** `200` con `ETag` forte (anche se l'account non esiste). Dealer inesistente: `404`.
  ```json
  { "data": { "hub": "aruba__665f1c2e9b1d4a0012ab34d1", "configured": true, "enabled": true, "username": "ditta.rossi", "passwordSet": true, "maxPerHour": 55, "maxPerYear": 10000, "updatedAt": "2026-11-27T10:00:00.000Z" } }
  { "data": { "hub": "aruba", "configured": false } }
  ```
- **PUT:** `If-Match` obbligatorio (`422` se manca o non è un `ETag` forte nostro, `412` se non è più la versione corrente); limite `userCredentialsPerUser` (come le route che trattano credenziali); corpo al massimo 4 kB. Corpo, **nient'altro è accettato** (proprietà sconosciute: `422`):
  ```json
  { "enabled": true, "username": "ditta.rossi", "password": "…", "maxPerHour": 55, "maxPerYear": 10000 }
  ```
  `username`: 1–100 caratteri ASCII stampabili, **senza spazi**; `password` (facoltativa): 1–256 caratteri senza caratteri di controllo, mai tagliata né normalizzata; **obbligatoria** finché l'account non esiste (`422` `password` `required`), se manca resta quella già salvata (si può cambiare l'username senza reinserirla); `maxPerHour` intero 1–1000 (invii all'ora dell'account, oggi 55 per tutti); `maxPerYear` intero 1–100 000 000 oppure `null` (nessun tetto annuale; oggi 10 000, Tier 0). Risponde `200` come il GET con il nuovo `ETag`. Un salvataggio identico e senza nuova password non scrive né registra.
  - **Username univoco** tra tutti gli account (dealer e piattaforma): se è già di un altro account `409 CONFLICT` con `details: [{ "field": "username", "issue": "taken" }]` (un account può tenere il proprio). Il confronto **ignora le maiuscole** (`Mario` e `mario` sono lo stesso nome); lo username si salva come digitato.
  - **Senza chiave pubblica di cifratura** sul server (`CREDENTIALS_PUBLIC_KEY`) il PUT risponde `503 SERVICE_UNAVAILABLE`; GET e DELETE funzionano.
- **DELETE:** `If-Match` obbligatorio; `204` senza corpo, toglie l'account (le aziende non sono toccate). `404` se il dealer non esiste o non c'è nulla di salvato (un valore salvato danneggiato, che il GET mostra come non configurato, si può invece togliere con la versione di «nessun account»), `412` se la versione non è più la corrente.
- **Versione (`ETag`):** HMAC-SHA256 con `VERSION_HMAC_KEY` di `hub`, `enabled`, `username`, `maxPerHour`, `maxPerYear`, `updatedAt` e dell'IV della password cifrata: cambiare la password cambia la versione, il testo cifrato non esce mai dal server.
- **Mai** nelle risposte, nel registro attività, nei log o negli errori: la password, il testo cifrato, il tag, la chiave. Le credenziali non si accettano nella query string.
- **Eventi** (categoria `data`, esito `success`; risorsa `dealer` con l'id del dealer, o `integrations` / `INTEGRATIONS` per la piattaforma): `dealer.eInvoicingAccountSaved` e `platform.eInvoicingAccountSaved` con i soli **nomi** dei campi cambiati (`fields`, per esempio `enabled,username`; elenco vuoto se è cambiata solo la password) e `passwordChanged` (booleano); `dealer.eInvoicingAccountRemoved` e `platform.eInvoicingAccountRemoved` senza metadati. Mai valori.
- **Errori:** `401`, `403`, `404`, `409` (username), `412`, `422` (`If-Match`, campi, `password` obbligatoria), `503` (senza chiave).

### GET /v1/activations?month=AAAA-MM[&dealerId=<id>|none]
- **Permesso:** `activations:read`. `month` è il mese della fattura (anni 2020–2100); `dealerId` restringe a un dealer (`none` = gruppi senza rivenditore, solo PSA; `404` se il dealer non esiste, `403` per un D che ne chiede un altro).
- **Risposta:** `200`
```json
{
  "data": [
    {
      "dealer": { "id": "665f1c2e9b1d4a0012ab34d1", "name": "Dealer Nord Srl" },
      "status": "open",
      "activations": { "activityMonth": "2026-05", "places": 3, "monthlyCents": 8000, "amountCents": 56000, "projection12Cents": 96000, "flite": { "accounts": 1, "monthlyCents": 1000, "amountCents": 7000 } },
      "renewals": { "year": 2026, "places": 2, "annualCents": 60000, "instalmentCents": 5000, "frozen": false, "flite": { "accounts": 1, "annualCents": 12000, "instalmentCents": 1000 } },
      "totalCents": 61000,
      "anomalies": 3
    }
  ],
  "month": "2026-06", "activityMonth": "2026-05", "status": "open",
  "totals": { "activations": { "places": 3, "monthlyCents": 8000, "amountCents": 56000, "projection12Cents": 96000, "flite": { "accounts": 1, "monthlyCents": 1000, "amountCents": 7000 } }, "renewals": { "places": 2, "annualCents": 60000, "instalmentCents": 5000, "flite": { "accounts": 1, "annualCents": 12000, "instalmentCents": 1000 } }, "totalCents": 61000, "anomalies": 3 },
  "renewalBase": { "year": 2026, "frozen": false }
}
```
Le righe (`data`) sono ordinate per nome del dealer; `dealer.id` è `null` per i gruppi senza rivenditore ("Senza rivenditore", solo PSA). Il PSA vede i dealer che hanno qualcosa (o quello richiesto); un D sempre la propria riga, anche a zeri. `projection12Cents` = canone mensile × 12 delle nuove attivazioni. `anomalies`: punti vendita esclusi perché l'azienda manca, è di un altro gruppo o è nel cestino. Contano (con segnalazione) punti vendita scaduti, gruppi sospesi e aziende disattivate; non contano gruppi demo o nel cestino, aziende e punti vendita nel cestino.
- **Errori:** `422` (formato del mese, parametri sconosciuti), `403`, `404`.

### GET /v1/activations/stats[?dealerId=<id>|none]
- **Permesso:** `activations:read` (PSA e D). Stesso perimetro del riepilogo: il PSA vede tutto o il dealer chiesto (`none` = gruppi senza rivenditore; `404` se il dealer non esiste), un D solo i propri gruppi (`dealerId` di un altro o `none` → `403`). Parametri sconosciuti o `dealerId` malformato: `422`. Nessun parametro di periodo: le statistiche fotografano **tutto il parco** (ogni punto vendita che conta, qualunque sia la data di attivazione), calcolate al momento. Legge solo le copie del database common (come il riepilogo), mai i database dei gruppi.
- **Importi:** centesimi interi, **esatti**: sono le voci del motore delle attivazioni coi prezzi effettivi di ogni dealer (listino + personalizzazioni), gli stessi di `/activations` e `/activations/lines` per gli stessi punti vendita (nessuna stima). Contano i gruppi non nel cestino e non demo; un punto vendita con azienda mancante, di un altro gruppo o nel cestino è escluso (`totals.excludedPlaces`).
- **Risposta:** `200`, `{ data }`
```json
{
  "data": {
    "totals": { "groups": 5, "companies": 5, "places": 6, "users": 14, "excludedPlaces": 2, "fliteAccounts": 3, "fliteDemoExcluded": 1 },
    "usersByRole": [{ "role": "CA", "count": 3 }, { "role": "PA", "count": 6 }, { "role": "SA", "count": 5 }],
    "devices": [{ "type": "desk", "count": 4 }, { "type": "cash", "count": 2 }, { "type": "kiosk", "count": 1 }],
    "placesByPlan": [{ "plan": null, "count": 2, "monthlyCents": 0 }, { "plan": "basic", "count": 1, "monthlyCents": 2000 }],
    "feeItems": [{ "key": "plan:enterprice", "quantity": 1, "places": 1, "monthlyCents": 4000 }, { "key": "extraDesk", "quantity": 1, "places": 1, "monthlyCents": 500 }],
    "integrations": [{ "key": "floodPay", "places": 1 }, { "key": "statmanager", "places": 1 }],
    "revenue": {
      "monthlyCents": 14800,
      "annualCents": 177600,
      "byCategory": [
        { "category": "plans", "monthlyCents": 9000 },
        { "category": "devices", "monthlyCents": 2000 },
        { "category": "api", "monthlyCents": 1000 },
        { "category": "modules", "monthlyCents": 2800 },
        { "category": "flite", "monthlyCents": 3000 }
      ]
    },
    "trend": [{ "month": "2024-12", "places": 0, "monthlyCents": 0, "fliteAccounts": 0, "fliteMonthlyCents": 0 }, { "month": "2026-11", "places": 1, "monthlyCents": 0, "fliteAccounts": 0, "fliteMonthlyCents": 0 }, { "month": "2026-12", "places": 1, "monthlyCents": 6000, "fliteAccounts": 1, "fliteMonthlyCents": 1000 }],
    "byDealer": [
      { "dealerId": "665f1c2e9b1d4a0012ab34d1", "dealerName": "Dealer Nord Srl", "groups": 2, "places": 3, "monthlyCents": 9000, "fliteAccounts": 1, "fliteMonthlyCents": 1000 },
      { "dealerId": null, "dealerName": "Senza rivenditore", "groups": 1, "places": 1, "monthlyCents": 0, "fliteAccounts": 0, "fliteMonthlyCents": 0 }
    ],
    "anomalies": [{ "flag": "unpricedPlan", "count": 3 }, { "flag": "activationDateFromId", "count": 1 }, { "flag": "expired", "count": 1 }, { "flag": "groupSuspended", "count": 0 }, { "flag": "companyDisabled", "count": 1 }, { "flag": "fliteDisabled", "count": 0 }, { "flag": "fliteExpired", "count": 0 }],
    "generatedAt": "2026-12-11T10:00:00.000Z"
  }
}
```
(L'esempio abbrevia le liste e il `trend`, che ha sempre 24 punti.)
- **Campi:**
  - `totals`: `groups` (gruppi che contano), `companies` (aziende con almeno un punto vendita che conta), `places`, `users` (utenti dei gruppi del perimetro non nel cestino, **esclusi i PSA**, somma di `usersByRole`), `excludedPlaces`, `fliteAccounts` (account fLite fatturati: **non** sono in `places`) e `fliteDemoExcluded` (account fLite demo, esclusi da ogni cifra). Gli account fLite sono nel perimetro del dealer (`fliteAccounts` del dealer) e, per il PSA, anche quelli senza rivenditore.
  - `usersByRole`: `{ role, count }`, ordinati per ruolo.
  - `devices`: `{ type, count }` per tipo di dispositivo dei punti vendita (come `devices.type`; un tipo non valido è `unknown`; testo troncato a 64 caratteri), dal più numeroso.
  - `placesByPlan`: `{ plan, count, monthlyCents }`; `plan` è `null` per i punti vendita senza piano; `monthlyCents` è il canone **del solo piano** (gli altri servizi sono in `feeItems`).
  - `feeItems`: le voci del canone sommate sui punti vendita (`key` come nei prospetti: `plan:<piano>`, `extraDesk`, `kiosk`, `arubaEInvoicing`, `floodPay`, `reservationWidget`, `reserveWithGoogle`, `tobaccos`, `bizerba`, `api`), con `quantity` totale, `places` che le hanno e `monthlyCents`; dalla più alta per importo. Contiene anche i servizi gratuiti (importo 0).
  - `integrations`: `{ key, places }`, punti vendita con l'integrazione attiva (`status === true`) tra i fornitori delle attivazioni (`floodPay`, `reserveWithGoogle`, `bizerba`, `qodeup`, `googleMaps`, `yellgo`, `leggimenu`, `plateform`, `cooperto`, `tomatoai`, `keenon`, `phlex`) più `statmanager` (attivo a livello di gruppo: vale per ogni suo punto vendita); anche quelle gratuite.
  - `revenue`: `monthlyCents` (somma dei canoni mensili di tutti i punti vendita che contano **e degli account fLite fatturati**), `annualCents` (= × 12), `byCategory` con le cinque categorie `plans` (voci `plan:*`), `devices` (`extraDesk`, `kiosk`), `api`, `modules` (ogni altro servizio) e `flite` (la voce `fliteAccount`, gli account fLite: **nuova**); la somma delle categorie è `monthlyCents`.
  - `trend`: sempre 24 punti `{ month: 'AAAA-MM', places, monthlyCents, fliteAccounts, fliteMonthlyCents }` (`places`/`monthlyCents` sono i soli punti vendita; `fliteAccounts`/`fliteMonthlyCents` gli account fLite creati nel mese, per data `createdAt`), dal più vecchio al mese corrente (a Roma), con zeri per i mesi senza attivazioni; punti vendita attivati nel mese (data di `insertDate`, altrimenti quella dell'`_id`) e loro canone mensile attuale. Le attivazioni più vecchie non compaiono.
  - `byDealer`: `{ dealerId, dealerName, groups, places, monthlyCents, fliteAccounts, fliteMonthlyCents }` (`monthlyCents` comprende gli account fLite, `places` no) per canone decrescente (poi nome), al massimo 100; **solo per il PSA senza `dealerId`**, altrimenti `null`. `dealerId: null` = gruppi senza rivenditore.
  - `anomalies`: `{ flag, count }` per ogni segnalazione dei prospetti (`unpricedPlan`, `activationDateFromId`, `expired`, `groupSuspended`, `companyDisabled`, e per gli account fLite `fliteDisabled`, `fliteExpired`), sempre tutte, anche a zero.
  - `generatedAt`: istante del calcolo (ISO 8601).
  - Le liste `devices`, `placesByPlan`, `feeItems`, `integrations` hanno al massimo 200 voci (le più grandi).
- **Non incluso:** vendite e documenti totali del legacy (non sono nei dati del database common).
- **Errori:** `401`, `403`, `404`, `422`, `503` (lettura oltre il limite di tempo).

### GET /v1/activations/overview[?dealerId=<id>|none]
- **Permesso, perimetro, validazione ed errori:** quelli di `GET /v1/activations/stats` (`activations:read`; il PSA vede tutto o il dealer chiesto, un D solo se stesso: `dealerId` di un altro o `none` → `403`; `404` per un dealer inesistente; `422` per parametri sconosciuti o malformati; `503` oltre il limite di tempo). Per la home del backoffice: attivazioni di questo mese e di quest'anno **confrontate** con lo stesso periodo del mese e dell'anno precedenti. Stesse regole di cosa conta di `stats` (gruppi non nel cestino e non demo, account fLite non demo, punti vendita con azienda mancante, di un altro gruppo o nel cestino esclusi), stesso motore e stessi prezzi effettivi: nessuna stima.
- **Finestra:** dal 1 gennaio dell'anno precedente (Roma) a "adesso" (compreso l'istante). Un'attivazione con data **dopo** l'istante della richiesta non è contata. Il giorno di un'attivazione è quello dell'orologio a muro di Roma, con la stessa data che il motore usa per la riga (`insertDate`, altrimenti quella dell'`_id`; per fLite `createdAt`).
- **Risposta:** `200`, `{ data }`
```json
{
  "data": {
    "generatedAt": "2026-12-12T10:00:00.000Z",
    "today": "2026-12-12",
    "month": {
      "current":        { "places": 1, "fliteAccounts": 1, "total": 2, "monthlyCents": 3000, "fliteMonthlyCents": 1000 },
      "previousToDate": { "places": 1, "fliteAccounts": 1, "total": 2, "monthlyCents": 4000, "fliteMonthlyCents": 1000 },
      "previous":       { "places": 2, "fliteAccounts": 1, "total": 3, "monthlyCents": 6000, "fliteMonthlyCents": 1000 }
    },
    "year": {
      "current":        { "places": 4, "fliteAccounts": 2, "total": 6, "monthlyCents": 11000, "fliteMonthlyCents": 2000 },
      "previousToDate": { "places": 1, "fliteAccounts": 0, "total": 1, "monthlyCents": 2000, "fliteMonthlyCents": 0 },
      "previous":       { "places": 2, "fliteAccounts": 0, "total": 2, "monthlyCents": 4000, "fliteMonthlyCents": 0 }
    },
    "daily":   { "currentMonth": "2026-12", "previousMonth": "2026-11", "points": [ { "day": 1, "current": 0, "previous": 0 }, { "day": 31, "current": null, "previous": null } ] },
    "monthly": { "currentYear": 2026, "previousYear": 2025, "points": [ { "month": 1, "current": { "places": 0, "fliteAccounts": 0, "monthlyCents": 0 }, "previous": { "places": 0, "fliteAccounts": 0, "monthlyCents": 0 } } ] },
    "plans":   [ { "plan": "basic", "places": 3, "monthlyCents": 6000 }, { "plan": null, "places": 1, "monthlyCents": 0 } ],
    "byDealer": [ { "dealerId": "665f1c2e9b1d4a0012ab34d1", "dealerName": "Dealer Nord Srl", "places": 2, "fliteAccounts": 1, "monthlyCents": 6000 } ],
    "latest":  [ { "kind": "place", "activatedAt": "2026-12-03T09:00:00.000Z", "name": "Negozio Centro", "companyName": "Azienda Uno", "groupId": "665f1c2e9b1d4a0012ab34a1", "groupName": "Gruppo Esempio", "dealerName": "Dealer Nord Srl", "plan": "basic", "monthlyCents": 2000 } ]
  }
}
```
(L'esempio abbrevia `daily.points` (da 28 a 31 punti), `monthly.points` (sempre 12) e le liste.)
- **Campi:**
  - `today`: il giorno della richiesta a Roma (`AAAA-MM-GG`).
  - `month` e `year`: ciascuno con `current` (dal 1° del mese, o dell'anno, fino ad adesso), `previous` (tutto il mese, o l'anno, precedente) e `previousToDate` (il precedente fino allo **stesso giorno e alla stessa ora dell'orologio a muro di Roma**, estremo compreso; il confronto è fra le parti dell'orologio, mai una sottrazione di millisecondi, quindi il cambio dell'ora non lo sposta). Se il mese precedente non ha quel giorno (il 31 contro un mese di 30 giorni) `previousToDate` è il mese intero; per il 29 febbraio l'anno precedente si prende fino alla fine del 28 febbraio. Ogni voce è `{ places, fliteAccounts, total (= places + fliteAccounts), monthlyCents (punti vendita e fLite insieme), fliteMonthlyCents (la quota fLite) }`; `previousToDate` è sempre ≤ `previous`.
  - `daily`: i giorni da 1 a max(giorni del mese corrente, giorni del mese precedente); `current` e `previous` contano punti vendita e account fLite attivati quel giorno; `current` è `null` per i giorni dopo oggi e per quelli che il mese non ha, `previous` per quelli che il mese precedente non ha. La somma di `current` è `month.current.total`, quella di `previous` è `month.previous.total`.
  - `monthly`: sempre 12 punti; `current` è `null` per i mesi dopo il corrente; `{ places, fliteAccounts, monthlyCents }` (`monthlyCents` comprende fLite). Le somme sono `year.current.total` e `year.previous.total`. Coincide mese per mese col `trend` di `GET /v1/activations/stats` (che invece conta anche le attivazioni con data futura).
  - `plans`: i punti vendita **attivati quest'anno** per piano (`plan` è `null` senza piano), con `monthlyCents` = canone dell'intera riga; più numerosi per primi, al massimo 20. Gli account fLite non sono qui.
  - `byDealer`: i dealer dell'anno corrente per attivazioni (punti vendita + fLite), poi per canone, al massimo 10; **solo per il PSA senza `dealerId`**, altrimenti `null`. `dealerId: null` = senza rivenditore.
  - `latest`: le 5 attivazioni più recenti della finestra, dalla più recente (a parità di istante, per id decrescente). Per un account fLite (`kind: "flite"`): `name` è il nome del negozio (altrimenti l'email), `groupId` e `groupName` sono `null`.
- **Memoria e costo:** una sola passata del motore, solo contatori e le ultime 5 righe, mai tutte le righe in memoria; gli stessi limiti del motore (200 000 punti vendita, 20 000 gruppi).
- **Errori:** `401`, `403`, `404`, `422`, `429` (rate limit comune ai contatori della home, 60 al minuto per utente), `503`. Non è aperta alla chiave di negozio né a `/public/v1`.

### GET /v1/activations/statements/{dealerId|none}?month=AAAA-MM&section=activations|renewals[&limit&cursor]
- **Permesso:** `activations:read` (un D solo il proprio id). `limit` 1–100 (default 50), `cursor` opaco.
- **Risposta:** `200` `{ "data": [ <riga> ], "page": { "limit": 50, "next": null }, "dealer": { "id", "name" }, "month", "activityMonth", "section", "status", "renewalBase": { "year", "frozen" }, "totals": {…}, "prices": { "plans", "services" } }`. Le righe sono ordinate per nome del gruppo, dell'azienda, del punto vendita e id. `totals` è della **sezione intera** (non della pagina): per le attivazioni `{ places, monthlyCents, amountCents, projection12Cents, anomalies }`; per i rinnovi `{ places, annualCents, instalmentCents, anomalies, amountCents, projection12Cents }` (`amountCents` = rata, `projection12Cents` = canone annuo). `prices` è il listino effettivo applicato (quello salvato nella chiusura per un mese chiuso).
- **Riga:** `{ groupId, groupName, companyId, companyName, placeId, placeName, activatedAt, plan, items: [{ key, quantity, unitCents, amountCents, providers? }], monthlyCents, months, amountCents, projection12Cents, flags, devices?, product, fliteAccount? }`. **Nuovi:** `product` (`cloud` per un punto vendita, `flite` per un account fLite) e, solo per fLite, `fliteAccount: { id, email }`; per una riga fLite `groupId`, `companyId` e `placeId` sono l'id dell'account, `groupName` la sua email, `companyName` il nome dell'azienda e `placeName` il nome del negozio dell'account, `plan` è `null` e `items` ha la sola voce `fliteAccount`. Le `totals` hanno in più `flite` (`{ accounts, monthlyCents, amountCents }` nelle attivazioni, `{ accounts, annualCents, instalmentCents }` nei rinnovi) e i loro `places`/importi **comprendono** gli account fLite. `items`: `plan:<piano>` (sempre; senza prezzo `unitCents: null`, importo 0, flag `unpricedPlan`, mai `NaN`), `extraDesk` (casse oltre la prima), `kiosk`, `arubaEInvoicing`, `floodPay`, `reservationWidget`, `reserveWithGoogle`, `tobaccos`, `bizerba`, `api`; **ogni servizio attivo è una voce, anche a prezzo 0**; un servizio non attivo non ha voce. La voce `api` ha in più `providers`: le integrazioni che la determinano (le chiavi dei fornitori attivi, poi `statmanager` se il gruppo lo ha attivo). Ogni riga ha `devices: { desks, kiosks, handhelds }` (casse totali, la prima inclusa nel piano; kiosk; palmari `handheld`, `palmare`, `room-handheld`, gratuiti; assente nelle righe di chiusure scritte prima). `flags` tra `unpricedPlan`, `activationDateFromId` (senza `insertDate` valida si usa la data dell'`_id`), `expired`, `groupSuspended`, `companyDisabled`. Nei rinnovi `months` è 1 e `amountCents` è la rata (= `monthlyCents`).
- **Errori:** `403`, `404`, `409` (`tooManyLines`: più di 5000 righe per il rivenditore), `422` (parametri, `cursor`/`format`).

### GET /v1/activations/statements/{dealerId|none}.csv?month=AAAA-MM&section=…
Stesse righe in CSV (BOM UTF-8, separatore `;`, CRLF, celle che iniziano come una formula rese testo con un apostrofo). Colonne: Rivenditore, Gruppo, Azienda, Punto vendita, Attivato il, Piano, Dettaglio voci, Canone mensile, Mesi, Importo, Proiezione 12 mesi, Segnalazioni, **Prodotto** (`Flood Cloud` o `fLite`; per fLite Gruppo = email dell'account, Azienda = ragione sociale, Punto vendita = nome del negozio) (importi in euro con la virgola). File `attivazioni_<mese>_<sezione>_<dealerId|none>.csv`. Un solo export alla volta per utente (`429`), tempo massimo come gli altri CSV. Errori come il prospetto.

### GET /v1/activations/statements/{dealerId|none}.xlsx?month=AAAA-MM&section=…
Gemella XLSX del CSV dei prospetti: stesso permesso, stessa lettura, perimetro, tetto di righe (`409 tooManyLines`), rate limit di esportazione e gate «un solo export alla volta per utente» (`429`, il contatore è condiviso con i CSV e gli XLSX delle attivazioni), stessi errori. Un solo foglio, `Prospetto`, con le stesse 13 colonne e le stesse righe del CSV; gli importi (`Canone mensile`, `Importo`, `Proiezione 12 mesi`, in euro) e `Mesi` sono **numeri** veri, il resto testo (date `gg-mm-aaaa` comprese). File `attivazioni_<mese>_<sezione>_<dealerId|none>.xlsx`.

### GET /v1/activations/lines?[from=AAAA-MM&]to=AAAA-MM[&dealerId=<id>|none][&limit&cursor]
Dettaglio di **tutte le attivazioni** di un periodo, con le voci che compongono il prezzo. Sempre **calcolato al momento** coi prezzi effettivi correnti di ogni dealer (vista di analisi, non fattura: le chiusure non c'entrano); stesso motore, stesse regole su chi conta e stesse segnalazioni dei prospetti.
- **Permesso:** `activations:read`. `to` (obbligatorio) e `from` (**facoltativo**) sono **mesi di attivazione** (mese di `insertDate` a Roma), inclusi. Senza `from` si vedono **tutte le attivazioni dall'inizio** fino al mese `to`; un `from` vuoto o malformato è `422` (campo `from`). Se c'è, `from ≤ to`, altrimenti `422` (campo `to`, `minimum`). **Nessun massimo di mesi**: il limite è quello delle righe (5000). Un D è forzato a se stesso (`dealerId` di un altro o `none` → `403`); il PSA vede tutti o il dealer chiesto (`none` incluso, `404` se non esiste). `limit` 1–100 (default 50), `cursor` opaco.
- **Risposta:** `200` `{ "data": [ <riga> ], "page": { "limit", "next" }, "totals": { "places", "monthlyCents", "amountCents", "projection12Cents", "anomalies", "flite": { "accounts", "monthlyCents", "amountCents" } }, "from", "to", "referenceYear" }`, con `referenceYear` = anno corrente (Roma) con cui sono contati i mesi, e `from` = `null` se la richiesta non lo aveva. `totals` è dell'**insieme filtrato intero**, non della pagina. La riga è quella del prospetto più `dealer: { id | null, name }`; `months` (solo in questa vista) vale `12 − mese di attivazione` per un punto vendita attivato **nell'anno corrente** (`referenceYear`; il mese di attivazione non si paga, dicembre dà 0) e **`12`** per uno attivato in un anno precedente (è ormai un rinnovo, anno intero); `amountCents` = canone × `months` e `totals.amountCents` è la somma sull'insieme filtrato intero; `projection12Cents` = canone × 12. Un `to` nel futuro non cambia nulla: un'attivazione di un anno successivo a `referenceYear` (o del suo stesso anno) conta i mesi rimasti del proprio anno. Prospetti, chiusure, basi dei rinnovi e riepilogo non cambiano. Nel CSV la colonna Mesi porta lo stesso valore.
- **Ordine:** data di attivazione decrescente, poi nome del dealer, del gruppo, del punto vendita, id. Al più 5000 righe: oltre, `409` con `details: [{ "field": "lines", "issue": "tooManyLines" }]` (restringere il periodo). Un `cursor` emesso per una richiesta con `from` non vale per una senza `from`, e viceversa: `422` su `cursor`/`format`.
- **Errori:** `401`, `403`, `404`, `422` (mesi, intervallo, parametri sconosciuti, `cursor`/`format`), `409`, `503`.

### GET /v1/activations/lines.csv?[from=…&]to=…[&dealerId=…]
Le stesse righe in CSV, stesse colonne e protezioni di quello dei prospetti (la prima colonna è il dealer di ogni riga), stesso rate limit di esportazione, un solo export alla volta per utente. File `attivazioni-dettaglio_<from>_<to>.csv`, oppure `attivazioni-dettaglio_inizio_<to>.csv` senza `from`. Stessi errori, `409 tooManyLines` oltre 5000 righe.

### GET /v1/activations/lines.xlsx?[from=…&]to=…[&dealerId=…]
Gemella XLSX del CSV del dettaglio: stesse righe, perimetro, errori (`409 tooManyLines` oltre 5000 righe), rate limit e gate «un solo export alla volta per utente» (condiviso con i CSV). Un solo foglio, `Dettaglio`, stesse 13 colonne (la prima è il dealer di ogni riga), importi e `Mesi` numerici. File `attivazioni-dettaglio_<from>_<to>.xlsx`, oppure `attivazioni-dettaglio_inizio_<to>.xlsx` senza `from`.

### PUT/DELETE /v1/activations/renewal-bases/{anno}
- **Permesso:** `activations:manage`; nessun corpo (un corpo non vuoto è `422`); anno 2020–2100.
- **PUT** congela la base dei rinnovi dell'anno (parco di ogni dealer al 31 dicembre dell'anno prima, con righe e prezzi applicati): `200` `{ "data": { "period": "2026", "dealers": 2, "lines": 40 } }`; evento `activations.renewalBaseFrozen`. `409` con `details[0].issue`: `alreadyFrozen`, `yearInFuture` (anno successivo a quello corrente in `Europe/Rome`), `empty` (nessun punto vendita da congelare), `tooManyLines`. Congelamento, sblocco, chiusura e riapertura dello stesso anno si serializzano (documento di blocco per anno): due richieste concorrenti non riescono mai entrambe in conflitto tra loro, una ha `409`.
- **DELETE** la sblocca: `204`; evento `activations.renewalBaseUnfrozen`. `409`: `notFrozen`, `monthClosed` (un mese dell'anno è chiuso).

### PUT/DELETE /v1/activations/closures/{AAAA-MM}
- **Permesso:** `activations:manage`; nessun corpo.
- **PUT** chiude il mese della fattura per tutti i dealer, in una transazione: `200` `{ "data": { "period": "2026-06", "dealers": 3, "lines": 7 } }`; evento `activations.monthClosed`. Si può chiudere dal primo giorno del mese (che fattura le attivazioni del mese prima). `409`: `baseNotFrozen`, `monthInFuture`, `alreadyClosed`, `tooManyLines`. Chiusura e sblocco della base dello stesso anno non possono riuscire insieme: la chiusura legge la base dentro la transazione. Un dealer che compare dopo la chiusura non ne fa parte: il riepilogo di un mese chiuso serve solo la chiusura (un D senza documento vede una riga a zeri).
- **DELETE** riapre il mese (cancella la chiusura, torna calcolato al momento): `204`; evento `activations.monthReopened`. `409`: `notClosed`.

## Account fLite (`/v1`, solo PSA e dealer)

Gli account dell'app **fLite** (database `flite_common` del cluster common, collection `accounts`, condivisa col server legacy di fLite, che continua a leggerla per il login). Il backoffice li elenca, li crea e li modifica; **non c'è cancellazione**. Permessi `flite:read` e `flite:write`, **solo** nel tetto di PSA e D (SA, CA, PA, E e chiave di negozio: `403`; anonimo `401`). Il perimetro lo decide il server: il PSA vede tutti gli account, un D solo quelli col proprio `dealerId`; un account fuori perimetro è `404`. Scritture con rate limit `fliteWritePerUser` (30/min). Corpo massimo 16 kB. `password` e `sessions` **non compaiono mai** in alcuna risposta né nel registro delle attività; `sessions` non è mai letto né scritto da questo backend.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/flite/accounts` | `flite:read` | elenco con filtri, ordinamento e cursore |
| `GET /v1/flite/accounts/count` | `flite:read` | totale vero degli account con gli stessi filtri |
| `GET /v1/flite/accounts/{accountId}` | `flite:read` | dettaglio con `ETag` |
| `POST /v1/flite/accounts` | `flite:write` | `Idempotency-Key` obbligatoria; `201` con `Location` ed `ETag` |
| `PATCH /v1/flite/accounts/{accountId}` | `flite:write` | `If-Match` obbligatorio; `200` con il nuovo `ETag` |

### GET /v1/flite/accounts
Query: `limit` (1-100, default 50), `cursor`, `sort` (`email` predefinito, `surname`, `companyName`, `subscriptionExpiration`, `createdAt`; prefisso `-` per il decrescente), `q` (ricerca letterale su email, nome, cognome, ragione sociale, partita IVA e nome del negozio), `dealerId` (`<id>` o `none`, **solo PSA**: un D che chiede un altro dealer o `none` riceve `403`), `status` (`active`|`disabled`), `demo` (`true`|`false`), `expired` (`true`|`false`: abbonamento scaduto). Parametri sconosciuti: `422`. `200`:
```json
{ "data": [ { "id": "665f1c2e9b1d4a0012ab34d1", "email": "mario@example.test", "name": "Mario", "surname": "Rossi", "companyName": "Rossi Srl", "vatNumber": "12345678901", "storeName": "Negozio Centro", "subscriptionExpiration": "2026-12-31T23:59:59.999Z", "status": true, "demo": false, "expired": false, "dealer": { "id": "665f1c2e9b1d4a0012ab34aa", "name": "Dealer Nord Srl" }, "createdAt": "2026-05-10T10:00:00.000Z" } ],
  "page": { "limit": 50, "next": null } }
```
`dealer` è `null` per gli account senza rivenditore. La lettura è tollerante coi documenti del legacy (campi mancanti, date come testo ISO, `dealerId` come testo esadecimale minuscolo; un `dealerId` in maiuscolo o di altra forma vale "senza rivenditore"): un campo mancante è `null`.

### GET /v1/flite/accounts/count
Stessi `q`, `dealerId`, `status`, `demo`, `expired`. `200` `{ "data": { "total": 3, "capped": false } }`; `capped: true` quando gli account sono più di 100 000 (`total` vale allora 100 000).

### GET /v1/flite/accounts/{accountId}
`200` con `ETag` forte:
```json
{ "data": { "id": "665f1c2e9b1d4a0012ab34d1", "email": "mario@example.test", "name": "Mario", "surname": "Rossi", "status": true, "demo": false, "expired": false,
  "subscriptionExpiration": "2026-12-31T23:59:59.999Z", "createdAt": "2026-05-10T10:00:00.000Z", "updatedAt": null, "dealer": null,
  "company": { "id": "…", "companyName": "Rossi Srl", "vatNumber": "12345678901", "fiscalCode": "RSSMRA80A01H501U", "address": "Via Roma 1", "zipCode": "00100", "city": "Roma", "province": "RM" },
  "store": { "id": "…", "name": "Negozio Centro", "address": "Via Milano 2", "zipCode": "20100", "city": "Milano", "province": "MI", "email": null, "phone": null, "sectors": ["Retail", "Servizi"] } } }
```
`404` se non esiste o è fuori dal perimetro.

### POST /v1/flite/accounts
Corpo (nient'altro è accettato; `$`-operatori e chiavi sconosciute: `422`):
```json
{ "name": "Mario", "surname": "Rossi", "email": "mario@example.test", "password": "Aa1!xxxxxxxx", "dealerId": "665f1c2e9b1d4a0012ab34aa",
  "company": { "companyName": "Rossi Srl", "vatNumber": "12345678901", "fiscalCode": "RSSMRA80A01H501U", "address": "Via Roma 1", "zipCode": "00100", "city": "Roma", "province": "RM" },
  "store": { "name": "Negozio Centro", "address": "Via Milano 2", "zipCode": "20100", "city": "Milano", "province": "MI", "sectors": ["Retail"], "email": "negozio@example.test", "phone": "+39 06 1234567" } }
```
- `password`: 8-128 caratteri con almeno una maiuscola, una minuscola, una cifra e un carattere speciale. `email` in minuscolo; partita IVA di 11 cifre; codice fiscale fino a 16 caratteri; `province` sigla di due lettere maiuscole, che deve essere una provincia del paese `IT` quando la piattaforma ne ha l'elenco; `sectors` almeno uno tra `Retail`, `Beauty & Wellness`, `Food & Beverage`, `Servizi`, `Altro` (senza ripetizioni); `store.email` e `store.phone` facoltativi.
- `dealerId`: per un D è sempre il proprio e **inviarlo è `403`** (`notAllowed`); per il PSA è facoltativo (un dealer esistente, altrimenti `422` `incorrect`) oppure `null`/assente (nessun rivenditore).
- Il server decide: `status: true`, `demo: false`, scadenza dell'abbonamento al **31 dicembre dell'anno corrente alle 23:59:59.999 UTC**, gli identificativi UUID dell'account, dell'azienda e del negozio, `sessions: []`, le date.
- Email (senza distinguere maiuscole e minuscole) e partita IVA devono essere uniche: `409 CONFLICT` con `details: [{ "field": "email" | "company.vatNumber", "issue": "taken" }]` L'unicità vale su **tutti** gli account, anche quelli di altri dealer: il `409` non riporta nulla dell'altro account (né id né dealer).
- La password si salva nel formato del legacy (HMAC-SHA512 esadecimale col pepper `FLITE_PASSWORD_PEPPER`): **senza pepper configurato** la creazione (e il cambio della password) risponde **`503` `FLITE_PASSWORD_UNAVAILABLE`** e tutto il resto funziona.
- Risponde `201` con il dettaglio, `Location` ed `ETag`; evento `fliteAccount.created` (nessun dato personale).
- Errori: `401`, `403`, `409`, `422`, `429`, `503`.

### PATCH /v1/flite/accounts/{accountId}
`If-Match` obbligatorio (`422` se manca o è malformato, `412` se l'account è cambiato). Corpo: almeno uno tra `status`, `name`, `surname`, `email`, `password`, `subscriptionExpiration` (data ISO tra il 2000 e il 2100, **mai `null`**), `company` (sottoinsieme dei campi della creazione), `store` (sottoinsieme, con `sectors`, `email` e `phone`, questi ultimi rimovibili con `null`) e, **solo PSA**, `demo` e `dealerId` (un dealer esistente o `null`; un D che li invia riceve `403`). Il server scrive **solo** `companies.0.<campo>` e `companies.0.stores.0.<campo>`, mai gli array interi; per un account che non ha l'azienda o il negozio indicati risponde `422` `incorrect` sul campo `company`/`store`. Stessa unicità di email e partita IVA (`409`). Risponde `200` con il dettaglio e il nuovo `ETag`; evento `fliteAccount.updated` con i **nomi** dei campi cambiati (`fields`) e `passwordChanged`, mai i valori.

### fLite nella fatturazione dei dealer
Gli account fLite compaiono nelle fatture dei dealer (`/v1/activations`, prospetti, CSV, dettaglio, statistiche, chiusure): vedi le sezioni delle attivazioni sopra. Voce del listino `fliteAccount` (default 1000 centesimi al mese, personalizzabile per dealer); unità fatturabile = l'account; data di attivazione = `createdAt`; creato nel mese M entra nella fattura delle attivazioni di M+1 per il canone × (12 − mese di creazione) (il mese di creazione non si paga), dall'anno dopo nella rata dei rinnovi. Gli account **demo** sono esclusi (contati a parte come `fliteDemoExcluded`); disattivati (`status: false`) o scaduti (`subscriptionExpiration` passata) sono fatturati lo stesso con le segnalazioni `fliteDisabled` e `fliteExpired`. Il dealer è `dealerId` dell'account (assente = «Senza rivenditore», solo PSA). Se il database fLite non esiste o è vuoto la fatturazione funziona come prima.

## Fatture passive caricate a mano (`/v1`, passo DOC6)

Il gruppo carica il file di una **fattura d'acquisto** (FatturaPA `.xml`, o firmata `.xml.p7m`) e il server propone, per ogni riga, il prodotto del catalogo; l'utente conferma e il documento `type: 'passive-invoice'` si registra, con il carico di magazzino se richiesto. Lettura (elenco, dettaglio, ricerca, CSV) con le stesse route e lo stesso perimetro degli altri documenti (`documents:read`): il tipo `passive-invoice` è un valore in più di `type`, `number` è `null` e `displayNumber` il numero scritto dal fornitore, `documentType` il tipo del documento elettronico (`TD01`, `TD04`…); il dettaglio ha `passive` (`null` per gli altri tipi).

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/documents/passive/preview` | `documents:write` | `multipart/form-data`, un solo campo `file`; **non scrive nulla** |
| `POST /v1/groups/{groupId}/documents/passive` | `documents:write` | `multipart/form-data` con `file` e il campo di testo `data` (JSON); `Idempotency-Key` obbligatoria |
| `PUT /v1/groups/{groupId}/documents/passive/{documentId}` | `documents:write` | cambia le scelte (JSON, `If-Match`) |
| `DELETE /v1/groups/{groupId}/documents/passive/{documentId}` | `documents:write` | elimina documento, file e carico (`If-Match`) |
| `GET /v1/groups/{groupId}/documents/{documentId}/file` | `documents:read` | scarica il file originale |

Nessuna è aperta alla chiave di negozio né a `/public/v1`. `PUT` e `DELETE` generici di `documents/{id}` rispondono `409 type passive` per questo tipo.

**File.** Estensione `.xml` o `.xml.p7m` (anche maiuscole), al massimo **5 MB**, e il contenuto deve essere quello dichiarato (si legge il contenuto, non il nome): un `.xml` che non inizia come XML o un `.p7m` che non è DER o base64 è `415`. Un file vuoto è `422 file required`. Più file, campi in più, `data` oltre 64 KB: `413` o `422`; un corpo non multipart `415`. Si legge una sola fattura per file (`422 file multipleInvoices` se ce n'è più di una).

**Anteprima.** Risposta `200 { data }`: `file { kind: 'xml'|'p7m', signature: 'none'|'notVerified', size, sha256 }`, `invoice` (formato, `documentType`, valuta, data, numero, totali, sconto o maggiorazione, riepilogo IVA, pagamenti, `issues` con campo, codice e gravità `error`/`warning`), `company` (l'azienda del gruppo che è il cessionario, trovata per partita IVA con il paese o per codice fiscale: se non è un'azienda del gruppo o è fuori dal perimetro del chiamante, `422 customer notGroupCompany`), `supplier { name, vatNumber, taxCode, match }`, `lines` e `duplicate` (`{ id }` se la stessa fattura è già registrata: `null` altrimenti), `warehouse { enabled }`.
- `supplier.match` è `{ kind: 'existing', contactId, displayName, isSupplier, ambiguous }` quando esiste un contatto con la stessa partita IVA (con il paese) o, se manca, lo stesso codice fiscale (anche senza il flag fornitore; con più contatti si preferisce quello marcato fornitore e `ambiguous` lo dice), oppure `{ kind: 'create', canCreate, contact }`: il contatto che **verrà creato** alla conferma, mostrato così com'è (`canCreate` è `false` se chi chiede non ha `contacts:write`). Un contatto esistente non si modifica mai.
- Ogni riga ha `proposal` `{ productId, code, name, by: 'supplierCode'|'barcode' }` o `null`. La proposta c'è solo se il prodotto è **uno solo**: per codice articolo del fornitore (`CodiceTipo`/`CodiceValore` e codici del prodotto di quel fornitore), poi per codice a barre (`EAN`, `UPC`, `GTIN`, `BARCODE`…); più prodotti possibili danno `ambiguous: true` e nessuna proposta.

**Registrazione.** `data` è `{ placeId, matches?, loadStock?, storageId?, warehouseRuleId? }` e il file si rilegge da capo (l'anteprima non lascia nulla sul server); lo SHA-256 del file, calcolato dal server, entra nell'impronta dell'idempotenza: stessa `Idempotency-Key` con un file diverso è `409`. `matches` è `[{ line, productId|null }]` (`line` parte da 0, una sola voce per riga; `null` o riga assente = riga libera, senza prodotto). Un prodotto non del gruppo, o fuori dal perimetro, è `422 data.matches.N.productId`; una riga che non esiste `422 data.matches.N.line`. `loadStock` carica il magazzino (solo se il gruppo ha il modulo, altrimenti è ignorato): serve `storageId` (e `warehouseRuleId` per la regola; di default la regola di carico del gruppo), `TD04` scarica invece di caricare; la quantità è quella della riga, l'unità `sale`. Una **sola transazione** del gruppo crea, nell'ordine, l'eventuale fornitore, il documento, il file e il magazzino.
- **Fornitore da creare.** Serve `contacts:write`: senza `403` (e nulla si scrive). Il contatto nasce `supplier: true`, `customer: false`, con i dati del file (anagrafica, partita IVA, codice fiscale, indirizzo, telefono e email se il modulo contatti li accetta, altrimenti senza).
- **Duplicati.** La chiave è azienda, fornitore (partita IVA con paese, altrimenti codice fiscale), numero (maiuscole) e **anno** della data: la stessa fattura è `409 file duplicate`, anche per due richieste insieme (indice univoco).
- **Risposta.** `201` con `Location`, `ETag` e il dettaglio del documento. Ripetuta con la stessa `Idempotency-Key` ripete la risposta.
- **Registro delle attività.** `document.created`/`updated`/`deleted` con `documentType`, `number`, `fieldNames`; mai importi né il contenuto del file.

**Modifica (`PUT`).** Corpo `{ matches?, loadStock?, storageId?, warehouseRuleId? }` con `If-Match` (mancante `422`, non più valido `412`). Il file non cambia mai: si rilegge quello conservato; le righe non citate in `matches` tornano libere (la modifica sostituisce le scelte); il magazzino si riallinea per differenza.

**Eliminazione (`DELETE`).** `204`, con `If-Match`: restituisce il magazzino caricato, cancella documento e file.

**Download.** `Content-Type` `application/xml` o `application/pkcs7-mime`, `Content-Disposition: attachment; filename="passive-invoice-<id>.xml"` (o `.xml.p7m`), `X-Content-Type-Options: nosniff`, `Cache-Control: private, no-store`. Stesso perimetro del dettaglio: fuori `404`.

**Firma non verificata.** Per un `.p7m` il server **estrae** il contenuto firmato ma **non verifica la firma né i certificati** (`signature: 'notVerified'`): l'anteprima, il dettaglio (`passive.signature`) e il manuale lo dicono. Chi carica attesta che il file è autentico.

**Errori.** `401`, `403`, `404`, `409` (`file duplicate`, `type passive`), `412`, `413`, `415`, `422`, `429`, `503` (indici non disponibili). I rifiuti del file hanno `field: 'file'` e un codice: `required`, `unknown`, `duplicate`, `multipleInvoices`, `xml.<tooLarge|encoding|syntax|doctype|entity|depth|tooMany>`, `p7m.<code>` (`p7m.malformed` anche per una struttura con più nodi di quanti un file firmato ne abbia, o un contenuto in più di 32 768 frammenti), `p7m.content`, `format`, `supplier.name`, `customer.*`, `lines.*`, `summary tooMany` (più di 500 righe di riepilogo IVA, come le righe).

## Movimenti di magazzino (`/v1`, passo MG1)

Elenco e dettaglio dei movimenti di magazzino del gruppo (di qualsiasi origine: vendita, documento, manuale, legacy), carico e scarico manuali e loro annullamento.

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/warehouse/movements` | `warehouse:read` | filtri e cursore; `200` con `{ data, page }`; le righe sono solo contate |
| `POST /v1/groups/{groupId}/warehouse/movements` | `warehouse:write` | `Idempotency-Key` obbligatorio; corpo JSON fino a 256 KB; `201` con il dettaglio, `Location` e `ETag` |
| `GET /v1/groups/{groupId}/warehouse/movements/{movementId}` | `warehouse:read` | dettaglio con le righe; `ETag` debole e `304` su `If-None-Match` |
| `POST /v1/groups/{groupId}/warehouse/movements/{movementId}/cancellation` | `warehouse:write` | `If-Match` obbligatorio, senza corpo; `201` con il movimento annullato nel corpo e la `Location` dello storno |
| `POST /v1/groups/{groupId}/warehouse/movements/cancellation` | `warehouse:write` | annullamento in blocco `{ "ids": [ … ] }` (1–20, limite 2 KB); `200` con `{ data: { results } }`, vedi sotto |

Solo `/v1` (`kind: 'user'`, `group: true`): **chiuse alla chiave di negozio** e a `/public/v1`. `warehouse:read`/`warehouse:write` vengono dai flag `warehouse.r`/`warehouse.w` (PSA e D li hanno nel gruppo scelto). Perimetro deciso dal server: PSA, D e SA nel gruppo, CA nelle proprie aziende, PA nei propri punti vendita; un movimento fuori perimetro o di un altro gruppo è `404`. Con il modulo magazzino spento del gruppo (`settings.warehouse`) ogni route risponde `403 FEATURE_DISABLED`.

**Lista.** Query: `limit` (1-200, default 50), `cursor`, `dateFrom` (incluso), `dateTo` (escluso, dopo `dateFrom`), `type` (`L`, `D`, `LC`, `DC`, `LT`, `DT`, `LP`, `DP`), `ruleId`, `companyId`, `placeId`, `storageId`, `supplierId`, `productId`, `origin` (`sale`, `document`, `manual`, `legacy`), `inventoryId` (id di una sessione di inventario: solo i movimenti scritti dalla sua conferma, cioè con `floodCloud.inventory.id`; sempre dentro il perimetro del chiamante, `422` `inventoryId`/`format` se non è un id; non c'è accesso per la chiave di negozio); `sort`: `date` (predefinito `-date`, servito dagli indici della lista, al contrario per l'ascendente), `documentDate`, `documentNumber` (testo, con il sezionale: ordinato come testo) e `lineCount` (numero di righe), ciascuno anche con `-`; l'importo di un movimento non è memorizzato (si calcola dalle righe), quindi non è un ordinamento; altro valore `422`; il cursore vale solo per il `sort` che l'ha emesso (`422` `cursor`/`format`); un movimento senza il valore viene prima in ascendente e ultimo in decrescente, a parità per `_id`. Tutto tranne `date` si calcola sull'insieme dei filtri con il limite di 5 s (`503` oltre), al più 50 000 movimenti (`422 sort tooMany`, anche senza periodo) e il limite `computed-sort:user` (vedi «Liste»): su una collection grande conviene indicare `dateFrom` e `dateTo`. parametri sconosciuti `422`. Ogni elemento: `id`, `type`, `date`, `rule { id, name, type, quantity }`, `companyId`, `placeId`, `storageId`, `supplierId`, `customerId`, `documentType`, `documentNumber`, `documentDate`, `note`, `origin { kind, saleId, documentId }`, `canceled`, `reversalOf` (per uno storno, il movimento annullato), `userId`, `lineCount`. Cursore non valido: `422 cursor format`.

**Dettaglio.** Gli stessi campi della lista (senza `lineCount`) più `lines[]` (`product { id, code, name, type, measureLoad }`, `barcode`, `listId`, `code`, `name`, `quantity`, `price`, `tax`, `discount1..3`, `discountedPrice`, `value`, `amount`), `totalAmount`, `author { userId, storeKeyId, name }` (`name`: il nome visualizzato dell'utente, nome e cognome (mai il nome utente), letto dal database comune solo tra gli utenti del gruppo dell'accesso senza richiedere `users:read` e senza altro dato dell'utente; `null` se l'utente non esiste più o non ha nome; per un movimento del negozio l'utente è l'operatore), `insertDate`, `updateDate` e `cancellation { at, userId, reversalId }` (o `null`). I campi che un movimento del legacy non ha sono `null`. **Quantità e importo.** `value` è la quantità movimentata con segno nell'unità di carico (quantità inserita × `qtLoad` del barcode), **mai** un importo. L'importo lo calcola il server: `amount` = quantità inserita × `discountedPrice`, arrotondato a 2 decimali, positivo anche per uno scarico, come il modulo dei costi valuta la stessa riga (la quantità inserita è `quantity / qtLoad` per una riga scritta da questo backend, che ha il proprio `qtLoad`; per una riga del legacy, senza `qtLoad`, è `quantity`); `null` se `quantity` o `discountedPrice` non sono numeri finiti. `totalAmount` è la somma degli `amount` non nulli (`0` se non ce ne sono), arrotondata a 2 decimali; con `productId` in `movements/lines` copre solo le righe di quel prodotto. Compaiono nel dettaglio, nelle risposte di scrittura e in `movements/lines`; **non** nelle risposte `/store` (il negozio non vede i prezzi).

**Creazione.** Corpo: `type` (`L` o `D`), `date`, `placeId`, `storageId`, `ruleId`, `supplierId` (obbligatorio se la causale ha controparte `suppliers`, vietato se non l'ha), `customerId` (solo se la causale ha controparte `customers`), `documentType`, `documentNumber`, `documentDate`, `note`, `lines[]` (1-500, un prodotto per riga): `productId`, `quantity` (> 0, al massimo 6 decimali), `barcode` (uno dei barcode del prodotto: il server ne legge `qtLoad`, che moltiplica la quantità), `price`, `tax`, `discount1..3` (0-100), `supplierListId`, `supplierCode`, `supplierName`. Il server calcola `discountedPrice` (sconti a cascata); non esiste `companyId` (deriva dal punto vendita). Un prodotto non a magazzino con distinta muove i suoi componenti.

**Annullamento.** Solo per i movimenti manuali non già annullati; scrive uno storno con la causale del movimento e segno invertito e li collega. `If-Match` porta il tag del dettaglio (anche senza `W/`): mancante o malformato `422` (`If-Match`, `required` o `format`); superato `412`. Movimento di vendita, documento o legacy: `409 CONFLICT` con `details [{ field: 'origin', issue: 'notManual' }]`; già annullato `409` `canceled`/`already`; storno impossibile (un prodotto non esiste più) `409` `reversal`/`impossible`.

**Errori.** `401`, `403`, `404`, `409` (`Idempotency-Key` riusata con un corpo diverso, annullamento), `412`, `413`, `422` (`details` per campo: `ruleId`, `placeId`, `storageId`, `supplierId`, `customerId`, `lines.N.productId` `incorrect`/`notAllowed`, `lines.N.barcode`, `lines` `incorrect`), `429`, `503`.

**Registro delle attività** (`data`): `warehouseMovement.created`, `warehouseMovement.canceled`; metadati `movementType`, `placeId`, `lines`, `reversalId`, mai quantità o prezzi.

### Dati per compilare un movimento (passo MG)

| Route | Permesso | Note |
|---|---|---|
| `GET /v1/groups/{groupId}/warehouse/setup` | `warehouse:read` | `200` con `{ data: { rules[], places[] } }`; `ETag` e `304` su `If-None-Match`; nessun parametro |

Dà in una sola chiamata ciò che serve al backoffice per compilare un movimento **senza** `groups:read` né `places:read`. Stesse regole di superficie, modulo spento (`403 FEATURE_DISABLED`) e chiusura alla chiave di negozio di `/warehouse/movements`; gruppo altrui `404`. `rules[]`: le causali del gruppo (quelle senza id o con tipo diverso da `L` e `D` sono omesse), ciascuna con soli `id`, `name`, `type` (`L` carico, `D` scarico), `counterpart` (`suppliers`, `customers` o `null`), `quantity` (`+`, `-`, `=`) e `default`. `places[]`: i punti vendita **nel perimetro del chiamante** (PSA, D e SA tutto il gruppo; CA le proprie aziende; PA i propri punti vendita), non nel cestino e con un'azienda, per nome e poi per id, ciascuno con soli `id`, `name`, `companyId`, `companyName` e `storages[]` (`id`, `name`, `cash`, al massimo 50). Il numero dei punti vendita è limitato a 500: oltre `422 VALIDATION_ERROR` con `details [{ field: 'places', issue: 'tooMany' }]` (mai una lista parziale). Errori: `401`, `403`, `404`, `422`, `429`, `503`.

### Rettifica, trasferimento e produzione (passi MG2 e MG3)

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/warehouse/adjustments` | `warehouse:write` | rettifica di inventario; `Idempotency-Key` obbligatorio |
| `POST /v1/groups/{groupId}/warehouse/transfers` | `warehouse:write` | trasferimento tra due depositi della stessa azienda; `Idempotency-Key` obbligatorio |
| `POST /v1/groups/{groupId}/warehouse/productions` | `warehouse:write` | produzione di un prodotto con distinta base; `Idempotency-Key` obbligatorio |

Stesse regole di superficie, perimetro, modulo spento (`403 FEATURE_DISABLED`), limite del corpo (256 KB) e chiusura alla chiave di negozio di `/warehouse/movements`. Ognuna è **una sola operazione in una sola transazione**: tutti i movimenti nascono con la stessa origine manuale e il campo `operation { id, kind }` (`adjustment`, `transfer`, `production`); se qualcosa fallisce non si scrive nulla. Tutto ciò che il server può leggere dal database (giacenze, azienda, distinta, costi) non si accetta dal client; chiavi sconosciute `422`.

- **Rettifica.** Corpo: `date`, `placeId`, `storageId`, `note`, `lines[]` (1-500, un prodotto per riga) `{ productId, countedQuantity }` (>= 0). Il server legge la giacenza **dentro la transazione** e scrive la differenza: positiva in un movimento `LC`, negativa in un movimento `DC`; le righe senza differenza (meno di un milionesimo) sono ignorate. Se non c'è alcuna differenza risponde `200` con `{ data: { operation: null, movements: [], unchanged: true } }` e non scrive nulla. Una giacenza non numerica o non finita è `422` `lines.N.productId` `invalidStock`. Una vendita concorrente sullo stesso prodotto manda la transazione in conflitto di scrittura e la rettifica si ripete sulla giacenza nuova. La causale è quella sintetica "Default C" in forma del legacy e il record porta `correctionValue` = quantità contata.
- **Trasferimento.** Corpo: `date`, `from { placeId, storageId }`, `to { placeId, storageId }`, `note`, `lines[]` `{ productId, quantity }` (> 0). Scrive uno scarico `DT` sul deposito di origine e un carico `LT` su quello di destinazione (causale "Default T"). I due punti vendita devono essere della **stessa azienda** e nel perimetro del chiamante; stesso deposito di origine e destinazione `422` `to.storageId` `incorrect`; un punto vendita fuori perimetro o di un'altra azienda `422` `from.placeId`/`to.placeId` `incorrect`.
- **Produzione.** Corpo: `date`, `productId` (prodotto con distinta base e gestito a magazzino), `quantity` (> 0), `from { placeId, storageId }` (da cui si scaricano i componenti), `to { placeId, storageId }` (dove si carica il finito), `note`. Scrive un carico `LP` del prodotto finito e uno scarico `DP` dei componenti con `quantità × dose × (1 + scarto%)` (la distinta si espande come per le vendite). Il prezzo del finito per unità è la somma dei costi medi ponderati dei componenti (0 per un componente senza costi); **non** aggiorna `lastAveragePrice`. Prodotto non valido o senza distinta `422` `productId` `incorrect`/`notAllowed`.
- **Risposta** (`201`, `Location` del primo movimento): `{ data: { operation: { id, kind }, movements: [ <dettaglio di ogni movimento creato> ], unchanged: false } }`. `Idempotency-Key` riusata con lo stesso corpo risponde di nuovo la stessa risposta; con un corpo diverso `409` `Idempotency-Key`/`reused`; mancante `422` `Idempotency-Key`/`required`.
- **Errori.** `401`, `403` (permesso, modulo, chiave di negozio), `404` (gruppo diverso), `409`, `413`, `422` (`placeId`, `storageId`, `from.*`, `to.*`, `lines.N.productId` `incorrect`/`notAllowed`/`invalidStock`, `lines.N.countedQuantity`/`quantity` `minimum`, `date`), `429`, `503`.

**Lista e dettaglio.** Il filtro `type` della lista accetta anche i nuovi tipi (`LC`, `DC`, `LT`, `DT`, `LP`, `DP`); ogni elemento e il dettaglio espongono `operation { id, kind }` (`null` per un movimento senza operazione) e il **dettaglio** anche `siblings[]` (gli altri movimenti della stessa operazione che il chiamante vede: `id`, `type`, `date`, `canceled`, `reversalOf`, `lineCount`). I fratelli non entrano nell'`ETag`.

**Annullamento in blocco.** Un movimento di magazzino **non si elimina mai** (nemmeno singolarmente: lo storno è l'unico modo di disfarlo, e la giacenza torna com'era per lo storno stesso); l'azione di massa è quindi l'annullamento. `POST .../movements/cancellation` con `{ "ids": [ … ] }` (1–20 id, nessun'altra chiave) esegue per ogni id lo stesso annullamento della route singola (perimetro, origine manuale, **l'intera operazione** con i fratelli, storni, costi, evento `warehouseMovement.canceled`), con la versione letta dal server al posto dell'`If-Match`; ricade nel limite di frequenza delle scritture del magazzino (`RATE_LIMIT_WAREHOUSE_WRITE_PER_USER`, una chiamata conta una richiesta). Risposta `200` `{ data: { results: [{ id, outcome: "canceled" } | { id, outcome: "skipped", issue }] } }` nell'ordine degli id, ripetuti tolti; `issue`: `notFound` (inesistente, di un altro gruppo, fuori perimetro o con parte dell'operazione fuori perimetro), `forbidden`, `notManual` (movimento di una vendita, di un documento o del legacy), `alreadyCanceled` (anche il fratello di un'operazione già annullata da un id precedente della stessa chiamata), `impossible` (uno storno non si può scrivere intero, o il movimento è uno storno), `conflict` (cambiato nel frattempo). Nessuna `Idempotency-Key`. Un guasto (`503`) interrompe la chiamata. Errori: `401`, `403` (permesso o `FEATURE_DISABLED`), `404` (gruppo), `422`, `429`.

**Annullamento di un'operazione.** `POST .../movements/{movementId}/cancellation` su un movimento di una rettifica, di un trasferimento o di una produzione annulla **l'intera operazione** (mai metà): ogni movimento riceve il suo storno con la causale originale a segno invertito e lo storno è collegato all'originale (`reversalOf`). Risponde `201` con il movimento richiesto, `cancellation.reversalId` e `Location` del suo storno; gli altri movimenti sono in `siblings`. Un solo movimento che non si può stornare (prodotto scomparso) o un fratello già annullato rende l'annullamento `409` `reversal`/`impossible` o `canceled`/`already`, senza scrivere nulla; un PA che non vede tutti i movimenti dell'operazione riceve `404`. Gli storni non si annullano di nuovo.

**Costi e fornitori di un carico (MG2).** Solo il carico manuale `L` con `supplierId` aggiorna `products.lastAveragePrice` e `products.suppliers[]` (nessun cambio di contratto: gli stessi campi sono già nel dettaglio dei prodotti, `costs`). Dopo ogni creazione o annullamento di un tale carico, nella stessa transazione, i costi dei prodotti toccati si **ricalcolano** dai carichi non annullati (e non storni) con fornitore, dell'anno solare dell'ultimo di essi; il carico del prodotto con distinta non scrive il prodotto ma i componenti. Per riga: costo = `quantità × prezzo scontato`, quantità effettiva = `quantità × qtLoad` (1 se assente), prezzo unitario = `prezzo scontato / qtLoad`; si calcolano `totalN`, `totalCost`, `averagePrice`, `totalQuantity`, `totalCostQt`, `weightedAveragePrice` (medie a 2 decimali), `lastPrice`, `lastSupplierId`, in totale e per fornitore. Senza carichi restano i costi a zero di un prodotto nuovo; mai `NaN`. Il fornitore del carico si aggiunge a `suppliers[]` se manca (preferito se il primo), altrimenti si aggiornano codice, nome articolo e prezzo/sconti del listino usato; l'annullamento **non** toglie il fornitore.

**Registro delle attività** (`data`): `warehouseMovement.created` e `warehouseMovement.canceled` hanno in più `operationKind`, `operationId` e `movements` (numero di movimenti dell'operazione); mai quantità o prezzi.

### Giacenze, giacenza a una data e righe dei movimenti (passo MG4)

Sola lettura, tutte `warehouse:read`, solo `/v1` (`kind: 'user'`, `group: true`), modulo magazzino attivo (`403 FEATURE_DISABLED` altrimenti), **chiuse alla chiave di negozio**. Il perimetro è deciso dal server (PSA, D, SA tutto il gruppo; CA le sue aziende; PA i suoi punti vendita): un `placeId` o `storageId` fuori perimetro o non coerente è `422 incorrect` sul campo.

| Route | Note |
|---|---|
| `GET /v1/groups/{groupId}/warehouse/stock` | giacenza attuale di un deposito, a cursore |
| `GET /v1/groups/{groupId}/warehouse/stock/summary` | totali con gli stessi filtri |
| `GET /v1/groups/{groupId}/warehouse/stock.csv` | la giacenza attuale in CSV |
| `GET /v1/groups/{groupId}/warehouse/stock.xlsx` | la stessa tabella in un foglio XLSX (`Giacenze`) |
| `GET /v1/groups/{groupId}/warehouse/stock-at-date` | giacenza a una data, a cursore |
| `GET /v1/groups/{groupId}/warehouse/stock-at-date.csv` | la giacenza a una data in CSV |
| `GET /v1/groups/{groupId}/warehouse/stock-at-date.xlsx` | la stessa tabella in un foglio XLSX (`Giacenze alla data`) |
| `GET /v1/groups/{groupId}/warehouse/movements/lines` | righe dei movimenti stampabili, a cursore |
| `GET /v1/groups/{groupId}/warehouse/movements/lines.csv` | le righe in CSV |
| `GET /v1/groups/{groupId}/warehouse/movements/lines.xlsx` | la stessa tabella in un foglio XLSX (`Movimenti`) |

- **Giacenza attuale.** Query: `placeId` e `storageId` obbligatori; `categoryId`, `quantity` (`all` default, `positive`, `negative`, `zero`, `nonNegative`, `belowMin`), `valuation` (`weighted` default, `average`, `last`, `none`), `q` (nome contenuto, codice come prefisso, barcode esatto), `limit` (1-100, default 50), `cursor`. Solo prodotti con `availability.warehouse`, non nel cestino, ordinati per nome e `_id`. Riga: `id`, `name`, `code`, `barcode` (il primo), `loadUnit`, `saleUnit`, `ratio` (rapporto di conversione, 1 se non valido), `min`, `max`, `quantityLoad`, `quantitySale`, `unitCost`, `value`, `anomaly`. Una giacenza `NaN` o non numerica è `quantityLoad/quantitySale/value: null` con `anomaly: true` e non entra mai nei totali. Con `valuation: none` costo e valore sono `null`.
- **Totali.** Stessi filtri (senza paginazione): `products`, `anomalies`, `quantityLoad`, `quantitySale`, `value`, `belowMin`, `negative`; una sola aggregazione con tempo massimo di 15 s.
- **Giacenza a una data.** Query: `placeId`, `storageId`, `date` obbligatori, più `categoryId`, `q`, `limit`, `cursor`. `date` solo giorno = le 23:59:59 di quel giorno in `Europe/Rome` (ora legale o solare del giorno), con ora = quell'istante esatto; anno 2000-2100, altrimenti `422 format`. La quantità è la somma dei `records.value` dei movimenti del deposito con data <= `date` (per i movimenti del legacy si usa il `qtLoad` del barcode, come il legacy); il costo è la media ponderata dei soli carichi `L` con fornitore (0 se non ce ne sono). Il calcolo avviene solo per i prodotti della pagina, non si rifà tutto a ogni pagina. Il campo `complete` non è esposto (il registro dei lavori di azzeramento non esiste ancora in questo passo).
- **Righe dei movimenti.** Stessi filtri dell'elenco movimenti (`type`, `ruleId`, `companyId`, `placeId`, `storageId`, `supplierId`, `origin`, `inventoryId`) più `productId`; `dateFrom` e `dateTo` obbligatori, `dateTo` dopo `dateFrom` e al massimo 366 giorni (`422` sul campo). `limit` 1-100, default 50, ordinamento per data decrescente. Ogni elemento è il movimento (campi della lista) con le sole `lines[]` richieste (con `productId` solo le righe di quel prodotto): quantità, codice, nome, prezzo, sconti 1-3, prezzo scontato, valore.
- **CSV.** Separatore `;`, BOM UTF-8, `CRLF`, numeri in formato italiano, date e ore in `Europe/Rome`, celle che iniziano con `=`, `+`, `-`, `@` protette dal prefisso `'`. Colonne giacenza: `NOME;CODICE;BARCODE;UMC;UMS;RAPPORTO;PUNTO VENDITA;DEPOSITO;QT MIN;QT MAX;QT UMC;QT UMS;COSTO;VALORE` (PUNTO VENDITA e DEPOSITO contengono i nomi, come nel legacy; vuoti se la copia non ha un nome); a una data si aggiunge `DATA` e si tolgono min e max; righe: `DATA;ORA;TIPO;CAUSALE;PUNTO VENDITA;DEPOSITO;DOCUMENTO;NOTE;CODICE;NOME;BARCODE;QUANTITÀ;PREZZO;SCONTO 1;SCONTO 2;SCONTO 3;SCONTATO;VALORE;IMPORTO` (VALORE è la quantità movimentata con segno, IMPORTO l'`amount` della riga, due decimali con la virgola, vuoto se `null`). File `warehouse_stock_<data>.csv`, `warehouse_stock_at_date_<data>.csv`, `warehouse_movements_<data>.csv`. Una esportazione alla volta per utente (`429`) e il budget `documentsExportPerUser`; oltre 20000 righe `413 PAYLOAD_TOO_LARGE` prima del primo byte; tempo massimo come le altre esportazioni; lettura a lotti da 200.
- **XLSX.** Ogni CSV ha la gemella `.xlsx` (`stock.xlsx`, `stock-at-date.xlsx`, `movements/lines.xlsx`): stessa query e stessa validazione (`limit` e `cursor` sono `422`), stesso permesso `warehouse:read`, modulo, perimetro, tetto di righe (`413` prima del primo byte), stesso bucket `documents-export:user` e stesso gate «un solo export alla volta per utente» **condiviso con i CSV** (`429`). Risposta `200` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` in streaming, `Cache-Control: no-store`, `Content-Disposition: attachment; filename="<report>_AAAA-MM-GG.xlsx"` con `<report>` = `warehouse_stock`, `warehouse_stock_at_date`, `warehouse_movements`. Un foglio (`Giacenze`, `Giacenze alla data`, `Movimenti`) con le stesse colonne e righe del CSV: testo per nomi, codici, barcode, unità, punto vendita, deposito, documento, note e per le date (`gg-mm-aaaa`, `HH:MM:SS`, `Europe/Rome`); **numeri veri** per rapporto, quantità (min, max, UMC, UMS, quantità, valore di riga), costo, importi, prezzo e sconti (cella vuota quando il valore manca).
- **Errori.** `401`, `403` (permesso, modulo, chiave di negozio), `404` (gruppo diverso), `413`, `422` (`placeId`, `storageId`, `date`, `dateFrom`, `dateTo`, `quantity`, `valuation`, `cursor`, `limit`), `429`.

### Sessioni di inventario (passo MG5)

Conteggio di un deposito, differenze e conferma. Solo `/v1` (`kind: 'user'`, `group: true`), modulo magazzino attivo (`403 FEATURE_DISABLED` altrimenti), **chiuse alla chiave di negozio** e a `/public/v1`. Le letture sono `warehouse:read`, ogni scrittura `warehouse:write`. Perimetro deciso dal server come per i movimenti (CA le sue aziende, PA i suoi punti vendita; una sessione fuori perimetro è `404`).

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/warehouse/inventories` | `warehouse:write` | apre una sessione; `Idempotency-Key` obbligatorio; `201`, `Location` e `ETag` |
| `GET /v1/groups/{groupId}/warehouse/inventories` | `warehouse:read` | più recenti prima, a cursore; filtri `state`, `placeId`, `storageId` |
| `GET /v1/groups/{groupId}/warehouse/inventories/{inventoryId}` | `warehouse:read` | dettaglio con l'avanzamento; `ETag` debole e `304` su `If-None-Match` |
| `GET /v1/groups/{groupId}/warehouse/inventories/{inventoryId}/lines` | `warehouse:read` | prodotti del perimetro con il conteggio e, se non è cieco, la giacenza (in una sessione `confirmed` quella congelata alla conferma e la `difference` applicata); a cursore |
| `PUT /v1/groups/{groupId}/warehouse/inventories/{inventoryId}/counts` | `warehouse:write` | blocco di conteggi (fino a 500); solo su una sessione `open` |
| `GET /v1/groups/{groupId}/warehouse/inventories/{inventoryId}/differences` | `warehouse:read` | prodotti contati la cui quantità non è la giacenza, con la differenza e il suo valore; a cursore |
| `POST /v1/groups/{groupId}/warehouse/inventories/{inventoryId}/confirmation` | `warehouse:write` | `If-Match` e `Idempotency-Key` obbligatori; `200` se finita, `202` se prosegue in background |
| `POST /v1/groups/{groupId}/warehouse/inventories/{inventoryId}/cancellation` | `warehouse:write` | annulla una sessione aperta, senza effetti sulla giacenza; `200` |

- **Apertura.** Corpo: `placeId`, `storageId` (un deposito del punto vendita), `name` (1-120, senza caratteri di controllo), `categoryIds` (1-100 categorie del gruppo, tutte diverse; assente = ogni prodotto gestito a magazzino), `blind` (default `false`), `note` (1-200). Chiavi sconosciute `422`. **Una sola sessione aperta (o in conferma) per deposito**: indice univoco parziale su `storageId` con `active: true`; la seconda dà `409` `storageId`/`inventoryOpen`; mentre il deposito ha un azzeramento in corso `409` `storageId`/`resetInProgress`. `422` `placeId`/`storageId` `incorrect` (non del gruppo, fuori perimetro, deposito di un altro punto vendita) e `categoryIds.N` `incorrect`. Le vendite e i documenti continuano a muovere la giacenza mentre la sessione è aperta.
- **Perimetro dei prodotti.** Prodotti con `availability.warehouse`, non nel cestino, non servizi e, se la sessione ha categorie, in una di esse.
- **Dettaglio** (`data`): `id`, `placeId`, `storageId`, `companyId`, `name`, `categoryIds`, `blind`, `note`, `state` (`open`, `confirming`, `confirmed`, `canceled`, `failed`), `createdAt`, `createdBy`, `updatedAt`, `progress { perimeter, counted, withDifference, increaseValue, decreaseValue }` (`perimeter` è `null` se il conteggio dura troppo; i valori di aumento e diminuzione, al costo medio ponderato, solo mentre la sessione è `open`), `confirmation` (`null` finché non si conferma: `uncounted`, `requestedBy`, `requestedAt`, `phase` `counts|uncounted|done`, `blocks`, `movements`, `differences`, `skipped`, `finishedAt`, `failures` (tentativi falliti di fila), `error` (`null`, o `{ code: 'internal' }` in una sessione `failed`)), `movements { count, ids[] }` (i movimenti scritti dalla conferma, i primi 200), `canceledAt`, `canceledBy`.
- **Righe.** Query: `limit` (1-200, default 50), `cursor`, `counted` (`true`/`false`), `q` (codice per prefisso, barcode esatto, nome in qualsiasi lingua; maiuscole ignorate). Ogni riga: `productId`, `code`, `name`, `measureLoad`, `countedQuantity`, `countedAt`, `countedBy` e `currentStock` (**assente in un conteggio cieco**; `null` se la giacenza non è un numero) e, **solo in una sessione `confirmed`**, `difference`. In una sessione `confirmed` `currentStock` e `difference` sono i valori **congelati alla conferma** (la giacenza contro cui il conteggio è stato applicato e la differenza applicata), mai la giacenza di oggi; `null` per un prodotto non contato (anche se azzerato con `uncounted: 'zero'`) e per le sessioni confermate prima che i valori fossero congelati. Un inventario `open`, `confirming` o `failed` legge la giacenza dal vivo. Ordine per id del prodotto. Una pagina può essere più corta di `limit` con un `next` presente: il server guarda al massimo 2000 prodotti per richiesta.
- **Conteggi.** `PUT .../counts` con `{ counts: [{ productId, countedQuantity }] }` (1-500 righe, un prodotto una volta, `countedQuantity` ≥ 0 con 6 decimali al massimo, `null` toglie il conteggio). Scritture atomiche (`upsert` per prodotto, con autore e ora); la richiesta è una transazione che tocca anche la sessione, quindi **non può finire in una sessione già in conferma**. Un prodotto fuori dal perimetro è `422` `counts.N.productId` `incorrect` (nulla si scrive); sessione non aperta `409` `state`/`notOpen`. Risposta `200` `{ saved, removed }`.
- **Differenze.** Sempre visibili, anche in un conteggio cieco: `productId`, `code`, `name`, `measureLoad`, `countedQuantity`, `countedAt`, `countedBy`, `currentStock`, `difference` (conteggio meno giacenza, 6 decimali), `value` (differenza × costo medio ponderato, 2 decimali; `0` senza costo). Compaiono solo i prodotti con differenza diversa da zero (o con giacenza non numerica: `difference` e `value` `null`, il prodotto resta fuori dalla conferma). In una sessione `confirmed` `currentStock`, `difference` e `value` sono quelli congelati alla conferma (il costo è quello del momento); per una sessione confermata prima del congelamento sono `null`. Nel dettaglio di una sessione `confirmed`, `progress.increaseValue` e `progress.decreaseValue` sono i totali salvati dalla conferma (`null` se confermata prima).
- **Conferma.** Corpo `{ uncounted: 'keep' | 'zero' }`: `keep` lascia com'è la giacenza dei prodotti non contati, `zero` la porta a zero. `If-Match` col tag del dettaglio letto (`412` se è cambiato, `422` `If-Match` `required`/`format`). Scrive le rettifiche (la primitiva della rettifica MG3, causali `LC`/`DC`) sulla giacenza **del momento**, a blocchi di al più 500 prodotti: **una transazione per blocco**, che scrive i movimenti, segna i conteggi applicati e fa avanzare lo stato (`confirmation.phase` e `blocks`), quindi una conferma interrotta riprende dal blocco successivo e non applica mai due volte. I movimenti hanno `floodCloud.inventory { id, block }`. I primi due blocchi girano nella richiesta: se bastano la risposta è `200` con la sessione `confirmed`, altrimenti `202` con la sessione `confirming` e il resto prosegue in background (si rilegge il dettaglio per l'avanzamento). I prodotti con giacenza non numerica sono saltati (`confirmation.skipped`). **Se un blocco eseguito nella richiesta fallisce, l'errore torna al client** (`422` `details` del blocco, `409`, `500`) e non c'è mai un `202` che lo nasconde: la sessione resta `confirming` e il lavoro in background la riprende dal blocco successivo. **In background** un blocco che fallisce viene ritentato fino a `WAREHOUSE_INVENTORY_MAX_ATTEMPTS` volte di fila (5 di default; un blocco che riesce azzera il contatore; l'attesa di un azzeramento in corso non conta): oltre il tetto la sessione va in `failed` (`confirmation.error.code: 'internal'`, la causa è nel log del server), tiene occupato il deposito e scrive l'allerta `warehouse.inventoryConfirmationFailed`. Una sessione `failed` **si riprende con una nuova `POST …/confirmation`** (stessi `If-Match` e `Idempotency-Key`): `uncounted` deve essere quello della prima richiesta (`422` `uncounted`/`differs`), i blocchi già applicati non si ripetono. Sessione né aperta né `failed` `409` `state`/`notOpen`; deposito in azzeramento `409` `storageId`/`resetInProgress`. Una sessione confermata è **immutabile**: le sue rettifiche si annullano dai movimenti.
- **Annullamento.** `POST .../cancellation` senza corpo: `200` con la sessione `canceled`; il deposito è di nuovo libero. Vale per una sessione `open` e per una `failed` (le correzioni già scritte restano: sono movimenti come gli altri). Su una sessione non aperta `409` `state`/`notOpen`.
- **Concorrenza e elenco.** L'`ETag` del dettaglio si calcola solo dai campi del documento della sessione (stato, `updatedAt`, un contatore delle revisioni dei conteggi, conferma): non dipende da somme calcolate e un conteggio scritto nello stesso millisecondo cambia comunque il tag. La conferma parte con un aggiornamento condizionato a quel tag: se un conteggio è arrivato nel frattempo risponde `412` e la sessione resta `open`. L'**elenco** non esegue interrogazioni per sessione: `progress.perimeter`, `counted`, `withDifference` e i valori sono `null` per una sessione aperta (si leggono dal dettaglio) e, per una confermata, `withDifference` e `movements.count` sono quelli salvati nel documento (`movements.ids` è vuoto nell'elenco).
- **Limite di frequenza delle scritture.** Tutte le scritture del magazzino (movimenti e annullamenti, rettifiche, trasferimenti, produzioni, inventari, conteggi, conferma, ordini ai fornitori, carichi da fattura, azzeramenti non inclusi: hanno il proprio limite) condividono il limite **`warehouse-write:user`: 60 al minuto per utente** (configurabile con `RATE_LIMIT_WAREHOUSE_WRITE_PER_USER`); oltre `429` `RATE_LIMITED` con `Retry-After`. Le anteprime di carico (`load-previews`) usano il limite delle anteprime dei documenti.
- **Errori.** `401` (`TOKEN_EXPIRED` per un token scaduto, `UNAUTHENTICATED` se revocato), `403` (permesso, modulo, chiave di negozio), `404` (gruppo o sessione fuori perimetro), `409`, `412`, `422` (`details` per campo; `Idempotency-Key` `required`/`format`), `429`.
- **Registro delle attività** (`data`): `warehouseInventory.confirmationStarted` (scritta **prima** di avviare il lavoro: se il registro fallisce la richiesta fallisce e nulla parte; metadati `placeId`, `storageId`, `uncounted`, `resumed`), `warehouseInventory.created`, `warehouseInventory.canceled` (metadati `placeId`, `storageId`, `blind`) e `warehouseInventory.confirmed` (più `uncounted`, `movements`, `differences`, `skipped`); mai quantità o nomi. Allerta (`security`): `warehouse.inventoryConfirmationFailed` (`placeId`, `storageId`, `attempts`, `errorCode`).

### Azzeramento di un deposito (passo MG6)

Cancella lo storico dei movimenti di un deposito e riporta la giacenza alla somma di ciò che resta. **Solo `warehouse:reset`**: PSA, D e SA (mai CA, PA né la chiave di negozio), con il flag `warehouse.w` acceso. Solo `/v1`, modulo magazzino attivo.

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/warehouse/storage-resets` | `warehouse:reset` | `Idempotency-Key` obbligatorio; **limite di 5 richieste all'ora per utente** (`429` con `Retry-After`, contate anche se rifiutate); `202` con il lavoro e `Location` |
| `GET /v1/groups/{groupId}/warehouse/storage-resets` | `warehouse:read` | più recenti prima, a cursore; filtri `state` (`queued`, `running`, `completed`, `failed`), `placeId`, `storageId` |
| `GET /v1/groups/{groupId}/warehouse/storage-resets/{resetId}` | `warehouse:read` | stato e avanzamento |

- **Richiesta.** Corpo `{ placeId, storageId, storageName }`: `storageName` deve essere **identico al nome del deposito letto dal database** (conferma forte decisa dal server; `422` `storageName` `incorrect` altrimenti; `422` `placeId`/`storageId` per un punto vendita o un deposito che non sono del gruppo). Un solo lavoro attivo per deposito (`409` `storageId`/`resetInProgress`) e nessun inventario aperto sul deposito (`409` `storageId`/`inventoryOpen`: va confermato o annullato prima).
- **Lavoro** (`data`): `id`, `placeId`, `storageId`, `storageName`, `state`, `phase` (`queued`, `movements`, `stock`, `done`), `cutoff` (l'istante T, 5 secondi prima dell'avvio, perché una istanza con l'orologio un po' indietro non veda cancellato ciò che ha appena scritto: i movimenti con id (cioè data di inserimento) precedente al secondo di T sono cancellati), `progress { movementsDeleted, movementsTotal, productsProcessed, productsTotal }` (i totali sono stime, `null` se il conteggio dura troppo), `requestedBy` (l'id dell'utente che ha chiesto l'azzeramento, invariato) e `requestedByName` (il nome mostrato di quell'utente: nome e cognome, mai il nome utente, letto dal database comune **solo tra gli utenti del gruppo dell'accesso** con una sola lettura per pagina; `null` per PSA, dealer, utenti di altri gruppi, utenti cancellati o senza nome), `createdAt`, `startedAt`, `finishedAt`, `error { code }` (generico: `internal` o `inventoryOpen`; la causa è nel log del server, mai nella risposta).
- **Cosa fa, in background** (un esecutore con lease atomico, che riprende dopo un riavvio e non gira mai due volte): 1) fissa T; 2) cancella i movimenti del deposito (compresi quelli del legacy col `storageId` in forma di testo) a blocchi di al più `WAREHOUSE_RESET_BATCH_SIZE` con una pausa `WAREHOUSE_RESET_PAUSE_MS` tra un blocco e l'altro; 3) per i prodotti con giacenza nel deposito, a blocchi, in una transazione per blocco, imposta la giacenza alla somma dei movimenti rimasti (quelli scritti dopo T da vendite e documenti). I costi (`lastAveragePrice`) e i fornitori non si toccano; `min`, `max` e `location` della giacenza restano.
- **Durante il lavoro.** Le scritture **manuali** sul deposito (carico/scarico, rettifica, trasferimento, produzione, annullamento di un movimento manuale, conferma di un inventario) rispondono `409` `storageId`/`resetInProgress`; **vendite e documenti non sono mai rifiutati**.
- **Registro delle attività** (`security`, **avvisi**): `warehouse.storageResetStarted` e `warehouse.storageResetFinished` (`placeId`, `storageId`, `outcome` `completed|failed`, `movements`, `products`, `errorCode`).
- **Un deposito è la coppia punto vendita + deposito.** Un punto vendita duplicato ha depositi con gli stessi id: movimenti, giacenze, blocchi (un lavoro attivo, un inventario aperto) e `lastResetAt`/`resetAt` si leggono e si scrivono sempre per la coppia `(placeId, storageId)`, mai per il solo `storageId`; gli elenchi con il filtro `storageId` richiedono anche `placeId` (`422` `placeId` `required`).
- **Ordine, ripetizioni e arresti.** Il registro `warehouse.storageResetStarted` si scrive **prima** di inserire il lavoro (se il registro fallisce la richiesta fallisce e nulla parte). Prima di ogni blocco il lavoro rilegge il gruppo: modulo spento `failed` con `error.code: 'featureDisabled'`, punto vendita o deposito scomparso `failed` con `placeGone`, gruppo sospeso il lavoro attende. Un blocco del ricalcolo della giacenza che fallisce si ritenta fino a `WAREHOUSE_INVENTORY_MAX_ATTEMPTS` volte; oltre il lavoro è `failed` e **mantiene la `phase` in cui si è fermato** (per esempio `stock`): un nuovo azzeramento dello stesso deposito parte da capo e completa il ricalcolo.
- **Errori.** `401`, `403`, `404`, `409`, `422`, `429`.
- **Dopo l'azzeramento.** L'annullamento di una vendita o di un documento scritti dal legacy (con la `baseline` salvata) non restituisce più ciò che l'azzeramento ha cancellato: per i depositi con un azzeramento completato la baseline vale solo per i movimenti del legacy di quell'origine che esistono ancora. La giacenza a una data (`GET …/warehouse/stock-at-date`) risponde con `complete: false` e `resetAt` (fine dell'ultimo azzeramento completato) se il deposito è stato azzerato **dopo** la data chiesta; il CSV non porta l'informazione.

## Carico da fattura del fornitore e proposte di riordino (`/v1`, passo MG7)

Solo con il modulo Magazzino attivo (`403 FEATURE_DISABLED` altrimenti). Non aperte alla chiave di negozio e non presenti su `/public/v1`.

| Route | Permesso | Note |
|---|---|---|
| `POST /v1/groups/{groupId}/warehouse/load-previews` | `warehouse:write` | `multipart/form-data`, un solo file `file` (`.xml` o `.xml.p7m`); **non scrive nulla** |
| `GET /v1/groups/{groupId}/warehouse/reorder-proposals` | `warehouse:read` | a cursore |
| `POST /v1/groups/{groupId}/warehouse/reorder-proposals/orders` | `warehouse:read` e `documents:write` | `Idempotency-Key` obbligatorio |

**Anteprima del carico.** Riusa la lettura sicura e gli abbinamenti dell'anteprima delle fatture passive (stessi limiti di dimensione e di tipo, stessi rifiuti `413`, `415`, `422`, stesso limite per utente; il file deve essere indirizzato a un'azienda del perimetro del chiamante). Risposta `data`: `file`, `company`, `type` (`L` per una fattura, `D` per una nota di credito `TD04`), `suggestedRuleId` (la prima regola del verso con controparte i fornitori, `null` se il gruppo non l'ha), `date` (giorno della fattura), `document` (`type`, `number`, `date`, `currency`, `totals`), `supplier` (`name`, `vatNumber`, `taxCode`, `match`: `existing` con `contactId`, oppure `missing` con i dati del contatto che si creerebbe: non si crea nulla), `lines[]` (`index`, `description`, `quantity`, `unit`, `price`, `tax`, `discount1` (sconto in percentuale che porta prezzo per quantità al totale di riga), `supplierCode`, `supplierName`, `barcode`, `productId`, `product`, `matchedBy` `supplierCode|barcode`, `ambiguous`), `unmatched` (righe senza prodotto), `duplicate`, `issues`. Il carico vero si registra con `POST /v1/groups/{groupId}/warehouse/movements` (MG1): qui non c'è alcuna scrittura.

**Proposte di riordino.** `GET .../reorder-proposals?placeId=…&storageId=…` (entrambi obbligatori; `422` `incorrect` per un punto vendita o deposito fuori dal perimetro, inesistente, nel cestino o di un altro punto vendita) con filtri `supplierId` (fornitore preferito) e `categoryId`, `limit` (default 50) e `cursor`. Elenca i prodotti con giacenza del deposito sotto il minimo, ordinati per fornitore, nome e id (i prodotti **senza fornitore per ultimi**, come gruppo a parte). Ogni riga: `productId`, `code`, `name`, `barcode`, `measureLoad`, `stock`, `min`, `max`, `quantity` (fino al massimo se è sopra il minimo, altrimenti fino al minimo; mai negativa; nell'unità di carico) e `supplier` (`contactId`, `name`, `code`, `articleName`, `price`, `discount1..3` dell'ultimo listino del fornitore; il fornitore è il preferito, altrimenti il primo; `null` se manca).

**Ordine al fornitore.** `POST .../reorder-proposals/orders` con `{ placeId, supplierId, date?, notes?, lines: [ { productId, quantity } ] }`. Crea **un** ordine a fornitore (tipo `order`, quantità in unità di carico) tramite il servizio di scrittura dei documenti: stessa numerazione, stesse regole e validazioni. Prezzo e sconto di ogni riga sono quelli del listino del fornitore per il prodotto (mai della richiesta: campi non ammessi `422` `unknown`). Risposta `201` con `Location` e `ETag` del documento (`200` se è il ritentativo di un ordine già fatto). Rifiuti: `403` senza `documents:write`, `422` `supplierId`/`incorrect` (non è un fornitore del gruppo), `lines.N.productId` `incorrect` (non è un prodotto del gruppo) o `notAllowed` (il fornitore non lo fornisce), `lines.N.price` `taxMissing`/`priceMissing` (la regola del prezzo dei documenti), `409` per la chiave riusata con un altro corpo.

## Magazzino per il server di punto vendita (`/v1`, passo MG8)

Route `/v1/store-context/warehouse/…` aperte **solo** alla chiave di negozio (un utente del backoffice ottiene `403`, e la chiave di negozio ottiene `403` sulle route del magazzino del backoffice). Contratto completo, con esempi, in `doc/Store-API.md` §4.15: `GET stock`, `GET movements`, `GET movements/{movementId}`, `POST movements`, `POST adjustments`, `POST transfers`. Regole in sintesi: punto vendita sempre quello della chiave, modulo Magazzino richiesto, scritture con `X-Operator-Id` e `Idempotency-Key`, nessun prezzo, costo o fornitore (il carico del negozio non ha `supplierId`), nessun annullamento, inventario o azzeramento; 120 scritture al minuto per chiave (`429`). Azione del registro: `warehouseMovement.created` con attore `store` e `operatorId` nei metadati.

