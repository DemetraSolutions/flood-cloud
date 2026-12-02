# Linee Guida API REST

> Regole vincolanti per ogni endpoint. Il legacy esponeva quasi solo `POST` con query MongoDB nel body: qui si applica il paradigma REST in modo rigoroso.

## 1. Risorse e URL
- Le URL identificano **risorse** (sostantivi), mai azioni: `/v1/products`, non `/v1/products/find`.
- Nomi al **plurale**, in inglese, **kebab-case**: `/v1/product-categories`.
- Collezione e elemento: `/v1/products` e `/v1/products/{productId}`.
- **Annidamento** solo per relazioni di appartenenza reali e al massimo un livello: `/v1/companies/{companyId}/places`. Una risorsa con identità propria resta raggiungibile anche dalla radice (`/v1/places/{placeId}`).
- Operazioni che non sono CRUD si modellano come **sotto-risorse** create con `POST`: `POST /v1/sales/{saleId}/refunds`, `POST /v1/groups/{groupId}/suspension`. Le **letture calcolate** con molti parametri, o con dati personali che non devono stare in un URL, sono `POST` che non scrivono nulla: le statistiche (`…/stats/query`) e dal passo ST13b il CRM (`…/crm/customers`, `…/customer`, `…/overview`, `…/birthdays`, con il suffisso `/stream` e `/export`; dal passo ST13c anche le anteprime `…/crm/tags/preview` e `…/crm/segments/preview`, con `/stream`). Tag, segmenti e regole del CRM sono invece risorse REST ordinarie (`…/crm/tags`, `…/crm/segments`: `GET`, `POST` con `Idempotency-Key`, `PATCH` e `DELETE` con `If-Match`); i tag manuali dei clienti sono sotto-risorse create con `POST` (`…/crm/customer/tags`, `…/crm/customers/tags`). Un elenco del CRM non usa `page.next` dell'envelope ma `data.page` con `hasMore` e `nextCursor` (cursore opaco, `limit` 1–200, predefinito 50), perché è calcolato in memoria dal servizio sull'intero insieme filtrato.
- Prefisso di superficie e versione: `/v1` e `/public/v1` (la superficie `/store/v1` è eliminata, D-23) (`doc/Architecture.md` §4). Una modifica incompatibile richiede una nuova versione.
- La terza superficie, `/mcp` (server MCP delle statistiche, passi ST11–ST12), **non è una API REST**: è un unico endpoint `POST /mcp` che parla JSON-RPC 2.0 (Streamable HTTP) e segue il protocollo MCP, non queste regole (nessuna risorsa, nessun verbo HTTP oltre `POST`, gli errori degli strumenti sono risultati `isError`). Valgono però le regole comuni di sicurezza, envelope degli errori HTTP, codici di stato e limiti di questo documento per tutto ciò che precede il messaggio JSON-RPC (autenticazione, `Origin`, tipo e dimensione, limiti). Contratto in `doc/API.md` ("Server MCP delle statistiche").
- Anche `/oauth` (server di autorizzazione OAuth 2.1 dell'MCP, passo ST13) e i tre documenti `/.well-known/oauth-*` **non sono API REST**: sono definiti da RFC (6749, 7009, 7591, 8414, 9207, 9728) e seguono quelli, non queste regole. **Eccezione al formato degli errori:** gli errori di `/oauth/register`, `/oauth/token` e `/oauth/revoke` hanno il formato di RFC 6749 §5.2 (`{ "error": "<codice>", "error_description": "<testo fisso>" }`, non l'envelope `{ "error": { "code", … } }`), sempre `no-store`; `/oauth/authorize` risponde con un redirect (`error`, `state`, `iss`) o, prima che client e indirizzo di ritorno siano validi, con un `400` dello stesso formato. Gli errori dei gate (`413`, `415`, `429` con `Retry-After`) sono anch'essi in questo formato su `/oauth`. Tutto il resto del documento (autenticazione, limiti, codici di stato, nessuna query libera) vale ancora. Le due route del consenso e le due dei collegamenti sono invece normali route REST di `/v1` (envelope standard). Contratto in `doc/API.md` ("Server di autorizzazione OAuth 2.1 dell'MCP").

## 2. Metodi
| Metodo | Uso | Sicuro | Idempotente | Successo |
|---|---|---|---|---|
| `GET` | lettura di collezione o elemento | sì | sì | `200` |
| `POST` | creazione in una collezione / sotto-risorsa azione | no | no (sì con `Idempotency-Key`) | `201` + `Location` |
| `PUT` | sostituzione completa (solo dove ha senso) | no | sì | `200` |
| `PATCH` | modifica parziale (JSON Merge Patch, RFC 7396) | no | no | `200` |
| `DELETE` | eliminazione | no | sì | `204` |
`GET` non modifica mai lo stato e non ha body.

