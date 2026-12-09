import type { Bilingual } from '../catalog/texts.ts';

/** The title and the description of a view, in the two languages of the catalog. */
export interface ViewText {
  readonly title: Bilingual;
  readonly description: Bilingual;
}

const t = (titleIt: string, titleEn: string, it: string, en: string): ViewText => ({ title: { it: titleIt, en: titleEn }, description: { it, en } });

/** The texts of the views, by id. */
export const VIEW_TEXTS = Object.freeze({
  abc: t(
    'Analisi ABC dei prodotti',
    'ABC analysis of the products',
    'Classifica i prodotti del periodo in classi A, B e C per venduto, quantità o margine: A fino all\'80% cumulato del totale, B fino al 95%, C il resto. Le righe di testo libero sono escluse. Per il margine contano solo i prodotti con il costo medio noto su tutte le righe; quelli in perdita sono elencati a parte, gli altri senza costo sono contati come esclusi con la loro quota del venduto.',
    'Ranks the products of the period in classes A, B and C by revenue, quantity or margin: A up to 80% of the cumulative total, B up to 95%, C the rest. Free-text lines are left out. For the margin only the products with the average cost known on every line count; those at a loss are listed apart, the others without a cost are counted as excluded with their share of the revenue.',
  ),
  margins: t(
    'Margini dei prodotti',
    'Margins of the products',
    'I prodotti del periodo con il costo medio noto su tutte le righe, ciascuno con venduto, margine e marginalità (margine sul netto), le mediane, l\'ordine per margine e i dieci con la marginalità più bassa tra i cinquanta più venduti. I prodotti senza costo pieno sono contati come esclusi con la loro quota del venduto.',
    'The products of the period with the average cost known on every line, each with revenue, margin and marginality (margin over net), the medians, the order by margin and the ten with the lowest marginality among the fifty best sellers. The products without a full cost are counted as excluded with their share of the revenue.',
  ),
  growth: t(
    'Prodotti in crescita e in calo',
    'Products growing and declining',
    'I dieci prodotti che hanno venduto di più e i dieci che hanno venduto di meno rispetto al periodo di riferimento (precedente o anno precedente), per differenza in valuta del venduto. Le righe di testo libero sono escluse.',
    'The ten products that sold more and the ten that sold less than in the reference period (previous or previous year), by the difference in currency of the revenue. Free-text lines are left out.',
  ),
  compareWaterfalls: t(
    'Cascate del confronto',
    'Waterfalls of the comparison',
    'Dal venduto del lato A a quello del lato B: per effetto del numero di scontrini e dello scontrino medio, per contributo delle categorie e per contributo dei punti vendita (le dieci righe che cambiano di più e il resto). I due lati hanno periodo, orari, punti vendita e operatori propri; A può essere il periodo di riferimento di B.',
    'From the revenue of side A to that of side B: by the effect of the number of sales and of the average ticket, by contribution of the categories and by contribution of the stores (the ten rows that change the most and the rest). The two sides have their own period, hours, stores and operators; A may be the reference period of B.',
  ),
  operatorAttention: t(
    'Operatori da guardare',
    'Operators worth a look',
    'Per ogni operatore in ogni punto vendita, i rapporti di rimborsi, annullati, prodotti e tavoli eliminati dopo l\'invio, tavoli eliminati dopo il preconto e sconti, ciascuno confrontato con lo stesso rapporto dell\'intero punto vendita, e lo scontrino medio contro quello del punto vendita. Un segnale scatta quando il rapporto supera il doppio di quello del punto vendita (lo scontrino medio quando è sotto la metà o sopra il doppio), solo per chi ha almeno 20 vendite nel punto vendita: gli altri sono elencati senza segnali. Un segnale è un motivo per guardare, non una prova. Gli operatori nascosti dalle statistiche sono un solo gruppo per punto vendita, senza identità.',
    'For every operator in every store, the ratios of refunds, cancelled sales, products and table orders deleted after being sent, table orders deleted after the pre-bill and discounts, each compared with the same ratio of the whole store, and the average ticket against the one of the store. A signal is raised when the ratio is more than twice the one of the store (the average ticket when it is under half or over twice), only for who has at least 20 sales in the store: the others are listed without signals. A signal is a reason to look, not a proof. The operators hidden from the statistics are one group per store, with no identity.',
  ),
  weekdayHourHeat: t(
    'Mappa di calore giorno e ora',
    'Heat map by weekday and hour',
    'Per ogni giorno della settimana (dal lunedì) e ogni ora, il venduto, il numero di scontrini, lo scontrino medio, i coperti e la media per coperto. Le ore sono quelle dopo la pausa più lunga senza dati fino all\'ultima con dati; una cella senza vendite è vuota, e così le medie su zero scontrini o zero coperti.',
    'For each weekday (from Monday) and each hour, the revenue, the number of sales, the average ticket, the covers and the average per cover. The hours run from the one after the longest stretch with no data up to the last one with data; a cell with no sales is empty, and so are the averages over zero sales or zero covers.',
  ),
  placeHours: t(
    'Venduto per ora dei punti vendita',
    'Sold by hour of the stores',
    'Il venduto ora per ora dei dodici punti vendita che hanno venduto di più nel periodo, sulle stesse ore e sulla stessa scala per poterli confrontare. Serve almeno due punti vendita. Con il periodo di riferimento si ottiene lo stesso calcolo anche per quello.',
    'The sold hour by hour of the twelve stores that sold the most in the period, on the same hours and the same scale so they can be compared. At least two stores are needed. With the reference period the same is also computed for that one.',
  ),
  shareSeries: t(
    'Quote nel tempo',
    'Shares over time',
    'La composizione nel tempo, come quota di ogni periodo (giorno, settimana o mese): i pagamenti per metodo e per tipo, gli ordini per canale oppure il venduto per tipo di documento. Un valore negativo conta 0; un periodo senza totale non ha quota. Una serie molto grande tiene le linee maggiori.',
    'The mix over time as a share of each period (day, week or month): the payments by method and by type, the orders by channel or the sold by document type. A negative value counts as 0; a period with no total has no share. A very large series keeps the largest lines.',
  ),
  salesByDay: t(
    'Venduto giornaliero',
    'Daily sold',
    'Il venduto di ogni giorno del periodo con la media mobile dei sette giorni (vuota per i primi sei) e il calendario dei giorni in settimane, dal lunedì. Aggiunge il profilo dei sette giorni della settimana (giorni con vendite, venduto medio, vendite medie e scontrino medio) e i giorni anomali: quelli che hanno venduto oltre il 30% sopra o sotto la media del proprio giorno della settimana, solo per i giorni della settimana con almeno quattro giorni con vendite (i giorni senza vendite sono chiusure e restano fuori), al più cinquanta, dal più lontano. Un giorno senza vendite vale 0 nella media mobile e nel calendario.',
    'The sold of each day of the period with the seven-day moving average (empty for the first six days) and the calendar of the days in weeks, from Monday. It adds the profile of the seven weekdays (days with sales, average sold, average sales and average ticket) and the anomalous days: the ones that sold more than 30% above or below the average of their weekday, only for the weekdays with at least four days with sales (days with no sales are closures and stay out), at most fifty, the farthest first. A day with no sales counts as 0 in the moving average and the calendar.',
  ),
  gamesBalance: t(
    'Saldo dei giochi',
    'Balance of the games',
    'Per ogni gioco di tabacchi, giochi e monopoli, quanto ha venduto e quanto ha pagato in vincite (numero e importo), con i totali e l\'indicazione se le righe sono state tagliate. Le vincite senza un gioco e le altre sono in coda.',
    'For each game of the tobaccos, games and monopoly, what it sold and what it paid out in winnings (count and amount), with the totals and whether the rows were cut. The winnings with no game and the others come last.',
  ),
  tgmTrend: t(
    'Andamento di tabacchi, giochi e monopoli',
    'Trend of tobaccos, games and monopoly',
    'Il venduto per tipologia e il saldo dei giochi (venduto meno vincite) per giorno, settimana o mese, con i totali, in centesimi esatti.',
    'The sold by kind and the balance of the games (sold minus winnings) by day, week or month, with the totals, in exact cents.',
  ),
  todayPace: t(
    'Andamento di oggi',
    'Pace of today',
    'Il venduto di oggi fino a ora contro la media dello stesso giorno della settimana delle ultime quattro settimane, ciascuno fino alla stessa ora e per ogni punto vendita sul suo giorno contabile, con la proiezione di fine giornata (venduto finora più quanto si è venduto in media dopo quest\'ora) e l\'andamento ora per ora. Un giorno senza vendite di un punto vendita non conta per quel punto vendita. Non conosce festivi, eventi o meteo: è un ordine di grandezza, non una previsione.',
    'The sold of today so far against the average of the same weekday of the last four weeks, each up to the same hour and for each store on its own accounting day, with the projection of the end of the day (sold so far plus what was sold on average after this hour) and the trend hour by hour. A day with no sales in a store does not count for that store. It knows nothing of holidays, events or the weather: it is an order of magnitude, not a forecast.',
  ),
  placesProfile: t(
    'Profilo dei punti vendita',
    'Profile of the stores',
    'Per ogni punto vendita il numero di vendite, lo scontrino medio e gli articoli per vendita (quantità delle righe diviso numero di vendite; i prodotti a peso contano la loro quantità), con le mediane sui punti vendita che hanno la cifra e i totali. Serve a vedere dove un punto vendita si discosta dagli altri, non a giudicarlo. Al più mille punti vendita.',
    'For each store the number of sales, the average ticket and the items per sale (quantity of the lines over the number of sales; products sold by weight count their quantity), with the medians over the stores that have the figure and the totals. It shows where a store differs from the others, not how good it is. At most a thousand stores.',
  ),
  yearSeasonality: t(
    'Stagionalità dell\'anno',
    'Seasonality of the year',
    'Il venduto di ognuno degli ultimi dodici mesi (undici chiusi e quello in corso, ogni punto vendita sul suo giorno contabile) accanto allo stesso mese dell\'anno prima. Il mese in corso è parziale: l\'anno prima è letto fino allo stesso giorno e alla stessa ora. Non dipende dal periodo scelto e non corregge festività mobili né il numero di fine settimana dei mesi.',
    'The sold of each of the last twelve months (eleven closed and the one in progress, each store on its own accounting day) beside the same month of the year before. The month in progress is partial: the year before is read up to the same day and hour. It does not depend on the chosen period and does not correct for moving holidays or for the number of weekends of the months.',
  ),
  productsByPlace: t(
    'Prodotti più venduti per punto vendita',
    'Best-selling products by store',
    'I venti prodotti che hanno venduto di più nel periodo (venduto delle righe) e, per ciascuno, quanto ha venduto in ogni punto vendita, con la quota del suo venduto fatta lì. Le righe di testo libero sono escluse. Le colonne sono al più cinquanta punti vendita, quelli che hanno venduto di più di questi prodotti; dove un prodotto non ha venduto la cella è vuota (non è detto che sia a listino in quel punto vendita).',
    'The twenty products that sold the most in the period (line revenue) and, for each, what it sold in each store, with the share of its revenue made there. Free-text lines are left out. The columns are at most fifty stores, the ones that sold the most of these products; where a product did not sell the cell is empty (it may not be on the price list in that store).',
  ),
  productPriceTrend: t(
    'Prezzo medio di vendita dei prodotti',
    'Average selling price of the products',
    'Per i venti prodotti che hanno venduto di più nel periodo, il prezzo medio di vendita (venduto delle righe diviso quantità, IVA inclusa e dopo gli sconti) in ogni giorno, settimana o mese, con la quantità venduta, il primo e l\'ultimo prezzo e la variazione. Non è il listino. Un periodo senza quantità non ha prezzo. Le righe di testo libero sono escluse.',
    'For the twenty products that sold the most in the period, the average selling price (line revenue over quantity, VAT included and after discounts) in each day, week or month, with the quantity sold, the first and the last price and the change. It is not the price list. A period with no quantity has no price. Free-text lines are left out.',
  ),
  stoppedProducts: t(
    'Prodotti che non vendono più',
    'Products that stopped selling',
    'I prodotti venduti nel periodo precedente di pari durata e mai nel periodo scelto, dal più grande per venduto del periodo precedente, con l\'ultimo giorno in cui sono stati venduti, il venduto, la quantità e le vendite di quel periodo; i totali sono su tutti i prodotti fermi. È un elenco da controllare: un prodotto fermo può essere stagionale, esaurito o tolto dal listino. Le righe di testo libero sono escluse. Al più duecento prodotti.',
    'The products sold in the period right before, of the same length, and not at all in the chosen one, the largest by revenue of the period before first, with the last day they were sold, the revenue, the quantity and the sales of that period; the totals are over all the stopped products. It is a list to check: a stopped product may be seasonal, out of stock or removed from the price list. Free-text lines are left out. At most two hundred products.',
  ),
  categoryAttach: t(
    'Abbinamento tra categorie',
    'Attach rate between categories',
    'Per ogni coppia di categorie di primo livello, delle vendite che hanno una riga della prima quante hanno anche una riga della seconda, con il lift rispetto al caso. Si legge in una direzione: da A a B non è uguale a da B ad A. Servono almeno 5 vendite insieme perché una coppia sia detta. Le righe di testo libero sono escluse. Al più trenta categorie e cinquanta coppie.',
    'For each pair of first-level categories, of the sales that have a line of the first how many also have a line of the second, with the lift against chance. It reads in one direction: from A to B is not the same as from B to A. At least 5 sales together are needed for a pair to be told. Free-text lines are left out. At most thirty categories and fifty pairs.',
  ),
  productPairs: t(
    'Prodotti venduti insieme',
    'Products sold together',
    'Le coppie di prodotti presenti nella stessa vendita, con le vendite insieme (supporto), la confidenza nelle due direzioni e il lift. Considera i 200 prodotti presenti in più vendite; ogni prodotto conta una volta per vendita e servono almeno 5 vendite insieme. Un lift alto con poche vendite è fragile, e vendere insieme non vuol dire che un prodotto faccia vendere l\'altro. Le righe di testo libero sono escluse. Al più cento coppie.',
    'The pairs of products in the same sale, with the sales together (support), the confidence in both directions and the lift. It considers the 200 products in the most sales; a product counts once per sale and at least 5 sales together are needed. A high lift with few sales is fragile, and being sold together does not mean one product makes the other sell. Free-text lines are left out. At most one hundred pairs.',
  ),
} satisfies Readonly<Record<string, ViewText>>);
