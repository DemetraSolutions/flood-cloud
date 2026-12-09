---
id: statistiche-prodotti-persone
title: Categorie, operatori e clienti
order: 48
parent: statistiche
entries: [stats-categories, stats-categories-categories, stats-categories-products, stats-categories-baskets, stats-categories-abc, stats-categories-margins, stats-categories-growth, stats-categories-kind, stats-categories-departments, stats-operators, stats-operators-takings, stats-operators-sent, stats-operators-sentProducts, stats-operators-sentCategories, stats-operators-tips, stats-operators-attention, stats-customers, stats-customers-customers, stats-customers-places]
---

Queste pagine rispondono a «che cosa vendo, chi lo vende, a chi». Filtri, periodo, confronto ed esportazione sono spiegati nel capitolo [Statistiche](manual:statistiche).

## Categorie e prodotti
<!-- entries: stats-categories -->

La pagina **Categorie e prodotti** ha sette schede. Il **venduto di una riga** è il totale della vendita ripartito sulle righe, con sconti e resi; le righe a testo libero, cioè non del catalogo, sono escluse da ABC, margini e crescita.

### Categorie
<!-- entries: stats-categories-categories -->

Le categorie del catalogo con quanto ha venduto ciascuna:

- **Prime 10 categorie per quantità** e **Prime 10 categorie per venduto**: due grafici a barre;
- **Categorie per venduto**: un treemap, cioè rettangoli grandi quanto il venduto, una categoria dentro l'altra. Un clic entra in una categoria;
- **Categorie**: la tabella ad albero con **Quantità**, **Media** e **Venduto**. Il triangolo accanto al nome apre e chiude le sottocategorie. Una categoria comprende già le sue sottocategorie: non sommare una categoria con le sue figlie;
- **Margini per categoria**: il margine delle categorie di primo livello, calcolato sul costo medio dei prodotti; è «parziale» se il costo non è noto per tutte le vendite;
- **Categorie per fascia oraria**: una tabella con le categorie di primo livello in riga e le fasce orarie configurate in colonna. In ogni cella il venduto e la quantità; più il colore è intenso, più quella categoria ha venduto in quella fascia. «–» dove non si è venduto.

Un clic sul **nome di una categoria** apre la scheda **Prodotti** già filtrata su quella categoria.

### Prodotti
<!-- entries: stats-categories-products -->

I prodotti venduti: **Primi 10 prodotti per quantità**, **Primi 10 prodotti per venduto** e la tabella **Prodotti**, con quantità, venduto, margini e marginalità. Con il campo **Categoria** puoi limitare la scheda a una categoria (e alle sue sottocategorie): scegli **Tutte le categorie** per toglierlo.

I margini sono sul netto d'IVA; vedi «–» se nessuna riga ha il costo e «parziale» se il costo manca su una parte delle righe.

Due riquadri guardano i **primi 20 prodotti per venduto** del periodo e dei punti vendita scelti (il campo **Categoria** qui non si applica):

- **Prodotti per punto vendita** (con almeno due punti vendita): in ogni cella il venduto del prodotto in quel punto vendita e la **quota**, cioè la parte del venduto del prodotto fatta lì. «–» dove il prodotto non è stato venduto: può anche non essere a listino in quel punto vendita;
- **Prezzo medio di vendita nel tempo**: per ogni prodotto il prezzo medio del periodo, il primo e l'ultimo prezzo, la variazione e una piccola linea dell'andamento.

> [!NOTE]
> Il **prezzo medio di vendita** è il venduto diviso per la quantità, IVA inclusa e dopo gli sconti: non è il prezzo di listino. Scende quando si sconta di più o quando si vendono più formati piccoli; con poche unità vendute oscilla molto.

### ABC
<!-- entries: stats-categories-abc -->

L'**Analisi ABC** divide i prodotti in tre classi secondo quanto contano: **Classe A** (fino all'80% del totale), **Classe B** (fino al 95%) e **Classe C** (il resto). Di solito pochi prodotti fanno la gran parte del totale: la A sono quelli da non far mai mancare, la C quelli da rivedere.

Con **Classifica per** scegli la misura: **Venduto**, **Quantità** o **Margine**. Vedi la **Curva di Pareto** e la tabella **Classifica ABC dei prodotti** con **Quota**, **Quota cumulata** e **Classe**.

> [!NOTE]
> Per il margine contano solo i prodotti con il costo noto; una nota dice quanti sono stati esclusi. In questa scheda non c'è il confronto con un altro periodo e i dati non sono nell'esportazione.

### Margini
<!-- entries: stats-categories-margins -->

