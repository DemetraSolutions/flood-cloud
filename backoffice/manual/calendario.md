---
id: calendario
title: Calendario e appuntamenti
order: 41
entries: [calendar]
---

Il **Calendario** mostra le prenotazioni dei clienti e gli eventi di un punto vendita, e permette di **prenotare**, **modificare**, **spostare**, **stampare** ed **eliminare** gli appuntamenti. La voce è nel menu, dopo **Prenotazioni tavoli**, quando hai scelto un gruppo, il gruppo ha la funzione **Appuntamenti** attiva e il tuo profilo può leggere il calendario. Per fare modifiche serve anche il permesso di scrittura sul calendario: senza, la pagina è di sola lettura.

## Scegliere il punto vendita e la vista

Il calendario è sempre quello di **un punto vendita**: sceglilo dall'elenco in alto (se hai accesso a un solo punto vendita è già scelto; se il tuo profilo può leggere le aziende puoi anche restringere l'elenco per azienda). Vedi solo i punti vendita del tuo perimetro.

Le **viste** sono cinque:

- **Giorno** e **Settimana**: una griglia di 24 ore con gli appuntamenti disposti al minuto; quelli che si sovrappongono sono affiancati. Oggi la griglia mostra anche una linea rossa con l'ora corrente, che si aggiorna ogni minuto.
- **Mese**: una griglia con gli eventi di ogni giorno (i primi tre, poi *+N altri*). Cliccando il numero del giorno si apre la vista giorno.
- **Anno**: dodici piccoli mesi per spostarsi velocemente. Cliccando un giorno si apre la vista giorno, cliccando il nome del mese la vista mese. Non carica appuntamenti.
- **Operatori**: un solo giorno, con una colonna per ogni operatore e i servizi a lui assegnati; i servizi senza operatore stanno nella colonna **Non assegnati**.

Per spostarti usa le frecce, **Oggi** e le liste del mese e dell'anno. Il punto vendita, la vista e il giorno restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. La pagina ricorda l'ultima vista che hai scelto.

