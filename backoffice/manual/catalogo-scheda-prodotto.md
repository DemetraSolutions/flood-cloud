---
id: catalogo-scheda-prodotto
title: La scheda del prodotto
order: 32
parent: catalogo
entries: [products-list, services-list, modifiers-list, tobacco-products-list, product-tab-barcodes, product-tab-prices, product-tab-categories, product-tab-availability, product-tab-variants, product-tab-stations, product-tab-stock, product-tab-tracking, product-tab-attributes, product-tab-composition, product-tab-media, product-tab-margin, product-tab-suppliers, product-tab-shipping, products-print-barcode]
---

La scheda di un prodotto è divisa in **schede** (le linguette in alto). Servizi, varianti e tabacchi usano la stessa pagina: alcune schede e alcuni campi compaiono solo per certi tipi di prodotto o se il gruppo ha il modulo relativo attivo. Se non vedi una scheda, non è prevista per quel prodotto o per il tuo gruppo.

In cima alla pagina trovi **Torna all'elenco**, il gruppo di lavoro e la data di **Ultima modifica**.

## Vista rapida e vista completa

Sopra le schede ci sono i pulsanti **Rapida** e **Completa**.

- La vista **Rapida** mostra l'essenziale: nella scheda **Generale** trovi anche i barcode, i prezzi e (se il gruppo ha i media) l'immagine, più le schede **Categorie** e **Disponibilità**, e dove previsto **Varianti** e **Postazioni comanda**.
- La vista **Completa** mostra tutte le schede.

La scelta resta memorizzata nel tuo browser per le volte successive e, quando passi da una vista all'altra, **non perdi quello che hai scritto**. Se salvi con un errore in una scheda che la vista rapida non mostra, la pagina passa da sola alla vista completa.

## Generale

La scheda **Generale** contiene i dati principali.

- **Tipo**: compare solo se per quella famiglia si può scegliere tra più tipi (per esempio **Prodotto** o **Esente**).
- **Codice**: fino a 64 caratteri. **Marca**: scegli tra le marche del gruppo, oppure **-- Nessuna marca --**.
- **Posizione** e **Valore produzione**: numeri interi, fino a un milione.
- **Nome prodotto**, **Nome breve** (al massimo 18 caratteri), **Descrizione breve** e **Descrizione**: un campo per ogni lingua del gruppo. Il nome è obbligatorio in una lingua.
- **Stato attivo**: una voce non attiva non viene proposta.
- **Preferito**, **Generico** (*La cassa chiede nome, prezzo e quantità.*), **Da verificare (Beta)** e **Non scontabile**.
- **Integrazioni**: le caselle **Flood Orders**, **YellGO** e **Leggimenu**.
- **Periodo disponibilità**: se indichi **Inizio disponibilità** e **Fine disponibilità** il prodotto è disponibile solo in quel periodo; senza date è sempre disponibile.

La scheda mostra solo i campi dei moduli attivi nel gruppo.

### Dati di un servizio
<!-- entries: services-list, services-new -->

Un servizio ha la sezione **Servizio** con la **Durata** (ore e minuti) e il **Massimo contemporaneo**, cioè quanti clienti può seguire nello stesso momento. Non ha le schede **Barcode**, **Giacenza**, **Fornitori** e **Spedizione**.

### Dati di una variante
<!-- entries: modifiers-list, modifiers-new -->

Una variante ha la sezione **Variante**:

- **Tipo variante**: **+ / -**, **+**, **-** oppure **Info**;
- **Prezzo percentuale +** e **Prezzo percentuale -**: la variazione di prezzo in percentuale (fino a 1000);
- **Descrizione della variante**, per ogni lingua.

Una variante non ha le schede **Varianti** e **Postazioni comanda**, né le sezioni *Menu a scelta*, *Personalizzazione con varianti* e *Componibile da altri prodotti* della scheda **Composizione**.

### Tipo di un tabacco, gioco o monopolio
<!-- entries: tobacco-products-list, tobacco-products-new -->

Nei prodotti di questa famiglia il campo **Tipo** ti fa scegliere tra **Tabacchi**, **Giochi** e **Monopolio**.

