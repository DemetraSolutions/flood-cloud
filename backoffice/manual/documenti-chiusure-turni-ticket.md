---
id: documenti-chiusure-turni-ticket
title: Chiusure, turni e ticket
order: 45
parent: documenti
entries: [documents-closures, documents-shifts, documents-workshifts, documents-tickets]
---

Nel menu **Documenti** trovi anche **Chiusure**, **Turni**, **Turni di lavoro** e **Ticket**: sono le registrazioni che **il punto vendita scrive** (la cassa) e che il backoffice **legge soltanto**. Non c'è nulla da inserire, modificare o cancellare: se una cifra non torna, si corregge alla cassa. Le vede chi può leggere i documenti. Gli altri documenti sono spiegati in [Documenti](manual:documenti), le vendite in [Scontrini e addebiti](manual:documenti-scontrini-addebiti).

Le quattro pagine hanno lo stesso schema: in alto il periodo e i filtri, sotto la tabella, in fondo la paginazione. Se la lettura non riesce vedi il messaggio con il pulsante **Riprova**; se non c'è nulla vedi **Nessuna voce**. **Aggiorna** legge i dati un'altra volta.

## Il periodo e i filtri
<!-- entries: documents-closures, documents-shifts, documents-workshifts, documents-tickets -->

Il periodo parte da **Dal** e arriva fino a **Al** (compreso), nel fuso orario del tuo browser. Se non lo scegli sono gli **ultimi 30 giorni**. Il periodo può durare **al massimo un anno** e la data iniziale non può essere dopo quella finale: altrimenti la pagina lo segnala e non carica nulla.

Puoi restringere per **azienda** (se puoi leggere le aziende) e **punto vendita**. In più:

- **Chiusure**: **operatore**, se puoi leggere gli utenti.
- **Turni**: **operatore**, se puoi leggere gli utenti, e **stato** (**Chiusi** o **Aperti**).
- **Turni di lavoro**: **stato** (**Chiusi** o **Aperti**).
- **Ticket**: **fornitore**, con il codice dell'emittente dei buoni come lo scrive la cassa.

I filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. Le colonne di chiusure, turni di cassa e turni di lavoro si possono ordinare cliccando sull'intestazione (un secondo clic inverte il verso; senza una scelta si parte dal più recente) e cambiando ordine si torna alla prima pagina. Vedi solo ciò che rientra nel tuo perimetro: un amministratore di gruppo tutto il gruppo, un amministratore di azienda le sue aziende, un responsabile di punto vendita i suoi punti vendita.

## Le chiusure
<!-- entries: documents-closures -->

Una **chiusura** è la chiusura fiscale di una giornata di una cassa. L'elenco mostra **data**, **punto vendita**, **azienda**, **cassa**, **operatore**, **scontrini** contati, **incasso degli scontrini**, **resi**, il **numero** e l'importo degli **annullati** e l'**importo della stampante** (quello che la stampante fiscale ha riportato per la giornata, che può differire dall'incasso). Cliccando la data apri la chiusura.

Il **dettaglio** mostra anche la matricola e il modello della stampante e tre tabelle dell'**IVA per aliquota**: delle **vendite**, dei **resi** e degli **annullati**, ognuna con **aliquota**, **natura** (per le operazioni esenti), **imponibile** e **imposta**. Sotto le vendite vedi i **totali** di imponibile e imposta.

### Esportare le chiusure
<!-- entries: documents-closures -->

**Esporta** salva **tutte** le chiusure che passano i filtri, non solo la pagina che vedi, in un file da aprire con un foglio di calcolo. Scegli il formato nel menu: **CSV** oppure **Excel (XLSX)**, con le stesse colonne. Il file contiene **al più 20 000 chiusure**: se sono di più la pagina ti chiede di restringere i filtri. Si può scaricare **un file per volta** e non troppo spesso: se ricevi un avviso di troppe richieste, riprova tra poco. Il pulsante è spento finché il periodo non è valido.

## I turni di cassa
<!-- entries: documents-shifts -->

