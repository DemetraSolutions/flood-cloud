---
id: sicurezza
title: Sicurezza
order: 15
entries: [security]
---

La pagina **Sicurezza** (menu **Impostazioni** › **Sicurezza**) decide che cosa fa la piattaforma quando un accesso sembra anomalo. Ogni modifica viene registrata tra le segnalazioni di sicurezza del registro attività.

Le impostazioni sono divise in quattro schede: **Chiamate non da browser**, **Limiti di utilizzo**, **Accesso MCP** e **Integratori di piattaforma**.

## Come si salva

Scegli le opzioni e premi **Salva** in alto. Il pulsante resta disattivato finché non cambi qualcosa e vengono salvati solo i valori cambiati. Sotto ogni scelta una riga indica da dove viene il valore attuale: *Valore predefinito del server*, *Valore impostato da un amministratore* o *Forzato dal server*.

- Passare a **Blocca**, o spegnere l'API degli integratori, apre una conferma (*Confermi la modifica?*) che spiega l'effetto: leggi il messaggio e premi **Conferma** solo se vuoi davvero rifiutare quelle richieste.
- Tornare a **Solo segnalazione** non chiede conferma.
- Se vedi *Le impostazioni sono state modificate nel frattempo: ricaricale prima di salvare*, un altro amministratore ha cambiato qualcosa: premi **Ricarica** e rifai la modifica.
- Se il server forza la sola segnalazione (*La sola segnalazione è forzata dalla configurazione del server*), le scelte salvate qui non hanno effetto finché la forzatura è attiva.

## Chiamate non da browser

Il backoffice si usa dal browser. Le chiamate fatte con le credenziali di un utente da un programma che **non** è un browser vengono segnalate nel registro attività (**Solo segnalazione**) oppure rifiutate (**Blocca**).

Da sapere:

- non riguarda i server di punto vendita né le API pubbliche;
- l'uscita e il cambio della password restano sempre possibili.

Se vedi *Il controllo sul browser non è attivo o questo browser non lo ha superato: il blocco non è stato attivato*, il blocco non è stato attivato perché il tuo stesso browser non ha superato il controllo.

## Limiti di utilizzo

Quando un utente supera il limite di richieste orario o giornaliero, il superamento viene **segnalato** nel registro attività (**Solo segnalazione**) oppure le richieste successive vengono **rifiutate** fino alla fine della finestra (**Blocca**), con il messaggio *Troppe richieste*.

Le soglie in vigore (**Richieste al minuto**, **Richieste all'ora**, **Richieste al giorno**) sono mostrate ma non si cambiano da qui: dipendono dalla configurazione del server.

## Accesso MCP

Permette agli amministratori di gruppo di collegare assistenti di intelligenza artificiale ai dati statistici del proprio gruppo, con token personali o autorizzando un'app come Claude. Scegli **Abilitati** o **Disabilitati**.

- **Abilitati**: gli amministratori di gruppo possono creare token e autorizzare app fuori dal browser. Ogni token o collegamento vale come l'utente che lo ha creato e si può revocare in qualsiasi momento.
- **Disabilitati**: non si possono creare nuovi token né autorizzare nuove app e quelli esistenti smettono di funzionare, ma non vengono revocati.

> [!WARNING]
> Prima di abilitare l'accesso valuta chi potrà usarlo: un assistente collegato legge le statistiche del gruppo con i diritti dell'utente che l'ha autorizzato.

## Integratori di piattaforma

È l'**interruttore generale** dell'API che i terzi autorizzati dai gruppi (come Flood Pay) usano per leggere i conti dei tavoli e registrare i pagamenti. Scegli **Accesa** o **Spenta**.

- **Spenta**: l'intera API degli integratori si ferma subito, in tutti i gruppi: ogni chiamata riceve «servizio non disponibile» e non si emettono nuovi token. Prima di salvare compare una conferma.
- I **pagamenti già confermati arrivano comunque ai negozi**.
- Integratori, chiavi e consensi dei gruppi **non vengono toccati**: riaccendendo tornano come prima.
- L'effetto sugli altri server della piattaforma può richiedere fino a 30 secondi.

Gli integratori si registrano nella pagina [Integratori](manual:strumenti-integratori).
