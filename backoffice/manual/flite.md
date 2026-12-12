---
id: flite
title: Account fLite
order: 16
entries: [flite, flite-new]
---

Gli **account fLite** sono i clienti dell'app **fLite**. Nella pagina **Account fLite** del menu li elenchi, li crei e li modifichi. La pagina è per i **PSA** e per i **dealer** (rivenditori) e serve il permesso di lettura degli account fLite; per creare e modificare serve anche il permesso di scrittura. Un dealer vede **solo i propri account**; il PSA li vede tutti.

Un account non si cancella: quando un cliente smette lo si **disattiva**.

## L'elenco degli account

L'elenco mostra, per ogni account: il **Rivenditore** (solo per il PSA), l'**E-mail** (il nome apre la scheda; un bollino **Demo** segna gli account di prova), **Nome**, **Cognome**, **Azienda**, **Partita IVA**, **Negozio**, la **Scadenza** dell'abbonamento (con il bollino **Scaduto** quando è passata) e lo **Stato** (*Attivo* o *Disattivato*). Sopra la tabella leggi quanti account corrispondono ai filtri (per esempio *12 account*; con più di centomila account *Oltre 100.000 account*).

Per restringere l'elenco:

- scrivi nella casella di ricerca: cerca in e-mail, nome, cognome, ragione sociale, partita IVA e nome del negozio;
- **Rivenditore** (solo PSA): un rivenditore, oppure *Senza rivenditore* per gli account che non ne hanno;
- **Stato**: *Attivo* o *Disattivato*;
- **Demo** e **Abbonamento scaduto**: *Sì* o *No*.

Per ordinare clicca sull'intestazione di **E-mail**, **Cognome**, **Azienda** o **Scadenza**. Filtri, ordine e pagina restano nell'indirizzo della pagina, quindi puoi aggiornarla o salvarla tra i preferiti.

## Creare un account fLite
<!-- entries: flite-new -->

Sostituisce la vecchia creazione guidata "Strumenti › Creazione cliente fLite".

1. Premi **Nuovo account fLite**.
2. Scegli almeno un **Settore**: *Retail*, *Beauty & Wellness*, *Food & Beverage*, *Servizi*, *Altro*.
3. In **Azienda** scrivi **Ragione sociale**, **Partita IVA** (11 cifre), **Codice fiscale** (fino a 16 caratteri), **Indirizzo**, **CAP**, **Comune** e **Provincia**.
4. In **Negozio** scrivi l'**Insegna**, l'indirizzo, il CAP, il Comune e la Provincia, e se vuoi **Telefono** ed **E-mail del negozio**. Se coincidono con l'azienda premi **Copia i dati dall'azienda**.
5. In **Account** scrivi **Nome**, **Cognome**, **E-mail** (due volte, in **Ripeti l'e-mail**) e la **Password**: almeno 8 caratteri, con una maiuscola, una minuscola, una cifra e un carattere speciale.
6. Solo il PSA: in **Rivenditore** sceglie a chi appartiene l'account (o nessuno). Per un dealer l'account è sempre suo.
7. Premi **Crea account**.

Dopo il salvataggio vedi *Account fLite creato* e si apre la scheda del nuovo account. L'account nasce **attivo**, non demo, con l'abbonamento valido fino al **31 dicembre dell'anno in corso**.

L'**e-mail** (senza distinguere maiuscole e minuscole) e la **partita IVA** devono essere uniche tra tutti gli account: se esistono già vedi l'errore sotto il campo. Se premi due volte il pulsante per un errore di rete non si creano due account.

> [!NOTE]
> Se il server non ha la configurazione per salvare le password, la creazione di un account non è disponibile e lo vedi in un messaggio. Il resto della pagina funziona.

## La scheda dell'account

La scheda si apre dall'e-mail nell'elenco ed è divisa in sezioni:

- **Stato e abbonamento**: **Account attivo**, **Account demo** (solo PSA) e **Scadenza dell'abbonamento**, che è obbligatoria;
- **Rivenditore** (solo PSA): puoi **riassegnare** l'account a un altro rivenditore o toglierlo (*Senza rivenditore*);
- **Azienda** e **Negozio**: gli stessi dati della creazione, con i **Settori**;
- **Account**: nome, cognome, e-mail e **Nuova password**, che puoi lasciare vuota.

Per modificare cambia i campi e premi **Salva**: il pulsante resta disattivato finché non cambi qualcosa e il sistema salva **solo i campi cambiati**. Vedi *Account fLite aggiornato*.

Se qualcun altro ha modificato l'account mentre lo guardavi, vedi l'avviso *L'account è stato modificato nel frattempo*: premi **Ricarica l'account** e rifai la modifica. Se cambi l'e-mail o la partita IVA con una già usata da un altro account, l'errore compare sul campo. Se il server non può cambiare la password vedi *Il cambio della password non è disponibile su questo server*: la password viene svuotata e gli altri campi che hai scritto restano, quindi premi di nuovo **Salva**.

Senza il permesso di scrittura la scheda è di sola lettura.

## Fatturazione

Ogni account fLite è in fattura al suo rivenditore. Regole, importi e segnalazioni sono nel capitolo [Attivazioni](manual:strumenti-attivazioni); il prezzo (**10,00 €** al mese di base) si imposta nel [Listino](manual:listino-servizi) e si può personalizzare per rivenditore nella sua [scheda](manual:dealer). In breve: un account creato in un mese si paga **dal mese dopo** fino a dicembre, poi rientra nella **rata dei rinnovi**; gli account **demo** non si fatturano; quelli **disattivati** o **scaduti** si fatturano lo stesso, con una segnalazione.
