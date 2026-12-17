---
id: impostazioni-gruppo
title: Impostazioni del gruppo
order: 70
entries: [group-settings-general, group-settings-features, group-settings-integrations, group-settings-price-lists, price-lists-new, group-settings-taxes, taxes-new, group-settings-currencies, currencies-new, group-settings-measure-units, measure-units-new, group-settings-warehouse-rules, warehouse-rules-new, group-settings-fidelity-card-rules, group-settings-public-api, api-keys-new, group-settings-integrator-grants, integrator-grants-new]
---

Le **impostazioni del gruppo** raccolgono i dati e le regole che valgono per tutto il gruppo. Si trovano nella scheda del gruppo: in alto c'è il nome del gruppo, sotto una riga di sezioni da cui scegli quale aprire. Vedi solo le sezioni che il tuo profilo può consultare. Ogni sezione si salva da sola: cambiare una sezione non tocca le altre.

## Come si salvano le modifiche

Nelle sezioni con campi da compilare il pulsante **Salva** resta spento finché non cambi qualcosa. Dopo il salvataggio vedi il messaggio *Modifiche salvate.* e il pulsante si spegne di nuovo.

Se il tuo profilo non può modificare i dati, la pagina mostra il messaggio *Non hai il permesso di modificare i dati del gruppo.* e i campi sono in sola lettura.

> [!NOTE]
> Se qualcun altro ha modificato il gruppo mentre lavoravi, il salvataggio viene rifiutato con il messaggio *Il gruppo è stato modificato nel frattempo oppure non può accogliere la modifica. Ricarica i dati e riprova.* Premi **Ricarica i dati**: la pagina rilegge il gruppo e perdi le modifiche non salvate, che devi rifare.

Un campo scritto male mostra il suo messaggio sotto il campo (per esempio *Campo obbligatorio.* o *Formato non valido.*).

## Modificare i dati generali del gruppo
<!-- entries: group-settings-general -->

La sezione **Generale** contiene il nome del gruppo, la descrizione, le lingue e le impostazioni delle statistiche. Se il tuo profilo non può modificare il gruppo, i campi sono in sola lettura.

### Cambiare i dati generali
<!-- entries: price-lists-new -->

1. Apri la scheda del gruppo e scegli **Generale**.
2. Cambia i campi che ti servono.
3. Premi **Salva**.

I campi:

| Campo | Cosa scrivere |
|---|---|
| **Nome** | Obbligatorio, fino a 200 caratteri. |
| **Descrizione** | Facoltativa, fino a 1000 caratteri. Svuotandola la cancelli. |
| **Lingue del gruppo** | Scegli fino a 10 lingue. La casella **Filtra le lingue** aiuta a trovarle; sotto vedi quante ne hai scelte (per esempio *2 lingue selezionate su 10*). |

#### Le impostazioni delle statistiche

Nel riquadro **Impostazioni statistiche** trovi:

