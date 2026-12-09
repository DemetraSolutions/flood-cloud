---
id: statistiche-canali-orari
title: Dispositivi, canali e fasce orarie
order: 47
parent: statistiche
entries: [stats-devices, stats-channels, stats-channels-mix, stats-channels-delivery, stats-time-slots, stats-time-slots-hours, stats-time-slots-slots, stats-time-slots-heatmap]
---

Queste pagine rispondono a «da dove, con che cassa e a che ora si vende». Filtri, periodo, confronto ed esportazione sono spiegati nel capitolo [Statistiche](manual:statistiche).

## Vendite per dispositivo
<!-- entries: stats-devices -->

La pagina **Dispositivi** mostra quanto ha venduto ogni dispositivo (cassa, terminale) che ha registrato le vendite.

- **Venduto per dispositivo**: un grafico a barre, dal dispositivo che ha venduto di più a quello che ha venduto di meno. Ogni vendita è in un solo dispositivo, quindi le barre si sommano al venduto del periodo.
- **Punto vendita e dispositivo**: una riga per ogni coppia con le **Vendite** (con **% sul totale** e, se confronti, **Δ %**), gli importi per metodo di pagamento (**Contanti**, **Elettronico**, **Assegno**, **Buoni**, **Credito fidelity**, **Non riscosso**), l'**Importo resi** e il **Venduto**.

Il dispositivo ha il nome che aveva **al momento della vendita**: un dispositivo che hai rinominato o eliminato resta visibile con il vecchio nome. Le vendite senza dispositivo sono in «Nessun dispositivo». I metodi di pagamento sono al lordo dei resi, il venduto è al netto.

## Vendite per canale
<!-- entries: stats-channels, stats-channels-mix -->

La pagina **Canali** ha due schede: **Mix d'ordine** e **Consegne**. La prima divide il venduto secondo il modo in cui l'ordine è arrivato: **Banco**, **Tavolo**, **Prenotazione**, **Consegna a domicilio**, **Ritiro**, **Consumo sul posto**, **Altra consegna**. Ogni vendita è in un solo canale: se ha una data di consegna è un ordine da asporto o consegna, altrimenti se ha una data di prenotazione è una prenotazione, altrimenti se è fatta su un tavolo è un tavolo, altrimenti è banco.

- **Venduto per canale**: un grafico a barre, dal canale più forte al più debole.
- **Punto vendita e canale**: vendite, scontrino medio e venduto per ogni coppia. La percentuale e la variazione sono sul numero di vendite.
- **Mix dei canali d'ordine nel tempo**: un grafico in cui ogni giorno (settimana, mese, secondo la **Granularità**) vale 100% e le aree mostrano il peso di ogni canale. Serve a vedere se un canale guadagna o perde peso, indipendentemente da quanto si è venduto.

### Consegne
<!-- entries: stats-channels-delivery -->

- **Fattorini**: per ogni fattorino il numero di vendite consegnate, il venduto e lo scontrino medio. Le vendite senza un fattorino assegnato stanno in una riga a parte;
- **Tipo d'ordine per ora**: una tabella con i tipi d'ordine in riga e le ore in colonna, per vedere a che ora si concentrano consegne e ritiri.

## Vendite per fascia oraria
<!-- entries: stats-time-slots -->

La pagina **Fasce orarie** mostra in quali ore e in quali giorni si vende. Ha tre schede. Le ore sono sempre quelle **locali** del punto vendita in cui è avvenuta la vendita.

### Ore
<!-- entries: stats-time-slots-hours -->

Il **Venduto per ora**: 24 righe, una per ora a partire dall'ora di apertura del primo punto vendita, con **Vendite**, **Scontrino medio** e **Venduto**. Ogni ora somma le vendite di quell'ora in tutti i giorni del periodo.

Sotto, **Per punto vendita** mette uno accanto all'altro i grafici orari dei punti vendita (i 12 che hanno venduto di più), tutti sulla **stessa scala**: la barra più alta, il cui valore è scritto nella nota, è l'ora migliore di tutti i punti vendita mostrati. Se i punti vendita sono più di 12 la pagina ti avvisa che alcuni non sono mostrati.

### Fasce
<!-- entries: stats-time-slots-slots -->

Le **Vendite per fascia oraria**, secondo le fasce impostate per il gruppo (per esempio 12:00-15:00). Una fascia comprende le vendite fino all'ora piena indicata: 12:00-15:00 arriva alle 14:59. Le vendite che non cadono in nessuna fascia sono nella riga **Fuori fascia**. Se non ci sono fasce impostate si usano quattro fasce da sei ore.

> [!TIP]
> Fasce di durata diversa non si confrontano alla pari: una fascia di sei ore vende più di una di due. Guarda lo scontrino medio.

### Mappa di calore
<!-- entries: stats-time-slots-heatmap -->

Una griglia con i giorni della settimana (da lunedì a domenica) e le ore: più il riquadro è colorato, più in quel giorno e a quell'ora si concentra la misura scelta. Passando sul riquadro vedi giorno, ora e valore.

Con **Misura della mappa** scegli che cosa colorare: **Venduto**, **Vendite**, **Scontrino medio**, **Coperti** o **Media a coperto**.

> [!NOTE]
> Venduto, vendite e coperti sono **somme** su tutto il periodo: il riquadro del lunedì somma tutti i lunedì. Se il periodo è breve ogni giorno della settimana compare una volta sola e la pagina ti avvisa che i valori sono poco rappresentativi: scegli un periodo più lungo.
