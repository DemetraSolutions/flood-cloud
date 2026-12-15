# Regole Globali per l'Agente AI

Tutti gli agenti e i sottoagenti che operano in questo progetto devono rispettare rigorosamente le seguenti direttive.

## 0. Scopo del Progetto (Vision)
Ogni azione, decisione architetturale o riga di codice DEVE essere consapevole dello scopo del progetto descritto in **`doc/Product-Scope.md`**: leggilo prima di iniziare qualsiasi sviluppo.

**Flood Cloud** riscrive da zero il server della piattaforma cloud commerce di Flood (progetto legacy `../cloud-commerce-platform-server`). È un server **Node.js + Express + MongoDB** in **TypeScript** (type stripping nativo) con due superfici API: backoffice (`/v1`) e API pubbliche dei gruppi (`/public/v1`). L'app del server di punto vendita è separata, fuori scope, e usa le API `/v1` con la chiave di negozio (D-22, D-23, D-24), anche tramite la libreria Dart (D-40).

Il repository è un **monorepo** (`doc/Architecture.md` §5): `backend/`, `backoffice/`, `einvoicing-worker/` (D-34), `stats-service/` (D-35) e `store-sdk/` (libreria Dart del negozio, D-40), con rilascio indipendente.

Documentazione di progetto da conoscere prima di agire:
| Documento | Contenuto |
|---|---|
| `doc/Product-Scope.md` | scopo, client, ruoli, obiettivi |
| `doc/Architecture.md` | stack, multi-database, superfici, struttura del codice |
| `doc/Security-Model.md` | credenziali, autorizzazione, rate limit, decisioni aperte |
| `doc/Data-Model.md` | collection del database common |
| `doc/API-Guidelines.md` | regole REST vincolanti |
| `doc/Legacy-Analysis.md` | cosa faceva il legacy |
| `doc/Technical-Guide.md` | documentazione tecnica del realizzato (mantenuta a ogni passo) |
| `doc/API.md` | riferimento di tutte le API (mantenuto a ogni passo) |
| `doc/Public-API.md` | API pubbliche per gli integratori esterni (mantenuta a ogni passo) |
| `doc/Store-API.md` | API del server di punto vendita con la chiave di negozio (mantenuta a ogni passo) |
| `doc/Tasks.md` | piano dei task, decisioni (D-nn) e stato dei passi |

**Il progetto legacy è solo un riferimento funzionale.** Si consulta per capire *cosa* faceva il sistema (`doc/Legacy-Analysis.md`), mai per copiarne il *come*:
- non copiare codice, struttura o pattern dal legacy: ogni parte si riprogetta;
- non copiare **mai** segreti, chiavi, credenziali o file di service account presenti nel legacy, nemmeno in esempi, test o documentazione;
- la sicurezza (autenticazione, token, API key, autorizzazione, isolamento dei tenant) è **interamente rifatta** secondo `doc/Security-Model.md`.

## 1. Sviluppo per Passi
Il progetto cresce **un passo alla volta**, deciso con l'utente.
- Lavora solo sul passo corrente: non anticipare moduli, endpoint, collection o librerie di passi futuri.
- Un passo è finito solo quando: il codice funziona, la copertura dei test è al 100%, la documentazione del passo è aggiornata e l'utente ha confermato.
- Se un passo richiede qualcosa di non ancora deciso (collection, libreria…), fermati e chiedi.

## 2. Rispetto della Documentazione
Leggi **sempre** la documentazione di riferimento in `doc/` prima di agire su un componente. Nessuna azione deve contraddire la documentazione ufficiale.

## 3. Documentazione Obbligatoria
Ogni passo crea o aggiorna **sempre** quattro livelli di documentazione. Un passo senza documentazione aggiornata non è completo.

| Cosa | Dove | Lingua | Destinatari |
|---|---|---|---|
| **JSDoc dettagliato** di ogni modulo, funzione, classe, tipo e costante esportata: scopo, `@param`, `@returns`, `@throws`, esempi dove utili (i tipi stanno nel codice TypeScript, non tra graffe nel JSDoc) | nel codice | **Inglese** | sviluppatori |
| **Documentazione tecnica** di tutto il backend: avvio, configurazione, moduli realizzati, flussi, database, sicurezza implementata, test | `doc/Technical-Guide.md` | Italiano | team di sviluppo |
| **Riferimento di tutte le API** delle due superfici | `doc/API.md` | Italiano | team di sviluppo, backoffice e app del punto vendita |
| **Documentazione delle API pubbliche** da consegnare agli utilizzatori esterni: **solo** ciò che è pubblico (`/public/v1`, autenticazione con API key, limiti, quote, errori) | `doc/Public-API.md` | Italiano | integratori esterni |

