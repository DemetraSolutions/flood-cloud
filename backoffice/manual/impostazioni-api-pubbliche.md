---
id: impostazioni-api-pubbliche
title: API pubbliche e chiavi API
order: 74
parent: impostazioni-gruppo
entries: [group-settings-public-api, api-keys-new]
---

Le **API pubbliche** permettono a un programma esterno (un'integrazione, un fornitore) di leggere o scrivere i dati del gruppo senza passare dal backoffice. Ogni programma usa una **chiave API**, con i suoi permessi, le sue restrizioni, la sua scadenza e i suoi limiti. Tutto si gestisce nella sezione **API pubbliche** della scheda del gruppo.

## Accendere o spegnere le API pubbliche
<!-- entries: group-settings-public-api -->

In cima alla sezione trovi le impostazioni del gruppo:

- **API pubbliche attive**: se è spenta, **nessuna chiave del gruppo funziona**, nemmeno quelle ancora attive. Quando le API sono spente la pagina mostra l'avviso *Le API pubbliche di questo gruppo sono spente: nessuna chiave del gruppo funziona, nemmeno quelle attive, finché non vengono accese.*
- **Limiti predefiniti delle nuove chiavi** (**Richieste al minuto** e **Richieste al giorno**): una chiave creata senza limiti propri eredita questi valori.
- **Tetto del gruppo** (**Richieste al minuto del gruppo** e **Richieste al giorno del gruppo**): il limite di tutte le chiavi del gruppo sommate. Creare più chiavi non lo aumenta.

I limiti sono numeri interi: al minuto da 1 a 6000, al giorno da 1 a 10.000.000. Se il gruppo non li ha mai cambiati valgono i valori della piattaforma.

Se il tuo profilo non può cambiare queste impostazioni, i campi sono in sola lettura.

### Cambiare le impostazioni delle API pubbliche
<!-- entries: dealers -->

Modifica i campi e premi **Salva**: compare *Modifiche salvate.*

## Leggere l'elenco delle chiavi
<!-- entries: group-settings-public-api -->

Sotto le impostazioni trovi l'elenco **Chiavi API**, una riga per chiave, con:

- **Nome** e **Prefisso** (le prime lettere della chiave, per riconoscerla);
- **Permessi** e **Restrizioni** (**Nessuna** se la chiave vede tutto il gruppo);
- **Limiti** (per esempio *60 al minuto, 10000 al giorno*);
- **Scadenza** (**Nessuna** se non scade);
- **Stato**: **Attiva**, **Revocata** o **Scaduta**;
- **Creata il** e **Ultimo uso** (**Mai usata** se non ha mai fatto richieste).

L'elenco è diviso in pagine: usa i comandi sotto la tabella per spostarti e per scegliere quante righe vedere. Se non c'è nessuna chiave leggi *Questo gruppo non ha ancora chiavi API.*

## Creare una chiave API
<!-- entries: api-keys-new -->

1. Nella sezione **API pubbliche** premi **Nuova chiave**.
2. Scrivi il **Nome**: per riconoscerla, l'integrazione o il fornitore che la usa.
3. Scegli i **Permessi**, almeno uno (vedi la tabella sotto).
4. Se vuoi, imposta le **Restrizioni** e la scadenza (**Scade il**).
5. Premi **Salva**.

I permessi:

| Permesso | Cosa consente |
|---|---|
| **Punti vendita: lettura** | Elenco e dettaglio dei punti vendita. |
| **Aziende: lettura** | Elenco e dettaglio delle aziende. |
| **Lettura del catalogo** | Legge prodotti, giacenze, categorie, marche, attributi, reparti, listini, aliquote, valute e unità di misura. |
| **Scrittura del catalogo** | Crea e modifica prodotti (prezzi compresi), li cestina e li ripristina, crea, modifica ed elimina categorie. Marche, attributi, reparti e giacenze restano in sola lettura. |
| **Lettura dei contatti** | Legge contatti e gruppi di contatti, cestino compreso. Dà accesso a dati personali dei clienti. |
| **Scrittura dei contatti** | Crea, modifica, cestina e ripristina contatti. Serve anche per associare clienti alla creazione di una carta. |
| **Lettura delle carte** | Legge le carte fedeltà avanzate, con saldi e movimenti. Per vedere i clienti associati serve anche la lettura dei contatti. |
| **Scrittura delle carte** | Crea e modifica carte, registra movimenti e rettifiche. Permette di muovere credito prepagato e punti. |
| **Lettura delle vendite** | Legge elenco e dettaglio delle vendite (importi, righe, pagamenti, resi); del cliente solo l'identificativo, mai i dati personali. |
| **Lettura degli ordini** | Legge gli ordini creati dalla chiave stessa, con i dati personali del cliente. Non vede gli ordini di altri. |
| **Scrittura degli ordini** | Crea e annulla ordini (consegna, asporto, tavolo) verso i punti vendita. Non include la lettura. |
| **Lettura delle prenotazioni dei tavoli** | Legge le prenotazioni create dalla chiave stessa, con i dati personali del cliente. Non vede le prenotazioni di altri. |
| **Scrittura delle prenotazioni dei tavoli** | Crea, modifica e annulla prenotazioni dei tavoli. Non include la lettura. |

Quando scegli permessi delicati la finestra mostra un avviso: per la lettura delle vendite si consiglia di limitare la chiave ai punti vendita necessari; per la scrittura del catalogo senza restrizioni, la chiave potrà modificare l'intero catalogo del gruppo; per la scrittura di ordini o prenotazioni senza restrizioni, la chiave potrà inviarli a tutti i punti vendita del gruppo.

Gli ordini e le prenotazioni arrivati dalle API pubbliche si vedono nelle pagine **Ordini delle integrazioni** e **Prenotazioni tavoli**, con il badge **API pubbliche**.

**Restrizioni.** Sono facoltative: senza una scelta la chiave vede tutto il gruppo. Puoi limitarla a certe **Aziende** o a certi **Punti vendita** (fino a 100 per tipo); scegliendo aziende e punti vendita insieme vale l'intersezione. Le restrizioni **non limitano contatti e carte**: per quelli la chiave vale per tutto il gruppo.

**Scadenza.** In **Scade il** puoi scegliere un giorno, fino a tre anni da oggi. La chiave vale fino alla fine del giorno scelto (data UTC). Senza data non scade.

**Limiti.** Se non li cambi, la chiave eredita quelli del gruppo. Se i campi dei limiti sono bloccati, la chiave usa quelli del gruppo, come dice la finestra.

### Il segreto della chiave

Dopo il salvataggio si apre la finestra **Chiave creata** con il **segreto** della chiave.

> [!WARNING]
> Il segreto si vede **una sola volta**. Copialo subito con **Copia** e incollalo soltanto nella configurazione dell'integrazione. Non potrà essere mostrato di nuovo.

Per chiudere la finestra devi aver copiato il segreto oppure spuntare **Ho salvato il segreto in un posto sicuro**: solo allora **Chiudi** si accende. Se perdi il segreto, crea una chiave nuova e revoca quella vecchia.

Se la copia non riesce leggi *Non è stato possibile copiare: selezionalo e copialo a mano.*

Un gruppo può avere **al massimo 50 chiavi attive**. Alla cinquantunesima leggi *Il gruppo ha già 50 chiavi attive: revoca una chiave che non serve più e riprova.*

## Modificare una chiave API
<!-- entries: api-keys-new -->

1. Nell'elenco apri **Azioni** sulla riga e scegli **Modifica**.
2. Cambia nome, permessi, restrizioni o scadenza.
3. Premi **Salva**.

Il segreto non cambia e non si può rileggere. Una chiave **revocata o scaduta non si può modificare**: leggi *La chiave è stata revocata o è scaduta e non si può modificare. Se serve, creane una nuova.* Per togliere una restrizione svuota il campo; per togliere la scadenza svuota **Scade il**.

## Revocare una chiave API
<!-- entries: api-keys-new -->

1. Nell'elenco apri **Azioni** sulla riga e scegli **Revoca**.
2. Nella finestra *Revocare la chiave?* premi **Revoca**.

> [!WARNING]
> Le integrazioni che usano la chiave **smettono di funzionare subito** e la revoca **non si può annullare**. La chiave resta in elenco con stato **Revocata**. Per ripartire serve una chiave nuova.

## Vedere l'utilizzo di una chiave
<!-- entries: group-settings-public-api -->

Per capire quanto viene usata una chiave:

1. Apri **Azioni** sulla riga e scegli **Utilizzo**.
2. Scegli il periodo con **Dal** e **Al** e premi **Mostra**.

Vedi i **Totali** del periodo (richieste, errori e richieste limitate o interrotte), poi il dettaglio **Per giorno** e **Per route**. I giorni sono in orario UTC e il periodo non può superare 92 giorni. Il conteggio si aggiorna a blocchi: gli ultimi secondi possono mancare.

Gli errori possibili sono *Inserisci una data valida.*, *La data iniziale è dopo quella finale.* e *Il periodo non può superare 92 giorni.* Se la chiave non ha fatto richieste leggi *La chiave non ha fatto richieste nel periodo.*
