---
id: statistiche
title: Statistiche
order: 45
entries: [stats-dashboard, stats-sales, stats-payments, stats-devices, stats-channels, stats-time-slots, stats-categories, stats-operators, stats-customers, stats-advanced, stats-compare, stats-dashboard-today, stats-dashboard-yesterday, stats-sales-places, stats-sales-daily, stats-sales-types, stats-sales-payments, stats-sales-discounts, stats-sales-seasonality, stats-sales-rooms, stats-payments-methods, stats-payments-invoices, stats-payments-terminals, stats-time-slots-hours, stats-time-slots-slots, stats-time-slots-heatmap, stats-categories-categories, stats-categories-products, stats-categories-abc, stats-categories-margins, stats-categories-growth, stats-categories-kind, stats-categories-departments, stats-operators-takings, stats-operators-sent, stats-operators-sentProducts, stats-operators-sentCategories, stats-operators-tips, stats-operators-attention, stats-customers-customers, stats-customers-places, stats-tgm, stats-tgm-categories, stats-tgm-products, stats-tgm-wins, stats-tgm-trend]
---

Le **Statistiche** raccontano come stanno andando le vendite dei tuoi punti vendita: quanto hai venduto, come ti hanno pagato, a che ora, con quali prodotti, per mano di chi. Sono pagine di **sola lettura**: non modificano nessun dato, servono per guardare, confrontare ed esportare.

Questo capitolo spiega ciò che hanno in comune tutte le pagine: i filtri, il periodo, il confronto, l'esportazione e il modo di leggere i numeri. Le pagine una per una sono nei capitoli che seguono. Vedi i dati dei punti vendita che il tuo profilo può vedere.

## Dove si trovano le pagine delle statistiche
<!-- entries: stats-dashboard, stats-sales, stats-payments, stats-devices, stats-channels, stats-time-slots, stats-categories, stats-operators, stats-customers, stats-advanced, stats-compare -->

Nel menu, sotto **Statistiche**, trovi una voce per ogni pagina:

| Pagina | Che cosa ti dice |
|---|---|
| [Dashboard](entry:stats-dashboard) | il quadro rapido: venduto, vendite, scontrino medio e coperti per periodo |
| [Vendite](entry:stats-sales) | venduto per punto vendita, per giorno, per tipo di documento, per pagamento, sconti |
| [Pagamenti](entry:stats-payments) | metodi di pagamento, pagamento delle fatture, terminali POS |
| [Dispositivi](entry:stats-devices) | quanto vende ogni dispositivo |
| [Canali](entry:stats-channels) | da quale canale arrivano gli ordini: banco, tavolo, consegna… |
| [Fasce orarie](entry:stats-time-slots) | a che ora e in che giorno si vende |
| [Categorie e prodotti](entry:stats-categories) | categorie, prodotti, ABC, margini, crescita e calo |
| [Operatori](entry:stats-operators) | incassi, prodotti inviati, mance e anomalie per operatore |
| [Clienti](entry:stats-customers) | quanto compra ogni cliente |
| [Report avanzato](entry:stats-advanced) | il resoconto completo, con tutte le cifre per azienda, punto vendita e giorno |
| [Confronto](entry:stats-compare) | due periodi o due insiemi di punti vendita, uno accanto all'altro |

I filtri che scegli (periodo, orari, punti vendita, confronto) ti seguono quando passi da una pagina all'altra delle statistiche, così non devi rimpostarli.

## Scegliere il periodo

La barra dei filtri in alto, uguale in quasi tutte le pagine, ha il campo **Periodo**:

- **Oggi**, **Ieri**, **Questa settimana**, **Settimana scorsa**, **Questo mese**, **Mese precedente**, **Quest'anno**;
- **Personalizzato**: compaiono i campi **Dal** e **Al** per scegliere i giorni (estremi compresi).

Se non scegli nulla, la pagina parte da **Questo mese**.

