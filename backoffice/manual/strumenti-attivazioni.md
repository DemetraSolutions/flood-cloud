---
id: strumenti-attivazioni
title: Attivazioni
order: 62
parent: strumenti
entries: [activations, activations-invoices, activations-detail, dealers]
---

La pagina **Attivazioni** ti dice **quanto Flood deve fatturare a ogni rivenditore**: le attivazioni dei punti vendita del mese precedente e la rata dei rinnovi dell'anno. Gli importi sono in euro, **IVA esclusa**. Ha due viste, scelte con le schede **Fatture del mese** e **Dettaglio attivazioni**.

## Fatture del mese
<!-- entries: activations-invoices -->

Questa vista riassume, per ogni rivenditore, che cosa va in fattura nel mese scelto.

1. Scegli il mese in **Mese delle fatture** (formato AAAA-MM). All'apertura è il mese in corso.
2. Leggi la frase sotto il campo: ti dice quali mesi stai guardando. Per esempio, per le fatture di giugno vedi le **attivazioni di maggio** e la **rata di giugno dei rinnovi** dell'anno.
3. Controlla la tabella **Riepilogo per rivenditore**.

La tabella ha una riga per rivenditore, con queste colonne:

| Colonna | Che cosa è |
|---|---|
| **Rivenditore** | Il nome, che è anche il collegamento al prospetto |
| **Attivazioni** | Quanti punti vendita sono stati attivati nel mese |
| **Fattura attivazioni** | L'importo da fatturare per quelle attivazioni |
| **Rata rinnovi** | La rata del mese dei rinnovi dell'anno |
| **Totale del mese** | Attivazioni più rinnovi |
| **Proiezione a 12 mesi** | Quanto varrebbero le attivazioni su un anno intero |
| **Stato** | **Aperto** (calcolato ora) o **Chiuso** (importi fissati) |
| **Segnalazioni** | Quante righe richiedono un controllo |

In fondo c'è la riga **Totale**. Se il mese non ha nulla da fatturare vedi **Nessun rivenditore**.

> [!NOTE]
> Finché il mese è **Aperto** gli importi sono calcolati **in tempo reale** con i dati e i prezzi di adesso: se cambiano, cambiano anche loro. Un mese **Chiuso** invece non cambia più.

### Il prospetto di un rivenditore

Clicca sul nome di un rivenditore per aprire il suo prospetto. In alto trovi **Stampa**, **Scarica CSV** e **Torna al riepilogo**. Il prospetto ha due schede:

- **Attivazioni del mese**: i punti vendita attivati nel mese precedente. Ognuno paga il canone mensile per i mesi che mancano a dicembre, escluso il mese di attivazione.
- **Rinnovi**: la rata del mese dei rinnovi, cioè un dodicesimo del canone annuo dei punti vendita attivati entro il 31 dicembre dell'anno prima.

Ogni scheda mostra i totali (**Punti vendita**, **Importo da fatturare**), un elenco **Listino applicato** da aprire se vuoi vedere i prezzi usati, e le tabelle per gruppo e azienda con punto vendita, data di attivazione, piano, le voci del canone e le eventuali segnalazioni. Se ci sono molte righe, usa la paginazione in fondo.

### Segnalazioni

Sotto **Segnalazioni** (o nelle note di ogni riga) trovi dei bollini che dicono se una riga merita attenzione:

- **Piano senza prezzo**: il piano del punto vendita non ha un prezzo, quindi vale zero. Controlla il listino.
- **Data di attivazione stimata**: la data non è registrata e viene ricavata in modo approssimato.
- **Scaduto**, **Gruppo sospeso**, **Azienda disabilitata**: informazioni sul punto vendita, non errori della pagina.

I due controlli **Piano senza prezzo** e **Data di attivazione stimata** sono quelli evidenziati in giallo.

### Stampare e scaricare

Con **Stampa** stampi la pagina (i comandi non compaiono sulla carta). Con **Scarica CSV** scarichi il prospetto del rivenditore in un file da aprire con un foglio di calcolo. Se il file è troppo grande o hai fatto troppe richieste, vedi un messaggio e riprovi dopo qualche istante.

## Chiudere il mese e congelare i rinnovi
<!-- entries: dealers -->

