---
id: magazzino
title: Magazzino
order: 41
entries: [warehouse-movements, warehouse-movements-new, warehouse-load-xml, warehouse-stock, warehouse-stock-at-date, warehouse-movements-print, warehouse-inventories, warehouse-inventories-new, warehouse-reorder, warehouse-tools, warehouse-lots-stock, warehouse-lots-expiring, warehouse-serials, warehouse-traceability]
---

Il menu **Magazzino** compare quando il gruppo ha il modulo **Magazzino** attivo e il tuo profilo può leggere il magazzino. Raccoglie i **movimenti** (carichi, scarichi e le altre operazioni sulla merce), le **giacenze**, l'**inventario a data**, gli **inventari**, la **stampa dei movimenti**, il **riordino** e, per chi gestisce il gruppo, uno **strumento** per azzerare un deposito. Ogni **deposito** appartiene a un punto vendita: per questo, in quasi tutte le pagine, scegli prima il **punto vendita** e poi il **deposito**. Vedi solo i punti vendita del tuo perimetro.

## Come funzionano i movimenti

Ogni variazione della giacenza è un **movimento**. I movimenti nascono da tre fonti: le **vendite** e i **documenti** (li scrive il cloud da solo, quando emetti o modifichi uno scontrino o una fattura) e le **operazioni manuali** che registri tu dal menu **Magazzino**. Nell'elenco la colonna **Origine** dice da dove viene ogni movimento; i movimenti del vecchio sistema hanno origine **Storico**.

- Un movimento **non si modifica e non si cancella**. Se un movimento manuale è sbagliato lo **annulli**: il cloud scrive uno **storno** collegato (la causale originale con il segno invertito) e poi inserisci il movimento corretto.
- I movimenti di vendite e documenti si correggono **solo dal documento d'origine** (la vendita o il documento): il movimento mostra un collegamento per aprirlo.
- Trasferimento, rettifica e produzione scrivono **più movimenti in una sola operazione**: o vengono scritti tutti o nessuno, e si annullano **insieme**, mai a metà.
- Le scritture del magazzino hanno un **limite di operazioni** in un certo tempo. Se lo superi compare un avviso con **quanto attendere** (per esempio «riprova tra 30 secondi»): quello che avevi scritto nel modulo **resta lì**, aspetti e premi di nuovo il pulsante, senza duplicare nulla.

Se il gruppo ha attivato il **tracciamento di lotti e matricole**, il menu comprende anche quattro rapporti (**Giacenza per lotto**, **Lotti in scadenza**, **Matricole**, **Tracciabilità**) e i movimenti e gli inventari dei prodotti seguiti chiedono lotto o matricole: vedi [Lotti e matricole in magazzino](manual:magazzino-lotti-seriali).

## Leggere l'elenco e il dettaglio dei movimenti
<!-- entries: warehouse-movements -->

L'elenco mostra i movimenti degli ultimi 14 giorni. Cambia il **periodo** e usa i filtri (tipo, causale, punto vendita, deposito, fornitore, prodotto, origine): la scelta resta nell'indirizzo della pagina, quindi puoi salvarla tra i preferiti. Per cambiare l'ordine clicca sull'intestazione di **Data e ora**, **Documento**, **Data documento** o **Righe** (un secondo clic inverte il verso; senza una scelta i movimenti sono dal più recente). Ordinare per un campo diverso dalla data richiede più tempo: imposta il **periodo** (Dal e Al), altrimenti la lettura può essere troppo lenta e la pagina te lo ricorda. Se il punto vendita non è scelto il filtro del deposito è spento: un deposito si indica sempre insieme al suo punto vendita. Una riga apre il **dettaglio**, con le righe (prodotto, quantità, prezzo, sconti, valore), il **Valore totale** e, se le righe hanno l'IVA, il **Valore totale IVA inclusa**, il documento collegato, gli altri movimenti della stessa operazione, **chi lo ha scritto** e, se è stato annullato, lo storno.

Dal dettaglio di un inventario confermato, **Vedi tutti i movimenti generati** apre questo elenco **filtrato su quell'inventario**: in alto una riga dice di quale inventario si tratta e, per non nascondere nulla, il periodo non è limitato ai 14 giorni (puoi comunque sceglierne uno). **Togli il filtro dell'inventario** riporta l'elenco normale.

## Registrare un movimento
<!-- entries: warehouse-movements-new -->

**Nuovo movimento** è visibile a chi può scrivere nel magazzino. Ha cinque schede:

