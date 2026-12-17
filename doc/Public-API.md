# Flood Cloud — API Pubbliche

> **Documento destinato agli integratori esterni.** Contiene solo ciò che è pubblico.
> Regole di redazione (`GEMINI.md` §3): nessun riferimento a superfici interne, dettagli implementativi, database o informazioni utili a un attaccante; esempi completi di richiesta e risposta; mantenuto a ogni passo che tocca `/public/v1`.

## Introduzione
Le API pubbliche di Flood Cloud permettono ai sistemi di un'attività (per esempio un e-commerce o un gestionale) di leggere i propri dati in modo sicuro. La versione attuale offre: il profilo della propria chiave, i punti vendita, le aziende, i listini e le aliquote (sola lettura) e il **catalogo**: prodotti, categorie, marche, gruppi di attributi, reparti e giacenze in lettura; prodotti e categorie anche in scrittura; i **contatti** (clienti e fornitori) con i loro gruppi, le **carte fedeltà** avanzate con credito e punti, gli scontrini di **vendita** in lettura, e l'invio ai locali di **ordini** e **prenotazioni dei tavoli**.

- **URL di base:** `https://<host>/public/v1` *(host da definire)*
- **Formato:** JSON (`Content-Type: application/json; charset=utf-8`), date ISO 8601 in UTC, importi in centesimi interi.
- **Solo da server a server:** le chiavi non vanno mai inserite in pagine web, app distribuite o repository di codice. Le API non rispondono con alcuna intestazione CORS: una pagina web non può chiamarle.
- **Integratori di piattaforma:** i fornitori di servizi che si collegano a più attività usano una famiglia di indirizzi separata, `/partner/v1`, con un'autenticazione senza segreti condivisi: vedi il capitolo «Integratori di piattaforma». Tutto il resto di questo documento riguarda `/public/v1`.
- **Lettura e scrittura:** gli endpoint sono `GET`, tranne quelli di scrittura del catalogo (`POST`, `PATCH`, `DELETE`), che richiedono il permesso `catalog:write` (vedi "Catalogo"), `contacts:write` (vedi "Contatti"), `fidelityCards:write` (vedi "Carte fedeltà"), `orders:write` (vedi "Ordini") o `tableReservations:write` (vedi "Prenotazioni dei tavoli").

## Autenticazione
Ogni richiesta include la propria API key nell'header `X-Api-Key`:
```http
GET /public/v1/me HTTP/1.1
Host: <host>
X-Api-Key: fc_pk_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/me
```
- La chiave si legge **solo** dall'header `X-Api-Key`: non è accettata nella URL, in un cookie o in altri header.
- Le chiavi si creano su richiesta al tuo referente Flood Cloud, che sceglie i permessi, le eventuali restrizioni, la scadenza e i limiti della chiave. **Un'attività può avere più chiavi**, per esempio una per ogni sistema che si integra.
- La chiave completa è mostrata **una sola volta** alla creazione: conservala in modo sicuro (un gestore di segreti, mai nel codice). Se la perdi, chiedine una nuova e fai revocare la precedente.
- Una chiave accede solo ai dati della propria attività ed eventualmente solo ad alcune aziende o punti vendita.
- Le API di un'attività sono attive solo dopo l'abilitazione da parte di Flood Cloud.
- Se la chiave è sconosciuta, revocata, scaduta o l'accesso dell'attività non è attivo, la risposta è sempre la stessa `401`: non indica quale sia il motivo.
```json
{ "error": { "code": "UNAUTHENTICATED", "message": "Authentication required" } }
```
- Troppi tentativi con chiavi non valide dallo stesso indirizzo vengono rifiutati con `429` per un breve periodo, anche con una chiave buona. Una chiave scaduta non si riattiva: ne serve una nuova.

## Permessi
Ogni chiave ha uno o più permessi; una richiesta a un endpoint il cui permesso manca risponde `403`.

| Permesso | Consente |
|---|---|
| *(nessuno)* | `GET /me`: sempre ammesso per una chiave valida |
| `places:read` | `GET /places`, `GET /places/{placeId}`, `GET /places/{placeId}/ordering` |
| `companies:read` | `GET /companies`, `GET /companies/{companyId}` |
| `catalog:read` | `GET /price-lists`, `GET /taxes`, `GET /currencies`, `GET /measure-units` (listini, aliquote, valute e unità di misura) e **tutte le letture del catalogo**: prodotti, categorie, marche, gruppi di attributi, reparti e giacenze |
| `catalog:write` | **le scritture del catalogo**: creare, modificare, cestinare e ripristinare i prodotti; creare, modificare ed eliminare le categorie |
| `contacts:read` | **dati personali**: `GET /contacts`, `GET /contacts/{contactId}`, `GET /contact-groups`, `GET /contact-groups/{contactGroupId}` |
| `contacts:write` | creare, modificare, cestinare e ripristinare i contatti |
| `fidelityCards:read` | `GET /fidelity-cards`, `GET /fidelity-cards/{cardId}`, `GET /fidelity-cards/{cardId}/movements` (credito e punti delle carte) |
| `fidelityCards:write` | **muove credito prepagato**: creare carte (anche con credito e punti iniziali), cambiarne tipo e stato, rettificare credito e punti |
| `sales:read` | `GET /sales`, `GET /sales/{saleId}`: gli scontrini e le fatture dei punti vendita (importi in centesimi, **nessun dato personale del cliente**) |
| `orders:read` | **dati personali**: `GET /orders`, `GET /orders/{orderId}`, solo gli ordini creati dalla chiave |
| `orders:write` | `POST /orders`, `POST /orders/{orderId}/cancellation`: inviare ordini ai locali e annullarli; **non include** `orders:read` |
| `tableReservations:read` | **dati personali**: `GET /table-reservations`, `GET /table-reservations/{reservationId}`, solo le prenotazioni create dalla chiave |
| `tableReservations:write` | `POST /table-reservations`, `PATCH /table-reservations/{reservationId}`, `POST /table-reservations/{reservationId}/cancellation`; **non include** `tableReservations:read` |

`catalog:write` si concede solo alle chiavi che devono scrivere e **non include** `catalog:read`: una chiave di sola scrittura riceve la voce che ha scritto, ma non legge il catalogo. Per scrivere e rileggere servono entrambi. Lo stesso vale per `contacts:write` e `fidelityCards:write`, che **non includono** `contacts:read` e `fidelityCards:read`. Concedi `contacts:read` e `fidelityCards:write` solo a sistemi fidati: il primo dà accesso a dati personali, il secondo permette di spendere o accreditare credito.

Una chiave può essere **ristretta** a determinate aziende e/o a determinati punti vendita: vede solo quelli (se sono indicati entrambi, solo i punti vendita che soddisfano entrambe le restrizioni). Per le aziende e i punti vendita fuori dalle restrizioni, o di altre attività, la risposta è `404`, come se non esistessero. Listini e aliquote sono dell'attività intera e non sono ristretti. **Contatti, gruppi di contatti e carte fedeltà non sono ristretti**: sono dell'attività intera, e una chiave ristretta li vede e li modifica tutti. Le restrizioni valgono invece per il catalogo e **definiscono che cosa la chiave può scrivere** (vedi "Catalogo: il perimetro della chiave").

## Limiti di utilizzo
Ogni chiave ha due limiti, scelti alla creazione (in mancanza, valgono quelli dell'attività: **60 richieste al minuto** e **10 000 richieste al giorno**). In più l'attività ha un **tetto per tutte le sue chiavi insieme** (in mancanza, **120 richieste al minuto** e **20 000 al giorno**): più chiavi non aggirano i limiti dell'attività. I quattro conteggi si applicano nell'ordine: minuto della chiave, minuto dell'attività, giorno della chiave, giorno dell'attività; il primo superato rifiuta la richiesta.

1. **Limite al minuto** (della chiave e dell'attività). Ogni risposta riporta lo stato del più stretto dei due:
   ```http
   RateLimit-Limit: 60
   RateLimit-Remaining: 54
   RateLimit-Reset: 42
   ```
   `RateLimit-Reset` è il numero di secondi alla riapertura della finestra. Oltre uno dei due limiti la risposta è `429` con `Retry-After` (secondi da attendere) e gli header del limite superato:
   ```http
   HTTP/1.1 429 Too Many Requests
   Retry-After: 42
   ```
   ```json
   { "error": { "code": "RATE_LIMITED", "message": "Too many requests" } }
   ```
2. **Quota giornaliera** (della chiave e dell'attività), sul giorno UTC. Oltre la quota la risposta è `429` con codice `QUOTA_EXCEEDED` e `Retry-After` con i secondi fino a mezzanotte UTC, quando la quota riparte. Gli header `RateLimit-*` descrivono solo i limiti al minuto e **non** sono presenti su questa risposta:
   ```json
   { "error": { "code": "QUOTA_EXCEEDED", "message": "Quota exceeded" } }
   ```
   Una richiesta rifiutata da un limite al minuto non consuma alcuna quota giornaliera; una chiave che ha già esaurito la propria quota giornaliera è rifiutata subito e non consuma nulla dell'attività (non riduce la capacità delle altre chiavi); una richiesta rifiutata dalla quota giornaliera dell'attività ha già contato nella quota della propria chiave. `GET /me` mostra i tuoi limiti, il tetto dell'attività e quante richieste hai già fatto oggi.

Le **scritture** (catalogo, contatti e carte fedeltà) hanno un limite in più: **60 scritture al minuto per chiave, in totale** (in mancanza di un valore diverso concordato). Oltre il limite la risposta è `429` con `Retry-After`, prima ancora che il corpo della richiesta sia letto. Ogni richiesta, scritture comprese, conta nei limiti al minuto, nella quota giornaliera e nel conteggio d'uso della chiave.

Buone pratiche: rispetta `Retry-After`, non ripetere subito una richiesta respinta, e usa la paginazione con pagine ampie (fino a 100 elementi) invece di molte richieste piccole.

## Errori
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "limit", "issue": "maximum" }] } }
```
| Codice HTTP | `error.code` | Significato |
|---|---|---|
| `401` | `UNAUTHENTICATED` | chiave assente, non valida, scaduta o revocata, oppure accesso dell'attività non attivo |
| `403` | `FORBIDDEN` | la chiave non ha il permesso per questa operazione |
| `403` | `FEATURE_DISABLED` | la funzione dell'attività necessaria (per esempio il magazzino per le giacenze, la cassa per i reparti) non è attiva |
| `404` | `NOT_FOUND` | risorsa inesistente, o non accessibile con questa chiave, o percorso inesistente |
| `405` | `METHOD_NOT_ALLOWED` | metodo non previsto per la risorsa (metodi ammessi nell'header `Allow`) |
| `409` | `CONFLICT` | scrittura in conflitto con lo stato della risorsa (per esempio un prodotto nel cestino, una categoria ancora in uso, un `Idempotency-Key` già usato con un corpo diverso, oppure, **senza `details`**, una richiesta con la stessa `Idempotency-Key` ancora in elaborazione) |
| `412` | `PRECONDITION_FAILED` | la risorsa è cambiata dopo l'ultima lettura (`If-Match` non più valido) |
| `413` | `PAYLOAD_TOO_LARGE` | corpo oltre il limite (256 KB per un prodotto, 128 KB per una categoria, 64 KB per un contatto, 16 KB per una carta) |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | corpo non JSON |
| `422` | `VALIDATION_ERROR` | parametri o corpo non validi o non previsti (dettagli in `details`) |
| `429` | `RATE_LIMITED` / `QUOTA_EXCEEDED` | limite al minuto o quota giornaliera superati (della chiave o dell'attività) |
| `500` | `INTERNAL_ERROR` | errore del servizio; riprova più tardi |

I `details` di un `422` indicano il parametro o il campo del corpo (`field`) e il motivo (`issue`: per esempio `type`, `minimum`, `maximum`, `format`, `unknown`, `required`, `notAllowed`, `incorrect`). I messaggi non contengono mai dettagli interni.

Ogni risposta contiene l'header `X-Request-Id`: indicalo quando segnali un problema all'assistenza.

## Paginazione
Le liste restituiscono al massimo `limit` elementi (default 50, **massimo 100**) in ordine alfabetico per nome, e un cursore per la pagina successiva:
```json
{ "data": [ ... ], "page": { "limit": 50, "next": "eyJ2ZXIiOjEs..." } }
```
Per la pagina successiva passa `?cursor=<next>` con lo **stesso valore** ricevuto, senza interpretarlo né modificarlo; `next: null` indica l'ultima pagina. Per punti vendita e aziende gli unici parametri ammessi sono `limit` e `cursor`: ogni altro parametro (filtri, ordinamenti, ricerca) è rifiutato con `422`. Le liste del catalogo hanno parametri propri e un ordine proprio (vedi "Catalogo"). Un cursore alterato è rifiutato con `422`.
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/places?limit=100"
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/places?limit=100&cursor=eyJ2ZXIiOjEs..."
```
Le liste di listini e aliquote sono sempre complete (poche voci) e non hanno `page`.

## Endpoint

### GET /me
Descrive la chiave che sta chiamando, la sua attività, i suoi limiti e l'uso di oggi. Non richiede permessi. Utile per verificare la chiave e i suoi permessi.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/me
```
**Risposta** `200`
```json
{
  "data": {
    "key": {
      "id": "6650c0a1b2c3d4e5f6a7b8c9",
      "name": "Webshop",
      "prefix": "fc_pk_AbCdEf",
      "permissions": ["places:read", "companies:read"],
      "restrictions": { "companyIds": null, "placeIds": null },
      "expiresAt": null
    },
    "group": { "id": "665f1c2e9b1d4a0012ab34a1", "name": "Gruppo Esempio" },
    "limits": {
      "rateLimitPerMinute": 60,
      "dailyQuota": 10000,
      "group": { "rateLimitPerMinute": 120, "dailyQuota": 20000 }
    },
    "usageToday": { "calls": 42 }
  }
}
```
- `key.prefix` sono i primi caratteri della chiave, per riconoscerla (la chiave completa non è mai restituita).
- `restrictions`: elenchi degli identificativi delle aziende e dei punti vendita a cui la chiave è limitata, o `null` se non c'è restrizione.
- `expiresAt`: data di scadenza della chiave, o `null`.
- `limits`: i limiti della chiave e, in `group`, il tetto di tutte le chiavi dell'attività insieme.
- `usageToday.calls`: richieste contate oggi (giorno UTC) contro la quota, questa compresa.

### GET /places
Elenca i punti vendita dell'attività. **Permesso:** `places:read`. Parametri: `limit` (1–100, default 50), `cursor`.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/places?limit=2"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3421",
      "name": "Bar Roma",
      "companyId": "665f1c2e9b1d4a0012ab3411",
      "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
      "phone": "+39 02 1234567",
      "email": "bar@example.com",
      "status": "active",
      "timezone": "Europe/Rome"
    },
    {
      "id": "665f1c2e9b1d4a0012ab3422",
      "name": "Pizzeria Centro",
      "companyId": "665f1c2e9b1d4a0012ab3411",
      "address": { "street": "Corso Italia 10", "postcode": "10100", "city": "Torino", "province": "TO", "country": "IT" },
      "phone": null,
      "email": null,
      "status": "disabled",
      "timezone": "Europe/Rome"
    }
  ],
  "page": { "limit": 2, "next": "eyJ2ZXIiOjEs..." }
}
```
| Campo | Descrizione |
|---|---|
| `id` | identificativo del punto vendita |
| `name` | nome |
| `companyId` | identificativo dell'azienda a cui appartiene (`null` se non disponibile) |
| `address` | `street`, `postcode`, `city`, `province` (sigla), `country` (codice a due lettere); ogni parte può essere `null` |
| `phone`, `email` | contatti, `null` se assenti |
| `status` | `active` oppure `disabled` |
| `timezone` | fuso orario (per esempio `Europe/Rome`), `null` se non impostato |

I punti vendita eliminati o nel cestino non compaiono.

### GET /places/{placeId}
Un punto vendita. **Permesso:** `places:read`.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/places/665f1c2e9b1d4a0012ab3421
```
**Risposta** `200`
```json
{
  "data": {
    "id": "665f1c2e9b1d4a0012ab3421",
    "name": "Bar Roma",
    "companyId": "665f1c2e9b1d4a0012ab3411",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "phone": "+39 02 1234567",
    "email": "bar@example.com",
    "status": "active",
    "timezone": "Europe/Rome"
  }
}
```
Errori: `404` se il punto vendita non esiste, non è dell'attività della chiave o è fuori dalle sue restrizioni; `422` se l'identificativo non è valido.

### GET /companies
Elenca le aziende dell'attività. **Permesso:** `companies:read`. Parametri: `limit`, `cursor`.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/companies"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3411",
      "name": "Acme S.r.l.",
      "vatNumber": "01114601006",
      "fiscalCode": "01114601006",
      "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
      "email": "info@acme.example",
      "phone": "+39 02 1234567"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
| Campo | Descrizione |
|---|---|
| `id` | identificativo dell'azienda |
| `name` | ragione sociale |
| `vatNumber`, `fiscalCode` | partita IVA e codice fiscale, `null` se assenti |
| `address` | come per i punti vendita |
| `email`, `phone` | contatti, `null` se assenti |

Una chiave ristretta ad alcuni punti vendita vede le aziende di quei punti vendita; una ristretta ad alcune aziende, solo quelle. Le aziende eliminate o nel cestino non compaiono.

### GET /companies/{companyId}
Un'azienda. **Permesso:** `companies:read`. Risposta `200` con un oggetto `data` della stessa forma di un elemento di `GET /companies`; `404` se non esiste, non è dell'attività della chiave o è fuori dalle sue restrizioni; `422` se l'identificativo non è valido.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/companies/665f1c2e9b1d4a0012ab3411
```
**Risposta** `200`
```json
{
  "data": {
    "id": "665f1c2e9b1d4a0012ab3411",
    "name": "Acme S.r.l.",
    "vatNumber": "01114601006",
    "fiscalCode": "01114601006",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT" },
    "email": "info@acme.example",
    "phone": "+39 02 1234567"
  }
}
```

### GET /price-lists
I listini dell'attività. **Permesso:** `catalog:read`. Nessun parametro.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/price-lists
```
**Risposta** `200`
```json
{
  "data": [
    { "id": "Zk3vQ0aT9bX2mN7pLw4HcA", "name": "Listino base", "enabled": true, "isDefault": true },
    { "id": "Hq8wS2dK5nB1yR6eTz3MxP", "name": "Listino asporto", "enabled": false, "isDefault": false }
  ]
}
```
`enabled`: il listino è in uso; `isDefault`: è il listino predefinito (uno solo).

### GET /taxes
Le aliquote IVA dell'attività. **Permesso:** `catalog:read`. Nessun parametro.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/taxes
```
**Risposta** `200`
```json
{
  "data": [
    { "id": "n1P8xQwR2cV5tYb7KdLm0g", "rate": 22, "department": 1, "description": null, "vatNature": null },
    { "id": "e4Tj7uV0hC3sA9fGq2WbNy", "rate": 0, "department": 5, "description": "Esente art. 10", "vatNature": "N4" }
  ]
}
```
`rate` è la percentuale; `department` il reparto fiscale (o `null`); `vatNature` il codice di natura IVA (da `N1` a `N6.9`) per le aliquote a zero, altrimenti `null`.