**Venduto e marginalità** mette ogni prodotto su due assi: quanto ha venduto (orizzontale) e quanto guadagna su ogni euro (verticale: la **Marginalità**). Le linee delle mediane dividono il grafico in quattro zone: in basso a destra ci sono i prodotti che vendono molto e guadagnano poco, i primi da rivedere. Sotto trovi **Da rivedere**, i 10 prodotti con la marginalità più bassa tra i 50 più venduti, e **Prodotti per margine**, la classifica per guadagno in euro.

Compaiono solo i prodotti con il costo noto: una nota ti dice quanti sono esclusi. Non c'è il confronto e i dati non sono nell'esportazione.

### Crescita e calo
<!-- entries: stats-categories-growth -->

**Prodotti in crescita e in calo** mostra i prodotti il cui venduto è cambiato di più rispetto al periodo di confronto: **I 10 prodotti in maggiore crescita** e **I 10 prodotti in maggiore calo**, in euro (non in percentuale). Il «non più venduto» indica un prodotto venduto nel periodo di confronto e mai nel periodo.

Questa scheda **ha bisogno del confronto**: se in **Confronta con** c'è **Nessuno** vedi *Serve il confronto con un altro periodo* e il pulsante **Attiva il confronto**, che lo accende. I dati non sono nell'esportazione.

### Tipo
<!-- entries: stats-categories-kind -->

Il **Venduto per tipo di prodotto**: **Quantità**, **Media** e **Venduto** per tipo. Il tipo è quello impostato sulle categorie e vale quello della categoria più profonda del prodotto che ne ha uno; i prodotti senza un tipo sono «Altro».

> [!NOTE]
> Il tipo è letto dalle categorie come sono **oggi**: se cambi il tipo di una categoria, cambia anche il risultato dei periodi passati.

### Reparti
<!-- entries: stats-categories-departments -->

Il **Venduto per reparto** delle sole righe a **prezzo libero**, cioè battute in cassa senza un prodotto del catalogo. Le righe senza reparto sono in «Senza reparto». I prodotti del catalogo non sono qui, quindi il totale è solo una parte del venduto.

### Abbinamenti e prodotti fermi
<!-- entries: stats-categories-baskets -->

Tre riquadri calcolati sulle vendite del periodo e dei punti vendita scelti (il campo **Categoria** qui non si applica):

- **Prodotti fermi**: i prodotti venduti nel periodo precedente di pari durata e **mai** nel periodo scelto, con quanto vendevano e l'ultimo giorno di vendita. È un elenco da controllare: un prodotto può essere stagionale, esaurito o tolto dal listino;
- **Abbinamento tra categorie**: per ogni coppia di categorie di primo livello, la parte delle vendite con la prima che contiene anche la seconda. Si legge in una direzione: «delle vendite con il caffè, quante hanno anche una brioche»;
- **Prodotti venduti insieme**: le coppie di prodotti che compaiono nella stessa vendita, con le vendite insieme, il **supporto** (la parte di tutte le vendite), la **confidenza** nelle due direzioni e il **lift**.

> [!NOTE]
> Un **lift** sopra 1 dice che i due stanno insieme più di quanto accadrebbe per caso. Contano solo le coppie con almeno 5 vendite insieme, tra i 200 prodotti con più vendite. Il coperto, il servizio e le altre righe speciali della cassa non sono prodotti: non compaiono negli abbinamenti né tra i prodotti fermi. Vendere insieme non vuol dire che uno fa vendere l'altro, e un lift alto con poche vendite è fragile. In un conto diviso ogni parte conta come una vendita.

## Operatori
<!-- entries: stats-operators -->

La pagina **Operatori** ha sei schede. L'**operatore** è l'utente che ha fatto la vendita; nelle schede dei prodotti inviati è invece chi ha inviato le righe.

Il campo **Operatori** della pagina (non nella scheda **Attenzione**) limita i dati a quelli che spunti: **Tutti gli operatori** per toglierlo. Se vedi *Impossibile caricare gli operatori.* premi **Riprova**. Gli operatori nascosti dalle statistiche non sono nell'elenco e i loro dati sono riuniti in una riga.

### Incasso
<!-- entries: stats-operators-takings -->

**Venduto per operatore** (un grafico a barre) e **Operatore e punto vendita**, con il dettaglio per metodo di pagamento. I metodi di pagamento sono al lordo dei resi, il venduto è al netto.

**Operatori per ora** è una tabella con gli operatori in riga e le ore in colonna: in ogni cella il venduto dell'operatore in quell'ora; più il colore è intenso, più ha venduto. Serve a vedere chi lavora quando, non a confrontare operatori con turni diversi.

