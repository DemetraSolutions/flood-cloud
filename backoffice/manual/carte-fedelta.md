---
id: carte-fedelta
title: Carte fedeltà
order: 53
entries: [fidelity-cards, card-types, points-collections, prize-catalogues]
---

Le carte fedeltà permettono di riconoscere i clienti e di dare loro sconti, credito prepagato e punti. Nel menu **Fidelity** trovi quattro pagine che lavorano insieme:

| Pagina | A cosa serve |
|---|---|
| **Carte** | le singole carte del gruppo, con il loro credito e i loro punti |
| **Tipi di carta** | i "modelli" di carta: sconto, listino, prepagato, raccolta punti |
| **Raccolte punti** | come si guadagnano i punti e per quanto tempo valgono |
| **Cataloghi premi** | i premi che si possono ottenere con i punti |

L'ordine giusto per partire è dal basso: prima i **cataloghi premi** (se ti servono), poi le **raccolte punti**, poi i **tipi di carta** che le usano e infine le **carte**. Il legame tra una carta e un cliente è il **codice** della carta, scritto nella sezione **Carte fedeltà** della [scheda del contatto](manual:contatti-scheda#carte-fedelta).

Questo capitolo spiega la pagina **Carte**. Le altre sono nei capitoli [Tipi di carta](manual:tipi-di-carta), [Raccolte punti](manual:raccolte-punti) e [Cataloghi premi](manual:cataloghi-premi).

## Leggere l'elenco delle carte
<!-- entries: fidelity-cards -->

La tabella mostra, per ogni carta: **Numero** (il codice), **Tipo**, **Cliente**, **Credito**, **Punti**, **Creata il** e **Stato** (*Attiva* o *Disattivata*). Se una carta non è collegata a nessun cliente leggi *Non associata*; se è condivisa da più clienti vedi il primo con accanto un numero, per esempio *+2*.

Puoi cercare e filtrare:

- **Cerca carta**: il codice esatto, oppure parte del nome di un cliente che ha la carta.
- **Tipo di carta** e **Stato**: restringono l'elenco.

Ordini l'elenco cliccando sull'intestazione di **Numero** o di **Creata il**. Clicca il codice di una carta per aprirla.

> [!NOTE]
> Se la ricerca è troppo lenta compare *Ricerca troppo lenta: restringi il testo da cercare e riprova*.

## La pagina di una carta
<!-- entries: fidelity-cards -->

La pagina di una carta ha due schede: **Generale** e **Movimenti**.

In **Generale** vedi lo stato, il codice, il tipo e, sotto **Saldi**, il **Credito** (se il tipo è prepagato) e i punti di ogni raccolta. Una raccolta che non è in corso mostra *Raccolta non attiva*. Sotto **Clienti associati** vedi i clienti che hanno il codice della carta (se il tuo profilo può leggere i contatti, il nome è un collegamento alla loro scheda).

La scheda **Movimenti** è la storia della carta, dal più recente: **Data e ora**, **Tipo** (*Manuale*, *Importazione*, *Vendita*, *Annullo vendita*), **Raccolta**, **Punti**, **Credito** e **Operatore**. I movimenti compaiono quando la carta viene rettificata o usata.

## Creare una carta
<!-- entries: fidelity-cards-new -->

1. Nella pagina **Carte** premi **Nuova carta**.
2. Scrivi il **Codice**: obbligatorio, fino a 64 caratteri, senza il carattere `|` e non fatto di soli punti. Non esistono due carte con lo stesso codice nel gruppo.
3. Scegli il **Tipo di carta**. I campi che seguono dipendono dal tipo:
   - se il tipo è **prepagato** compare **Credito iniziale** (facoltativo): un importo maggiore di zero, con il punto come separatore decimale e al più due decimali;
   - se il tipo **raccoglie punti** compare **Punti iniziali** con una riga per ogni raccolta del tipo (facoltativo): numeri interi maggiori di zero.