## Barcode
<!-- entries: product-tab-barcodes -->

La scheda **Barcode** elenca i codici a barre del prodotto, fino a 100. Ogni riga ha il **Barcode** (fino a 64 caratteri) e la **Quantità di vendita**: quante unità rappresenta una lettura di quel codice (per esempio una confezione da 6). Un barcode può essere usato anche da altri prodotti: in quel caso vedi l'avviso **Usato anche da:**, ma puoi salvare.

Se il gruppo ha il magazzino, ogni riga ha anche la **Quantità di carico** e una **Quantità di scarico** calcolata (non modificabile).

Con la tracciabilità attiva, i barcode dei **lotti** non compaiono in questa scheda: stanno nei lotti (vedi [Lotti, scadenze e matricole](manual:catalogo-lotti-seriali)). Non puoi inserire qui un barcode che un lotto usa già.

## Stampare i codici a barre
<!-- entries: products-print-barcode -->

Accanto a ogni barcode con un valore trovi due pulsanti di stampa. La stampa **non modifica** il prodotto: non serve salvare e non cambia nulla nei dati.

- **Stampa codice** prepara un'etichetta di **62 × 30 mm** con il solo codice a barre e il suo testo sotto.
- **Stampa cartellino** prepara un'etichetta di **124 × 30 mm**: il codice a barre a sinistra, a destra il **nome** del prodotto e il **prezzo con IVA**. Si sceglie il prezzo tra quelli del prodotto salvato (il listino e l'importo, già scontato). Il pulsante è spento, con la spiegazione accanto, se il prodotto non è ancora salvato o non ha nessun prezzo con IVA.

Nella pagina di stampa scegli il **Numero di copie** (da 1 a 100): ogni copia esce su una pagina della stampante, grande come l'etichetta. Vedi l'**Anteprima** di una etichetta; **Stampa** apre la finestra di stampa del browser, dove scegli la stampante delle etichette e lasci i margini a **Nessuno**. Se scrivi un numero di copie non valido, il pulsante **Stampa** resta spento.

Un codice di 13 o 8 cifre con la cifra di controllo giusta si stampa come **EAN-13** o **EAN-8**; ogni altro codice si stampa come **Code 128**. Se il codice ha un carattere che non si può stampare (per esempio una lettera accentata) la pagina lo dice e non stampa. Per usare la stampa serve poter leggere i prodotti.

## Prezzi
<!-- entries: product-tab-prices -->

Il prezzo di un prodotto è un elenco di **regole prezzo**, fino a 50. Ogni regola vale per un **Listino**, una **Valuta** e un'**Aliquota** IVA.

- **Imponibile** e **IVA inclusa**: uno si ricava dall'altro con l'aliquota scelta.
- **Sconto %**: da 0 a 100. Sotto la regola vedi, in sola lettura, **IVA compresa**, **Imponibile (scontato)** e **IVA compresa (scontato)**.
- **Valido dal** e **Valido fino al**: date di validità (la seconda non può precedere la prima).
- **Fascia oraria dalle** e **alle**: orari del giorno in cui la regola vale.
- **Giorni della settimana**: senza giorni scelti la regola vale tutti i giorni.
- **Quantità minima** e **Quantità massima vendibile**.

L'**ordine delle regole conta**: la cassa le legge in quella sequenza. Una stessa riga di listino può avere più regole (per esempio un prezzo diverso per fascia oraria).

> [!NOTE]
> Se il gruppo vende prodotti a peso con le bilance, il prezzo di quei prodotti è sempre considerato **al kg**.

### Scrivere i prezzi
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Scrivi **Imponibile** oppure **IVA inclusa**: l'altro si calcola da solo con l'aliquota scelta. Vale l'ultimo che hai scritto. Se cambi aliquota, resta fermo il prezzo che hai scritto per ultimo e si ricalcola l'altro.

Con **Su** e **Giù** sposti una regola: cambiare l'ordine cambia il prezzo che la cassa applica.

## Categorie
<!-- entries: product-tab-categories -->

