---
id: dealer
title: Dealer
order: 13
entries: [dealers, dealers-new]
---

Un **Dealer** (rivenditore) è un partner che segue un insieme di gruppi cliente. Nella pagina **Dealer** trovi l'anagrafica di ogni dealer e l'utente con cui accede.

## L'elenco dei dealer

L'elenco mostra **Ragione sociale**, **P.IVA**, **Comune**, l'**Utente** collegato (il nome apre la scheda dell'utente) e il suo **Stato**. Se un dealer non ha un utente collegato vedi *Nessun utente*.

Per cercare scrivi nella casella **Cerca per ragione sociale o P.IVA**. Per ordinare clicca sull'intestazione di una colonna; le pagine lunghe si scorrono con la paginazione in fondo. Ricerca e ordine restano nell'indirizzo della pagina.

## Creare un dealer
<!-- entries: dealers-new -->

1. Premi **Nuovo dealer**.
2. Nella scheda **Ragione sociale** compila i dati del dealer: **Ragione sociale**, **Partita IVA**, **Codice fiscale**, indirizzo (**Via e numero civico**, **CAP**, **Comune**, **Provincia**, **Nazione (codice a 2 lettere)**), **PEC**, **Codice destinatario SDI**, **Email** e **Telefono**. I codici si scrivono in maiuscolo.
3. Nella scheda **Accesso** crea l'**Utente di accesso (ruolo Dealer)**: **Nome utente**, **Password provvisoria** (o **Genera una password casuale**), nome, cognome, email, telefono e lingua dell'utente.
4. Premi **Crea dealer**.

Un solo salvataggio crea insieme l'anagrafica del dealer e il suo utente. Dopo il salvataggio vedi *Dealer creato* e si apre la scheda del nuovo dealer.

Le regole del nome utente e della password sono le stesse di ogni utente: nome utente di 3–64 caratteri tra lettere senza accenti, cifre e `. _ @ + -`, unico in tutta la piattaforma; password provvisoria da 12 a 128 caratteri, diversa dal nome utente, che il dealer dovrà cambiare al primo accesso. Se generi la password con **Genera una password casuale** la vedi una sola volta: copiala e comunicala al dealer.

Se un campo non è valido, il messaggio compare sotto il campo (per esempio *Formato non valido* per una partita IVA o un CAP scritti male, oppure *Nome utente già in uso*).

## La scheda del dealer

La scheda si apre dal nome nell'elenco. Contiene:

- **Riepilogo**: l'**Utente collegato** con il suo stato, l'**Origine** del dealer (*Inserito a mano*, *Migrazione* o *Creato da un utente*), la data di creazione e l'ultima modifica;
- **Ragione sociale**: i dati anagrafici, che puoi modificare;
- **Prezzi personalizzati**: i prezzi del dealer al posto di quelli del listino (vedi sotto).

Per modificare cambia i campi e premi **Salva**; il pulsante resta disattivato finché non cambi qualcosa. Vedi *Dealer aggiornato*. Se non hai il permesso di scrivere la scheda è di sola lettura (*Non hai il permesso di modificare questo dealer*).

## Prezzi personalizzati

Nella scheda **Prezzi personalizzati** del dealer puoi dare al rivenditore dei prezzi diversi dal listino: un prezzo scritto in un campo vale per quel dealer al posto di quello del **Listino**, che compare come *Predefinito*; un campo vuoto usa il prezzo predefinito (**Ripristina predefinito** svuota il campo). I campi sono i piani e i servizi del listino, compreso **Account fLite**: il canone mensile per ogni account fLite dei clienti del dealer, **10,00 €** di base. Il prezzo personalizzato conta nelle fatture delle [Attivazioni](manual:strumenti-attivazioni).

## Eliminare un dealer

Un dealer non si elimina dalla sua scheda. Per eliminarlo si elimina il suo **utente** dagli utenti di piattaforma: prima lo si sposta nel cestino, poi lo si elimina definitivamente (vedi [Utenti](manual:utenti#azioni-sugli-utenti)).

> [!WARNING]
> Un dealer che ha ancora dei gruppi assegnati non si può eliminare: il sistema rifiuta l'operazione. L'eliminazione definitiva non si può annullare.

Per fermare temporaneamente un dealer senza cancellare nulla, **disattiva** il suo utente: non potrà più accedere.
