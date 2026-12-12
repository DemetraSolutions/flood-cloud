---
id: punti-vendita-schede
title: Schede del punto vendita
order: 23
parent: punti-vendita
entries: [place-tab-devices, place-tab-printStations, place-tab-rooms, place-tab-storages, place-tab-openingHours, place-tab-media, place-tab-integrations]
---

Nella pagina di un punto vendita, accanto alla scheda **Generale** (vedi [Punti vendita](manual:punti-vendita#compilare-la-scheda-generale)), trovi le schede di questo capitolo. Le schede che vedi dipendono dal tuo profilo e dai moduli attivi nel gruppo.

## Salvare le modifiche delle schede
<!-- entries: places-update -->

Tutto ciò che cambi in una scheda è una **bozza** finché non clicchi **Salva** in fondo alla pagina: il salvataggio scrive insieme tutte le schede modificate. Una scheda con modifiche non salvate mostra **Non salvata**.

## Configurare i dispositivi
<!-- entries: place-tab-devices -->

La scheda **Dispositivi** elenca le casse, i palmari e gli altri apparecchi del punto vendita. Ogni dispositivo è una scheda con il nome, il tipo (**Postazione cassa**, **Palmare**, **Postazione banco comanda**, **Postazione di sala**, **Self ordering**, **Lista attesa**, **Display esterno**, **Kiosk** o **Stampante tabacchi**) e, se è il principale, l'etichetta **Server**. Con **Mostra** apri un dispositivo e con **Nascondi** lo richiudi.

> [!NOTE]
> È sempre necessario configurare **un unico dispositivo come SERVER**. Questo sarà il dispositivo principale del punto vendita.

**Che cosa compare in un dispositivo**

I blocchi cambiano con il tipo di dispositivo; ciò che non serve a quel tipo resta nascosto.

| Blocco | Campi principali | Per quali dispositivi |
|---|---|---|
| **Stampante fiscale** | **Driver stampante fiscale**, **Host**, **Numero seriale**, **Epson protocollo 17**, **Epson E-receipt**, **Arrotondamento DL N. 50/2017** | cassa, stampante tabacchi |
| **Stampante secondaria** | **Driver stampante secondaria**, **Host Secondario** | cassa |
| **Cassa automatica collegata** | **Driver cassa automatica**, **Host Cassa Automatica**, **Nome Utente**, **Password** | cassa, kiosk |
| **POS Protocollo 17** e **POS Dojo** | **IP**, **Port**, **Terminal ID** | cassa, kiosk, self ordering |
| **Display esterno collegato** | il display collegato | cassa, kiosk |
| **Stampante seconda azienda collegata** | la stampante collegata | cassa (se il gruppo usa il modulo tabacchi) |
| **Gruppo preferiti** | il gruppo di preferiti usato | cassa, palmare, banco comanda, sala |
| **Postazioni comanda** | le postazioni di stampa associate, più **Stampa sempre prodotti singoli da banco (Cassa)** e **Stampa sempre prodotti singoli da tavoli** | cassa, palmare, banco comanda, sala, self ordering, kiosk |
| **Configurazione bilancia con protocollo Dialog02/04** | **IP**, **Porta**, **Invio prezzo al Kg alla bilancia**, più la **Regola prezzo** per leggere il codice a barre di una bilancia non integrata | cassa |

In ogni dispositivo trovi anche **MultiSafepay** (con le caselle **MultiSafepay App-to-App** e **MultiSafepay QR Code** e l'elenco dei **Terminali MultiSafepay**, ognuno con **Terminal ID** e **Nome terminale**) e **Satispay** (**Pagamenti Satispay**).

**Nome utente e password** della cassa automatica non si possono rileggere dopo il salvataggio: il campo mostra solo se sono **impostata** o **non impostata**.

### Aggiungere e modificare i dispositivi
<!-- entries: places-update -->

**Aggiungere un dispositivo**

1. Clicca **Aggiungi dispositivo**: si apre la scheda del nuovo dispositivo.
2. Scrivi il **Nome dispositivo** (obbligatorio, massimo 100 caratteri).
3. Scegli il **Tipo dispositivo**. I tipi che puoi scegliere dipendono dal piano del punto vendita e dai moduli del gruppo.
4. Spunta **Server** se è il dispositivo principale: scegliendolo, gli altri dispositivi smettono di esserlo.
5. Compila i blocchi che compaiono e clicca **Salva**.

**Modificare, copiare, eliminare**

- **Modifica** apre il dispositivo; **Chiudi** lo richiude.
- **Copia** crea un nuovo dispositivo con gli stessi dati e il nome seguito da **(copia)**. La copia **non** è un server e **non** porta con sé l'identificativo né le credenziali (nome utente e password): reinseriscile.
- **Elimina** toglie il dispositivo dall'elenco. Anche l'eliminazione diventa effettiva solo con **Salva**. Se il dispositivo risulta **in uso** dalla cassa, il salvataggio è rifiutato: riprova quando non è più in uso. Quando elimini un dispositivo, i collegamenti che altri dispositivi e le sale avevano con lui vengono tolti.
- I **Terminali MultiSafepay** sono al massimo 20; un terminale si toglie con **Rimuovi**.

Per collegare un dispositivo a una postazione comanda, a un display esterno o a una stampante, quell'elemento deve essere già **salvato**: se vedi **Nessuna postazione comanda salvata: aggiungila nella scheda Postazioni comanda**, salva prima la postazione.

Per **nome utente e password** della cassa automatica usa **Cambia** o **Imposta** per scrivere un nuovo valore; con **Rimuovi** il valore **verrà rimosso al salvataggio** (puoi tornare indietro con **Annulla la rimozione**).

Se l'elenco contiene un dispositivo senza identificativo, vedi **L'elenco contiene un dispositivo senza identificativo e non si può modificare: è mostrato in sola lettura.** In quel caso non puoi cambiare i dispositivi da qui.

## Configurare le postazioni comanda
<!-- entries: place-tab-printStations -->

La scheda **Postazioni comanda** definisce le stampanti che ricevono le comande e i centri di produzione. Ogni postazione ha **Nome**, **Host**, **Driver**, **Numero Buzz**, **Numero Buzz (Storno)** e le opzioni **Stampa sotto sopra** e **Stampa singola per uscita**; ogni centro di produzione ha il **Nome** e la **Capienza**. Il **Riepilogo** mostra per ogni postazione quali altre postazioni e quali categorie prodotto sono collegate (**Per postazioni comanda**, **Per categorie prodotto**).

Le postazioni salvate si collegano ai dispositivi (scheda **Dispositivi**) e alle sale (scheda **Sale**).

### Aggiungere postazioni e centri di produzione
<!-- entries: places-update -->

**Postazioni comanda**

1. Clicca **Aggiungi postazione comanda**.
2. Compila **Nome** e **Host** (obbligatori), scegli il **Driver** e, se serve, **Numero Buzz** e **Numero Buzz (Storno)**.
3. Spunta le opzioni che ti servono: **Stampa sotto sopra** e **Stampa singola per uscita**.
4. Clicca **Salva**.

Una postazione si toglie con **Rimuovi la postazione** *nome*.

**Centri di produzione**

Con **Aggiungi centro di produzione** aggiungi un centro con il **Nome** (obbligatorio) e la **Capienza**.

Se un elenco contiene una voce senza identificativo viene mostrato in sola lettura, con un avviso.

## Creare sale e tavoli
<!-- entries: place-tab-rooms -->

La scheda **Sale** contiene le sale del locale e i loro tavoli (per il servizio al tavolo). Ogni sala ha le sue impostazioni:

- **Listino**, **Servizio %** e **Aliquota servizio**;
- **Dispositivo associato**: lega la sala a una cassa;
- **Visibilità su palmare**, **Richiedi coperti all'apertura tavolo**, **Coperto obbligatorio**, **Servizio automatico**, **Richiedi listino all'apertura tavolo**;
- **Postazioni di stampa associate a questa sala**.

Sotto **Tavoli** trovi i tavoli della sala, ognuno con il **Nome tavolo** e il numero di **Posti**.

### Aggiungere sale e tavoli
<!-- entries: places-update -->

**Aggiungere una sala**

1. Nel blocco **Aggiungi sala** scrivi il **Nome sala** e clicca **Aggiungi**. Il nome deve essere unico: altrimenti vedi **Nome sala già in uso**.
2. Compare un riquadro per la nuova sala: compila le sue impostazioni.
3. Clicca **Salva**.

Le sale si possono spostare in alto e in basso con i pulsanti **Sposta in alto la sala** e **Sposta in basso la sala**, e si tolgono con **Rimuovi**. Puoi avere un numero massimo di sale: al limite vedi **Hai raggiunto il numero massimo di sale**.

**Aggiungere i tavoli**

Nel riquadro di una sala, sotto **Tavoli**, scrivi il **Nome tavolo** e il numero di **Posti**. Per creare più tavoli in una volta indica **Da** e **A**: i tavoli prendono come nome i numeri dell'intervallo. Se **Da** è maggiore di **A** vedi **Intervallo non valido: «Da» non può essere maggiore di «A».** Se qualche nome esiste già vedi **Alcuni nomi dell'intervallo sono già in uso.** Esistono limiti al numero di tavoli per sala e per punto vendita: se li superi la pagina te lo segnala.

**Disegnare la sala**

Il pulsante **Disegna le sale** apre l'**Editor sale e tavoli**: scegli il **Tipo** della sala (**Default** oppure **Griglia**), imposta **Larghezza** e **Altezza** in celle, poi seleziona un tavolo tra i **Tavoli da collocare** e clicca una cella della mappa per posizionarlo, oppure trascinalo. Per ogni tavolo scegli la **Forma** (**Rettangolare** o **Rotondo**) e le dimensioni. Con la tastiera: frecce per spostare, Maiusc e frecce per ridimensionare, Canc per togliere il tavolo dalla mappa. Se due tavoli si sovrappongono compare l'avviso **Alcuni tavoli si sovrappongono.** **Cancella tavoli** toglie tutti i tavoli dalla mappa (restano nella sala).

## Gestire i depositi
<!-- entries: place-tab-storages -->

La scheda **Depositi** elenca i magazzini del punto vendita. Le regole sono sempre queste: **serve almeno un deposito, esattamente uno usato per la cassa e al più uno per l'e-commerce.**

- **Usa per cassa**: il deposito da cui scarica la cassa.
- **Usa per e-commerce**: il deposito per gli ordini online (compare se il gruppo usa l'e-commerce).

### Aggiungere e cambiare i depositi
<!-- entries: places-update -->

1. Clicca **Aggiungi depositi** per aggiungere una riga.
2. Scrivi il **Nome** del deposito (obbligatorio).
3. Scegli come si usa:
   - **Usa per cassa**: ce ne deve essere uno. Per cambiarlo, spunta la casella sull'altro deposito e quella del primo si toglie da sola. La casella del deposito già scelto non si può togliere.
   - **Usa per e-commerce**: ne vale al massimo uno. Spuntandone uno, gli altri si deselezionano. Per non usarne nessuno togli la spunta.
4. Clicca **Salva**.

Con **Rimuovi** accanto al deposito lo togli dall'elenco: il pulsante è spento se resta un solo deposito. La rimozione diventa effettiva con **Salva**.

Se il salvataggio viene rifiutato per una regola non rispettata, l'errore compare sull'elenco dei depositi.

## Impostare gli orari di apertura
<!-- entries: place-tab-openingHours -->

La scheda **Orari** contiene il **Fuso orario** del punto vendita e gli orari di apertura: per ogni giorno della settimana (da **Domenica** a **Sabato**) se è **Aperto** e le sue fasce **Dalle** e **Alle**. I **Giorni speciali** sono le date con orari diversi da quelli della settimana, o di chiusura (**Chiuso**).

Se il gruppo usa il modulo ristorazione trovi anche gli **Orari della consegna**, con la stessa struttura.

### Cambiare gli orari
<!-- entries: places-update -->

Per ogni giorno spunta **Aperto** e indica le fasce con **Dalle** e **Alle**. Con **Aggiungi una fascia oraria** aggiungi altre fasce nello stesso giorno (per esempio mattina e sera). Le fasce non si possono sovrapporre: altrimenti vedi **La fascia si sovrappone a un'altra.**

Per un giorno speciale clicca **Aggiungi un giorno speciale**, scegli la **Data** e indica le fasce, oppure spunta **Chiuso**. Con **Rimuovi il giorno speciale** lo togli.

Come in ogni scheda, gli orari cambiano solo dopo **Salva**.

## Caricare logo e immagini del punto vendita
<!-- entries: place-tab-media -->

La scheda **Media** contiene le **Immagini del punto vendita**: **Logo (tema chiaro)**, **Copertina (tema chiaro)**, **Logo del kiosk**, **Copertina del kiosk** e **Immagine dei prodotti senza foto (kiosk)**.

### Scegliere e caricare le immagini
<!-- entries: places-update -->

Per ognuna clicca **Scegli**, poi scegli un'immagine già presente nella libreria del gruppo o carica una nuova immagine (JPEG, PNG o WebP, fino a 10 MB; gli amministratori di azienda e di punto vendita scelgono l'**Azienda** a cui appartiene; vedi [Media](manual:media)), e infine clicca **Salva**. Con **Rimuovi** togli l'immagine. Se il caricamento non riesce, il messaggio dice il motivo: per esempio un file oltre i 10 MB, un formato non supportato, un'immagine non valida o troppi caricamenti in poco tempo.

## Collegare le integrazioni
<!-- entries: place-tab-integrations -->

La scheda **Integrazioni** ha una scheda per ogni servizio esterno collegabile al punto vendita, per esempio **Flood Pay**, **Pagamento con Qr Code**, **Pagamento Tap To Pay**, **DOJO**, **SATISPAY**, **Bizerba Retail Connector**, **Google Maps API**, **Reserve With Google**, **TS Hospitality** e **MultiSafepay**.

Le **credenziali** (chiavi e password) non si possono rileggere dopo il salvataggio: il campo mostra solo se sono **impostata** o **non impostata**.

### Cambiare le integrazioni
<!-- entries: places-update -->

- L'interruttore di ogni integrazione può essere in grigio: in quel caso non puoi cambiarlo.
- Per cambiare le credenziali usa **Cambia** o **Imposta**; con **Rimuovi** il valore **verrà rimosso al salvataggio** (**Annulla la rimozione** per tornare indietro).
- Sotto **DOJO**, **SATISPAY** e **TS Hospitality** ci sono azioni che chiamano direttamente il servizio esterno con i dati **già salvati**: se hai modifiche non salvate nella scheda, salva prima.

> [!WARNING]
> Dopo aver [duplicato un punto vendita](manual:punti-vendita#duplicare-un-punto-vendita) controlla le integrazioni: la copia usa le stesse credenziali dei pagamenti dell'originale.