### GET /currencies
Le valute dell'attività. **Permesso:** `catalog:read`. Nessun parametro.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/currencies
```
**Risposta** `200`
```json
{
  "data": [
    { "code": "EUR", "symbol": "€" },
    { "code": "USD", "symbol": "$" }
  ]
}
```
`code` è il codice di tre lettere (ISO 4217); `symbol` il simbolo da mostrare. L'elenco è completo (al più 10 voci), senza paginazione, e uguale per ogni chiave con il permesso, anche se ristretta a certe aziende o punti vendita: sono dati dell'attività.

### GET /measure-units
Le unità di misura dell'attività. **Permesso:** `catalog:read`. Nessun parametro.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/measure-units
```
**Risposta** `200`
```json
{
  "data": [
    { "id": "unita-pezzi", "value": "pz", "name": "pz" },
    { "id": "unita-chili", "value": "kg", "name": "kg" }
  ]
}
```
`value` è il testo dell'unità (come lo portano i prodotti); `name` è il nome da mostrare, oggi uguale a `value`. L'elenco è completo (al più 50 voci), senza paginazione, e uguale per ogni chiave con il permesso.

## Catalogo

Il catalogo dell'attività: prodotti (compresi servizi e varianti), categorie, marche, gruppi di attributi, reparti e giacenze. Si legge con `catalog:read` e, per prodotti e categorie, si scrive con `catalog:write`. Marche, gruppi di attributi, reparti e giacenze sono **solo in lettura**.

### Convenzioni

- **Prezzi in centesimi interi, IVA inclusa.** Ogni regola di prezzo ha `grossCents` (per esempio `1999` per 19,99 euro; da 0 a 100 000 000 000) e l'aliquota che la governa (`taxId`, come in `GET /taxes`). In lettura trovi anche `taxRatePercent` (sola lettura). In scrittura mandi `grossCents` e `taxId`: l'importo senza IVA lo calcola Flood Cloud. Le conversioni sono esatte al centesimo (un importo memorizzato con una frazione di centesimo si legge arrotondato e, se lo rimandi invariato, resta quello memorizzato); se rimandi una regola come l'hai letta (senza `taxRatePercent`) non cambia nulla.
- **Stato.** Prodotti, categorie, marche e reparti hanno `status`: `active`, `disabled` (disattivato) e, solo per i prodotti, `trashed` (nel cestino). Si scrive `active` o `disabled`; per cestinare e ripristinare un prodotto ci sono due endpoint dedicati.
- **Lingue.** I testi (`name`, `description`…) sono oggetti per lingua: `{ "it": "Acqua", "en": "Water" }`. Alla creazione serve almeno il nome nella prima lingua dell'attività; le lingue non attive dell'attività sono rifiutate.
- **Versioni (`ETag` e `If-Match`).** Ogni risposta che contiene un prodotto, una categoria, una marca, un gruppo di attributi o un reparto ha l'header `ETag`. Per **modificare**, cestinare o ripristinare invia `If-Match` con l'`ETag` che hai letto: se la voce è cambiata nel frattempo la risposta è `412` e devi rileggerla. Senza `If-Match`, o con un valore non valido, è `422`.
- **Creazioni idempotenti (`Idempotency-Key`).** Le creazioni (`POST /products`, `POST /categories`) richiedono l'header `Idempotency-Key` con un UUID generato da te: se non sai se la richiesta è andata a buon fine, ripetila con la **stessa chiave e lo stesso corpo** e ricevi la stessa risposta della prima volta, senza creare un duplicato. La stessa chiave con un corpo diverso è `409`. Le chiavi valgono 24 ore e sono legate alla tua chiave API.
- **I campi che non vedi restano invariati.** Una scrittura cambia solo ciò che invii. Se rimandi una voce come l'hai letta (anche con una chiave ristretta) non cambia nulla e l'`ETag` resta lo stesso: i dati che l'API non mostra (per esempio la quantità caricata dei codici a barre, i dati di produzione e di sala di un punto vendita, la portata del menu), i riferimenti a prodotti che la tua chiave non raggiunge (anche se nel cestino) nelle liste di varianti, menu e scelte, e l'importo esatto di un prezzo il cui valore arrotondato al centesimo è quello che rimandi, **restano come sono**. Per togliere un riferimento a un prodotto che non raggiungi non c'è modo: chiedilo a chi amministra l'attività.
- **Cosa non c'è mai.** Costi, fornitori, immagini, postazioni di stampa delle comande, impostazioni di sala e dati interni non compaiono in lettura e sono rifiutati in scrittura (`422`, `unknown`). Non esistono l'eliminazione definitiva di un prodotto, lo svuotamento del cestino, la duplicazione e le scritture su marche, gruppi di attributi, reparti e giacenze.

### Catalogo: il perimetro della chiave

La chiave vede e scrive il catalogo **come un amministratore** dei punti vendita a cui è ristretta:

- **Chiave senza restrizioni** (tutta l'attività): come un amministratore dell'attività. Legge tutto e modifica per intero ogni prodotto e ogni categoria, anche quelli "per tutti" i punti vendita.
- **Chiave ristretta a punti vendita o ad aziende** (per le aziende contano i loro punti vendita): vede solo le voci disponibili **nei suoi punti vendita** o **per tutti** i punti vendita; una voce disponibile solo in altri punti vendita non esiste per lei (`404`). In scrittura:
  - una voce disponibile **solo nei suoi punti vendita** si modifica per intero, si cestina e (per le categorie) si elimina;
  - una voce **condivisa** con altri punti vendita, o disponibile **per tutti**, si modifica solo nei **dati dei suoi punti vendita** (per i prodotti la sezione `places`); per ogni altro campo la risposta è `403` con il nome del campo in `details` (`{ "field": "name", "issue": "notAllowed" }`). Il campo `editable` dice se la chiave può modificare la voce per intero;
  - una nuova voce deve dichiarare **i suoi punti vendita** (`places`) e solo punti vendita della chiave (altrimenti `403`); una voce "per tutti" non si può creare;
  - **eccezione:** se l'attività ha **un solo punto vendita** (fuori dal cestino) le voci "per tutti" sono interamente sue e se ne possono creare. Appena nasce un secondo punto vendita tornano valide le regole sopra.
- Una chiave le cui restrizioni non corrispondono ad alcun punto vendita attivo non vede il catalogo (`404`).
- Dei dati per punto vendita (`places`, giacenze) la chiave riceve **solo quelli dei suoi punti vendita**. Gli identificativi di altri prodotti (modificatori, scelte dei menu) compaiono solo se il prodotto è raggiungibile dalla chiave.

### Catalogo: che cosa non è ristretto

- Gli identificativi delle **categorie** (`categoryIds` dei prodotti, `modifierCategoryIds`, `menu[].categoryId`, `modifierChoices[].categoryId`) **non sono filtrati** per perimetro, come per un amministratore di un punto vendita: la chiave può leggerli e usarli anche se la categoria è di altri punti vendita (la categoria stessa, se non è nel suo perimetro, risponde `404`).
- Gli **avvisi sui duplicati** (`warnings`: codice, PLU, codice a barre già usati) considerano **tutti i prodotti dell'attività**, anche quelli fuori dal perimetro della chiave: segnalano che un valore è già usato, non quale prodotto lo usa.
- **`DELETE /categories/{categoryId}` non richiede `If-Match`**: elimina la categoria che esiste in quel momento (se è usata la risposta è comunque `409`).

### Catalogo: aggiornamento incrementale

Gli elenchi del catalogo sono ordinati **dal meno recente al più recente** per data di modifica (`updatedAt`), a pagine con cursore, e accettano `updatedSince` (un istante ISO 8601, per esempio `2026-11-24T09:30:00.000Z`, oppure solo la data).

- **Senza `updatedSince`**: solo le voci **attive** (per i prodotti, non nel cestino). È la lettura per il primo scaricamento.
- **Con `updatedSince`**: **ogni voce modificata da quell'istante in poi (compreso)**, **anche quelle disattivate (`status: "disabled"`) e, per i prodotti, quelle nel cestino (`status: "trashed"`)**: sono il segnale per toglierle dalla tua copia.

Procedura: scarica tutto a pagine fino a `page.next: null`; conserva il più grande `updatedAt` visto; a ogni aggiornamento richiedi `updatedSince=<quel valore>`. La voce con quello stesso `updatedAt` torna anche nella lettura successiva: riconoscila per `id`. Una voce modificata mentre leggi le pagine passa in fondo all'elenco: la rivedrai, non la perdi. Per ogni voce ricevuta: se `status` non è `active`, toglila; altrimenti sostituiscila.

**Attenzione:** una voce **eliminata per sempre** (categorie, marche, gruppi di attributi) o che esce dal perimetro della tua chiave non compare nell'aggiornamento incrementale. Fai una **rilettura completa periodica** (per esempio ogni notte): ricostruisci l'elenco e scarta gli identificativi non più presenti.

### GET /products
Elenca i prodotti, **interi**. **Permesso:** `catalog:read`. Parametri: `limit` (1–50, default 25), `cursor`, `family` (`products`, `services`, `tgm` per tabacchi, giochi e monopoli, `modifiers` per le varianti; senza, tutte), `updatedSince`, `ecommerce=true` (solo i prodotti disponibili per l'e-commerce), `onlineOrders=true` (solo i prodotti ordinabili con `POST /orders`). Senza `updatedSince` ricevi i prodotti **attivi e non nel cestino**.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/products?limit=1&family=products"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3501",
      "family": "products",
      "type": "product",
      "isModifier": false,
      "status": "active",
      "code": "ACQ-05",
      "name": { "it": "Acqua naturale 0,5 l" },
      "shortName": { "it": "Acqua 0,5" },
      "description": { "it": "Bottiglia in PET" },
      "shortDescription": { "it": "" },
      "favorite": false,
      "generic": false,
      "noDiscount": false,
      "brandId": "665f1c2e9b1d4a0012ab3601",
      "categoryIds": ["665f1c2e9b1d4a0012ab3701"],
      "attributeIds": [],
      "position": null,
      "availability": { "pos": true, "warehouse": true, "ecommerce": true },
      "featured": false,
      "validFrom": null,
      "validTo": null,
      "loadUnit": "pz",
      "unloadUnit": "pz",
      "conversionRatio": 1,
      "barcodes": [{ "value": "8000000000001", "saleQuantity": 1 }],
      "prices": [
        {
          "id": "Zk3vQ0aT9bX2mN7pLw4HcA",
          "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB",
          "currency": "EUR",
          "taxId": "n1P8xQwR2cV5tYb7KdLm0g",
          "taxRatePercent": 22,
          "grossCents": 120,
          "discountPercent": 0,
          "validFrom": null,
          "validTo": null,
          "dailyFrom": null,
          "dailyTo": null,
          "weekDays": [],
          "fromQuantity": 1,
          "maxSaleQuantity": null
        }
      ],
      "places": [{ "placeId": "665f1c2e9b1d4a0012ab3421", "favorite": true, "position": null }],
      "menu": [],
      "modularPriceRule": null,
      "shipping": { "width": null, "height": null, "depth": null, "weight": null },
      "editable": true,
      "trashedAt": null,
      "createdAt": "2024-03-01T09:00:00.000Z",
      "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 1, "next": "eyJ2ZXIiOjEs..." }
}
```
- `places`: i punti vendita **della chiave** in cui il prodotto è disponibile; **vuoto** = disponibile per tutti i punti vendita.
- `prices`: una voce per regola di prezzo. `fromQuantity` è la quantità minima da cui vale (prezzi a scaglioni); `validFrom`/`validTo` un periodo; `dailyFrom`/`dailyTo` una fascia oraria (`HH:mm`); `weekDays` i giorni (0 = domenica … 6 = sabato; vuoto = tutti); `discountPercent` lo sconto in percentuale.
- I campi che dipendono da funzioni dell'attività (`plu`, `duration`, `maxConcurrent`, `availability`, `featured`, `scaleType`, `loadUnit`, `unloadUnit`, `conversionRatio`, gli elenchi di modificatori…) compaiono solo se l'attività ha la funzione.
- `modifier` (solo per le varianti), `requiredModifierIds`, `modifierIds`, `excludedModifierIds`, `modifierCategoryIds`, `menu` e `modifierChoices` descrivono varianti e menu; gli identificativi di altri prodotti sono solo quelli raggiungibili dalla chiave.

### GET /products/{productId}
Un prodotto, con l'header `ETag`. **Permesso:** `catalog:read`. Un prodotto nel cestino si legge, con `status: "trashed"` e `trashedAt`. In più, `warnings` segnala un codice, un PLU o un codice a barre che altri prodotti usano già (la scrittura riesce comunque):
```json
{ "data": { "id": "665f1c2e9b1d4a0012ab3501", "status": "active", "code": "ACQ-05", "warnings": [{ "field": "barcodes.0", "issue": "duplicate" }] } }
```
*(risposta abbreviata: contiene tutti i campi del prodotto, come in elenco)*. `404` se il prodotto non esiste o non è nel perimetro della chiave.

### GET /products/{productId}/stock e GET /stock
Le giacenze, **in sola lettura**, per punto vendita e deposito. **Permesso:** `catalog:read`. Disponibili se l'attività ha la funzione di magazzino (altrimenti `403` con codice `FEATURE_DISABLED`). Solo i punti vendita della chiave.
- `GET /products/{productId}/stock`: le giacenze di un prodotto.
- `GET /stock`: a pagine (`limit` 1–50, default 25, `cursor`), i prodotti che movimentano il magazzino e non sono nel cestino.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" https://<host>/public/v1/products/665f1c2e9b1d4a0012ab3501/stock
```
**Risposta** `200`
```json
{
  "data": {
    "productId": "665f1c2e9b1d4a0012ab3501",
    "code": "ACQ-05",
    "updatedAt": "2026-11-20T09:00:00.000Z",
    "stock": [
      { "placeId": "665f1c2e9b1d4a0012ab3421", "storageId": "665f1c2e9b1d4a0012ab3801", "quantity": 48, "min": 12, "max": 96, "location": "A1" }
    ]
  }
}
```
`quantity` è la quantità in giacenza nell'unità di carico del prodotto; `min`, `max` e `location` possono essere `null`. `updatedAt` è la data dell'ultima modifica del **prodotto**: le giacenze si muovono con il magazzino, quindi per tenerle allineate rileggi periodicamente `GET /stock` invece di affidarti a `updatedSince`.

### POST /products
Crea un prodotto. **Permesso:** `catalog:write`. Richiede `Idempotency-Key`. Il corpo ha come unico campo obbligatorio `name`; ogni altro campo è facoltativo. Campi ammessi: `type` (`product`, `service`, `exempt`, `tobaccos`, `games`, `monopoly`), `status` (`active`/`disabled`), `code`, `plu`, `barcodes` (`[{ "value", "saleQuantity" }]`, senza valori ripetuti), `favorite`, `generic`, `noDiscount`, `brandId`, `categoryIds`, `attributeIds`, `position`, `duration`, `maxConcurrent`, `availability`, `featured`, `validFrom`, `validTo`, `shortName`, `description`, `shortDescription`, `prices`, `places`, `shipping`, `scaleType`, `loadUnit`, `unloadUnit`, `conversionRatio`, e per varianti e menu `isModifier`, `modifier`, `requiredModifierIds`, `modifierIds`, `excludedModifierIds`, `modifierCategoryIds`, `menu`, `modifierChoices`, `modularPriceRule`. Ogni campo che non è in questo elenco è rifiutato con `422` (`unknown`). Un campo che dipende da una funzione che l'attività non ha è rifiutato con `422` (`notAllowed`).

Un prezzo si scrive così:
```json
{ "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "currency": "EUR", "taxId": "n1P8xQwR2cV5tYb7KdLm0g", "grossCents": 120, "discountPercent": 0, "fromQuantity": 1 }
```
`id` si omette in creazione; `validFrom`/`validTo`, `dailyFrom`/`dailyTo`, `weekDays`, `maxSaleQuantity` sono facoltativi.

**Richiesta**
```sh
curl -X POST https://<host>/public/v1/products \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": { "it": "Acqua naturale 0,5 l" },
    "code": "ACQ-05",
    "barcodes": [{ "value": "8000000000001", "saleQuantity": 1 }],
    "categoryIds": ["665f1c2e9b1d4a0012ab3701"],
    "prices": [{ "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "currency": "EUR", "taxId": "n1P8xQwR2cV5tYb7KdLm0g", "grossCents": 120 }],
    "places": [{ "placeId": "665f1c2e9b1d4a0012ab3421", "favorite": true }]
  }'
```
**Risposta** `201` con l'header `Location: /public/v1/products/665f1c2e9b1d4a0012ab3501` e l'`ETag` della versione; il corpo è il prodotto completo (come in `GET /products/{productId}`).

Errori: `403` (punti vendita non della chiave, o prodotto "per tutti" non consentito alla chiave), `422` (campi non validi, listino o aliquota inesistenti, riferimenti non validi, lingua non attiva), `413`, `415`, `429`.

### PATCH /products/{productId}
Modifica un prodotto. **Permesso:** `catalog:write`. Richiede `If-Match`. Corpo: uno o più campi di quelli della creazione (almeno uno). I testi per lingua si fondono (`{ "it": null }` toglie una lingua); gli altri campi sostituiscono il valore, e `prices`, `barcodes`, `places` e gli elenchi di identificativi sostituiscono **l'intera lista** (con una chiave ristretta, `places` sostituisce solo i punti vendita della chiave e lascia quelli degli altri): per cambiare un prezzo rimanda tutte le regole (con `id` quelle che esistono, senza `id` quelle nuove; una regola non rimandata è tolta). Una modifica che non cambia nulla non scrive nulla e risponde con la stessa versione.

**Richiesta**
```sh
curl -X PATCH https://<host>/public/v1/products/665f1c2e9b1d4a0012ab3501 \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H 'If-Match: "ofQyXEWYuR1LURZT2EB4zAb4gmcNZ2kptw2o6mGKnOE"' \
  -H "Content-Type: application/json" \
  -d '{ "prices": [{ "id": "Zk3vQ0aT9bX2mN7pLw4HcA", "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "currency": "EUR", "taxId": "n1P8xQwR2cV5tYb7KdLm0g", "grossCents": 130 }] }'
```
**Risposta** `200` con il prodotto aggiornato e il nuovo `ETag`.

Errori: `403` (campo non modificabile dalla chiave su una voce condivisa), `404`, `409` (il prodotto è nel cestino o è cambiato mentre si scriveva), `412`, `422`, `429`.

### POST /products/{productId}/trash e POST /products/{productId}/restore
Sposta un prodotto nel cestino, o lo toglie dal cestino. **Permesso:** `catalog:write`. Richiedono `If-Match`; nessun corpo. Rispondono `200` con il prodotto (`status: "trashed"` oppure di nuovo `active`/`disabled`) e il nuovo `ETag`. `409` se il prodotto è già nel cestino (o non lo è), `412`, `403`, `404`. Un prodotto nel cestino non si modifica e non compare negli elenchi senza `updatedSince`. **Non esiste** l'eliminazione definitiva.

### GET /categories
Elenca le categorie. **Permesso:** `catalog:read`. Parametri: `limit` (1–100, default 50), `cursor`, `updatedSince`, `onlineOrders=true` (solo le categorie del menu online). Senza `updatedSince`, solo le categorie attive.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/categories?limit=50"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3701",
      "name": { "it": "Bevande" },
      "description": { "it": "" },
      "status": "active",
      "parentId": null,
      "position": 1,
      "availability": { "pos": true, "ecommerce": true },
      "noDiscount": false,
      "requiresLegalAge": false,
      "featured": false,
      "places": [{ "placeId": "665f1c2e9b1d4a0012ab3421", "position": 1 }],
      "editable": true,
      "createdAt": "2024-03-01T09:00:00.000Z",
      "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
`parentId` è la categoria madre (`null` per una categoria radice). `places` vuoto = per tutti i punti vendita.

### GET /categories/tree
L'albero compatto delle categorie raggiungibili dalla chiave, con `ETag` debole e risposta `304` a `If-None-Match`. **Permesso:** `catalog:read`. Nessun parametro. `409` in un'attività con troppe categorie: usa l'elenco.
```json
{ "data": [{ "id": "665f1c2e9b1d4a0012ab3701", "name": "Bevande", "parentId": null, "position": 1, "status": "active", "children": [] }] }
```
`name` è nella prima lingua dell'attività.

### GET /categories/{categoryId}
Una categoria, con `ETag` (stessa forma dell'elenco). **Permesso:** `catalog:read`. `404` se non esiste o non è nel perimetro.

### POST /categories
Crea una categoria. **Permesso:** `catalog:write`. Richiede `Idempotency-Key`. Obbligatorio `name`. Campi ammessi: `description`, `status`, `parentId`, `position`, `availability` (`pos`, `ecommerce`), `noDiscount`, `requiresLegalAge`, `featured`, `tobacco`, `modifierIds`, `modifierCategoryIds`, `places` (`[{ "placeId", "position" }]`). Gli altri campi sono rifiutati (`422`, `unknown`).

**Richiesta**
```sh
curl -X POST https://<host>/public/v1/categories \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{ "name": { "it": "Bibite" }, "parentId": "665f1c2e9b1d4a0012ab3701", "places": [{ "placeId": "665f1c2e9b1d4a0012ab3421" }] }'
```
**Risposta** `201`, `Location: /public/v1/categories/<id>`, `ETag`, e la categoria nel corpo. Errori: `403`, `422` (per esempio un `parentId` inesistente o che creerebbe un ciclo), `429`.

### PATCH /categories/{categoryId}
Modifica una categoria. **Permesso:** `catalog:write`. Richiede `If-Match`; almeno un campo. `422` se la modifica creerebbe un ciclo di categorie. `403`, `404`, `412`.

### DELETE /categories/{categoryId}
Elimina una categoria **per sempre**. **Permesso:** `catalog:write`. Risponde `204`. `409` se qualcosa la usa (una categoria figlia o un prodotto): sposta o togli prima i riferimenti; non c'è eliminazione a cascata. `403` per una categoria condivisa o "per tutti" (con una chiave ristretta), `404`.

### GET /brands e GET /brands/{brandId}
Le marche. **Permesso:** `catalog:read`. Parametri: `limit` (1–100, default 50), `cursor`, `updatedSince`. Solo lettura.
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3601",
      "name": { "it": "Acme" },
      "description": { "it": "" },
      "status": "active",
      "placeIds": [],
      "createdAt": "2024-03-01T09:00:00.000Z",
      "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
`placeIds` vuoto = per tutti i punti vendita. Il dettaglio ha la stessa forma, con l'`ETag`.

### GET /attribute-groups e GET /attribute-groups/{attributeGroupId}
I gruppi di attributi (per esempio "Taglie") con i loro attributi, a cui i prodotti si riferiscono con `attributeIds`. **Permesso:** `catalog:read`. Parametri come le marche. Solo lettura.
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3901",
      "name": { "it": "Taglie" },
      "attributes": [
        { "id": "a1b2c3d4e5f6", "name": { "it": "S" } },
        { "id": "f6e5d4c3b2a1", "name": { "it": "M" } }
      ],
      "createdAt": null,
      "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
I gruppi di attributi non hanno `status`: non possono essere disattivati.

### GET /departments e GET /departments/{departmentId}
I reparti di cassa. **Permesso:** `catalog:read`. Parametri come le marche. Solo lettura. Disponibili se l'attività ha la funzione di cassa (altrimenti `403` `FEATURE_DISABLED`).
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab3a01",
      "code": 1,
      "name": { "it": "Alimentari" },
      "description": { "it": "" },
      "status": "active",
      "taxId": "n1P8xQwR2cV5tYb7KdLm0g",
      "taxRatePercent": 22,
      "noDiscount": false,
      "placeIds": [],
      "createdAt": "2024-03-01T09:00:00.000Z",
      "updatedAt": "2026-11-20T09:00:00.000Z"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```

## Contatti

I contatti dell'attività (clienti, fornitori e altri) e i loro gruppi. Si leggono con `contacts:read` e si scrivono con `contacts:write`. I gruppi di contatti sono **solo in lettura**. I contatti sono dell'attività intera: anche una chiave ristretta ad aziende o punti vendita li vede e li modifica tutti.

### Che cosa contiene un contatto

```json
{
  "id": "665f1c2e9b1d4a0012ab5001",
  "code": "K-0042",
  "customer": true,
  "supplier": false,
  "displayName": "Mario Rossi",
  "contactGroupId": "665f1c2e9b1d4a0012ab5101",
  "person": {
    "firstName": "Mario",
    "lastName": "Rossi",
    "taxCode": "RSSMRA80A01F205X",
    "birthDate": "1980-01-01",
    "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "countryCode": "IT", "areaCode": "MI" },
    "phones": ["+39 02 123456"],
    "emails": ["mario@example.com"],
    "discountPercent": 10,
    "associatedCompanyId": null
  },
  "company": {
    "name": "",
    "vatNumber": "",
    "taxCode": "",
    "address": { "street": "", "postcode": "", "city": "", "countryCode": null, "areaCode": null },
    "phones": [],
    "emails": [],
    "faxes": [],
    "discountPercent": null
  },
  "fidelityCards": [
    { "code": "CARD-1", "advanced": false, "points": 120 },
    { "code": "GOLD-9", "advanced": true, "card": { "cardId": "665f1c2e9b1d4a0012ab6001", "cardType": { "id": "Zk3vQ0aT9bX2mN7pLw4HcB", "name": "Prepagata" }, "enabled": true, "balance": 12.5, "totalPoints": 40 } }
  ],
  "trashed": false,
  "createdAt": "2024-03-01T09:00:00.000Z",
  "updatedAt": "2026-11-20T09:00:00.000Z"
}
```
- `displayName` è la ragione sociale, oppure nome e cognome. Un contatto ha un nome o una ragione sociale.
- **Carte.** Una carta semplice ha il saldo dei punti (`points`). Una carta **avanzata** (con credito e raccolte punti: vedi "Carte fedeltà") è indicata da `advanced: true`; il suo dettaglio (`card`) c'è **solo se la chiave ha anche `fidelityCards:read`**.
- **Che cosa non c'è mai:** il listino del contatto, i dati di fatturazione elettronica, le note, i listini del fornitore, i servizi, i dati dell'account del cliente e gli avvisi sui duplicati. In scrittura questi campi sono rifiutati (`422`, `unknown`) e **restano come sono**.
- Una scrittura cambia solo ciò che invii: gli oggetti `person` e `company` e gli indirizzi si fondono campo per campo; `phones`, `emails`, `faxes` e `fidelityCards` sostituiscono **l'intera lista**.
- **Versioni (`ETag` e `If-Match`)** e **creazioni idempotenti (`Idempotency-Key`, valida 24 ore e legata alla tua chiave API)** funzionano come nel catalogo.

### GET /contacts
Elenca i contatti, **interi**. **Permesso:** `contacts:read`. Parametri (nessun altro è ammesso):

| Parametro | Significato |
|---|---|
| `limit` | 1–50, default 25 |
| `cursor` | il valore `page.next` ricevuto, senza modificarlo |
| `sort` | `displayName` (default), `lastName`, `companyName`, `email`, `updatedAt`; con `-` davanti l'ordine è inverso. I testi si ordinano come la risposta li mostra; un contatto senza il valore viene prima in ordine crescente e ultimo in ordine decrescente |
| `q` | ricerca: testo contenuto in nome, cognome o ragione sociale, oppure codice, codice fiscale, partita IVA, codice carta o e-mail uguali |
| `kind` | `customers`, `suppliers`, `others` o `all` (default) |
| `contactGroupId` | solo i contatti di quel gruppo |
| `trashed` | `true`: solo i contatti nel cestino; `false`: solo gli altri |
| `updatedSince` | istante ISO 8601 (o solo la data): aggiornamento incrementale |

Senza `updatedSince` e senza `trashed` si leggono i contatti **non nel cestino**. Con `updatedSince` si leggono **tutti i contatti modificati da quell'istante in poi (compreso)**, **anche quelli nel cestino** (`trashed: true`: toglili dalla tua copia), in ordine di modifica dal meno recente, salvo `sort`. Procedura come per il catalogo: scarica tutto a pagine, conserva il più grande `updatedAt`, ripeti con `updatedSince=<quel valore>`; riconosci per `id` il contatto con lo stesso `updatedAt`. **Un contatto eliminato per sempre dall'attività non compare**: fai una rilettura completa periodica.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/contacts?kind=customers&updatedSince=2026-11-24T09:30:00.000Z&limit=25"
```
**Risposta** `200`
```json
{
  "data": [ { "id": "665f1c2e9b1d4a0012ab5001", "code": "K-0042", "customer": true, "supplier": false, "displayName": "Mario Rossi", "contactGroupId": null, "person": { "...": "come sopra" }, "company": { "...": "come sopra" }, "fidelityCards": [], "trashed": false, "createdAt": "2024-03-01T09:00:00.000Z", "updatedAt": "2026-11-25T08:00:00.000Z" } ],
  "page": { "limit": 25, "next": null }
}
```

### GET /contacts/{contactId}
Un contatto, con l'header `ETag`. **Permesso:** `contacts:read`. `404` se non esiste o è di un'altra attività; un contatto nel cestino si legge, con `trashed: true`.

### POST /contacts
Crea un contatto. **Permesso:** `contacts:write`. Richiede `Idempotency-Key`. Tutti i campi sono facoltativi, ma serve un nome (`person.firstName`) o una ragione sociale (`company.name`). Campi ammessi: `code`, `customer`, `supplier`, `contactGroupId`, `person` (`firstName`, `lastName`, `taxCode`, `birthDate`, `address`, `phones`, `emails`, `discountPercent`, `associatedCompanyId`), `company` (`name`, `vatNumber`, `taxCode`, `address`, `phones`, `emails`, `faxes`, `discountPercent`), `fidelityCards` (`[{ "code": "…" }]`: i codici delle carte, da 1 a 64 caratteri, senza `|`). **Aggiungere o togliere il codice di una carta avanzata** (vedi "Carte fedeltà") richiede **anche `fidelityCards:write`**: senza, la richiesta è `403` e non scrive nulla; i codici delle carte semplici richiedono il solo `contacts:write`. Ogni altro campo è rifiutato con `422` (`unknown`). Un codice, un codice fiscale o una partita IVA già usati da altri contatti **non** sono un errore e non vengono segnalati.

**Richiesta**
```sh
curl -X POST https://<host>/public/v1/contacts \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{
    "code": "K-0042",
    "customer": true,
    "person": { "firstName": "Mario", "lastName": "Rossi", "emails": ["mario@example.com"], "address": { "street": "Via Roma 1", "city": "Milano", "postcode": "20100", "countryCode": "IT", "areaCode": "MI" } },
    "fidelityCards": [{ "code": "CARD-1" }]
  }'
```
**Risposta** `201` con l'header `Location: /public/v1/contacts/665f1c2e9b1d4a0012ab5001`, l'`ETag` e il contatto completo (come in `GET /contacts/{contactId}`).

Errori: `422` (campi non validi o non previsti, gruppo di contatti, azienda associata, paese o provincia inesistenti), `409` (`Idempotency-Key` già usato con un corpo diverso), `403`, `413`, `415`, `429`.

### PATCH /contacts/{contactId}
Modifica un contatto. **Permesso:** `contacts:write`. Richiede `If-Match`. Corpo: uno o più campi di quelli della creazione (almeno uno). Una modifica che non cambia nulla non scrive nulla e risponde con la stessa versione.

**Richiesta**
```sh
curl -X PATCH https://<host>/public/v1/contacts/665f1c2e9b1d4a0012ab5001 \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H 'If-Match: "ofQyXEWYuR1LURZT2EB4zAb4gmcNZ2kptw2o6mGKnOE"' \
  -H "Content-Type: application/json" \
  -d '{ "person": { "address": { "city": "Torino" }, "phones": ["+39 011 123456"] } }'
```
**Risposta** `200` con il contatto aggiornato e il nuovo `ETag`. Errori: `404`, `409` (il contatto è nel cestino o è cambiato mentre si scriveva), `412`, `422`, `403`, `429`.

### POST /contacts/{contactId}/trash e POST /contacts/{contactId}/restore
Sposta un contatto nel cestino, o lo toglie dal cestino. **Permesso:** `contacts:write`. Richiedono `If-Match`; nessun corpo. Rispondono `200` con il contatto (`trashed: true`, oppure di nuovo `false`) e il nuovo `ETag`. `409` se il contatto è già nel cestino (o non lo è), `412`, `404`. Un contatto nel cestino non si modifica. **Non esiste** l'eliminazione definitiva.

### GET /contact-groups e GET /contact-groups/{contactGroupId}
I gruppi di contatti. **Permesso:** `contacts:read`. Solo lettura. Parametri della lista: `limit` (1–100, default 50), `cursor`, `sort` (`name`, default, o `updatedAt`, anche con `-`), `q` (testo nel nome). Ogni risposta con un gruppo ha l'`ETag`.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/contact-groups?limit=50"
```
**Risposta** `200`
```json
{
  "data": [ { "id": "665f1c2e9b1d4a0012ab5101", "name": "Clienti vip", "discountPercent": 5 } ],
  "page": { "limit": 50, "next": null }
}
```
`discountPercent` è `null` se il gruppo non ha sconto. Il listino del gruppo non è mai mostrato.

## Carte fedeltà

Le carte fedeltà **avanzate**: carte con un tipo, uno stato, un credito prepagato e punti su una o più raccolte. Si leggono con `fidelityCards:read` e si scrivono con `fidelityCards:write`. Sono dell'attività intera, senza restrizioni di azienda o punto vendita. **Non esiste l'eliminazione di una carta.** I punti delle carte semplici di un contatto si leggono nel contatto (vedi "Contatti") e non si modificano da qui.

- **Importi.** Il credito (`balance`) è in unità di valuta con due decimali (per esempio `25.5`), come nelle risposte; è presente solo nelle carte di un tipo prepagato. I punti sono interi per raccolta; `totalPoints` somma quelli delle raccolte attive in questo momento.
- **Una scrittura risponde con la carta scritta, saldi compresi**, anche se la chiave non ha `fidelityCards:read`: chi può creare o rettificare vede il risultato della propria operazione.
- **Creare una carta con un codice già presente su dei contatti la collega a quei contatti** (un contatto "ha" una carta per il suo codice): con `contactIds` li si aggiungono ad altri.
- **I contatti di una carta** (`contacts`, `contact`) compaiono **solo se la chiave ha anche `contacts:read`**, e solo con `id` e `displayName`; altrimenti c'è soltanto `contactsCount`.
- **Versioni.** Le risposte con una carta hanno l'`ETag`, da usare come `If-Match` per cambiarne il tipo o lo stato. Credito e punti si muovono con le rettifiche e **non** cambiano la versione.

```json
{
  "id": "665f1c2e9b1d4a0012ab6001",
  "code": "GOLD-9",
  "cardType": { "id": "Zk3vQ0aT9bX2mN7pLw4HcB", "name": "Prepagata", "enabled": true, "prepaid": true, "pointsCollect": true },
  "enabled": true,
  "balance": 12.5,
  "points": [ { "collectionId": "n1P8xQwR2cV5tYb7KdLm0g", "name": "Raccolta punti", "points": 40, "active": true } ],
  "totalPoints": 40,
  "contactsCount": 1,
  "contacts": [ { "id": "665f1c2e9b1d4a0012ab5001", "displayName": "Mario Rossi" } ],
  "createdAt": "2026-01-10T09:00:00.000Z",
  "updatedAt": "2026-01-10T09:00:00.000Z"
}
```

### GET /fidelity-cards
Elenca le carte. **Permesso:** `fidelityCards:read`. Parametri: `limit` (1–100, default 50), `cursor`, `sort` (`code`, default, `createdAt`, `updatedAt`; anche con `-`), `q` (il codice della carta; con `contacts:read` anche un testo nel nome di un contatto che la possiede, anche «nome cognome» in qualsiasi ordine), `cardTypeId`, `enabled` (`true`/`false`).

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/fidelity-cards?q=GOLD&limit=50"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab6001",
      "code": "GOLD-9",
      "cardType": { "id": "Zk3vQ0aT9bX2mN7pLw4HcB", "name": "Prepagata" },
      "enabled": true,
      "balance": 12.5,
      "totalPoints": 40,
      "contactsCount": 1,
      "contact": { "id": "665f1c2e9b1d4a0012ab5001", "displayName": "Mario Rossi" },
      "createdAt": "2026-01-10T09:00:00.000Z"
    }
  ],
  "page": { "limit": 50, "next": null }
}
```
`contact` (il primo contatto della carta) c'è solo con `contacts:read`.

### GET /fidelity-cards/{cardId}
Una carta, con l'`ETag`. **Permesso:** `fidelityCards:read`. `404` se non esiste o è di un'altra attività.

### GET /fidelity-cards/{cardId}/movements
La storia della carta, dal movimento più recente. **Permesso:** `fidelityCards:read`. Parametri: `limit` (1–100, default 50), `cursor`.
```json
{
  "data": [
    { "id": "665f1c2e9b1d4a0012ab7001", "date": "2026-11-25T10:00:00.000Z", "type": "manually", "balance": 3, "points": 0, "collection": null, "operator": { "kind": "apiKey", "name": "Webshop" } },
    { "id": "665f1c2e9b1d4a0012ab7002", "date": "2026-01-10T09:00:00.000Z", "type": "manually", "balance": 20, "points": 0, "collection": null, "operator": { "kind": "user", "name": "Anna Bianchi" } }
  ],
  "page": { "limit": 50, "next": null }
}
```
`balance` e `points` hanno il segno del movimento (un movimento di solo credito ha `points: 0`, uno di soli punti ha `balance: 0` e la `collection`). `operator` è chi ha eseguito il movimento, solo per nome: `{ "kind": "user", "name": … }` per un utente, `{ "kind": "apiKey", "name": … }` per una chiave API (il nome dato alla chiave, anche se poi revocata); un movimento di una vendita non ha operatore (`null`).

### POST /fidelity-cards
Crea una carta. **Permesso:** `fidelityCards:write`. Richiede `Idempotency-Key`: poiché l'operazione muove credito, una richiesta di cui non si conosce l'esito **non si ripete** con la stessa chiave prima che siano passate 24 ore (la risposta è `409` con `Idempotency-Key`/`pending`): verifica prima lo stato della carta. Corpo:

| Campo | Significato |
|---|---|
| `code` | obbligatorio, da 1 a 64 caratteri, senza `|`; univoco nell'attività (`409` se già usato) |
| `cardTypeId` | obbligatorio, un tipo di carta dell'attività |
| `enabled` | facoltativo, default `true` |
| `initialBalance` | facoltativo, credito iniziale (da 0,01 a 1 000 000, due decimali), solo per un tipo prepagato |
| `initialPoints` | facoltativo, `[{ "collectionId", "points" }]` (punti interi da 1), solo su raccolte del tipo |
| `contactIds` | facoltativo, fino a 20 contatti a cui dare la carta: **richiede anche `contacts:write`** (altrimenti `403`, anche con la lista vuota) |

**Richiesta**
```sh
curl -X POST https://<host>/public/v1/fidelity-cards \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{ "code": "GOLD-9", "cardTypeId": "Zk3vQ0aT9bX2mN7pLw4HcB", "initialBalance": 25.5, "initialPoints": [{ "collectionId": "n1P8xQwR2cV5tYb7KdLm0g", "points": 10 }] }'
```
**Risposta** `201` con l'header `Location: /public/v1/fidelity-cards/665f1c2e9b1d4a0012ab6001`, l'`ETag` e la carta completa. Il credito e i punti iniziali sono registrati come movimenti della carta.

Errori: `403` (`contactIds` senza `contacts:write`), `409` (codice già usato; `Idempotency-Key` con un corpo diverso o in attesa), `422` (tipo inesistente, credito su un tipo non prepagato, raccolta non del tipo, contatto inesistente, campi non previsti), `413`, `415`, `429`.

### PATCH /fidelity-cards/{cardId}
Cambia il tipo (`cardTypeId`) e/o lo stato (`enabled`) di una carta. **Permesso:** `fidelityCards:write`. Richiede `If-Match`; almeno un campo. Il codice non si cambia (`422`). Non si può passare a un tipo non prepagato finché la carta ha credito (`409`, `balance`/`notEmpty`).
```sh
curl -X PATCH https://<host>/public/v1/fidelity-cards/665f1c2e9b1d4a0012ab6001 \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H 'If-Match: "ofQyXEWYuR1LURZT2EB4zAb4gmcNZ2kptw2o6mGKnOE"' \
  -H "Content-Type: application/json" \
  -d '{ "enabled": false }'
```
**Risposta** `200` con la carta e il nuovo `ETag`. Errori: `404`, `409`, `412`, `422`, `403`, `429`.

### POST /fidelity-cards/{cardId}/adjustments
Aggiunge o toglie credito e punti. **Permesso:** `fidelityCards:write`. Richiede `Idempotency-Key` (stesse regole di `POST /fidelity-cards`: nessuna ripetizione prima di 24 ore se l'esito è ignoto). Corpo: almeno uno tra `balanceDelta` (variazione del credito, con segno, due decimali, da -1 000 000 a 1 000 000, non zero; solo tipo prepagato) e `pointsDeltas` (`[{ "collectionId", "delta" }]`, interi non zero, solo raccolte del tipo, nessuna raccolta due volte), più un `reason` facoltativo (fino a 200 caratteri). Il credito e i punti **non scendono mai sotto zero**.
```sh
curl -X POST https://<host>/public/v1/fidelity-cards/665f1c2e9b1d4a0012ab6001/adjustments \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{ "balanceDelta": -4.5, "pointsDeltas": [{ "collectionId": "n1P8xQwR2cV5tYb7KdLm0g", "delta": 7 }], "reason": "rimborso ordine 1234" }'
```
**Risposta** `200` con la carta aggiornata (credito e punti nuovi; l'`ETag` non cambia). Errori: `404`, `409` (credito o punti insufficienti: `details` indica `balance` o `points.<raccolta>` con `insufficient`; `Idempotency-Key` con corpo diverso o in attesa), `422` (credito su un tipo non prepagato, raccolta non del tipo, nessuna variazione), `403`, `429`.

## Vendite

Le vendite dei punti vendita (scontrini, fatture, addebiti), **in sola lettura**, con il permesso `sales:read`. Una chiave **ristretta** a determinate aziende o punti vendita vede solo le vendite di quelli. `404` significa che la vendita non esiste oppure è fuori dalle restrizioni della chiave; lo stesso vale per una chiave le cui restrizioni non corrispondono a nessun punto vendita attivo.

- **Importi in centesimi interi** (`totalCents: 2440` è 24,40), mai decimali. Le percentuali (`discountPercent`, `taxRatePercent`) sono numeri.
- **Che cosa non c'è.** Non si espongono dati personali del cliente (della vendita si legge solo `customerId`, l'identificativo del contatto, che si può risolvere con `GET /contacts/{contactId}` se la chiave ha `contacts:read`), né l'operatore, il codice della carta fedeltà, il codice lotteria, le note, i dati di consegna o di prenotazione, la cassa (nome, numero di serie e impostazioni) né i costi.
- **Conti madre dei tavoli divisi (`receiptType: "partitioned"`).** Un tavolo diviso in più scontrini produce un conto madre che contiene i **prodotti reali** del tavolo e, per ogni parte pagata, uno scontrino che porta soltanto una riga segnaposto "Pasto completo". Il conto madre **non è uno scontrino**: **non va contato come scontrino né sommato ai ricavi** (i suoi totali non sono incassi: gli incassi sono quelli degli scontrini delle parti); va usato, invece, per le statistiche per prodotto e per categoria. Al contrario le righe "Pasto completo" degli scontrini delle parti **non vanno usate** per le statistiche sui prodotti. Per escludere i conti madre dall'elenco passa `partitioned=exclude`; per leggerli da soli `receiptType=partitioned`.
- **Righe.** `products` contiene al più 500 righe; `productsCount` è il numero reale (maggiore se la vendita ne ha di più). `name` è il nome del prodotto nella prima lingua disponibile.
- **Resi e annulli.** `fiscalState` è `refunded` (reso, anche parziale), `canceled` (annullata) o `null`; `refunds` elenca i resi con data, numeri fiscali e importo reso. Una vendita annullata va esclusa dai ricavi; una resa parziale va sottratta per l'importo reso.

```json
{
  "id": "665f1c2e9b1d4a0012ab7001",
  "date": "2026-05-10T10:00:00.000Z",
  "receiptType": "receipt",
  "number": { "report": 101, "number": 12 },
  "fiscalState": null,
  "refunds": [],
  "invoiced": false,
  "companyId": "665f1c2e9b1d4a0012ab3001",
  "placeId": "665f1c2e9b1d4a0012ab4001",
  "customerId": "665f1c2e9b1d4a0012ab5001",
  "products": [
    { "productId": "665f1c2e9b1d4a0012ab2001", "code": "PZ", "name": "Pizza", "quantity": 2, "unitPriceCents": 1220, "discountPercent": 0, "taxRatePercent": 22 }
  ],
  "productsCount": 1,
  "totals": { "totalCents": 2440, "taxableCents": 2000, "taxCents": 440, "discount": { "adjustment": null, "percentage": 0, "valueCents": 0 } },
  "payments": { "cashCents": 2440, "electronicCents": 0, "chequeCents": 0, "ticketsCents": 0, "fidelityCreditCents": 0 },
  "unpaidCents": 0
}
```

`receiptType` è `receipt` (scontrino), `invoice` (fattura), `charge` (addebito), `partitioned` (conto madre, vedi sopra) o `null` per una vendita di cui il tipo non è noto. `invoiced` è `true` se la vendita è stata inclusa in una fattura differita. `number` è il numero fiscale dello scontrino (`report` è il numero della chiusura giornaliera), `null` se non c'è. `unpaidCents` è l'importo non pagato (addebito o credito).

### GET /sales
Elenca le vendite dalla più recente. **Permesso:** `sales:read`. Parametri (ogni altro è `422`):

| Parametro | Significato |
|---|---|
| `from`, `to` | periodo: `from` **incluso**, `to` **escluso**, data ISO (`2026-05-01` o `2026-05-01T00:00:00Z`, UTC). **Obbligatori entrambi** senza `contactId`; intervallo **al più 1 anno** (`422`: `from`/`required`, `to`/`required`, `to`/`incorrect` se non dopo `from`, `to`/`maximum` oltre l'anno) |
| `contactId` | solo le vendite di quel contatto; con questo filtro il periodo è facoltativo |
| `companyId`, `placeId` | restringono ad un'azienda o a un punto vendita (dentro le restrizioni della chiave) |
| `receiptType` | `receipt`, `invoice`, `charge`, `partitioned` |
| `partitioned` | `include` (predefinito) o `exclude`: se elencare i conti madre dei tavoli divisi. `receiptType=partitioned` con `partitioned=exclude` è `422` |
| `fiscalState` | `none` (né annullata né resa), `canceled`, `refunded` (anche il reso parziale) |
| `limit`, `cursor` | pagina: `limit` 1–**50** (default 20), `cursor` come ricevuto in `page.next` (un valore diverso è `422`) |

Non esistono filtri incrementali: rileggi il periodo che ti serve.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/sales?from=2026-05-01&to=2026-06-01&partitioned=exclude&limit=20"
```
**Risposta** `200`
```json
{
  "data": [
    {
      "id": "665f1c2e9b1d4a0012ab7001",
      "date": "2026-05-10T10:00:00.000Z",
      "receiptType": "receipt",
      "number": { "report": 101, "number": 12 },
      "fiscalState": null,
      "refunds": [],
      "invoiced": false,
      "companyId": "665f1c2e9b1d4a0012ab3001",
      "placeId": "665f1c2e9b1d4a0012ab4001",
          "customerId": null,
      "products": [
        { "productId": "665f1c2e9b1d4a0012ab2001", "code": "PZ", "name": "Pizza", "quantity": 2, "unitPriceCents": 1220, "discountPercent": 0, "taxRatePercent": 22 }
      ],
      "productsCount": 1,
      "totals": { "totalCents": 2440, "taxableCents": 2000, "taxCents": 440, "discount": { "adjustment": null, "percentage": 0, "valueCents": 0 } },
      "payments": { "cashCents": 2440, "electronicCents": 0, "chequeCents": 0, "ticketsCents": 0, "fidelityCreditCents": 0 },
      "unpaidCents": 0
    }
  ],
  "page": { "limit": 20, "next": "eyJ2ZXIiOjEs..." }
}
```

### GET /sales/{saleId}
Una vendita, con la stessa forma di quelle dell'elenco. **Permesso:** `sales:read`. `404` se la vendita non esiste oppure è fuori dalle restrizioni della chiave.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/sales/665f1c2e9b1d4a0012ab7001"
```
**Risposta** `200`: `{ "data": { …come sopra… } }`.

## Ordini
Invii a un locale ordini di **consegna**, **asporto** e **al tavolo** (self-ordering) e ne segui lo stato. Il server del locale riceve l'ordine quasi in tempo reale.

> **`201` non significa accettato.** Significa che Flood ha registrato l'ordine. È il locale a decidere: aspetta `status: "accepted"` prima di confermare al cliente.

**Che cosa vede la chiave.** Solo gli ordini creati **da lei**, nei punti vendita delle sue restrizioni. Ogni altro ordine è `404`.

**Percorso consigliato:**
1. `GET /places/{placeId}/ordering`: servizi, listini, orari, minimi, tavoli.
2. `GET /categories?onlineOrders=true` e `GET /products?onlineOrders=true`: il menu ordinabile (permesso `catalog:read`).
3. `POST /orders`.
4. `GET /orders?updatedSince=…` ogni 10–30 secondi finché hai ordini aperti, oppure `GET /orders/{orderId}`.

### GET /places/{placeId}/ordering
Che cosa accetta il locale. **Permesso:** `places:read`. `404` se il punto vendita non esiste o è fuori dalle restrizioni della chiave.

**Risposta** `200`:
```json
{
  "data": {
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "timezone": "Europe/Rome",
    "currency": "EUR",
    "accepting": true,
    "online": true,
    "delivery": { "enabled": true, "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "minimumCents": 1500, "costs": [{ "upToKm": 3, "grossCents": 200 }, { "upToKm": 6, "grossCents": 300 }] },
    "pickup": { "enabled": true, "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "minimumCents": 1500 },
    "table": { "enabled": true, "rooms": [{ "id": "r1", "name": "Sala", "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB", "tables": [{ "id": "t12", "name": "12" }] }] },
    "hours": { "week": { "0": [], "1": [{ "start": "18:00", "end": "23:00" }], "2": [], "3": [], "4": [], "5": [], "6": [] }, "special": { "2026-12-25": [] } }
  }
}
```

| Campo | Significato |
|---|---|
| `accepting` | il locale può ricevere ordini da Flood; con `false` ogni invio è `409` |
| `online` | il server del locale è collegato in questo momento |
| `enabled` | il servizio è attivo |
| `minimumCents` | minimo d'ordine sulla merce, spedizione e sconto esclusi; `null` se non c'è |
| `costs` | costi di consegna per distanza, indicativi: il costo da applicare lo calcoli tu e lo invii in `shippingCents` |
| `hours` | orari di consegna e asporto nell'ora locale (`timezone`): `week` per giorno da `0` (domenica) a `6`, `special` per data, che sostituisce il giorno della settimana. Una lista vuota è un giorno chiuso; `null` significa nessun vincolo. Non valgono per gli ordini al tavolo |

### POST /orders
Crea un ordine. **Permesso:** `orders:write`. Richiede `Idempotency-Key`. Corpo al più 128 KB; ogni campo non previsto è `422`.

**Il tipo dell'ordine dipende da `tableId`:**

| `tableId` | `deliveryType` | Tipo (`type`) | Regole |
|---|---|---|---|
| presente | assente | `table` | il tavolo esiste nel locale; niente `deliveryDate`, `customer.address` e `shippingCents`; `seats` facoltativo |
| assente | `delivery` | `delivery` | obbligatori `customer.name`, `customer.telephone`, `customer.address.street` e `customer.address.city` |
| assente | `pickup` | `pickup` | obbligatori `customer.name` e `customer.telephone` |

**Richiesta**
```sh
curl -X POST "https://<host>/public/v1/orders" \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "reference": "WEB-1042",
    "deliveryType": "delivery",
    "deliveryDate": "2026-12-14T19:30:00.000Z",
    "customer": {
      "name": "Mario Rossi", "telephone": "+39 333 1234567", "email": "mario@example.com",
      "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT", "notes": "Scala B" }
    },
    "note": "Citofono Rossi",
    "products": [
      { "productId": "665f1c2e9b1d4a0012ab3501", "quantity": 2, "grossCents": 850, "note": "Ben cotta",
        "modifiers": [{ "productId": "665f1c2e9b1d4a0012ab3511", "type": "add", "quantity": 1, "grossCents": 50 }] }
    ],
    "shippingCents": 300, "discountCents": 0, "totalCents": 2100,
    "payments": [{ "id": "pay-1", "method": "electronic", "amountCents": 2100, "paidAt": "2026-12-14T18:29:00.000Z" }]
  }'
```

| Campo | Regola |
|---|---|
| `placeId`, `reference` | obbligatori. `reference` è il tuo numero d'ordine (1–100 caratteri), **unico per punto vendita** tra gli ordini della tua chiave |
| `deliveryDate` | data **e ora** ISO 8601 in UTC; assente = il prima possibile. Entro 30 giorni e dentro gli orari |
| `priceListId` | facoltativo; predefinito quello del servizio (o della sala) |
| `products` | 1–200 righe: `productId`, `quantity` (1–999), `grossCents` **unitario IVA inclusa**, `note`, `modifiers` (al più 50) |
| `modifiers` | `productId`, `type`, `quantity` (1–99) **per ogni unità della riga**, `grossCents` unitario. `type`: `add` (aggiunta), `remove` (rimozione), `info` (indicazione); per `remove` e `info` `grossCents` è `0` |
| `shippingCents`, `discountCents` | predefinito `0`; lo sconto non supera la merce |
| `totalCents` | obbligatorio, deve essere esatto (sotto) |
| `payments` | al più 20, solo quelli **già incassati**: `id` (unico nell'ordine), `method`, `amountCents`, `paidAt`; la somma non supera il totale |
| `seats` | coperti, 1–99, solo al tavolo |
| `note` | al più 2000 caratteri, 300 per riga |

**Totale:** `Σ quantità × (grossCents + Σ quantità × grossCents dei modificatori add) + shippingCents − discountCents`. Nell'esempio: `2 × (850 + 50) + 300 − 0 = 2100`.

**Prezzi.** Se un prezzo non coincide con il listino in vigore l'ordine si accetta lo stesso, con `priceMismatch: true`, visibile anche al locale.

**Menu componibili.** I prodotti che richiedono al cliente una scelta (menu, composizioni) non si possono ordinare: `422` `notOrderable`. Non compaiono in `GET /products?onlineOrders=true`.

**Risposta** `201`, con `Location`:
```json
{
  "data": {
    "id": "6571a4f3c2b8e90012ab34cd",
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "reference": "WEB-1042",
    "type": "delivery",
    "status": "pending",
    "delivered": false,
    "overdue": false,
    "priceMismatch": false,
    "tableId": null,
    "seats": null,
    "deliveryDate": "2026-12-14T19:30:00.000Z",
    "priceListId": "Zk3vQ0aT9bX2mN7pLw4HcB",
    "customer": { "name": "Mario Rossi", "telephone": "+39 333 1234567", "email": "mario@example.com", "address": { "street": "Via Roma 1", "postcode": "20100", "city": "Milano", "province": "MI", "country": "IT", "notes": "Scala B", "latitude": null, "longitude": null } },
    "note": "Citofono Rossi",
    "products": [{ "productId": "665f1c2e9b1d4a0012ab3501", "quantity": 2, "grossCents": 850, "note": "Ben cotta", "modifiers": [{ "productId": "665f1c2e9b1d4a0012ab3511", "type": "add", "quantity": 1, "grossCents": 50 }] }],
    "currency": "EUR",
    "shippingCents": 300,
    "discountCents": 0,
    "totalCents": 2100,
    "payments": [{ "id": "pay-1", "method": "electronic", "amountCents": 2100, "paidAt": "2026-12-14T18:29:00.000Z" }],
    "eta": null,
    "reason": null,
    "canceledBy": null,
    "createdAt": "2026-12-14T18:30:00.000Z",
    "updatedAt": "2026-12-14T18:30:00.000Z"
  }
}
```

| Campo | Significato |
|---|---|
| `delivered` | il server del locale ha ricevuto e salvato l'ultima novità dell'ordine (creazione o annullo). È diverso da `status`: ricevuto non vuol dire accettato |
| `overdue` | il locale non ha ancora risposto dopo 2 minuti; per un ordine programmato oltre un'ora i 2 minuti partono da un'ora prima di `deliveryDate`. Nessun ordine viene rifiutato da solo |
| `eta` | orario stimato dal locale, se lo indica |
| `reason`, `canceledBy` | motivo di un rifiuto o di un annullo; chi ha annullato (`integrator` o `store`) |

**Errori specifici:**

| Stato | `field` / `issue` | Che cosa fare |
|---|---|---|
| `409` | `placeId` / `notAccepting` | il servizio è spento o il locale non è abilitato: non ripetere |
| `409` | `placeId` / `placeOffline` | il locale non è collegato da oltre 5 minuti (ordini al tavolo e da preparare entro un'ora): riprova più tardi o avvisa il cliente |
| `409` | `reference` / `taken` | hai già creato un ordine con questo numero: leggilo con `GET /orders?placeId=…&reference=…` |
| `422` | `placeId` / `notFound` | punto vendita inesistente o fuori dalle restrizioni |
| `422` | `tableId` / `notFound` | tavolo inesistente nel locale |
| `422` | `deliveryDate` / `closed`, `range` | locale chiuso a quell'ora (anche per «il prima possibile»), oppure data passata o oltre 30 giorni |
| `422` | `products.N.productId` / `notAvailable`, `notOrderable` | prodotto non in vendita online in quel locale, oppure componibile |
| `422` | `products.N.modifiers.M.productId` / `notAvailable`, `notAllowed` | modificatore non in vendita online, oppure non previsto per quel prodotto |
| `422` | `products.N.modifiers.M.type` / `incorrect` | il modificatore non ammette quel tipo |
| `422` | `totalCents` / `incorrect`, `minimumOrder` | totale sbagliato o merce sotto il minimo |
| `422` | `payments`, `discountCents` / `incorrect` | pagamenti oltre il totale, sconto oltre la merce |
| `429` | — | troppi ordini: rispetta `Retry-After` |

**Ripetizioni.** Se non conosci l'esito di un invio, ripetilo con la **stessa** `Idempotency-Key` e lo stesso corpo: ricevi di nuovo `201` con lo stesso ordine, **nel suo stato attuale**, senza crearne un secondo. Anche con una chiave diversa, la stessa `reference` non crea mai un doppione: ricevi `409` `taken`.

Un `409` **senza `details`** vuol dire che la prima richiesta con quella `Idempotency-Key` risulta ancora in elaborazione. Riprova con la stessa chiave dopo qualche secondo. Se il nostro server si è interrotto proprio durante quella richiesta, la chiave resta bloccata **fino a 5 minuti**: nel frattempo puoi sapere se l'ordine esiste con `GET /orders?placeId=…&reference=…`. Non crearlo con una chiave nuova e un'altra `reference`: rischieresti un doppione nel locale.

### GET /orders/{orderId}
Un ordine, con la forma qui sopra. **Permesso:** `orders:read`.

### GET /orders
Elenca i tuoi ordini dal meno recente per ultima modifica. **Permesso:** `orders:read`. Parametri: `limit` (1–50, default 20), `cursor`, `placeId`, `type` (`delivery`, `pickup`, `table`), `status`, `reference`, `updatedSince` (data e ora ISO 8601).

**Seguire le modifiche:** passa in `updatedSince` l'`updatedAt` più recente già letto, meno due minuti di margine, e aggiorna gli ordini per `id` (rileggerne alcuni è normale). `updatedAt` cambia a ogni passaggio di stato.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/orders?updatedSince=2026-12-14T18:00:00.000Z"
```
**Risposta** `200`: `{ "data": [ …ordini… ], "page": { "limit": 20, "next": null } }`.

### Stati di un ordine

| `status` | Significato | Può diventare |
|---|---|---|
| `pending` | in attesa del locale | `accepted`, `rejected`, `canceled` |
| `accepted` | accettato | `preparing`, `ready`, `completed`, `canceled` |
| `preparing` | in preparazione | `ready`, `completed`, `canceled` |
| `ready` | pronto | `outForDelivery` (solo consegna), `completed`, `canceled` |
| `outForDelivery` | in consegna | `completed`, `canceled` |
| `rejected`, `completed`, `canceled` | finali | — |

Un locale può saltare dei passaggi: gestisci ogni stato in qualsiasi momento. Il locale può annullare ogni ordine non finale.

### POST /orders/{orderId}/cancellation
Annulla un ordine `pending` o `accepted`. **Permesso:** `orders:write`. Corpo facoltativo: `{ "reason": "…" }` (al più 200 caratteri). Non serve `Idempotency-Key`: ripeterlo è sicuro.

**Richiesta**
```sh
curl -X POST -H "X-Api-Key: $FLOOD_API_KEY" -H "Content-Type: application/json" \
  -d '{ "reason": "Richiesta del cliente" }' "https://<host>/public/v1/orders/6571a4f3c2b8e90012ab34cd/cancellation"
```
**Risposta** `200` con l'ordine (`status: "canceled"`, `canceledBy: "integrator"`), anche se era già annullato. Senza il permesso `orders:read` ricevi solo `id`, `status`, `canceledBy` e `updatedAt`. `409` `status` / `notCancelable` se il locale lo sta già preparando, l'ha rifiutato o l'ha concluso. Il rimborso di quanto incassato resta a tuo carico.

### Limiti degli ordini
Oltre ai limiti della chiave: 120 scritture al minuto per chiave (creazioni e annulli insieme) e, per punto vendita, 30 nuovi ordini al minuto per chiave e 60 in totale. Un ordine può citare al più 500 prodotti e modificatori diversi (`422` `products` / `maxItems`).

## Prenotazioni dei tavoli
Invii a un locale la prenotazione di un tavolo, la modifichi, la annulli e ne segui lo stato. Il server del locale la riceve quasi in tempo reale.

> **`201` non significa confermata.** Ogni prenotazione nasce `unconfirmed`: decide il locale. Aspetta `status: "confirmed"` prima di confermare al cliente.

- **Che cosa vede la chiave.** Solo le prenotazioni create **da lei**, nei punti vendita delle sue restrizioni. Ogni altra è `404`.
- **Disponibilità.** Flood controlla giorni, fasce e orari, **non i tavoli liberi**: li conosce solo il locale, che sceglie anche il tavolo.
- **Nessuna e-mail** parte verso il cliente: avvisarlo spetta a te.

### GET /places/{placeId}/reservation-settings
Quando il locale accetta prenotazioni. **Permesso:** `places:read`. `404` se il punto vendita non esiste o è fuori dalle restrizioni della chiave.

**Risposta** `200`:
```json
{
  "data": {
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "timezone": "Europe/Rome",
    "enabled": true,
    "accepting": true,
    "online": true,
    "suspendedToday": false,
    "sameDayUntil": "18:00",
    "stepMinutes": 15,
    "defaultDurationMinutes": 90,
    "timeBlocks": [{ "weekDays": [1, 2, 3, 4, 5, 6], "start": "19:00", "end": "22:30" }],
    "closedWeekDays": [0],
    "closedDates": ["2026-12-25"]
  }
}
```

| Campo | Significato |
|---|---|
| `enabled` | il locale ha attivato le prenotazioni |
| `accepting` | il locale può riceverle da Flood; con `false` ogni invio è `409` |
| `online` | il server del locale è collegato in questo momento. Anche se non lo è, la prenotazione si accetta e il locale la riceve al ritorno |
| `suspendedToday` | nessuna prenotazione per oggi, comprese le ore dopo mezzanotte di una fascia iniziata ieri |
| `sameDayUntil` | ora locale fino a cui si prenota per il giorno stesso; `null` se non c'è limite. Passata la mezzanotte, le ultime ore di una fascia iniziata ieri non si prenotano più |
| `timeBlocks` | fasce nell'ora locale (`timezone`); `weekDays` da `0` (domenica) a `6` |
| `closedWeekDays`, `closedDates` | giorni della settimana e date di chiusura. Una data con orario speciale aperto prevale sul giorno di chiusura settimanale |

**Orari prenotabili:** `start`, poi uno ogni `stepMinutes`, fino a `end` **compreso**. Se `end` viene prima di `start` la fascia supera la mezzanotte e gli orari dopo mezzanotte appartengono al giorno in cui è iniziata. Nessuna fascia = nessun orario prenotabile.

### POST /table-reservations
Crea una prenotazione. **Permesso:** `tableReservations:write`. Richiede `Idempotency-Key`. Corpo al più 32 KB; ogni campo non previsto è `422`.

**Richiesta**
```sh
curl -X POST "https://<host>/public/v1/table-reservations" \
  -H "X-Api-Key: $FLOOD_API_KEY" \
  -H "Idempotency-Key: <UUID generato dal tuo sistema>" \
  -H "Content-Type: application/json" \
  -d '{
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "reference": "RES-881",
    "dateFrom": "2026-12-21T18:30:00.000Z",
    "durationMinutes": 90,
    "seats": 4,
    "contact": { "name": "Mario", "surname": "Rossi", "telephone": "+39 333 1234567", "email": "mario@example.com" },
    "notes": "Passeggino",
    "preferences": ["Vicino alla finestra"]
  }'
```

| Campo | Regola |
|---|---|
| `placeId`, `reference` | obbligatori. `reference` è il tuo numero di prenotazione (1–100 caratteri), **unico per punto vendita** tra le prenotazioni della tua chiave, annullate comprese |
| `dateFrom` | obbligatorio: data **e ora** ISO 8601, nel futuro, entro 365 giorni e su un orario prenotabile |
| `durationMinutes` | 1–1440; assente = quella del locale |
| `seats` | obbligatorio, 1–999 |
| `contact` | `name` e `telephone` obbligatori; `surname` ed `email` facoltativi |
| `notes` | al più 2000 caratteri, 300 per riga |
| `preferences` | al più 20 testi diversi, di 1–200 caratteri |

**Risposta** `201`, con `Location` ed `ETag`:
```json
{
  "data": {
    "id": "6571a4f3c2b8e90012ab34ef",
    "placeId": "665f1c2e9b1d4a0012ab3421",
    "reference": "RES-881",
    "status": "unconfirmed",
    "canceledBy": null,
    "delivered": false,
    "dateFrom": "2026-12-21T18:30:00.000Z",
    "durationMinutes": 90,
    "seats": 4,
    "contact": { "name": "Mario", "surname": "Rossi", "telephone": "+39 333 1234567", "email": "mario@example.com" },
    "notes": "Passeggino",
    "preferences": ["Vicino alla finestra"],
    "createdAt": "2026-12-14T18:30:00.000Z",
    "updatedAt": "2026-12-14T18:30:00.000Z"
  }
}
```
`delivered` dice che il server del locale ha ricevuto la tua ultima novità: non vuol dire confermata. `canceledBy` è `integrator` o `store`. Il locale può correggere data, coperti e contatto: fa fede ciò che rileggi.

**Errori specifici** (anche della modifica, dove indicato):

| Stato | `field` / `issue` | Che cosa fare |
|---|---|---|
| `409` | `placeId` / `notAccepting` | prenotazioni spente o locale non abilitato: non ripetere. Anche nella modifica |
| `409` | `placeId` / `suspended` | oggi il locale non ne accetta altre: proponi un altro giorno. Anche nella modifica |
| `409` | `reference` / `taken` | hai già creato una prenotazione con questo numero: leggila con `GET /table-reservations?placeId=…&reference=…` |
| `422` | `placeId` / `notFound` | punto vendita inesistente o fuori dalle restrizioni |
| `422` | `dateFrom` / `minimum`, `maximum` | data passata, oppure oltre 365 giorni. Anche nella modifica |
| `422` | `dateFrom` / `closed` | locale chiuso, o orario fuori dalle fasce o dal passo. Anche nella modifica |
| `429` | — | troppe prenotazioni: rispetta `Retry-After` |

**Ripetizioni.** Come per gli ordini (compreso il `409` senza `details` di una richiesta ancora in elaborazione): con la **stessa** `Idempotency-Key` e lo stesso corpo ricevi di nuovo `201` con la stessa prenotazione, **nel suo stato attuale**. Senza il permesso `tableReservations:read` la ripetizione restituisce solo `id`, `status`, `canceledBy` e `updatedAt`.

### GET /table-reservations/{reservationId}
Una prenotazione, con la forma qui sopra e l'`ETag`. **Permesso:** `tableReservations:read`. L'`ETag` cambia a ogni modifica tua o del locale, non quando cambia solo `delivered`.

### GET /table-reservations
Elenca le tue prenotazioni dalla meno recente per ultima modifica. **Permesso:** `tableReservations:read`. Parametri: `limit` (1–50, default 20), `cursor`, `placeId`, `status`, `from` e `to` (su `dateFrom`, estremi compresi), `reference`, `updatedSince`.

**Seguire le modifiche:** passa in `updatedSince` l'`updatedAt` più recente già letto, meno due minuti di margine, ogni 15–30 secondi per chiave (non per prenotazione), e aggiorna per `id`.

**Richiesta**
```sh
curl -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/table-reservations?updatedSince=2026-12-14T18:00:00.000Z"
```
**Risposta** `200`: `{ "data": [ …prenotazioni… ], "page": { "limit": 20, "next": null } }`.

### PATCH /table-reservations/{reservationId}
Modifica una prenotazione. **Permesso:** `tableReservations:write`. Richiede `If-Match` con l'ultimo `ETag`. Corpo: almeno uno tra `dateFrom`, `durationMinutes`, `seats`, `contact` (sostituisce tutto il contatto), `notes` e `preferences` (`null` li svuota).

**Richiesta**
```sh
curl -X PATCH -H "X-Api-Key: $FLOOD_API_KEY" -H "Content-Type: application/json" \
  -H 'If-Match: "ofQyXEWYuR1LURZT2EB4zAb4gmcNZ2kptw2o6mGKnOE"' \
  -d '{ "seats": 6 }' "https://<host>/public/v1/table-reservations/6571a4f3c2b8e90012ab34ef"
```
**Risposta** `200` con la prenotazione e il nuovo `ETag`.

- **Cambiare data, durata o coperti la riporta a `unconfirmed`:** il locale deve confermarla di nuovo. Contatto, note e preferenze non cambiano lo stato.
- Una modifica che non cambia nulla risponde `200` e non avvisa il locale.
- `412`: la prenotazione è cambiata (anche per mano del locale): rileggila e riprova.
- `409` `status` / `notEditable` se è in uno stato finale; `409` `dateFrom` / `past` se l'orario attuale è già passato e cambi data, durata o coperti.

### POST /table-reservations/{reservationId}/cancellation
Annulla una prenotazione. **Permesso:** `tableReservations:write`. Nessun corpo, né `If-Match` né `Idempotency-Key`: ripeterlo è sicuro.

**Richiesta**
```sh
curl -X POST -H "X-Api-Key: $FLOOD_API_KEY" "https://<host>/public/v1/table-reservations/6571a4f3c2b8e90012ab34ef/cancellation"
```
**Risposta** `200` con la prenotazione (`status: "canceled"`), anche se era già annullata. `409` `status` / `notCancelable` negli altri stati finali.

Senza il permesso `tableReservations:read`, modifica e annullo rispondono solo con `id`, `status`, `canceledBy` e `updatedAt`.

### Stati di una prenotazione

| `status` | Significato |
|---|---|
| `unconfirmed` | in attesa della conferma del locale |
| `confirmed` | confermata |
| `waitingCard`, `waitingList`, `onQueue`, `tableReady` | passaggi gestiti dal locale: in attesa della carta, in lista d'attesa, in coda, tavolo pronto |
| `arrived`, `ended`, `notArrived`, `rejected`, `canceled` | **finali** per te: cliente arrivato, conclusa, cliente non arrivato, rifiutata, annullata |

Il locale può saltare dei passaggi: gestisci ogni stato in qualsiasi momento.

### Limiti delle prenotazioni
Oltre ai limiti della chiave: 60 scritture al minuto per chiave (creazioni, modifiche e annulli insieme) e, per punto vendita, 30 nuove prenotazioni al minuto per chiave e 60 in totale, contate a parte dagli ordini.

## Integratori di piattaforma

Questo capitolo è per i **fornitori di servizi** (per esempio un'app di pagamento al tavolo) che si collegano a **più attività** di Flood Cloud con un'unica integrazione. È diverso dalle API descritte sopra: si usa un'altra famiglia di indirizzi, `https://<host>/partner/v1` *(host da definire)*, e un'autenticazione senza chiavi segrete condivise. Le API pubbliche con `X-Api-Key` non danno accesso a questa famiglia, e viceversa.

> **Stato.** In questa versione sono disponibili l'**ottenimento del token** (`POST /partner/v1/oauth/token`), **`GET /partner/v1/me`**, con cui scopri a quali attività e a quali punti vendita sei stato autorizzato, **`POST /partner/v1/table-codes/resolution`**, che riconosce il tavolo di un QR, e **`POST /partner/v1/table-codes/bill`**, che legge il conto aperto di quel tavolo, e i **pagamenti al tavolo** (`POST /partner/v1/table-codes/payments`, conferma, annullo e letture: vedi «Pagamenti al tavolo»). Un conto accetta un pagamento solo se il locale ha attivato questa funzione con il proprio software di cassa: l'attivazione arriva con un aggiornamento successivo del software del locale e, finché un locale non l'ha attivata, il suo conto risponde `acceptingPayments: false` con `reason: "notAccepting"` e le trattenute sono rifiutate con `409` (vedi `POST /partner/v1/table-codes/bill`).

### Come si ottiene l'accesso
1. **Contatta Flood Cloud** e accetta i termini per gli integratori. Flood registra la tua azienda (nome, ragione sociale, **contatto per la sicurezza**, versione dei termini accettata), i **permessi massimi** che le attività potranno concederti e, se concordato, i limiti e l'**elenco degli indirizzi IP** dai quali chiamerai.
2. **Genera una coppia di chiavi ES256** (curva P-256) e invia a Flood **solo la chiave pubblica** in formato JWK, con la data in cui la chiave scade (**al massimo 2 anni** da oggi). Non invii mai la chiave privata e non esiste nessun segreto condiviso. Puoi avere **al massimo due chiavi attive** insieme: per ruotare una chiave senza interruzioni registra la nuova, passa a usarla e fai revocare la vecchia.
3. Flood ti comunica il tuo **identificativo di integratore** (`client_id`, 24 caratteri esadecimali) e, per ogni chiave registrata, il suo **`kid`** (16 caratteri).
4. **L'attività autorizza te, dal proprio pannello.** Non vedi nessuna attività finché il suo amministratore non ti ha concesso l'accesso scegliendo i permessi (tra quelli massimi che Flood ti ha assegnato) e, se vuole, solo alcuni punti vendita. L'attività può **revocare o restringere** il consenso in ogni momento, con effetto immediato. Con `GET /partner/v1/me` leggi sempre lo stato attuale.

### Generare la chiave
Esempio con il solo modulo `node:crypto` di Node.js:
```js
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = publicKey.export({ format: 'jwk' });
console.log(JSON.stringify(publicJwk));
// {"kty":"EC","crv":"P-256","x":"f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU","y":"x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"}
```
Invia a Flood il JWK **pubblico** (`kty`, `crv`, `x`, `y`: altri membri, in particolare `d`, sono rifiutati). In produzione la chiave privata deve nascere e restare in un **servizio di gestione delle chiavi** (KMS o HSM) senza possibilità di esportarla; l'esempio sopra serve solo per provare.

### Costruire l'asserzione di autenticazione (`private_key_jwt`)
Per ogni token chiedi a Flood di riconoscerti con un'**asserzione**: un JWT firmato con la tua chiave privata (ES256) che vale per **una sola richiesta**.

Intestazione (solo questi membri; altri, come `jku`, `x5u`, `x5c`, `jwk` o `crit`, sono rifiutati):

| Membro | Valore |
|---|---|
| `alg` | `ES256` (l'unico ammesso) |
| `kid` | il `kid` della chiave registrata |
| `typ` | `JWT` (facoltativo) |

Claim (solo questi sei):

| Claim | Valore |
|---|---|
| `iss` e `sub` | il tuo `client_id`, uguali tra loro |
| `aud` | l'**URL esatto** del token endpoint, `https://<host>/partner/v1/oauth/token`, carattere per carattere |
| `iat` | adesso, in secondi; non più di 60 secondi nel futuro |
| `exp` | **al massimo 60 secondi** da adesso (intero, in secondi) |
| `jti` | identificativo casuale e unico di 16–64 caratteri `A-Za-z0-9_-` |

L'asserzione è lunga al massimo 2048 caratteri, ha tre segmenti base64url senza riempimento e la firma è in formato **IEEE P1363** (64 byte, `r` poi `s`), non DER. Un'asserzione già usata è rifiutata: genera sempre un `jti` nuovo. Tieni gli orologi dei tuoi server sincronizzati (NTP).

### La prova di possesso DPoP
Il token che ricevi è **legato a una chiave** che dimostri di possedere a ogni richiesta con una *prova DPoP* (RFC 9449). È una seconda firma, fatta con una chiave ES256 **tua e diversa** da quella dell'asserzione: può essere generata all'avvio del processo e tenuta solo in memoria, non va registrata presso Flood.

Intestazione (esattamente questi tre membri): `typ` = `dpop+jwt`, `alg` = `ES256`, `jwk` = la **chiave pubblica** della prova (`kty`, `crv`, `x`, `y`). Claim (solo questi):

| Claim | Valore |
|---|---|
| `htm` | il metodo HTTP della richiesta, maiuscolo (`POST`, `GET`) |
| `htu` | l'URL della richiesta **senza query né frammento**, uguale carattere per carattere a `https://<host>/partner/v1/...` |
| `iat` | adesso, in secondi: **al massimo 60 secondi** di differenza dall'orologio del servizio |
| `jti` | identificativo casuale di 16–64 caratteri `A-Za-z0-9_-` |
| `ath` | **solo nelle chiamate con un token**: SHA-256 del token, in base64url senza riempimento. **Non** va inserito nella richiesta del token |

La prova va nell'header `DPoP` (al massimo 2048 caratteri, una sola prova per richiesta). Si fa una prova **nuova per ogni richiesta**. Sulle chiamate che **scrivono** (`POST /partner/v1/table-codes/payments`, `POST /partner/v1/table-payments/{id}/confirmation`, `DELETE /partner/v1/table-payments/{id}`) una prova vale **una sola volta**: se il suo `jti` è già stato usato la risposta è `401 INVALID_DPOP_PROOF`, la stessa di una prova non valida. Questo vale anche per un nuovo tentativo della stessa richiesta (stessa `Idempotency-Key`, stesso corpo): serve sempre una prova **nuova**, con un `jti` e un `iat` nuovi. Le letture non hanno questo vincolo.

Codice di esempio (Node.js, `node:crypto` e `fetch`) per costruire entrambe le firme:
```js
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const TOKEN_URL = 'https://<host>/partner/v1/oauth/token';
const CLIENT_ID = '6650c0a1b2c3d4e5f6a7b8c9'; // il tuo identificativo di integratore
const KID = 'Ab3dE6gH9jK2mN5p';               // il kid della tua chiave registrata

const segment = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Firma un JWT ES256 con la chiave privata data (in produzione: la firma la fa il KMS, e deve restituire r||s, non DER). */
function signJwt(header, payload, privateKey) {
  const input = `${segment(header)}.${segment(payload)}`;
  const signature = sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}

// La chiave della prova DPoP: effimera, solo in memoria.
const dpopKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const dpopJwk = dpopKeys.publicKey.export({ format: 'jwk' });

function dpopProof({ method, url, accessToken }) {
  const claims = { htm: method, htu: url, iat: Math.floor(Date.now() / 1000), jti: randomBytes(24).toString('base64url') };
  if (accessToken !== undefined) {
    claims.ath = createHash('sha256').update(accessToken).digest('base64url');
  }
  return signJwt({ typ: 'dpop+jwt', alg: 'ES256', jwk: dpopJwk }, claims, dpopKeys.privateKey);
}

function clientAssertion(integratorPrivateKey) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt(
    { alg: 'ES256', kid: KID, typ: 'JWT' },
    { iss: CLIENT_ID, sub: CLIENT_ID, aud: TOKEN_URL, iat: now, exp: now + 30, jti: randomBytes(24).toString('base64url') },
    integratorPrivateKey,
  );
}
```

### POST /partner/v1/oauth/token
Ottiene un token di accesso. **Nessuna** altra autenticazione: l'asserzione e la prova DPoP la sostituiscono.
- **Richiesta:** `Content-Type: application/x-www-form-urlencoded` (UTF-8), al massimo 4 KB. Parametri, ciascuno una volta sola:

  | Parametro | Valore |
  |---|---|
  | `grant_type` | `client_credentials` |
  | `client_assertion_type` | `urn:ietf:params:oauth:client-assertion-type:jwt-bearer` |
  | `client_assertion` | l'asserzione |
  | `client_id` | facoltativo; se presente è il tuo identificativo |

  Ogni altro parametro (anche `scope`) è rifiutato. Header: `DPoP` con la prova (`htm` = `POST`, `htu` = l'URL del token endpoint, senza `ath`).
  ```http
  POST /partner/v1/oauth/token HTTP/1.1
  Host: <host>
  Content-Type: application/x-www-form-urlencoded
  DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2Iiwi...

  grant_type=client_credentials&client_assertion_type=urn%3Aietf%3Aparams%3Aoauth%3Aclient-assertion-type%3Ajwt-bearer&client_assertion=eyJhbGciOiJFUzI1NiIsImtpZCI6IkFiM2RFNmdIOWpLMm01cCIsInR5cCI6IkpXVCJ9...
  ```
  Con le funzioni sopra:
  ```js
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', DPoP: dpopProof({ method: 'POST', url: TOKEN_URL }) },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: clientAssertion(integratorPrivateKey),
    }),
  });
  const { access_token: accessToken, expires_in: expiresIn } = await response.json();
  ```
- **Risposta `200`** (non memorizzabile in cache):
  ```json
  { "access_token": "fc_iat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "token_type": "DPoP", "expires_in": 300 }
  ```
  Il token dura **5 minuti** ed è legato alla chiave della prova DPoP con cui l'hai chiesto: le chiamate successive devono usare **la stessa** chiave. Non c'è un refresh token: prima della scadenza (con un margine di qualche decina di secondi) chiedi un token nuovo con una **nuova** asserzione. Conserva il token solo in memoria, mai in un log.
- **Errori** (sempre `{ "error": "…", "error_description": "…" }`, formato OAuth 2.0):

  | Stato | `error` | Significato |
  |---|---|---|
  | `400` | `invalid_request` | parametro sconosciuto, ripetuto o mancante, o form malformato |
  | `400` | `unsupported_grant_type` | `grant_type` diverso da `client_credentials` |
  | `400` | `invalid_dpop_proof` | prova DPoP assente o non valida (metodo, URL, `iat`, firma, `ath` presente) |
  | `401` | `invalid_client` | autenticazione non riuscita. **È la stessa risposta per ogni causa** (asserzione scaduta, firma sbagliata, `aud` diverso, chiave sconosciuta, revocata o scaduta, integratore sospeso o revocato, indirizzo IP non ammesso, asserzione già usata): per capire il motivo controlla i tuoi dati e, se serve, contatta Flood indicando l'`X-Request-Id` |
  | `413` | `invalid_request` | richiesta oltre 4 KB |
  | `415` | `invalid_request` | tipo non `application/x-www-form-urlencoded` in UTF-8 |
  | `429` | `temporarily_unavailable` | troppe richieste; attendi i secondi di `Retry-After` |
  | `503` | `temporarily_unavailable` | il servizio è sospeso temporaneamente; riprova più tardi (`Retry-After`) |

  Un metodo diverso da `POST` risponde `405` con `Allow: POST`.

### GET /partner/v1/me
Mostra chi sei e a che cosa sei stato autorizzato. Non richiede alcun permesso.
- **Richiesta:** nessun parametro. Header: `Authorization: DPoP <token>` (schema `DPoP`, **non** `Bearer`) e `DPoP` con una prova nuova (`htm` = `GET`, `htu` = `https://<host>/partner/v1/me`, `ath` = SHA-256 del token).
  ```http
  GET /partner/v1/me HTTP/1.1
  Host: <host>
  Authorization: DPoP fc_iat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2Iiwi...
  ```
  ```js
  const url = 'https://<host>/partner/v1/me';
  const me = await fetch(url, { headers: { Authorization: `DPoP ${accessToken}`, DPoP: dpopProof({ method: 'GET', url, accessToken }) } });
  ```
- **Risposta `200`:**
  ```json
  { "data": {
    "name": "Flood Pay",
    "grants": [
      { "groupId": "665f1c2e9b1d4a0012ab34a1", "groupName": "Gruppo Esempio",
        "places": [{ "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" }],
        "permissions": ["tableBills:read", "tablePayments:write"] },
      { "groupId": "665f1c2e9b1d4a0012ab34a2", "groupName": "Altro Gruppo", "places": null, "permissions": ["tableBills:read"] }
    ]
  } }
  ```
  Una voce per ogni attività che ti ha autorizzato (al massimo 200). `places: null` significa **tutti** i punti vendita dell'attività, anche quelli aperti in futuro; altrimenti l'elenco dei soli punti vendita autorizzati. `permissions` sono i permessi che valgono davvero adesso. Un'attività sospesa o chiusa, un consenso revocato o un punto vendita eliminato o **non attivo** (disattivato dall'attività, con il servizio scaduto o la cui azienda è stata eliminata) non compaiono: per te un punto vendita non attivo non esiste, e ogni chiamata che lo riguarda risponde `404` finché non torna attivo. Lo stato è riletto a ogni richiesta: non memorizzarlo a lungo.

### POST /partner/v1/table-codes/resolution
Trasforma il **codice** letto dal QR di un tavolo nel tavolo a cui appartiene, **se il codice vale adesso**. Serve il permesso `tableBills:read`.

Il QR di un tavolo contiene un indirizzo del tipo `https://<indirizzo di pagamento>/<codice>`. Il **codice** è una stringa **opaca** (lettere, cifre, `-` e `_`): non ne devi interpretare né costruire il contenuto e non fare ipotesi sulla sua lunghezza, lo passi com'è. Un locale usa una di due modalità, che non convivono:
- **QR fisso del tavolo** (`mode` = `static`): uno per tavolo, stampato e sempre lo stesso finché l'attività non lo ristampa o lo sostituisce;
- **QR del conto** (`mode` = `dynamic`): un QR nuovo per ogni conto aperto; vale finché **quello stesso conto** resta aperto. Se il tavolo viene chiuso, o riaperto con un altro conto, il vecchio QR non vale più.

- **Richiesta:** header `Authorization: DPoP <token>` e `DPoP` con una prova nuova (`htm` = `POST`, `htu` = `https://<host>/partner/v1/table-codes/resolution`, `ath` = SHA-256 del token), `Content-Type: application/json`, corpo al più 1 KB. Il codice va **nel corpo**, mai nel percorso o nella query, così non finisce negli indirizzi registrati dai server.
  ```http
  POST /partner/v1/table-codes/resolution HTTP/1.1
  Host: <host>
  Authorization: DPoP fc_iat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2Iiwi...
  Content-Type: application/json

  { "code": "AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA" }
  ```
  ```js
  const url = 'https://<host>/partner/v1/table-codes/resolution';
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `DPoP ${accessToken}`, DPoP: dpopProof({ method: 'POST', url, accessToken }), 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }), // il codice è l'ultimo segmento dell'indirizzo del QR
  });
  ```
- **Risposta `200`:**
  ```json
  { "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static"
  } }
  ```
  `place.id` è lo stesso identificativo che leggi in `GET /me`. I nomi sono testi semplici di al più 120 caratteri, senza caratteri di controllo né invisibili. La risposta non è memorizzabile in cache (`Cache-Control: no-store`) ed è valida **adesso**: non conservarla, risolvi di nuovo quando serve.
- **Il codice non è un segreto.** Identifica un tavolo ma non autorizza nulla da solo: puoi leggere i conti e fare pagamenti solo con il consenso dell'attività e nei limiti dei tuoi permessi. Chi fotografa un QR non ottiene più di quello che hai già tu. Evita comunque di scriverli nei log.
- **`404 NOT_FOUND` uniforme.** Per qualunque motivo il codice non risolve (non valido, sconosciuto, non più valido, tavolo o conto non più esistente, QR di un conto ormai chiuso, servizio di pagamento non attivo nel locale, punto vendita non attivo, attività o punto vendita per cui non sei autorizzato) la risposta è **sempre la stessa**: non distingue le cause e non rivela se un'attività esiste. Un codice con una forma sbagliata è anch'esso un `404`, non un `422`.
  - Subito dopo l'apertura di un conto il suo QR può dare `404` per qualche secondo, perché il locale deve ancora comunicarlo: mostra «riprova tra qualche secondo» e ripeti, senza insistere in ciclo.
- **`429` sui fallimenti.** Oltre ai limiti generali, le risoluzioni **fallite** sono contate: per integratore (**600 al minuto** salvo accordi diversi) e per punto vendita (**120 al minuto**, da chiunque arrivino). Il fallimento che supera il limite riceve `429 RATE_LIMITED` con `Retry-After`: attendi quei secondi. Un codice che risolve **non** viene mai contato tra i fallimenti, quindi un tuo cliente onesto non viene bloccato da chi indovina codici; non ripetere in ciclo i codici che danno `404`.
- **Limite di letture.** Ogni risoluzione, riuscita o no, conta anche nel limite di **600 letture al minuto** che condivide con la lettura del conto e dei pagamenti (vedi «Limiti dei pagamenti»): oltre, `429 RATE_LIMITED` con `Retry-After`.
- **Altri errori:** `401 UNAUTHENTICATED` o `INVALID_DPOP_PROOF`, `403 FORBIDDEN` (non hai `tableBills:read`), `422 VALIDATION_ERROR` (corpo non JSON valido, `code` mancante o più lungo di 256 caratteri, proprietà non previste), `429`, `503 SERVICE_UNAVAILABLE` (servizio sospeso o non disponibile temporaneamente: riprova dopo `Retry-After`, se presente, o più tardi).

### POST /partner/v1/table-codes/bill
Legge il **conto aperto** del tavolo a cui porta un codice. Serve il permesso `tableBills:read`. Il codice è lo stesso della risoluzione e si riconosce con le **stesse regole**: stesso `404` uniforme e stessi limiti sui fallimenti (vedi sopra), perché la lettura del conto non è più permissiva della risoluzione. Non c'è bisogno di chiamare prima `resolution`: questa risposta contiene già punto vendita, tavolo e modalità.

È un `POST` solo per tenere il codice fuori dall'indirizzo: **non modifica nulla** e puoi ripeterlo quando vuoi (rispettando i limiti).

- **Richiesta:** come la risoluzione (`htm` = `POST`, `htu` = `https://<host>/partner/v1/table-codes/bill`), corpo `{ "code": "<codice>" }`, al più 1 KB.
  ```http
  POST /partner/v1/table-codes/bill HTTP/1.1
  Host: <host>
  Authorization: DPoP fc_iat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2Iiwi...
  Content-Type: application/json

  { "code": "AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA" }
  ```
- **Intestazioni della risposta:** `Cache-Control: no-store` (non memorizzare nulla in cache) ed `ETag` (vedi «`ETag` e righe»), presente solo quando c'è un conto leggibile.

#### Esempio: conto aperto, QR fisso del tavolo
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": "Q3m0n2gqkq9bYb3m1l0Z8A",
      "currency": "EUR",
      "lines": [
        { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "kind": "product", "name": "Hamburger", "quantity": 2, "unitPriceCents": 800, "discountPercent": 0, "totalCents": 1800, "paidQuantity": 0, "heldQuantity": 0, "selectable": true,
          "children": [
            { "lineId": "b7PqHn3sT1wZk6Dy0JfXcg", "kind": "product", "name": "Formaggio", "quantity": 2, "unitPriceCents": 100, "discountPercent": 0, "totalCents": 200, "paidQuantity": 0, "heldQuantity": 0, "selectable": false, "children": [] }
          ] },
        { "lineId": "d9LsU2oE5rNb8GmV4iWqKw", "kind": "seats", "name": "Coperto", "quantity": 2, "unitPriceCents": 200, "discountPercent": 0, "totalCents": 400, "paidQuantity": 0, "heldQuantity": 0, "selectable": true, "children": [] }
      ],
      "totalCents": 2200,
      "linesTotalCents": 2200,
      "adjustmentCents": 0,
      "paidCents": 0,
      "heldCents": 0,
      "remainingCents": 2200,
      "linesAvailable": true,
      "acceptingPayments": false,
      "reason": "notAccepting",
      "savedAt": "2026-12-17T10:15:30.000Z"
    } } }
```
con l'intestazione `ETag: "Q3m0n2gqkq9bYb3m1l0Z8A.7"`. Qui il locale **non** ha ancora attivato i pagamenti dal tavolo (`acceptingPayments: false`, `reason: "notAccepting"`).

#### Esempio: conto che accetta pagamenti, con un coperto pagato e un hamburger in corso di pagamento
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": "Q3m0n2gqkq9bYb3m1l0Z8A",
      "currency": "EUR",
      "lines": [
        { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "kind": "product", "name": "Hamburger", "quantity": 2, "unitPriceCents": 800, "discountPercent": 0, "totalCents": 1800, "paidQuantity": 0, "heldQuantity": 1, "selectable": true, "children": [] },
        { "lineId": "d9LsU2oE5rNb8GmV4iWqKw", "kind": "seats", "name": "Coperto", "quantity": 1, "unitPriceCents": 200, "discountPercent": 0, "totalCents": 200, "paidQuantity": 1, "heldQuantity": 0, "selectable": false, "children": [] }
      ],
      "totalCents": 2000, "linesTotalCents": 2000, "adjustmentCents": 0,
      "paidCents": 200, "heldCents": 900, "remainingCents": 900,
      "linesAvailable": true, "acceptingPayments": true, "reason": null,
      "savedAt": "2026-12-17T10:15:30.000Z"
    } } }
```
Un cliente ha già pagato il coperto (`paidQuantity: 1`, e la riga non è più `selectable`) e un altro sta pagando un hamburger (`heldQuantity: 1`, `heldCents: 900`): restano da pagare 900 centesimi, cioè l'altro hamburger.

#### Esempio: QR del conto (modalità `dynamic`)
Stessa risposta, con `"mode": "dynamic"`. Il codice vale solo per **quel** conto: se nel frattempo il tavolo è stato chiuso e riaperto con un altro conto, la risposta è quella del tavolo senza conto (sotto) oppure, se il codice non vale più, `404`.

#### Esempio: tavolo senza conto (`open: false`)
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": false,
    "bill": null
} }
```
Senza `ETag`. Nessun conto da pagare: non è un errore.

#### Esempio: conto non sincronizzato (`notSynced`)
Il tavolo ha un conto aperto, ma il locale non lo ha ancora comunicato in una forma che si può leggere (per esempio subito dopo l'apertura, o un conto che il locale non ha ancora riallineato):
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": null, "currency": "EUR", "lines": [],
      "totalCents": 0, "linesTotalCents": 0, "adjustmentCents": 0,
      "paidCents": 0, "heldCents": 0, "remainingCents": 0,
      "linesAvailable": false, "acceptingPayments": false, "reason": "notSynced", "savedAt": null
    } } }
```
Senza `ETag`. Gli importi sono `0` perché **non sono noti**, non perché il conto sia vuoto: non mostrare un totale e non permettere un pagamento. Riprova dopo qualche secondo, senza insistere in ciclo.

#### Esempio: conto diviso (`billSplit`)
Il locale ha diviso il conto (sottotavoli, divisione per persona o per parti). Il totale e le righe sono leggibili, ma il conto **non si paga da qui**:
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": "Q3m0n2gqkq9bYb3m1l0Z8A", "currency": "EUR",
      "lines": [ { "lineId": "d9LsU2oE5rNb8GmV4iWqKw", "kind": "product", "name": "Pizza", "quantity": 4, "unitPriceCents": 900, "discountPercent": 0, "totalCents": 3600, "paidQuantity": 0, "heldQuantity": 0, "selectable": false, "children": [] } ],
      "totalCents": 3600, "linesTotalCents": 3600, "adjustmentCents": 0,
      "paidCents": 0, "heldCents": 0, "remainingCents": 3600,
      "linesAvailable": false, "acceptingPayments": false, "reason": "billSplit",
      "savedAt": "2026-12-17T10:15:30.000Z"
    } } }