La scheda **Categorie** mostra l'albero delle categorie del gruppo con una casella per ognuna. Un prodotto può stare in **più categorie** (fino a 100). La categoria serve a trovarlo nell'elenco e alla cassa; le categorie si gestiscono in [Categorie](manual:catalogo-categorie).

## Disponibilità
<!-- entries: product-tab-availability -->

La scheda **Disponibilità** dice in quali punti vendita il prodotto vale.

- **Nessun punto vendita scelto**: il prodotto è disponibile per **tutti** i punti vendita, anche quelli che verranno creati in futuro.
- **Uno o più punti vendita scelti**: il prodotto vale solo lì. Per ognuno ci sono **Preferito in** quel punto vendita, la **Posizione** e il **Centro di produzione**, scelto tra quelli del punto vendita.

## Varianti
<!-- entries: product-tab-variants -->

La scheda **Varianti** (presente se il gruppo ha le varianti dei prodotti) stabilisce quali varianti si applicano al prodotto:

- **Varianti obbligatorie**: quelle richieste alla vendita;
- **Varianti selezionabili**: quelle proposte tra cui scegliere;
- **Varianti escluse**: quelle che non vuoi, e che altrimenti arriverebbero da una categoria;
- **Categorie di varianti**: intere categorie di varianti.

Le varianti si cercano per nome. Una variante si crea nella sua pagina (vedi [Prodotti, servizi, varianti e tabacchi](manual:catalogo-prodotti)).

## Postazioni comanda
<!-- entries: product-tab-stations -->

La scheda **Postazioni comanda** (presente se il gruppo ha le ordinazioni) dice dove si stampa l'ordine di questo prodotto. Per ogni punto vendita la sua riga mostra le postazioni che ricevono gli ordini, separatamente per **Ordini di sala** e **Ordini al banco**. Se un punto vendita non ne ha, vedi *Questo punto vendita non ha postazioni comanda.* Se la lettura fallisce, premi **Riprova**.

## Giacenza
<!-- entries: product-tab-stock -->

La scheda **Giacenza** (presente se il gruppo ha il magazzino) mostra in alto la **Giacenza totale** e i costi: **Ultimo costo**, **Costo medio**, **Costo medio ponderato** e l'**Ultimo fornitore** (con il suo nome). Sono dati in sola lettura, calcolati dal magazzino.

Sotto, per ogni punto vendita e per ogni deposito, vedi la **Quantità** (in sola lettura: la muovono i documenti di magazzino), la **Giacenza minima**, la **Giacenza massima** e l'**Ubicazione**. I depositi si leggono quando apri il punto vendita; se non ci riesce, premi **Riprova**.

Nella scheda **Generale** il gruppo con il magazzino ha anche le **Unità di misura** (**Unità di misura carico**, **Unità di misura scarico** e **Rapporto conversione**, maggiore di zero) e la casella **Movimenta magazzino**.

## Lotti e matricole
<!-- entries: product-tab-tracking -->

La scheda **Lotti e matricole** (presente se il gruppo ha la tracciabilità attiva, nella vista completa) dice se il prodotto si segue **per lotto**, **per lotto con scadenza** o **per matricola** e, dopo il salvataggio, mostra i suoi lotti con le etichette da stampare oppure le sue matricole in giacenza. Il prodotto deve movimentare il magazzino. Tutto è spiegato in [Lotti, scadenze e matricole](manual:catalogo-lotti-seriali).

## Attributi
<!-- entries: product-tab-attributes -->

La scheda **Attributi** elenca i gruppi di attributi del gruppo (per esempio colore o taglia) con una casella per ogni attributo: il prodotto ha gli attributi spuntati. Se il gruppo non ne ha ancora, lo dice. Si mostrano al massimo i primi 100 gruppi. Gli attributi si definiscono in [Attributi](manual:catalogo-attributi).

## Composizione
<!-- entries: product-tab-composition -->

La scheda **Composizione** descrive di che cosa è fatto un prodotto.

### Distinta base

