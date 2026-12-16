---
id: home
title: Home, accesso e uscita
order: 10
entries: [home, home-activations-overview]
---

Questo capitolo spiega come entrare nel backoffice, che cosa trovi nella pagina **Home** e come uscire in sicurezza.

## Accedere al backoffice

Apri l'indirizzo del backoffice e compila la pagina **Accedi**:

1. scrivi il tuo **Nome utente**;
2. scrivi la **Password** (con **Mostra la password** puoi controllare che sia giusta);
3. premi **Accedi**.

Se il nome utente o la password non sono corretti vedi il messaggio *Nome utente o password non corretti*. Il messaggio è sempre lo stesso anche quando l'utente è disattivato o il suo gruppo è sospeso: in quel caso chiedi a chi gestisce il tuo gruppo di controllare l'accesso.

Dopo troppi tentativi sbagliati vedi *Troppi tentativi: riprova tra N secondi*. Aspetta il tempo indicato e riprova.

### La password provvisoria

Quando un amministratore crea il tuo utente o reimposta la tua password, la password che ricevi è **provvisoria**. Al primo accesso il backoffice ti porta alla pagina **Cambio password** con il messaggio *La tua password è provvisoria: per continuare devi sceglierne una nuova*. Finché non la cambi non puoi usare le altre pagine. Come si fa è spiegato in [Cambiare la password](manual:profilo#cambiare-la-password).

### Sessione scaduta

Se resti inattivo a lungo, o se qualcuno revoca la tua sessione, vedi *La sessione è scaduta: accedi di nuovo*. Rientra con le tue credenziali.

## Uscire dal backoffice

Apri il **menu utente** in alto (porta il tuo nome utente) e scegli:

- **Esci** per chiudere la sessione di questo dispositivo;
- **Esci da tutti i dispositivi** per chiudere le sessioni su ogni dispositivo, compreso quello che stai usando. Prima di procedere il backoffice ti chiede conferma.

> [!TIP]
> Se lavori da un computer che non è tuo, usa sempre **Esci** a fine lavoro. Se sospetti che qualcuno abbia usato il tuo accesso, scegli **Esci da tutti i dispositivi** e poi cambia la password.

Dallo stesso menu raggiungi anche il tuo **Profilo** e il **Cambio password**.

## Che cosa trovi nella Home

La **Home** è la prima pagina dopo l'accesso. Mostra un messaggio di benvenuto e, secondo quello che puoi vedere, alcuni riquadri. Il menu a sinistra ti porta alle altre aree: vedi solo le voci che il tuo profilo può usare.

> [!TIP]
> Se non trovi una pagina o una funzione, scrivi il suo nome nella casella di ricerca in alto: ti porta direttamente nel posto giusto. Come funziona è spiegato in [La casella di ricerca](manual:ricerca).

### L'avviso sulle integrazioni
<!-- entries: account-group -->

Se sei l'**amministratore del gruppo** e un integratore di piattaforma è stato autorizzato, modificato o revocato **per conto tuo** da Flood o dal rivenditore, sotto il benvenuto compare un avviso con il collegamento alla sezione da controllare. Sparisce quando hai premuto **Presa visione** su tutto. Come si usa è spiegato in [Integrazioni di piattaforma](manual:impostazioni-integrazioni-piattaforma). Gli altri profili non lo vedono.

### I contatori
<!-- entries: home-counters -->

In alto trovi una fila di riquadri con i numeri che ti interessano. Ogni riquadro porta all'elenco corrispondente, ma solo se il tuo profilo può aprirlo: negli altri casi il numero è mostrato senza collegamento.

- Se sei un amministratore della piattaforma o un rivenditore vedi i **contatori della piattaforma**: gruppi (con quanti sono di prova, *di cui N demo*), aziende, punti vendita, utenti e account fLite. L'amministratore della piattaforma vede anche i rivenditori. Un rivenditore conta solo i propri gruppi e i propri account fLite.
- Quando lavori su un gruppo, sotto il nome del gruppo trovi i **contatori del gruppo**: aziende, punti vendita, utenti, prodotti e contatti. Un numero compare solo se puoi aprire l'elenco corrispondente, e conta le righe che quell'elenco ti mostra senza filtri.
- Per i prodotti e i contatti il conteggio si ferma a 100.000: vedi allora *oltre 100.000*.

Se i contatori non si caricano, il riquadro lo dice e offre **Riprova**; il resto della Home continua a funzionare.

### Leggere l'andamento delle attivazioni
<!-- entries: home-activations-overview -->

Se sei un amministratore della piattaforma o un rivenditore e puoi leggere le attivazioni, la Home mostra **Andamento delle attivazioni**. Un rivenditore vede soltanto le proprie attivazioni.

Tre riquadri riassumono i periodi. In ognuno trovi le **attivazioni** (divise tra punti vendita e account fLite) e il **canone mensile attivato**:

- **Mese in corso**, confrontato con lo stesso periodo del mese scorso, cioè fino allo stesso giorno e alla stessa ora;
- **Mese scorso**, il mese intero, senza confronto;
- **Anno in corso**, confrontato con lo stesso periodo dell'anno scorso.

La variazione si legge con una freccia, la percentuale e le parole: il colore non è l'unico segno. Quando nel periodo di confronto non c'era nessuna attivazione la percentuale non avrebbe senso, e vedi la differenza in numero (*+5 (da zero)*).

Sotto i riquadri ci sono i grafici. Ognuno ha la sua tabella dei dati, che puoi aprire con **Mostra la tabella dei dati**.

- **Giorno per giorno**: il mese in corso e il mese scorso, giorno dopo giorno.
- **Mese per mese**: l'anno in corso e l'anno scorso. Con i pulsanti **Attivazioni** e **Canone** scegli che cosa misurare.
- **Per piano**: i punti vendita attivati quest'anno, un piano per volta, con il canone mensile accanto a ogni barra.
- **Rivenditori** (solo per l'amministratore della piattaforma): le attivazioni dell'anno di ogni rivenditore.

I giorni e i mesi che non sono ancora arrivati restano **vuoti**: vuoto non vuol dire zero. Non sono contate le attivazioni con una data futura e quelle dei gruppi demo.

In fondo trovi le **ultime cinque attivazioni**, con il collegamento al gruppo, e il collegamento alle [statistiche delle attivazioni](entry:activations-stats).

> [!NOTE]
> Il punto interrogativo **?** accanto al titolo ripete in breve come si legge il confronto.

### Le statistiche di oggi
<!-- entries: stats-dashboard -->

Se hai un gruppo di lavoro e puoi leggere le statistiche, sotto l'andamento delle attivazioni trovi il riepilogo della dashboard. Come leggerlo è spiegato nelle pagine delle [statistiche](entry:stats-dashboard).

### Le attività recenti
<!-- entries: home-recent-activity -->

Se puoi leggere il registro delle attività, sotto la dashboard trovi le **ultime dieci attività**: che cosa è stato fatto, da chi, quando e con quale esito (riuscita, fallita o negata). Se l'autore è un utente di livello superiore al tuo, vedi solo il suo ruolo. Il collegamento **Vai al registro delle attività** apre l'elenco completo, descritto nel capitolo [Registro delle attività](entry:activity-log).

### L'ultima versione
<!-- entries: releases -->

Nella Home compare anche l'ultima versione pubblicata della piattaforma. L'elenco completo è nella pagina [Release](entry:releases).
