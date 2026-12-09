---
id: impostazioni-cataloghi
title: Listini, aliquote, valute e unità di misura
order: 71
parent: impostazioni-gruppo
entries: [group-settings-price-lists, price-lists-new, group-settings-taxes, taxes-new, group-settings-currencies, currencies-new, group-settings-measure-units, measure-units-new]
---

Queste sezioni della scheda del gruppo sono **elenchi** che il gruppo usa nel resto del backoffice: i listini, le aliquote IVA, le valute e le unità di misura. Funzionano tutte allo stesso modo.

## Come funzionano gli elenchi

In ogni elenco trovi un titolo, una breve spiegazione e la tabella degli elementi. Se la lettura non riesce leggi *Impossibile caricare l'elenco*: premi il pulsante per riprovare.

### Creare, modificare ed eliminare un elemento
<!-- entries: price-lists-new, taxes-new, currencies-new, measure-units-new -->

Il pulsante **Nuovo ...** è in alto; su ogni riga il menu **Azioni** ha **Modifica** ed **Elimina**.

**Creare un elemento**

1. Premi il pulsante **Nuovo ...** dell'elenco.
2. Compila i campi nella finestra che si apre.
3. Premi **Salva**.

La finestra si chiude, compare *Elemento creato.* e l'elemento è in tabella. Il pulsante **Salva** resta spento finché non scrivi qualcosa.

**Modificare un elemento**

1. Apri il menu **Azioni** della riga e scegli **Modifica**.
2. Cambia i campi e premi **Salva**.
3. Compare *Modifiche salvate.*

**Eliminare un elemento**

1. Apri il menu **Azioni** della riga e scegli **Elimina**.
2. Leggi la domanda di conferma (*Elimina elemento*) e premi **Elimina**.
3. Compare *Elemento eliminato.*

> [!WARNING]
> L'eliminazione non si può annullare. Alcuni elementi non si possono eliminare perché servono ad altro: lo vedi dal messaggio.

Quando l'elenco ha raggiunto il numero massimo di elementi, il pulsante **Nuovo ...** si spegne e leggi *Raggiunto il numero massimo di elementi*, con il numero.

Messaggi che puoi incontrare:

| Messaggio | Cosa significa e cosa fare |
|---|---|
| *Esiste già un elemento con questo valore.* | Il nome o il valore è già usato da un altro elemento (maiuscole e minuscole non contano). Scegline un altro. |
| *Il gruppo è stato modificato nel frattempo. L'elenco è stato aggiornato: riprova.* | Qualcuno ha cambiato l'elenco mentre lavoravi. L'elenco si è già ricaricato: ripeti l'operazione. |
| *È l'ultimo elemento: ne serve almeno uno.* | Non puoi eliminare l'ultimo elemento dell'elenco. |
| *Non si può eliminare: è usato da ...* | Altri elementi del gruppo lo usano; il messaggio dice quali e quanti. Modificali prima, poi riprova. |

## Gestire i listini del gruppo
<!-- entries: group-settings-price-lists, price-lists-new -->

Nella sezione **Listini** della scheda del gruppo vedi per ogni listino il **Nome**, se è **Attivo** e se è quello **Standard**. I listini del gruppo si possono usare nei tipi di carta fedeltà. Il gruppo può avere al massimo 50 listini, e c'è sempre un solo listino standard: il **primo listino** del gruppo è lo standard finché non se ne sceglie un altro.

### Creare, modificare ed eliminare i listini
<!-- entries: price-lists-new -->

Per **creare un listino** usa **Nuovo listino** e compila:

- **Nome**: obbligatorio, diverso da quello degli altri listini.
- **Listino attivo**: indica se il listino è attivo (è spuntato in partenza).
- **Listino standard**: ce n'è sempre uno solo.

Se segni come standard un altro listino, quello di prima smette di esserlo. Per questo non puoi togliere la spunta di **Listino standard** a quello attuale: per cambiare, segna lo standard sull'altro listino.

