---
id: catalogo-categorie
title: Categorie
order: 33
parent: catalogo
entries: [product-categories, product-categories-new, category-tab-variants, category-tab-stations, category-tab-availability, category-tab-media]
---

Le **categorie** organizzano i prodotti in un **albero**: una categoria può avere sottocategorie. Si aprono dal menu **Catalogo**, voce **Categorie**.

## Leggere l'elenco delle categorie

L'elenco ha due viste, scelte con i pulsanti **Tabella** e **Albero**.

- **Tabella**: una riga per categoria, indentata secondo il livello, con **Nome**, **Genitore**, **Posizione**, **Disponibile per cassa**, **Stato** e **Data modifica**. Puoi cercare per nome, filtrare per **Stato**, ordinare e scorrere le pagine.
- **Albero**: le categorie come un albero da aprire e chiudere. Con le frecce su e giù ti sposti, destra apre un ramo, sinistra lo chiude; **Invio** apre la categoria.

Se alcune categorie portano il badge **Ciclo**, fanno parte di un ciclo di genitori ereditato dal vecchio sistema e sono lette come radici. Non è un errore: per sistemarle scegli un altro genitore (o nessuno) nella loro scheda.

## Creare una categoria
<!-- entries: product-categories-new -->

1. Premi **Nuova categoria**.
2. Nella scheda **Generale** scrivi il **Nome** nella lingua obbligatoria.
3. Se è una sottocategoria, scegli il **Genitore** (**-- Seleziona genitore --** per una categoria di primo livello). Il genitore non può essere la categoria stessa né una sua sottocategoria. L'albero può avere al massimo 10 livelli e il gruppo al massimo 2.000 categorie.
4. Imposta, se serve, **Posizione**, **Valore produzione**, lo **Stato attivo** e gli interruttori **Non scontabile** e **Richiede maggiore età**.
5. Premi **Crea**.

Compare *Categoria creata*. Dopo la creazione puoi completare le altre schede. Per salvare e uscire dalla pagina vedi [Salvare, uscire e modifiche contemporanee](manual:catalogo#salvare-uscire-e-modifiche-contemporanee).

## Modificare una categoria
<!-- entries: product-categories-new -->

Clicca sul nome della categoria o su **Modifica**, cambia i campi e premi **Salva** (*Categoria salvata*). Se sposti la categoria sotto un altro genitore si spostano con lei anche le sue sottocategorie. Se la categoria vale anche per punti vendita fuori dal tuo perimetro (o per tutti) la scheda è in sola lettura.

## Le schede della categoria

La scheda **Generale** contiene genitore, posizione, nomi e descrizioni per lingua, stato e integrazioni (**Flood Orders**, **YellGO**, **Leggimenu**).

### Varianti
<!-- entries: category-tab-variants -->

Le varianti scelte (e le **Categorie di varianti**) si applicano a **tutti i prodotti della categoria**.

### Postazioni comanda
<!-- entries: category-tab-stations -->

Per ogni punto vendita scegli le postazioni che ricevono gli ordini di sala e al banco della categoria.

### Disponibilità
<!-- entries: category-tab-availability -->

Scegli i punti vendita in cui la categoria è visibile; per ognuno puoi indicare la **Posizione** e il **Centro di produzione**. Se non scegli nessun punto vendita la categoria vale per tutti. Se il tuo profilo vede solo alcuni punti vendita, devi sceglierne almeno uno dei tuoi.

### Media
<!-- entries: category-tab-media -->

Qui indichi il nome file interno e un indirizzo esterno (solo https) e scegli l'**Immagine principale** e l'**Icona** dalla libreria del gruppo.

## Eliminare una categoria
<!-- entries: product-categories-new -->

1. Sulla riga premi **Elimina**.
2. Conferma in **Elimina categoria**.

Compare *Categoria «Nome» eliminata*.

> [!WARNING]
> L'eliminazione è **definitiva** e non c'è cestino. Le **sottocategorie non vengono eliminate** con la categoria: finché ci sono, la categoria non si può eliminare.

### Quando non si può eliminare

Se la categoria è ancora usata compare **La categoria «Nome» è in uso** con l'elenco di ciò che la usa: sottocategorie, prodotti, prodotti che la usano come categoria di varianti, prodotti composti, altre categorie, promozioni e punti vendita. Togli la categoria da lì (o elimina prima le sottocategorie) e riprova. Il controllo mostra un tipo di riferimento per volta: dopo aver tolto quelli elencati ne possono comparire altri.

## Eliminare più categorie in una volta
<!-- entries: product-categories -->

Chi può modificare i prodotti vede le **caselle di selezione** sulle categorie che può modificare. Seleziona e premi **Elimina**: la conferma indica quante sono; fino a 20 per volta. Le categorie si trattano nell'ordine dell'elenco, quindi un **genitore scelto insieme ai suoi figli resta**. Il **riepilogo** elenca le categorie eliminate e quelle ancora **in uso**, che restano dove sono.
