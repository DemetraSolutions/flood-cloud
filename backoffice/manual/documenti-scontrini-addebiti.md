---
id: documenti-scontrini-addebiti
title: Scontrini e addebiti
order: 44
parent: documenti
entries: [documents-receipts, documents-charges]
---

Nel menu **Documenti** trovi anche **Scontrini** e **Addebiti**: sono le vendite fatte in cassa, lette dal backoffice. Servono a ritrovare uno scontrino, a esportare l'elenco, a correggere un errore di fatturazione e a **raccoglierli in una fattura riepilogativa**. Li vede chi può leggere le vendite. Gli altri documenti (fatture, DDT, ordini…) sono spiegati in [Documenti](manual:documenti).

Gli **scontrini** sono le vendite chiuse con lo scontrino. Gli **addebiti** sono le vendite addebitate a una **camera** (per esempio quelle di un albergo) e poi da incassare. Le due pagine sono uguali, con una sola differenza: gli addebiti hanno il filtro e la colonna della **camera**.

## Leggere l'elenco
<!-- entries: documents-receipts, documents-charges -->

Vedi **numero** (chiusura e scontrino), **data e ora**, **cliente**, **importo**, **punto vendita**, **operatore** e, per un gruppo con i tavoli, il **tavolo**. Il numero è un collegamento: cliccalo per aprire la vendita, con le sue righe, i pagamenti e le azioni.

L'elenco mostra **25 vendite per volta**: sotto la tabella scegli quante vederne e vai alla pagina successiva o precedente. Se non c'è nulla vedi **Nessuna vendita**; se la lettura non riesce, il pulsante **Riprova** legge di nuovo, e se è troppo lenta ti chiede di restringere il periodo. **Aggiorna** legge l'elenco un'altra volta. Per cambiare l'ordine clicca sull'intestazione di **Numero**, **Data** o **Importo**: un secondo clic inverte il verso; senza una scelta le vendite sono dalla più recente, e cambiando ordine l'elenco riparte dalla prima pagina.

### Il periodo

Il periodo parte da **Dal** e arriva fino a **Al** (compreso), nel fuso orario del tuo browser. Se non lo scegli sono gli **ultimi 30 giorni**. Il periodo può durare **al massimo un anno** e la data iniziale non può essere dopo quella finale: altrimenti la pagina lo segnala e non carica nulla.

### I filtri

Puoi restringere l'elenco per **azienda**, **punto vendita**, **operatore** (se puoi leggere gli utenti), **modo di pagamento** (contanti, elettronico, assegno, ticket, prepagato), **numero della chiusura**, **numero dello scontrino**, **importo** (da – fino a, estremi compresi), **tavolo** e, solo per gli addebiti, **camera**. Altri due filtri aiutano la fatturazione: **Già fatturati** e **Che si possono fatturare**. I filtri restano nell'indirizzo della pagina: puoi copiarlo e condividerlo. Se l'importo massimo è sotto il minimo la pagina lo segnala e non carica nulla.

### Gli indicatori

Accanto al numero, una riga può mostrare dei **segni**: **Non pagato** (resta da incassare), **Fatturato** (è già stato raccolto in una fattura), **Annullato** e **Reso** (con i numeri degli scontrini di reso). Le parole contano più del colore.

## Esportare l'elenco
<!-- entries: documents-receipts, documents-charges -->

**Esporta** salva **tutte** le vendite che passano i filtri, non solo la pagina che vedi, in un file da aprire con un foglio di calcolo. Scegli il formato nel menu: **CSV** oppure **Excel (XLSX)**, con la stessa tabella (nel file Excel importi e quantità sono numeri). Per ogni vendita il file ha una riga con i suoi dati e una riga per ogni suo prodotto.

Il file contiene **al più 20 000 vendite**: se sono di più il pulsante ti dice di restringere i filtri. Si può scaricare **un file per volta** e non troppo spesso: se ricevi un avviso di troppe richieste, riprova tra poco. Il pulsante è spento finché il periodo o gli importi non sono validi.

## Azzerare «fatturato»
<!-- entries: receipts-write -->

Quando una vendita è raccolta in una fattura riepilogativa risulta **Fatturata** e non si può raccogliere di nuovo. Se la fattura è stata fatta per errore, o va rifatta, puoi togliere il segno dalla riga con **Azzera fatturato**. Serve il permesso di **modificare i documenti**.

