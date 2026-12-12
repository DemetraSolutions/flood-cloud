---
id: aziende-schede
title: Schede dell'azienda
order: 21
parent: aziende
entries: [company-tab-eInvoicing, company-tab-invoiceNumbering, company-tab-bankAccounts, company-tab-mealVoucherIssuers, company-tab-customerApp, company-tab-media]
---

Oltre alla scheda **Generale** (spiegata nel capitolo [Aziende](manual:aziende#compilare-la-scheda-generale)), la pagina di un'azienda ha altre schede. Ognuna contiene un gruppo di dati. Le schede che vedi dipendono dai moduli attivi nel tuo gruppo e dal tuo profilo.

## Salvare le modifiche delle schede
<!-- entries: companies-update -->

Le modifiche di tutte le schede si salvano insieme con **Salva**. Tutto ciò che cambi in una scheda è una bozza finché non clicchi **Salva**. Una scheda con modifiche non salvate mostra **Non salvata**.

## Impostare la fattura elettronica
<!-- entries: company-tab-eInvoicing -->

La scheda **Fattura elettronica** contiene i dati che servono alla fatturazione elettronica dell'azienda.

**Trasmissione**

- **Hub di fatturazione**: il servizio attraverso cui l'azienda invia le fatture elettroniche (per esempio **Aruba**).
- **Paese del trasmittente** e **Codice del trasmittente**.

**Destinatario**

- **PEC** (un indirizzo di posta elettronica certificata).
- **Codice destinatario**.
- **Codice EORI**.
- **Regime fiscale**: scegli dall'elenco.

**Albo professionale** (solo per chi è iscritto a un albo)

- **Albo**, **Numero di iscrizione**, **Provincia di iscrizione** e **Data di iscrizione**.

**Registro delle imprese (REA)**

- **Ufficio**, **Numero REA**.
- **Capitale sociale**.
- **Soci**: **Socio unico** oppure **Più soci**.
- **Stato di liquidazione**: **In liquidazione** oppure **Non in liquidazione**.

> [!NOTE]
> Se qualche elenco non si carica, la pagina avvisa con **Alcuni elenchi non si sono caricati: i campi mostrano solo i valori già salvati.** Ricarica la pagina e riprova.

### Compilare la fattura elettronica
<!-- entries: companies-update -->

I campi sono tutti facoltativi nel modulo: compila quelli richiesti dal tuo commercialista o dal tuo regime.

- **Hub di fatturazione**, **Paese del trasmittente** e **Codice del trasmittente** possono essere in grigio: in quel caso non puoi modificarli.
- **Capitale sociale**: scrivi un numero con al massimo due decimali, con il punto (per esempio `10000.50`). Se lo scrivi in un altro formato compare un errore sul campo.
- Per togliere un valore scelto da un elenco, seleziona **Nessuno**.

## Numerare le fatture
<!-- entries: company-tab-invoiceNumbering -->

La scheda **Numerazione fatture** decide come le fatture dell'azienda vengono numerate.

**Serie**

- **Posizione della serie**: la serie può stare **Prima del numero** (prefisso) oppure **Dopo il numero** (suffisso).
- **Ultimo numero fattura**: il numero **da cui riparte la numerazione**.
- L'elenco delle serie: ogni riga ha il **Nome** e la casella **Serie N: predefinita per la cassa** (con il numero della riga). **Una sola** serie è quella della cassa.

**Opzioni**

- **Righe di sconto**: mostra gli sconti come righe separate nella fattura.
- **Ricerca Cerved**: mostra la ricerca Cerved nell'anagrafica dei contatti.

Le serie di questa scheda sono quelle del campo **Prefisso/Suffisso** della scheda Generale di ogni punto vendita dell'azienda.

### Cambiare la numerazione
<!-- entries: companies-update -->

- **Ultimo numero fattura**: si scrivono solo cifre (fino a 10).
- Il **Nome** di una serie è obbligatorio (massimo 50 caratteri). Se spunti **Serie N: predefinita per la cassa** su un'altra serie, la precedente si deseleziona da sola.
- **Aggiungi una serie** aggiunge una riga (fino a 50 serie); **Rimuovi** toglie la riga.
- Se la casella **Ricerca Cerved** è in grigio non puoi cambiarla.

> [!WARNING]
> Cambiare **Ultimo numero fattura** sposta il punto da cui continua la numerazione: modificalo solo se sai quale numero deve avere la prossima fattura, per non creare buchi o doppioni nella numerazione.

Una nuova serie compare nei punti vendita solo dopo averla salvata.

## Registrare i conti bancari
<!-- entries: company-tab-bankAccounts -->

La scheda **Banche** elenca i conti bancari dell'azienda, con **Banca**, **IBAN**, **ABI**, **CAB**, **BIC** e la casella **Conto N: predefinito** (con il numero della riga): un **solo** conto è quello predefinito. Se non ce ne sono vedi **Nessun conto bancario.**

### Aggiungere e togliere i conti
<!-- entries: companies-update -->

Per aggiungere un conto clicca **Aggiungi un conto** (fino a 20 conti) e compila la riga:

- **Banca**: il nome della banca (facoltativo).
- **IBAN**: obbligatorio. Puoi scriverlo con o senza spazi: viene ordinato da solo. Se il codice di controllo non risulta corretto, sotto il campo compare l'avviso **Attenzione: il codice di controllo dell'IBAN non risulta corretto.** Un IBAN non valido viene rifiutato al salvataggio, con un errore sul campo.
- **ABI**, **CAB** e **BIC** (facoltativi).
- **Conto N: predefinito**: spunta la casella per rendere il conto quello predefinito. Se ne scegli un altro, il precedente si deseleziona.

Con **Rimuovi** togli la riga. Come per le altre schede, il conto è aggiunto o tolto davvero solo quando clicchi **Salva**.

## Configurare gli emettitori di buoni pasto
<!-- entries: company-tab-mealVoucherIssuers -->

La scheda **Buoni pasto** elenca gli emettitori di buoni pasto che l'azienda accetta (per esempio una società di buoni pasto), ognuno con il nome e i **tagli**, cioè i valori dei buoni. Un taglio **vuoto** indica un **importo libero**: l'emittente accetta qualunque cifra. Se non ci sono emettitori vedi **Nessun emittente di buoni pasto.**

### Aggiungere gli emettitori e i tagli
<!-- entries: companies-update -->

1. Clicca **Aggiungi un emittente** (fino a 50).
2. Scrivi il **Nome dell'emittente** (obbligatorio, massimo 100 caratteri).
3. Aggiungi i tagli con **Aggiungi un taglio** (fino a 50 per emittente). Scrivi ogni importo come numero; lascia vuoto un taglio per un importo libero.
4. Clicca **Salva**.

Con **Rimuovi** accanto a un taglio togli quel taglio; con **Rimuovi** in fondo alla riga togli l'intero emittente.

> [!TIP]
> Scrivi gli importi senza simbolo di valuta (per esempio `5` o `7.5`). Non usare numeri negativi.

## Impostare l'app clienti e l'e-commerce
<!-- entries: company-tab-customerApp -->

La scheda **App clienti ed e-commerce** controlla come l'azienda si presenta nell'app per i clienti e nel negozio online.

**App clienti**

- **Accesso e registrazione**: permette ai clienti di accedere e registrarsi.
- **Pagina della privacy** e **Pagina dei termini**: mostrano le rispettive pagine nell'app.

**E-commerce**

- **E-commerce attivo**: accende o spegne la vendita online.
- **Listino**: il listino usato per i prezzi online.
- **Quantità rimanente mostrata**: sotto questa quantità l'app mostra quanti pezzi restano; con `0` non la mostra mai.

**Ordine minimo**

Per ogni valuta del gruppo compare un campo **Ordine minimo in** *valuta*: l'importo minimo dell'ordine. Se il gruppo non ha valute vedi **Nessuna valuta disponibile.**

**Visualizzazione**

Una serie di caselle decide che cosa si vede e che cosa si può fare nell'app: per esempio **Mostra la disponibilità dei prodotti**, **Accetta ordini di prodotti esauriti**, **Modalità catalogo (senza ordini)**, **Nascondi i prezzi**, **Consenti l'acquisto senza registrazione**, **Lista dei desideri**, le immagini di prodotti, categorie e marche, i menu delle categorie e delle marche, i widget dei prodotti in evidenza e **Fidelity nell'app**.

### Cambiare l'app clienti e l'e-commerce
<!-- entries: companies-update -->

Spunta le caselle che vuoi attive, scrivi i valori e clicca **Salva**. Nel campo **Quantità rimanente mostrata** scrivi `0` per non mostrare mai quanti pezzi restano. Se il listino che scegli non è del gruppo, il salvataggio è rifiutato.

## Caricare i loghi e i file dell'azienda
<!-- entries: company-tab-media -->

La scheda **Media** contiene i file collegati all'azienda.

**File**

- **Nome del file interno** e **URL esterno**: due campi di testo, il primo per il nome di un file, il secondo per un indirizzo web (URL).

**Logo dell'app clienti**

Ci sono due logo: **Logo per il tema chiaro** e **Logo per il tema scuro**. Se un logo non è stato scelto vedi **Nessun logo**.

### Scegliere e caricare i loghi
<!-- entries: companies-update -->

1. Clicca **Scegli** sul logo che vuoi impostare.
2. Nella finestra **Scegli un'immagine** cerca un'immagine già caricata con **Cerca un'immagine**, oppure, se il pulsante c'è, clicca **Carica immagine** per caricarne una nuova dal tuo computer (formati JPEG, PNG o WebP, fino a 10 MB). Dopo il caricamento compare **Immagine caricata.** L'immagine caricata da qui appartiene all'azienda. Gli amministratori di azienda e di punto vendita vedono anche le immagini condivise da tutto il gruppo. Le immagini si gestiscono dai [Media](manual:media).
3. Clicca l'immagine che vuoi usare: la finestra si chiude e il logo è scelto.
4. Clicca **Salva** per confermare. Finché non salvi, il logo resta una bozza.

Per togliere un logo clicca **Rimuovi** accanto al logo e poi **Salva**.

Se il caricamento non riesce vedi uno di questi messaggi:

| Messaggio | Che cosa fare |
|---|---|
| Il file supera i 10 MB. | Riduci le dimensioni dell'immagine. |
| Formato non supportato: servono immagini JPEG, PNG o WebP. | Converti l'immagine in uno dei tre formati. |
| Il file non è un'immagine valida o è troppo grande per le dimensioni ammesse. | Usa un'altra immagine o ridimensionala. |
| Troppi caricamenti: riprova più tardi. | Attendi qualche istante (il messaggio può indicare quanti secondi). |
| Il caricamento non è disponibile in questo momento: riprova più tardi. | Riprova dopo qualche minuto. |
