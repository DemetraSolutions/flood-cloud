---
id: strumenti-importazione-esportazione
title: Importazione ed esportazione Excel
order: 67
parent: strumenti
entries: [catalog-import-export, contacts-import-export, cards-import-export]
---

Le pagine di importazione ed esportazione (menu **Strumenti**, con un gruppo scelto) servono a lavorare sui dati del gruppo **in blocco con un file Excel (.xlsx)**, invece che una voce alla volta. Funzionano tutte nello stesso modo; vedi solo quelle che il tuo profilo può usare.

## Modello ed esportazione
<!-- entries: catalog-import-export, contacts-import-export, cards-import-export -->

Ogni pagina ha due parti per lavorare con i file:

- **Modello** (**Scarica il modello**): il file vuoto con le sole intestazioni delle colonne, pronto da compilare.
- **Esporta**: scarica i dati che hai adesso nel gruppo, nello stesso formato del modello. Serve per vedere come sono scritti e per lavorarci.

Le colonne del file si riconoscono dall'**intestazione**, non dalla posizione.

### Id o nomi nell'esportazione

Prima di esportare scegli come scrivere i riferimenti ad altri elementi (per esempio categorie, listini, aliquote o tipi di carta):

- **Id**: è la scelta consigliata. Gli id non sono mai ambigui, due elementi con lo stesso nome non si confondono.
- **Nomi**: più comodi da compilare a mano, ma se due elementi hanno lo stesso nome l'importazione dà errore.

Nel file una cella di riferimento può contenere un id o un nome, qualunque sia la scelta fatta nell'esportazione.

### Quando il file non si scarica

Mentre il file si prepara vedi **Download del file in corso…** e i pulsanti restano occupati: si scarica **un file alla volta**. Se qualcosa non va leggi il messaggio sotto il pulsante:

| Messaggio | Cosa fare |
|---|---|
| **… non si può esportare in un solo file** (supera il limite di 20.000 voci) | Il gruppo ha troppi dati per un solo file. |
| **Un'esportazione è già in corso o hai raggiunto il limite orario** | Aspetta il tempo indicato e riprova. |
| **Un'altra operazione è in corso: riprova tra poco.** | Attendi qualche istante. |
| **Non hai il permesso di scaricare il file.** | Il tuo profilo non può scaricarlo. |
| **Impossibile scaricare il file. Riprova.** | Riprova. |

## Importare un file
<!-- entries: catalog-import, contacts-import, cards-import -->

La parte **Importa** della pagina carica un file compilato. L'importazione è **tutto o niente**: se anche una sola riga ha un errore **non cambia nulla**. Per questo si fa in due tempi: prima la **verifica**, che non scrive niente, poi l'**importazione** vera.

1. Premi **Scegli il file** e seleziona il file `.xlsx` (al massimo 10 MB, 1.000 righe per foglio). Vedi il nome e la dimensione.
2. Premi **Verifica**. Il file viene controllato senza scrivere nulla (**Verifica del file in corso…**).
3. Se tutto è a posto compare **Verifica riuscita** con una tabella: per ogni foglio quante voci l'importazione **inserirebbe**, **aggiornerebbe** e, dove previsto, **cestinerebbe o eliminerebbe**, e quante resterebbero **invariate**. Finora non è stato modificato niente.
4. Se i numeri sono quelli che ti aspetti, premi **Importa**. Si apre **Importare il file?** con i conteggi: conferma con **Importa**.
5. Alla fine compare **Importazione completata**, con i conteggi reali. Le singole modifiche sono registrate nel registro attività.

Se la verifica non trova nessuna differenza, la pagina lo dice (**il file è corretto ma non cambia nulla**) e il pulsante **Importa** non compare.

Se scegli un file diverso, serve una nuova verifica. Se i dati sono cambiati tra la verifica e l'importazione, la verifica viene annullata e va rifatta.

> [!NOTE]
> Ogni ora puoi fare **20 verifiche e 6 importazioni**. Le casse lavorano su una copia locale dei dati, quindi la vendita non risente dell'importazione.

### Se il file ha errori