- **Carico**: entra merce (di solito da un fornitore). Con una causale con fornitore indichi anche prezzo, IVA e sconti delle righe: aggiornano i **costi** del prodotto.
- **Scarico**: esce merce (per esempio un reso al fornitore o un consumo interno).
- **Rettifica**: indichi la giacenza **contata** di ogni prodotto; il cloud calcola la differenza sulla giacenza del momento e scrive un carico o uno scarico di rettifica. Se non c'è alcuna differenza non scrive nulla.
- **Trasferimento**: sposta merce da un deposito a un altro, solo tra punti vendita della **stessa azienda**.
- **Produzione**: carica un prodotto finito con distinta base e scarica i componenti (quantità, dose e scarto della distinta).

Sotto ogni riga con un prodotto scelto (in carico, scarico e rettifica) un riquadro in sola lettura mostra la **Giacenza nel deposito** del movimento, il **Prezzo di vendita**, l'**Ultimo costo**, il **Costo medio** e il **Costo medio ponderato**; nella rettifica la giacenza attuale ti aiuta a controllare la quantità contata. Dove un dato non c'è vedi un trattino (il prezzo di vendita manca per un prodotto che non hai cercato per nome, per esempio uno precompilato da una fattura). In fondo alle righe, con un fornitore, trovi la **quantità totale**, il **valore totale** e il **valore totale IVA inclusa**.

Compila i campi, aggiungi le righe e premi il pulsante della scheda. Se il movimento riesce si apre il suo dettaglio. Se esci dalla pagina con dati non registrati ti viene chiesta conferma. Se per un problema di rete non sai se il movimento è stato scritto, controlla l'elenco prima di riprovare: premendo di nuovo non si crea un doppione.

> [!WARNING]
> Un movimento registrato non si modifica. Se hai sbagliato, aprilo e premi **Annulla il movimento**: serve poi inserirne uno corretto.

### Annullare un movimento
<!-- entries: warehouse-movements-new -->

Dal dettaglio di un movimento **manuale** premi **Annulla il movimento** e conferma. Il cloud scrive lo storno e lo collega all'originale; per una rettifica, un trasferimento o una produzione annulla **tutta l'operazione**. Non si annullano i movimenti di vendite e documenti, né uno storno. Se nel frattempo il movimento è cambiato la richiesta viene rifiutata: riapri il dettaglio e riprova.

### Costi del prodotto

Solo il **carico con fornitore** aggiorna i costi del prodotto (ultimo prezzo, medio e medio ponderato, per anno solare, in totale e per fornitore) e il fornitore tra quelli del prodotto. Anche annullare un carico ricalcola i costi. Un movimento con la data nel passato non azzera i costi dell'anno in corso. La produzione e gli altri movimenti non cambiano i costi.

## Caricare la merce da una fattura elettronica
<!-- entries: warehouse-load-xml -->

Nella scheda **Carico**, **Importa da fattura elettronica** legge il file della fattura del fornitore (**.xml** o **.xml.p7m**) e **precompila** il movimento: data, causale proposta, fornitore, documento e righe. **Nulla viene scritto** finché non registri il carico.

- Le righe con un prodotto riconosciuto (per codice del fornitore o codice a barre) sono compilate. Quelle **non abbinate** sono elencate: scegli tu il prodotto nella riga.
- Se il **fornitore non c'è** tra i contatti, o non è segnato come fornitore, l'avviso lo dice: scegli un fornitore o crealo tra i contatti.
- Se la fattura risulta **già registrata** vieni avvisato prima di duplicarla.
- Per una **nota di credito** usa la scheda **Scarico**.
- Per un file firmato (.p7m) il contenuto viene letto ma la **firma non è verificata**.

## Leggere le giacenze attuali
<!-- entries: warehouse-stock -->

**Giacenze** mostra la giacenza di un deposito adesso, per prodotto, nell'unità di carico e in quella di vendita, con **minimo**, **massimo**, **costo** e **valore**. I filtri:

- **Categoria** e **ricerca** (per nome, codice o codice a barre);
- **Quantità**: tutte, positive, negative, zero, zero o positive, **sotto scorta**;
- **Valorizzazione**: media ponderata, media, ultimo prezzo oppure nessuna (senza costo e valore).