```

#### Esempio: conto già pagato in cassa (`paid`)
Quando il locale ha incassato tutto, `remainingCents` è `0`. Le righe restano elencate ma nessuna è selezionabile:
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": "Q3m0n2gqkq9bYb3m1l0Z8A", "currency": "EUR",
      "lines": [ { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "kind": "product", "name": "Hamburger", "quantity": 2, "unitPriceCents": 1100, "discountPercent": 0, "totalCents": 2200, "paidQuantity": 0, "heldQuantity": 0, "selectable": false, "children": [] } ],
      "totalCents": 2200, "linesTotalCents": 2200, "adjustmentCents": 0,
      "paidCents": 2200, "heldCents": 0, "remainingCents": 0,
      "linesAvailable": false, "acceptingPayments": false, "reason": "paid",
      "savedAt": "2026-12-17T10:20:02.000Z"
    } } }
```

#### Esempio: conto con sconto, pagamento parziale in cassa e righe non disponibili
```json
{ "data": {
    "place": { "id": "665f1c2e9b1d4a0012ab34c3", "name": "Bar Centrale" },
    "table": { "name": "Tavolo 1", "roomName": "Sala" },
    "mode": "static",
    "open": true,
    "bill": {
      "ref": "Q3m0n2gqkq9bYb3m1l0Z8A", "currency": "EUR",
      "lines": [ { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "kind": "product", "name": "Menu del giorno", "quantity": 1, "unitPriceCents": 1500, "discountPercent": 0, "totalCents": 1500, "paidQuantity": 0, "heldQuantity": 0, "selectable": false, "children": [] } ],
      "totalCents": 1350, "linesTotalCents": 1500, "adjustmentCents": -150,
      "paidCents": 500, "heldCents": 0, "remainingCents": 850,
      "linesAvailable": false, "acceptingPayments": false, "reason": "notAccepting",
      "savedAt": "2026-12-17T10:22:41.000Z"
    } } }
```
Qui il locale ha applicato uno sconto di 1,50 € al conto (`adjustmentCents` negativo) e ha già incassato 5,00 €: si potrà pagare **solo per importo** (fino a `remainingCents`), non per righe.