## 3. Rappresentazioni
- `Content-Type: application/json; charset=utf-8`; richieste con altro tipo ⇒ `415`. **Eccezione:** le route in stream delle statistiche (`…/stats/query/stream`, `…/stats/export/stream`, passo ST7b; e dal passo ST13b le `…/stream` del CRM, `…/crm/<risorsa>/stream` e `…/crm/<risorsa>/export/stream`, con le anteprime del passo ST13c `…/crm/tags/preview/stream` e `…/crm/segments/preview/stream`) rispondono `200` con `application/x-ndjson; charset=utf-8`, una riga JSON per `\n` (`progress`, poi una riga finale `result`, `file` o `error`), senza compressione; gli errori prima dello stream restano nell'envelope JSON (`doc/API.md`).
- Campi in **camelCase**; identificativi come stringhe (`"id"`, non `"_id"`).
- Date ISO 8601 in UTC (`2026-10-30T14:05:00.000Z`).
- **Importi in centesimi interi** con valuta esplicita dove serve (mai float per denaro).
- Nessun campo interno o segreto in uscita: ogni risposta passa da un mapper esplicito.
- Envelope: `{ "data": ... }` per i successi; `{ "data": [...], "page": {...} }` per le liste; `{ "error": {...} }` per gli errori.

## 4. Liste: filtri, ordinamento, paginazione
- **Filtri** come parametri nominati e documentati: `GET /v1/products?categoryId=…&status=active`.
- **Ricerca** testuale con `q` (escape delle regex lato server, lunghezza limitata).
- **Ordinamento** `sort=name,-createdAt` solo su campi in allowlist e indicizzati.
- **Paginazione a cursore**: `limit` (default 50, massimo 200) e `cursor` opaco; risposta `page: { limit, next }` con `next: null` all'ultima pagina.
- Nessuna query, proiezione o pipeline MongoDB dal client.

