---
id: aziende
title: Aziende
order: 20
entries: [account-companies, companies, companies-new, company-tab-eInvoicing, company-tab-invoiceNumbering, company-tab-bankAccounts, company-tab-mealVoucherIssuers, company-tab-customerApp, company-tab-media]
---

Un'**azienda** è l'intestatario fiscale di uno o più punti vendita: ha la sua ragione sociale, la partita IVA, l'indirizzo e i dati per emettere le fatture. Ogni punto vendita è collegato a una azienda. La pagina **Aziende** elenca le aziende del gruppo in cui lavori e permette di aprirle e, se il tuo profilo lo consente, modificarle o crearne di nuove.

## Vedere l'elenco delle aziende

L'elenco mostra, per ogni azienda, la **Ragione sociale**, la **Partita IVA**, la **Città**, la **Provincia**, il **Paese** e lo **Stato**:

- **Attiva**: l'azienda è in uso;
- **Disabilitata**: l'azienda esiste ma non è operativa;
- **Nel cestino**: l'azienda è stata messa nel cestino (la vedi solo se attivi il filtro del cestino).

Clicca sulla ragione sociale per aprire l'azienda. Puoi ordinare l'elenco per ragione sociale, partita IVA o città cliccando sull'intestazione della colonna (un secondo clic inverte il verso). Sotto la tabella scegli quante aziende vedere per pagina (10, 25, 50 o 100) e usa i pulsanti per andare avanti e indietro.

Se nessuna azienda corrisponde ai filtri vedi il messaggio **Nessuna azienda**.

## Cercare e filtrare le aziende

Sopra la tabella trovi i filtri. Restano nell'indirizzo della pagina, quindi puoi copiarlo e condividerlo.

- **Cerca**: scrivi parte della ragione sociale o della partita IVA. La ricerca parte da sola mentre scrivi.
- **Stato**: **Attiva** o **Disabilitata**. Scegli **Tutti gli stati** per toglierlo.
- **Paese**: restringe alle aziende di un paese. Dopo aver scelto un paese con le province compare anche il filtro **Provincia**.
- **Mostra il cestino**: spunta la casella per vedere le aziende nel cestino. Senza la spunta il cestino non si vede.

## Aziende di tutti i gruppi
<!-- entries: companies -->

Se non hai scelto un gruppo di lavoro, la pagina **Aziende** mostra le aziende di **tutti i gruppi** che gestisci. In questo caso compare la colonna **Gruppo** (clicca il nome per aprire il gruppo) e i filtri **Gruppo** e **Rivenditore**; con **Mostra tutti i gruppi** togli il filtro del gruppo.

Da questo elenco puoi aprire un'azienda, ma non crearne di nuove né metterle nel cestino: per farlo scegli prima un gruppo con il selettore in alto. Se puoi creare aziende, sopra l'elenco compare l'avviso **Scegli un gruppo con il selettore in alto per creare un'azienda.**

## Creare una nuova azienda
<!-- entries: companies-new -->