Un **turno** è il periodo in cui un operatore ha lavorato su una cassa. L'elenco mostra **inizio**, **fine**, lo **stato** (**Chiuso** o **Aperto**: un turno senza fine è ancora aperto), **punto vendita**, **cassa**, **operatore**, il **contante iniziale**, le **entrate**, le **uscite**, la **cassa attuale** e il **contante finale**.

Il **dettaglio** aggiunge il **contante trovato**, gli **altri movimenti** e il **contante contato** a fine turno, con:

- il **conteggio per taglio**: per ogni taglio (banconote e monete) quanti pezzi e quanto valgono;
- i **movimenti di cassa**, uno per uno: data, tipo (**Entrata**, **Uscita**, **Altro**), descrizione, importo e se è stato stampato. Se i movimenti sono più di quelli mostrabili (200) la pagina lo dice; le somme contano comunque tutti quelli letti.

### Esportare le distinte dei turni
<!-- entries: documents-shifts -->

**Esporta** salva **tutti** i turni che passano i filtri (non solo la pagina che vedi), con le tre scelte del menu:

- **Distinte (CSV)**: una riga per turno, con le date, il contante iniziale, attuale e finale, le entrate e le uscite, l'azienda, il punto vendita, il dispositivo, l'operatore e i **pezzi contati per ogni taglio** (vuoti se il turno non ha un conteggio);
- **Movimenti (CSV)**: una riga per ogni movimento di cassa, turno dopo turno (descrizione, tipo **Uscita**, **Entrata** o **Altro**, importo);
- **Distinte e movimenti (Excel)**: **un solo file** con i due fogli, **Distinte** e **Movimenti**, con gli importi come numeri.

Il periodo è obbligatorio e dura **al massimo un anno**; il file contiene **al più 20 000 turni** (oltre, restringi i filtri). Si può esportare **un file per volta**: se ricevi l'avviso che un'esportazione è già in corso, riprova tra poco.

## I turni di lavoro
<!-- entries: documents-workshifts -->

I **turni di lavoro** dicono quando un operatore ha lavorato: **inizio**, **fine**, **stato**, **nome del turno**, **punto vendita**, **azienda** e **durata** in ore e minuti. Un turno aperto non ha ancora una fine né una durata. Per questa pagina non c'è un dettaglio.

Se puoi leggere le statistiche, in alto trovi **Statistiche degli operatori**: apre le statistiche dello stesso periodo (e dello stesso punto vendita, se lo hai scelto) per vedere cosa hanno venduto gli operatori.

## I ticket (buoni pasto)
<!-- entries: documents-tickets -->

La pagina **Ticket** parte dal **riepilogo** dei buoni pasto incassati nel periodo. In alto i **totali**: le **vendite con buoni**, quanti **buoni**, il loro **valore** e quanto è stato **pagato con i buoni**. Sotto, la tabella per **fornitore** e **taglio**: per ogni taglio la **quantità**, il **valore** (taglio per quantità) e in **quante vendite** compare, con il totale di ogni fornitore.

Il **valore dei buoni** può essere più alto di quanto è stato **pagato**: un buono vale il suo taglio anche quando il conto è più basso.

Alcune vendite sono pagate con i buoni ma **non riportano l'elenco dei buoni**: non si possono assegnare a un fornitore né a un taglio, quindi non sono nella tabella. La pagina le segnala a parte, con il loro numero e quanto hanno pagato con i buoni, e nell'elenco sotto portano **Senza elenco dei buoni**.

> [!NOTE]
> Le vendite **rese** sono contate (portano il segno **Reso**); le vendite **annullate** e i conti madre dei tavoli divisi no. Con il filtro **fornitore** quantità e importi riguardano solo quel fornitore.

Sotto il riepilogo c'è l'**elenco delle vendite** pagate con i buoni: data, punto vendita, operatore, importo, pagato con i buoni, quantità e valore. Se puoi leggere le vendite, la data apre la vendita con le sue righe e i pagamenti. L'elenco mostra **25 vendite per volta**.
