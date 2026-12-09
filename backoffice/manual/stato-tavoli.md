---
id: stato-tavoli
title: Stato tavoli
order: 40
entries: [table-states, table-states-clear]
---

Lo **Stato tavoli** mostra i conti aperti dei tavoli dei tuoi punti vendita: quali tavoli sono occupati, quanti coperti hanno, a che punto è il conto e quanto c'è da incassare. È una pagina di **sola lettura**: serve a controllare, non a modificare i conti. La voce è nel menu quando il gruppo ha il modulo **Sale e tavoli** attivo e il tuo profilo può leggere i punti vendita.

## Da dove arrivano i dati

Non li inserisci tu. Ogni punto vendita **invia il conto di un tavolo** al cloud quando lo salva (per esempio dopo una comanda, un preconto o un pagamento). Per questo la pagina riflette l'ultimo salvataggio di ogni tavolo, non il momento in cui la guardi.

> [!NOTE]
> La pagina **non si aggiorna da sola**. Usa il pulsante **Aggiorna** per leggere di nuovo l'elenco e i totali.

Vedi i conti del tuo perimetro: tutto il gruppo se amministri il gruppo (o se sei un rivenditore o l'amministratore della piattaforma con il gruppo scelto), le tue aziende se sei un amministratore di azienda, i tuoi punti vendita se sei un amministratore di punto vendita.

## Leggere l'elenco

Sopra la tabella trovi il **riepilogo** dei conti che stai filtrando: i **coperti totali** e l'**importo totale**.

Puoi restringere l'elenco per **azienda**, **punto vendita**, **sala** e **stato**. Il filtro per sala si attiva dopo aver scelto un punto vendita. I filtri e l'ordine restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. Il tavolo e il totale si possono ordinare con un clic sull'intestazione.

Ogni riga mostra punto vendita, sala, tavolo, coperti (con i posti del tavolo), stato, totale, da quanto tempo il tavolo è aperto e l'ultimo aggiornamento. Lo **stato** è sempre scritto per esteso e ha un colore che aiuta a colpo d'occhio: la parola è la cosa che conta.

Gli stati possibili sono quelli che la cassa assegna al tavolo: **Libero**, **Occupato**, **Impegnato**, **Prenotato**, **Richiesta preconto**, **Preconto**, **Attesa**, **Attesa pagamento**, **Fine pasto**, **Prodotti bloccati** e **Pagato**. Se il punto vendita invia uno stato che il backoffice non conosce, la riga mostra *Stato sconosciuto*.

Per aprire un conto clicca sul nome del tavolo.

## Conti fermi

Se un conto non viene salvato dal punto vendita da **più di due giorni**, la riga mostra l'avviso **Fermo da N giorni**. Succede quando un tavolo è rimasto aperto per errore o la cassa non lo ha più aggiornato. Un conto di cui non si conosce l'ultimo aggiornamento è segnalato come **Aggiornamento sconosciuto**.

> [!TIP]
> I conti fermi **non si cancellano da soli**: restano nell'elenco finché il punto vendita non li aggiorna o non vengono tolti.

## Il dettaglio di un conto

Il dettaglio mostra tavolo, sala e punto vendita, stato, coperti, operatore che ha aperto il tavolo, cliente, nota, ora di apertura e da quanto è aperto, quanto è stato consumato, il servizio e il totale. Sotto trovi le **righe del conto** con quantità, prezzo, uscita (la portata), lo stato di invio (**Inviato**, **Da inviare** o **Bloccato**) e le varianti (aggiunte, senza, note).

- L'orario di apertura è nel fuso del punto vendita; se non è disponibile è nel fuso del tuo browser, e la pagina lo dice.
- Se il conto ha più righe di quelle che si possono mostrare, la pagina avvisa quante ne vedi.
- Nota, nomi e cliente sono scritti dal punto vendita e si mostrano come semplice testo.

### Il tavolo non è più disponibile

Ogni volta che un punto vendita sincronizza i suoi conti, i conti aperti vengono riscritti e **cambiano identificativo**. Se apri un conto che è stato aggiornato o chiuso nel frattempo vedi il messaggio *Il tavolo non è più disponibile*. Non è un errore: torna all'elenco, premi **Aggiorna** e riapri il tavolo.

## Pulire lo stato dei tavoli
<!-- entries: table-states-clear -->

Il pulsante **Pulisci stato tavoli** elimina **tutti i conti aperti di un punto vendita**: scegli il punto vendita e conferma.

> [!WARNING]
> La pulizia non si può annullare. Elimina anche la **copia di ripristino**: è da lì che la cassa recupera i tavoli quando riparte. Un conto che il punto vendita non salva più non si potrà ripristinare.

Che cosa succede dopo:

1. i conti aperti di quel punto vendita sono eliminati dal cloud;
2. il punto vendita li **reinvia da solo** a ogni salvataggio di un tavolo, quindi l'elenco si ripopola, ma solo con i tavoli salvati dopo la pulizia;
3. l'operazione è registrata nel **registro attività**;
4. per prudenza si possono fare **10 pulizie all'ora**: oltre, la pagina dice tra quanto riprovare.

Puoi pulire solo i punti vendita che vedi: un punto vendita fuori dal tuo perimetro, o che non esiste più, dà il messaggio *Il punto vendita non esiste più o non rientra nei tuoi punti vendita*. Quando un punto vendita viene **eliminato per sempre** dal cestino, i conti aperti dei suoi tavoli si cancellano insieme a lui: non serve pulirli.