### Inviati
<!-- entries: stats-operators-sent -->

**Prodotti inviati per operatore e punto vendita**: quanto ha inviato ogni operatore (non chi ha fatto la vendita), con **Quantità**, **Venduto**, **Netto** e **Commissione**. Un clic sul **nome di un operatore** apre la scheda **Prodotti inviati** filtrata su di lui.

### Prodotti inviati
<!-- entries: stats-operators-sentProducts -->

**Prodotti inviati per operatore e prodotto**: quali prodotti ha inviato ogni operatore e quanta commissione hanno generato, con la **% effettiva** (commissione sul netto).

### Categorie inviate
<!-- entries: stats-operators-sentCategories -->

**Prodotti inviati per operatore e categoria**: in quali categorie lavora ogni operatore. Una categoria comprende già le sue sottocategorie: non sommarle.

### Mance
<!-- entries: stats-operators-tips -->

**Mance per operatore e punto vendita**: il numero delle mance, la media e l'importo. Le mance sono le righe «mancia» dello scontrino. In un conto diviso ogni parte porta la sua quota, quindi il numero può essere frazionario. **Mance nel tempo** mostra il numero e l'importo delle mance giorno per giorno, o per settimana e per mese secondo la **Granularità**.

### Attenzione
<!-- entries: stats-operators-attention -->

In fondo alla scheda, **Registri di modifica nel tempo** mostra giorno per giorno (o per settimana, per mese) quante modifiche sono state registrate: cambi di quantità e di prezzo, prodotti e tavoli cancellati prima e dopo l'invio. Il numero cresce con il lavoro: un periodo con più vendite ha di norma più registri.

**Operatori da guardare** confronta ogni operatore con il punto vendita in cui lavora: storni, vendite annullate, prodotti e tavoli cancellati dopo l'invio, tavoli cancellati dopo il preconto, sconti e scontrino medio. Un indicatore è segnalato (**Da guardare**) quando il valore dell'operatore è più del doppio di quello del punto vendita; lo scontrino medio quando è meno della metà o più del doppio. Gli operatori con meno di 20 vendite in un punto vendita sono in grigio (*poche vendite*) e non sono mai segnalati.

> [!WARNING]
> Una segnalazione è un invito a guardare, **non una prova di scorrettezza**: un ruolo diverso, come chi chiude i tavoli o gestisce i resi, può spiegarla.

Questa scheda legge sempre tutti gli operatori, quindi qui non c'è il filtro **Operatori**, e non ha il confronto con un altro periodo. Se una risposta supera le 1000 righe, le righe oltre le prime 1000 non sono elencate e un avviso lo dice.

## Clienti
<!-- entries: stats-customers -->

La pagina **Clienti** ha due schede. Il nome di un cliente è quello copiato nella vendita. Le righe particolari sono **Senza cliente** (vendite senza cliente), **Cliente senza anagrafica** (un cliente creato in cassa e non registrato: sono riunite in una sola riga perché non si possono distinguere) e **Cliente senza nome**.

Se hai accesso al **CRM**, sopra le schede trovi il **Riassunto del CRM** per il periodo e i punti vendita scelti: i clienti attivi, i nuovi e quelli di ritorno, e la **quota dell'incasso dei clienti identificati**, cioè la parte del venduto fatta a clienti con un'anagrafica. Le vendite a clienti creati in cassa senza anagrafica sono contate a parte. **Apri il CRM** porta alla panoramica con lo stesso periodo. Con un filtro sulle ore il riassunto non viene letto, perché il CRM lavora a giornate intere.

### Clienti
<!-- entries: stats-customers-customers -->

- le cifre grandi: **Clienti distinti**, **Venduto con cliente** e **Scontrino medio con cliente**;
- **Primi 10 clienti per venduto**: un grafico a barre dei clienti che hanno speso di più;
- **Venduto per cliente**: la tabella con le vendite, i metodi di pagamento, i resi, il venduto, lo scontrino medio e la **% sul venduto**, calcolata sul venduto di **tutte** le vendite del periodo, con e senza cliente.

Un cliente conta una volta sola anche se ha comprato più volte o in più punti vendita. Con più di mille clienti compare la riga **Altri**.

### Clienti e punti vendita
<!-- entries: stats-customers-places -->

**Cliente e punto vendita**: una riga per ogni cliente in ogni punto vendita, con le stesse colonne. Serve a vedere se un cliente compra in un solo locale. Per sapere quanto ha speso in tutto guarda la scheda **Clienti**.