#### Campi della risposta
| Campo | Significato |
|---|---|
| `place`, `table`, `mode` | come nella risoluzione |
| `open` | `true` se il tavolo ha un conto aperto; `false` (con `bill: null`) se non ne ha |
| `bill.ref` | identificativo **opaco** di questo conto (22 caratteri), stabile finché il conto resta aperto; cambia se il tavolo viene chiuso e riaperto, e anche se l'attività sostituisce la chiave dei QR del punto vendita (vedi «`ETag` e righe»). `null` quando il conto è `notSynced` e non è leggibile. Non interpretarlo |
| `bill.currency` | valuta, codice di tre lettere maiuscole (per esempio `EUR`) |
| `bill.lines` | le righe del conto (sotto); vuota se il conto non ha righe o non sono leggibili |
| `bill.totalCents` | **totale del conto in centesimi, come calcolato dalla cassa del locale**. È l'importo che fa fede |
| `bill.linesTotalCents` | somma dei totali delle righe in `lines` |
| `bill.adjustmentCents` | `totalCents − linesTotalCents`: sconti o maggiorazioni applicati all'intero conto, resi. Positivo = il conto vale più delle righe, negativo = meno |
| `bill.paidCents` | quanto è già stato pagato: incassato dal locale e pagamenti confermati tramite le integrazioni (il tuo e quelli degli altri integratori) |
| `bill.heldCents` | importo in corso di pagamento: la somma delle trattenute attive (non scadute) di tutti gli integratori, mancia esclusa |
| `bill.remainingCents` | `max(0, totalCents − paidCents − heldCents)`: quanto resta da pagare e da trattenere. È il massimo di una nuova trattenuta |
| `bill.linesAvailable` | `true` se si potrà pagare **per righe**; altrimenti si potrà pagare solo per importo (vedi sotto) |
| `bill.acceptingPayments` | `true` se il conto può ricevere un pagamento dalla tua integrazione adesso |
| `bill.reason` | se `acceptingPayments` è `false`, il perché (tabella sotto); `null` se `acceptingPayments` è `true` |
| `bill.savedAt` | quando il locale ha salvato il conto l'ultima volta (ISO 8601, UTC); `null` se non noto |

