---
id: strumenti-attivazioni
title: Attivazioni
order: 62
parent: strumenti
entries: [activations, activations-invoices, activations-detail, activations-stats, dealers]
---

La pagina **Attivazioni** ti dice **quanto Flood deve fatturare a ogni rivenditore**: le attivazioni dei punti vendita del mese precedente e la rata dei rinnovi dell'anno. Gli importi sono in euro, **IVA esclusa**. Ha due viste, scelte con le schede **Fatture del mese** e **Dettaglio attivazioni**, e una pagina di **Statistiche** raggiungibile con il pulsante in alto o dalla voce **Statistiche attivazioni** del menu.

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

Clicca sul nome di un rivenditore per aprire il suo prospetto. In alto trovi **Stampa**, **Esporta** e **Torna al riepilogo**. Il prospetto ha due schede:

- **Attivazioni del mese**: i punti vendita attivati nel mese precedente. Ognuno paga il canone mensile per i mesi che mancano a dicembre, escluso il mese di attivazione.
- **Rinnovi**: la rata del mese dei rinnovi, cioè un dodicesimo del canone annuo dei punti vendita attivati entro il 31 dicembre dell'anno prima.

Ogni scheda mostra i totali (**Punti vendita**, **Importo da fatturare**), un elenco **Listino applicato** da aprire se vuoi vedere i prezzi usati, e le tabelle per gruppo e azienda con punto vendita, data di attivazione, piano, le voci del canone e le eventuali segnalazioni. Se ci sono molte righe, usa la paginazione in fondo.

### Gli account fLite in fattura
<!-- entries: activations-invoices -->

Oltre ai punti vendita di Flood Cloud, in fattura al rivenditore entrano anche gli **account fLite** dei suoi clienti. Ogni account fLite vale come un punto vendita, con un solo canone: **10 € al mese** per account, salvo un prezzo diverso nel **Listino** o nei **Prezzi personalizzati** del rivenditore (voce **Account fLite**).

Le regole sono quelle delle attivazioni:

- Un account creato nel mese **M** non paga il mese di creazione: entra nella fattura delle attivazioni di **M+1** e paga il canone per i mesi che mancano a dicembre, cioè **canone × (12 − mese di creazione)**. Un account creato a maggio paga quindi 7 mensilità.
- Dall'anno dopo l'account rientra nella **rata dei rinnovi**, come i punti vendita.
- Gli account **demo** non si fatturano e non compaiono in nessuna cifra: le **Statistiche attivazioni** li contano a parte.
- Gli account **disattivati** o con l'abbonamento **scaduto** si fatturano lo stesso, ma portano una segnalazione da controllare (vedi sotto).

Nel **Riepilogo per rivenditore** i conteggi e gli importi comprendono gli account fLite; sotto l'importo di **Fattura attivazioni** e di **Rata rinnovi** (e nella riga **Totale**) leggi la nota **di cui fLite: N account** con la loro parte. Nel prospetto del rivenditore gli account fLite stanno in una tabella **Account fLite** separata, con **Account (e-mail)**, **Azienda**, **Negozio**, data di creazione (**Attivato il**), voci, mesi, importo e segnalazioni; nei totali compare **Di cui account fLite**. Nel CSV c'è la colonna **Prodotto** (**Flood Cloud** o **fLite**).

### Segnalazioni

Sotto **Segnalazioni** (o nelle note di ogni riga) trovi dei bollini che dicono se una riga merita attenzione:

- **Piano senza prezzo**: il piano del punto vendita non ha un prezzo, quindi vale zero. Controlla il listino.
- **Data di attivazione stimata**: la data non è registrata e viene ricavata in modo approssimato.
- **Scaduto**, **Gruppo sospeso**, **Azienda disabilitata**: informazioni sul punto vendita, non errori della pagina.
- **Account fLite disattivato** e **Abbonamento fLite scaduto**: l'account fLite è stato fatturato lo stesso. Verifica con il cliente se deve restare attivo; per cambiare lo stato o la scadenza apri la scheda dell'account fLite.

I controlli **Piano senza prezzo**, **Data di attivazione stimata**, **Account fLite disattivato** e **Abbonamento fLite scaduto** sono quelli evidenziati in giallo.

### Stampare e scaricare

Con **Stampa** stampi la pagina (i comandi non compaiono sulla carta). Con **Esporta** scarichi il prospetto del rivenditore in un file da aprire con un foglio di calcolo, in **CSV** oppure in **Excel (XLSX)** (nel file Excel gli importi e i mesi sono numeri). Se il file è troppo grande o hai fatto troppe richieste, vedi un messaggio e riprovi dopo qualche istante.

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
2. Leggi i totali in cima: **Punti vendita e account fLite attivati**, **Canone mensile totale**, **Importo anno AAAA**, **Proiezione a 12 mesi**, **Di cui account fLite** (se ce ne sono) e, se ci sono, le **Segnalazioni**.
3. Scorri le schede dei punti vendita: ognuna indica gruppo, azienda e punto vendita, **Attivato il**, **Piano**, **Mesi**, **Importo**, **Proiezione a 12 mesi** e la tabella **Composizione del canone mensile** con voce, quantità, prezzo unitario e importo.