Per **modificare** un listino usa **Azioni**, **Modifica**.

Per **eliminare** un listino usa **Azioni**, **Elimina**. Non si può eliminare:

- il listino standard (nella sua riga non c'è **Elimina**);
- l'ultimo listino rimasto;
- un listino usato da un tipo di carta fedeltà: il messaggio dice quanti tipi di carta lo usano. Cambia prima il listino in quei tipi di carta.

## Gestire le aliquote IVA
<!-- entries: group-settings-taxes, taxes-new -->

La sezione **Aliquote IVA** contiene le aliquote, i reparti fiscali e la natura IVA della fattura elettronica. Il gruppo ne ha al massimo 30. La tabella mostra **Aliquota**, **Reparto**, **Natura IVA** e **Descrizione**. Un'aliquota è usata dai reparti e dai prodotti.

### Creare, modificare ed eliminare le aliquote
<!-- entries: taxes-new -->

Per **creare un'aliquota** premi **Nuova aliquota** e compila:

- **Aliquota (%)**: un numero da 0 a 100. È l'unico campo obbligatorio.
- **Reparto fiscale**: un numero da 1 a 99; lascialo vuoto se non serve.
- **Natura IVA**: scegli un codice dall'elenco (per esempio N1 o N2.1), oppure **Nessuna natura**. Scegliendo una natura, la **Descrizione** si compila da sola con il testo ufficiale, se era vuota.
- **Descrizione**: fino a 200 caratteri.

Per **modificarla** usa **Azioni**, **Modifica**. Il cambiamento si riflette sui reparti e sui prodotti che usano quell'aliquota: le loro copie si aggiornano da sole e, se cambia la percentuale, il prezzo senza IVA dei prodotti viene ricalcolato a partire dal prezzo con IVA.

Per **eliminarla** usa **Azioni**, **Elimina**. Se un reparto o un prodotto la usa, l'eliminazione è rifiutata e il messaggio ti dice che l'aliquota è in uso: cambia prima l'aliquota di quei reparti e prodotti.

## Gestire le valute
<!-- entries: group-settings-currencies, currencies-new -->

La sezione **Valute** elenca le valute del gruppo, con **Codice** e **Simbolo**. Il gruppo ne ha al massimo 10. Ogni valuta ha la sua **regola fedeltà**, che nasce e se ne va insieme a lei.

### Creare, modificare ed eliminare le valute
<!-- entries: currencies-new -->

Per **creare una valuta** premi **Nuova valuta** e compila:

- **Codice**: tre lettere maiuscole, per esempio EUR. **Dopo la creazione non si può più cambiare.**
- **Simbolo**: il simbolo da mostrare (per esempio €), fino a 8 caratteri.

Dopo la creazione trovi la regola della nuova valuta nelle **Regole fedeltà**, con i valori ancora vuoti: [compilala](manual:impostazioni-regole-fedelta#impostare-le-regole-fedelta).

Per **modificarla** usa **Azioni**, **Modifica**: cambia solo il simbolo.

Per **eliminarla** usa **Azioni**, **Elimina**. La domanda di conferma avvisa che viene eliminata **anche la sua regola fedeltà**.

## Gestire le unità di misura
<!-- entries: group-settings-measure-units, measure-units-new -->

La sezione **Unità di misura** contiene le unità proposte nei prodotti (per esempio kg, litri, pz). Il gruppo ne ha al massimo 50. Maiuscole e minuscole non si distinguono: *kg* e *KG* sono la stessa unità.

### Creare, modificare ed eliminare le unità
<!-- entries: measure-units-new -->

Per **creare un'unità** premi **Nuova unità** e scrivi il campo **Unità**, da 1 a 20 caratteri.

Per **modificarla** usa **Azioni**, **Modifica**; per **eliminarla** usa **Azioni**, **Elimina**.

> [!NOTE]
> Rinominare o eliminare un'unità non cambia i prodotti che già la usano: ogni prodotto conserva il proprio testo.
