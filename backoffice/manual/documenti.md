---
id: documenti
title: Documenti
order: 42
entries: [documents-invoices, documents-credit-notes, documents-delivery-notes, documents-estimates, documents-proforma, documents-customer-orders, documents-supplier-orders, documents-passive-invoices, documents-receipts, documents-charges, documents-closures, documents-shifts, documents-workshifts, documents-tickets, documents-receipts-invoices, documents-invoices-errors, documents-invoices-new, documents-credit-notes-new, documents-delivery-notes-new, documents-estimates-new, documents-proforma-new, documents-customer-orders-new, documents-supplier-orders-new]
---

Nel menu **Documenti** trovi tutti i documenti commerciali del gruppo: **Fatture**, **Note di credito**, **DDT**, **Preventivi**, **Proforma**, **Ordini cliente**, **Ordini fornitore** e **Fatture passive**. Li consulti e li scarichi; se il tuo profilo può modificare i documenti, li **emetti**, li **modifichi**, li **stampi** ed esegui alcune azioni sul loro stato. Le fatture passive non si scrivono a mano: si caricano dal file del fornitore.

Le **fatture passive** (quelle ricevute dai fornitori) hanno un capitolo a parte: [Fatture passive](manual:documenti-fatture-passive).

Gli **scontrini** e gli **addebiti** alle camere (le vendite fatte in cassa) hanno un capitolo a parte: [Scontrini e addebiti](manual:documenti-scontrini-addebiti).

Le **chiusure** fiscali, i **turni** di cassa, i **turni di lavoro** e i **ticket** (buoni pasto), che il punto vendita scrive e il backoffice legge soltanto, hanno un capitolo a parte: [Chiusure, turni e ticket](manual:documenti-chiusure-turni-ticket).

Il **rapporto mensile dei corrispettivi e delle fatture**, con le anomalie e il file XLSX, ha un capitolo a parte: [Corrispettivi e fatture](manual:documenti-corrispettivi).

## Leggere l'elenco

Ogni tipo ha il suo elenco, con lo stesso schema. Vedi **numero**, **data**, **cliente** (o **fornitore** per gli ordini ai fornitori), **azienda**, **totale** e **stato**. Il numero è un collegamento: cliccalo per aprire il documento.

L'elenco mostra **25 documenti per volta**: sotto la tabella scegli quanti vederne e vai alla pagina successiva o precedente. Se non c'è nulla vedi **Nessun documento**; se la lettura non riesce, il pulsante **Riprova** legge di nuovo.

Per cambiare l'ordine clicca sull'intestazione di **Numero**, **Data** o **Totale**: un secondo clic inverte il verso. Senza una scelta i documenti sono dal più recente. Cambiando l'ordine l'elenco riparte dalla prima pagina; l'esportazione resta sempre in ordine di data.

### Il periodo

Il periodo parte da **Dal** e arriva fino a **Al** (compreso). Se non lo scegli sono gli **ultimi 30 giorni**. Il periodo può durare **al massimo un anno**, e la data iniziale non può essere dopo quella finale: altrimenti la pagina lo segnala e non carica nulla. Se filtri per **cliente** o **fornitore** il periodo non è obbligatorio.

### I filtri

Puoi restringere l'elenco per **azienda**, **punto vendita**, **cliente** (o **fornitore**), **numero**, **prefisso o suffisso**, **importo** (da – fino a) e **testo libero**. Alcuni tipi hanno anche filtri propri: per le **fatture** lo **stato di invio**, il **tipo di documento** e **con nota di credito**; per le **note di credito** lo **stato di invio**; per **DDT**, **preventivi** e **proforma** **fatturati** o **non fatturati**; per gli **ordini cliente** lo **stato dell'ordine**; per le **fatture passive** il **tipo di documento**. I filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo.

### Gli indicatori