1. Scegli il gruppo di lavoro con il selettore in alto (se non l'hai già fatto).
2. Apri **Aziende** e clicca **Nuova azienda**.
3. Compila la scheda **Generale** (vedi [Compilare la scheda Generale](manual:aziende#compilare-la-scheda-generale)). Sono obbligatori: **Ragione sociale**, **Partita IVA**, **Indirizzo**, **CAP**, **Città**, **Paese** e **Valuta**.
4. Clicca **Crea azienda**.

Se tutto è corretto vedi il messaggio **Azienda creata.** e si apre la pagina dell'azienda, ora con tutte le sue schede. Alla creazione compili soltanto la scheda Generale: la fattura elettronica, la numerazione e le altre schede si compilano dopo, dalla pagina dell'azienda.

Se un campo non è valido, il salvataggio non parte: il campo mostra l'errore e il cursore si sposta sul primo campo da correggere. Gli errori più comuni:

| Messaggio | Che cosa significa |
|---|---|
| Campo obbligatorio. | Hai lasciato vuoto un campo richiesto. |
| Valore già in uso. | Un'altra azienda attiva del gruppo ha già questa **Partita IVA**. |
| Formato non valido. | La **Partita IVA** o il **Codice fiscale** non rispettano le regole del paese scelto (per l'Italia sono controllati con le regole italiane). |
| Valore non corretto. | Il paese, la provincia o la valuta non sono accettati: scegli uno dei valori dell'elenco. |

> [!TIP]
> Se ripremi **Crea azienda** dopo un errore di rete non rischi di creare due aziende uguali: la richiesta viene riconosciuta come la stessa.

## Aprire un'azienda

Clicca la ragione sociale nell'elenco. La pagina mostra in alto il nome dell'azienda e, se serve, il suo stato (**Disabilitata** o **Nel cestino**). Sotto trovi le schede, una accanto all'altra; la scheda **Generale** è la prima. Le schede che vedi dipendono dai moduli attivi nel tuo gruppo.

Se hai accesso in sola lettura vedi la nota **Hai accesso in sola lettura: non puoi modificare questa azienda.** e i campi non sono modificabili.

## Modificare un'azienda
<!-- entries: companies-update -->

Per modificare:

1. apri la scheda e cambia i campi;
2. se vuoi, passa a un'altra scheda: le modifiche non si perdono cambiando scheda;
3. clicca **Salva**.

Il pulsante **Salva** resta spento finché non cambi qualcosa. Una scheda con modifiche non ancora salvate mostra il contrassegno **Non salvata**; una scheda con campi da correggere mostra il numero degli errori (per esempio **2 errori**). Con **Salva** si salvano **insieme** tutte le schede modificate: o vengono salvate tutte, o nessuna. Se c'è un errore, la pagina apre la prima scheda con un problema e porta il cursore sul primo campo da correggere.

Dopo il salvataggio vedi **Modifiche salvate.** I campi disattivati (in grigio) sono quelli che il tuo profilo non può cambiare.

### Uscire senza salvare

Se provi a lasciare la pagina con modifiche non salvate, compare la domanda **Uscire senza salvare?**. Con **Esci senza salvare** perdi le modifiche; con **Annulla** resti sulla pagina.

### Se un altro utente ha modificato l'azienda

Se mentre lavori un'altra persona salva la stessa azienda, il tuo salvataggio viene rifiutato con il messaggio **L'azienda è stata modificata da un altro utente.** (a volte accompagnato da: *I dati sono stati modificati nel frattempo: ricarica e riprova*). Clicca **Ricarica**: la pagina rilegge l'azienda aggiornata. Attenzione: ricaricando **perdi le modifiche che non avevi salvato**, quindi annota quello che avevi cambiato e rifallo.

## Compilare la scheda Generale
<!-- entries: companies-update, companies-new -->

La scheda **Generale** raccoglie i dati dell'azienda, in quattro blocchi.

**Dati dell'azienda**

- **Ragione sociale** (obbligatoria, massimo 150 caratteri).
- **Partita IVA** (obbligatoria, massimo 30 caratteri). Due aziende attive dello stesso gruppo non possono avere la stessa partita IVA.
- **Codice fiscale** (facoltativo, massimo 30 caratteri).
- **Valuta** (obbligatoria): scegli tra le valute del gruppo.

**Indirizzo**

- **Indirizzo**, **CAP**, **Città** e **Paese** sono obbligatori.
- **Provincia**: per i paesi che hanno un elenco di province è un menu a tendina; negli altri casi la scrivi a mano (massimo 10 caratteri). Se cambi il **Paese**, controlla di nuovo la provincia.

**Contatti**

- **E-mail** e **Telefono** (facoltativi).

**Stato e scadenza**

- **Stato** (**Attiva** o **Disabilitata**) e **Data di scadenza**. Se questi campi sono in grigio non puoi modificarli.

## Mettere un'azienda nel cestino, ripristinarla o eliminarla
<!-- entries: companies-new -->

Nell'elenco, il menu **Azioni** di ogni riga offre le operazioni che il tuo profilo può fare. Se il menu non compare, non puoi cambiare lo stato delle aziende.

**Mettere nel cestino**

1. Nel menu **Azioni** della riga scegli **Metti nel cestino**.
2. Conferma la domanda **Mettere l'azienda nel cestino?**: l'azienda finirà nel cestino e potrai ripristinarla.

L'azienda sparisce dall'elenco normale e compare con il filtro **Mostra il cestino**, con lo stato **Nel cestino**. I punti vendita collegati **mantengono il collegamento** all'azienda.

**Ripristinare**

Attiva **Mostra il cestino**, apri il menu **Azioni** della riga e scegli **Ripristina**. Il ripristino parte subito, senza ulteriori conferme, e compare il messaggio che l'azienda è stata ripristinata. Se nel frattempo un'altra azienda attiva del gruppo ha preso la stessa partita IVA, il ripristino è rifiutato con il messaggio **Un'altra azienda attiva del gruppo ha già questa partita IVA.**: correggi prima l'altra azienda.

**Eliminare per sempre**

Solo un'azienda che è già nel cestino si può eliminare. Dal menu **Azioni** scegli **Elimina** e conferma con **Elimina per sempre**.

> [!WARNING]
> L'eliminazione definitiva non si può annullare. Non è possibile eliminare un'azienda a cui sono ancora collegati dei punti vendita (anche quelli nel cestino): compare il messaggio **Esistono punti vendita collegati a questa azienda: scollegali prima di eliminarla.** Apri quei punti vendita e assegnali a un'altra azienda dalla loro scheda Generale, poi riprova.

## Campi riservati dell'azienda
<!-- entries: companies -->

Alcuni campi sono riservati a chi gestisce la piattaforma o i rivenditori: se sei tra questi puoi modificarli, gli altri utenti li vedono in grigio.

- **Stato** e **Data di scadenza** della scheda Generale.
- **Hub di fatturazione**, **Paese del trasmittente** e **Codice del trasmittente** della scheda Fattura elettronica.
- **Ricerca Cerved** della scheda Numerazione fatture.

Se provi a cambiare un campo riservato senza averne il diritto, il salvataggio è rifiutato con il messaggio **Non puoi modificare i campi riservati alla piattaforma e ai dealer.** Alla creazione di una nuova azienda questi campi hanno i valori standard (azienda **Attiva**, senza scadenza, senza hub).

## Mettere più aziende nel cestino in una volta
<!-- entries: companies -->

Chi può mettere le aziende nel cestino vede nell'elenco di un gruppo una colonna di **caselle di selezione** (non nell'elenco di tutti i gruppi e non nel cestino). Seleziona le aziende, oppure **Seleziona tutti** per l'intera pagina, e premi **Metti nel cestino**: una finestra dice quante sono e che le potrai ripristinare dal cestino. Fino a 100 aziende per volta; se ne scegli di più l'azione parte a blocchi. Alla fine un **riepilogo** dice quante sono state spostate e, per ognuna saltata, il **motivo**: già nel cestino, non più raggiungibile, non permessa al tuo ruolo o cambiata nel frattempo. Le saltate restano dove sono e l'elenco si aggiorna da solo.

La colonna **Scadenza licenza** mostra la fine della licenza dell'azienda; clicca l'intestazione per ordinare l'elenco per scadenza.
