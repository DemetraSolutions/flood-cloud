---
name: docs-sync-checklist
description: Usa al termine di ogni passo per verificare gli aggiornamenti obbligatori: JSDoc in inglese, documentazione tecnica, riferimento API, documentazione delle API pubbliche, modello dati, .env.example, registro di agenti e skill, sistema di ricerca globale, manuale utente e info rapide, copertura dei test.
---
# Docs Sync Checklist

Un passo sembra finito quando il codice funziona, ma non lo è finché questa lista non è verificata.

## Checklist
- [ ] **JSDoc in inglese** dettagliato su ogni modulo, funzione, classe, typedef e costante esportata nuovi o modificati; commenti nel codice in inglese.
- [ ] **`doc/Technical-Guide.md`**: aggiornate le sezioni toccate dal passo (configurazione, struttura, pipeline, moduli, database, sicurezza, test) e aggiunta una riga al registro dei passi.
- [ ] **`doc/API.md`**: ogni endpoint aggiunto o modificato è descritto (metodo, percorso, autenticazione, permesso, parametri, risposta, errori). Si aggiorna senza richiesta esplicita (`GEMINI.md` §7), solo per riflettere ciò che è stato realizzato.
- [ ] **`doc/Public-API.md`**: ogni endpoint di `/public/v1` aggiunto o modificato è descritto per gli integratori esterni, con esempi completi; **nessun** riferimento a superfici interne, collection, struttura dei database o dettagli implementativi.
- [ ] **`doc/Store-API.md`**: ogni route aperta o modificata per la chiave di negozio (`store: true` o `auth: { kind: 'store' }`) è descritta per chi sviluppa il server di punto vendita, con esempi, errori e registro delle modifiche aggiornato; nessuna route non aperta al negozio, nessun nome di collection o dettaglio implementativo.
- [ ] **`doc/Data-Model.md`**: ogni collection o campo aggiunto o modificato è descritto con tipi, indici e vincoli (stessa eccezione di `doc/API.md`).
- [ ] **`.env.example`**: ogni nuova variabile d'ambiente è elencata con descrizione e senza valore reale.
- [ ] **Tipi e test**: `npm run typecheck` e `npm test` nel backend e `ng test` con copertura nel backoffice passano con le soglie al 100%.
- [ ] **Ricerca globale** (regola d'oro, `GEMINI.md` §17): funzionalità e dati creati, modificati o rimossi sono riflessi nel sistema di ricerca (indice delle funzioni con visibilità identica alle rotte, parole chiave, sinonimi, ricerche campione; ricerca dei dati quando esisterà) e i relativi test passano.
- [ ] **Guida in linea** (regola d'oro, `GEMINI.md` §17): il capitolo del manuale utente in `backoffice/manual/` spiega inserimento, modifica, cancellazione ed effetti delle funzioni toccate, con `entries` corrette; le info rapide "?" sono aggiornate; `npm run build:manual` e i test del manuale passano.
  - Ogni parte riservata a ruoli, permessi o moduli sta in una sezione con le `entries` di quella funzione; il testo non marcato vale per chiunque veda il capitolo. Info rapide neutre, senza azioni riservate.
  - Il manuale è servito come file statico pubblico: mai dettagli delle difese (rate limit, blocchi, eccezioni) né dettagli interni.
  - Mai nominare la modalità UM né ciò che la riguarda (preventivi, vendite non fiscali) in nessun testo visibile all'utente fuori dalla modalità stessa: manuale, info rapide, ricerca, consenso delle app, note di rilascio (test `manual-forbidden.spec.ts`).
- [ ] **Kit AI**: se sono cambiati agenti o skill, `AGENTS.md` è aggiornato e `./scripts/sync-agents.sh --check` passa.
- [ ] **Altri documenti** (`doc/Security-Model.md`, `doc/Architecture.md`, `doc/API-Guidelines.md`, `doc/Product-Scope.md`…): se il passo ha preso decisioni che li riguardano, **proponi** la modifica all'utente invece di farla.

## Verifica finale
Rileggi `doc/API.md` chiedendoti se chi sviluppa il backoffice o il POS riuscirebbe a usare l'endpoint leggendo solo quelle righe.
