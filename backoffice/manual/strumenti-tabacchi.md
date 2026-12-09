---
id: strumenti-tabacchi
title: Listino tabacchi e sincronizzazione
order: 65
parent: strumenti
entries: [tobaccos, tobacco-sync]
---

I tabacchi hanno due strumenti collegati: il **Listino Tabacchi** nazionale, che è unico per tutta la piattaforma, e la **sincronizzazione**, che porta quel listino nei prodotti di un gruppo.

## Il Listino Tabacchi nazionale
<!-- entries: tobaccos -->

La pagina **Listino Tabacchi** mostra il listino nazionale dei tabacchi (il file ufficiale ADM), **unico per tutta la piattaforma**. È la fonte da cui i gruppi ricevono i prezzi dei tabacchi quando li sincronizzi.

### Consultare il listino

Ogni riga è un prodotto, con **Codice**, **Nome**, **Categoria**, **Prezzo/kg**, **Prezzo** e **Barcode**. Un trattino (—) significa che il dato manca.

- **Cerca per nome o codice**: scrivi una parte del nome o del codice.
- Clicca sull'intestazione di una colonna per ordinare; un secondo clic inverte l'ordine.
- In fondo scegli quante righe vedere per pagina e passa da una pagina all'altra.

Ricerca, ordine e pagina restano nell'indirizzo della pagina. Se il listino è vuoto, o la ricerca non trova nulla, vedi **Nessun prodotto**.

### Importare il listino
<!-- entries: tobaccos -->

Il pulsante **Importa listino** in alto sostituisce **l'intero listino** con quello di un file Excel (.xlsx) ufficiale.

1. Premi **Importa listino** e scegli il file `.xlsx` (al massimo 10 MB).
2. La pagina chiede **Sostituire l'intero listino?** e ti dice il nome del file.
3. Conferma con **Sostituisci il listino**.

> [!WARNING]
> **Tutti i prodotti del listino attuale vengono eliminati** e sostituiti da quelli del file. L'operazione **non si può annullare**.

Durante l'importazione vedi **Importazione del listino in corso…**. Alla fine compare **Listino importato**, con quanti prodotti ci sono ora, quanti ce n'erano prima e quanto ci è voluto, e l'elenco riparte dalla prima pagina.

Il file non viene mai accettato a metà: **se c'è un solo errore il listino resta com'era**.

Cosa puoi vedere se l'importazione non riesce:

| Messaggio | Cosa fare |
|---|---|
| **Scegli un file Excel con estensione .xlsx.** | Hai scelto un altro tipo di file. |
| **Il file è troppo grande: il limite è 10 MB.** | Scegli un file più piccolo. |
| **Il file è vuoto.** / **Il file non contiene prodotti.** | Controlla di aver scelto il file giusto. |
| **Il file contiene troppi prodotti: il limite è 20.000.** | Il file ha più righe del consentito. |
| **Alcune righe del file non sono valide.** | Sotto il titolo **Importazione non riuscita: il listino non è stato modificato** trovi l'elenco **Riga N, colonna: problema**. Correggi il file e importalo di nuovo. Se l'elenco è troncato, correggi quelli mostrati e riprova per vedere gli altri. |
| **Troppe importazioni: riprova tra N secondi.** | Aspetta il tempo indicato. |
| **Il server è occupato con un'altra importazione: riprova tra poco.** | Qualcun altro sta importando: attendi e riprova. |

## Sincronizzare i tabacchi di un gruppo
<!-- entries: tobacco-sync -->

La pagina **Sincronizza tabacchi** (menu **Strumenti**, con un gruppo scelto) porta il listino nazionale nei **prodotti del gruppo**: **crea i tabacchi nuovi**, **aggiorna quelli esistenti** e **disattiva quelli usciti dal listino**. Si usa dopo che il listino nazionale è stato aggiornato.

La voce è nel menu quando il gruppo ha la funzione **Tabacchi, giochi e monopoli** attiva e il tuo profilo può sincronizzare i tabacchi.

### Lo stato della sincronizzazione

In cima alla pagina trovi la scheda **Stato**:

- **Voci del listino nazionale**: quante voci ha il listino.
- **Ultima importazione del listino**: quando è stato aggiornato.
- **Ultima sincronizzazione del gruppo**: la data e i conteggi dell'ultima sincronizzazione (inseriti, aggiornati, disattivati, riattivati, invariati). Se non ce n'è nessuna vedi che non risulta nulla; il registro attività conserva queste voci per un tempo limitato.