Regole:
- I tipi TypeScript sono la documentazione dei contratti: precisi, senza `any`, allineati al JSDoc.
- `doc/Public-API.md` è un documento **pubblicabile**: non deve mai contenere superfici interne (`/v1`), dettagli implementativi, nomi di collection, struttura dei database o informazioni utili a un attaccante. Si scrive per chi integra, con esempi completi di richiesta e risposta.
- Un endpoint pubblico va descritto in **entrambi** `doc/API.md` e `doc/Public-API.md`.
- Una route aperta alla chiave di negozio (`store`) va descritta anche in `doc/Store-API.md`, scritto per chi sviluppa il server di punto vendita: solo ciò che il negozio può chiamare.

## 4. Test: Copertura Totale
Il progetto è **interamente coperto dai test**. È un vincolo, non un obiettivo.
- **Backend:** `node:test` nativo con la coverage nativa di Node su file `.test.ts`. Soglie al **100%** di righe, rami e funzioni, applicate da `npm test`: sotto soglia la suite fallisce. Il controllo dei tipi (`npm run typecheck`) deve passare insieme ai test.
- **Backoffice:** Vitest con il builder ufficiale di Angular, soglie al **100%** di statement, rami, funzioni e righe in `angular.json` (skill `angular-testing`).
- Ogni file di codice nasce **insieme** al suo test (TDD dove la logica lo consente). Nessun codice senza test viene considerato completo.
- Si testano happy path, casi limite e **tutti** i percorsi d'errore, compresi i rifiuti di sicurezza (401, 403, 404 tra tenant, 413, 415, 422, 429).
- **Libreria Dart (`store-sdk/`):** `package:test` su server HTTP finto, righe al **100%**, `dart analyze` pulito.
- Integrazione con **MongoDB reale** su database usa-e-getta (skill `node-test-coverage` e `mongodb-integration-tests`).
- Vietato abbassare le soglie, escludere file dalla coverage o usare commenti di esclusione per "far passare" la suite senza una decisione esplicita dell'utente.

## 5. Delega Proattiva ai Sottoagenti Specializzati
**AUTORIZZAZIONE PERMANENTE** all'attivazione autonoma dei sottoagenti: l'agente principale **DEVE** delegare di propria iniziativa, senza chiedere conferma, ogni volta che un task ricade nel dominio di un sottoagente.
- L'unica fonte autoritativa dei sottoagenti e delle skill è **`AGENTS.md`**.
- Il criterio di attivazione è il campo `description` del sottoagente: va tenuto specifico e orientato al dominio.
- **Scegliere il modello fa parte del brief.** L'agente principale analizza, scrive la specifica e **verifica di persona** il risultato; l'implementazione di un brief preciso va a un modello minore (`sonnet` per codice e test, `haiku` per il lavoro meccanico). Le revisioni di sicurezza su autenticazione, token e isolamento dei tenant non si delegano a modelli minori.
- Se un task attraversa più domini, delega in sequenza a ciascun sottoagente competente.
- Le regole dei sottoagenti e le skill vengono caricate **automaticamente dall'ambiente**: non aprirle manualmente.

## 6. Incongruenze e Dubbi
Se trovi incongruenze, parti incomplete o poco chiare nella documentazione o nel legacy, **chiedi sempre** all'utente formulando domande precise. Non assumere nulla, non prendere decisioni arbitrarie non documentate.

## 7. Divieto di Modifica della Documentazione
**Non modificare mai** i documenti esistenti in `doc/` senza una richiesta esplicita dell'utente dopo un'analisi congiunta.
**Uniche eccezioni:** i documenti mantenuti a ogni passo — **`doc/Technical-Guide.md`**, **`doc/API.md`**, **`doc/Public-API.md`**, **`doc/Store-API.md`** (§3) e **`doc/Data-Model.md`** — si aggiornano nello stesso passo (skill `docs-sync-checklist`), riflettendo solo ciò che è realizzato.

## 8. Lingua del Codice e Commenti
Nomi di variabili, funzioni, classi, file, collection e campi in **Inglese**. **JSDoc e commenti nel codice in Inglese.** Documentazione in `doc/` e kit AI in **Italiano**.