Accanto allo stato, una riga può mostrare dei **segni**: **Con nota di credito**, **Fatturato** o **Non fatturato**, **Scaricato**, **Movimento creato** (la merce è stata caricata o scaricata in magazzino), **Errore in coda** (l'ultimo invio ha avuto un problema) e lo **stato dell'ordine**. Le parole contano più del colore.

## Fatture e note di credito
<!-- entries: documents-invoices, documents-credit-notes -->

Le fatture e le note di credito sono **elettroniche**: ognuna ha uno **stato di invio** che dice a che punto è con il sistema di interscambio (**In coda**, **Inviata**, **Consegnata**, **Accettata**, **Rifiutata**, e così via). **Non in coda** significa che non è ancora partita. Uno stato che il backoffice non conosce è mostrato come *Stato non riconosciuto*.

### La scheda Errori
<!-- entries: documents-invoices-errors -->

Sopra l'elenco, la scheda **Errori** mostra solo i documenti il cui invio **non è riuscito**: rifiutati, con errore di elaborazione o non consegnati. Con **Tutti** torni a vederli tutti. Se puoi leggere i documenti in errore di tutti i gruppi trovi il collegamento a quella pagina, [Documenti in errore](manual:strumenti-documenti-in-errore).

### Scaricare l'XML

Dalla riga premi **Scarica XML** per salvare la fattura elettronica di quel documento. Per più documenti insieme spunta le righe (da 1 a 100) e premi **Scarica XML selezionati (zip)**: ottieni un unico archivio. Se la dimensione supera 20 MB o nessun documento ha una fattura da scaricare, la pagina te lo dice.

### Esportare l'elenco

**Esporta** salva tutti i documenti che corrispondono ai filtri, **non solo la pagina** che stai guardando (fino a un massimo di 20.000), in **CSV** oppure in **Excel (XLSX)**: scegli il formato nel menu. Se sono troppi, restringi i filtri e riprova.

## Aprire un documento

Il dettaglio mostra:

- i **dati del documento**: tipo, numero, data, azienda, operatore e, per le fatture, il tipo di documento elettronico;
- il **cliente** o il **fornitore**, con partita IVA, codice fiscale, indirizzo, PEC e codice destinatario;
- le **righe**, con quantità, prezzo, sconto, IVA e totali (se sono più di quelle mostrabili, la pagina avvisa);
- il **riepilogo IVA** e i **totali**, con l'eventuale sconto o maggiorazione sul documento;
- i **pagamenti** e il **trasporto** (per la fattura elettronica e i DDT) e gli **ordini di acquisto** citati;
- se il gruppo ha la **tracciabilità**, per le righe di prodotti a lotti o a matricola una colonna **Lotto e matricole** con il codice del lotto (e la scadenza) e le matricole; sono molte, mostra le prime e **e altre N**;
- i **collegamenti** con gli altri documenti (la fattura di un DDT, il documento da cui nasce un ordine…) e con la vendita;
- per la fattura elettronica, lo **stato di invio**, l'**ultimo errore** della coda e le **anomalie del formato**.

Le anomalie sono segnalazioni sul contenuto: un **Errore** impedisce l'invio, un **Avviso** no. Se non è possibile costruire l'XML la pagina lo dice. Tutti i testi che arrivano dal documento sono mostrati come semplice testo.

In alto, **Torna all'elenco** riporta alla lista; **Scarica XML** salva la fattura elettronica; **Stampa** stampa il documento (nella stampa spariscono i menu e i pulsanti). Per un documento che non puoi più cambiare, non vedi **Modifica**.

## Emettere e modificare un documento
<!-- entries: documents-invoices-new, documents-delivery-notes-new, documents-estimates-new, documents-proforma-new, documents-customer-orders-new, documents-supplier-orders-new -->

Se il tuo profilo può modificare i documenti, in ogni elenco (tranne le fatture passive) trovi **Nuovo**. La pagina cambia secondo il tipo: ogni tipo mostra solo le sezioni che gli servono.

- **Dati del documento**: **azienda**, **punto vendita**, **sezionale**, **numero** (lascialo vuoto per usare il prossimo), **data** e, per le fatture, il **tipo di documento** elettronico.
- **Listino**: se il gruppo ha più listini, scegli quello dei prezzi del documento (vuoto: il listino del cliente o quello predefinito). Le righe con il prezzo lasciato vuoto seguono il listino; un prezzo scritto da te resta quello che hai scritto. Non compare nelle fatture di DDT o di scontrini né nelle note di credito di una fattura.
- **Cliente** (o **fornitore** per gli ordini ai fornitori): cercalo per nome. Per cercarlo serve il permesso di lettura dei prodotti. Per i clienti puoi dire se il documento lo tratta come **azienda** o **privato** ("Come da anagrafica": lo decide il sistema).
- **Righe**: cerca un prodotto per **nome**, **codice** o **barcode**, oppure scrivi una **riga libera** con descrizione, IVA e prezzo. Se il prodotto trovato è **generico**, compare il campo per scrivere la **descrizione** della riga (anche scegliendolo dalla ricerca, non solo quando il documento già lo contiene); cambiando prodotto la descrizione si azzera. Per ogni riga indichi quantità, prezzo (**netto** o **lordo**) e **sconto**. Sotto il documento puoi mettere uno **sconto** o una **maggiorazione**.
- **Pagamenti**: in una **fattura** sono **obbligatori** e devono coprire **esattamente** l'importo dovuto. Per gli altri tipi che li prevedono sono facoltativi. In un documento **nuovo** partono già compilati: la **condizione** e la **modalità** di pagamento sono quelle del cliente (senza dati, **TP02** e **MP05**), l'**IBAN** è quello della banca predefinita dell'azienda e, con la condizione **TP02** e un totale da pagare, c'è un pagamento dell'intero importo senza scadenza. Scegliendo un altro cliente o un'altra azienda si ricompilano, e l'importo segue il totale, **finché non tocchi i pagamenti**; da quel momento restano come li hai messi. Nelle modifiche e nei documenti fatti da un altro documento i pagamenti non si precompilano.
- **Trasporto** (nelle fatture e nei DDT): **vettore** (denominazione, paese e codice dell'identificativo fiscale, codice fiscale, nome, cognome, titolo, codice EORI, numero di licenza di guida), mezzo, causale, colli, descrizione dei beni, **unità di misura del peso** (per esempio KG), pesi, **data e ora del ritiro**, inizio del trasporto, resa, **data e ora della consegna** e **indirizzo di resa**. Tutti i campi sono facoltativi; paese e codice dell'identificativo fiscale vanno insieme. **Ordine di acquisto** (CUP, CIG) e **note**, dove il tipo li prevede; **pagamento frazionato** per le fatture e le note di credito.
- **Magazzino**: **deposito** e **regola** da cui prendere la merce, solo se il gruppo usa il magazzino.
- **Ordine a fornitore con l'unità di carico**: se spunti **Usa l'unità di carico**, ogni riga di prodotto con un rapporto di conversione mostra anche la **quantità di carico**. Cambiandone una, l'altra si ricalcola (quantità = quantità di carico × rapporto, fino a sei decimali). Senza rapporto compare un trattino. È solo un aiuto: il documento salva la quantità, e la quantità di carico la calcola il sistema.

A destra vedi sempre il **riepilogo**: numero previsto, riepilogo IVA, totali, importo da pagare e le **anomalie** della fattura elettronica. Sono calcolati dal server mentre scrivi, quindi coincidono con il documento che emetti; se una cosa non va, il riepilogo lo dice prima che tu salvi.

**Emetti** salva il documento: non esistono bozze. Se riprovi dopo un errore di rete non si crea un secondo documento. Se il numero è già usato la pagina te lo segnala sul campo; se qualcuno ha cambiato il documento mentre lo modificavi, la pagina te lo dice e rilegge la versione nuova. Se esci con modifiche non salvate, la pagina chiede conferma.

### Lotti e matricole nelle righe
<!-- entries: documents-invoices-new, documents-delivery-notes-new, documents-credit-notes-new -->

Se il gruppo ha il **magazzino** e la **tracciabilità** (la funzione si attiva nelle impostazioni del gruppo) e il tuo profilo può leggere i prodotti, le righe dei prodotti tracciati chiedono quale merce muovono. Per gli altri prodotti, e per i gruppi senza tracciabilità, la riga è identica a prima.

- **Prodotto a lotti**: scegli il **lotto** tra quelli del prodotto (con la scadenza, se c'è). Lasciando **Automatico** decide il magazzino. Il lotto vale per le righe che scaricano la merce (fatture e DDT) e per quelle che la ricaricano (note di credito).
- **Prodotto a matricola**: scrivi le **matricole**, una per riga. Devono essere **tante quante la quantità** della riga, senza ripetizioni, al massimo 300 per riga e di 64 caratteri ciascuna. Sotto il campo vedi quante ne hai scritte.
- Cambiando prodotto, lotto e matricole si azzerano.

Se la merce non c'è, il documento **non viene salvato** e l'errore compare sulla riga: *il lotto non ha giacenza sufficiente*, *la matricola non è in giacenza* (o *è già in giacenza*, se lo ricarichi), *servono le matricole*, *le matricole non corrispondono alla quantità*, *lotto sconosciuto*. Correggi la riga e riprova: nulla è stato scritto. Se i prodotti non si riescono a leggere, la pagina lo dice sopra le righe e le righe dei prodotti tracciati non mostrano le scelte.

In una **nota di credito di una fattura**, se la riga della fattura aveva delle matricole, per ogni riga scelta scrivi quali **tornano indietro** (devono essere tra quelle ancora presenti nella riga della fattura, e tante quante la quantità riaccreditata).

### Modificare un documento
<!-- entries: documents-write -->

**Modifica** dal dettaglio riapre il documento nello stesso modulo, con la sua azienda, il suo punto vendita e il suo cliente (che non cambiano). Il documento si riapre **con tutto quello che aveva**, così salvandolo non perdi nulla: la descrizione delle righe di un prodotto **generico**, l'identificativo delle righe, i dati completi del **trasporto** (tutti i campi sono nel modulo), il tipo di cliente, il listino, il magazzino e la regola di movimento e, per un ordine a fornitore, l'unità di carico. Anche una **nota di credito nata da una fattura** si modifica: si riapre sulle righe e sulle quantità che aveva riaccreditato. Non compare per le fatture che non si possono più cambiare, per i documenti già fatturati, per le note di credito di una fattura emesse prima di questo sistema (non ricordano cosa avevano riaccreditato: emettine una nuova dalla fattura) e per gli **ordini a fornitore** la cui merce è già stata caricata in magazzino.

### Dal preventivo, dalla proforma o dal DDT alla fattura

Dal dettaglio di un preventivo o di una proforma **non fatturati**, **Emetti fattura** apre il modulo con le righe del documento, che puoi correggere. Dal dettaglio di un DDT, **Emetti fattura** ne fa una **fattura differita**. Nell'elenco dei DDT puoi anche **spuntare più righe** (fino a 100) e premere **Fattura riepilogativa**: le righe e i pagamenti arrivano dai DDT scelti.

## Emettere una nota di credito
<!-- entries: documents-credit-notes-new -->

Dal dettaglio di una fattura, **Emetti nota di credito** apre il modulo con la sua azienda e il suo cliente. Scegli se riaccreditare **tutto** quello che resta della fattura o solo alcune **righe e quantità**: per ogni riga la pagina mostra quanto è già stato riaccreditato e quanto resta. Se la fattura ha già altre note di credito, un avviso te lo ricorda e le elenca. Con il magazzino attivo puoi anche **caricare la merce** in giacenza. Una nota di credito **libera**, senza fattura, si compila come una fattura.

## Ordini a fornitore: file per Logista e carico a magazzino

Nel dettaglio di un **ordine a fornitore**, se il tuo profilo può modificare i documenti, trovi due azioni in più. Compaiono solo quando sono possibili.

- **Esporta per Logista**: scarica subito un file Excel (`order_<numero>.xlsx`) con due colonne, **AAMS** (il codice del prodotto) e **Quantita** (in unità di carico), una riga per ogni riga dell'ordine che ha un codice. Le righe **senza codice** non sono nel file: dopo il download la pagina te ne dice le **posizioni** (la prima riga è la numero 1), così puoi mettere il codice ai prodotti e riesportare. Se nessuna riga ha un codice non c'è nulla da esportare e la pagina te lo dice. Il primo download segna l'ordine come **Scaricato**; scaricare di nuovo dà lo stesso file e non cambia nulla.
- **Carica a magazzino**: compare solo se il gruppo usa il **magazzino**. Si apre una finestra che spiega cosa succede; puoi scegliere il **magazzino** del punto vendita dell'ordine e la **causale di carico** (solo causali di carico che aumentano la giacenza), oppure lasciare **Predefinito** e decide il sistema. Se non puoi leggere i punti vendita o i gruppi, quella scelta non è offerta e vale il predefinito. Con **Carica la merce** le righe di prodotto entrano in magazzino; le righe libere non muovono nulla. Se riprovi dopo un errore di rete la merce non si carica due volte.

Se il gruppo ha la **tracciabilità**, nella stessa finestra, per le righe di prodotti a **lotti** scegli un **lotto esistente** (con la quantità) oppure **Nuovo lotto** (con il codice e, se il prodotto lo richiede, la **scadenza**); per quelli a **matricola** scrivi le **matricole**, tante quante la quantità. Finché una riga tracciata non è completa il carico non parte e la riga dice cosa manca. Se il server rifiuta un lotto o una matricola, l'errore compare sulla riga e la merce non è caricata.

> [!WARNING]
> Dopo il carico l'ordine mostra **Movimento creato** e **non si può più modificare né eliminare**. Il carico non si ripete.

Se l'ordine è cambiato mentre lavoravi, la pagina lo rilegge e ti lascia riprovare; se la merce risulta già caricata, te lo dice.

## Azioni sul documento
<!-- entries: documents-write -->

Se il tuo profilo può modificare i documenti, in alto nel dettaglio trovi i pulsanti delle azioni **possibili in quel momento**: se un'azione non è permessa non compare. Ogni azione chiede una conferma, che parte dal pulsante **Torna indietro** (la scelta sicura), e usa la versione del documento che stai guardando.

- **Reinvia**: rimette in coda la fattura e la invia di nuovo così com'è. Compare per le fatture il cui invio è fallito.
- **Gestita manualmente**: segna la fattura come gestita fuori dal cloud. Non viene più inviata dal sistema: usala solo se l'hai già inviata o la invierai in altro modo.
- **Togli fatturato**: toglie il segno *Fatturato* a un documento (per esempio un DDT) che torna *Non fatturato*. La fattura già emessa non si cancella.
- **Elimina**: elimina il documento **per sempre**. È possibile per DDT, preventivi, proforma, ordini e fatture passive, solo se non sono fatturati e non hanno movimentato il magazzino.

> [!WARNING]
> L'eliminazione e la gestione manuale **non si annullano**.

### Se il documento è cambiato nel frattempo

Se mentre lavori un'altra persona (o l'invio) cambia il documento, la pagina mostra *Il documento è stato modificato da qualcun altro dopo che l'hai aperto*, rilegge la versione nuova e ti lascia riprovare. Se non si sa come è finita l'operazione (per esempio per un problema di rete), il messaggio dice di **controllare lo stato** prima di ripetere. Altri messaggi spiegano perché l'azione non è possibile: la fattura è in corso di invio, il documento è già fatturato, la merce è già stata caricata in magazzino, l'azienda non ha un account di fatturazione elettronica.

## Eliminare più documenti in una volta
<!-- entries: documents-delivery-notes, documents-estimates, documents-proforma, documents-customer-orders, documents-supplier-orders -->

Negli elenchi dei documenti scritti a mano (DDT, preventivi, proforma, ordini cliente e a fornitore) chi può scrivere i documenti trova le **caselle di selezione** e il pulsante **Elimina documenti**. La conferma dice quanti sono. Fino a 50 per volta (a blocchi se di più).

> [!WARNING]
> Fatture, note di credito, fatture passive e ogni altro documento fiscale o già inviato **non si eliminano mai**: negli elenchi delle fatture non c'è il pulsante. Restano anche saltati i DDT, i preventivi e le proforma già **fatturati** (prima azzera lo stato) e gli ordini a fornitore con la merce già **caricata**.

Dopo l'azione il **riepilogo** dice quanti documenti sono stati eliminati e, per ogni documento saltato, il motivo. I movimenti di magazzino dei documenti eliminati vengono stornati.