In **Fatture del mese** compaiono quattro pulsanti sotto **Chiusura del mese**. Servono a fissare gli importi, in modo che non cambino più se poi cambiano i dati o il listino.

**Congela base rinnovi AAAA** salva i punti vendita e i prezzi che servono alle rate dei rinnovi di quell'anno. **Sblocca base rinnovi AAAA** la riporta a essere calcolata in tempo reale. **Chiudi mese** salva le righe e gli importi di tutti i rivenditori. **Riapri mese** le elimina e il mese torna a essere calcolato in tempo reale.

Per chiudere un mese:

1. Premi **Congela base rinnovi AAAA** e conferma con **Congela**. Finché la base non è congelata, **Chiudi mese** è spento e la pagina ti avvisa: **Per chiudere il mese congela prima la base dei rinnovi**.
2. Premi **Chiudi mese** e conferma con **Chiudi mese**. Compare **Mese … chiuso.**

Cosa succede dopo, e cosa non puoi fare:

- Puoi **riaprire il mese** più avanti, ma gli importi salvati vengono **eliminati** e il mese torna in tempo reale.
- Puoi **sbloccare la base** dei rinnovi solo se **nessun mese dell'anno è chiuso**: se uno lo è, riaprilo prima.
- Non puoi chiudere un mese che **non è ancora iniziato** né congelare la base di un anno futuro.
- Non puoi congelare la base se non c'è nessun punto vendita da congelare.
- Se un rivenditore ha troppi punti vendita per salvare il mese, il mese non si può chiudere.
- Se l'operazione non è possibile nello stato attuale, un avviso rosso sopra la tabella spiega il motivo; per esempio **Il mese è già chiuso** o **La base dei rinnovi è già congelata**.

> [!WARNING]
> Chiudere un mese fissa gli importi che poi fatturi. Prima di chiudere controlla le **Segnalazioni** e ricontrolla il listino: dopo la chiusura le modifiche non cambiano più il mese, a meno di riaprirlo.

## Dettaglio attivazioni
<!-- entries: activations-detail -->

Il **Dettaglio attivazioni** elenca **tutti i punti vendita attivati nel periodo**, con le voci attive e come si compone il prezzo. È un'analisi calcolata **adesso** con i dati e i prezzi di adesso: **non è una fattura**.

1. Scegli il periodo con **Dal mese** e **Al mese**. Se lasci **Dal mese** vuoto vedi tutte le attivazioni dall'inizio fino al mese finale.
2. Leggi i totali in cima: **Punti vendita attivati**, **Canone mensile totale**, **Importo anno AAAA**, **Proiezione a 12 mesi** e, se ci sono, le **Segnalazioni**.
3. Scorri le schede dei punti vendita: ognuna indica gruppo, azienda e punto vendita, **Attivato il**, **Piano**, **Mesi**, **Importo**, **Proiezione a 12 mesi** e la tabella **Composizione del canone mensile** con voce, quantità, prezzo unitario e importo.

L'**Importo anno AAAA** tiene conto del mese di attivazione: i mesi pesano solo per le attivazioni dell'anno in corso (le attivazioni degli anni precedenti valgono per intero).

Errori nei campi del periodo:

- **Indica un mese valido (AAAA-MM, dal 2020 al 2100).**
- **Il mese finale non può precedere quello iniziale.**
- **Impossibile caricare il dettaglio delle attivazioni**: usa **Riprova**.
- **Troppi punti vendita per mostrarli in un solo elenco: restringi il periodo o filtra per rivenditore.**

Con **Stampa** stampi la pagina e con **Scarica CSV** scarichi il file del periodo scelto (se i punti vendita sono troppi per un solo file, restringi il periodo). Sotto l'elenco puoi scegliere quante schede vedere per pagina.

### Filtrare per rivenditore
<!-- entries: dealers -->

Nel dettaglio puoi restringere l'elenco a un solo rivenditore con il filtro **Rivenditore** (la scelta **Tutti i rivenditori** toglie il filtro; **Senza rivenditore** mostra i gruppi che non ne hanno uno). Nelle schede, il nome del rivenditore compare davanti al gruppo. Se vedi il messaggio che ci sono troppi punti vendita, il filtro è il modo più rapido per restringere l'elenco.
