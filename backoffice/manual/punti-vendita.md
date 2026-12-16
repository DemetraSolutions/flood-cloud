---
id: punti-vendita
title: Punti vendita
order: 22
entries: [account-places, places, places-new, place-tab-devices, place-tab-printStations, place-tab-rooms, place-tab-storages, place-tab-openingHours, place-tab-media, place-tab-integrations, place-tab-settings, place-settings-dealer, place-settings-general, place-settings-rooms-settings, place-settings-delivery, place-settings-reservations, place-settings-self-ordering, place-settings-external-display, place-settings-kiosk, place-settings-appointments, place-settings-fidelity, place-settings-tobacco, place-settings-print, place-settings-other, place-settings-payments, place-table-qr]
---

Un **punto vendita** è un negozio, un locale o una sede in cui si vende: ha il suo indirizzo, i suoi dispositivi, i suoi depositi e le sue impostazioni di cassa. Ogni punto vendita appartiene a una [azienda](manual:aziende). La pagina **Punti vendita** elenca quelli del gruppo in cui lavori e permette di aprirli e, se il tuo profilo lo consente, modificarli o crearne di nuovi.

## Vedere l'elenco dei punti vendita

Per ogni punto vendita l'elenco mostra l'**Insegna**, l'**Azienda**, la **Città**, il **Piano**, la **Scadenza** e lo **Stato**:

- **Attivo**: il punto vendita è in uso;
- **Disabilitato**: esiste ma non è operativo;
- **Nel cestino**: è stato messo nel cestino.

Il **Piano** può essere **Basic**, **Advanced**, **Enterprise**, **Secondario Tabacchi** o **Secondario Cassa**. Clicca l'insegna per aprire il punto vendita. Puoi ordinare l'elenco per insegna, città, piano o scadenza cliccando sull'intestazione della colonna (un secondo clic inverte il verso). Sotto la tabella scegli quanti punti vendita vedere per pagina e passa da una pagina all'altra con i pulsanti.

Se nessun punto vendita corrisponde ai filtri vedi **Nessun punto vendita**.

## Cercare e filtrare i punti vendita

I filtri sopra la tabella restano nell'indirizzo della pagina, quindi puoi copiarlo e condividerlo.

- **Cerca**: scrivi parte dell'insegna o della città.
- **Azienda**: mostra solo i punti vendita di una azienda (**Tutte le aziende** toglie il filtro).
- **Stato**, **Piano**, **Paese** e, dopo aver scelto un paese con le province, **Provincia**.
- **Mostra il cestino**: spunta la casella per vedere i punti vendita nel cestino.

## Punti vendita di tutti i gruppi
<!-- entries: places -->

Se non hai scelto un gruppo di lavoro, la pagina **Punti vendita** mostra quelli di **tutti i gruppi** che gestisci, con la colonna **Gruppo** (clicca il nome per aprire il gruppo) e i filtri **Gruppo** e **Rivenditore**. Da questo elenco puoi aprire un punto vendita, ma non crearne di nuovi né cambiarne lo stato: per farlo scegli prima un gruppo con il selettore in alto. Se puoi creare punti vendita, sopra l'elenco vedi **Scegli un gruppo con il selettore in alto per creare un punto vendita.**

## Creare un nuovo punto vendita
<!-- entries: places-new -->

