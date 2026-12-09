---
id: catalogo-prodotti
title: Prodotti, servizi, varianti e tabacchi
order: 31
parent: catalogo
entries: [products-list, services-list, modifiers-list, tobacco-products-list, products-new, services-new, modifiers-new, tobacco-products-new]
---

In questo capitolo vedi come si consulta l'elenco dei prodotti e, se il tuo profilo lo consente, come si creano, si modificano, si duplicano, si attivano, si mettono nel cestino e si eliminano. Che cosa contiene la scheda di un prodotto è spiegato in [La scheda del prodotto](manual:catalogo-scheda-prodotto).

L'elenco dei prodotti si apre dal menu **Catalogo**, voce **Prodotti**. Le altre famiglie (secondo i moduli attivi nel gruppo) hanno la loro voce nello stesso menu e funzionano allo stesso modo.

## Leggere l'elenco dei prodotti

L'elenco mostra una riga per prodotto, con queste colonne:

| Colonna | Che cosa mostra |
|---|---|
| **Codice** | il codice del prodotto |
| **Nome** | il nome, che è anche il collegamento per aprire la scheda |
| **Prezzo listino** | il prezzo con IVA del listino standard, già scontato dell'eventuale sconto della regola |
| **Ultimo fornitore** | il fornitore dell'ultimo acquisto, oppure un trattino |
| **Data modifica** | quando il prodotto è stato cambiato l'ultima volta |
| **Stato** | **Attivo** oppure **Non attivo** |

Di default i prodotti sono ordinati dal più recentemente modificato. Se non c'è nessun prodotto vedi **Nessun prodotto**; se la ricerca non trova nulla, *Non ci sono voci che corrispondono alla ricerca.*

### La colonna Giacenza totale
<!-- entries: product-tab-stock -->

Se il gruppo ha il magazzino, l'elenco mostra anche **Giacenza totale**: la somma delle giacenze dei punti vendita che il tuo profilo vede. Vedi **C** per un prodotto composto da altri prodotti (distinta base) e un trattino per un prodotto che non movimenta il magazzino.

## Cercare e filtrare i prodotti

Sopra la tabella trovi i filtri. Si possono combinare e restano nell'indirizzo della pagina, così puoi copiarlo e condividerlo.

- **Cerca**: scrivi il nome, il codice o un barcode. Il nome si cerca anche in parte; il codice e il barcode devono essere esatti.
- **Categoria**: mostra i prodotti di una categoria.
- **Fornitore**: cerca un fornitore per nome e mostra i prodotti che lo hanno tra i loro fornitori. Con il pulsante **Togli il filtro per fornitore** lo rimuovi.
- **Punto vendita**: mostra i prodotti disponibili in quel punto vendita (compresi quelli disponibili per tutti).
- **Stato**: **Tutti**, **Attivo** o **Non attivo**.
- **Solo i preferiti**: mostra solo i prodotti segnati come preferiti.

## Ordinare e scorrere l'elenco

Clicca sull'intestazione di **Codice**, **Nome** o **Data modifica** per ordinare; un secondo clic inverte l'ordine. In fondo scegli quante **Righe per pagina** vedere (10, 25, 50 o 100) e usa **Precedente** e **Successiva** per cambiare pagina.

## Creare un prodotto
<!-- entries: products-new -->

