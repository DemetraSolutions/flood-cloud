---
id: documenti-fatture-passive
title: Fatture passive
order: 43
parent: documenti
entries: [documents-passive-invoices, documents-passive-upload]
---

Le **fatture passive** sono le fatture **ricevute dai fornitori**. Le trovi nel menu **Documenti**, alla voce **Fatture passive**. Si leggono come gli altri documenti (vedi [Documenti](manual:documenti)); in più puoi **registrarne una caricando il file** che il fornitore ti ha mandato.

## Caricare una fattura passiva
<!-- entries: documents-passive-upload -->

Il pulsante **Carica fattura** è visibile a chi può modificare i documenti. La registrazione ha due passi nella stessa finestra.

1. **Scegli il file.** Accetta il file XML della fattura elettronica (**.xml**) e anche quello firmato (**.xml.p7m**). Al massimo 5 MB. Se il file è vuoto, troppo grande o di un altro tipo vedi subito il motivo.
2. **Controlla l'anteprima.** Il cloud legge il file e mostra che cosa verrebbe registrato. **In questo passo non viene scritto nulla**: puoi cambiare idea con **Scegli un altro file** o chiudendo la finestra.
3. **Registra.** Con **Registra la fattura** la fattura viene salvata, insieme al file, in una volta sola.

> [!NOTE]
> Se per un problema di rete non sai se la fattura è stata registrata, controlla l'elenco prima di riprovare. Se premi di nuovo **Registra la fattura** con lo stesso file non si crea un doppione.

### Che cosa vedi nell'anteprima

- **Riepilogo**: numero e data della fattura, tipo di documento, imponibile, IVA, totale e azienda destinataria.
- **Firma non verificata**: per un file **.xml.p7m** il cloud legge il contenuto ma **non verifica la firma**.
- **Fattura già registrata**: se la stessa fattura è già nel cloud lo vedi subito e **non puoi registrarla di nuovo**; un collegamento apre quella esistente (se rientra nel tuo perimetro).
- **Fornitore**: se esiste già un contatto con quella partita IVA, la fattura sarà collegata a lui. Se non esiste, **verrà creato** con i dati della fattura; per farlo il tuo profilo deve poter creare contatti, altrimenti la registrazione è bloccata. Se il contatto esiste ma non è segnato come fornitore, lo diventa; se più contatti hanno la stessa partita IVA, viene scelto il primo.
- **Anomalie del formato**: **Errori** e **Avvisi** sul contenuto del file, a titolo informativo.

### Punto vendita e magazzino

Scegli il **punto vendita** a cui assegnare la fattura (tra quelli dell'azienda destinataria; se ce n'è uno solo è già scelto).

Se il gruppo ha il modulo **Magazzino**, puoi spuntare **Carica la merce nel magazzino**: scegli il **magazzino** (serve il permesso di leggere i punti vendita) e, se vuoi, una **regola di magazzino** diversa da quella di carico del gruppo. Le quantità sono quelle delle righe con un prodotto abbinato. Se la fattura è una **nota di credito** (TD04) la merce viene invece **scaricata**.

Se il gruppo ha anche la **tracciabilità**, sotto la scelta del magazzino compare **Lotti e matricole**: per ogni riga abbinata a un prodotto tracciato scegli il **lotto** (esistente, con la quantità, oppure **Nuovo lotto** con codice e, se serve, scadenza) o scrivi le **matricole** (tante quante la quantità). Se la fattura è una nota di credito, il lotto può restare **Automatico**. Finché le righe non sono complete la registrazione non parte; se il server rifiuta un lotto o una matricola l'errore compare sulla riga e nulla viene registrato.

### Abbinare i prodotti alle righe

Per ogni riga il cloud propone il prodotto, cercandolo per **codice del fornitore** o per **codice a barre**; un'etichetta dice da dove viene la proposta. Per ogni riga puoi:

- **confermare** il prodotto proposto;
- **cambiarlo** cercando nel catalogo (serve il permesso di leggere i prodotti);
- **toglierlo** con **Togli il prodotto**: la riga resta **libera**, senza prodotto, e il cloud non la riproporrà.

Se più prodotti hanno lo stesso codice la riga è segnata **Più prodotti: scegli**. Se qualcosa non va, il messaggio sotto la riga o nel campo spiega che cosa correggere.

### Quando la registrazione viene rifiutata

- *Questa fattura è già registrata*: è un doppione.
- *Il file contiene più fatture*: carica un file per ogni fattura.
- *La fattura non è intestata a un'azienda del gruppo*.
- *Il tuo profilo non può registrare questa fattura*: per esempio perché il fornitore andrebbe creato.
- *Il file è troppo grande* o *non è una fattura elettronica leggibile*.

## Rivedere una fattura passiva

Dal dettaglio vedi il fornitore, le righe, i totali e, in una sezione dedicata, **come è stato letto il file**: il tipo di file, se la firma è stata verificata, se la merce è stata caricata, se il fornitore è stato creato con questa fattura e il prodotto abbinato a ogni riga. **Scarica il file originale** salva il file che hai caricato.

## Cambiare gli abbinamenti
<!-- entries: documents-write -->

Dal dettaglio, **Modifica abbinamenti** apre le scelte della fattura. Il file non cambia: cambi solo i prodotti delle righe e, se c'è il modulo Magazzino, il carico della merce. **Le righe che non indichi tornano libere**. Il magazzino si riallinea per differenza. Con la tracciabilità, lotti e matricole della merce da caricare si indicano come nella registrazione.

Se mentre lavori la fattura è stata cambiata da un'altra persona, la pagina rilegge la versione nuova e ti lascia riprovare.

## Eliminare una fattura passiva
<!-- entries: documents-write -->

**Elimina** cancella il documento **e il suo file**. Se avevi caricato la merce, viene **restituita** al magazzino. Conferma nella finestra: non si può annullare.