1. Scegli il gruppo di lavoro con il selettore in alto.
2. Apri **Punti vendita** e clicca **Nuovo punto vendita**.
3. Compila la scheda **Generale** (vedi [Compilare la scheda Generale](manual:punti-vendita#compilare-la-scheda-generale)). Sono obbligatori: **Azienda**, **Insegna**, **Indirizzo**, **CAP**, **Comune** e **Stato** (il paese).
4. Clicca **Crea punto vendita**.

Vedi il messaggio **Punto vendita creato.** e si apre la pagina del nuovo punto vendita, con tutte le sue schede (dispositivi, depositi, orari, impostazioni…). Alla creazione compili solo la scheda Generale: il resto si configura dopo.

Se un campo non è valido il salvataggio non parte e il campo mostra l'errore. Se l'azienda scelta, il listino o la serie non sono validi per il gruppo, l'errore compare sul campo corrispondente.

## Aprire un punto vendita

Clicca l'insegna nell'elenco. In alto trovi il nome del punto vendita e, se serve, il suo stato (**Disabilitato** o **Nel cestino**). Sotto ci sono le schede: **Generale**, **Dispositivi**, **Postazioni comanda**, **Sale**, **Depositi**, **Orari**, **Media**, **Impostazioni** e **Integrazioni**. Alcune dipendono dai moduli attivi del gruppo, quindi potresti non vederle tutte; per un punto vendita con piano **Secondario Tabacchi** è disponibile solo la scheda **Generale**. Le schede sono spiegate nel capitolo [Schede del punto vendita](manual:punti-vendita-schede) e nel capitolo [Impostazioni del punto vendita](manual:punti-vendita-impostazioni).

Se hai accesso in sola lettura vedi **Hai accesso in sola lettura: non puoi modificare questo punto vendita.**

## Modificare un punto vendita
<!-- entries: places-update -->

Per modificare:

1. cambia i campi nelle schede che ti servono (le modifiche non si perdono passando da una scheda all'altra);
2. clicca **Salva**.

Il pulsante **Salva** resta spento finché non cambi qualcosa. Una scheda con modifiche non ancora salvate mostra **Non salvata**; una scheda con campi da correggere mostra il numero degli errori (per esempio **3 errori**). Con **Salva** si salvano **insieme** tutte le schede modificate: o vengono salvate tutte, o nessuna. Se c'è un errore, la pagina apre la prima scheda con un problema e porta il cursore sul primo campo da correggere. Dopo il salvataggio vedi **Modifiche salvate.** I campi in grigio sono quelli che il tuo profilo non può cambiare.

### Uscire senza salvare

Se provi a lasciare la pagina con modifiche non salvate compare **Uscire senza salvare?**: con **Esci senza salvare** perdi le modifiche, con **Annulla** resti sulla pagina.

### Se un altro utente ha modificato il punto vendita

Se un'altra persona salva lo stesso punto vendita prima di te, il tuo salvataggio è rifiutato con **Il punto vendita è stato modificato da un altro utente.** Clicca **Ricarica** per rileggere i dati aggiornati: **le modifiche non salvate vanno perse**, quindi annotale e rifalle.

## Compilare la scheda Generale
<!-- entries: places-update, places-new -->

La scheda **Generale** raccoglie i dati principali, nel blocco **Dati del punto vendita**:

- **Azienda**: l'azienda a cui appartiene il punto vendita. Se non puoi cambiarla il campo è in grigio.
- **Insegna** (obbligatoria, massimo 150 caratteri).
- **Listino**: il listino di vendita del punto vendita.
- **E-commerce** (listino): compare solo se il gruppo usa l'app clienti e l'e-commerce.
- **Indirizzo**, **CAP**, **Comune**, **Stato** (paese) e **Provincia**: l'indirizzo è obbligatorio alla creazione. La **Provincia** è un elenco per i paesi che le prevedono, altrimenti la scrivi a mano.
- **Prefisso/Suffisso**: una delle serie di numerazione delle fatture dell'azienda del punto vendita (vedi [Numerare le fatture](manual:aziende-schede#numerare-le-fatture)). Se cambi azienda, controlla che la serie sia ancora una di quelle della nuova azienda: altrimenti il salvataggio è rifiutato.
- **Referente** (massimo 100 caratteri), **Email** e **Telefono**.

Nel blocco **Listini del punto vendita** spunta i listini che il punto vendita può usare. Il listino di vendita è sempre tra questi. Se il gruppo non ha listini attivi vedi **Il gruppo non ha listini attivi.** Per i gruppi con il modulo ristorazione, sotto ogni listino scelto trovi **AllYouCanEat** e i due codici **Primo codice all you can eat** e **Secondo codice all you can eat**.

## Mettere nel cestino, ripristinare o eliminare un punto vendita
<!-- entries: places-trash -->

Nell'elenco, il menu **Azioni** di ogni riga offre le operazioni che il tuo profilo può fare. Se il menu non compare, non puoi cambiare lo stato dei punti vendita.

**Mettere nel cestino**

1. Nel menu **Azioni** scegli **Metti nel cestino**.
2. Conferma **Mettere il punto vendita nel cestino?**: il punto vendita finirà nel cestino e potrai ripristinarlo.

**Ripristinare**

Attiva **Mostra il cestino**, apri il menu **Azioni** e scegli **Ripristina**. Il ripristino parte subito, senza altre conferme.

**Eliminare per sempre**

Solo un punto vendita già nel cestino si può eliminare. Dal menu **Azioni** scegli **Elimina** e conferma con **Elimina per sempre**. Insieme al punto vendita spariscono anche i conti aperti dei suoi tavoli nello **Stato tavoli**.

> [!WARNING]
> L'eliminazione definitiva non si può annullare. Se ci sono utenti che hanno ancora questo punto vendita nel proprio perimetro vedi **Ci sono utenti che hanno ancora questo punto vendita nel proprio perimetro: toglilo prima di eliminarlo.** Apri quegli utenti, togli il punto vendita dal loro perimetro e riprova.

Se un'operazione sullo stato non è possibile (per esempio il punto vendita è già nel cestino, o l'operazione è già in corso) vedi **Il punto vendita non è nello stato richiesto, oppure l'operazione è già in corso.** Aggiorna la pagina e riprova.

## Duplicare un punto vendita
<!-- entries: place-settings-dealer -->

Con **Duplica**, nel menu **Azioni** di una riga, crei una **copia** di un punto vendita con tutte le sue impostazioni, i dispositivi, le sale, i depositi e le integrazioni.

1. Nel menu **Azioni** scegli **Duplica**.
2. Leggi e conferma la domanda **Duplicare il punto vendita?** con **Duplica**.
3. Compare **«nome» è stato duplicato: ecco la copia.** e si apre la copia. Il nome è quello dell'originale con **(Copy)** in fondo: rinominalo dalla scheda **Generale**.

> [!WARNING]
> La copia **condivide con l'originale** le credenziali dei pagamenti e gli identificativi di dispositivi e depositi: dopo la duplicazione rivedi le integrazioni. La **chiave di negozio non viene copiata**: va generata di nuovo per la copia.

Non puoi duplicare un punto vendita nel cestino né uno la cui azienda non esiste più o è nel cestino: compare **L'azienda del punto vendita non esiste più o è nel cestino: ripristinala prima di duplicarlo.**

## Rinnovare la scadenza dalla lista
<!-- entries: place-settings-dealer -->

Nella colonna **Scadenza** dell'elenco, se il tuo profilo può farlo, la data è un campo modificabile con il pulsante **Rinnova**. Cambia la data e clicca **Rinnova**: compare **Scadenza di «nome» aggiornata.** Il rinnovo non riguarda i punti vendita nel cestino. Se qualcuno ha modificato il punto vendita nel frattempo, il rinnovo è rifiutato con il messaggio di conflitto: aggiorna la pagina e riprova.

## Piano, scadenza e stato del punto vendita
<!-- entries: place-settings-dealer -->

Nella scheda **Generale** compaiono anche i campi di licenza:

- **Piano**: **Basic**, **Advanced**, **Enterprise**, **Secondario Tabacchi** o **Secondario Cassa**. In base al tuo profilo, il piano si può scegliere solo alla creazione del punto vendita, oppure anche dopo.
- **Data di scadenza**: fino a quando il punto vendita è operativo.
- **Stato**: **Attivo** o **Disabilitato**.

Il piano influisce sulle schede e sui tipi di dispositivo disponibili. Alla creazione la scadenza e lo stato hanno i valori standard.

Dal menu **Altre azioni** in alto nella pagina del punto vendita puoi anche **Scaricare impostazioni JSON** (un file con le impostazioni del punto vendita) e **Caricare impostazioni JSON**: il caricamento compila i campi del modulo e mostra **Impostazioni caricate nel modulo: N valori applicati, M ignorati. Salva per confermarle.** Nulla è modificato finché non clicchi **Salva**.

## Mettere più punti vendita nel cestino in una volta
<!-- entries: places -->

Con il permesso di mettere i punti vendita nel cestino, nell'elenco di un gruppo compaiono le **caselle di selezione**. Seleziona i punti vendita (o **Seleziona tutti**) e premi **Metti nel cestino**. La finestra di conferma ricorda che per ogni punto vendita la **chiave di negozio viene revocata** (e non torna con il ripristino: serve una nuova attivazione) e che esce dal feed di Reserve with Google. Fino a 100 per volta, a blocchi se sono di più. Il **riepilogo** finale elenca i punti vendita spostati e quelli saltati con il motivo (già nel cestino, non più raggiungibile, non permesso, cambiato nel frattempo).