Gli **account fLite** compaiono tra le schede con il bollino **fLite** e il campo **Prodotto** (**Flood Cloud** o **fLite**): il titolo mostra l'e-mail dell'account, la ragione sociale e il negozio, e l'e-mail apre la scheda dell'account fLite se hai il permesso di vederla. Il **Piano** è vuoto e la composizione del canone ha la sola voce **Account fLite**. Non c'è un filtro per prodotto: per vedere solo gli account fLite scorri l'elenco o usa il CSV.

L'**Importo anno AAAA** tiene conto del mese di attivazione: i mesi pesano solo per le attivazioni dell'anno in corso (le attivazioni degli anni precedenti valgono per intero).

Errori nei campi del periodo:

- **Indica un mese valido (AAAA-MM, dal 2020 al 2100).**
- **Il mese finale non può precedere quello iniziale.**
- **Impossibile caricare il dettaglio delle attivazioni**: usa **Riprova**.
- **Troppi punti vendita per mostrarli in un solo elenco: restringi il periodo o filtra per rivenditore.**

Con **Stampa** stampi la pagina e con **Esporta** scarichi il file del periodo scelto, in CSV o in Excel (se i punti vendita sono troppi per un solo file, restringi il periodo). Sotto l'elenco puoi scegliere quante schede vedere per pagina.

### Filtrare per rivenditore
<!-- entries: dealers -->

Nel dettaglio puoi restringere l'elenco a un solo rivenditore con il filtro **Rivenditore** (la scelta **Tutti i rivenditori** toglie il filtro; **Senza rivenditore** mostra i gruppi che non ne hanno uno). Nelle schede, il nome del rivenditore compare davanti al gruppo. Se vedi il messaggio che ci sono troppi punti vendita, il filtro è il modo più rapido per restringere l'elenco.

## Statistiche attivazioni
<!-- entries: activations-stats -->

La pagina **Statistiche attivazioni** è una **fotografia di tutti i punti vendita di adesso**: non ha un periodo da scegliere. Si apre dal pulsante **Statistiche** della pagina Attivazioni o dalla voce **Statistiche attivazioni** del menu, ed è per amministratori di piattaforma e rivenditori. Il rivenditore vede solo i propri gruppi.

In alto, accanto al titolo, trovi **Torna alle attivazioni**, **Aggiorna** e **Stampa**, e l'indicazione di quando i dati sono stati calcolati. Gli importi sono in euro, **IVA esclusa**, e sono gli stessi dei prospetti: li calcola il sistema con i prezzi attuali di ogni rivenditore.

I riquadri in alto riassumono **Gruppi**, **Aziende**, **Punti vendita**, **Account fLite**, **Utenti**, **Canone mensile** e **Proiezione annua** (il canone mensile per 12). Gli account fLite non sono tra i punti vendita ma il loro canone è dentro il canone mensile. Se compare una nota sui punti vendita non contati, sono quelli con l'azienda mancante, di un altro gruppo o nel cestino; una seconda nota dice quanti account fLite **demo** sono lasciati fuori da ogni cifra.

Sotto trovi, per ogni argomento, un grafico e la **tabella con gli stessi numeri**: leggi pure solo la tabella, il dato c'è sempre.

| Sezione | Che cosa mostra |
|---|---|
| **Ricavi per categoria** | Il canone diviso in piani, dispositivi aggiuntivi, API, moduli e account fLite, con il valore annuo e la quota |
| **Punti vendita per piano** | Quanti punti vendita hanno ogni piano e quanto valgono i soli piani |
| **Voci del canone e moduli attivi** | Ogni voce sommata sui punti vendita (compresa la voce **Account fLite**), con quantità, punti vendita, importo mensile e annuo; il grafico mostra le prime dieci |
| **Integrazioni attive** | Quanti punti vendita hanno ogni integrazione attiva |
| **Dispositivi per tipo** e **Utenti per ruolo** | Quanti ce ne sono e che quota hanno |
| **Andamento degli ultimi 24 mesi** | I nuovi punti vendita e i nuovi account fLite di ogni mese e il loro canone mensile |
| **Per rivenditore** | Dal canone più alto (account fLite compresi), con le colonne **Account fLite** e **Canone fLite al mese**: il nome apre il prospetto del rivenditore |
| **Segnalazioni** | Quanti punti vendita e account fLite portano ogni segnalazione dei prospetti, comprese **Account fLite disattivato** e **Abbonamento fLite scaduto** |

Se non ci sono né punti vendita né account fLite da contare vedi **Nessun punto vendita**; se il caricamento non riesce, **Riprova**.

### Filtrare le statistiche per rivenditore
<!-- entries: dealers -->

L'amministratore di piattaforma può restringere le statistiche con il filtro **Rivenditore**: **Tutti i rivenditori** toglie il filtro, **Senza rivenditore** conta i gruppi che non ne hanno uno. Con un rivenditore scelto la sezione **Per rivenditore** non compare. La scelta resta nell'indirizzo della pagina, quindi puoi salvarlo o condividerlo.

### Stampare

**Stampa** prepara la pagina per la carta: restano i riquadri, i grafici e le tabelle, mentre menu e pulsanti non compaiono.

> [!NOTE]
> Le statistiche sono ricalcolate a ogni apertura e con **Aggiorna**: non cambiano i prospetti, le chiusure dei mesi né le basi dei rinnovi.
