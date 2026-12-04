---
id: strumenti-nuovo-cliente
title: Nuovo cliente
order: 61
parent: strumenti
entries: [new-customer, dealers]
---

La pagina **Nuovo cliente** (menu **Strumenti**) serve ad aprire un nuovo cliente in un solo passaggio, con la procedura guidata. Con un solo invio crea tutto quello che serve per cominciare a lavorare:

- il **gruppo** del cliente;
- il suo **super amministratore**, con una password provvisoria;
- la prima **azienda**;
- il primo **punto vendita**, con piano e data di scadenza.

Se qualcosa non va, **non viene creato niente**: o c'è tutto, o non c'è nulla. Per questo puoi riprovare senza paura di lasciare gruppi a metà.

## Creare un nuovo cliente
<!-- entries: new-customer -->

Il modulo è diviso in quattro schede: **Cliente**, **Punto vendita**, **Amministratore** e **Servizi**. Una scheda con errori mostra il numero degli errori accanto al nome. Puoi compilarle nell'ordine che vuoi.

1. Apri **Strumenti › Nuovo cliente**.
2. Nella scheda **Cliente** compila il **Nome gruppo**, i dati dell'azienda e l'indirizzo.
3. Nella scheda **Punto vendita** scrivi l'**Insegna** e scegli la **Tipologia**.
4. Nella scheda **Amministratore** inserisci i dati del **Super amministratore**, lo **Username** e la **Password provvisoria**.
5. Nella scheda **Servizi** scegli il **Piano**, la **Data di scadenza** e le funzionalità del gruppo.
6. Premi **Crea configurazione**.

Se manca un dato obbligatorio o c'è un errore, la pagina apre la prima scheda con un problema e porta il cursore sul primo campo da correggere. Il modulo resta compilato: correggi e riprova.

### Scheda Cliente

Sono obbligatori **Nome gruppo**, **Ragione sociale**, **P.IVA**, **Indirizzo**, **CAP**, **Città** e **Paese**. Il resto è facoltativo, con queste regole:

- **P.IVA**: per l'Italia servono 11 cifre. Per gli altri paesi da 2 a 30 caratteri.
- **Codice fiscale**: per l'Italia 16 caratteri oppure 11 cifre.
- **CAP**: per l'Italia 5 cifre.
- **Provincia**: se il paese ha un elenco di province la scegli da un menu ed è obbligatoria; negli altri casi la scrivi a mano. Se cambi paese, la provincia scelta prima viene svuotata.
- **Codice destinatario** e **PEC**: per un'azienda italiana serve **almeno uno dei due**, per poter emettere fatture elettroniche. Il codice destinatario ha 6 o 7 lettere e cifre.
- **Telefono** e **E-mail** dell'azienda sono facoltativi (nel telefono sono ammessi cifre, spazi e i simboli + - e parentesi).

#### Compilare i dati dall'indirizzo della partita IVA

Per le aziende italiane, quando la **P.IVA** ha 11 cifre, accanto al campo compare il pulsante **Cerca P.IVA**. Cerca l'azienda nel registro delle imprese e compila per te ragione sociale, codice fiscale, indirizzo, CAP, città, provincia e PEC. Il codice destinatario non viene mai compilato dalla ricerca.

- Se un campo è vuoto, viene riempito.
- Se un campo contiene già un valore **diverso**, la pagina chiede **Sostituire i dati inseriti?** e ti elenca i campi. Con **Sostituisci** vengono sovrascritti tutti; se chiudi la finestra senza confermare, si riempiono solo i campi vuoti.
- Mentre la ricerca è in corso la P.IVA non si può modificare.
- Se la P.IVA non esiste, se il servizio non è raggiungibile o se hai fatto troppe ricerche, vedi un messaggio sotto il campo e compili a mano.

> [!NOTE]
> Il pulsante compare solo se la ricerca delle imprese è attiva sulla piattaforma.

### Scheda Punto vendita