Elenca i **componenti**: altri prodotti (mai varianti), cercati per nome, con la **Quantità** (nell'unità di carico del componente) e lo **Scarto %**. Un componente non si può ripetere e **un prodotto non può contenere se stesso**, né direttamente né attraverso altre distinte: in quel caso il salvataggio è rifiutato.

### Menu a scelta

Un menu è fatto di **gruppi di scelta**, fino a 50. Ogni gruppo ha la **Categoria**, la **Quantità** da scegliere (da 1 a 100) e, se servono, i **prodotti** tra cui scegliere. Senza prodotti elencati, il cliente sceglie tra tutti quelli della categoria.

### Personalizzazione con varianti
<!-- entries: product-tab-variants -->

Gruppi di scelta fra varianti: per ognuno la **Categoria**, la **Quantità gratis** e il **Prezzo** applicato, **Più alto** o **Più basso** tra le varianti scelte.

### Componibile da altri prodotti

Il campo **Regola prezzo** dice come si calcola il prezzo di un prodotto composto: **Media**, **Somma** o **Fisso**, oppure **-- Nessuna --**.

## Media
<!-- entries: product-tab-media -->

La scheda **Media** (presente se il gruppo ha i media) contiene l'**Immagine principale**, scelta dalla libreria delle immagini del gruppo (vedi [Media](manual:media)), la **Galleria** (fino a 20 immagini) e, in **File e collegamenti**, il nome file interno e un indirizzo esterno, che deve cominciare con https. Nella finestra **Scegli un'immagine** gli amministratori di azienda e di punto vendita vedono anche le immagini condivise del gruppo e, per caricarne una nuova, scelgono l'**Azienda** a cui appartiene.

## Marginalità
<!-- entries: product-tab-margin -->

La scheda **Marginalità** ha il **Costo semplificato**: il costo da usare per calcolare il ricarico delle regole prezzo. Sotto, una tabella mostra per ogni regola prezzo e ogni costo disponibile il **Ricarico** e il **Ricarico %** (con il magazzino anche sugli ultimi costi). Se manca una regola prezzo con un imponibile o un costo vedi *Nessun ricarico da mostrare*.

## Fornitori
<!-- entries: product-tab-suppliers -->

La scheda **Fornitori** elenca i fornitori del prodotto, fino a 50. Per ognuno ci sono il codice e il nome che il fornitore dà al prodotto, la **Quantità minima ordinabile**, il **Tempo di consegna** (in giorni, mesi o anni) e se è il fornitore **preferito**: ce ne può essere uno solo. Per ogni listino del fornitore ci sono il **Prezzo costo** e fino a tre sconti percentuali. Lo stesso fornitore non si può inserire due volte.

In alto, quando almeno un listino ha un prezzo, compaiono in sola lettura il **Miglior fornitore** e il **Miglior costo**: sono il fornitore e il prezzo più bassi tra i listini inseriti (prima degli sconti) e si aggiornano mentre scrivi.

## Spedizione
<!-- entries: product-tab-shipping -->

La scheda **Spedizione** ha **Larghezza**, **Altezza**, **Profondità** (in cm) e **Peso** (in kg), usati per le spedizioni.

## Compilare le schede: righe, limiti ed errori
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Dove una scheda è un elenco di righe (barcode, regole prezzo, componenti, gruppi di scelta, fornitori) usi **Aggiungi** per una nuova riga e **Rimuovi** per toglierla. Il pulsante di aggiunta si spegne quando raggiungi il massimo.

Se un campo non è corretto vedi un messaggio sotto il campo (per esempio *Campo obbligatorio.*, *Valore troppo lungo.* o *Valore non corretto.*) e un'etichetta rossa con il numero degli errori sul titolo della scheda. Se in una lista ci sono troppi elementi, il salvataggio è rifiutato con *Ci sono troppi elementi in una delle liste del prodotto.*

### Disponibilità e perimetro

Se il tuo profilo vede solo alcuni punti vendita, nella scheda **Disponibilità** vedi e scegli solo quelli e il prodotto deve restare disponibile per **almeno uno** di essi: non puoi renderlo disponibile per tutti. Se un prodotto vale già per tutti i punti vendita, la scheda dice *Questo prodotto è disponibile per tutti i punti vendita: non puoi limitarne la disponibilità.*
