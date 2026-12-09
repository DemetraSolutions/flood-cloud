---
id: crm
title: CRM
order: 58
entries: [crm, crm-overview, crm-customers, crm-birthdays, crm-tags, crm-segments, crm-tags-new, crm-segments-new]
---

Il **CRM** ti aiuta a conoscere i clienti: chi compra, quanto spende, chi è tornato e chi no. Tutti i numeri si calcolano sulle vendite che hanno un cliente dell'anagrafica: le vendite senza cliente non entrano nel CRM, e non entrano i clienti nel cestino o **opposti alla profilazione** (opzione nella sezione **Generale** del contatto).

In alto trovi le pagine del CRM: **Panoramica**, **Clienti**, **Tag** e **Segmenti**, più le altre che il tuo profilo permette di vedere. Sotto trovi i filtri **Periodo** e **Punti vendita**, che valgono per tutte le pagine e restano scelti quando passi dall'una all'altra.

## Come leggere i numeri
<!-- entries: crm -->

- **Visita**: una giornata contabile distinta in un punto vendita. Più scontrini dello stesso cliente nello stesso giorno e punto vendita contano come una visita.
- **Finestra di profilazione**: i numeri sulla singola persona (segmenti, abitudini, prodotti preferiti, margine) usano solo le vendite degli ultimi mesi impostati nel gruppo. I conteggi complessivi usano tutta la storia delle vendite con cliente. Ogni pagina ti scrive le date esatte.
- **Nuovo**, **Ricorrente**, **Dormiente**: *nuovo* ha la prima vendita nel periodo; *ricorrente* aveva già comprato prima e compra anche nel periodo; *dormiente* aveva comprato prima e non compra nel periodo.

I pulsanti **?** accanto alle sezioni aprono una spiegazione più dettagliata.

## La panoramica
<!-- entries: crm-overview -->

La **Panoramica** riassume il periodo scelto in sezioni:

- **Clienti del periodo**: **Clienti attivi**, **Nuovi**, **Ricorrenti**, **Dormienti**, e i compleanni dei prossimi giorni con il collegamento **Vedi l'elenco**.
- **Frequenza delle visite**: quanti clienti hanno fatto 1, 2-3, 4-9 o 10 o più visite.
- **Concentrazione dell'incasso**: quanta parte dell'incasso arriva dai clienti che spendono di più.
- **Vendite con cliente identificato**: mese per mese, la quota di vendite con un cliente in anagrafica.
- **Coorti di ritorno**: per mese della prima vendita, quanti clienti sono tornati dopo 1, 3, 6 e 12 mesi. *incompleta* vuol dire che non è passato abbastanza tempo; sotto i 20 clienti non si vede la percentuale.
- **Segmenti RFM**: i clienti divisi in 11 gruppi (per esempio **Campioni**, **Fedeli**, **A rischio**, **Persi**) in base a quanto di recente, quanto spesso e quanto hanno speso. **Che cosa significa ogni segmento** li spiega uno per uno.
- **Fedeltà**: punti e credito delle carte nel periodo e i saldi attuali.

Se non vedi i dati subito, il calcolo può richiedere tempo: la pagina mostra l'avanzamento e puoi annullare. Se il periodo è troppo ampio riduci il periodo.

## L'elenco dei clienti
<!-- entries: crm-customers -->

La pagina **Clienti** elenca i clienti con **Stato**, **Segmento**, **Visite**, **Incassato**, **Scontrino medio**, **Ultima visita** e **Giorni dall'ultima visita**. Sopra la tabella vedi i **Totali dei clienti filtrati**.

Filtri disponibili:

- **Cerca per nome**: da 2 a 50 caratteri, trova i nomi che iniziano con il testo.
- **Stato**, **Segmento** e **Segmento salvato**.
- **Tag**, con **Come combinare i tag** (con tutti i tag scelti oppure con almeno uno).
- **Filtri numerici**: visite, incasso e giorni dall'ultima visita, "da" e "fino a".

Clicca il nome di un cliente per aprire la sua **Scheda cliente**, con visite, incassato, scontrino medio, prima e ultima visita, **Abitudini** (giorno, fascia oraria, canale e pagamento più frequenti), **Prodotti preferiti**, le visite per mese e i **Tag**. L'elenco degli acquisti si vede nella scheda del contatto.

## I compleanni
<!-- entries: crm-birthdays -->

La pagina **Compleanni** mostra i clienti con almeno una vendita il cui compleanno cade nei **Prossimi N giorni** (7, 14, 21 o 31, scelti in **Periodo**), con giorno e mese e quanti giorni mancano. Non si vede mai l'anno. Con più di 500 compleanni la richiesta è rifiutata: riduci i giorni o i punti vendita.

## Tag e segmenti: leggerli
<!-- entries: crm-tags, crm-segments -->

La pagina **Tag** elenca le etichette dei clienti. Quelle **manuali** si assegnano a mano; quelle **automatiche** si calcolano da una regola. La pagina **Segmenti** elenca i filtri salvati: con **Apri clienti** vedi l'elenco dei clienti con quel segmento applicato. Come si creano è nel capitolo [Tag e segmenti](manual:crm-tag-segmenti).
