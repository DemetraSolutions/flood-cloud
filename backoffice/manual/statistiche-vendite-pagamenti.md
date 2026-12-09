---
id: statistiche-vendite-pagamenti
title: Dashboard, vendite e pagamenti
order: 46
parent: statistiche
entries: [stats-dashboard, stats-dashboard-today, stats-dashboard-yesterday, stats-sales, stats-sales-places, stats-sales-daily, stats-sales-types, stats-sales-payments, stats-sales-discounts, stats-sales-seasonality, stats-sales-rooms, stats-payments, stats-payments-methods, stats-payments-invoices, stats-payments-terminals, stats-payments-unpaid, stats-payments-documents]
---

In questo capitolo trovi le pagine che rispondono a «quanto ho venduto e come mi hanno pagato». Filtri, periodo, confronto ed esportazione sono spiegati nel capitolo [Statistiche](manual:statistiche).

## La Dashboard
<!-- entries: stats-dashboard -->

La **Dashboard** è il quadro rapido: in una sola pagina vedi come sta andando un periodo. In alto scegli il periodo con le schede: **Oggi**, **Ieri**, **Settimana**, il mese in corso, il mese precedente e l'**Anno** in corso. Se non scegli nulla si apre sul mese in corso.

Qui il periodo si sceglie con le schede, quindi nella barra dei filtri resta solo la scelta dei **Punti vendita**. Il confronto è sempre con il periodo precedente: ieri con lo stesso giorno della settimana prima, la settimana con la settimana prima, il mese con lo stesso tratto del mese prima, l'anno con le stesse date dell'anno prima. Le cifre grandi e il grafico per ora della scheda **Oggi** sono l'eccezione: si confrontano con una giornata tipica, come spiegato in [La scheda Oggi](manual:statistiche-vendite-pagamenti#la-scheda-oggi).

### Le cifre grandi
<!-- entries: stats-dashboard -->

Sono due gruppi di tre cifre, ciascuna con la variazione in percentuale, in piccolo il valore del periodo di riferimento e sotto un **mini-grafico** con l'andamento del periodo (per ora nelle schede **Oggi** e **Ieri**, per giorno nelle schede della settimana e dei mesi, per mese nella scheda dell'anno; la linea tratteggiata è il riferimento):

- **Vendite**: il **Venduto**, il numero di **Vendite** (scontrini, fatture e addebiti) e lo **Scontrino medio**;
- **Coperti**: il **Venduto con coperto**, i **Coperti** e la **Media a coperto**, solo dove i coperti sono registrati. Il banco e l'asporto di solito non hanno coperti, quindi il venduto con coperto è minore del venduto totale.

### I grafici e le tabelle
<!-- entries: stats-dashboard -->

- **Venduto per tipo documento**: quanto è venduto con scontrino, fattura o addebito;
- **Venduto per ora**: una linea con il venduto di ogni ora. Compare solo nelle schede **Oggi**, **Ieri** e **Settimana**: per periodi più lunghi le ore si mescolerebbero e direbbero poco;
- **Venduto per punto vendita**: quanto pesa ciascun punto vendita sul totale;
- **Punto vendita e tipo documento**: per ogni coppia, quante vendite e quanto venduto. La percentuale e la variazione di questa tabella sono sul **numero di vendite**, non sul venduto.

### La scheda Oggi
<!-- entries: stats-dashboard, stats-dashboard-today -->

Nella scheda **Oggi** la giornata è ancora in corso, quindi le cifre grandi e il grafico **Venduto per ora** non si confrontano con un solo giorno ma con una **giornata tipica**: la media dello stesso giorno della settimana delle **ultime 4 settimane**, ognuno letto **fino alla stessa ora di adesso**. Sotto ogni cifra leggi, per esempio, *Media delle ultime 4 settimane fino alle 15:42*. Ogni punto vendita conta con il proprio orario di inizio giornata.

- Se in una di quelle 4 giornate un punto vendita non ha venduto nulla (per esempio era chiuso), quella giornata non entra nella sua media; la dicitura dice allora *su 3 giorni*, *su 2 giorni* e così via.
- Un punto vendita nuovo, senza giornate precedenti, conta nelle cifre di oggi ma non nella media: se nessun punto vendita ha storico leggi *Nessuno storico per il confronto*.
- **Fine giornata stimata** è quanto venderesti se il resto della giornata andasse come di solito: il venduto finora più quanto, in media, si è venduto dopo quest'ora in quelle 4 giornate.

