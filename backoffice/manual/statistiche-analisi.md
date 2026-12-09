---
id: statistiche-analisi
title: Report avanzato, confronto e tabacchi
order: 49
parent: statistiche
entries: [stats-advanced, stats-compare, stats-tgm, stats-tgm-categories, stats-tgm-products, stats-tgm-wins, stats-tgm-trend]
---

Le pagine di analisi più approfondite. Filtri, periodo, confronto ed esportazione sono spiegati nel capitolo [Statistiche](manual:statistiche).

## Il Report avanzato
<!-- entries: stats-advanced -->

Il **Report avanzato** è il resoconto completo delle vendite: ripete lo stesso elenco fisso di voci per il totale, per ogni azienda, per ogni punto vendita e, se vuoi, per ogni giorno. Serve quando devi cercare da dove nasce un numero, o consegnare tutte le cifre a un commercialista.

### Come è fatto
<!-- entries: stats-advanced -->

Il report è una serie di blocchi che si aprono con un clic:

- **Totale**: tutto il periodo e tutti i punti vendita dei filtri, già aperto;
- **Per azienda**: un blocco per ogni azienda;
- **Per punto vendita**: un blocco per ogni punto vendita, anche senza vendite;
- **Per giorno**: dentro ogni punto vendita, un blocco per ogni giorno contabile, se accendi il dettaglio per giorno.

Parti dal **Totale** e scendi nell'azienda, nel punto vendita e nel giorno per trovare dove nasce un numero: tutti i livelli vengono dalle stesse somme, quindi i punti vendita sommano all'azienda e le aziende al totale.

Ogni blocco contiene schede con una tabella **Voce** e **Valore**, ciascuna con il pulsante **i** (**Come leggere**) e il suo **Esporta CSV**. Le voci sono: **Venduto**, **Venduto, non riscosso e incassato**, **Coperti**, **Mance e servizio**, **Sconti e maggiorazioni**, **Resi**, **Annullate**, **Imponibile e imposta delle vendite**, **Imponibile e IVA per aliquota**, **Tipi di documento**, **Metodi di pagamento**, **Canali di pagamento**, **Canali**, **Sale**, gli **Operatori** (per incasso, per invio, per tavolo, per consegna), **Dispositivi**, **Cibo e bevande**, **Note di credito** e **Fatture differite (TD24)**.

> [!NOTE]
> L'**Incassato** è il **Venduto** meno il **Non riscosso**. Resi e annullate sono a parte: non sono né sommati né sottratti.

### Limitare il report
<!-- entries: stats-advanced -->

Sopra il report puoi restringere i dati:

- **Operatori**: solo le vendite prese dagli operatori che spunti (**Tutti gli operatori** per toglierli);
- **Clienti**: scrivi almeno 3 caratteri nel campo **Cerca un cliente (almeno 3 caratteri)** e scegli un cliente dall'elenco; puoi sceglierne al massimo 50 (poi compare *Hai selezionato il massimo di 50 clienti.*). Per toglierne uno premi **Rimuovi** accanto al suo nome;
- **Cosa includere**: **Dettaglio per giorno**, **Categorie**, **Prodotti**, **Log delle sale**. Sono spenti di partenza.

Alcune regole da conoscere:

- con operatori o clienti scelti, le **Note di credito** e le **Fatture differite** non compaiono: un documento non ha né operatore né cliente. La pagina te lo dice con un avviso;
- con dei clienti scelti i **Log delle sale** non si possono includere (*I log non si filtrano per cliente.*);
- i **Log delle sale** coprono circa gli ultimi 30 giorni: se il periodo comincia prima, è coperto solo in parte e la pagina lo avvisa;
- il **Dettaglio per giorno** si vede nella pagina per periodi fino a 62 giorni; per periodi più lunghi la pagina ti avvisa che è disponibile solo nell'esportazione;
- **Categorie** e **Prodotti** compaiono dentro ogni punto vendita.

### Esportare il report
<!-- entries: stats-advanced -->

Con **Esporta** scegli **CSV**, **Excel (XLSX)**, **PDF** o **Stampa**. CSV ed Excel contengono tutte le cifre in un elenco lungo; il PDF una sezione per punto vendita. L'esportazione contiene il dettaglio per giorno, se acceso, qualunque sia la lunghezza del periodo (il PDF no).

## Il Confronto
<!-- entries: stats-compare -->

La pagina **Confronto** mette uno accanto all'altro due perimetri liberi, **Perimetro A** e **Perimetro B**. Ognuno ha il suo **Periodo**, i suoi **Punti vendita** e i suoi **Operatori**: per esempio questo mese contro il mese scorso, oppure un punto vendita contro un altro nello stesso periodo. È diversa dal campo **Confronta con** delle altre pagine, che confronta un periodo con quello subito prima.

