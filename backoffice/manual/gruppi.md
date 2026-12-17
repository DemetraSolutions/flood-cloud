---
id: gruppi
title: Gruppi
order: 14
entries: [groups, account-group, account-companies, account-places, group-settings-general, group-settings-features, new-customer]
---

Un **gruppo** è l'insieme di aziende, punti vendita e utenti di un cliente. Tutti i dati operativi (prodotti, contatti, vendite) appartengono a un gruppo e non si mescolano mai con quelli di un altro gruppo.

## Scegliere il gruppo di lavoro
<!-- entries: groups -->

Quando gestisci più gruppi, devi dire su quale lavorare. In alto, nella barra, trovi il selettore **Gruppo**:

1. scrivi parte del nome nel selettore;
2. scegli il gruppo dall'elenco (se non lo vedi, **Carica altri**);
3. dopo la scelta il backoffice ti porta alla **Home** e il menu mostra le voci del gruppo scelto.

Per tornare a vedere tutti i gruppi scegli **Tutti i gruppi** (o **Mostra tutti i gruppi**).

Le pagine di un gruppo (utenti, aziende, punti vendita, prodotti, contatti, impostazioni) lavorano sul gruppo scelto. Alcune pagine, come l'elenco degli utenti, senza gruppo scelto mostrano i dati di tutti i tuoi gruppi; per creare un utente o un record di gruppo invece il gruppo va scelto prima. Se una pagina te lo chiede vedi *Scegli un gruppo*.

> [!NOTE]
> Aprire il record di un altro gruppo (per esempio dal link nella colonna **Gruppo**) non cambia il gruppo di lavoro. Sulla pagina compare *Gruppo:* con il nome del gruppo a cui il record appartiene.

## L'elenco dei gruppi
<!-- entries: groups -->

La pagina **Gruppi** elenca i gruppi che puoi gestire. Per ognuno vedi **Nome**, **Dealer**, **Stato**, **Demo** e il numero di **Aziende**, **Punti vendita** e **Utenti** (*Attivi: N*, e tra parentesi quanti nel cestino).

Filtri: **Cerca per nome** e **Demo** (**Tutti**, **Solo gruppi demo**, **Senza gruppi demo**). Per ordinare clicca sull'intestazione di una colonna.

Il nome apre la scheda del gruppo e lo imposta come gruppo di lavoro. Il menu **Azioni** di ogni riga offre **Apri la scheda** e le altre azioni che il tuo profilo può fare.

### Altri filtri e azioni dell'elenco
<!-- entries: dealers -->

Trovi anche i filtri **Stato**, **Dealer** e **Mostra il cestino**. Nel menu **Azioni** ci sono **Sospendi** o **Riattiva** e **Sposta nel cestino** o **Ripristina**, spiegati più avanti.

## Creare un gruppo nuovo
<!-- entries: new-customer -->

Un gruppo si crea insieme alla sua prima azienda, al primo punto vendita e all'amministratore con lo strumento [Nuovo cliente](entry:new-customer): le istruzioni sono nel suo capitolo.

## La scheda del gruppo
<!-- entries: group-settings-general, account-group -->

La scheda del gruppo raccoglie il nome, le lingue e le impostazioni delle statistiche. Per aprirla usa il nome nell'elenco dei gruppi oppure, se amministri un solo gruppo, la voce **Account** › **Gruppo** del menu. In testa vedi il nome del gruppo e, se è il caso, le etichette **Sospeso** o **Nel cestino**. Sotto trovi le sezioni del gruppo, ognuna con il proprio indirizzo e il proprio **Salva**: le altre sezioni (cataloghi e impostazioni) hanno i loro capitoli. Il link **Torna ai gruppi** riporta all'elenco. Se il tuo profilo non può modificare il gruppo, i campi sono in sola lettura.

### Modificare i dati generali
<!-- entries: price-lists-new -->

1. Apri la sezione **Generale**.
2. Cambia **Nome**, **Descrizione** e le **Lingue del gruppo**.
3. Se serve, regola le **Impostazioni statistiche** (sotto).
4. Premi **Salva**: vedi *Modifiche salvate*. Il pulsante resta disattivato finché non cambi qualcosa.

Le **Impostazioni statistiche** decidono come il gruppo legge le statistiche:

- **Orario di apertura**: l'inizio della giornata per le statistiche;
- **Comprimi le categorie dei prodotti**: mostra le categorie in forma compatta;
- **Finestra di profilazione CRM (mesi)**: per le analisi sulla singola persona si usano solo le vendite degli ultimi N mesi; da 1 a 36, predefinito 12;
- **Fasce orarie**: ore intere, senza sovrapposizioni e a coprire tutta la giornata; una fascia può attraversare la mezzanotte. Se non ne indichi nessuna valgono quattro fasce di sei ore (00-06, 06-12, 12-18, 18-24). Con **Aggiungi una fascia** ne crei una; **Rimuovi** la toglie.