L'**Insegna** è obbligatoria. Di norma il punto vendita ha lo stesso indirizzo dell'azienda. Se non è così, accendi **Dati diversi dall'azienda** e compila indirizzo, CAP, città e provincia del punto vendita: in quel caso indirizzo, CAP e città sono obbligatori.

Puoi anche indicare il **Referente**, il telefono e l'e-mail del punto vendita.

#### La tipologia del cliente

La **Tipologia** (**Ristorazione**, **Retail**, **Beauty**) è un aiuto: **preimposta le funzionalità del gruppo e le aliquote** e non viene salvata. Dopo averla scelta puoi ancora cambiare le funzionalità nella scheda **Servizi**.

| Tipologia | Aliquote e reparti preimpostati |
|---|---|
| Ristorazione | Reparto 1: 10%, reparto 2: 22% |
| Retail | Reparto 2: 22% |
| Beauty | Reparto 2: 22% |

Le aliquote e i reparti sono mostrati sotto la tipologia e **non si modificano** da questa pagina: sono quelli con cui parte il gruppo.

### Scheda Amministratore

È il **super amministratore** del gruppo, cioè la persona del cliente che gestirà tutto da solo.

- **Username** e **Password provvisoria** sono obbligatori.
- Quando scrivi **Nome** e **Cognome**, lo username viene proposto nella forma `nome.cognome`. Se lo scrivi tu a mano, la proposta non lo sovrascrive più.
- Sotto lo username la pagina ti dice se è **già in uso**, mentre scrivi.
- La password deve avere **da 12 a 128 caratteri** e non può essere uguale allo username. Puoi generarne una con il generatore di password sotto il campo.
- Il super amministratore dovrà **cambiarla al primo accesso**.

### Scheda Servizi

- Il **Piano** decide i servizi del punto vendita: **Basic**, **Advanced**, **Enterprise** o **Secondario Tabacchi**. Con alcune tipologie, il piano accende o spegne in automatico alcune funzionalità (per esempio le bilance e le ordinazioni per la ristorazione, gli appuntamenti per il beauty, con i piani Advanced ed Enterprise).
- La **Data di scadenza** parte dal 31 dicembre dell'anno in corso. La licenza vale **fino alle 23:59:59 (ora italiana)** del giorno indicato.
- **Funzionalità del gruppo**: l'elenco delle caselle da accendere o spegnere. Parte da quello che la tipologia preimposta.

## Dealer e gruppo demo
<!-- entries: dealers -->

Nella scheda **Cliente** hai due campi in più:

- **Dealer**: scegli il rivenditore a cui assegnare il cliente, oppure **Nessun dealer**. Sono proposti solo i dealer attivi. Se il dealer scelto non esiste più o non è più attivo, la creazione è rifiutata con un messaggio.
- **Gruppo demo**: da accendere solo per le prove. **Non è un cliente**.

Nella scheda **Servizi** puoi scegliere anche il piano **Secondario Cassa**.

## Dopo la creazione
<!-- entries: new-customer -->

Quando tutto è andato a buon fine la pagina mostra **Cliente creato** con il riepilogo: gruppo, azienda, punto vendita, super amministratore e **Password provvisoria**, con collegamenti per aprirli.

> [!WARNING]
> La password si mostra **solo ora**. Copiala con il pulsante **Copia** e consegnala al cliente: più tardi non potrai rileggerla.

Per aprire un altro cliente premi **Crea un altro cliente**: il modulo riparte da zero.

## Errori che puoi incontrare
<!-- entries: new-customer -->

| Messaggio | Cosa significa e cosa fare |
|---|---|
| Errore su un campo (rosso sotto il campo) | Il dato non è valido o è già usato, per esempio lo username. Correggilo e premi di nuovo **Crea configurazione**. |
| **Troppe creazioni: riprova tra N secondi.** | Hai creato molti clienti in poco tempo. Aspetta il tempo indicato. |
| **Il dealer scelto non esiste o non è più attivo.** | Scegli un altro dealer. |

Se premi di nuovo **Crea configurazione** dopo un errore senza cambiare i dati, il cliente non viene mai creato due volte.