4. Lascia spuntato **Carta attiva** se la carta deve funzionare subito.
5. Sotto **Clienti da associare** puoi scegliere fino a 20 clienti (cerca con almeno 3 caratteri): la carta viene aggiunta alla loro scheda **Carte fedeltà**. È facoltativo.
6. Premi **Crea carta**.

Compare *Carta creata*. Il credito e i punti iniziali diventano movimenti **Manuale** nella storia della carta.

> [!NOTE]
> Se non puoi leggere i contatti, la ricerca dei clienti non è disponibile e la pagina lo dice: crea la carta e collegala poi dalla scheda del cliente.

Il messaggio *Valore già in uso* sul codice significa che esiste già una carta con quel codice. *Una richiesta precedente è ancora in verifica: cerca il codice nell'elenco delle carte prima di riprovare* compare se un invio precedente non ha avuto esito certo: controlla l'elenco prima di crearla di nuovo, per non averla due volte.

## Modificare una carta
<!-- entries: fidelity-cards-new -->

Di una carta già creata puoi cambiare solo lo stato (**Carta attiva**) e il **Tipo di carta**. Il **codice non si può cambiare**: la pagina lo ricorda con *Il codice non si può cambiare*, perché è il legame con i clienti e con i movimenti.

1. Apri la carta e modifica i campi.
2. Premi **Salva**. Compare *Carta salvata*.

Il credito e i punti **non si modificano da qui**: si muovono con le vendite o con una rettifica. Se passi a un tipo non prepagato mentre la carta ha ancora credito, il salvataggio è rifiutato con *La carta ha ancora credito: scaricalo con una rettifica prima di cambiare tipo*.

Se un'altra persona ha modificato la carta mentre la guardavi, compare *La carta è stata modificata da qualcun altro dopo che l'hai aperta*: premi **Ricarica**.

> [!TIP]
> Per fermare una carta senza perderne la storia, **disattivala** togliendo la spunta da **Carta attiva**. Una carta disattivata si può comunque rettificare.

## Associare o togliere un cliente
<!-- entries: fidelity-cards-new -->

Il legame tra carta e cliente è il codice della carta nella scheda del contatto. Per associare o togliere un cliente apri la sua scheda, nella sezione **Carte fedeltà**, e aggiungi o rimuovi il codice. Più clienti possono condividere la stessa carta, per esempio una famiglia.

## Rettificare credito e punti
<!-- entries: fidelity-cards-new -->

La **Rettifica** corregge a mano il saldo di una carta già creata. La si usa per caricare credito, sistemare un errore o dare punti in omaggio.

1. Apri la carta e, sotto **Saldi**, premi **Rettifica**.
2. Per il **Credito** e per ogni raccolta punti scegli l'**Operazione** (**Aggiungi** o **Togli**) e scrivi l'importo. Lascia vuoto per non cambiare.
3. Sotto ogni campo vedi il **Nuovo saldo**.
4. Se vuoi, scrivi un **Motivo (facoltativo)**, fino a 200 caratteri. Non scrivere dati personali: il motivo finisce nel registro delle attività.
5. Premi **Applica**.

> [!NOTE]
> La rettifica si applica **subito**, senza premere **Salva**. Ogni rettifica diventa un movimento **Manuale** nella scheda **Movimenti**.

Il saldo non può scendere sotto zero: *Il saldo non può scendere sotto zero*. Se l'esito non è noto compare *Esito non noto: la rettifica potrebbe essere stata applicata*: controlla i movimenti prima di riprovare, per non rettificare due volte.

## Eliminare una carta
<!-- entries: fidelity-cards-new -->

1. Apri la carta e premi **Elimina**.
2. Leggi la conferma (*Eliminare definitivamente la carta…?*) e premi **Elimina**.

> [!WARNING]
> L'eliminazione è irreversibile. Si può eliminare solo una carta **senza movimenti e senza clienti**.

Se la carta ha una storia o dei clienti collegati l'eliminazione è rifiutata con il messaggio *La carta ha una storia o clienti associati: non si può eliminare, disattivala*. In quel caso togli la spunta da **Carta attiva**: credito, punti e storia restano.