Ogni riga di `lines`:
| Campo | Significato |
|---|---|
| `lineId` | identificativo **opaco** della riga (vedi «`ETag` e righe») |
| `kind` | `product` (un prodotto), `seats` (coperto), `service` (servizio), `tip` (mancia), `discountLine` (riga di sconto) |
| `name` | nome da mostrare al cliente, testo semplice di al più 120 caratteri |
| `quantity` | quantità (può essere decimale, per esempio un prodotto a peso) |
| `unitPriceCents` | prezzo unitario **IVA inclusa**, prima dello sconto di riga, in centesimi |
| `discountPercent` | sconto di riga in percentuale (`0`–`100`) |
| `totalCents` | totale della riga in centesimi, sconto di riga applicato, **comprese le sue righe figlie** |
| `paidQuantity` | quanto della riga è già stato pagato tramite le integrazioni, nell'unità di `quantity` (`0` per una riga figlia) |
| `heldQuantity` | quanto della riga è riservato da trattenute attive (`0` per una riga figlia) |
| `selectable` | `true` se puoi scegliere questa riga per pagarla; vedi sotto |
| `children` | righe figlie con la stessa forma: le **varianti** di un prodotto (per esempio «Formaggio» aggiunto a un hamburger) e le **voci di un menu**. Il totale della riga padre già le comprende: non sommarle di nuovo |