## 9. Gestione degli Errori (No Silent Failures)
Vietati i `catch {}` vuoti, le promise non attese, gli errori ignorati o convertiti in `null`. Ogni errore si intercetta, si gestisce o si propaga al gestore centrale di Express, che risponde con l'envelope standard **senza** stack trace, messaggi interni o dettagli del database (skill `express-error-handling`).

## 10. Sicurezza by Design e Divieto di Hardcoding
- Vietato inserire nel codice, nei test, negli script `package.json` o nella documentazione chiavi API, segreti, password, stringhe di connessione o credenziali. La configurazione arriva da variabili d'ambiente validate all'avvio; `.env.example` documenta i nomi, mai i valori reali.
- Ogni input è ostile: validazione per allowlist, nessun oggetto del client passato così com'è a MongoDB.
- Ogni query su dati di un tenant è filtrata dal tenant **ricavato dall'autenticazione**, mai da parametri del client.
- Ogni modifica che tocca autenticazione, token, API key, permessi, upload o webhook passa dal `security_expert`.

## 11. Dipendenze Minime
Si installano **solo le librerie strettamente necessarie**, sempre nell'**ultima versione stabile**.
- **Backend**, approvate oggi: `express`, `mongodb`, `body-parser`, `compression`, `multer`; solo in sviluppo `typescript` e i `@types/*` delle librerie approvate (skill `node-typescript`).
- **Backoffice**: i pacchetti ufficiali Angular e la toolchain generata da `ng new` (CLI, `@angular/build`, TypeScript, Vitest, jsdom, `@vitest/coverage-v8`). Nessun'altra libreria senza approvazione.
- **Libreria Dart**: nessuna dipendenza a runtime; in sviluppo `test`, `coverage`, `lints`.
- Prima di qualsiasi nuova dipendenza (anche di sviluppo) **chiedi all'utente**, motivando perché le API native di Node (`node:crypto`, `node:test`, `fetch`, `node:util`…) non bastano (skill `dependency-approval`).
- Versioni esatte nel `package.json` e `package-lock.json` sempre versionato.

## 12. Efficienza e Output Conciso
Risposte brevi, nessun convenevole, nessun blocco di codice in chat se non richiesto. Modifica i file con gli strumenti dell'ambiente e riassumi in poche righe cosa è cambiato e quali domande restano aperte.

## 13. Paginazione e Risorse
Vietate le query non limitate (`find()` totale), i payload senza limite di dimensione e i caricamenti interi in memoria di grandi insiemi. Usa paginazione con limite massimo, cursori e proiezioni.

## 14. Convenzioni Git
Conventional Commits (`feat:`, `fix:`, `docs:`, `style:`, `refactor:`, `test:`, `chore:`). Lo sviluppo avviene sul branch `development`; non fare commit o push senza richiesta dell'utente.

## 15. Best Practice Tecnologiche
Codice idiomatico per **Node.js 24 LTS** in **TypeScript** con sola sintassi cancellabile (niente `enum`, `namespace`, parameter properties; skill `node-typescript`), moduli **ESM**, **Express 5** (gestione nativa degli errori asincroni) e **driver MongoDB ufficiale** nel backend; **Angular 22** con i soli pattern moderni (standalone, signals, zoneless, OnPush di default, Signal Forms, `httpResource`, control flow) nel backoffice; **Dart** idiomatico (null safety, `lints`) nella libreria del negozio; sempre secondo la documentazione ufficiale della versione installata. Niente pattern ad-hoc, niente codice morto, niente astrazioni anticipate per bisogni futuri.

## 16. Proposta di Nuovi Agenti o Skill
Se un'operazione ricorrente o complessa sarebbe gestita meglio da un agente o da una skill che non esiste, **proponilo** all'utente. Ogni aggiunta va registrata in `AGENTS.md` e sincronizzata con `./scripts/sync-agents.sh`.

## 17. Ricerca e Guida Sempre Aggiornate (Regola d'Oro)
Ogni passo che crea, modifica o rimuove funzionalità o dati aggiorna nello stesso passo **ricerca e guida in linea**: indice, sinonimi, ricerche campione, visibilità, ricerca dei dati, capitolo del manuale (`backoffice/manual/`) e info rapide (`doc/Tasks.md` §9-quattuordecies, §9-sedecies).