Il programma chiede conferma e dice che cosa succede: la vendita **torna fatturabile**; **non cambia nient'altro** (righe, pagamenti, magazzino) e **non cambia la fattura** che l'aveva raccolta. Se vuoi annullare anche quella devi occuparti della fattura a parte, dalla sua pagina in [Documenti](manual:documenti).

> [!NOTE]
> La conferma lavora sulla versione della vendita che vedi. Se nel frattempo qualcun altro l'ha modificata, o il segno era già stato tolto, il programma lo dice, rilegge l'elenco e ti lascia confermare di nuovo con i dati aggiornati. Se per un problema di rete non sai se l'azzeramento è riuscito, controlla la riga prima di riprovare.

## La fattura riepilogativa
<!-- entries: receipts-write -->

Una **fattura riepilogativa** raccoglie più scontrini o addebiti in una sola fattura al cliente (**TD24**, fattura differita). Con il permesso di **modificare i documenti**, sulle righe che si possono fatturare compare una casella. Una vendita si può raccogliere se è uno scontrino o un addebito, **non è annullata né resa**, ha un importo **non pagato** e **non è già fatturata**; le altre righe non hanno la casella.

1. Spunta le vendite (da **1 a 100**) o usa **Seleziona le vendite fatturabili della pagina**.
2. Premi **Fattura riepilogativa**: si apre l'editor della fattura con l'azienda, il punto vendita e il cliente della **prima** vendita scelta.
3. Controlla l'anteprima e le anomalie, poi emetti la fattura.

Le **righe** della fattura le scrive il programma: una per ogni vendita e aliquota IVA, con il riferimento allo scontrino. Le vendite raccolte passano a **Fatturato**; **pagamenti e importi non pagati non cambiano** e il magazzino non si muove (la vendita lo aveva già scaricato).

Il programma rifiuta la fattura se le vendite sono di **aziende diverse** o di **clienti diversi** (una vendita senza cliente va bene con qualunque cliente) e se una è stata raccolta da qualcun altro nel frattempo. Per cambiare il cliente scegline un altro nell'editor. Per fatturare in una volta molti clienti (e anche i DDT) usa lo strumento [Fatture differite](manual:strumenti-fatture-differite).

## Azioni sulla selezione
<!-- entries: receipts-write, documents-receipts, documents-charges -->

Chi può scrivere i documenti seleziona le righe (scontrini e addebiti da fatturare e quelli già fatturati) e trova nella barra della selezione:

- **Crea fattura riepilogativa**: apre una finestra in cui puoi indicare **data** e **sezionale** delle fatture e, se le vendite sono di più punti vendita, il **punto vendita**. Il cloud raggruppa le vendite per azienda, cliente e tipo (scontrini e addebiti non si mescolano) e crea **una fattura TD24 per gruppo**. Se le vendite fanno più di **20 fatture** la richiesta viene rifiutata per intero: selezionane meno. Il riepilogo mostra le fatture create, con il **collegamento a ciascuna**, quelle non riuscite con il motivo e le vendite escluse (già fatturate, annullate o rese, nulla da riscuotere, senza cliente). Ripetere la richiesta subito dopo non duplica le fatture.
- **Fattura riepilogativa**: apre l'editor della fattura con le vendite scelte, per rivederla prima di emetterla.
- **Azzera stato**: toglie il segno «fatturato» dalle vendite fatturate selezionate (fino a 100 per volta), dopo una conferma. Il riepilogo dice quali sono state azzerate e quali no (per esempio le fatture, o le vendite non fatturate).

## Lotto, matricole e resi di merce tracciata

Se il gruppo ha la **tracciabilità**, nella scheda **Prodotti** del dettaglio di una vendita compare la colonna **Lotto e matricole** (solo se almeno una riga ha un lotto o delle matricole; se sono molte, vedi le prime e **e altre N**). Nella scheda **Resi**, la colonna **Matricole rese** dice quali matricole sono tornate con ciascun reso.

Nella finestra **Rendi**, per una riga che ha delle matricole vedi quali sono **ancora da rendere** (quelle già rese con un reso non annullato non sono più offerte). Se ne restano più della quantità che rendi, indica **quali tornano**, una alla volta (Invio dopo ognuna); se ne restano esattamente quante ne rendi, puoi non indicarle. Il reso è rifiutato, e l'errore compare sulla riga, se le matricole non sono tante quanti i pezzi resi (*Le matricole devono essere tante quanti i pezzi resi*, controllo fatto dal sistema al momento dell'invio) o se non sono tra quelle ancora da rendere (*Una o più matricole non sono tra quelle ancora da rendere di questa riga*). La merce resa rientra nel suo lotto e le matricole tornano in giacenza.