## 5. Codici di stato ed errori
| Codice | Quando | `error.code` |
|---|---|---|
| `400` | JSON malformato | `MALFORMED_JSON` |
| `400` | richiesta malformata (percorso, dimensione o protocollo) | `BAD_REQUEST` |
| `304` | rivalidazione riuscita (`If-None-Match` corrisponde all'`ETag`), senza body; oggi solo `GET /v1/groups/{groupId}` | — |
| `401` | credenziale assente, non valida, scaduta, revocata | `UNAUTHENTICATED`, `TOKEN_EXPIRED`, `CLOCK_SKEW` |
| `401` | credenziali di login errate o account non ammesso (risposta identica per ogni caso) | `INVALID_CREDENTIALS` |
| `403` | autenticato ma senza permesso | `FORBIDDEN` |
| `403` | PIN errato, non impostato o vuoto all'attivazione della modalità UM delle statistiche (risposta identica per ogni caso) | `UM_PIN_INVALID` |
| `403` | vendite non fiscali chieste o trattate dal backoffice senza la modalità UM attiva sulla sessione | `UM_REQUIRED` |
| `403` | password provvisoria da cambiare (consentite solo profilo, cambio password e logout) | `PASSWORD_CHANGE_REQUIRED` |
| `403` | il gruppo non ha acceso il modulo a cui appartiene la route (vale per ogni ruolo, PSA e D compresi; dopo il controllo di gruppo e permesso) | `FEATURE_DISABLED` |
| `403` | il PSA non ha acceso l'interruttore `mcpTokens` della politica di sicurezza: `POST /v1/me/mcp-tokens` (messaggio `MCP tokens are not enabled on this platform`) | `FEATURE_DISABLED` |
| `403` | il server di punto vendita ha una chiave valida ma il punto vendita non è operativo (gruppo sospeso o nel cestino, punto vendita disattivato o con licenza scaduta, azienda nel cestino): nulla è revocato, riprende da solo | `STORE_DISABLED` |
| `403` | il PSA non ha acceso l'interruttore `mcpTokens` («Accesso MCP»): `GET` e `POST /v1/oauth/consent/{request}` (messaggio `MCP access is not enabled on this platform`) | `FEATURE_DISABLED` |
| `404` | inesistente **o fuori scope** | `NOT_FOUND` |
| `405` | metodo non supportato sulla risorsa (+ `Allow`) | `METHOD_NOT_ALLOWED` |
| `406` | `Accept` che non ammette nessuno dei tipi con cui risponde il server MCP (`application/json`, `text/event-stream`); oggi solo `POST /mcp` | `NOT_ACCEPTABLE` |
| `409` | conflitto, duplicato, stato incompatibile | `CONFLICT` |
| `409` | consenso OAuth con già 10 app collegate vive (`POST /v1/oauth/consent/{request}`) | `CONFLICT` |
| `409` | unicità violata, con `details: [{ "field": "username", "issue": "taken" }]` | `CONFLICT` |
| `409` | eliminazione rifiutata: elemento predefinito o ultimo (`default`, `last`) o ancora usato da altri elementi (`referenced`, un `details` per elemento che lo usa) | `CONFLICT` |
| `412` | `If-Match` non corrispondente | `PRECONDITION_FAILED` |
| `413` | payload troppo grande | `PAYLOAD_TOO_LARGE` |
| `415` | content type non supportato | `UNSUPPORTED_MEDIA_TYPE` |
| `422` | validazione fallita (con `details` per campo) | `VALIDATION_ERROR` |
| `429` | rate limit o quota (+ `Retry-After`) | `RATE_LIMITED`, `QUOTA_EXCEEDED` |
| `500` | errore interno, senza dettagli | `INTERNAL_ERROR` |
| `502` | errore di un provider esterno (irraggiungibile, timeout, risposta inattesa), senza dettagli del provider; distinto da `503` (integrazione non configurata o sganciata) e da `422` (credenziali rifiutate dal provider, sul campo della credenziale) | `PROVIDER_ERROR` |
| `503` | servizio non pronto (readiness, arresto in corso) | `SERVICE_UNAVAILABLE` |
| `503` | statistiche: servizio interno non configurato o dati del gruppo non raggiungibili | `STATS_UNAVAILABLE` |
| `503` | statistiche: richiesta troppo pesante (un giorno contabile oltre il tempo massimo di lettura, troppe chiavi di raggruppamento), da ridurre nel periodo o nei punti vendita | `STATS_TOO_HEAVY` |
| `503` | statistiche: servizio occupato (+ `Retry-After`) | `BUSY` |
| `504` | statistiche: il servizio interno non ha risposto in tempo (15 minuti per un'estrazione intera) | `STATS_TIMEOUT` |
**Codici d'errore di `/oauth` (RFC 6749, 7591, 8707, solo nel formato `{ "error", "error_description" }`):** `invalid_request` (`400`: parametro mancante, ripetuto, non valido; corpo non valido), `invalid_client` (`401`: client sconosciuto o scaduto, `Authorization` o `client_secret` presenti), `invalid_grant` (`400`: codice o refresh token non valido, scaduto, già usato, collegamento revocato, `redirect_uri` o verificatore PKCE diversi, utente non più ammesso o interruttore spento: **un solo testo, nessun indizio su quale**), `unsupported_grant_type` (`400`), `invalid_scope` (`400`), `invalid_target` (`400`: `resource` diversa da `<base>/mcp`), `invalid_redirect_uri` e `invalid_client_metadata` (`400`: registrazione), `temporarily_unavailable` (`429` con `Retry-After`, `503` per la registrazione con l'interruttore spento), e sul redirect dell'autorizzazione `access_denied`, `unsupported_response_type`, `request_not_supported`, `request_uri_not_supported`. Mai un dettaglio interno, un nome di campo del database o un segreto.

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Invalid request", "details": [{ "field": "price", "issue": "minimum" }] } }
```

`issue` possibili nei `details` dei `422`: `invoiceMustBeFiscal` (fattura con `nonFiscal: true`, passo VS7), `size` (lunghezza o numero di elementi fuori dai limiti, export delle statistiche, passo ST5b), `conflict` (due campi alternativi insieme, `period` con `from`/`to` nelle statistiche, passo ST6), `notForDocuments` (dimensione, o filtro `operators` o `customers`, non ammessi con le misure di documento delle statistiche, passi ST6, ST8 e ST10), `notForWins` (dimensione, o filtro `operators` o `customers`, non ammessi con le misure delle vincite dei giochi, statistiche, passi ST9 e ST10), `notForLogs` (dimensione, o filtro `customers`, non ammessi con le misure dei log delle sale, statistiche, passo ST10; anche `filters.customers` con `logs: true` nel report avanzato), `tooManyDays` e `tooManyPlaceDays` (campo `days` del report avanzato in pagina: periodo oltre 62 giorni, o giorni per punti vendita oltre 62 × 50; il dettaglio per giorno si chiede all'export, passo ST10), `winDimensionNeedsWinMeasures` (dimensione `winProduct` con misure che non sono di vincita, passo ST9), `mixedLevels` (misure di livelli diversi nella stessa query delle statistiche), `notSummableByDimension` (misura che non si può sommare sulle righe espanse di una dimensione, statistiche), `wrongDocumentType` (dimensione delle fatture con misure di un altro tipo di documento, passo ST7), `documentDimensionNeedsDocumentMeasures` (dimensione di documento con misure di vendita, passo ST7), `overlap` (fasce orarie del gruppo che si sovrappongono, passo ST7) e `gap` (fasce che non coprono le 24 ore), `unknownQuery`, `notInQuery`, `notInColumns`, `notADimension` (anche `unnamed` su una colonna che non è una dimensione, passo ST9), `duplicate`, `chartNeedsDimensions` (nome o grafico incoerente con la query, export delle statistiche), `needsLineMeasures` (filtro di categoria, di chi ha inviato, dei prodotti a prezzo libero o `tgm` con misure che non sono di riga, statistiche, passi ST8 e ST9; `tgm` ammette anche le misure delle vincite), `notARatio` (`percent` su una colonna senza `ratio`, export delle statistiche, passo ST8), `notAMeasure` (`emptyWhen` o `partialWhen` su una colonna che non è una misura, export delle statistiche, passo ST8), `tooManyCategories` (grafico con troppe categorie, export delle statistiche), `required`, `type`, `minLength`, `maxLength`, `pattern`, `minimum`, `maximum`, `enum`, `unknown`, `forbiddenKey`, `format`, `tooDeep`, `tooMany` (anche un elenco o un documento oltre il limite), `incorrect` (valore o riferimento non valido; anche un elemento ripetuto in un elenco di elementi univoci), `reused`, `immutable`, `notAllowed` (il campo non è consentito in quel contesto: anche nei `details` dei `403` quando un ruolo invia un campo che non può dare), `forbidden` (il campo è valido ma il chiamante non può usarlo, passo ST13b: `filters.hasCard` del CRM senza `contacts:read`, `profilingOptOut: false` dalla chiave di negozio); `taken` compare invece nei `details` dei `409` di unicità, e `default`, `last`, `referenced` in quelli dei `409` di eliminazione rifiutata.

## 6. Idempotenza e concorrenza
- **`Idempotency-Key`** (UUID) obbligatoria sulle scritture del server di punto vendita (chiave di negozio, D-24: oggi il negozio non scrive) e sulle creazioni sensibili ai doppioni (vendite, documenti, pagamenti): stessa chiave e stesso body ⇒ stessa risposta; stessa chiave e body diverso ⇒ `409`. Come è realizzata (`shared/http/idempotency.ts`; oggi su `POST` di aziende e punti vendita e sulla duplicazione di un punto vendita): header mancante `422` (`required`), non UUID `422` (`format`); la stessa chiave con lo stesso body restituisce stato, body, `Location` ed `ETag` della prima risposta di successo, senza rieseguire; body diverso `409` (`reused`), prima richiesta ancora in corso `409`; chiavi per utente e per route, conservate 24 ore; una richiesta che fallisce libera la chiave.
- **Concorrenza ottimistica** dove più utenti modificano la stessa risorsa: `ETag` in risposta e `If-Match` sulle modifiche (`412` se cambiata nel frattempo). Si introduce nel passo che ne ha bisogno.

## 7. Header
- In ingresso: `Authorization` (Bearer: token del backoffice, chiave di negozio `fc_sk_…` o, solo su `/mcp`, token personale `fc_mcp_…` oppure access token OAuth `fc_moa_…`; nessun header dedicato alla chiave di negozio), `MCP-Protocol-Version` (solo `/mcp`), `X-Api-Key` (solo `/public/v1`), `Idempotency-Key`, `If-Match`, `X-Request-Id` (opzionale, altrimenti generato).
- In uscita: `X-Request-Id`, `Location` (creazioni), `ETag`, `RateLimit-*`, `Retry-After`, `WWW-Authenticate` (solo `/mcp`: `Bearer error="invalid_token"` sul `401`, `insufficient_scope` sul `403`; con OAuth configurato anche `resource_metadata="<url>"`, e `Bearer resource_metadata=…` per una richiesta senza credenziale).

## 8. Documentazione
Ogni endpoint è descritto in `doc/API.md` nello stesso passo in cui nasce: superficie, metodo e percorso, permesso, parametri e schema del body, esempio di risposta, errori possibili.