Le giacenze **sotto il minimo** e quelle **negative** sono evidenziate con un'etichetta (non solo con il colore). Una giacenza **anomala** (non numerica, per esempio per dati del vecchio sistema) è segnata e non entra nei totali. Il riquadro dei **totali** vale per tutto il filtro, non solo per la pagina visibile. **Esporta** salva l'elenco filtrato in **CSV** o in **Excel (XLSX)** (il cloud rifiuta esportazioni troppo grandi: stringi i filtri); **Stampa** apre la stampa del browser.

## La giacenza a una data
<!-- entries: warehouse-stock-at-date -->

**Inventario a data** (nel menu; la pagina si intitola **Giacenza a una data**) ricostruisce la giacenza di un deposito alla **fine del giorno** scelto sommando i movimenti, valorizzata al costo medio ponderato dei carichi con fornitore. Serve per esempio per l'inventario di fine anno.

> [!WARNING]
> Se il deposito è stato **azzerato dopo** la data scelta, i movimenti di prima non esistono più: la pagina lo segnala in un avviso ben visibile e le quantità **non sono la giacenza di quel giorno**.

**Esporta** salva la giacenza filtrata in **CSV** o in **Excel (XLSX)**, con gli stessi filtri e la stessa data della pagina; **Stampa** apre la stampa del browser.

## Stampare i movimenti
<!-- entries: warehouse-movements-print -->

**Stampa movimenti** (nel menu; la pagina si intitola **Stampa dei movimenti**) mostra le **righe** dei movimenti di un periodo, pronte per la stampa o per l'esportazione (**Esporta**, in CSV o in Excel). Il periodo è obbligatorio (primo e ultimo giorno) e dura **al massimo 366 giorni**. Puoi filtrare per tipo, causale, punto vendita, deposito, fornitore, prodotto e origine; con un prodotto vedi solo le sue righe. I movimenti si caricano a pagine: usa **Carica altri movimenti** per aggiungerne.

## Gli inventari
<!-- entries: warehouse-inventories -->

Un **inventario** è una **sessione di conta** di un deposito: conti la merce, il cloud confronta il conteggio con la giacenza e, alla conferma, scrive le **rettifiche** delle differenze. Può esserci **una sola sessione aperta per deposito**. Nell'elenco ogni sessione ha uno **stato**: aperta, in conferma, confermata, annullata o non riuscita. Il filtro del **deposito** si usa insieme al **punto vendita**. La colonna **Contati / perimetro** dell'elenco può mostrare un **trattino** al posto dei contati: i numeri aggiornati sono solo nella pagina della sessione.

## Aprire un inventario
<!-- entries: warehouse-inventories-new -->

**Nuovo inventario** (per chi può scrivere nel magazzino): scegli punto vendita e deposito, un **nome**, se vuoi le **categorie** da contare (senza categorie conti tutti i prodotti del deposito), la **conta alla cieca** (chi conta non vede la giacenza attesa) e una nota. Le vendite e i documenti continuano a muovere la giacenza mentre conti: la differenza si calcola al momento della conferma.

## Contare
<!-- entries: warehouse-inventories -->

Nella pagina dell'inventario cerchi un prodotto, filtri **contati** o **da contare** e scrivi la **quantità contata**; **Invio** passa al prodotto successivo. Il salvataggio è automatico, a blocchi, e un indicatore dice se sta salvando o se qualcosa non è stato salvato. Svuotare il campo toglie il conteggio. Senza il permesso di scrivere nel magazzino la pagina è di sola lettura.

La scheda **Differenze** elenca i prodotti contati la cui quantità non coincide con la giacenza, con la differenza e il suo **valore**; i prodotti con giacenza non numerica sono saltati dalla conferma.

## Confermare, annullare, riprendere

Con **Conferma l'inventario** scegli che cosa fare dei prodotti **non contati**: **lasciare** la giacenza com'è o **azzerarla**. La scelta è obbligatoria, perché con **Azzera** la merce non contata viene portata a zero. Il cloud scrive le rettifiche a blocchi: se non basta un attimo la pagina mostra l'**avanzamento** e lo aggiorna da sola finché non ha finito. Poi trovi **Vedi tutti i movimenti generati**, che apre l'elenco dei movimenti filtrato su quell'inventario. Una sessione confermata non si modifica: le sue rettifiche si annullano dai movimenti.

- Se mentre confermi **qualcuno ha salvato dei conteggi**, la conferma si ferma con un avviso: la pagina rilegge le differenze, le controlli e **confermi di nuovo**.
- **Annulla l'inventario** (solo se aperta o non riuscita) la chiude senza effetti sulla giacenza e libera il deposito.
- Se la conferma **non è riuscita** (stato non riuscita) puoi **riprenderla** con la stessa scelta sui non contati: i blocchi già scritti non si ripetono. In alternativa annulli la sessione.