**Importi.** Tutti gli importi sono **interi in centesimi**, nella valuta `currency`: non servono né si usano decimali. Il **totale della cassa (`totalCents`) fa fede**: le righe sono un dettaglio per mostrare il conto e per scegliere cosa pagare, e il loro totale può differire per sconti o maggiorazioni applicati all'intero conto (`adjustmentCents`). Non ricalcolare mai il totale a partire dalle righe.

**Righe selezionabili.** Una riga è `selectable` solo se: `linesAvailable` è `true`, è una riga di primo livello (mai una variante o una voce di menu da sola), è un prodotto o un coperto, il suo totale è positivo e ne resta una parte né pagata né trattenuta (`quantity − paidQuantity − heldQuantity > 0`). Servizio, mancia e righe di sconto non sono selezionabili: si pagano come parte dell'importo.

**Quando le righe non sono disponibili (`linesAvailable: false`).** Succede se il conto ha uno sconto o una maggiorazione sull'intero conto (`adjustmentCents` diverso da `0`), se il locale ha già registrato **un qualunque pagamento** su quel conto, se il conto è diviso, se non resta nulla da pagare, se le righe del conto non sono leggibili in modo affidabile (per esempio sono troppe: oltre 500) o se il conto è stato spostato o unito dopo un pagamento per righe (le righe cambiano identificativo). In questi casi nessuna riga è `selectable`: si potrà pagare solo l'importo. Le righe sono comunque elencate, tranne quando non sono leggibili in modo affidabile (allora `lines` è vuoto e `adjustmentCents` è tutto il totale). Il totale resta valido.

#### Perché un conto non accetta pagamenti (`reason`)
Le ragioni si valutano **in quest'ordine** e vale la prima:

| `reason` | Significato | Che cosa fare |
|---|---|---|
| `notSynced` | il locale non ha ancora comunicato il conto in una forma leggibile (o il suo totale non è utilizzabile) | riprova dopo qualche secondo, senza insistere in ciclo; non mostrare importi |
| `billSplit` | il conto è diviso (sottotavoli, per persona o per parti) | il conto non si paga da qui: mostralo, se vuoi, in sola lettura |
| `paid` | non resta nulla da pagare, **anche senza contare le trattenute attive** (un conto il cui resto è tutto trattenuto non è `paid`: le trattenute possono ancora essere annullate o scadere) | mostra «conto pagato» |
| `placeOffline` | il server del locale non risponde da più di 2 minuti e mezzo | riprova più tardi: non c'è modo di sapere se il conto è cambiato |
| `notAccepting` | il locale non ha attivato il pagamento dei conti dal tavolo (o lo ha disattivato) | non proporre il pagamento: **è il locale ad attivare i pagamenti dal tavolo**, dal proprio software, e può disattivarli; la lettura mostra il cambiamento |

`acceptingPayments` è `true` solo per i locali che hanno attivato i pagamenti dal tavolo e il cui server è raggiungibile; non dedurlo dal locale o dall'ora, **leggi sempre il campo**. Finché un locale non li ha attivati, la lettura serve a mostrare il conto al cliente. Se il locale disattiva i pagamenti, le tue trattenute non confermate vengono rilasciate (stato `released`); quelle già confermate restano e il locale le applica.

#### `ETag` e righe
- Ogni risposta con un conto leggibile ha un `ETag` che cambia a **ogni modifica del conto** da parte del locale (una riga aggiunta, un conto spostato su un altro tavolo o unito a un altro, il ricalcolo del servizio…). Uguale `ETag` = stesso conto, nessuna modifica.
- Un `lineId` è un identificativo **opaco**: non interpretarlo né costruirlo. Resta uguale tra due letture dello stesso conto, ma **vale solo insieme all'`ETag` con cui lo hai letto**: se il conto cambia (anche per uno spostamento o un'unione di tavoli) gli identificativi delle righe possono cambiare.
- **Prima di far pagare per righe, rileggi sempre il conto**, mostra al cliente le righe attuali e usa l'`ETag` e i `lineId` di quella lettura. Se l'`ETag` è cambiato rispetto a quello che il cliente ha visto, mostragli di nuovo il conto aggiornato.
- Per pagare un importo non servono le righe: usa `remainingCents` della lettura più recente.
- Per pagare serve **sempre** l'`ETag`: lo passi in `If-Match` alla trattenuta (vedi «Pagamenti al tavolo»).
- L'`ETag` è del conto, non una promessa di validità nel tempo: non memorizzare conti a lungo.
- Il `ref` è lo stesso per tutta la vita del conto; un conto nuovo sullo stesso tavolo ha un `ref` diverso.
- **Sostituzione della chiave dei QR.** Se l'attività sostituisce la chiave dei QR del punto vendita (per esempio dopo aver ristampato tutti i QR), i vecchi codici non valgono più (`404`) e, rileggendo il conto con un codice nuovo, `ref`, `lineId` ed `ETag` sono diversi anche se il conto è lo stesso: usa solo quelli della nuova lettura. Le trattenute e i pagamenti fatti prima **restano validi** e si confermano, annullano e leggono come sempre; il loro `billRef` può essere diverso dal `ref` del conto letto dopo.

#### Errori e limiti
- **`404 NOT_FOUND` uniforme.** Per qualunque motivo il codice non risolve, come per `resolution`: la risposta è sempre la stessa e non rivela se un'attività esiste. Un tavolo senza conto **non** è un `404`: è `200` con `open: false`.
- **`429`.** Valgono gli stessi limiti sui fallimenti della risoluzione (un `404` conta, una lettura riuscita no), i limiti generali e un limite di letture (600 al minuto, condiviso con la risoluzione dei codici e la lettura dei pagamenti). Rispetta `Retry-After`.
- **Altri errori:** `401`, `403` (non hai `tableBills:read`), `422` (corpo non valido), `503` (servizio sospeso temporaneamente o lettura troppo lenta: riprova dopo `Retry-After`, se presente, o più tardi).
- **Frequenza di lettura.** Non rileggere il conto in ciclo serrato: se vuoi tenere aggiornata la pagina del cliente, rileggilo a intervalli di qualche secondo e confronta l'`ETag`. Ogni lettura conta nei tuoi limiti al minuto.
- **Dati.** Il conto mostra solo righe, importi e stato dei pagamenti: **nessun dato del cliente, dell'operatore o note del locale**.