> [!TIP]
> La stima di fine giornata è un ordine di grandezza, non una previsione: non conosce festività, eventi, meteo o prenotazioni. All'inizio della giornata pesa soprattutto la media, verso sera soprattutto il venduto vero.

Le tabelle della scheda **Oggi** (per tipo documento e per punto vendita) restano confrontate con lo stesso giorno della settimana prima, fino allo stesso orario.

## Le Vendite
<!-- entries: stats-sales -->

La pagina **Vendite** ha sette schede. Ogni scheda ha il pulsante **i** (**Come leggere**) con la guida di ogni tabella o grafico.

### Punti vendita
<!-- entries: stats-sales-places -->

Mette a confronto i punti vendita: **Vendite**, **Scontrino medio**, **Venduto** (con la sua **% sul totale** e, se confronti, la **Δ %**), i resi e le vendite annullate, con il numero e l'importo. Sotto trovi le **Note di credito per punto vendita**.

Due riquadri aiutano a leggere le differenze tra i punti vendita:

- **Dispersione dei punti vendita** (con almeno due punti vendita): un punto per punto vendita, messo in base al numero di vendite e allo scontrino medio, con le linee delle **mediane**. Distingui a colpo d'occhio chi fa molte vendite piccole da chi ne fa poche e grandi. Non è una classifica: locali diversi lavorano in modo diverso;
- **Articoli per scontrino**: la quantità venduta divisa per il numero di vendite, in totale e per punto vendita. I prodotti venduti a peso contano con la loro quantità.

### Giornaliero
<!-- entries: stats-sales-daily -->

Il **Venduto per giorno**: un grafico a linea con la media mobile a 7 giorni e, se confronti, la linea del periodo di confronto, più la tabella giorno per giorno. Con la **Granularità** puoi raggruppare per settimana o per mese.

Per periodi di almeno quattro settimane compare anche il **Calendario del venduto**: un riquadro per giorno, una colonna per settimana. Più il colore è intenso, più il giorno ha venduto; i giorni senza vendite valgono zero.

Quando guardi i dati per giorno trovi anche:

- **Giorno medio della settimana**: per ogni giorno, dal lunedì alla domenica, quanti giorni del periodo hanno avuto vendite e quanto hanno venduto in media. I giorni senza vendite (le chiusure) non entrano nella media;
- **Giorni anomali**: i giorni il cui venduto si scosta di oltre il **30%** dalla media dello stesso giorno della settimana, quando nel periodo ci sono almeno **4** giorni di quel tipo con vendite. Per ognuno vedi il venduto, il valore atteso e lo scostamento. Se non ce ne sono leggi *Nessun giorno anomalo nel periodo*.

> [!TIP]
> Un giorno anomalo è un invito a guardare, non una spiegazione: può essere una festa, un evento, il maltempo o un errore di cassa. Scegli un periodo di almeno un mese, altrimenti i giorni dello stesso tipo sono troppo pochi.

### Tipo documento
<!-- entries: stats-sales-types -->

Divide le vendite per il documento con cui sono state chiuse (**Scontrino**, **Fattura**, **Addebito**, **Altro**). Sotto, la tabella **Non inclusi nel venduto** raccoglie le voci che non fanno parte del venduto: le note di credito, le fatture differite TD24, i resi e le vendite annullate, con numero e importo. Non vanno sommate al venduto. In fondo, **Punto vendita e tipo documento**. Il riquadro **Tipi documento nel tempo** mostra come cambia nel periodo il peso di ogni tipo di documento sul venduto.

### Tipi di pagamento
<!-- entries: stats-sales-payments -->

Mostra come sono stati pagati gli incassi: i **Metodi di pagamento** (contanti, elettronico, assegno, buoni, credito fidelity, non riscosso), i **Canali di pagamento** e la tabella **Punto vendita e canale di pagamento**. Una vendita pagata con due metodi conta in entrambi.

### Sconti
<!-- entries: stats-sales-discounts -->

Quanto hai scontato e chi lo fa:

- **Sconti e maggiorazioni**: le cifre del periodo (vendite scontate, sconto medio, sconti totali, maggiorazioni);
- **Forme di sconto**: lo stesso totale diviso in sconto sul totale dello scontrino, sconto di riga e righe sconto;
- **Sconti per punto vendita**, con il tasso di sconto;
- **Sconti per operatore**: operatore per operatore e punto vendita per punto vendita.