> [!NOTE]
> Giorni e orari sono quelli del **fuso del punto vendita**, non quelli del tuo browser. Le festività italiane (Capodanno, Epifania, 25 aprile, 1 maggio, 2 giugno, Ferragosto, Ognissanti, Immacolata, Natale, Santo Stefano, San Silvestro, Venerdì santo, Pasqua e Lunedì dell'Angelo) sono semplici etichette sul giorno: non bloccano nulla.

Con la tastiera le griglie si percorrono con le **frecce** (su e giù tra gli appuntamenti di una colonna, a destra e a sinistra tra le colonne; nel mese e nell'anno tra i giorni), **Home** e **Fine**; **Invio** apre l'appuntamento o il giorno.

## Prenotare un appuntamento

Con **Nuova prenotazione** (solo con il permesso di scrittura e un punto vendita scelto) compili:

1. il **cliente**, facoltativo: cerca tra i contatti scrivendo almeno tre caratteri;
2. il **titolo** (se lo lasci vuoto sarà *Appuntamento* con il nome del cliente), la **descrizione**, i **colori** di sfondo e del testo e le caselle **Sovrapponibile** e **Pagato**. Con *Sovrapponibile* lo sfondo proposto diventa arancione, se non l'avevi già cambiato;
3. il **giorno**, da oggi in poi;
4. i **servizi**, nell'ordine in cui li scegli: vedi la durata di ciascuno e, dove c'è, il massimo per volta. Se il punto vendita lo prevede scegli anche l'**operatore** di ogni servizio (obbligatorio, e già proposto, quando il punto vendita lo richiede);
5. l'**orario**, tra quelli liberi che la pagina propone.

Ogni volta che cambi giorno, cliente, servizi, operatori o *Sovrapponibile* la pagina ricalcola gli **orari liberi**. L'orario si **seleziona** e si **conferma** con **Prenota**: scegliere un orario non prenota nulla.

Se non ci sono orari liberi la pagina dice perché:

- il **passo degli appuntamenti non è impostato**: il messaggio ha il collegamento alla scheda Appuntamenti del punto vendita, vedi [Impostazioni del punto vendita](entry:place-settings-appointments);
- il punto vendita è **chiuso** quel giorno;
- l'**operatore non lavora** quel giorno;
- è stato raggiunto il **massimo di appuntamenti del giorno**;
- il giorno è **passato** o l'orario è già trascorso;
- è tutto **occupato**.

> [!WARNING]
> Se mentre decidi qualcun altro occupa l'orario, alla conferma compare *L'orario scelto non è più disponibile*: gli orari vengono ricalcolati e puoi sceglierne un altro. Non viene salvato nulla.

## La scheda di una prenotazione

Cliccando un appuntamento (o premendo Invio su di esso) si apre la scheda: titolo, inizio e fine, cliente con telefono ed e-mail, descrizione, *Sovrapponibile* e *Pagato*, i servizi con l'orario e l'operatore, i colori. I testi inseriti da altri si mostrano sempre come semplice testo.

Dalla scheda puoi **Stampare**, e, con il permesso di scrittura, **Modificare**, **Spostare** ed **Eliminare**.

## Modificare, spostare ed eliminare

**Modifica** apre lo stesso modulo della prenotazione già compilato. Se cambi giorno, servizi, operatori o *Sovrapponibile* devi scegliere di nuovo l'orario tra i liberi (l'orario dell'appuntamento stesso non conta come occupato). Se nel frattempo un altro utente ha modificato l'appuntamento compare un avviso: ricarica per vedere i dati aggiornati.

**Sposta** è la via rapida per cambiare solo giorno e orario: scegli il nuovo giorno e un orario libero, poi conferma.

**Elimina** chiede una conferma e non si può annullare; se nel frattempo un altro utente ha modificato l'elemento, la scheda viene ricaricata con un avviso e nulla viene eliminato.

## Spostare trascinando

Nelle viste giorno, settimana e Operatori puoi **trascinare** un appuntamento su un altro orario o su un altro giorno. Il nuovo orario è allineato al passo del punto vendita e, prima di spostare davvero, la pagina mostra una conferma con il nuovo orario. Nella vista Operatori puoi anche trascinare su un altro operatore, ma solo se l'appuntamento ha un unico servizio e l'operatore è abilitato a farlo. Se l'orario è occupato la pagina lo dice e l'appuntamento resta dov'era.

> [!TIP]
> Il trascinamento è solo una comodità: puoi sempre usare **Sposta** dalla scheda, anche con la sola tastiera.

## Eventi del calendario

Un **evento** è un impegno senza servizi (una chiusura, una riunione): **non occupa orari** e non blocca le prenotazioni. Lo crei con **Nuovo evento** o cliccando una parte vuota di un giorno nelle viste giorno, settimana e mese: titolo obbligatorio, inizio, fine (dopo l'inizio), descrizione e colori. Si distingue dalle prenotazioni per il bordo tratteggiato e per l'etichetta *Evento*. Dalla sua scheda lo modifichi o lo elimini.

## Regole sui dati

- Titolo e descrizione di prenotazioni ed eventi non possono contenere i caratteri `<` e `>`: se li scrivi il campo lo segnala (un testo già salvato con quei caratteri resta com'è finché non lo modifichi).
- Prenotazioni ed eventi non si possono fissare oltre **24 mesi da oggi** (nel fuso del punto vendita): vale per il giorno del modulo, per **Sposta** e per il trascinamento.
- Navigare nel calendario resta libero: il limite riguarda solo dove si può mettere un impegno.

## Stampare

Dalla scheda di un appuntamento, **Stampa** apre un foglio con titolo, inizio, cliente, telefono, e-mail, la scritta **PAGATO** se è pagato, descrizione e servizi con l'operatore; il pulsante **Stampa** del foglio apre la stampa del browser. **Stampa il calendario** stampa la vista che hai davanti in una forma leggibile, senza menu né pulsanti.

## Colori e leggibilità

I colori li scegli tu. Se il testo che hai scelto non si legge bene sullo sfondo, a video la pagina usa automaticamente bianco o nero; i colori salvati non cambiano.

## Quando la pagina non si vede o non funziona

- La voce compare solo con la funzione **Appuntamenti** attiva nel gruppo. Se viene spenta la pagina risponde che la funzione non è attiva.
- Se un periodo ha **troppi eventi** (oltre 500) la pagina avvisa e ne mostra solo una parte: scegli un periodo più breve.
- Se il server non risponde in tempo o c'è un errore, la pagina lo dice con il **codice richiesta** da comunicare all'assistenza e offre **Riprova**.