- **Orario di apertura**: l'inizio della giornata per le statistiche, nel formato ore e minuti (per esempio 06:00). Si può lasciare vuoto.
- **Comprimi le categorie dei prodotti**: nelle statistiche le categorie dei prodotti sono mostrate in forma compatta.
- **Finestra di profilazione CRM (mesi)**: un numero intero da **1 a 36**, predefinito 12. Le analisi del CRM per singola persona (segmenti, abitudini, prodotti preferiti, margine per cliente, cifre dell'anagrafica) usano solo le vendite degli ultimi N mesi prima della fine del periodo. I conteggi aggregati possono usare tutto lo storico.
- **Fasce orarie**: dividono la giornata nelle statistiche.

#### Gestire le fasce orarie

Le fasce sono ore intere, senza sovrapposizioni, e insieme devono coprire **tutta la giornata**. Una fascia può attraversare la mezzanotte. Puoi averne al massimo 48.

- Per aggiungerne una premi **Aggiungi una fascia**: la nuova fascia parte da dove finisce l'ultima e dura un'ora. Poi scegli le ore in **Fascia N: dalle** e **Fascia N: alle**.
- Per toglierne una premi **Rimuovi** accanto alla fascia.
- Se non indichi nessuna fascia valgono quattro fasce di 6 ore: 00-06, 06-12, 12-18 e 18-24.

Se le fasce non sono corrette, il campo avvisa: *La fascia si sovrappone a un'altra.* oppure *Le fasce devono coprire tutte le 24 ore.* Correggi le ore e salva di nuovo.

### Il gruppo demo
<!-- entries: dealers -->

La casella **Gruppo demo** indica che il gruppo è un gruppo demo, usato per prove e dimostrazioni.

## Attivare o disattivare le funzioni del gruppo
<!-- entries: group-settings-features -->

La sezione **Funzioni** elenca i moduli che il gruppo può usare. Alcune voci del backoffice compaiono solo se la funzione è attiva: per esempio lo **Stato tavoli** e le **Prenotazioni tavoli** si vedono solo con **Sale e tavoli** attiva.

Se il tuo profilo non può cambiarle, vedi l'elenco in sola lettura.

Le funzioni disponibili sono:

| Funzione | A cosa serve |
|---|---|
| **Cassa** | Cassa di punto vendita: vendite, scontrini e stampa fiscale. |
| **Sale e tavoli** | Sale e tavoli di un locale, con il servizio al tavolo. |
| **Ordinazioni** | Ordinazioni di clienti e camerieri (self-ordering, terminali palmari). |
| **Magazzino** | Giacenze, movimenti, inventari e documenti. |
| **Tabacchi, giochi e monopoli** | Gestione specifica di tabacchi, giochi e generi di monopolio. |
| **Varianti dei prodotti** | Varianti (taglie, gusti e simili) sotto un unico prodotto. |
| **Servizi** | Servizi venduti a tempo o per operatore, accanto ai beni. |
| **Appuntamenti** | Appuntamenti e prenotazioni con calendario. |
| **App clienti** | L'app per i clienti: ordini e fedeltà dallo smartphone del cliente. |
| **Media** | File multimediali (immagini e video) collegati a prodotti e schermi. |
| **Email** | Invio di email dalla piattaforma (ricevute, notifiche, report). |
| **Bilance** | Collegamento delle bilance alla cassa. |
| **Consegne** | Ordini con consegna a domicilio e da asporto. |
| **Reparti automatici** | Assegnazione automatica dei reparti ai prodotti. |
| **Prodotti avanzati** | Dati avanzati dei prodotti (composizione, allergeni, attributi estesi). |
| **Tracciabilità di lotti e matricole** | Lotti, scadenze e matricole nella giacenza dei prodotti. Per accenderla serve il **Magazzino** e la cassa nuova in tutti i punti vendita: vedi [Lotti, scadenze e matricole](manual:catalogo-lotti-seriali). |

### Cambiare le funzioni
<!-- entries: groups -->

1. Apri **Funzioni**.
2. Spunta le funzioni da attivare e togli la spunta a quelle da spegnere.
3. Premi **Salva**.

## Collegare le integrazioni con servizi esterni
<!-- entries: group-settings-integrations -->

La sezione **Integrazioni** collega il gruppo a servizi esterni: **Yellgo**, **LeggiMenu**, **Plateform**, **Cooperto**, **QodeUp** e **StatManager**. Se il tuo profilo non può cambiarle, la sezione è in sola lettura.

Per ogni servizio c'è una spunta (acceso o spento) e lo stato della chiave: **Chiave impostata** oppure **Chiave non impostata**.

Quando accendi un'integrazione che non ha una chiave, **il sistema ne genera una da sé** al salvataggio: non devi inventarla. La chiave va poi comunicata al provider.

### Gestire le integrazioni
<!-- entries: groups -->

#### Accendere o spegnere un'integrazione

1. Spunta o togli la spunta al servizio.
2. Premi **Salva**.

Se accendi un servizio senza chiave, dopo il salvataggio lo stato diventa **Chiave impostata**: la chiave è quella generata dal sistema.

#### Vedere e copiare la chiave di un servizio

Solo l'amministratore di piattaforma e il rivenditore (dealer) possono vedere le chiavi.

1. Accanto al servizio premi **Mostra chiave** (compare solo se la chiave è impostata).
2. Nella finestra *Chiave dell'integrazione* leggi la chiave, in un campo di sola lettura.
3. Premi **Copia** per copiarla negli appunti: compare il messaggio *Chiave copiata negli appunti.*
4. Premi **Chiudi**.

Alla chiusura la chiave sparisce dalla pagina: per rivederla premi di nuovo **Mostra chiave**. Se la chiave non si può leggere (per esempio perché non hai il permesso, o per troppe richieste ravvicinate) la finestra mostra il motivo.

> [!WARNING]
> Comunica la chiave solo al provider del servizio: chiunque la conosca può usare l'integrazione.

#### Impostare la chiave di un servizio

1. Accanto al servizio premi **Imposta chiave**.
2. Nella finestra scrivi la **Chiave**: da 16 a 256 caratteri, senza spazi. Mentre scrivi il testo è nascosto.
3. Premi **Salva**.

La chiave si salva subito, senza bisogno di premere **Salva** nella pagina, e compare il messaggio *Chiave di … salvata.* La chiave nuova sostituisce la vecchia. Una chiave troppo corta, troppo lunga o con caratteri non ammessi mostra l'errore nel campo.

#### Rigenerare la chiave di un servizio acceso

Su un servizio **acceso** il pulsante si chiama **Rigenera chiave**.

1. Premi **Rigenera chiave** accanto al servizio.
2. Leggi l'avviso e conferma con **Rigenera chiave** nella finestra *Rigenera la chiave*.

Il sistema genera subito una chiave nuova e compare il messaggio *Chiave di … rigenerata.*

> [!WARNING]
> La chiave attuale smette di funzionare subito: comunica la nuova al provider con **Mostra chiave**.

#### Rimuovere la chiave di un servizio spento

1. Premi **Rimuovi chiave** accanto al servizio (compare solo se il servizio è spento e la chiave è impostata).
2. Conferma con **Rimuovi chiave** nella finestra *Rimuovi la chiave*.

> [!WARNING]
> L'integrazione non funziona finché non imposti un'altra chiave. Se ti serve ancora, tieni a portata di mano la chiave del servizio prima di rimuoverla: dopo la rimozione non si può rileggere.
