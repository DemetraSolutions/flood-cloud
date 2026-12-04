---
id: impostazioni-regole-magazzino
title: Regole di magazzino
order: 72
parent: impostazioni-gruppo
entries: [group-settings-warehouse-rules, warehouse-rules-new]
---

Le **regole di magazzino** sono le causali dei movimenti di magazzino: dicono se un movimento carica o scarica la merce e come cambiano la quantità e il valore delle giacenze. Si trovano nella sezione **Regole di magazzino** della scheda del gruppo.

## Capire le regole di magazzino

La tabella mostra, per ogni regola, il **Nome**, il **Tipo** (**Carico** o **Scarico**), la **Controparte** (**Fornitori**, **Clienti** o **Interno**), se è la regola della **Cassa** (**Resi della cassa** o **Vendite della cassa**) e l'**Origine**: **Standard** oppure **Personalizzata**.

- Le regole **standard** sono create insieme al gruppo: **non si modificano e non si eliminano**, e nella loro riga non ci sono azioni.
- Le regole **personalizzate** sono quelle aggiunte nel gruppo, al massimo 50 in totale.

## Creare una regola di magazzino
<!-- entries: warehouse-rules-new -->

1. Premi **Nuova regola**.
2. Scegli il **Tipo**: **Carico** o **Scarico**. Dopo la creazione il tipo non si può più cambiare.
3. Scrivi il **Nome**.
4. Scegli l'**Effetto sulla quantità** e l'**Effetto sul valore**: **= Invariato**, **+ Aumenta** oppure **- Diminuisce**.
5. Scegli la **Controparte**: **Fornitori**, **Clienti** o **Interno**.
6. Se serve, usa le spunte descritte sotto.
7. Premi **Salva**.

Compare *Elemento creato.* e la regola è in tabella con origine **Personalizzata**.

Le spunte cambiano in base al tipo:

- Per uno **Scarico** trovi **Usa l'unità del carico** (lo scarico usa l'unità di misura del carico) e **Regola di scarico della cassa (vendite)**.
- Per un **Carico** trovi **Regola di carico della cassa (resi)**.

Le spunte della cassa indicano la regola che la cassa usa per i resi (carico) e per le vendite (scarico). **Nel gruppo ce ne può essere una sola** per ciascun tipo: se ne spunti una quando un'altra regola ce l'ha già, il salvataggio è rifiutato con il messaggio *Esiste già un elemento con questo valore.* Togli prima la spunta all'altra regola.

## Modificare una regola di magazzino
<!-- entries: warehouse-rules-new -->

1. Apri **Azioni** sulla riga e scegli **Modifica**.
2. Cambia i campi (il **Tipo** è bloccato) e premi **Salva**.

Compare *Modifiche salvate.*

## Eliminare una regola di magazzino
<!-- entries: warehouse-rules-new -->

1. Apri **Azioni** sulla riga e scegli **Elimina**.
2. Conferma con **Elimina** nella finestra *Elimina elemento*.

> [!WARNING]
> L'eliminazione non si può annullare. Le regole standard non si possono eliminare: il messaggio è *È un elemento standard: non si può modificare né eliminare.*
