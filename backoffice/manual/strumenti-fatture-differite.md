---
id: strumenti-fatture-differite
title: Fatture differite
order: 69
parent: strumenti
entries: [deferred-invoices]
---

La pagina **Fatture differite** del menu **Strumenti** (chiamata anche **fatture riepilogative**) raccoglie in un solo posto quello che resta **da fatturare**: gli **scontrini non riscossi**, i **DDT** e gli **addebiti** non riscossi. Le sorgenti sono **raggruppate per azienda e cliente** e da ogni gruppo puoi creare **una fattura differita (TD24)**, anche per molti gruppi insieme. La vede chi può leggere i documenti; per **creare** le fatture servono i permessi di modificare i documenti e le vendite. Gli scontrini e gli addebiti si possono fatturare anche uno alla volta dalle pagine [Scontrini e addebiti](manual:documenti-scontrini-addebiti); i DDT si fatturano anche dal loro dettaglio.

Lavori sul **gruppo di lavoro** scelto: se non ne hai uno, la pagina te lo chiede.

## Le tre schede
<!-- entries: deferred-invoices -->

- **Scontrini non riscossi**: gli scontrini fiscali non annullati né resi, con un importo ancora **non pagato** e non già fatturati.
- **DDT**: i documenti di trasporto non ancora fatturati.
- **Addebiti**: gli addebiti alla camera non annullati né resi, con un importo ancora non pagato e non già fatturati.

La scheda scelta e i filtri restano nell'indirizzo della pagina: puoi salvarla tra i preferiti o condividerla.

## Il periodo e i filtri
<!-- entries: deferred-invoices -->

Il periodo parte da **Dal** e arriva fino a **Al** (compreso) ed è **obbligatorio**: se non scegli le date vedi gli **ultimi 30 giorni**. Può durare **al massimo un anno** e la data iniziale non può essere dopo quella finale; se il periodo non va, la pagina non legge nulla e te lo dice.

Puoi restringere l'elenco per **azienda** (se puoi leggere le aziende), **punto vendita** e **cliente** (se puoi leggere i prodotti, perché i clienti si cercano da lì). I filtri restringono sempre: non fanno vedere più di quello che il tuo profilo può vedere.

## Leggere i gruppi
<!-- entries: deferred-invoices -->

Ogni riga è un **gruppo**: la coppia di **azienda** e **cliente**. Vedi quante sorgenti ha (**Sorgenti**), il **totale**, quanto è ancora **non riscosso** (non per i DDT), i **punti vendita** da cui vengono e le date della prima e dell'ultima. I gruppi sono **venti per volta**: sotto la tabella scegli quanti vederne (10, 20 o 50) e passa alla pagina successiva o precedente. Se non c'è niente vedi **Niente da fatturare**; se la lettura non riesce, **Riprova** la ripete.

**Mostra le sorgenti** apre l'elenco delle sorgenti del gruppo, ognuna con il collegamento alla **vendita** o al **DDT** per controllarla. L'elenco mostra le **100 sorgenti più vecchie**: se il gruppo ne ha di più compare il segno **Più di 100** e un avviso. Una fattura ne raccoglie **al massimo 100**, quindi in una volta si fatturano le 100 più vecchie; poi rileggi l'elenco per le altre.

Con **Apri nell'editor** apri la fattura di quel solo gruppo nell'editor delle fatture, con le sue sorgenti già scelte: serve quando vuoi controllare la fattura prima di emetterla o compilare tu i pagamenti.

## Esportare le candidate
<!-- entries: deferred-invoices -->

**Esporta** salva le candidate della **scheda aperta**, con gli stessi **filtri e lo stesso periodo** della pagina (ma tutte, non solo la pagina che vedi), in **CSV** oppure in **Excel (XLSX)**: scegli il formato nel menu. Una riga per ogni coppia cliente e azienda, con numero di documenti, totale, non riscosso, primo e ultimo documento e punti vendita. Le vendite senza cliente sono in fondo al CSV (riga **Senza cliente** per azienda) e in un foglio a parte, **Senza cliente**, nel file Excel. Il file contiene **al più 20 000 righe**: se sono di più, restringi per azienda, punto vendita, cliente o periodo. Il pulsante è spento finché il periodo non è valido.

## Le sorgenti senza cliente
<!-- entries: deferred-invoices -->

In fondo alla scheda, sotto **Senza cliente**, trovi le sorgenti che **non hanno un cliente**, una voce per azienda. Il vecchio strumento le scartava senza avvisare: qui sono dichiarate, ma **non si fatturano da questa pagina**.

- Per uno **scontrino** o un **addebito**: aprili dall'elenco delle vendite (il collegamento **Apri l'elenco da fatturare** ti porta sulla pagina giusta, con il periodo e il filtro «da fatturare»), selezionali e apri l'editor della fattura riepilogativa: lì **scegli il cliente**.
- Per un **DDT**: un DDT ha sempre un cliente, quindi uno senza è un'**anomalia dei dati** e non si può fatturare.

## Creare le fatture
<!-- entries: deferred-invoices -->

1. Spunta i gruppi da fatturare (**al massimo 20** per volta; con la casella in cima li selezioni tutti, fino a 20) e premi **Crea fatture**.
2. Si apre la **conferma**, che elenca i gruppi: verrà creata **una fattura differita TD24 per ogni gruppo**, con le righe e gli sconti delle sorgenti, che risulteranno **fatturate**. Puoi indicare la **data** delle fatture (se la lasci vuota è quella di adesso) e, se i gruppi sono di una sola azienda, il **sezionale** (se lo lasci vuoto è quello del punto vendita). Se le sorgenti di un gruppo sono di **più punti vendita** devi **scegliere** quello della fattura.
3. Premi **Crea** nella conferma. La richiesta è una sola; ogni gruppo però è **indipendente**: se uno non riesce, gli altri vengono creati lo stesso.

I **pagamenti** della fattura sono quelli del **cliente** (le sue condizioni e la modalità di pagamento). Se un cliente non li ha, la fattura di quel gruppo **non viene creata** e te lo dice: apri il gruppo con **Apri la fattura nell'editor** e compila i pagamenti a mano.

Finita la richiesta vedi l'**esito di ogni gruppo**:

- **Creata**: la fattura è nata; il numero è un collegamento per aprirla.
- **Già creata**: la fattura era stata fatta da un tentativo precedente (per esempio dopo una connessione caduta); non ne viene creata un'altra.
- **Non creata**: con il motivo (cliente senza pagamenti, punto vendita da scegliere, sorgente annullata, già fatturata o cambiata nel frattempo, aziende o clienti diversi…). Nei casi in cui i dati sono da correggere trovi **Apri la fattura nell'editor**.

L'elenco si **aggiorna da solo**: i gruppi fatturati spariscono. Se non sai se le fatture sono state create (per esempio per un errore di rete), la conferma ti dice di **riprovare**: la stessa richiesta non crea mai due volte le stesse fatture.

Le creazioni sono limitate a **6 richieste al minuto**: se ricevi un avviso di troppe richieste, aspetta un momento e riprova.
