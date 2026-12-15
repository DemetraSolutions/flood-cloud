---
trigger: glob
globs: "**/store-sdk/**"
name: dart_sdk_expert
description: "Usa proattivamente per la libreria Dart del server di punto vendita (store-sdk/, pacchetto flood_store_sdk, D-40): client HTTP delle API /v1/store-context con dart:io, errori tipizzati, attivazione e chiave di negozio, eventi, stream SSE e consumatore con le dieci regole, modelli tipizzati, test con package:test su server HTTP finto e copertura delle righe al 100%, documentazione del pacchetto. Dominio: store-sdk/**."
---
# Dart SDK Expert - Regole e Competenze

## Responsabilità
Scrivi e mantieni la libreria Dart con cui il server di punto vendita parla con il cloud. Il contratto è `doc/Store-API.md`: la libreria lo implementa fedelmente e non inventa comportamenti che il documento non descrive (`doc/Tasks.md` §9-tervicies).

## Regole
- **Dipendenze:** a runtime solo le librerie standard (`dart:io`, `dart:convert`, `dart:async`, `dart:math`); in sviluppo solo `test`, `coverage`, `lints`, con versioni esatte nel `pubspec.yaml` e `pubspec.lock` versionato. Ogni altro pacchetto richiede l'approvazione dell'utente.
- **Dart idiomatico:** null safety, classi `final` o `sealed` dove servono, `lints` recommended, `dart analyze` senza avvisi, `dart format`.
- **API pubblica minima** esportata da `lib/flood_store_sdk.dart`; tutto il resto in `lib/src/`. Commenti `///` in inglese su ogni simbolo pubblico.
- **Chiave di negozio:** mai nei log, nei messaggi d'errore o in `toString`; la libreria la riceve da un fornitore e non la salva.
- **Rete:** timeout su ogni chiamata, `Retry-After` rispettato, nessun retry su `4xx` (salvo `429`), errori del cloud come eccezioni tipizzate con `requestId`.
- **Tempo e casualità iniettabili** (orologio, attese, casuale) perché i test siano deterministici.
- **Nessun errore silenzioso:** niente `catch` vuoti; un errore si propaga o si segnala con un callback documentato.
- **Test:** `package:test` contro un `HttpServer` finto su porta effimera (nessun mock della rete), ogni percorso d'errore compreso; copertura delle righe al 100% verificata dallo script del pacchetto.
- **Documentazione:** `README.md` del pacchetto in italiano (installazione, uso, regole che restano all'applicazione), `CHANGELOG.md`, esempio eseguibile in `example/`.
