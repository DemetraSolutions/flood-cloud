---
id: contatti-scheda
title: Scheda del contatto
order: 51
parent: contatti
entries: [contacts-list, contact-tab-person, contact-tab-company, contact-tab-fidelity, contact-tab-services, contact-tab-account, contact-tab-purchases]
---

La scheda di un contatto è divisa in sezioni, che trovi come schede in alto: **Generale**, **Dati personali**, **Dati aziendali**, **Carte fedeltà**, **Account** e le altre che il tuo profilo permette di vedere. Un solo pulsante **Salva** in basso salva tutte le sezioni insieme, quindi puoi passare da una all'altra senza perdere ciò che hai scritto.

Per aprire una scheda vai in **Contatti**, poi clicca il nome del contatto nell'[elenco](manual:contatti#leggere-l-elenco-dei-contatti).

## Generale
<!-- entries: contacts-list -->

La sezione **Generale** raccoglie i dati di base del contatto.

- **Tipo di contatto**: segna se è un **Cliente**, un **Fornitore** o tutti e due. Senza nessuno dei due è un contatto generico.
- **Gruppo di contatti**: il gruppo a cui appartiene (vedi [Gruppi di contatti](manual:gruppi-di-contatti)).
- **Listino**: il listino prezzi del contatto. Alla cassa vale più del listino del gruppo di contatti.
- **Codice**: un codice a tua scelta, fino a 64 caratteri.
- **Opposto alla profilazione**: se attivo, il cliente è escluso dalle analisi del CRM (segmenti, profilo, abitudini). I suoi acquisti restano visibili nelle vendite.
- **Note**: testo libero, fino a 2000 caratteri.

## Dati personali
<!-- entries: contact-tab-person -->

Qui trovi i dati della persona: **Nome**, **Cognome**, **Codice fiscale**, **Data di nascita**, **Sconto %**, l'**Indirizzo** (via e numero civico, CAP, città, nazione e, quando la nazione ha le province, la provincia), i **Telefoni** e le **E-mail**.

Trovi anche l'**Azienda associata**: l'azienda per cui lavora la persona.

### Compilare i dati personali
<!-- entries: contacts-new -->

- **Nome** o **Cognome**: ogni testo al massimo 100 caratteri. Per salvare il contatto basta il nome della persona oppure la ragione sociale dell'azienda (nei **Dati aziendali**).
- **Data di nascita**: scegli un giorno che esiste. Il campo si può lasciare vuoto.
- **Sconto %**: un numero da 0 a 100, con al massimo due decimali.
- **Telefoni** ed **E-mail**: fino a 10 per tipo. Premi **Aggiungi telefono** o **Aggiungi e-mail** per aggiungere una riga, **Rimuovi** per toglierla. Non puoi scrivere due volte lo stesso valore; un'e-mail deve essere un indirizzo valido.
- **Indirizzo**: scegli la **Nazione** dall'elenco; la **Provincia** compare solo per le nazioni che ne hanno.
- **Azienda associata**: usa il campo **Cerca azienda** e scrivi almeno 3 caratteri. Scegli tra i contatti che hanno una ragione sociale. Con **Togli l'azienda associata** rimuovi il legame.

> [!NOTE]
> Se un campo ha un valore non valido, sotto il campo compare il motivo (per esempio *Valore troppo lungo* o *Formato non valido*) e la scheda mostra un segno rosso.

## Dati aziendali
<!-- entries: contact-tab-company -->

Questa sezione contiene i dati dell'azienda: **Ragione sociale**, **Partita IVA**, **Codice fiscale**, **Sconto %**, la **Sede**, i **Telefoni**, le **E-mail** e i **Fax**. Più in basso trovi i dati della **Fatturazione elettronica** e i **Listini fornitore**.

### Compilare i dati aziendali
<!-- entries: contacts-new -->