### Quando non si può sincronizzare

Se la sincronizzazione non può partire, il pulsante **Sincronizza** è spento e sotto **Non si può sincronizzare** trovi i motivi, con cosa fare:

- il gruppo non ha la funzione Tabacchi, giochi e monopoli: attivala nella scheda del gruppo;
- nessun punto vendita ha i tabacchi attivi: attivali nella scheda di almeno un punto vendita;
- il gruppo non ha un'aliquota IVA allo 0%: aggiungila nella scheda del gruppo;
- il gruppo non ha nessun listino prezzi: creane uno nella scheda del gruppo;
- il listino nazionale è vuoto: va importato prima nel **Listino Tabacchi**;
- il gruppo ha già il numero massimo di unità di misura e non c'è posto per kg e pz: elimina un'unità inutilizzata dalla scheda del gruppo.

### Sincronizzare, passo per passo

1. Premi **Sincronizza**: si apre la finestra **Sincronizza tabacchi**.
2. Scegli le opzioni:
   - **Movimenta magazzino** (compare solo se il gruppo può movimentare il magazzino): i tabacchi inseriti o aggiornati movimentano il magazzino;
   - **Non scontabile**: i tabacchi e le categorie create non accettano sconti;
   - **Punti vendita di disponibilità**: i punti vendita in cui i tabacchi sono disponibili. **Lasciando vuoto vale per tutti.**
3. Premi **Verifica**. Non viene scritto niente: ottieni **Cosa farebbe la sincronizzazione**, con i conteggi dei tabacchi che verrebbero inseriti, aggiornati, disattivati e riattivati.
4. Se i conteggi vanno bene premi **Sincronizza** e conferma.

Se cambi un'opzione dopo la verifica, la verifica decade e devi rifarla: il pulsante **Sincronizza** compare solo dopo una verifica che prevede almeno una modifica. Se la verifica dice che non c'è niente da cambiare, i tabacchi sono già allineati.

> [!WARNING]
> Sono cose da sapere prima di confermare:
> - la scelta dei **punti vendita sovrascrive la disponibilità di tutti i tabacchi toccati**, anche di quelli già esistenti: si perdono anche **preferiti, posizione e centro di produzione** per punto vendita;
> - i tabacchi **usciti dal listino** vengono **disattivati**; quelli disattivati che sono nel listino vengono **riattivati**, anche se li avevi spenti a mano;
> - **nome breve e descrizione breve** di tutti i tabacchi vengono azzerati;
> - l'operazione è **tutto o niente** e viene registrata nel registro attività.

#### Disattivazione di molti tabacchi

Se la verifica prevede di disattivare **più del 20%** dei tabacchi attivi, la finestra ti avvisa: **controlla che il listino nazionale sia completo**. La conferma diventa **Disattiva e sincronizza**, a ricordarti che stai disattivando molti prodotti.

### Dopo la sincronizzazione

La pagina mostra **Sincronizzazione completata** con i conteggi (tabacchi inseriti, aggiornati, disattivati, riattivati, invariati, voci del listino saltate, categorie create). Le liste di prodotti e categorie del gruppo vengono ricaricate, quindi i tabacchi nuovi compaiono subito nel catalogo. Chi può leggere il registro attività trova il collegamento **Apri il registro attività**.

### Errori che puoi incontrare

| Messaggio | Cosa significa |
|---|---|
| **È in corso un'importazione o una sincronizzazione del catalogo su questo gruppo: riprova tra poco.** | Un'altra operazione sul catalogo sta lavorando: attendi. |
| **Hai raggiunto il limite orario di sincronizzazioni e verifiche** | Aspetta il tempo indicato. |
| **Uno dei punti vendita scelti non esiste più, è nel cestino o non ha più i tabacchi attivi** | Chiudi la finestra e riaprila per leggere l'elenco aggiornato. |
| **Il gruppo non può movimentare il magazzino** | Togli l'opzione e verifica di nuovo. |
| **Il listino o i tabacchi del gruppo sono troppo grandi, oppure la sincronizzazione richiederebbe troppo tempo: non è stato scritto niente.** | Non è stato modificato nulla. |
| **Non hai il permesso di sincronizzare i tabacchi.** | Il tuo profilo non può farlo. |

Se una condizione è cambiata tra la verifica e la sincronizzazione, la verifica viene annullata e devi rifarla.
