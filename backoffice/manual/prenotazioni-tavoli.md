---
id: prenotazioni-tavoli
title: Prenotazioni tavoli
order: 41
entries: [table-reservations]
---

Le **Prenotazioni tavoli** mostrano le prenotazioni dei tavoli dei tuoi punti vendita presenti nel cloud: quando sono, per quanti coperti, in che stato sono, quali tavoli occupano e a nome di chi. È una pagina di **sola lettura**: serve a consultare, non a confermare, rifiutare o modificare una prenotazione. La voce è nel menu, subito dopo **Stato tavoli**, quando il gruppo ha il modulo **Sale e tavoli** attivo e il tuo profilo può leggere i punti vendita.

## Da dove arrivano i dati

Non li inserisci tu: la pagina si limita a mostrare le prenotazioni presenti nel cloud. La colonna **Origine** indica la provenienza di ogni prenotazione ed è una semplice etichetta: per le prenotazioni inserite a mano al punto vendita resta vuota (un trattino). Le prenotazioni arrivate dalle **API pubbliche** del gruppo (un integratore con una chiave API) hanno in più il badge **API pubbliche**.

> [!NOTE]
> La pagina **non si aggiorna da sola**. Usa il pulsante **Aggiorna** per leggere di nuovo l'elenco e i totali.

Vedi le prenotazioni del tuo perimetro: tutto il gruppo se amministri il gruppo (o se sei un rivenditore o l'amministratore della piattaforma con il gruppo scelto), solo i tuoi punti vendita se sei un amministratore di azienda o di punto vendita.

## Leggere l'elenco delle prenotazioni

Aprendo la pagina vedi le prenotazioni di **oggi**. Per cambiare giorno usa **Dal giorno** e **Al giorno**: puoi indicare un solo giorno (le due date uguali), un periodo, oppure lasciare vuota una delle due per non avere un limite da quel lato. La data finale non può precedere quella iniziale: in quel caso la pagina te lo dice e non mostra l'elenco. I giorni sono quelli del tuo browser.

> [!TIP]
> Se cancelli entrambe le date la pagina torna a mostrare **oggi**. Per vedere tutte le prenotazioni di un periodo lungo lascia vuota solo una delle due date.

Puoi restringere l'elenco anche per **azienda** (se il tuo profilo può leggere le aziende), **punto vendita**, **stato** e **canale**: scegliendo **API pubbliche** vedi solo le prenotazioni arrivate dalle API pubbliche, sia nell'elenco sia nel riepilogo. Le date e i filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. L'elenco si può ordinare per **data e ora** (di default le più recenti per prime) e per **coperti** con un clic sull'intestazione.

Sopra la tabella trovi il **riepilogo** delle prenotazioni che stai filtrando: il **numero** di prenotazioni e i **coperti** prenotati.

Ogni riga mostra:

- **Origine**: il servizio da cui arriva la prenotazione;
- **Punto vendita**;
- **Data e ora**: cliccala per aprire il dettaglio;
- **Coperti**;
- **Stato**: scritto per esteso, con un colore che aiuta a colpo d'occhio (la parola è la cosa che conta). Per una prenotazione delle API pubbliche sotto lo stato leggi anche **Consegnata al negozio** oppure **Non ancora consegnata**: dice se il server del punto vendita ha confermato di averla ricevuta;
- **Tavoli**: i nomi dei tavoli assegnati, oppure un trattino se non ce n'è nessuno;
- **Nome** e **Telefono** del cliente;
- **Note**: se sono lunghe, l'elenco ne mostra solo l'inizio; il testo intero è nel dettaglio.

## Gli stati

Gli stati possibili sono **Confermata**, **Da confermare**, **Rifiutata**, **Arrivato**, **Non arrivato**, **Eliminata**, **Terminata**, **In attesa della carta**, **Tavolo pronto**, **In coda** e **In lista d'attesa**. Filtrando per **Rifiutata** trovi anche le prenotazioni registrate con lo stato *refused*. Se una prenotazione ha uno stato che il backoffice non conosce, la riga lo mostra così com'è.

## Il dettaglio di una prenotazione

Il dettaglio mostra data e ora, durata, coperti, stato, origine, punto vendita, i **tavoli** con la loro sala, il **cliente** (nome, cognome, telefono, email), le **note**, le **preferenze**, il **riferimento** della prenotazione, se è stata **ricevuta dal punto vendita** e quando è stata creata e aggiornata. Per una prenotazione delle API pubbliche il dettaglio aggiunge il **canale** (**API pubbliche**), la **consegna al punto vendita** e, se è stata annullata, **chi l'ha annullata** (l'integratore o il punto vendita). Le **preferenze** di queste prenotazioni sono mostrate con il loro nome; quelle spente non compaiono.

- L'orario è nel fuso del punto vendita quando la pagina lo conosce; altrimenti è nel fuso del tuo browser, e la pagina lo dice.
- Se la prenotazione è legata a un cliente e il tuo profilo può leggere i contatti, trovi il collegamento alla **scheda del contatto**.
- Nomi, note e preferenze sono testi inseriti da altri: si mostrano come semplice testo.
- Se la prenotazione non esiste, o non rientra tra quelle che puoi vedere, la pagina mostra *Prenotazione non trovata*.

## Lo storico può essere parziale

Le prenotazioni più vecchie possono non essere più presenti nel cloud: un giorno passato può quindi mostrarne meno del previsto.

## Quando la pagina non si vede

La voce **Prenotazioni tavoli** compare solo se il gruppo ha la funzione **Sale e tavoli** attiva (si attiva dalle impostazioni del gruppo) e il tuo profilo può leggere i punti vendita. Se la funzione viene spenta, la pagina risponde che la funzione non è attiva.