## Il riordino
<!-- entries: warehouse-reorder -->

**Riordino** elenca i prodotti **sotto il minimo** di un deposito, raggruppati per **fornitore**, con la quantità proposta (fino al massimo, o al minimo se manca) che puoi cambiare. Seleziona le righe e premi **Crea ordine fornitore**: nasce **un ordine per fornitore**, con prezzi e sconti del listino del fornitore, e un collegamento lo apre (se puoi leggere i documenti). L'azione è visibile a chi può anche scrivere i documenti. I prodotti **senza fornitore** sono in un gruppo a parte, senza azioni: assegna loro un fornitore dalla scheda prodotto.

Se l'ordine non può essere creato, un avviso elenca **le righe** con il motivo e il **nome del prodotto**: per esempio un prodotto **senza aliquota IVA** (impostala nella scheda prodotto), **senza prezzo nel listino del fornitore** (aggiungilo al listino) o che il fornitore scelto **non fornisce**. Le righe scelte restano selezionate: correggi e riprova. Se non sai se l'ordine è stato creato, riprova: la stessa richiesta non crea l'ordine due volte.

## Azzerare un deposito
<!-- entries: warehouse-tools -->

**Strumenti › Azzera deposito** è riservato a chi gestisce il gruppo (permesso di azzeramento). Cancella **tutti i movimenti del deposito** e ricalcola le sue giacenze sui movimenti che restano. Usalo di rado, per esempio per ripartire da un inventario pulito.

> [!WARNING]
> L'azzeramento è **irreversibile**. Dopo, l'inventario a una **data precedente** non si può più ricostruire, e modificare o annullare una vendita o un documento di prima riapplica le **quantità intere** invece di ripristinare lo stato di allora. I **costi**, i fornitori, i minimi e i massimi non cambiano.

1. Scegli **punto vendita** e **deposito**.
2. Leggi cosa succede e premi **Azzera il deposito…**
3. Per confermare **scrivi il nome del deposito** così com'è: il pulsante si attiva solo se è identico.
4. Segui l'**avanzamento**: la barra mostra la fase (cancellazione dei movimenti, poi ricalcolo delle giacenze) e quanti elementi sono stati elaborati. Puoi chiudere la pagina: il lavoro prosegue sul server e, riaprendola, vedi di nuovo l'avanzamento.

Finché dura, le **scritture manuali** su quel deposito (movimenti, rettifiche, trasferimenti, produzioni, annulli, conferme di inventario) sono bloccate; le **vendite e i documenti** continuano. Non si può azzerare un deposito con un **inventario aperto**: confermalo o annullalo prima. Ogni utente può avviare al massimo **5 azzeramenti all'ora**. Sotto trovi lo **storico** degli azzeramenti con stato, conteggi e **chi lo ha richiesto** (il suo nome; «Tu» se sei tu e il nome non è noto; «Utente non disponibile» negli altri casi). Un lavoro **non riuscito** compare con l'esito, e il motivo dettagliato è nel registro del server:

- **modulo Magazzino disattivato** per il gruppo mentre il lavoro andava avanti: riattivalo e, se serve, riavvia l'azzeramento;
- **punto vendita o deposito non più esistenti** (o nel cestino): il lavoro si è fermato;
- **errore nel ricalcolo delle giacenze**: i movimenti erano già stati cancellati. Avvia di nuovo l'azzeramento **dello stesso deposito**: il nuovo lavoro **completa l'operazione**.

## Annullare più movimenti in una volta
<!-- entries: warehouse-movements -->

Chi può scrivere nel magazzino trova nell'elenco dei movimenti le **caselle di selezione**, attive solo sui movimenti **manuali** non ancora annullati e che non siano storni. Seleziona i movimenti e premi **Annulla movimenti**: la conferma spiega che si scrive uno **storno** per ognuno e che una rettifica, un trasferimento o una produzione si annullano **per intero**, con i movimenti fratelli. Fino a 20 per volta, a blocchi se di più. Il **riepilogo** indica quanti movimenti sono stati annullati e, per i saltati, il motivo: non manuale (vendita, documento o storico), già annullato, storno non scrivibile per intero o cambiato nel frattempo. Se i filtri selezionano troppi movimenti per ordinare per un campo diverso dalla data, la pagina chiede di restringere i filtri o di ordinare per data.
