---
id: strumenti-modelli-email
title: Template e-mail
order: 68
parent: strumenti
entries: [email-templates, email-templates-new]
---

I **Template e-mail** sono i testi e l'HTML delle e-mail che il gruppo invia ai clienti: conferme di prenotazione, appuntamenti e report. Sono **del gruppo**, non di un singolo punto vendita: i punti vendita scelgono quali usare nelle loro impostazioni.

La voce è nel menu quando il gruppo ha la funzione **Email** attiva. Serve avere scelto un gruppo.

## L'elenco dei template

La pagina **Template e-mail** mostra **Nome** e **Ultima modifica** di ogni template. Con **Cerca per nome** restringi l'elenco. Clicca sull'intestazione di una colonna per cambiare l'ordine. Se non ce ne sono vedi **Nessun template e-mail**.

Clicca sul nome per aprire un template.

## Creare un template
<!-- entries: email-templates-new -->

1. Premi **Nuovo template**.
2. Se vuoi, scegli un modello da **Parti da un modello**: riempie nome, testo e HTML con un esempio. Prima di salvare **sostituisci il logo**. I modelli disponibili dipendono dalle funzioni del gruppo: **Report avanzato**, le **Prenotazione tavolo…** (con le sale e i tavoli) e **Prenotazione appuntamento confermata** (con i servizi).
3. Scrivi il **Nome** (obbligatorio).
4. Scrivi il **Testo**: è la versione in solo testo, per i programmi di posta che non mostrano l'HTML (al massimo 64 KB).
5. Scrivi il **Codice HTML** (al massimo 256 KB). Viene salvato **così come lo scrivi**: usa stili in linea e immagini https.
6. Premi **Crea template**. Compare **Template creato**.

Se scegli un modello dopo aver già scritto qualcosa, la pagina chiede **Sostituire il contenuto?**: con **Sostituisci** nome, testo e HTML che avevi scritto sono rimpiazzati da quelli del modello.

### I segnaposto

Nel testo e nell'HTML puoi usare dei segnaposto, che vengono sostituiti al momento dell'invio. Sotto l'editor trovi l'elenco: `%placeName%`, `%placeTelephone%`, `%name%`, `%surname%`, `%date%`, `%hours%`, `%pax%`, `%notes%`, `%status%`, `%contactEmail%`, `%contactTelephone%`, `%startDate%` e `%endDate%`.

### L'anteprima

A fianco dell'editor, l'**Anteprima** mostra come appare l'HTML. È un riquadro isolato: gli script non vengono eseguiti, i collegamenti non si aprono e sono mostrati solo gli stili in linea e le immagini https. L'anteprima si aggiorna mentre scrivi.

## Modificare un template
<!-- entries: email-templates-new -->

1. Dall'elenco clicca il nome del template.
2. Modifica **Nome**, **Testo** o **Codice HTML**. Sotto il titolo vedi **Ultima modifica**.
3. Premi **Salva**. Il pulsante è attivo solo se hai cambiato qualcosa. Compare **Template salvato**.

Se esci dalla pagina con modifiche non salvate, la pagina chiede **Uscire senza salvare?** e con **Esci senza salvare** le perdi.

Se qualcun altro ha salvato lo stesso template dopo che lo hai aperto, vedi l'avviso che è stato modificato da qualcun altro. Premi **Ricarica il template** per leggere l'ultima versione: **le tue modifiche non salvate andranno perse**.

## Eliminare un template
<!-- entries: email-templates-new -->

1. Nell'elenco premi **Elimina** sulla riga del template.
2. Conferma con **Elimina** nella finestra **Elimina template**.

> [!WARNING]
> L'eliminazione è **definitiva**: non c'è cestino e non si può annullare.

Se il template è **in uso** da un punto vendita (nelle impostazioni delle prenotazioni o degli appuntamenti) l'eliminazione è rifiutata. Compare **Il template «…» è in uso** con l'elenco dei punti vendita. Scegli un altro template in quei punti vendita e riprova.

## Se la pagina non carica

Se la lettura non riesce vedi **Impossibile caricare i template e-mail** con il pulsante per riprovare.
