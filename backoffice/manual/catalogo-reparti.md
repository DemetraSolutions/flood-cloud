---
id: catalogo-reparti
title: Reparti
order: 34
parent: catalogo
entries: [product-departments, product-departments-new]
---

I **reparti** sono quelli del registratore di cassa. Ogni reparto ha un **Codice**, un'**Aliquota** IVA e può valere per tutti i punti vendita o solo per alcuni. Si aprono dal menu **Catalogo**, voce **Reparti**.

L'elenco mostra **Codice**, **Nome**, **Aliquota** e **Stato**, con ricerca per nome, filtro per **Stato**, ordinamento e pagine.

## Creare un reparto
<!-- entries: product-departments-new -->

1. Premi **Nuovo reparto**.
2. Scrivi il **Codice**: il numero del reparto sul registratore, da 1 a 99. Deve essere **unico** nel gruppo: se è già usato vedi *Valore già in uso.*
3. Scegli l'**Aliquota** tra quelle del gruppo.
4. Scrivi il **Nome** nella lingua obbligatoria e, volendo, la descrizione.
5. Nella scheda **Disponibilità** scegli i punti vendita (nessuno = tutti). Se il gruppo ha i media, nella scheda **Media** scegli l'immagine.
6. Premi **Crea reparto**.

Compare *Reparto creato*. Puoi anche impostare **Non scontabile** (e, se il gruppo gestisce i monopoli, **Stampa su stampante fiscale secondaria**).

Per modificare un reparto clicca sul nome, cambia e premi **Salva** (*Reparto salvato*).

## Eliminare un reparto
<!-- entries: product-departments-new -->

Sulla riga premi **Elimina** e conferma: *Eliminare definitivamente il reparto «Nome»?* Compare *Reparto «Nome» eliminato*.

> [!WARNING]
> L'eliminazione è **definitiva** e non si può annullare.

Il reparto **non si può eliminare** se è l'ultimo reparto attivo della sua aliquota ed è ancora usato dai prodotti elencati: compare **Il reparto «Nome» è in uso**. Cambia il reparto di quei prodotti o attiva un altro reparto con la stessa aliquota, poi riprova.

## Eliminare più reparti in una volta
<!-- entries: product-departments -->

Con il permesso di modificare i prodotti, seleziona i reparti (casella a sinistra, o **Seleziona tutti**) e premi **Elimina**; fino a 20 per volta. Un reparto in uso dai prodotti, o ultimo reparto attivo della sua aliquota, non si elimina e resta: il **riepilogo** dice quali e perché.