> [!NOTE]
> Il **tasso di sconto** misura quanto si sconta rispetto al venduto: per valutare chi sconta di più confronta i tassi, non gli importi, perché un punto vendita grande sconta più di uno piccolo anche con lo stesso comportamento.

### Stagionalità
<!-- entries: stats-sales-seasonality -->

Il venduto **mese per mese degli ultimi 12 mesi**, con accanto lo stesso mese dell'anno prima e la variazione in percentuale, più la riga dei totali. Qui il periodo dei filtri non conta: puoi scegliere solo i **Punti vendita**.

Il mese in corso è segnato come **in corso**: l'anno prima è letto fino allo stesso giorno e alla stessa ora, per confrontare alla pari. Se l'anno prima non ci sono dati, la variazione non compare.

> [!NOTE]
> Il confronto è per mese di calendario: non tiene conto di quanti fine settimana ha il mese né delle feste che cambiano data, come la Pasqua.

### Sale e coperti
<!-- entries: stats-sales-rooms -->

Per i locali con i tavoli:

- **Venduto e coperti per sala**: venduto, vendite, scontrino medio, coperti, venduto con coperto e media a coperto di ogni sala. Le vendite senza tavolo (banco, asporto) non hanno una sala e stanno in una riga a parte;
- **Coperti per fascia oraria**: coperti, venduto con coperto e media a coperto nelle fasce orarie configurate (per esempio pranzo e cena);
- **Sala e fascia oraria**: gli stessi coperti per ogni coppia di sala e fascia.

## I Pagamenti
<!-- entries: stats-payments -->

La pagina **Pagamenti** ha cinque schede.

### Metodi di pagamento
<!-- entries: stats-payments-methods -->

Come ti hanno pagato:

- **Metodi di pagamento** e **Canali di pagamento**: quanto è stato incassato con ciascuno;
- **Metodi di pagamento per tipo documento**: i metodi nelle righe e i tipi di documento nelle colonne;
- la **Quota dei metodi di pagamento nel tempo** e la **Quota dei canali di pagamento nel tempo**: grafici in cui ogni giorno (settimana, mese) vale 100% e le aree mostrano il peso di ciascuna voce;
- **Punto vendita e canale di pagamento**;
- **Pagamenti specifici** e **Punto vendita e pagamento specifico**: i pagamenti con un nome registrato sulle vendite, come un circuito di buoni o un'app di pagamento.

I metodi di pagamento sono gli importi incassati al momento della vendita, **al lordo dei resi**; il venduto è invece al netto.

### Fatture
<!-- entries: stats-payments-invoices -->

Come sono pagate le **fatture elettroniche**, secondo le modalità scritte nella fattura: **Fatture per modalità di pagamento**, **Fatture per tipo** e le tabelle che incrociano punto vendita, tipo di fattura e modalità. Si leggono le fatture emesse nel periodo per la data della fattura; le note di credito non sono incluse. Le fatture senza dati di pagamento figurano come «Non indicata» con il totale del documento.

### Terminali POS
<!-- entries: stats-payments-terminals -->

Quanto è stato incassato in elettronico su ogni terminale POS e, nella tabella **Punto vendita e terminale POS**, vendite, importo elettronico e importo medio per coppia.

Il **Simulatore delle commissioni POS** stima quanto costano gli incassi elettronici: scrivi la **Commissione %** (da 0 a 10, anche con i decimali) e per ogni terminale leggi il transato elettronico, la commissione stimata e il netto stimato, con i totali.

> [!NOTE]
> È una stima: la percentuale che scrivi **non viene salvata** e resta solo sul tuo schermo. Le commissioni vere dipendono dal contratto, dal circuito della carta e dalle soglie.

### Non pagato e anomalie
<!-- entries: stats-payments-unpaid -->

Due gruppi di tabelle, ognuno **nel tempo**, **per punto vendita** e **per operatore**:

- **Non pagato**: l'importo non riscosso registrato sulle vendite e la sua quota sul venduto. Non dice se e quando è stato incassato in seguito;
- **Anomalie di pagamento**: le vendite in cui i pagamenti registrati non corrispondono al totale, con la quota sul numero di vendite.

### Note di credito e differite
<!-- entries: stats-payments-documents -->

Le **note di credito** e le **fatture differite** del periodo, nel tempo e per punto vendita, con il numero e l'importo. Non fanno parte del venduto: non vanno sommate alle vendite.
