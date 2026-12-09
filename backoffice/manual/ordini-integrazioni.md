---
id: ordini-integrazioni
title: Ordini delle integrazioni
order: 41
entries: [integration-orders]
---

La pagina **Ordini delle integrazioni** mostra gli ordini che i servizi collegati ai tuoi punti vendita (per esempio l'ordinazione al tavolo dal telefono del cliente, la consegna a domicilio o l'asporto) hanno inviato ai punti vendita. È una pagina di **sola lettura**: serve a controllare che cosa è arrivato e a che punto è, non a modificare o creare ordini. La voce è nel menu quando il tuo profilo può leggere i punti vendita e hai scelto un gruppo.

## Da dove arrivano i dati

Non li inserisci tu. Ogni ordine nasce in un servizio esterno (il **provider**) e viene consegnato al punto vendita, che lo **prende in carico** quando la cassa lo riceve. La pagina riflette lo stato di quel momento: **non si aggiorna da sola**, usa il pulsante **Aggiorna** per leggere di nuovo.

Vedi gli ordini del tuo perimetro: tutto il gruppo se amministri il gruppo (o se sei un rivenditore o l'amministratore della piattaforma con il gruppo scelto), solo i tuoi punti vendita se sei un amministratore di azienda o di punto vendita.

> [!WARNING]
> Gli ordini **già ricevuti dal punto vendita vengono rimossi dopo circa 3 giorni**. La pagina non è un archivio: un ordine vecchio può non esserci più. Una nota con questo avviso è sempre visibile sopra l'elenco.

## Leggere l'elenco

Ogni riga è un ordine, dal più recente. Le colonne sono **Data**, **Punto vendita**, **Provider**, **Riferimento**, **Tipo**, **Cliente**, **Stato** e **Totale dichiarato**. Clicca la data per aprire l'ordine. Con un clic sull'intestazione **Data** inverti l'ordine (dal più vecchio al più recente).

Lo **Stato** è scritto per esteso e ha un colore che aiuta a colpo d'occhio:

| Stato | Che cosa significa |
|---|---|
| **Nuovo** | l'ordine è arrivato ma il punto vendita non lo ha ancora preso in carico |
| **Ricevuto** | il punto vendita ha preso in carico l'ordine |
| **Annullato** | l'ordine è stato annullato (prevale sugli altri stati) |

Il **Tipo** dice se l'ordine è **Al tavolo** (indica un tavolo) oppure **Consegna/asporto**. Il **Cliente** è il solo nome: gli altri dati personali si vedono aprendo l'ordine. Se un valore non è noto la tabella mostra un trattino.

## Cercare e filtrare gli ordini

Sopra la tabella trovi i filtri. Restano nell'indirizzo della pagina: puoi copiarlo e condividerlo.

- **Azienda** (se il tuo profilo può leggere le aziende) e **Punto vendita**: restringono l'elenco. Scegliendo un'azienda il filtro dei punti vendita mostra solo i suoi.
- **Provider**: il nome del servizio che ha inviato l'ordine, scritto con lettere minuscole, cifre, trattino e trattino basso. La ricerca parte da sola dopo una breve pausa.
- **Stato**: **Nuovo**, **Ricevuto** o **Annullato**.
- **Tipo**: **Al tavolo** o **Consegna/asporto**.
- **Dal** e **Al**: il periodo in cui l'ordine è arrivato, giorni compresi. Se la data finale è prima di quella iniziale la pagina lo segnala e non carica l'elenco.

Sotto la tabella scegli quanti ordini vedere per pagina (10, 25, 50 o 100) e usa i pulsanti per andare avanti e indietro. Se nessun ordine corrisponde vedi **Nessun ordine**.

> [!NOTE]
> Se la ricerca è troppo lenta compare *Il server non ha risposto in tempo*: restringi i filtri (per esempio il periodo) e riprova.

## Il dettaglio di un ordine

Il dettaglio è diviso in sezioni:

- **Ordine**: stato, tipo, punto vendita, provider, riferimento, data di arrivo, se è **pagato in anticipo** e la nota.
- **Cliente**: nome, telefono, e-mail, indirizzo e carta fedeltà, se l'ordine li indica.
- **Consegna**: data di consegna, tavolo, tipo di consegna e corriere.
- **Righe dell'ordine**: prodotto, quantità, prezzo e **varianti** (**Aggiunta**, **Senza**, **Nota**). Se il prodotto non è più nel catalogo del gruppo leggi *Prodotto non trovato*. Se l'ordine ha più righe di quelle che si possono mostrare, la pagina dice quante ne vedi.
- **Importi**: **Lordo**, **Sconto** e **Totale dichiarato**.
- **Pagamenti**: i pagamenti registrati e il totale **Pagato**.
- **Presa in carico**: quando il punto vendita ha preso in carico l'ordine, con l'**Esito** (**Applicato**, **Scartato** o **Errore**) e il **Motivo**, se indicato.

Nome, nota, indirizzo e nomi dei prodotti sono scritti dal servizio esterno e si mostrano come semplice testo. Le date sono nel fuso del tuo browser.

### Il totale dichiarato e i suoi limiti
<!-- entries: integration-orders -->

Il **Totale dichiarato** è la somma delle righe dell'ordine (con le varianti che aggiungono o tolgono importo) meno lo sconto, **come lo dichiara l'ordine stesso**. Non è l'importo che la cassa incasserà: la cassa può ottenere una cifra diversa, per esempio per uno **sconto di listino**, per **prodotti non presenti in catalogo** o perché lo sconto viene **ricalcolato sull'intero tavolo**.

Se l'ordine è incompleto o ha valori non numerici, il totale e il lordo non sono disponibili e la pagina mostra un trattino: non viene mai inventata una cifra.

### L'ordine non è più disponibile

Quando il punto vendita ha ricevuto un ordine, dopo circa 3 giorni il sistema lo rimuove. Se apri un ordine che nel frattempo è stato rimosso, o che non rientra nei tuoi punti vendita, vedi il messaggio *L'ordine non è più disponibile*. Non è un errore: torna all'elenco e premi **Aggiorna**.
