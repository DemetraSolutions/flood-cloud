---
id: documenti-corrispettivi
title: Corrispettivi e fatture
order: 46
parent: documenti
entries: [documents-receipts-invoices]
---

La pagina **Corrispettivi e fatture** del menu **Documenti** è il **rapporto del mese**: per ogni punto vendita e per ogni giorno ti dice quanto hanno incassato le stampanti fiscali (i **corrispettivi**), quante **fatture** sono state emesse e il **totale combinato**. Serve per il registro dei corrispettivi, per controllare la numerazione delle fatture e per preparare i dati dell'IVA. La vede chi può leggere i documenti. Gli altri documenti sono spiegati in [Documenti](manual:documenti), le chiusure una per una in [Chiusure, turni e ticket](manual:documenti-chiusure-turni-ticket).

Non c'è nulla da inserire, modificare o cancellare: il rapporto è **calcolato dal server** ogni volta che apri la pagina, dalle chiusure delle casse e dalle fatture. Se una cifra non torna si corregge alla fonte (la chiusura alla cassa, la fattura nei documenti) e poi si preme **Aggiorna**.

## Scegliere il mese e i filtri
<!-- entries: documents-receipts-invoices -->

In alto scegli il **mese**: se non scegli nulla vedi il **mese corrente**. Puoi restringere per **azienda** (se puoi leggere le aziende) e per **punto vendita**. Mese e filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. Vedi solo ciò che rientra nel tuo perimetro: un amministratore di gruppo tutto il gruppo, un amministratore di azienda le sue aziende, un responsabile di punto vendita i suoi punti vendita.

Se il mese ha troppi dati (molte chiusure o fatture) la pagina te lo dice e ti chiede di restringere per azienda o per punto vendita. Se la lettura richiede troppo tempo vedi un avviso di servizio non disponibile: riprova con **Riprova**. **Aggiorna** legge i dati un'altra volta.

## Come sono calcolate le cifre
<!-- entries: documents-receipts-invoices -->

Il **giorno** è quello della **data dello Z** (della chiusura fiscale) o della fattura, nel fuso orario del punto vendita. Per ogni punto vendita e giorno:

- **Corrispettivi netti** = importo della chiusura meno gli **annullati** e meno i **resi**. L'**IVA** (imponibile e imposta di ogni aliquota) è quella delle chiusure meno quella degli annullati e dei resi. Le operazioni esenti hanno una colonna per **natura**, con **N6** e **N7** separate.
- **Fatture** = i documenti del giorno, divisi per tipo: **TD01**, **TD02**, **TD03**, **TD06**, **TD25**, **TD26**, **TD24 da DDT**, **TD24 da scontrini** e **Altre**. Le **note di credito** (TD04) stanno in una colonna a parte.
- **Totale combinato** = corrispettivi netti + fatture - note di credito - **scontrini poi fatturati**.

> [!NOTE]
> Una **fattura riepilogativa** (TD24) raccoglie scontrini già incassati. Se si sommassero sia gli scontrini sia la fattura, quei soldi verrebbero contati due volte. Per questo la colonna **di cui non riscossi poi fatturati** mostra quanto degli scontrini del giorno è finito in una fattura, e il totale combinato lo toglie: **uno scontrino pesa una volta sola, nella fattura**.

Tutti gli importi sono calcolati in **centesimi interi** dal server e mostrati in euro: la pagina non somma nulla da sola, quindi i totali sono quelli del server.

## Leggere il rapporto
<!-- entries: documents-receipts-invoices -->

In alto trovi i **totali del mese** di tutti i punti vendita: **corrispettivi netti**, **fatture**, **note di credito**, **scontrini poi fatturati** e **totale combinato**.

Sotto c'è una **tabella per ogni punto vendita**, in ordine di nome; l'ultima, **Fatture senza punto vendita**, raccoglie le fatture che non hanno un punto vendita. La tabella ha una riga per ogni giorno in cui c'è qualcosa e, in fondo, il **Totale** del punto vendita. Le colonne sono in gruppi:

- **Corrispettivi delle stampanti**: **lordo** delle chiusure, **annullati**, **resi**, **netto** e numero di **scontrini** (con quanti annullati);
- **IVA dei corrispettivi netti**: **imponibile** e **imposta** per ogni aliquota o natura che compare in quel punto vendita;
- **Altro**: **non ripartito per aliquota** (la parte del netto che non è assegnata a un'aliquota) e **di cui non riscossi poi fatturati**;
- **Fatture**: l'importo per tipo di fattura, con sotto quanti documenti sono, il **totale fatture** e le **note di credito**;
- **Totale combinato** del giorno.

Un trattino significa zero. Su uno schermo stretto la tabella scorre in orizzontale (si può scorrere anche con la tastiera, dopo aver messo il cursore sulla tabella); la colonna del giorno resta ferma.

### Il giorno "Ricostruita"
<!-- entries: documents-receipts-invoices -->

Alcune stampanti (per esempio le Epson) scrivono nella chiusura **solo il totale**, senza il dettaglio per aliquota. In quel caso il server **ricostruisce** il dettaglio dagli **scontrini fiscali** della stessa stampante e dello stesso rapporto, e il giorno porta il segno **Ricostruita**. L'importo resta quello della chiusura. Se gli scontrini non ci sono o non bastano, la parte non assegnata finisce in **non ripartito per aliquota**.

### La numerazione
<!-- entries: documents-receipts-invoices -->

Sotto ogni tabella, se il punto vendita ha emesso fatture, vedi per ogni **sezionale** (e separatamente per le **note di credito**) il primo e l'ultimo numero e **quanti documenti** ci sono. Il **controllo** dice se la numerazione è **continua**; se i documenti sono più dei numeri, un numero è stato **usato due volte**; se sono meno, ci sono **numeri mancanti** (un buco).

## Le anomalie
<!-- entries: documents-receipts-invoices -->

Le stampanti scrivono dati che non vanno sommati alla cieca. In fondo alla pagina l'elenco **Anomalie** mostra il numero di chiusure da controllare (il numero è sempre quello completo; l'elenco ne mostra al più 200) e, per ciascuna, il giorno, il punto vendita, che cosa non andava, l'importo che la chiusura aveva registrato e quanto **conta nei totali**.

Le anomalie **escluse dai totali** sono segnate **Esclusa dai totali**:

- **Chiusura ripetuta**: stesso dispositivo, stesso importo al centesimo, a pochi minuti da un'altra chiusura. È una ripetizione, non si somma.
- **Importo non credibile**: importo negativo, sopra un milione di euro o con dettagli incoerenti. Non si somma.

Quelle **corrette** (**Corretta, conta**) contano nei totali con il valore corretto:

- **Importo corretto dai dettagli**: l'importo non coincideva con la somma dei dettagli, che sono attendibili: vale la somma dei dettagli.
- **Annullati o resi corretti dai dettagli**: i totali di annullati o resi non coincidevano con i loro dettagli: valgono i dettagli.
- **Solo totale, senza scontrini**: la chiusura riporta solo il totale e non ci sono scontrini per ricostruire l'IVA: conta con il solo importo.

Se vedi un'anomalia che non ti aspetti, controlla la chiusura alla cassa o nel menu **Chiusure**.

## Come differisce dalla vecchia pagina
<!-- entries: documents-receipts-invoices -->

Rispetto al vecchio sistema le cifre sono volutamente diverse, perché il vecchio calcolo aveva errori:

- le **TD24 nate da scontrini non sono più contate due volte** (una volta come scontrini e una come fattura);
- **annullati e resi sono sottratti**, e non lasciati nelle colonne per aliquota;
- le chiusure **ripetute** e gli importi assurdi non sono più sommati, ma restano visibili nelle anomalie;
- le chiusure che portano solo il totale **non vengono più ignorate**: sono ricostruite dagli scontrini;
- il giorno è la **data dello Z**.

Per questo i totali di un mese passato possono non coincidere con quelli vecchi: sono quelli corretti.

## Scaricare il rapporto in XLSX
<!-- entries: documents-receipts-invoices -->

**Scarica XLSX** salva lo stesso rapporto in un file da aprire con un foglio di calcolo, con le stesse colonne della pagina: **un foglio per ogni punto vendita** (e uno per le fatture senza punto vendita), una riga per giorno, la riga del totale e sotto la numerazione dei sezionali. Gli importi sono numeri in euro, così puoi sommarli e filtrarli.

Si può scaricare **un file per volta** e non troppo spesso: se ricevi un avviso di troppe richieste riprova tra poco. Se il mese è troppo grande ti viene chiesto di restringere per azienda o per punto vendita; se la lettura richiede troppo tempo vedi un avviso di servizio non disponibile.