1. Nella pagina **Prodotti** premi **Nuovo prodotto**. Per compilare solo i dati essenziali premi invece **Nuovo rapido**: apre la stessa scheda nella vista rapida (vedi [Vista rapida e vista completa](manual:catalogo-scheda-prodotto#vista-rapida-e-vista-completa)).
2. Scrivi almeno il **nome** nella lingua obbligatoria. Il **tipo** e gli altri campi hanno già valori ragionevoli.
3. Controlla la scheda **Prezzi**: un prodotto nuovo parte con una regola prezzo per ogni listino attivo, con prezzo **0** e la prima aliquota IVA del gruppo. Scrivi il prezzo che ti serve (vedi [Prezzi](manual:catalogo-scheda-prodotto#prezzi)).
4. Premi **Crea**.

Dopo la creazione compare *Prodotto creato.* e la pagina si apre sul prodotto appena creato, dove puoi completare le altre schede. Il prodotto è **attivo** e, se non scegli nessun punto vendita, **disponibile per tutti** i punti vendita, anche per quelli che creerai in futuro.

> [!TIP]
> Se premi due volte **Crea** per errore, o la connessione cade e riprovi, il prodotto non viene creato due volte.

## Creare un servizio
<!-- entries: services-new -->

Dalla pagina **Servizi** premi **Nuovo servizio**. La scheda è quella del prodotto, ma il tipo è **Servizio** e compare la sezione **Servizio** con la **Durata** e il **Massimo contemporaneo**. Un servizio non ha barcode, giacenza, fornitori né spedizione: queste schede non ci sono. Il resto della procedura è come per un prodotto.

## Creare una variante
<!-- entries: modifiers-new -->

Dalla pagina **Varianti** premi **Nuova variante**. Una variante è un prodotto speciale (un'aggiunta, una rimozione o una nota) che poi colleghi ai prodotti o alle categorie. La sezione **Variante** della scheda generale ti fa scegliere il **Tipo variante** e i prezzi percentuali. La scheda **Varianti** e quella **Postazioni comanda** non ci sono nelle varianti.

> [!WARNING]
> Una variante **non può diventare un prodotto normale**, né il contrario: la natura si decide quando la crei.

## Creare un tabacco, un gioco o un prodotto di monopolio
<!-- entries: tobacco-products-new -->

Dalla pagina **Tabacchi** premi **Nuovo prodotto**. Nel campo **Tipo** scegli **Tabacchi**, **Giochi** o **Monopolio**. Il resto è come per un prodotto.

## Modificare un prodotto
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

1. Dall'elenco clicca sul nome del prodotto, oppure su **Modifica**. Con **Modifica rapida** apri la stessa scheda nella vista rapida.
2. Cambia i campi nelle schede che ti servono.
3. Premi **Salva**. Compare *Prodotto salvato.*

Il pulsante **Salva** si attiva solo se hai cambiato qualcosa. Le modifiche valgono subito per le liste in cui il prodotto compare (categorie, scelte di varianti e così via). Per le regole di salvataggio e di uscita dalla pagina vedi [Salvare, uscire e modifiche contemporanee](manual:catalogo#salvare-uscire-e-modifiche-contemporanee).

### Se un altro utente ha modificato il prodotto

Se qualcuno cambia il prodotto mentre lo stai modificando, al salvataggio vedi *Il prodotto è stato modificato da qualcun altro mentre lo stavi modificando.* Premi **Ricarica**: vedrai la versione aggiornata e le tue modifiche non salvate andranno perse.

### Prodotti che valgono anche per punti vendita non tuoi

Se un prodotto vale anche per punti vendita fuori dal tuo perimetro (o per tutti), nell'elenco compare il badge **Sola lettura** oppure **Solo i tuoi punti vendita**:

- **Sola lettura**: puoi solo consultare il prodotto.
- **Solo i tuoi punti vendita**: puoi modificare soltanto i dati dei tuoi punti vendita, cioè la disponibilità, le postazioni comanda e le giacenze minima, massima e ubicazione. Il resto della scheda è in sola lettura.

Di questi prodotti non puoi usare **Duplica**, **Cestina** né **Disattiva**.

## Duplicare un prodotto
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Nell'elenco premi **Duplica** sulla riga del prodotto. Compare *«Nome» duplicato: la copia ha il nome con (Copy).* e la copia appare nell'elenco.

Che cosa contiene la copia:

- il nome è quello originale seguito da **(Copy)**, in ogni lingua;
- il **codice** è vuoto e **non ci sono barcode**, perché non risultino ripetuti;
- le **giacenze** ripartono da zero (restano la giacenza minima, massima e l'ubicazione);
- tutto il resto (prezzi, categorie, disponibilità, composizione...) è copiato.

La copia non è nel cestino. Premere **Duplica** più volte crea più copie.

## Attivare e disattivare un prodotto
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Sulla riga del prodotto premi **Disattiva** (se è attivo) o **Attiva** (se non lo è). Il cambio è **immediato**, senza passare dalla scheda: compare *«Nome» è non attivo* oppure *«Nome» è attivo*.

Un prodotto non attivo resta nel catalogo con tutti i suoi dati ma **non viene proposto**. Lo trovi filtrando per **Stato**.

## Mettere un prodotto nel cestino
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Il cestino è il modo normale di togliere un prodotto: lo nasconde dall'elenco e dalle scelte, ma si può **recuperare**.

Per un prodotto:

1. Sulla riga premi **Cestina**.
2. Conferma con **Cestina** nella finestra *Mettere nel cestino «Nome»? Si può ripristinare dalla pagina Cestino.*

Per più prodotti insieme:

1. Spunta i prodotti nella prima colonna, oppure usa **Seleziona tutti i prodotti modificabili della pagina**. Vedi quanti ne hai scelti (*N selezionati*).
2. Premi **Cestina i selezionati** e conferma.

Al termine compare **Esito dell'operazione** con quanti prodotti sono finiti nel cestino (*Nel cestino: N.*) e, se qualcuno no, un elenco con il motivo (*Non elaborati: N.*):

| Motivo | Che cosa significa |
|---|---|
| il prodotto non esiste più o non è accessibile | è stato eliminato o non rientra più nel tuo perimetro |
| non hai il permesso di cestinarlo | il prodotto non è interamente tuo |
| è già nel cestino | qualcuno l'ha già cestinato |
| è cambiato nel frattempo: riprova | qualcuno lo ha modificato durante l'operazione |

Mettere un prodotto nel cestino **non viene mai bloccato** da altri elementi che lo usano. Un prodotto nel cestino non si può più scegliere in nuove distinte, menu o liste.

## Ripristinare un prodotto dal cestino
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Apri il prodotto dalla pagina [Cestino](entry:trash-products): la scheda mostra *Questo prodotto è nel cestino: è in sola lettura.* Premi **Ripristina**: compare *Prodotto ripristinato.* e il prodotto torna nell'elenco, di nuovo modificabile. Puoi ripristinare più prodotti insieme direttamente dalla pagina Cestino.

## Eliminare definitivamente un prodotto
<!-- entries: products-new, services-new, modifiers-new, tobacco-products-new -->

Si può eliminare per sempre solo un prodotto che **è già nel cestino**.

1. Apri il prodotto dal [Cestino](entry:trash-products).
2. Premi **Elimina definitivamente**.
3. Conferma in **Eliminare definitivamente?**: *L'operazione è irreversibile.*

Compare *«Nome» è stato eliminato definitivamente.* e torni all'elenco.

> [!WARNING]
> L'eliminazione definitiva **non si può annullare**: il prodotto, con i suoi prezzi e dati, non si recupera più.

### Quando non si può eliminare

Se il prodotto è ancora usato da altri elementi, l'eliminazione è rifiutata e compare **«Nome» non si può eliminare** con l'elenco di *Il prodotto è ancora usato da:*. Ogni gruppo di elementi ha il suo titolo:

| Titolo | Che cosa fare |
|---|---|
| Distinte base di altri prodotti | togli il prodotto dalla distinta di quei prodotti |
| Menu di altri prodotti | toglilo dai menu a scelta indicati |
| Scelte di varianti di altri prodotti | toglilo dalle scelte di varianti indicate |
| Varianti di altri prodotti | toglilo dalle varianti obbligatorie, selezionabili o escluse |
| Varianti di categorie | toglilo dalle varianti della categoria |
| Utenti che lo hanno tra i servizi | togli il servizio dagli utenti |
| Gruppi preferiti | toglilo dai gruppi preferiti |
| Promozioni | toglilo dalle promozioni |

Se ci sono elementi che non puoi vedere, compare la riga **Altri elementi che non puoi vedere**. Il controllo si ferma al **primo tipo** di riferimento trovato: dopo aver tolto quelli elencati possono comparirne altri, quindi ripeti l'eliminazione finché riesce.

## Codici e barcode ripetuti
<!-- entries: product-tab-barcodes -->

Codice e barcode **non devono essere unici**: il prodotto si salva comunque. Se un valore è usato anche da altri prodotti, sotto il campo compare l'avviso **Usato anche da:** con i collegamenti ai prodotti (e *e da altri N prodotti* quando sono molti). Serve a controllare che non sia un errore.