### Pagamenti al tavolo
Dopo aver letto il conto, il cliente può pagarne una parte (o tutto) dalla tua app. Il pagamento è una **trattenuta** (riservi l'importo sul conto del locale per 5 minuti), poi **incassi** dal cliente con il tuo provider di pagamento, poi **confermi** a Flood. Il locale riceve la conferma e registra il pagamento sul conto del tavolo. Cinque chiamate, tutte con il token e la prova DPoP (`htm` e `htu` della chiamata che fai):

| Chiamata | Serve a | Permesso |
|---|---|---|
| `POST /partner/v1/table-codes/payments` | trattenere un importo del conto | `tablePayments:write` |
| `POST /partner/v1/table-payments/{id}/confirmation` | dichiarare che hai incassato | `tablePayments:write` |
| `DELETE /partner/v1/table-payments/{id}` | annullare una trattenuta non confermata | `tablePayments:write` |
| `GET /partner/v1/table-payments/{id}` | leggere un pagamento | `tablePayments:read` o `tablePayments:write` |
| `GET /partner/v1/table-payments?placeId=…` | elencare i tuoi pagamenti, anche per riprendere dopo un errore | `tablePayments:read` o `tablePayments:write` |

Ogni risposta ha `Cache-Control: no-store`. Vedi i pagamenti **solo tu**: un pagamento di un altro integratore, o di un punto vendita per cui non sei autorizzato, risponde sempre `404`.

#### Il flusso, passo per passo
1. **Leggi il conto** (`POST /partner/v1/table-codes/bill`): controlla `acceptingPayments`, scegli l'importo (`remainingCents` al massimo) o le righe (`lineId` con `selectable: true`) e **conserva l'`ETag`** della risposta.
2. **Trattieni** (`POST /partner/v1/table-codes/payments`), con `If-Match` = quell'`ETag` e una `Idempotency-Key` nuova. Se rispondi `201`, l'importo è riservato per te fino a `holdExpiresAt` (5 minuti): nessun altro può pagarlo.
3. **Incassa dal cliente soltanto dopo il `201`** e prima di `holdExpiresAt`, per `amountCents + tipCents`. Non addebitare mai prima della trattenuta: se la trattenuta viene rifiutata, il cliente non deve aver pagato nulla.
4. **Conferma** (`POST …/confirmation`) subito dopo l'incasso, con il riferimento dell'incasso presso il tuo provider.
5. Se l'incasso fallisce o il cliente rinuncia, **annulla** (`DELETE`): l'importo torna disponibile subito (altrimenti si libera da solo alla scadenza).

#### POST /partner/v1/table-codes/payments
Trattiene un importo del conto del tavolo a cui porta il codice. Il codice si riconosce come per la lettura del conto (stesso `404` uniforme e stessi limiti sui fallimenti).
- **Intestazioni obbligatorie:**
  - `Idempotency-Key`: un UUID nuovo per ogni tentativo di pagamento. Se non sai se la richiesta è arrivata (timeout, errore di rete), **ripetila con la stessa chiave, lo stesso corpo e una prova DPoP nuova** (nuovo `jti` e nuovo `iat`: una prova già usata dà `401 INVALID_DPOP_PROOF`): ottieni lo stesso pagamento (nello stato in cui si trova adesso), mai un secondo. La chiave vale 24 ore; con la stessa chiave e un corpo diverso ricevi `409`. Se la prima richiesta non si è mai conclusa la chiave resta riservata fino alla scadenza: in quel caso ritrova il pagamento con `GET /partner/v1/table-payments?placeId=…&reference=…`.
  - `If-Match`: l'`ETag` del conto **esattamente come l'hai letto**, virgolette comprese (per esempio `"Q3m0n2gqkq9bYb3m1l0Z8A.7"`). Un solo valore: elenchi, `W/"…"` e `*` non sono ammessi. Mancante o malformato: `422`; il conto è cambiato dopo la tua lettura: `412`; è un altro conto (il tavolo è stato chiuso e riaperto): `409`.
- **Corpo** (al più 16 KB, JSON, nessun'altra proprietà):

  | Campo | Significato |
  |---|---|
  | `code` | il codice del QR, come per la lettura |
  | `reference` | il **tuo** riferimento del pagamento: 1–64 caratteri tra lettere, cifre e `. _ : -`. **Univoco per te e per punto vendita, per sempre** (un riferimento già usato è `409`). **Non metterci dati personali** del cliente: usa un identificativo interno opaco |
  | `amountCents` | importo da trattenere in centesimi, intero ≥ 1, **mancia esclusa**; al massimo il `remainingCents` della tua lettura e il massimo per pagamento (5000 € salvo accordi diversi) |
  | `tipCents` | mancia in centesimi, intero ≥ 0, non oltre `amountCents` e non oltre 10 000 (100 €). La mancia è **in più** del conto: incassi `amountCents + tipCents` e il locale la registra come mancia |
  | `lines` | facoltativo: per pagare **per righe**, da 1 a 100 voci `{ "lineId", "quantity" }` (nessuna riga ripetuta). Senza `lines` il pagamento è per importo |

  **Per righe.** Ogni `lineId` è quello della tua ultima lettura (vale solo con quell'`ETag`) e deve avere `selectable: true`. La `quantity` è un numero intero di unità, al più `quantity − paidQuantity − heldQuantity` della riga; una riga con quantità **non intera** (per esempio un prodotto a peso) si paga solo per intero e con la sua quantità esatta, e una riga che costa meno di un centesimo a unità si paga solo per intero. **Non calcoli tu l'importo:** `amountCents` deve essere esattamente la somma delle quote delle righe, calcolate così: il totale della riga (le sue righe figlie comprese) è diviso per la quantità in centesimi interi, ogni unità costa il totale diviso la quantità, arrotondato per difetto, e **l'ultima unità** della riga chiude il totale. Per esempio una riga da 8,99 € di 3 pezzi vale 299, 299 e 301 centesimi: pagando un pezzo alla volta paghi 299, poi 299, poi 301. Se `amountCents` non coincide con le quote, ricevi `422` (`amountCents` / `incorrect`).
- **Richiesta**
  ```http
  POST /partner/v1/table-codes/payments HTTP/1.1
  Host: <host>
  Authorization: DPoP fc_iat_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  DPoP: eyJ0eXAiOiJkcG9wK2p3dCIsImFsZyI6IkVTMjU2Iiwi...
  Content-Type: application/json
  Idempotency-Key: <UUID generato dal tuo sistema>
  If-Match: "Q3m0n2gqkq9bYb3m1l0Z8A.7"

  { "code": "AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA", "reference": "pay-2026-000123", "amountCents": 1000, "tipCents": 100 }
  ```
  Per righe, per esempio un hamburger e un coperto:
  ```json
  { "code": "AaChoqOkpaan2Alx5vHdjBP4sY8yJ4LeEA", "reference": "pay-2026-000124", "amountCents": 1100, "tipCents": 0,
    "lines": [ { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "quantity": 1 }, { "lineId": "d9LsU2oE5rNb8GmV4iWqKw", "quantity": 1 } ] }
  ```
- **Risposta `201`**, con `Location: /partner/v1/table-payments/6571a4f3c2b8e90012ab5001`:
  ```json
  { "data": {
      "id": "6571a4f3c2b8e90012ab5001",
      "placeId": "665f1c2e9b1d4a0012ab34c3",
      "reference": "pay-2026-000123",
      "billRef": "Q3m0n2gqkq9bYb3m1l0Z8A",
      "status": "held",
      "amountCents": 1000,
      "tipCents": 100,
      "lines": [],
      "holdExpiresAt": "2026-12-17T10:20:30.000Z",
      "method": null,
      "providerReference": null,
      "confirmedAt": null,
      "overdue": false,
      "outcome": null,
      "delivered": false,
      "createdAt": "2026-12-17T10:15:30.000Z",
      "updatedAt": "2026-12-17T10:15:30.000Z"
  } }
  ```
  Con le righe, `lines` elenca ciò che hai pagato: `[ { "lineId": "Xk2nV0c8mQe4tL9aR7uYhA", "quantity": 1, "amountCents": 900 }, { "lineId": "d9LsU2oE5rNb8GmV4iWqKw", "quantity": 1, "amountCents": 200 } ]`. Importi e quantità sono **fissati** nella trattenuta.
- **Dopo la trattenuta**, rileggendo il conto vedrai l'importo in `heldCents` (e `heldQuantity` sulle righe): è la tua trattenuta, e quelle degli altri, a ridurre `remainingCents`.
- **Rifiuti `409 CONFLICT`:** il corpo dell'errore indica `details: [{ "field", "issue" }]`:

  | `field` / `issue` | Significato e che cosa fare |
  |---|---|
  | `bill` / `noOpenBill` | il tavolo non ha un conto aperto |
  | `bill` / `notSynced`, `billSplit`, `paid`, `placeOffline`, `notAccepting` | il conto non accetta pagamenti: sono le ragioni di `reason` della lettura del conto (vedi la tabella sopra) |
  | `bill` / `billChanged` | il conto del tavolo non è più quello che hai letto (chiuso e riaperto): rileggi |
  | `lines` / `linesUnavailable` | il conto non si può pagare per righe (sconto sul conto, pagamenti già registrati, righe non leggibili…): paga per importo |
  | `lines.N` … `/ linesUnavailable` | la riga `N` non è selezionabile (già pagata o trattenuta per intero, o non pagabile da sola) |
  | `lines.N.quantity` / `exceedsRemaining` | la quantità chiesta supera quanto resta della riga: rileggi il conto |
  | `amountCents` / `exceedsRemaining` | l'importo supera quanto resta da pagare (anche per le trattenute di altri): rileggi il conto e riduci |
  | `reference` / `duplicateReference` | hai già usato questo riferimento in questo punto vendita |
  | `payment` / `tableHoldLimit` | ci sono già 3 trattenute attive sul tavolo: riprova tra poco |
  | `payment` / `integratorHoldLimit` | hai già 10 trattenute attive in questo punto vendita |
  | `payment` / `billLimit` | il conto ha già raggiunto il numero massimo di pagamenti (100) |
  | `Idempotency-Key` / `reused` | stessa chiave con un corpo diverso |
  | `Idempotency-Key` / `pending` | stessa chiave e stesso corpo di una richiesta che non si è mai conclusa: ritrova il pagamento per `reference` |
- **`422`:** campi del corpo non validi o non previsti; `Idempotency-Key` o `If-Match` mancanti o malformati (`field` `Idempotency-Key` o `If-Match`); `amountCents` o `tipCents` oltre i massimi (`maximum`); `lines.N.lineId` / `unknown` (riga che non è del conto letto); `lines.N.quantity` / `incorrect` (quantità non ammessa); `amountCents` / `incorrect` (importo diverso dalla somma delle righe). **`412`:** il conto è cambiato dopo la tua lettura: rileggilo, mostra al cliente il conto aggiornato e riprova con il nuovo `ETag`. **`503`:** il servizio è sospeso o non disponibile temporaneamente; non hai ottenuto una trattenuta, quindi **non addebitare il cliente**: riprova più tardi (dopo `Retry-After`, se presente) con la stessa `Idempotency-Key`, lo stesso corpo e una prova DPoP nuova.

#### POST /partner/v1/table-payments/{id}/confirmation
Dichiari che hai **incassato** il pagamento trattenuto. Corpo (al più 2 KB, nessun'altra proprietà):
```json
{ "method": "electronic", "providerReference": "PSP-8f3a21c" }
```
- `method`: `electronic` (carta o portafoglio elettronico) o `voucher` (buono). `providerReference`: il riferimento dell'incasso presso il tuo provider, 1–128 caratteri stampabili senza spazi; **deve essere diverso per ogni pagamento tuo** (un riferimento già usato per un altro tuo pagamento è `409`).
- **Risposta `200`** con il pagamento: `status: "confirmed"`, `method`, `providerReference`, `confirmedAt`.
- Ripetere la **stessa** conferma (stesso `method` e `providerReference`, con una prova DPoP nuova) è sicuro: `200` con lo stesso pagamento. Una conferma con un **altro** riferimento su un pagamento già confermato è `409` (`providerReference` / `alreadyConfirmed`).
- **Se hai confermato in ritardo.** La trattenuta dura 5 minuti. Se l'incasso del cliente ha richiesto più tempo, **puoi ancora confermare fino a 10 minuti dopo la scadenza**: la conferma è accettata solo se il conto è ancora lo stesso, l'importo è ancora disponibile e le righe sono ancora libere. Non conta, invece, se nel frattempo il locale ha disattivato i pagamenti dal tavolo o il suo software di cassa è stato scollegato: hai già incassato, e il locale riceve il pagamento e lo applica (o lo rifiuta con il suo esito). Se non lo è, la risposta è `409` (`payment` / `holdExpired`): **devi rimborsare il cliente**. Oltre i 10 minuti dalla scadenza la risposta è sempre `409` `holdExpired`.
- Un pagamento annullato (`released`) non si può confermare: `409` (`payment` / `released`). Succede anche se, prima della tua conferma, Flood ha rilasciato la trattenuta (vedi sotto, «Il pagamento: campi e stati»): **rimborsa il cliente**.
- **Dopo la trattenuta il tavolo può cambiare.** Se nel frattempo il tavolo viene tolto dalla sala del locale, o il locale disattiva i QR o il servizio di pagamento, la conferma e l'annullo della trattenuta già fatta funzionano ancora (nuove letture e trattenute su quel tavolo, invece, rispondono `404`). Se invece il punto vendita non è più attivo o non sei più autorizzato, anche la conferma risponde `404`: **rimborsa il cliente** e, se serve, contatta il locale.
- **`503`:** il servizio è sospeso o non disponibile temporaneamente e la conferma non è riuscita. Ripetila con lo stesso `method` e `providerReference` e una prova DPoP nuova (è sicuro; dopo `Retry-After`, se presente) entro i 10 minuti dalla scadenza della trattenuta; se la trattenuta nel frattempo risulta `released` o la conferma non è più possibile, **rimborsa il cliente**.

#### DELETE /partner/v1/table-payments/{id}
Annulla una trattenuta **non confermata**: l'importo torna subito disponibile sul conto. Nessun corpo.
- **Risposta `200`** con il pagamento (`status: "released"`).
- Ripetibile (con una prova DPoP nuova): se la trattenuta è già annullata o scaduta la risposta è `200` con lo stato in cui si trova, senza altri effetti.
- Un pagamento già confermato non si annulla: `409` (`providerReference` / `alreadyConfirmed`). Se hai incassato e vuoi tornare indietro, **rimborsa tu il cliente presso il tuo provider**.

#### GET /partner/v1/table-payments/{id} e GET /partner/v1/table-payments
- **Un pagamento:** `200` con il pagamento. Una trattenuta scaduta si legge `expired`.
- **Elenco:** parametri in query `placeId` (**obbligatorio**: il punto vendita), `reference` (il tuo riferimento, per ritrovare un pagamento), `updatedSince` (data e ora ISO 8601: solo i pagamenti modificati da quell'istante in poi), `cursor` e `limit` (1–100, predefinito 20). I pagamenti sono in ordine di ultima modifica, dal meno recente, e vedi solo i tuoi. Risposta `200`:
  ```json
  { "data": [ { "id": "6571a4f3c2b8e90012ab5001", "placeId": "665f1c2e9b1d4a0012ab34c3", "reference": "pay-2026-000123", "billRef": "Q3m0n2gqkq9bYb3m1l0Z8A",
                "status": "confirmed", "amountCents": 1000, "tipCents": 100, "lines": [],
                "holdExpiresAt": "2026-12-17T10:20:30.000Z", "method": "electronic", "providerReference": "PSP-8f3a21c",
                "confirmedAt": "2026-12-17T10:17:02.000Z", "overdue": false, "outcome": null, "delivered": false,
                "createdAt": "2026-12-17T10:15:30.000Z", "updatedAt": "2026-12-17T10:17:02.000Z" } ],
    "page": { "limit": 20, "next": null } }
  ```
  Per riprendere dopo un errore di rete: `GET /partner/v1/table-payments?placeId=665f1c2e9b1d4a0012ab34c3&reference=pay-2026-000123`. Per allineare i tuoi pagamenti, passa a `updatedSince` l'ultimo `updatedAt` già letto (meno un po' di margine) e aggiorna per `id`.
- Errori: `404` (pagamento o punto vendita non tuoi, sconosciuti o non più autorizzati), `403` (non hai nessun permesso sui pagamenti), `422` (parametri non validi, `placeId` mancante), `429`.

#### Il pagamento: campi e stati
| Campo | Significato |
|---|---|
| `id` | identificativo del pagamento |
| `placeId` | il punto vendita |
| `reference` | il riferimento che hai scelto |
| `billRef` | il `ref` del conto su cui è il pagamento |
| `status` | stato, sotto |
| `amountCents`, `tipCents` | importo e mancia in centesimi |
| `lines` | `[{ lineId, quantity, amountCents }]` delle righe pagate, `[]` per un pagamento per importo |
| `holdExpiresAt` | quando scade la trattenuta (ISO 8601, UTC) |
| `method`, `providerReference`, `confirmedAt` | come hai dichiarato l'incasso; `null` finché non confermi |
| `overdue` | `true` se il pagamento è confermato da più di 10 minuti e il locale non ha ancora risposto: contatta il locale; se non verrà applicato, rimborsa. Un pagamento con un esito non è mai `overdue` |
| `delivered` | `true` quando il software del locale ha **letto** il pagamento confermato: sa che c'è e lo sta per applicare. `false` finché non lo legge (e per i pagamenti non confermati). Non è l'esito: attendi sempre `outcome` |
| `outcome` | l'esito del locale, `{ status, reason, at }` (`at`: ISO 8601, UTC); `null` finché il locale non risponde. `reason` è `null` se `applied` |
| `createdAt`, `updatedAt` | ISO 8601, UTC |

| `status` | Significato | Che cosa fare |
|---|---|---|
| `held` | importo trattenuto, nulla incassato | incassa e conferma entro `holdExpiresAt`, oppure annulla |
| `confirmed` | hai incassato e dichiarato | attendi l'esito del locale |
| `applied` | il locale ha registrato il pagamento sul conto | fatto; il cliente ha pagato |
| `rejected` | il locale non ha potuto registrarlo (`outcome.reason`) | **rimborsa il cliente** |
| `released` | trattenuta annullata (da te o da Flood) | niente da rimborsare se non hai incassato |
| `expired` | la trattenuta è scaduta senza conferma | se hai già incassato, prova a confermare (sopra) altrimenti **rimborsa** |

Flood rilascia da sola le tue trattenute non confermate (stato `released`) se il tuo accesso viene sospeso o revocato, se un'attività revoca o riduce il tuo consenso, se il locale disattiva i pagamenti dal tavolo o il suo software di cassa viene scollegato, o se Flood sospende temporaneamente questo servizio: i pagamenti già confermati non si toccano. Il locale **applica** il pagamento confermato al conto del tavolo e te lo comunica con l'**esito**: `applied` o `rejected`. Finché non risponde il pagamento resta `confirmed` e, dopo 10 minuti, `overdue`: per conoscere l'esito rileggi il pagamento con `GET` (o con l'elenco).

**Esito `applied`.** Il locale ha registrato il pagamento (importo e mancia) sul conto: rileggendo il conto, `paidCents` lo comprende. **Esito `rejected`.** Il locale non ha potuto applicarlo e **tu devi rimborsare il cliente**; il pagamento non conta più nel conto, quindi l'importo e le righe tornano pagabili. `outcome.reason` dice perché:

| `outcome.reason` | Significato |
|---|---|
| `billClosed` | il conto è stato chiuso nel frattempo |
| `billSplit` | il conto è stato diviso e il pagamento non si può applicare |
| `linesChanged` | le righe pagate non ci sono più (spostate, unite o tolte) |
| `notApplicable` | un altro motivo impedisce al locale di applicarlo |

Un pagamento `applied` o `rejected` è definitivo: l'esito non cambia più.

**Se il conto cambia dopo che hai confermato.** Se il conto cambia dopo la tua conferma e il pagamento eccede ciò che resta da pagare, il locale lo applica comunque e gestisce la differenza al suo interno: non è un errore per te.

#### Che cosa devi fare (obblighi del pagamento)
- **Addebita il cliente solo dopo aver ricevuto `201` dalla trattenuta**, mai prima, e solo per `amountCents + tipCents`.
- **Conferma subito** dopo l'incasso e comunque **entro 10 minuti dalla scadenza** della trattenuta.
- **Rimborsa il cliente** se la conferma risponde `409` `holdExpired` o `released`, se il pagamento diventa `rejected`, o se risulta `expired` dopo che hai incassato e non riesci a confermarlo.
- **Non ripetere un pagamento con una nuova `Idempotency-Key` se non sai com'è finito il precedente:** ritrovalo con `GET /partner/v1/table-payments?placeId=…&reference=…` (o ripeti la stessa richiesta con la stessa chiave e una prova DPoP nuova) e controlla lo `status`.
- **Un `reference` e un `providerReference` per ogni pagamento**, mai riutilizzati. Il `reference` **non deve contenere dati personali** del cliente.
- **Rileggi il conto** (e mostra al cliente l'importo aggiornato) prima di ogni nuova trattenuta e dopo ogni `409` o `412`.
- Non tenere trattenute inutilizzate: annullale (`DELETE`) se il cliente rinuncia.
- Se vedi `overdue: true`, non lasciare il cliente nel dubbio: contatta il locale.

#### Limiti dei pagamenti
Oltre ai limiti generali: **massimo 3 trattenute attive per tavolo**, **10 per te in ogni punto vendita**, **100 pagamenti per conto**; **120 operazioni di scrittura al minuto** (trattenute, conferme e annulli insieme); **60 trattenute al minuto per punto vendita** per integratore (e un tetto complessivo per punto vendita per tutti gli integratori); **600 letture al minuto** (risoluzioni dei codici, conti e pagamenti insieme). Valori indicativi, salvo accordi diversi. Oltre: `429` con `Retry-After`. Importo massimo di un pagamento: 5000 € salvo accordi diversi.

### Limiti di utilizzo
- **Richieste:** per integratore, **60 al minuto** e **10 000 al giorno** (giorno UTC), salvo valori diversi concordati. Ogni risposta riporta `RateLimit-Limit`, `RateLimit-Remaining` e `RateLimit-Reset` (secondi alla riapertura della finestra). Oltre il limite al minuto: `429` con codice `RATE_LIMITED` e `Retry-After`; oltre la quota giornaliera: `429` con codice `QUOTA_EXCEEDED` e `Retry-After` fino a mezzanotte UTC.
- **Per attività:** per ogni attività che ti ha autorizzato vale anche un limite di richieste al minuto (60 salvo accordi diversi), così un'attività non consuma tutto il tuo budget; oltre, `429` con `Retry-After`.
- **Token:** al massimo **30 token al minuto** (60 richieste al minuto da uno stesso indirizzo IP al token endpoint). Un token vale 5 minuti: riutilizzalo, non chiederne uno per chiamata.
- **Pagamenti al tavolo:** limiti propri, descritti in «Limiti dei pagamenti».
- **Tentativi non riusciti:** troppi tentativi con credenziali non valide dallo stesso indirizzo IP sono rifiutati con `429` per un breve periodo, anche con credenziali giuste.
- Rispetta sempre `Retry-After` e non ripetere subito una richiesta respinta.

### Errori delle chiamate con il token
Stesso formato delle altre API: `{ "error": { "code": "…", "message": "…" } }`.

| Stato | `error.code` | Significato |
|---|---|---|
| `401` | `UNAUTHENTICATED` | token assente, scaduto, sconosciuto, non legato alla chiave della prova, integratore non attivo, chiave revocata o scaduta, indirizzo IP non ammesso, oppure schema diverso da `DPoP`. **Sempre la stessa risposta**: chiedi un token nuovo e, se l'errore resta, contatta Flood |
| `401` | `INVALID_DPOP_PROOF` | prova DPoP assente o non valida, oppure già usata su una chiamata che scrive (trattenuta, conferma, annullo): ogni tentativo, anche con la stessa `Idempotency-Key`, vuole una prova nuova (header `WWW-Authenticate: DPoP algs="ES256"`) |
| `403` | `FORBIDDEN` | l'operazione richiede un permesso che non fa parte di quelli che Flood ti ha assegnato |
| `404` | `NOT_FOUND` | la risorsa non esiste, il punto vendita non è attivo **o non sei autorizzato** per quell'attività o punto vendita: le situazioni non si distinguono |
| `405` | `METHOD_NOT_ALLOWED` | metodo non previsto (metodi ammessi nell'header `Allow`) |
| `409` | `CONFLICT` | la richiesta è in conflitto con lo stato del conto o del pagamento (`details` dice quale: vedi «Pagamenti al tavolo») |
| `412` | `PRECONDITION_FAILED` | il conto è cambiato dopo la tua lettura (`If-Match` non più valido): rileggilo |
| `413` | `PAYLOAD_TOO_LARGE` | corpo oltre il limite (16 KB per una trattenuta, 2 KB per una conferma) |
| `422` | `VALIDATION_ERROR` | corpo, parametri o intestazioni non validi o non previsti (`details` indica il campo) |
| `429` | `RATE_LIMITED` / `QUOTA_EXCEEDED` | limite al minuto o quota giornaliera superati |
| `503` | `SERVICE_UNAVAILABLE` | il servizio è sospeso o non disponibile temporaneamente; riprova dopo `Retry-After`, se presente, o più tardi. Una trattenuta (con la stessa `Idempotency-Key`) o una conferma (con lo stesso riferimento) si può ripetere senza rischio di doppioni, **con una prova DPoP nuova** |
| `500` | `INTERNAL_ERROR` | errore del servizio; riprova più tardi |

Ogni risposta contiene `X-Request-Id`: indicalo quando contatti l'assistenza. Le risposte non sono memorizzabili in cache e non hanno intestazioni CORS: queste API si chiamano **solo da server a server**.

### Obblighi dell'integratore
- **Proteggi la chiave privata** in un KMS o HSM, senza possibilità di esportarla. Una chiave sospetta compromessa va fatta **revocare subito** da Flood: le chiavi hanno una scadenza (al massimo 2 anni) e vanno ruotate prima, registrando la nuova mentre la vecchia è ancora attiva.
- **Mai in un browser o in un'app distribuita:** né la chiave, né l'asserzione, né il token. Le tue app parlano con **il tuo** server, e solo il tuo server chiama queste API. Anche un cliente finale non deve mai ricevere il token.
- **Limita da dove chiami:** fornisci a Flood l'elenco degli indirizzi IP (singoli o intervalli, IPv4 o IPv6, fino a 20 voci) dai quali i tuoi server chiamano; le richieste da altri indirizzi sono rifiutate.
- **Non scrivere nei log** asserzioni, prove DPoP, token o chiavi private.
- Tieni **aggiornato il contatto per la sicurezza**: Flood lo usa per avvisarti di problemi.
- Gestisci `401` (non ripetere in ciclo: nuovo token una volta, poi segnala), `403`, `404` (potresti non essere più autorizzato: rileggi `GET /me`), `429` e `503` rispettando `Retry-After`.
- Per i pagamenti al tavolo valgono gli obblighi elencati in «Che cosa devi fare (obblighi del pagamento)»: addebito solo dopo la trattenuta, rimborso su `holdExpired` o `rejected`, nessun dato personale nel `reference`, recupero con `?reference=`.
- Se un consenso viene revocato o l'accesso sospeso, le tue richieste smettono di funzionare subito: non è un malfunzionamento.

## Buone pratiche di integrazione
- Conserva la chiave in un gestore di segreti e **non** inserirla in repository, log o richieste di assistenza; se sospetti che sia esposta, chiedi subito la revoca.
- Usa una chiave per ogni sistema, con i soli permessi e le sole restrizioni che servono.
- Gestisci `401` (chiave non più valida: avvisa l'amministratore, non ripetere in ciclo), `403`, `404` e `429` (rispetta `Retry-After`).
- Metti in cache le letture che cambiano di rado (listini, aliquote, anagrafiche) invece di richiederle a ogni operazione.
- Per tenere allineato il catalogo usa l'aggiornamento incrementale (`updatedSince`) più una rilettura completa periodica; per le scritture genera un `Idempotency-Key` per ogni creazione e conserva l'`ETag` di ogni voce letta.
- Dai a una chiave di scrittura solo le restrizioni che servono: una chiave senza restrizioni può modificare ogni prodotto dell'attività.
- Per i contatti e le carte, genera un `Idempotency-Key` per ogni creazione e per ogni rettifica, e non ripeterle con una chiave nuova se non sai se la prima è andata a buon fine: leggi prima la carta.
- Per le statistiche di vendita non contare i conti madre `partitioned` come scontrini né sommarne i totali, e non usare le righe "Pasto completo" degli scontrini delle parti per le statistiche sui prodotti.
- Dai `contacts:read` e `fidelityCards:write` solo a chi ne ha davvero bisogno: i contatti sono dati personali e le rettifiche muovono credito.
- Per gli ordini, conserva `id` e `reference`, non confermare al cliente prima di `accepted` e non leggere lo stato più di una volta ogni 10 secondi.
- Registra l'header `X-Request-Id` delle risposte con errore.
