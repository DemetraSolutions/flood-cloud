---
id: magazzino-lotti-seriali
title: Lotti e matricole in magazzino
order: 42
parent: magazzino
entries: [warehouse-lots-stock, warehouse-lots-expiring, warehouse-serials, warehouse-traceability, warehouse-movements-new, warehouse-inventories]
---

Questo capitolo vale per i gruppi che hanno attivato il **tracciabilità di lotti e matricole** e per i prodotti che hai scelto di seguire per lotto o per matricola (vedi [Lotti, scadenze e matricole](manual:catalogo-lotti-seriali)). Per gli altri prodotti, e per i gruppi senza tracciabilità, **nulla cambia**: i moduli e le pagine restano quelli di sempre. Le quattro pagine dei rapporti compaiono nel menu **Magazzino** solo se la tracciabilità è attiva e puoi leggere il magazzino.

## Registrare un movimento con lotti e matricole
<!-- entries: warehouse-movements-new -->

Quando scegli in una riga un prodotto seguito per **lotto**, sotto la riga compaiono i campi del lotto; per un prodotto con **matricole** compare l'elenco delle matricole. In entrambi i casi la **quantità** della riga non si scrive: è la somma delle quantità dei lotti o il numero delle matricole.

- **Carico**: scegli i **lotti esistenti** con la quantità di ciascuno, oppure **Nuovo lotto** con codice e scadenza (la scadenza è obbligatoria per i prodotti che la richiedono). Per un prodotto con matricole scrivi una matricola per riga.
- **Scarico**: lasci scegliere al sistema (escono prima i lotti che scadono prima) oppure scegli tu i lotti con la quantità. Per le matricole indichi quelle che escono.
- **Rettifica**: indichi la quantità **contata** per ogni lotto; un lotto che non indichi risulta a zero. Puoi aggiungere lotti nuovi e la parte di merce **senza lotto**. Per le matricole scrivi quelle che hai contato.
- **Trasferimento**: scegli i lotti o le matricole che partono dal deposito di origine.
- **Produzione**: se il prodotto finito è seguito per lotto o matricola, indichi il lotto (anche nuovo) o le matricole della merce prodotta.

Le matricole si scrivono una per riga: premi **Invio** dopo ognuna (comodo con il lettore di codici a barre) oppure incolla più righe. Un indicatore dice quante ne hai inserite e qual è il massimo. Le matricole non valide o doppie vengono scartate con un avviso.

Il **dettaglio** di un movimento mostra, in una colonna a parte, il **lotto** e le **matricole** di ogni riga.

Se la richiesta non è accettata, l'avviso dice il motivo con parole semplici:

- **lotto mancante** o **matricole mancanti**: serve indicarli;
- **lotto insufficiente**: il lotto non ha abbastanza merce in quel deposito;
- **codice del lotto già in uso**: esiste già un lotto con quel codice per il prodotto;
- **matricola già in giacenza** o **non in giacenza**: la matricola esiste già, oppure non è nel deposito da cui esce;
- **numero di matricole diverso dalla quantità**;
- **lotto sconosciuto** o **prodotto non seguito**: la riga non è valida per quel prodotto;
- **troppe righe di lotti o matricole**, **limite di lotti** o **di matricole** raggiunto: dividi l'operazione o contatta chi gestisce il catalogo.

## La giacenza per lotto
<!-- entries: warehouse-lots-stock -->

**Magazzino › Giacenza per lotto** mostra, per ogni deposito e prodotto, **quanta merce c'è in ogni lotto**, con la **scadenza** e un'etichetta **Scaduto** per i lotti già scaduti. La riga **Senza lotto** è la merce senza lotto. I filtri sono punto vendita, deposito, prodotto, categoria, **scade entro** il giorno scelto, solo scaduti o solo non scaduti e **lotti esauriti** (nascosti per default). La scelta resta nell'indirizzo della pagina. **Esporta** salva il risultato in **CSV** o **Excel**, con gli stessi filtri; se i dati sono troppi il sistema ti chiede di restringere i filtri.

Se una pagina è vuota ma sotto c'è la pagina successiva, vai avanti: il sistema legge i dati a blocchi.

## I lotti in scadenza
<!-- entries: warehouse-lots-expiring -->

**Magazzino › Lotti in scadenza** elenca i lotti che **scadono entro il giorno** scelto (all'apertura, entro un mese), con il totale della merce e i depositi in cui si trova. Il giorno può essere al massimo **due anni da oggi**. I lotti già scaduti sono segnati. Puoi restringere per punto vendita, deposito, prodotto e categoria, ed **esportare** in CSV o Excel.

## Le matricole in giacenza
<!-- entries: warehouse-serials -->

**Magazzino › Matricole** elenca le matricole presenti nei depositi, con il prodotto, il punto vendita, il deposito e **da quando** sono in giacenza. Per cercarne una scrivi la matricola, o l'inizio, nel filtro **Matricola**. Anche qui puoi filtrare per punto vendita, deposito, prodotto e categoria, ed esportare in CSV o Excel.

## La tracciabilità
<!-- entries: warehouse-traceability -->

**Magazzino › Tracciabilità** serve a **rintracciare** un lotto o una matricola: dove è entrato, dove si è spostato, a chi è stato venduto. Si cerca in uno di due modi, non insieme:

- **un lotto**: scegli il **prodotto** e scrivi il **codice del lotto**;
- **una matricola**: scrivila (il prodotto è facoltativo).

Finché mancano i dati necessari la pagina te lo ricorda e non cerca nulla. Ogni riga è un movimento, dal più recente: data, tipo, **origine** (vendita, documento, movimento manuale, inventario o storico), prodotto, lotto, matricole, deposito e quantità con il segno. La data apre il **movimento**; l'origine apre la **vendita**, il **documento** o l'**inventario** che l'ha generato, se puoi leggerli. Puoi esportare il risultato in CSV o Excel.

> [!TIP]
> In caso di richiamo di un prodotto cerca il lotto: vedi in un colpo solo a quali clienti e in quali depositi è arrivata la merce.

## L'inventario per lotto e per matricola
<!-- entries: warehouse-inventories -->

Nella conta di un inventario, un prodotto seguito per lotto o per matricola ha un pulsante **Conta per lotto** (o **Conta le matricole**) al posto del campo del totale.

- **Per lotto**: si apre una finestra con tutti i lotti del prodotto. Scrivi quanta merce hai trovato in ciascuno: un lotto lasciato vuoto **conta zero**. Se trovi un lotto che non è ancora registrato usa **Aggiungi un nuovo lotto** (codice e, se richiesta, scadenza): viene creato alla conferma. Puoi anche indicare la merce **senza lotto**. Il totale del prodotto è la somma.
- **Per matricola**: scrivi le matricole trovate, una per riga. Quelle che erano in giacenza e non hai indicato risultano **mancanti**; quelle indicate ma non in giacenza risultano **in più**.
- **Azzera la conta** cancella la conta del prodotto. Un prodotto contato solo con il totale resta valido.

Nell'elenco e nelle differenze, sotto il nome del prodotto, vedi per ogni lotto quanto hai contato, quanto era in giacenza e la differenza, oppure le matricole mancanti e in più. In una **conta cieca** non vedi la giacenza attesa né le differenze: solo quello che hai contato.

Alla **conferma**, se il sistema ha dovuto sistemare qualche dato (un lotto non trovato, un codice già in uso, una scadenza mancante, un limite raggiunto) lo trovi in un riquadro di avviso con quante volte è successo: la merce interessata è stata registrata **senza lotto**, e puoi sistemarla con un movimento.