Con **Dalle ore** e **Alle ore** puoi restringere ogni giorno a una fascia oraria, per esempio solo il pranzo. L'ora finale include il suo minuto.

Sotto la barra una riga ti dice i giorni che sono stati davvero letti (per esempio «Dal 1/12 al 4/12» oppure «Il 3/12»): è utile per i periodi con nome, come **Questa settimana**, perché ogni punto vendita calcola il periodo da solo.

> [!NOTE]
> Le statistiche non seguono il giorno di calendario ma il **giorno contabile**: la giornata di lavoro del punto vendita, che comincia all'ora di apertura. Un locale che apre alle 06:00 mette una vendita delle 02:30 di sabato nella giornata di venerdì.

> [!WARNING]
> Un periodo personalizzato può durare al massimo **366 giorni**. Se i giorni sono incompleti, in ordine sbagliato o troppo lunghi la barra lo scrive in rosso e la pagina non carica finché non li correggi: *Indica il primo e l'ultimo giorno del periodo*, *Il primo giorno deve venire prima dell'ultimo*, *Il periodo può durare al massimo 366 giorni*, *Le ore devono essere nel formato ore e minuti*.

Una settimana, un mese o un anno non ancora finiti contano solo i giorni trascorsi. Il giorno in corso è **parziale**: sulla pagina compare l'avviso *Periodo parziale: il giorno in corso è letto fino alle…* e la cifra continua a crescere fino a fine giornata.

## Scegliere i punti vendita

Il campo **Punti vendita** mostra «Tutti i punti vendita» oppure quanti ne hai scelti. Aprilo e spunta uno o più punti vendita; per tornare a tutti scegli **Tutti i punti vendita**.

Se l'elenco non si carica vedi *Impossibile caricare i punti vendita.*: premi **Riprova**.

## Confrontare con un altro periodo

Quasi tutte le pagine hanno il campo **Confronta con**:

- **Periodo precedente**: il periodo subito prima, della stessa lunghezza (per esempio, per **Oggi** lo stesso giorno della settimana prima);
- **Anno precedente**: le stesse date dell'anno prima;
- **Nessuno**: nessun confronto.

Se non scegli nulla il confronto è con il **Periodo precedente**. Con il confronto acceso le tabelle mostrano la colonna **Δ %** (la variazione in percentuale), i grafici a linea mostrano una linea tratteggiata del periodo di confronto e le cifre grandi riportano sotto il valore del periodo di riferimento.

Come si legge la variazione:

- una freccia in su con il colore positivo vuol dire che il valore è salito; per le voci in cui salire è un peggioramento (resi, sconti) i colori sono invertiti, ma la freccia indica sempre la direzione;
- **nuovo** significa che quella riga nel periodo di riferimento non c'era;
- **n.d.** significa che il confronto non si può calcolare, per esempio perché le righe del riferimento erano troppe per essere lette tutte;
- se il valore di riferimento è zero non c'è percentuale.

Alcune viste non si confrontano con un altro periodo: in quelle il campo **Confronta con** non compare.

Se vuoi confrontare due periodi qualsiasi, o due gruppi di punti vendita, usa la pagina [Confronto](entry:stats-compare).

## Cambiare la granularità dei grafici nel tempo

I grafici che mostrano l'andamento nel tempo hanno un campo **Granularità**: **Automatica**, **Giorno**, **Settimana** o **Mese**. Con **Automatica** si va per giorno fino a 62 giorni e per settimana oltre. Cambiare granularità raggruppa gli stessi dati in modo diverso, non li cambia.

## Come leggere una tabella o un grafico

Ogni scheda ha un pulsante **i** (**Come leggere**) con la spiegazione di quella tabella o di quel grafico: che cosa mostra, come si calcola, come si legge e che cosa non conviene dedurne. È un pannello che si apre accanto alla scheda; in fondo ci sono le **Voci collegate**, cioè le spiegazioni dei termini usati (per esempio *Giorno contabile*, *Venduto*, *Scontrino medio*).

