---
id: crm-tag-segmenti
title: Tag e segmenti
order: 59
parent: crm
entries: [crm-tags-new, crm-segments-new]
---

I **tag** sono etichette sui clienti; i **segmenti** sono filtri salvati. Si gestiscono dalle pagine **Tag** e **Segmenti** del [CRM](manual:crm).

## Tipi di tag
<!-- entries: crm-tags-new -->

- **Manuale**: lo assegni e lo togli tu a ogni cliente.
- **Automatico dinamico**: si calcola a ogni lettura dai dati di oggi e non viene salvato. Se il cliente non soddisfa più la regola, il tag sparisce.
- **Automatico conquistato**: viene salvato la prima volta che la regola è vera per il cliente e resta per sempre.

Il **Tipo** e la **Modalità** si scelgono alla creazione e **non si possono cambiare**.

## Creare un tag
<!-- entries: crm-tags-new -->

1. Nella pagina **Tag** premi **Nuovo tag** (oppure **Aggiungi tag suggeriti** per avere un gruppo di tag già pronti).
2. Scrivi il **Nome**: fino a 40 caratteri, non ripetibile.
3. Scegli il **Colore**: vedi un **Esempio** del tag.
4. Se vuoi, scrivi una **Descrizione** (fino a 200 caratteri, senza dati sanitari).
5. Scegli il **Tipo**. Per un tag automatico scegli anche la **Modalità** e i **Punti vendita della regola** (nessuna scelta: tutti i punti vendita).
6. Per un tag automatico scrivi le **Condizioni della regola** (vedi sotto).
7. Premi **Crea tag**.

## Scrivere condizioni
<!-- entries: crm-tags-new, crm-segments-new -->

Le condizioni sono a gruppi. Ogni gruppo ha le sue condizioni, che **devono essere tutte vere** oppure **basta che una sia vera**; se hai più gruppi scegli anche **I gruppi si combinano**. Ogni condizione ha una **Misura** (per esempio **Visite**, **Incassato**, **Giorni dall'ultima visita**, **Stato del cliente**, **Segmento RFM**), un **Periodo** quando serve, un **Confronto** (**almeno**, **al massimo**, **esattamente**, **tra**…) e un **Valore**.

Usa **Aggiungi condizione** e **Aggiungi gruppo**; **Togli la condizione** la elimina. I limiti sono scritti sotto l'editor.

Le misure che richiedono dati che non puoi leggere (per esempio i dati dei contatti) compaiono come non disponibili. Il periodo non può essere più lungo della finestra di profilazione del gruppo.

Con **Anteprima** vedi quanti clienti corrispondono oggi, con un campione di 20: non scrive nulla.

## Modificare ed eliminare un tag
<!-- entries: crm-tags-new -->

Clicca il tag nell'elenco, cambia i campi e premi **Salva**. Per eliminarlo premi **Elimina tag** e conferma.

> [!WARNING]
> Il tag viene tolto a **tutti** i clienti e non si può annullare. I segmenti che lo usano restano da rivedere.

Se un tag o un segmento usa un elemento che non esiste più (un punto vendita, un prodotto, un altro tag) l'elenco mostra un'etichetta rossa: apri l'elemento e rivedi le condizioni. Se qualcun altro ha modificato lo stesso elemento compare *…è stato modificato da qualcun altro*: premi **Ricarica**.

## Assegnare i tag ai clienti
<!-- entries: crm-tags-new -->

Nella **Scheda cliente**, sezione **Tag**, scegli un tag manuale e premi **Aggiungi**; **Togli** lo rimuove. I tag automatici non si cambiano a mano. Per più clienti insieme, nella pagina **Clienti** spunta i clienti e usa **Aggiungi questi tag** o **Togli questi tag**, poi **Applica**. Puoi modificare fino a 500 clienti per volta e un tag non può essere aggiunto e tolto insieme.

## Creare un segmento
<!-- entries: crm-segments-new -->

1. Nella pagina **Segmenti** premi **Nuovo segmento** (o **Aggiungi segmenti suggeriti**).
2. Scrivi il **Nome** (fino a 60 caratteri, non ripetibile) e una **Descrizione** facoltativa.
3. Scrivi le **Condizioni del segmento**, come per i tag.
4. Controlla con **Anteprima**.
5. Premi **Crea segmento**.

Un segmento non viene mai scritto sul cliente: è solo un filtro salvato. Per modificarlo clicca il suo nome e premi **Salva**; per eliminarlo premi **Elimina segmento** e conferma (non si può annullare).