Messaggi: *La fascia si sovrappone a un'altra* e *Le fasce devono coprire tutte le 24 ore*. Se vedi *Il gruppo è stato modificato nel frattempo oppure non può accogliere la modifica*, premi **Ricarica i dati** e rifai la modifica.

> [!NOTE]
> Se cambi il nome del gruppo di lavoro, il nome si aggiorna anche nel selettore in alto.

### Le funzioni del gruppo
<!-- entries: group-settings-features -->

La sezione **Funzioni** elenca i moduli che il gruppo può usare, ognuno con la sua descrizione: **Cassa**, **Sale e tavoli**, **Ordinazioni**, **Magazzino**, **Tabacchi, giochi e monopoli**, **Varianti dei prodotti**, **Servizi**, **Appuntamenti**, **App clienti**, **Media**, **Email**, **Bilance**, **Consegne**, **Reparti automatici**, **Prodotti avanzati** e **Tracciabilità di lotti e matricole** (spiegata in [Lotti, scadenze e matricole](manual:catalogo-lotti-seriali)).

Un modulo spento **sparisce dal menu e dalle schede** di tutto il gruppo (per esempio senza **Cassa** non c'è la scheda **Permessi app** negli utenti) e il sistema rifiuta le sue operazioni.

Se il tuo profilo non può cambiarle, la sezione è di sola lettura.

### Attivare o spegnere i moduli
<!-- entries: groups -->

1. Apri la scheda del gruppo, sezione **Funzioni**.
2. Spunta i moduli da attivare e togli quelli da spegnere.
3. Premi **Salva**.

Vedi *Modifiche salvate* e il menu del gruppo si aggiorna.

### Il gruppo demo
<!-- entries: dealers -->

Nella sezione **Generale** la casella **Gruppo demo** segna i gruppi usati per prove e dimostrazioni, che non sono clienti reali. Nell'elenco i gruppi demo hanno l'etichetta **Demo**.

## Sospendere un gruppo
<!-- entries: dealers -->

Usa **Sospendi** (dal menu **Azioni** dell'elenco o dalla scheda) quando un gruppo non deve più lavorare per un po'. Il backoffice chiede: *Sospendere il gruppo «…»? Tutti i suoi utenti vengono disconnessi e non possono accedere finché non lo riattivi.* Alla conferma vedi *Gruppo sospeso*.

Che cosa succede:

- tutti gli utenti del gruppo vengono **disconnessi** e non possono più accedere;
- i dati restano intatti;
- il gruppo ha l'etichetta **Sospeso** e, nella sua scheda, un avviso lo ricorda.

Per riaprire il gruppo scegli **Riattiva**: gli utenti dovranno accedere di nuovo. Se il gruppo era già nello stato richiesto vedi un messaggio come *Il gruppo era già sospeso*.

## Spostare un gruppo nel cestino
<!-- entries: dealers -->

**Sposta nel cestino** toglie il gruppo dall'uso: *Tutti i suoi utenti vengono disconnessi; il gruppo si può ripristinare.* Alla conferma vedi *Gruppo spostato nel cestino*. Il gruppo ha l'etichetta **Nel cestino** e lo vedi nell'elenco con il filtro **Mostra il cestino**.

Per riportarlo in uso scegli **Ripristina**; gli utenti dovranno accedere di nuovo.

> [!TIP]
> Se vuoi solo fermare l'accesso per un po' usa **Sospendi**: è la scelta più leggera e si annulla con **Riattiva**.

## Il gruppo del tuo account
<!-- entries: account-group, account-companies, account-places -->

Se amministri un gruppo, un'azienda o un punto vendita, la voce **Account** del menu raccoglie le pagine del tuo gruppo, come **Aziende** e **Punti vendita**.

## Mettere più gruppi nel cestino in una volta
<!-- entries: groups -->

Solo l'amministratore della piattaforma vede nell'elenco dei gruppi le **caselle di selezione**. Seleziona i gruppi (o **Seleziona tutti**) e premi **Metti nel cestino**: la conferma avverte che le **sessioni e le chiavi** di ogni gruppo vengono revocate, come per un gruppo solo. Fino a 100 per volta. Il **riepilogo** dice quanti sono finiti nel cestino e, per i saltati, perché (già nel cestino o non più raggiungibili).

L'elenco mostra anche la **data di inserimento**, il **piano** e la **scadenza** di ogni gruppo: sono campi del vecchio sistema, solo in lettura, e si possono usare per ordinare l'elenco cliccando l'intestazione.