### Impostare i due perimetri
<!-- entries: stats-compare -->

1. In **Perimetro A** scegli il **Periodo** (anche **Personalizzato**, con **Dal** e **Al**), i **Punti vendita** e, se serve, gli **Operatori**.
2. Fai lo stesso in **Perimetro B**.
3. La pagina si aggiorna da sola. Se non scegli punti vendita o operatori si intendono tutti quelli che puoi vedere.

Se un perimetro personalizzato è incompleto o troppo lungo (massimo 366 giorni) vedi l'avviso in rosso e il confronto non parte finché non lo correggi. Di partenza A è il **Mese precedente** e B è **Questo mese**: il mese in corso conta solo i giorni trascorsi, quindi B parte quasi sempre più basso.

### Leggere il confronto
<!-- entries: stats-compare -->

- **Totali**: una riga per voce (**Venduto**, **Vendite**, **Scontrino medio**, **Coperti**, **Importo resi**, **Sconti**) con il valore di **A**, di **B**, la **Differenza (B − A)** e la **Variazione %**. Per resi e sconti salire è un peggioramento, quindi il colore è invertito;
- **Dal venduto di A al venduto di B**: un grafico a cascata che divide la differenza in due parti, l'**Effetto numero di scontrini** (sono arrivate più o meno vendite) e l'**Effetto scontrino medio** (ogni vendita vale più o meno). Possono avere segno opposto;
- **Venduto per giorno**: i giorni dei due periodi uno sopra l'altro, **allineati per numero**: il giorno 1 è il primo di ciascun periodo, qualunque sia la data, quindi lo stesso numero può cadere in giorni della settimana diversi;
- **Prodotti**, **Categorie**, **Reparti**: i primi 10 di A con B accanto, e quelli entrati tra i primi 10 di B che non erano nei primi 10 di A;
- le tabelle **Per azienda**, **Per punto vendita** e **Per operatore**, con le differenze e un grafico a cascata per punto vendita e per categoria.

Una variazione «–» vuol dire che in A non c'era venduto; una riga con A a 0 è nuova in B.

> [!TIP]
> Se i due periodi hanno una durata diversa, o B comprende il giorno in corso, guarda lo **scontrino medio** più che i totali: i totali non sono alla pari.

Il pulsante **Esporta** e l'**Esporta CSV** di ogni scheda funzionano come nelle altre pagine.

## Tabacchi, giochi e monopolio
<!-- entries: stats-tgm -->

La pagina **Tabacchi, giochi e monopolio** raccoglie le vendite dei prodotti di queste categorie. Ha quattro schede. Contano le righe dei prodotti di tabacchi, giochi e monopolio e quelle delle loro categorie, con sconti, resi e conti divisi calcolati come nelle altre pagine. Sono mostrate solo le marginalità, nessun aggio.

### Categorie
<!-- entries: stats-tgm-categories -->

**Vendite per tipo di prodotto** (**Tabacchi**, **Giochi**, **Monopolio** ed eventuali altri) con quantità, venduto, netto e margini, e la tabella ad albero delle **Categorie**. Il nome di una categoria apre la scheda **Prodotti** limitata a quella categoria. Non sommare una categoria con le sue sottocategorie: sono già dentro.

### Prodotti
<!-- entries: stats-tgm-products -->

I **Primi 10 prodotti per quantità**, i **Primi 10 prodotti per venduto** e la tabella **Prodotti**, con margini e marginalità. Con il campo **Categoria** limiti l'elenco a una categoria e alle sue sottocategorie.

### Giochi e vincite
<!-- entries: stats-tgm-wins -->

**Giochi, vincite e saldo**: per ogni gioco il **Venduto**, le **Vincite (n)**, l'**Importo vincite** e il **Saldo** (il venduto meno le vincite pagate), con il **Totale**. Una vincita va nel giorno in cui è stata **pagata**. La riga *Vincita senza gioco* raccoglie le vincite senza un gioco indicato. Se le righe dei prodotti sono troppe, alcuni giochi possono mancare dall'elenco ma i totali restano completi.

### Andamento
<!-- entries: stats-tgm-trend -->

Come vanno nel tempo i tre settori: i **Totali del periodo** (**Venduto giochi**, **Vincite pagate**, **Saldo del periodo**), il **Venduto per tipologia** (**Tabacchi**, **Giochi**, **Monopoli**, **Altro**) e il **Venduto, vincite e saldo dei giochi** a linee. Ogni punto è un giorno, una settimana o un mese secondo la **Granularità**. Se le righe sono troppe compare un avviso: il periodo può essere incompleto.
