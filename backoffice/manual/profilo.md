---
id: profilo
title: Il tuo profilo
order: 11
entries: [profile, profile-sessions, profile-mcp-tokens, profile-mcp-guide, profile-mcp-grants, user-tab-pos]
---

Nel **Profilo** vedi i dati del tuo account, modifichi i tuoi dati personali e gestisci password, PIN e sessioni. Lo apri dal menu a sinistra o dal menu utente in alto. La pagina ha tre schede: **Account**, **Dati personali** e **PIN**.

## Vedere i dati del tuo account

La scheda **Account** è di sola lettura. Mostra:

- il tuo **Nome utente**;
- il tuo **Ruolo**;
- il **Gruppo** a cui appartieni, se ne hai uno;
- il tuo **Perimetro**, cioè quali dati vedi (per esempio *Intero gruppo*, *2 aziende, 5 punti vendita* o *Nessun dato*).

Il nome utente, il ruolo e il perimetro non si cambiano da qui: li decide chi gestisce i tuoi accessi.

Nella stessa scheda trovi i pulsanti **Cambia password**, **Sessioni attive** e **App collegate**.

## Modificare i tuoi dati personali

1. Apri la scheda **Dati personali**.
2. Cambia i campi che vuoi: **Nome**, **Cognome**, **Email**, **Telefono**, **Lingua**, **Tema**.
3. Premi **Salva**. Il pulsante resta disattivato finché non cambi qualcosa.

Dopo il salvataggio vedi *Profilo aggiornato*. Il backoffice invia solo i campi che hai cambiato.

- **Tema**: scegli **Automatico (segue il sistema)**, **Chiaro** o **Scuro**.
- **Immagine del profilo (avatar)**: scegli un'immagine PNG, JPEG o WebP; viene ridimensionata per stare entro 200 KB. Con **Rimuovi immagine** la togli. Se il file è di un altro formato o troppo grande (oltre 10 MB) il backoffice lo dice e non lo carica.
- Il telefono accetta solo numeri, spazi e i segni `+ - ( )`.

> [!NOTE]
> Se un campo non è valido, sotto il campo compare il motivo (per esempio *Formato non valido*). Correggilo e salva di nuovo.

### Le preferenze della cassa
<!-- entries: user-tab-pos -->

Se sei abilitato alle app di vendita e il gruppo usa la cassa, nella scheda **Dati personali** trovi anche le **Preferenze della cassa**: l'aspetto e il comportamento dell'interfaccia di vendita, per esempio il tema scuro, i nomi dei prodotti in maiuscolo o la mappa delle sale. Le modifichi con lo stesso pulsante **Salva**. I permessi delle app (sconti, annulli e simili) invece non si cambiano da qui: li decide chi gestisce i tuoi permessi.

## Cambiare la password

1. Nella scheda **Account** premi **Cambia password** (o scegli **Cambio password** dal menu utente).
2. Scrivi la **Password attuale**.
3. Scrivi la **Nuova password** e ripetila in **Conferma la nuova password**.
4. Premi **Cambia password**.

La nuova password deve avere **da 12 a 128 caratteri** ed essere diversa dal nome utente e dalla password attuale. Dopo il cambio vedi *Password cambiata*.

Che cosa succede dopo: le tue **altre sessioni vengono chiuse**, quindi sugli altri dispositivi dovrai accedere di nuovo con la nuova password. La sessione che stai usando resta aperta.

Messaggi che puoi incontrare:

| Messaggio | Che cosa fare |
|---|---|
| *Valore non corretto* sulla password attuale | Hai sbagliato la password attuale: riscrivila. |
| *Le due password non coincidono* | La conferma è diversa dalla nuova password: riscrivila uguale. |
| *La nuova password deve essere diversa da quella attuale* | Scegline una che non hai già. |
| *La password è troppo corta* / *troppo lunga* | Usa da 12 a 128 caratteri. |
| *La password non può essere uguale al nome utente* | Scegline un'altra. |
| *Troppe richieste* | Hai fatto troppi tentativi: aspetta il tempo indicato e riprova. |

Se non ricordi la password attuale non puoi cambiarla da qui: chiedi a un amministratore di reimpostarla. Riceverai una password provvisoria da cambiare al primo accesso.

## Impostare, cambiare o rimuovere il tuo PIN

Il **PIN** è un codice numerico personale. Si usa nelle app di vendita per le funzioni che lo richiedono. Si gestisce nella scheda **PIN**, che mostra se il PIN è impostato (*PIN impostato* o *PIN non impostato*).

**Impostare o cambiare il PIN**