- **Ragione sociale**: fino a 200 caratteri. Se il contatto non ha un nome di persona, la ragione sociale è obbligatoria.
- **Partita IVA** e **Codice fiscale**: fino a 32 caratteri.
- **Sconto %**: da 0 a 100, al massimo due decimali.
- **Telefoni**, **E-mail** e **Fax**: fino a 10 per tipo, come nei dati personali.

### Fatturazione elettronica
<!-- entries: contact-tab-company -->

Il blocco **Fatturazione elettronica** dice come inviare le fatture elettroniche a questo contatto: **Formato di trasmissione**, **Canale**, **Condizioni di pagamento**, **Modalità di pagamento**, **Regime fiscale** e **Riferimento amministrazione**. Ci sono anche due interruttori: **Scissione dei pagamenti (split payment)** e **Richiedi i dati dell'ordine d'acquisto**.

#### Compilare i dati di fatturazione elettronica
<!-- entries: contacts-new -->

- **Formato di trasmissione**: **Privati e aziende (FPR12)**, il formato di partenza, oppure **Pubblica amministrazione (FPA12)**.
- **Canale**: scegli come arriva la fattura.
  - Con **Codice destinatario** compare il campo **Codice destinatario**: 7 caratteri per il formato FPR12 (se il cliente riceve le fatture via PEC o non ha un codice, scrivi 0000000), 6 caratteri per FPA12 (il codice univoco dell'ufficio).
  - Con **PEC** compare il campo **PEC**, dove scrivi l'indirizzo di posta certificata.
- **Condizioni di pagamento**, **Modalità di pagamento** e **Regime fiscale**: scegli dall'elenco, oppure **Non indicato**.
- **Riferimento amministrazione**: fino a 20 caratteri.

Il campo che non serve per il canale scelto resta nascosto e conserva ciò che c'era scritto, ma non viene controllato.

### Listini fornitore
<!-- entries: contact-tab-company -->

Il blocco **Listini fornitore** elenca i listini che un fornitore pratica e che i prodotti possono citare. Quello segnato con la stella è il **preferito**.

#### Aggiungere e togliere un listino fornitore
<!-- entries: contacts-new -->

1. Premi **Aggiungi listino** e scrivi il nome (obbligatorio, fino a 100 caratteri).
2. Spunta la casella **Preferito** se è quello da usare di solito: se ne può segnare **uno solo**.
3. Premi **Salva**.

Puoi avere al massimo 50 listini. **Rimuovi** toglie un listino dall'elenco, ma se un prodotto lo usa il salvataggio viene rifiutato con il messaggio *Il listino è usato da N prodotti: toglilo prima dai prodotti*. Cambia prima quei prodotti e poi riprova.

## Carte fedeltà
<!-- entries: contact-tab-fidelity -->

La sezione **Carte fedeltà** elenca le carte del contatto. Una carta è identificata da un **codice**. Ne esistono due tipi:

- **Carta semplice**: ha solo un codice e un saldo di punti, che vive nel contatto. Ogni riga mostra il codice e i **punti**.
- **Carta avanzata**: è una carta del gruppo, con un tipo, uno stato, un eventuale credito e punti per raccolta (vedi [Carte fedeltà](manual:carte-fedelta)). La riga mostra **Carta avanzata**, il tipo, se è **Attiva** o **Disattivata**, il credito e i **Punti totali**, con il collegamento **Dettaglio carta**.

I punti si **leggono soltanto** dalla scheda: cambiano con le vendite o con una rettifica esplicita. Più contatti possono avere lo stesso codice, per esempio una famiglia sulla stessa carta.

### Aggiungere e togliere una carta
<!-- entries: contacts-new -->

1. Premi **Aggiungi carta** e scrivi il codice. Puoi avere al massimo 20 carte, ognuna al massimo 64 caratteri.
2. Premi **Salva**: la carta compare nella scheda con zero punti. Se il codice è quello di una carta avanzata già esistente, il contatto la collega.
3. Per togliere una carta premi **Rimuovi** e poi **Salva**.

Regole sui codici: non puoi ripetere lo stesso codice nello stesso contatto; un codice nuovo non può contenere il carattere `|`; un codice fatto di soli punti non è ammesso.

Se la carta ha punti, prima di toglierla compare la domanda *Rimuovere la carta…?* con il saldo: se la rimuovi e salvi, il saldo andrà perso. Per una carta avanzata, invece, la carta resta con il suo credito e i suoi punti e il cliente non sarà più associato.

### Rettificare i punti di una carta
<!-- entries: contacts-new -->

La rettifica corregge a mano il saldo di una carta semplice, per esempio per un errore o per un omaggio. Si fa dalla scheda di un contatto già salvato.

1. Premi **Rettifica punti** sulla riga della carta.
2. In **Operazione** scegli **Aggiungi punti** o **Togli punti**.
3. In **Quantità di punti** scrivi un numero intero maggiore di zero. Sotto vedi il **Nuovo saldo** che ne risulta.
4. Se vuoi, scrivi un **Motivo (facoltativo)**, fino a 200 caratteri. Non scrivere dati personali.
5. Premi **Applica**.

> [!NOTE]
> La rettifica si applica **subito**, senza premere **Salva**. Compare *Punti aggiornati* con il nuovo saldo.

Che cosa può andare storto:

- *Il saldo non può scendere sotto zero.* Hai tolto più punti di quelli che ci sono.
- *Il contatto ha più carte con questo codice: la rettifica è ambigua e non è stata fatta.* Correggi i codici e riprova.
- *È una carta avanzata: rettificala dal dettaglio della carta.* Per le carte avanzate la rettifica si fa dalla pagina della carta.
- *Esito non noto: la rettifica potrebbe essere stata applicata.* Controlla il saldo prima di riprovare, per non applicarla due volte.

## Servizi
<!-- entries: contact-tab-services -->

La sezione **Servizi** (**Servizi con durata personalizzata**) indica quanto dura ogni servizio per questo contatto, in ore e minuti.

### Impostare la durata di un servizio
<!-- entries: contacts-new -->

1. Nel campo **Aggiungi un servizio** scrivi almeno 2 lettere del nome e scegli il servizio.
2. Nel campo **Durata di** il servizio, scrivi ore e minuti, per esempio `01:30`. La durata va da 00:01 a 23:59.
3. Premi **Salva**.

Per togliere un servizio premi **Rimuovi**. Non puoi inserire lo stesso servizio due volte e il massimo è 200 servizi per contatto.

## Account
<!-- entries: contact-tab-account -->

La sezione **Account** contiene l'**E-mail di accesso** e il **Telefono di accesso**: i dati con cui il cliente è riconosciuto nelle app pubbliche.

### Compilare l'account
<!-- entries: contacts-new -->

Ognuno dei due valori può appartenere a **un solo contatto** del gruppo. Se scrivi un valore già usato da un altro contatto (anche nel cestino) compare *Valore già in uso* e il contatto non si salva: lascia il campo vuoto o usa un valore diverso. L'e-mail deve avere un formato valido; il telefono può contenere cifre, spazi e i segni `+ ( ) -`.

## Acquisti
<!-- entries: contact-tab-purchases -->

La sezione **Acquisti** compare solo per un contatto già salvato e mostra le vendite fatte a questo cliente, dalla più recente. Non si modifica: è una consultazione.

Sopra l'elenco puoi restringere per **Dal**, **Al** e **Punto vendita**. Se la data finale è precedente a quella iniziale compare *La data finale è precedente a quella iniziale.* Le caselle di riepilogo mostrano **Venduto**, **Numero vendite**, **Scontrino medio** e, se ce ne sono, i **Resi**.

Ogni riga mostra numero, data, ora, importo, azienda, punto vendita, cassa e operatore, con etichette come **Fattura**, **Annullato**, **Reso** o **Non pagato**. Clicca il numero per aprire la vendita.