Se il file non va bene vedi **Il file non è stato importato** e, quando l'errore è nelle righe, l'elenco **Errori del file** con **Foglio**, **Riga**, **Colonna** e **Problema**. Puoi:

- filtrare per foglio con **Mostra il foglio**;
- **Copia l'elenco** o **Scarica l'elenco** per correggere con calma;
- correggere il file e rifare la **Verifica**. Non è stato modificato nulla.

I problemi più comuni:

| Messaggio | Cosa significa |
|---|---|
| **L'id non esiste, è nel cestino o non è raggiungibile dal tuo utente.** | Hai scritto un id sbagliato o di un'altra parte del gruppo. |
| **L'id compare più volte nel foglio.** | Una voce è ripetuta. |
| **Il valore è obbligatorio.** / **Il valore non è valido.** | Controlla la cella indicata. |
| **Il riferimento non corrisponde a nulla** | La categoria, il listino o il tipo scritti non esistono. |
| **Il riferimento è un nome che hanno più elementi: usa l'id.** | Due elementi hanno lo stesso nome. |
| **Il tuo utente non può fare questa modifica.** | Il tuo profilo non può cambiare quel dato. |
| **L'importazione richiede troppo tempo: dividi il file.** | Dividi il file in più parti. |

Altri messaggi riguardano il file nel suo insieme: non è un foglio Excel .xlsx valido, ha troppe righe o colonne, è troppo grande, è vuoto, oppure un'altra importazione sullo stesso gruppo è già in corso (**riprova tra poco**), oppure hai raggiunto il limite orario.

## Catalogo prodotti
<!-- entries: catalog-import-export -->

La pagina **Import / Export catalogo** usa **un solo file con tre fogli**: **Prodotti**, **Varianti** e **Categorie**. Serve a lavorare sul catalogo del gruppo in blocco.

L'esportazione contiene il catalogo che puoi gestire: **prodotti, servizi e varianti attivi e non nel cestino**, e le **categorie attive**. **Restano fuori** tabacchi, giochi, monopoli e gli elementi disattivati. Il catalogo si esporta fino a 20.000 prodotti o varianti e 60 punti vendita.

Le colonne dei **punti vendita** (disponibilità e postazioni di stampa) sono generate in base al gruppo e al tuo perimetro: vedi solo i punti vendita che puoi gestire.

### Regole del file del catalogo
<!-- entries: catalog-import -->

Apri **Come funziona il file** sotto la pagina per rileggere le regole. In breve:

- Il file ha tre fogli, riconosciuti dal nome in qualsiasi ordine. Un foglio mancante o senza righe viene saltato.
- Colonna **ID** vuota: **crea** una nuova voce. Con un ID: **aggiorna** la voce esistente. Un ID inesistente, nel cestino o non raggiungibile è un errore.
- Una **X** nella colonna **CANCELLAZIONE** (con l'ID) manda il prodotto **nel cestino** (si può ripristinare) ed **elimina la categoria**, ma solo se non è in uso e non ha sottocategorie.
- Una **colonna assente non modifica nulla**; una colonna presente aggiorna il dato, anche con la cella vuota dove indicato. Nelle colonne con la X (disponibile, preferito e simili) la cella vuota significa **no**, anche per le voci già esistenti.
- Le righe che non cambiano nulla non scrivono: esportare e reimportare lascia il catalogo identico.
- Le colonne dei punti vendita (**DISPO**, **POSTAZIONI SALA**, **POSTAZIONI BANCO**) hanno una colonna per ogni punto vendita: una **X** rende la voce disponibile lì; senza X non lo è più. Una colonna che non nomina un tuo punto vendita è un errore.
- Il file **non rappresenta tutto** e ciò che non rappresenta resta invariato: i testi nelle altre lingue oltre l'italiano, i prezzi con fasce e periodi (sconti, orari), i barcode oltre il primo, e i tabacchi, giochi e monopoli, che hanno la loro sincronizzazione.

> [!WARNING]
> Una **X** in **CANCELLAZIONE** cancella davvero. I prodotti vanno nel cestino e puoi ripristinarli, ma le categorie vengono **eliminate**. Controlla bene la tabella della **Verifica** (colonna **Cestinate o eliminate**) prima di confermare.

## Contatti
<!-- entries: contacts-import-export -->

La pagina **Import / Export contatti** usa **un solo foglio, Contatti**, con 35 colonne, le stesse del modello storico. Contiene **dati personali**: usa il file solo per il lavoro da fare.

L'esportazione contiene i contatti del gruppo **non nel cestino**, ordinati per nome: un solo telefono, una sola e-mail e un solo fax per colonna e, in **FIDELITY**, i soli codici delle carte (mai i punti). La colonna **CANCELLAZIONE** resta vuota. Si possono esportare fino a 20.000 contatti.

### Regole del file dei contatti
<!-- entries: contacts-import -->

- **ID** vuoto: crea un nuovo contatto. Con un ID (24 caratteri) aggiorna quello esistente. Un ID inesistente, nel cestino o di un altro gruppo è un errore.
- Una **X** in **CANCELLAZIONE** (con l'ID) manda il contatto **nel cestino**, da cui si può ripristinare: l'importazione non elimina mai un contatto in modo definitivo.
- Una colonna assente non modifica nulla; una presente aggiorna il dato, anche con la cella vuota (lo toglie). In **CLIENTE** e **FORNITORE** una X vale sì e una cella vuota no.
- Nel file storico nove intestazioni compaiono **due volte**, una per la persona e una per l'azienda (**CF**, **INDIRIZZO**, **CAP**, **CITTA**, **PROVINCIA**, **NAZIONE**, **TELEFONO**, **EMAIL**, **SCONTO %**): quella a **sinistra** di **NOME AZIENDA** è della persona, quella a **destra** è dell'azienda. Se il file ha solo le colonne dell'azienda, includi anche la colonna **NOME AZIENDA**.
- **TELEFONO**, **EMAIL** e **FAX** hanno un valore per colonna: in aggiornamento sostituisce il primo della lista e conserva gli altri. **LISTINO** accetta l'id o il nome del listino. **NASCITA** si scrive AAAA/MM/GG (anche AAAA-MM-GG).
- **FIDELITY** è l'insieme dei codici delle carte del contatto, separati da **|**. Aggiungere un codice **collega** la carta, toglierlo la **scollega**; i punti non si toccano mai.
- Il file non rappresenta tutto: restano invariati il gruppo di contatti, le note, gli account, i servizi, i listini fornitore e i telefoni, le e-mail e i fax oltre il primo.

L'importazione accetta al massimo 1.000 righe e 40 colonne. Il registro attività non contiene mai i dati del file.

## Carte fedeltà
<!-- entries: cards-import-export -->

La pagina **Import / Export carte** usa **un solo foglio, Carte**, con le colonne **CODICE**, **TIPO**, **SALDO**, **PUNTI** e **STATO**. Serve a lavorare in blocco sulle carte fedeltà avanzate.

L'esportazione contiene **tutte le carte del gruppo**, attive e disattivate, ordinate per codice, con il saldo, i punti delle raccolte (solo quelli diversi da zero) e lo stato. Si possono esportare fino a 20.000 carte.

### Regole del file delle carte
<!-- entries: cards-import -->

- Il **codice** è la chiave della carta: è obbligatorio e non può comparire due volte nel file.
- Un **codice nuovo crea la carta**: il tipo è obbligatorio (id o nome). **SALDO** (solo per i tipi prepagati) e **PUNTI** (solo raccolte del tipo, nel formato `raccolta : valore | raccolta : valore`) sono i valori iniziali.
- Un **codice esistente** cambia **solo tipo e stato**. **SALDO** e **PUNTI** devono essere vuoti o uguali ai valori attuali, altrimenti la riga è un errore: per cambiarli usa le rettifiche. Non si può cambiare il tipo di una carta con credito verso un tipo non prepagato.
- **STATO**: una X significa **attiva**, una cella vuota **disattivata**. Con la colonna assente le carte nuove sono attive e quelle esistenti non cambiano.
- Le carte **non si eliminano** dal file e **non si collegano ai contatti** (il legame si fa dal file dei contatti o dalla scheda del contatto).