1. Premi **Imposta PIN** (se ce l'hai già, **Cambia PIN**).
2. Scrivi il PIN: **da 3 a 6 cifre**.
3. Scrivi la **Password attuale**, per confermare che sei tu.
4. Conferma. Vedi *PIN salvato*.

**Rimuovere il PIN**

1. Premi **Rimuovi PIN**.
2. Scrivi la **Password attuale** e conferma. Vedi *PIN rimosso*.

> [!WARNING]
> Senza PIN non puoi usare le funzioni della cassa che lo richiedono. Il PIN non viene mai mostrato, nemmeno a te: se lo dimentichi, impostane uno nuovo.

Se sbagli più volte la password vedi *Troppi tentativi: riprova tra N secondi*.

## Vedere e chiudere le sessioni attive
<!-- entries: profile-sessions -->

La pagina **Sessioni attive** elenca i dispositivi su cui hai effettuato l'accesso. La apri con il pulsante **Sessioni attive** del Profilo. Per ogni sessione vedi **Dispositivo**, **Indirizzo IP**, **Accesso**, **Ultimo utilizzo** e, sulla sessione che stai usando, l'etichetta **Questa sessione**.

Per chiudere una sessione che non riconosci:

1. premi **Revoca** sulla sua riga;
2. conferma nella finestra *Revoca sessione*.

Il dispositivo dovrà accedere di nuovo. Se revochi **Questa sessione** equivale a uscire: il backoffice te lo ricorda prima di procedere.

> [!TIP]
> Se vedi un accesso che non riconosci, revocalo e poi cambia la password.

Per chiudere tutte le sessioni in una volta usa **Esci da tutti i dispositivi** nel menu utente.

## Le app collegate
<!-- entries: profile-mcp-grants -->

La pagina **App collegate** elenca le app, come Claude, che hai autorizzato a leggere i dati del tuo gruppo. Se non ne hai autorizzate vedi *Nessuna app collegata*. Per ogni app trovi nome, da dove si collega, quando l'hai autorizzata, l'ultimo utilizzo, la scadenza e l'**Accesso**: *Statistiche* oppure *Statistiche e tendenze dei clienti* (vedi più sotto).

Per toglierle l'accesso premi **Revoca** e conferma: l'app smette subito di funzionare e dovrà essere autorizzata di nuovo.

## Collegare un assistente di intelligenza artificiale
<!-- entries: profile-mcp-guide, profile-mcp-tokens -->

La pagina **Collega un assistente AI** spiega i passi per collegare Claude, Codex e Antigravity ai dati del tuo gruppo. L'assistente può solo **leggere** le statistiche che il tuo utente già vede: non può modificare nulla. Se il collegamento non riesce, l'accesso potrebbe non essere attivo per il tuo gruppo: chiedi al tuo dealer o all'amministratore.

### Creare un token personale

1. Apri **Token MCP** dal Profilo e premi **Crea token**.
2. Scrivi un **Nome** che ricordi il programma che lo userà (massimo 60 caratteri).
3. Scegli la **Validità**: **7 giorni**, **30 giorni** o **90 giorni**.
4. Se il tuo utente può leggere i clienti vedi la casella **Consenti anche le tendenze dei clienti**, spenta di default: spuntala solo se vuoi che l'assistente possa analizzare anche i clienti.
5. Scrivi la **Password attuale**: per sicurezza va inserita di nuovo.
6. Premi **Crea token**.

Il token compare **una sola volta**: copialo subito e conservalo in un posto sicuro. Per chiudere la finestra devi copiarlo o spuntare **Ho copiato e conservato il token**. Se lo perdi, revocalo e creane un altro.

> [!WARNING]
> Un token ha gli stessi diritti del tuo utente. Non condividerlo. Smette di funzionare se il tuo utente cambia ruolo o perimetro, cambia password o viene disattivato.

### Le tendenze dei clienti

Con le **tendenze dei clienti** l'assistente può rispondere a domande come «quanti clienti comprano ogni mese» o «come si dividono gli incassi tra le fasce di clienti». Vede solo **conteggi e quote anonime**: mai nomi, indirizzi, contatti o dati di un singolo cliente. Un gruppo di clienti molto piccolo non viene mostrato (c'è una **soglia minima di clienti**), così nessuno può essere riconosciuto, e i **minorenni sono esclusi** dai conteggi.

La scelta è tua e separata dalle statistiche:
- quando **crei un token** decidi con la casella; nell'elenco **Token MCP** la colonna **Accesso** mostra *Statistiche e tendenze dei clienti* per i token che le hanno;
- quando **autorizzi un'app**, come Claude, la pagina di autorizzazione mostra la stessa casella se l'app le ha chieste. Se il tuo utente non può leggere i clienti vedi un avviso e vengono concesse solo le statistiche. Nell'elenco **App collegate** la colonna **Accesso** dice cosa hai concesso.

I token e le app creati prima di questa funzione hanno solo le statistiche: per aggiungere le tendenze dei clienti revocali e creane di nuovi, oppure autorizza di nuovo l'app.

### Revocare un token

Nell'elenco **Token MCP** premi **Revoca** sulla riga del token e conferma: il token smette subito di funzionare. La colonna **Stato** distingue **Attivo**, **Scaduto** e **Revocato**.

Se vedi *I token MCP non sono attivi*, non puoi crearne di nuovi finché l'accesso non viene riattivato; puoi comunque revocare quelli esistenti.
