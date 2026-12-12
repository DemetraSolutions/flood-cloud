---
id: registro-sale
title: Registro sale
order: 41
entries: [rooms-log, rooms-log-export]
---

Il **Registro sale** mostra che cosa hanno fatto gli operatori ai tavoli dei tuoi punti vendita: chi ha cancellato un tavolo o un prodotto, chi ha cambiato un prezzo o una quantità, chi ha dato uno sconto sul totale, chi ha chiesto o stampato un preconto, chi ha spostato dei prodotti. È una pagina di **sola lettura**: serve a controllare, non a modificare. Per vedere i conti aperti in questo momento usa invece lo [Stato tavoli](manual:stato-tavoli).

## Chi lo vede

La voce **Registro sale** è nel menu, subito dopo *Stato tavoli*, quando:

- il gruppo ha il modulo **Sale e tavoli** attivo;
- il tuo profilo ha il permesso **Registro sale** (lettura).

Vedi gli eventi del tuo perimetro: tutto il gruppo se amministri il gruppo (o se sei un rivenditore o l'amministratore della piattaforma con il gruppo scelto), le tue aziende se sei un amministratore di azienda, i tuoi punti vendita se sei un amministratore di punto vendita.

## Da dove arrivano i dati

Non li inserisci tu: li **scrivono le casse** mentre gli operatori lavorano ai tavoli.

> [!NOTE]
> Una cassa scrive il registro **solo se il punto vendita ha i log attivi**. Se per un punto vendita non vedi nulla, può essere che non sia successo niente oppure che i log siano spenti.

Gli eventi si **conservano circa 30 giorni**: oltre, non si trovano più. La pagina **non si aggiorna da sola**: usa il pulsante **Aggiorna** per leggere di nuovo.

## Cercare nel registro

Ogni ricerca riguarda un **periodo**, scelto con data e ora di inizio (**Da**) e di fine (**A**). All'apertura il periodo è **oggi**, dalle 00:00 di oggi alle 00:00 di domani, nel fuso orario del tuo browser.

> [!WARNING]
> Un periodo può durare **al massimo 31 giorni**, e la fine deve venire dopo l'inizio. Se il periodo non è valido la pagina lo dice sotto il campo e non cerca nulla finché non lo correggi.

Oltre al periodo puoi restringere l'elenco per **azienda**, **punto vendita**, **sala**, **tavolo**, **operatore** ed **evento**:

- la sala e il tavolo si scelgono dopo aver scelto un punto vendita, e sono quelli di quel punto vendita; cambiando punto vendita (o sala) si azzerano; trovano anche gli **spostamenti di prodotti** da o verso quella sala o quel tavolo;
- l'operatore si sceglie tra **tutti** gli utenti del gruppo, anche quelli nascosti dalle statistiche (il registro è uno strumento di controllo); il filtro è visibile solo a chi può vedere gli utenti;
- l'evento si sceglie tra quelli della tabella qui sotto, più due ricerche speciali sulle cancellazioni di prodotti: **Cancellazione di prodotti già inviati** e **Cancellazione di prodotti non ancora inviati** (si distinguono in base al fatto che il prodotto fosse già stato inviato alla produzione).

Il periodo e i filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. Le righe sono sempre dalla più recente alla più vecchia; sotto la tabella trovi i comandi per passare alla pagina precedente o successiva e scegliere quante righe vedere.

## Leggere l'elenco

Ogni riga è un evento e mostra:

- **Data e ora**, nel fuso orario del tuo browser;
- **Punto vendita** e **Operatore** che lo ha fatto;
- **Evento**, con un colore che aiuta a colpo d'occhio: la parola è la cosa che conta. Se l'evento è uno che il backoffice non conosce, vedi il valore così com'è scritto dalla cassa;
- **Sala / Tavolo**; per gli spostamenti di prodotti vedi *da → a*;
- **Stato del tavolo** al momento dell'evento (Libero, Occupato, Preconto… gli stessi dello Stato tavoli);
- **Dettagli**: il prodotto con quantità e prezzo e se era **inviato** o **non inviato** alla produzione, il valore modificato, lo sconto, i prodotti spostati (i primi, poi *+N altri*), la prenotazione o la consegna;
- **Totale** del conto, **Cliente** (solo il nome) e **Motivazione**, quando l'operatore l'ha indicata.

Un campo che la cassa non ha scritto si mostra come un trattino (—). Nomi, clienti e motivazioni sono scritti dal punto vendita e si mostrano come semplice testo.

### Gli eventi

| Evento | Quando viene scritto |
|---|---|
| **Spostamento prodotti** | Alcuni prodotti vengono spostati da un tavolo a un altro. |
| **Cancellazione tavolo** | Un operatore cancella un tavolo con il suo conto. |
| **Cancellazione automatica tavolo** | Il tavolo viene cancellato dalla cassa da sola, senza che l'operatore lo chieda. |
| **Cancellazione prodotto** | Un prodotto viene tolto dal conto (il dettaglio dice se era già inviato). |
| **Cambio quantità** | La quantità di un prodotto del conto viene **ridotta** (gli aumenti non vengono scritti). |
| **Cambio prezzo** | Il prezzo di un prodotto del conto viene **ridotto** (gli aumenti non vengono scritti). |
| **Richiesta preconto** | Viene chiesto il preconto del tavolo. |
| **Stampa preconto** | Il preconto del tavolo viene stampato. |
| **Sconto sul totale** | Viene applicato uno sconto all'intero conto. |
| **Sblocco tavolo** | Un tavolo bloccato viene sbloccato. |
| **Chiusura tavolo** | Il tavolo viene chiuso. |
| **Rielaborazione vendita** | Una vendita già emessa viene rielaborata. |
| **Rielaborazione vendita del tavolo** | La vendita di un tavolo viene rielaborata. |
| **Cancellazione conto salvato** | Viene cancellato un conto che era stato salvato. |
| **Cancellazione consegna o asporto** | Viene cancellato un ordine di consegna o di asporto. |
| **Cancellazione prodotto di consegna o asporto** | Un prodotto viene tolto da un ordine di consegna o di asporto. |
| **Cancellazione prenotazione** | Viene cancellata la prenotazione di un tavolo. |

## Esportare il registro
<!-- entries: rooms-log-export -->

Il pulsante **Esporta** scarica un file con le righe del periodo e dei filtri che stai guardando, **tutte**, non solo quelle della pagina: scegli **CSV** oppure **Excel (XLSX)** dal menu (la stessa tabella, con il totale come numero nel file Excel). Durante il download il pulsante è disabilitato e la pagina avvisa quando il file è pronto o se qualcosa è andato storto.

Il file ha le righe **dalla più vecchia alla più recente**, con le date in **UTC** (formato ISO 8601).

Se il download non parte:

- con **troppe esportazioni** la pagina dice tra quanto riprovare: per prudenza le esportazioni sono limitate nel tempo;
- con **più di 50.000 righe** il file non viene creato (mai troncato): restringi il periodo o i filtri e riprova;
- se il server **non risponde in tempo**, restringi il periodo o i filtri e riprova;
- se il periodo non è valido, correggilo come descritto sopra.

## Se la ricerca non va a buon fine

- *Impossibile caricare il registro sale*: riprova con **Riprova**; se il server non ha risposto in tempo, restringi il periodo o i filtri.
- *Nessun evento*: nel periodo e con quei filtri non c'è nulla. Controlla il periodo e ricorda che i punti vendita senza log attivi non scrivono nulla.
- Se non vedi la voce nel menu, al tuo profilo manca il permesso oppure il gruppo non ha il modulo **Sale e tavoli**.