Alcune regole valgono ovunque:

- il **venduto** è quanto hai venduto, **IVA inclusa**, dopo gli sconti e al netto dei resi; non comprende le vendite annullate, le note di credito e le fatture differite, che le pagine mostrano a parte;
- lo **scontrino medio** è il venduto diviso per il numero di vendite, calcolato sui totali;
- gli importi sono arrotondati a due decimali, ma i totali sono calcolati sui valori esatti: possono differire di un centesimo dalla somma delle righe;
- la riga **Altri** raccoglie le righe oltre il limite della risposta; se vedi l'avviso *Le righe oltre il limite della risposta sono sommate in «Altri»* i dettagli sono stati raggruppati, ma i totali sono completi;
- sotto ogni grafico, **Mostra la tabella dei dati** apre i numeri del grafico in forma di tabella.

## Esportare e stampare

In alto nella pagina c'è il pulsante **Esporta**. Apre un menu con:

- **CSV**;
- **Excel (XLSX)**;
- **PDF**;
- **Stampa**.

Il file contiene gli stessi dati che stai guardando, con gli stessi filtri, ed è salvato dal browser. Il pulsante resta spento finché la pagina non ha caricato i dati.

Ogni scheda ha anche il suo pulsante **Esporta CSV**, che salva solo i dati di quella tabella o di quel grafico. Lo trovi anche sulle schede con una matrice o un calcolo proprio (per esempio *Categorie per fascia oraria*, *Prodotti fermi*, *Prodotti venduti insieme*, *Stagionalità*): quando una scheda ha due tabelle, il file le contiene entrambe. Il pulsante compare solo quando la scheda ha dati da mostrare.

Mentre il file si prepara compare una barra di avanzamento (*Elaborazione: blocco … di …*) con il pulsante **Annulla**: se annulli, nessun file viene salvato. Si esporta un file alla volta. Se qualcosa va storto compare un avviso con il motivo; riprova.

> [!NOTE]
> Con **Stampa** si apre la stampa del browser: i controlli (filtri, pulsanti) non vengono stampati.

## Quando il calcolo è lungo

Per periodi ampi o per molti punti vendita le statistiche possono impiegare del tempo. Vedi **Calcolo in corso** con il tempo trascorso, una barra di avanzamento (*Elaborazione: blocco … di …*) e, per i periodi molto lunghi, l'avviso *Periodo ampio: il calcolo può richiedere fino a qualche minuto*.

- Per fermare il calcolo premi **Annulla**: compare *Elaborazione annullata. Riprova quando vuoi.* e il pulsante **Riprova**.
- Per ottenere i risultati più in fretta restringi il periodo o scegli meno punti vendita.

## Messaggi di errore e come risolverli

| Messaggio | Che cosa fare |
|---|---|
| *Il periodo o i filtri non sono validi: controllali e riprova.* | Controlla le date, le ore e i punti vendita scelti. |
| *Il periodo scelto è troppo ampio per essere calcolato: riduci il periodo.* | Scegli un periodo più breve o meno punti vendita. |
| *Il servizio è occupato: riprova tra qualche istante.* | Aspetta qualche secondo e premi **Riprova**. |
| *Il calcolo ha richiesto troppo tempo: riduci il periodo o riprova.* | Restringi il periodo e riprova. |
| *Le statistiche non sono al momento disponibili. Riprova più tardi.* | Il servizio non risponde: riprova fra un po'. |
| *Il servizio delle statistiche ha dato una risposta inattesa. Riprova più tardi.* | Riprova più tardi; se continua, segnalalo al supporto indicando il codice della richiesta che compare nel messaggio. |

Una scheda che non ha dati nel periodo scelto mostra *Nessun dato* o *Nessun elemento*: non è un errore, vuol dire che nel periodo e nei punti vendita scelti non c'è nulla da contare.
