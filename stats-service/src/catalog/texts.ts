import type { DimensionName, Level, MeasureName } from '../semantic/catalog.ts';

/** A text in the two languages the catalog description speaks. */
export interface Bilingual {
  readonly it: string;
  readonly en: string;
}

/** What a measure counts: money, a number of events or documents, or a quantity of goods. */
export type MeasureKind = 'amount' | 'count' | 'quantity';

/** The description of one measure beyond what the catalog code already says (its level, additivity and the dimension it needs come from the code itself). */
export interface MeasureText {
  readonly kind: MeasureKind;
  readonly text: Bilingual;
}

/** One value of a coded dimension with its meaning. */
export interface ValueText {
  readonly value: string | number | null;
  readonly text: Bilingual;
}

/** The description of one dimension beyond what the catalog code already says. */
export interface DimensionText {
  readonly text: Bilingual;
  /** The values of a coded dimension (a closed or an open-but-known set). */
  readonly values?: readonly ValueText[];
}

const b = (it: string, en: string): Bilingual => ({ it, en });
const m = (kind: MeasureKind, it: string, en: string): MeasureText => ({ kind, text: b(it, en) });
const v = (value: string | number | null, it: string, en: string): ValueText => ({ value, text: b(it, en) });

/** What each level reads. */
export const LEVEL_TEXTS: Readonly<Record<Level, Bilingual>> = Object.freeze({
  sale: b(
    'Una riga per scontrino/vendita. Le vendite "normali" sono quelle né annullate né genitrici di un conto diviso (queste ultime portano solo i coperti). Misure e dimensioni di vendita si possono usare anche con le misure di riga (ad eccezione delle dimensioni che moltiplicano la vendita: paymentChannel, specificPayment).',
    'One row per sale (receipt). "Normal" sales are those neither canceled nor parents of a split bill (parents only carry the covers). Sale measures and dimensions can also be used with line measures (except the dimensions that multiply a sale: paymentChannel, specificPayment).',
  ),
  line: b(
    'Una riga per riga di vendita (prodotto venduto). Le misure di riga considerano solo le righe delle vendite normali. Si possono combinare con le dimensioni di riga e con quelle di vendita (non con quelle che moltiplicano la vendita).',
    'One row per sale line (product sold). Line measures read only the lines of normal sales. They combine with line dimensions and sale dimensions (not with those that multiply a sale).',
  ),
  document: b(
    'Documenti fiscali dei punti vendita (note di credito, fatture): non sono vendite. Hanno solo punto vendita, azienda e data. Una query di documenti non può mischiare misure di altri livelli.',
    'Fiscal documents of the places (credit notes, invoices): not sales. They only have place, company and date. A document query cannot mix measures of other levels.',
  ),
  win: b(
    'Vincite dei giochi (lotterie, scommesse...): hanno punto vendita, azienda, data e il gioco (winProduct).',
    'Winnings of the games: they have place, company, date and the game (winProduct).',
  ),
  log: b(
    'Log delle sale (eventi operativi: variazioni di quantità e prezzo, cancellazioni di prodotti e tavoli, sconti sul totale, consegne cancellate): hanno punto vendita, azienda, data e l\'operatore che ha fatto l\'operazione.',
    'Logs of the rooms (operational events: quantity and price changes, deleted products and tables, discounts on the total, canceled deliveries): they have place, company, date and the operator who did the operation.',
  ),
});

/** The text of every measure of the catalog. A missing name is a compile error (see `Record<MeasureName, ...>`) and a test checks the keys. */
export const MEASURE_TEXTS: Readonly<Record<MeasureName, MeasureText>> = Object.freeze({
  revenue: m('amount', 'Incasso (fatturato) IVA inclusa: totale delle vendite normali al netto dei resi. Esclude le vendite annullate e le genitrici dei conti divisi (che sono già rappresentate dalle loro parti).', 'Revenue, tax included: total of the normal sales net of refunds. Canceled sales and parents of split bills (already represented by their parts) are excluded.'),
  salesCount: m('count', 'Numero di vendite (scontrini) normali.', 'Number of normal sales (receipts).'),
  averageTicket: m('amount', 'Scontrino medio: incasso diviso numero di vendite. Rapporto: non si somma tra righe.', 'Average ticket: revenue divided by the number of sales. A ratio: not summable across rows.'),
  customersCount: m('count', 'Clienti distinti (per id del cliente) delle vendite normali. Le vendite senza cliente identificato non contano. Non è additivo: il totale è l\'unione dei clienti, non la somma delle righe.', 'Distinct customers (by customer id) of the normal sales. Sales without an identified customer do not count. Not additive: the total is the union of the customers, not the sum of the rows.'),
  refundAmount: m('amount', 'Importo dei resi sulle vendite normali (positivo).', 'Amount refunded on the normal sales (positive).'),
  refundCount: m('count', 'Numero di resi (righe di reso) sulle vendite normali.', 'Number of refunds on the normal sales.'),
  canceledAmount: m('amount', 'Totale delle vendite annullate. Legge solo le vendite annullate: non si può mischiare in una query con le misure delle vendite normali.', 'Total of the canceled sales. It reads only canceled sales: it cannot share a query with measures of normal sales.'),
  canceledCount: m('count', 'Numero di vendite annullate (stessa restrizione di canceledAmount).', 'Number of canceled sales (same restriction as canceledAmount).'),
  taxable: m('amount', 'Imponibile (senza IVA) delle vendite normali, al netto dei resi.', 'Taxable amount (without tax) of the normal sales, net of refunds.'),
  tax: m('amount', 'IVA delle vendite normali, al netto dei resi.', 'Tax of the normal sales, net of refunds.'),
  cash: m('amount', 'Parte dell\'incasso pagata in contanti.', 'Part of the revenue paid in cash.'),
  electronic: m('amount', 'Parte dell\'incasso pagata con mezzi elettronici (carte, POS, app).', 'Part of the revenue paid electronically (cards, POS, apps).'),
  cheque: m('amount', 'Parte dell\'incasso pagata con assegno.', 'Part of the revenue paid by cheque.'),
  tickets: m('amount', 'Parte dell\'incasso pagata con buoni pasto/ticket.', 'Part of the revenue paid with meal vouchers/tickets.'),
  unpaid: m('amount', 'Parte dell\'incasso non ancora pagata (a credito, sospesa).', 'Part of the revenue still unpaid (on credit, pending).'),
  collected: m('amount', 'Incassato effettivamente: incasso meno il non pagato.', 'Actually collected: revenue less the unpaid part.'),
  fidelityCredit: m('amount', 'Parte dell\'incasso coperta da credito fedeltà.', 'Part of the revenue covered by loyalty credit.'),
  receiptDiscount: m('amount', 'Sconti applicati allo scontrino (non alle singole righe), escluse le maggiorazioni.', 'Discounts applied to the receipt (not to single lines), surcharges excluded.'),
  surcharge: m('amount', 'Maggiorazioni applicate allo scontrino (sconto negativo).', 'Surcharges applied to the receipt (negative discount).'),
  lineDiscount: m('amount', 'Sconti applicati alle singole righe.', 'Discounts applied to single lines.'),
  discountLines: m('amount', 'Importo delle righe di sconto (righe-sconto inserite come prodotto).', 'Amount of the discount lines (discounts entered as a product line).'),
  discountedSales: m('count', 'Vendite con almeno uno sconto (di scontrino, di riga o riga-sconto), ciascuna contata una volta.', 'Sales with at least one discount (receipt, line or discount line), each counted once.'),
  averageDiscount: m('amount', 'Sconto medio per vendita scontata: sconti totali diviso discountedSales. Rapporto: non additivo.', 'Average discount per discounted sale: total discounts divided by discountedSales. A ratio: not additive.'),
  surchargeCount: m('count', 'Vendite con una maggiorazione.', 'Sales with a surcharge.'),
  discount: m('amount', 'Sconti totali: sconto di scontrino + sconti di riga + righe-sconto.', 'Total discounts: receipt discount + line discounts + discount lines.'),
  covers: m('count', 'Coperti (persone servite). Un conto diviso conta i coperti una sola volta, sulla genitrice. Le vendite senza coperti non contribuiscono.', 'Covers (people served). A split bill counts its covers once, on the parent. Sales without covers add nothing.'),
  revenueWithCovers: m('amount', 'Incasso delle sole vendite che hanno coperti (denominatore corretto della spesa per coperto).', 'Revenue of the sales that have covers only (the right base for the spend per cover).'),
  coversAmount: m('amount', 'Importo delle righe coperto (quanto addebitato per i coperti).', 'Amount of the cover lines (what was charged for the covers).'),
  averagePerCover: m('amount', 'Spesa media per coperto: incasso delle vendite con coperti diviso i coperti. Rapporto: non additivo.', 'Average spend per cover: revenue of the sales with covers divided by the covers. A ratio: not additive.'),
  tips: m('amount', 'Mance: importo delle righe mancia.', 'Tips: amount of the tip lines.'),
  tipsCount: m('count', 'Numero di mance date (quantità delle righe mancia).', 'Number of tips given (quantity of the tip lines).'),
  serviceCharge: m('amount', 'Servizio: importo delle righe di servizio addebitate.', 'Service charge: amount of the service lines.'),
  paymentAnomalies: m('count', 'Vendite con anomalie di pagamento (somma dei pagamenti diversa dal totale oltre la tolleranza).', 'Sales with payment anomalies (sum of the payments differs from the total beyond the tolerance).'),
  paymentAmount: m('amount', 'Importo per canale di pagamento. Richiede la dimensione paymentChannel (una vendita è ripartita in una riga per canale).', 'Amount by payment channel. Requires the paymentChannel dimension (a sale is split into one row per channel).'),
  specificPaymentAmount: m('amount', 'Importo per metodo di pagamento specifico (nome del metodo configurato). Richiede la dimensione specificPayment.', 'Amount by specific payment method (configured method name). Requires the specificPayment dimension.'),
  creditNotesAmount: m('amount', 'Importo (in valore assoluto) delle note di credito.', 'Amount (absolute value) of the credit notes.'),
  creditNotesCount: m('count', 'Numero di note di credito.', 'Number of credit notes.'),
  deferredInvoicesAmount: m('amount', 'Importo delle fatture differite (tipo documento TD24).', 'Amount of the deferred invoices (document type TD24).'),
  deferredInvoicesCount: m('count', 'Numero di fatture differite (TD24).', 'Number of deferred invoices (TD24).'),
  invoiceCount: m('count', 'Numero di fatture (ognuna una volta). Non usare con la dimensione invoicePaymentMethod: una fattura con più pagamenti verrebbe contata più volte.', 'Number of invoices (each once). Do not use with the invoicePaymentMethod dimension: an invoice with several payments would be counted more than once.'),
  invoicePaymentAmount: m('amount', 'Importo dei pagamenti delle fatture (somma delle righe di pagamento). Una fattura senza pagamenti vale il suo totale.', 'Amount of the invoice payments (sum of the payment entries). An invoice without any is worth its total.'),
  invoicePaymentCount: m('count', 'Numero di righe di pagamento delle fatture.', 'Number of invoice payment entries.'),
  lineGross: m('amount', 'Lordo delle righe: quantità per prezzo con IVA, prima dello sconto di riga.', 'Gross of the lines: quantity times the price with tax, before the line discount.'),
  quantity: m('quantity', 'Quantità venduta (unità di prodotto) nelle righe.', 'Quantity sold (product units) in the lines.'),
  lineRevenue: m('amount', 'Valore con IVA delle righe, ripartito in modo che la somma delle righe di una vendita coincida con il suo incasso (sconti di scontrino e resi inclusi).', 'Value with tax of the lines, spread so the lines of a sale add up to its revenue (receipt discounts and refunds included).'),
  lineNet: m('amount', 'Imponibile (senza IVA) delle righe, con la stessa ripartizione di lineRevenue.', 'Taxable amount (without tax) of the lines, with the same spreading as lineRevenue.'),
  lineTax: m('amount', 'IVA delle righe: lineRevenue meno lineNet.', 'Tax of the lines: lineRevenue less lineNet.'),
  averageCost: m('amount', 'Costo (costo medio ponderato) delle righe che lo hanno; le righe senza costo contribuiscono 0.', 'Cost (weighted average cost) of the lines that carry it; lines without cost add 0.'),
  simpleCost: m('amount', 'Costo (costo semplice/ultimo costo) delle righe che lo hanno.', 'Cost (simple/last cost) of the lines that carry it.'),
  marginAverage: m('amount', 'Margine con costo medio: imponibile delle righe che hanno il costo medio meno quel costo.', 'Margin with average cost: taxable amount of the lines that have the average cost less that cost.'),
  marginSimple: m('amount', 'Margine con costo semplice: imponibile delle righe che hanno il costo semplice meno quel costo.', 'Margin with simple cost: taxable amount of the lines that have the simple cost less that cost.'),
  lineNetWithAverageCost: m('amount', 'Imponibile delle sole righe che hanno il costo medio (base per il margine in percentuale).', 'Taxable amount of the lines that have the average cost only (base for the margin percentage).'),
  lineNetWithSimpleCost: m('amount', 'Imponibile delle sole righe che hanno il costo semplice (base per il margine in percentuale).', 'Taxable amount of the lines that have the simple cost only (base for the margin percentage).'),
  commission: m('amount', 'Commissioni delle righe, calcolate dalle commissioni configurate sulle categorie.', 'Commissions of the lines, computed from the fees configured on the categories.'),
  winsAmount: m('amount', 'Importo delle vincite dei giochi.', 'Amount of the game winnings.'),
  winsCount: m('count', 'Numero di vincite dei giochi.', 'Number of game winnings.'),
  logQuantityChanges: m('count', 'Variazioni di quantità registrate nei log delle sale.', 'Quantity changes recorded in the room logs.'),
  logPriceChanges: m('count', 'Variazioni di prezzo registrate nei log delle sale.', 'Price changes recorded in the room logs.'),
  logDeletedProductsSentCount: m('count', 'Prodotti cancellati dopo l\'invio in cucina/reparto.', 'Products deleted after being sent to the kitchen/department.'),
  logDeletedProductsSentAmount: m('amount', 'Valore (prezzo con IVA per quantità) dei prodotti cancellati dopo l\'invio.', 'Value (price with tax times quantity) of the products deleted after being sent.'),
  logDeletedProductsUnsentCount: m('count', 'Prodotti cancellati prima dell\'invio.', 'Products deleted before being sent.'),
  logDeletedProductsUnsentAmount: m('amount', 'Valore dei prodotti cancellati prima dell\'invio.', 'Value of the products deleted before being sent.'),
  logDeletedTablesSentCount: m('count', 'Tavoli cancellati (a mano o dal sistema) che avevano prodotti già inviati.', 'Tables deleted (by hand or by the system) that had products already sent.'),
  logDeletedTablesSentAmount: m('amount', 'Importo dei tavoli cancellati che avevano prodotti già inviati.', 'Amount of the deleted tables that had products already sent.'),
  logDeletedTablesUnsentCount: m('count', 'Tavoli cancellati senza prodotti inviati.', 'Tables deleted without any product sent.'),
  logDeletedTablesUnsentAmount: m('amount', 'Importo dei tavoli cancellati senza prodotti inviati.', 'Amount of the deleted tables without any product sent.'),
  logDeletedTablesPrebillingAmount: m('amount', 'Importo dei tavoli cancellati mentre erano in stato di pre-conto.', 'Amount of the tables deleted while in pre-bill status.'),
  logDiscountOnTotal: m('amount', 'Sconti applicati sul totale del tavolo (importo prima meno importo dopo lo sconto).', 'Discounts applied on the table total (amount before less amount after the discount).'),
  logDeliveryDeletedCount: m('count', 'Consegne/asporti cancellati.', 'Deliveries/takeaways deleted.'),
  logDeliveryDeletedAmount: m('amount', 'Importo delle consegne/asporti cancellati.', 'Amount of the deliveries/takeaways deleted.'),
  logDeliveryDeletedProductsCount: m('count', 'Prodotti cancellati da consegne/asporti.', 'Products deleted from deliveries/takeaways.'),
  logDeliveryDeletedProductsAmount: m('amount', 'Valore dei prodotti cancellati da consegne/asporti.', 'Value of the products deleted from deliveries/takeaways.'),
});

const d = (it: string, en: string, values?: readonly ValueText[]): DimensionText => ({ text: b(it, en), ...(values === undefined ? {} : { values }) });

/** The text of every dimension of the catalog. */
export const DIMENSION_TEXTS: Readonly<Record<DimensionName, DimensionText>> = Object.freeze({
  day: d('Giorno contabile (YYYY-MM-DD) nel fuso del punto vendita: il giorno inizia all\'orario di inizio giornata del punto vendita, non a mezzanotte. Le righe sono in ordine cronologico.', 'Accounting day (YYYY-MM-DD) in the place time zone: the day starts at the place start-of-day time, not at midnight. Rows are in chronological order.'),
  week: d('Settimana ISO del giorno contabile, identificata dal suo lunedì (YYYY-MM-DD), nello stesso giorno contabile di "day". Le righe sono in ordine cronologico. Non si combina con day o month.', 'ISO week of the accounting day, identified by its Monday (YYYY-MM-DD), on the same accounting day as "day". Rows are in chronological order. Cannot be combined with day or month.'),
  month: d('Mese del giorno contabile (YYYY-MM), nello stesso giorno contabile di "day". Le righe sono in ordine cronologico. Non si combina con day o week.', 'Month of the accounting day (YYYY-MM), on the same accounting day as "day". Rows are in chronological order. Cannot be combined with day or week.'),
  hour: d('Ora locale del punto vendita (0-23) in cui è avvenuta la vendita.', 'Local hour of the place (0-23) of the sale.'),
  weekday: d('Giorno della settimana ISO del giorno contabile.', 'ISO weekday of the accounting day.', [
    v(1, 'lunedì', 'Monday'),
    v(2, 'martedì', 'Tuesday'),
    v(3, 'mercoledì', 'Wednesday'),
    v(4, 'giovedì', 'Thursday'),
    v(5, 'venerdì', 'Friday'),
    v(6, 'sabato', 'Saturday'),
    v(7, 'domenica', 'Sunday'),
  ]),
  timeSlot: d('Fascia oraria configurata nel gruppo (etichetta "HH:00-HH:00"; di default 00-06, 06-12, 12-18, 18-24). Una vendita fuori da ogni fascia ha valore null.', 'Time slot configured in the group (label "HH:00-HH:00"; default 00-06, 06-12, 12-18, 18-24). A sale outside every slot has value null.'),
  company: d('Azienda del punto vendita (id; l\'etichetta è il nome).', 'Company of the place (id; the label is the name).'),
  place: d('Punto vendita (id; l\'etichetta è il nome).', 'Place (id; the label is the name).'),
  operator: d('Operatore che ha preso la vendita (id utente; l\'etichetta è il nome, oscurato per gli utenti nascosti nelle statistiche).', 'Operator who took the sale (user id; the label is the name, hidden for users hidden in the statistics).'),
  tableUser: d('Utente che ha aperto il tavolo.', 'User who opened the table.'),
  deliveryUser: d('Utente che ha preso in carico la consegna.', 'User who took the delivery.'),
  device: d('Dispositivo (cassa/palmare) che ha emesso la vendita (id; etichetta: nome configurato).', 'Device (till/handheld) that issued the sale (id; label: configured name).'),
  documentType: d('Tipo di documento della vendita.', 'Document type of the sale.', [
    v('receipt', 'scontrino', 'receipt'),
    v('invoice', 'fattura', 'invoice'),
    v('charge', 'addebito/conto aperto', 'charge'),
    v('quote', 'preventivo/vendita non fiscale', 'quote / non-fiscal sale'),
    v('other', 'altro', 'other'),
  ]),
  channel: d('Canale della vendita (una sola categoria per vendita).', 'Channel of the sale (one category per sale).', [
    v('delivery', 'consegna/asporto', 'delivery/takeaway'),
    v('reservation', 'prenotazione', 'reservation'),
    v('table', 'tavolo', 'table'),
    v('counter', 'banco', 'counter'),
  ]),
  paymentType: d('Tipo di pagamento scritto dalla cassa sulla vendita (id; l\'etichetta è il nome dalla configurazione corrente del punto vendita).', 'Payment type written by the till on the sale (id; the label is the name from the current configuration of the place).'),
  orderType: d('Tipo di ordine come registrato sulla consegna (può essere valorizzato anche su vendite che non sono consegne: preferire orderChannel).', 'Order type as stored on the delivery (it can be set on sales that are not deliveries: prefer orderChannel).'),
  orderChannel: d('Come è stato preso l\'ordine, un valore per vendita.', 'How the order was taken, one value per sale.', [
    v('delivery', 'consegna a domicilio', 'home delivery'),
    v('pickup', 'ritiro/asporto', 'pickup'),
    v('eatHere', 'consumazione sul posto (ordine con consegna)', 'eat here (delivery order)'),
    v('reservation', 'prenotazione', 'reservation'),
    v('table', 'tavolo', 'table'),
    v('counter', 'banco', 'counter'),
  ]),
  room: d('Sala del tavolo (id; etichetta: nome della sala nel punto vendita).', 'Room of the table (id; label: room name in the place).'),
  customer: d('Cliente (id; etichetta: ragione sociale o nome e cognome). null = nessun cliente sulla vendita; "unregistered" = cliente creato al volo in cassa, senza id (raggruppa persone diverse).', 'Customer (id; label: company name or full name). null = no customer on the sale; "unregistered" = customer created on the fly at the till, without id (it groups different people).', [
    v(null, 'nessun cliente', 'no customer'),
    v('unregistered', 'cliente non registrato', 'unregistered customer'),
  ]),
  posTerminal: d('Terminale POS (id; etichetta: nome dalla configurazione corrente del punto vendita). null se la vendita non ha terminale.', 'POS terminal (id; label: name from the current configuration of the place). null when the sale has no terminal.'),
  paymentChannel: d('Canale di pagamento: moltiplica la vendita in una riga per canale usato. Va con paymentAmount; non con le altre misure di vendita non additive né con misure di riga.', 'Payment channel: multiplies the sale into one row per channel used. Goes with paymentAmount; not with non-additive sale measures nor line measures.', [
    v('cash', 'contanti', 'cash'),
    v('electronic', 'elettronico', 'electronic'),
    v('cheque', 'assegno', 'cheque'),
    v('tickets', 'buoni pasto', 'tickets'),
    v('unpaid', 'non pagato', 'unpaid'),
    v('fidelityCredit', 'credito fedeltà', 'loyalty credit'),
  ]),
  specificPayment: d('Metodo di pagamento specifico (nome configurato): moltiplica la vendita in una riga per metodo. Con specificPaymentAmount. Il valore è il nome; il tipo del metodo è in specificPaymentType.', 'Specific payment method (configured name): multiplies the sale into one row per method. With specificPaymentAmount. The value is the name; the method type is in specificPaymentType.'),
  invoicePaymentMethod: d('Modalità di pagamento della fattura elettronica (codice MPxx, es. MP01 contanti, MP05 bonifico, MP08 carta); null se assente. Moltiplica la fattura per riga di pagamento: solo con invoicePaymentAmount/invoicePaymentCount.', 'Payment method of the electronic invoice (MPxx code, e.g. MP01 cash, MP05 bank transfer, MP08 card); null when absent. Multiplies the invoice per payment entry: only with invoicePaymentAmount/invoicePaymentCount.'),
  invoiceType: d('Tipo documento della fattura elettronica (codice TDxx, es. TD01 fattura, TD24 fattura differita); null se non determinabile.', 'Document type of the electronic invoice (TDxx code, e.g. TD01 invoice, TD24 deferred invoice); null when unknown.'),
  product: d('Prodotto venduto (id; etichetta "codice - nome" nella lingua del gruppo; in più, per le righe, i campi productCode e productName). I prodotti liberi (senza id: coperto, mancia, servizio) sono distinti dal codice, "code:<codice>".', 'Product sold (id; label "code - name" in the language of the group; the rows also carry productCode and productName). Free products (no id: cover, tip, service) are told apart by code, "code:<code>".'),
  category: d('Categoria del prodotto: una riga per ogni categoria del percorso della riga (un prodotto compare in più categorie, quindi i totali per categoria si sovrappongono: il totale conta solo le radici). Ogni riga porta anche categoryLevel (profondità, 0 = radice).', 'Product category: one row for every category of the path of the line (a product appears in several categories, so category totals overlap: the total counts roots only). Each row also carries categoryLevel (depth, 0 = root).'),
  rootCategory: d('Categoria radice del prodotto (id; etichetta: nome). Non si combina con category.', 'Root category of the product (id; label: name). Does not combine with category.'),
  department: d('Reparto fiscale del prodotto (id del reparto).', 'Fiscal department of the product (department id).'),
  productType: d('Tipo di prodotto nel catalogo (testo libero del catalogo; noti: tobaccos, games, monopoly).', 'Product type in the catalog (free text of the catalog; known: tobaccos, games, monopoly).'),
  sentBy: d('Utente che ha inviato la riga (id utente).', 'User who sent the line (user id).'),
  taxRate: d('Aliquota IVA della riga (numero, es. 22).', 'Tax rate of the line (number, e.g. 22).'),
  productKind: d('Natura del prodotto dalla categoria più profonda che la dichiara.', 'Kind of the product from the deepest category that declares one.', [
    v('food', 'cibo', 'food'),
    v('beverage', 'bevanda', 'beverage'),
    v('other', 'altro', 'other'),
  ]),
  winProduct: d('Gioco a cui si riferisce la vincita (id prodotto; etichetta: nome dal catalogo corrente); null se non indicato. Solo con le misure di vincita.', 'Game a winning is for (product id; label: name from the current catalog); null when none. Only with winnings measures.'),
  tgmKind: d('Tipologia TGM (tabacchi, giochi, monopoli) dalla categoria più profonda che la dichiara; null per le righe non TGM. I valori sono quelli configurati nelle categorie del gruppo (di solito "tobacco" e le altre tipologie dichiarate).', 'TGM kind (tobacco, games, monopoly) from the deepest category that declares one; null for non-TGM lines. Values are those configured in the categories of the group (usually "tobacco" and the other declared kinds).'),
});

/** The filters of a request, described. `field` is the property of `filters`; the limit constants are added by the builder. */
export const FILTER_TEXTS: Readonly<Record<'categories' | 'operators' | 'customers' | 'sentBy' | 'freeProduct' | 'tgm', Bilingual>> = Object.freeze({
  categories: b('Categorie: una riga conta se QUALSIASI categoria del suo percorso è tra quelle indicate. Solo con misure di riga.', 'Categories: a line counts when ANY category of its path is one of those given. Line measures only.'),
  operators: b('Operatori: solo le vendite (e i log delle sale) preparati da questi utenti. Non per documenti né vincite.', 'Operators: only the sales (and room logs) taken by these users. Not for documents nor winnings.'),
  customers: b('Clienti: solo le vendite il cui cliente ha uno di questi id. Solo livelli vendita e riga (non documenti, vincite, log).', 'Customers: only the sales whose customer has one of these ids. Sale and line levels only (not documents, winnings, logs).'),
  sentBy: b('Utenti che hanno inviato le righe. Solo con misure di riga.', 'Users who sent the lines. Line measures only.'),
  freeProduct: b('"only" = solo righe di prodotti liberi (coperto, mancia, servizio...); "exclude" = nessuna di esse. Solo con misure di riga.', '"only" = only lines of free products (cover, tip, service...); "exclude" = none of them. Line measures only.'),
  tgm: b('true = solo tabacchi, giochi e monopoli. Con misure di riga restringe le righe; le query di vincite (TGM per natura) non cambiano; vendite e documenti sono rifiutati.', 'true = tobacco, games and monopoly only. With line measures it narrows the lines; win queries (TGM by nature) are unchanged; sales and documents are refused.'),
});

/** The rules between the parts of a request: the `code` is the `issue` of the `422` the service answers with. */
export const RULE_TEXTS: Readonly<Record<string, Bilingual>> = Object.freeze({
  mixedLevels: b('Le misure di una stessa query devono essere dello stesso livello (sale, line, document, win, log): usa query diverse.', 'The measures of one query must be of the same level (sale, line, document, win, log): use separate queries.'),
  lineDimensionNeedsLineMeasures: b('Le dimensioni di riga (product, category, rootCategory, department, productType, sentBy, taxRate, productKind, tgmKind) richiedono misure di riga.', 'Line dimensions (product, category, rootCategory, department, productType, sentBy, taxRate, productKind, tgmKind) require line measures.'),
  needsLineMeasures: b('I filtri categories, sentBy, freeProduct (e tgm, salvo le vincite) richiedono che TUTTE le query della richiesta siano di righe.', 'The filters categories, sentBy, freeProduct (and tgm, except winnings) require EVERY query of the request to be a line query.'),
  notSummableByDimension: b('Le dimensioni paymentChannel e specificPayment (e invoicePaymentMethod) moltiplicano la vendita: si usano solo con le misure additive adatte (paymentAmount, specificPaymentAmount, salesCount, invoicePaymentAmount/Count), non con misure di riga né con altre misure di vendita.', 'The dimensions paymentChannel and specificPayment (and invoicePaymentMethod) multiply the sale: use them only with the suitable additive measures (paymentAmount, specificPaymentAmount, salesCount, invoicePaymentAmount/Count), not with line measures nor other sale measures.'),
  paymentAmountRequires: b('paymentAmount richiede la dimensione paymentChannel; specificPaymentAmount richiede specificPayment (issue "<misura>Requires:<dimensione>").', 'paymentAmount requires the paymentChannel dimension; specificPaymentAmount requires specificPayment (issue "<measure>Requires:<dimension>").'),
  incompatible: b('Al massimo una dimensione che moltiplica la vendita per query; category non si combina con rootCategory, productKind, tgmKind.', 'At most one dimension that multiplies the sale per query; category does not combine with rootCategory, productKind, tgmKind.'),
  notForDocuments: b('Le query di documenti ammettono solo le dimensioni day, week, month, hour, weekday, company, place (più invoicePaymentMethod e invoiceType per le fatture). Il filtro operators e customers non si applica ai documenti.', 'Document queries admit only the dimensions day, week, month, hour, weekday, company, place (plus invoicePaymentMethod and invoiceType for invoices). The operators and customers filters do not apply to documents.'),
  wrongDocumentType: b('invoicePaymentMethod e invoiceType richiedono solo misure di fattura (invoiceCount, invoicePaymentAmount/Count, deferredInvoices*).', 'invoicePaymentMethod and invoiceType require invoice measures only (invoiceCount, invoicePaymentAmount/Count, deferredInvoices*).'),
  notForWins: b('Le query di vincite ammettono solo day, week, month, hour, weekday, company, place, winProduct. I filtri operators e customers non si applicano.', 'Win queries admit only day, week, month, hour, weekday, company, place, winProduct. The operators and customers filters do not apply.'),
  winDimensionNeedsWinMeasures: b('winProduct richiede misure di vincita.', 'winProduct requires win measures.'),
  documentDimensionNeedsDocumentMeasures: b('invoicePaymentMethod e invoiceType richiedono misure di documento.', 'invoicePaymentMethod and invoiceType require document measures.'),
  notForLogs: b('Le query di log ammettono solo day, week, month, weekday, company, place, operator. Il filtro customers non si applica.', 'Log queries admit only day, week, month, weekday, company, place, operator. The customers filter does not apply.'),
  conflict: b('Una query ha al massimo una tra le dimensioni day, week e month.', 'A query has at most one of the dimensions day, week and month.'),
  periodTooLong: b('Il periodo non può superare 366 giorni contabili.', 'The period cannot exceed 366 accounting days.'),
});

/**
 * The rules whose text changes for a token that never reads data of the customers (`customerData: 'aggregate'`): the same codes, without the filter `customers`, which that token does not have.
 * The other rules are the same for every token.
 */
export const AGGREGATE_RULE_TEXTS: Readonly<Record<string, Bilingual>> = Object.freeze({
  notForDocuments: b('Le query di documenti ammettono solo le dimensioni day, week, month, hour, weekday, company, place (più invoicePaymentMethod e invoiceType per le fatture). Il filtro operators non si applica ai documenti.', 'Document queries admit only the dimensions day, week, month, hour, weekday, company, place (plus invoicePaymentMethod and invoiceType for invoices). The operators filter does not apply to documents.'),
  notForWins: b('Le query di vincite ammettono solo day, week, month, hour, weekday, company, place, winProduct. Il filtro operators non si applica.', 'Win queries admit only day, week, month, hour, weekday, company, place, winProduct. The operators filter does not apply.'),
  notForLogs: b('Le query di log ammettono solo day, week, month, weekday, company, place, operator.', 'Log queries admit only day, week, month, weekday, company, place, operator.'),
});

/** The texts that are not about one catalog entry. */
export const GENERAL_TEXTS = Object.freeze({
  summary: b(
    'Livello semantico delle statistiche: si compongono query di MISURE (cosa si calcola) raggruppate per DIMENSIONI (come si raggruppa) su un periodo e dei punti vendita, con filtri opzionali. Ogni query ha misure di un solo livello. Importi in valuta del gruppo, arrotondati a 2 decimali; i totali sono calcolati sui valori esatti. Il perimetro (gruppo e punti vendita) è deciso dal server, mai dalla richiesta.',
    'Semantic layer of the statistics: compose queries of MEASURES (what is computed) grouped by DIMENSIONS (how it is grouped) over a period and some places, with optional filters. Each query has measures of one level only. Amounts are in the currency of the group, rounded to 2 decimals; totals are computed on the exact values. The perimeter (group and places) is decided by the server, never by the request.',
  ),
  answer: b(
    'Risposta di una query: { meta, results }. meta: source, timezone, places (id, name, timezone, dayStart), period {from,to}, range, filters. results[<id query>]: { rows, totals, truncated }. Ogni riga ha i valori delle dimensioni, "<dimensione>Label" dove esiste un nome e le misure. Oltre il limite le righe rimanenti sono sommate in una riga con valore "__others__". Le righe sono ordinate per sort (default: prima misura decrescente; cronologico se c\'è una dimensione temporale). Le misure rapporto del totale sono calcolate sui totali, non come somma. Le colonne calcolate delle tabelle (derivedColumns) sono rapporti tra due misure della stessa riga, of ÷ (per + plus), con plus facoltativa: kind dice se il risultato è un importo (money) o una percentuale (percent); se la base è 0 il valore non è disponibile.',
    'Answer of a query: { meta, results }. meta: source, timezone, places (id, name, timezone, dayStart), period {from,to}, range, filters. results[<query id>]: { rows, totals, truncated }. Each row has the values of the dimensions, "<dimension>Label" where a name exists and the measures. Beyond the limit the remaining rows are summed into one row with value "__others__". Rows are ordered by sort (default: first measure descending; chronological when a temporal dimension is present). Ratio measures of the totals are computed on the totals, not summed. The computed columns of the tables (derivedColumns) are ratios of two measures of the same row, of ÷ (per + plus), plus being optional: kind says whether the result is an amount (money) or a percentage (percent); when the base is 0 the value is not available.',
  ),
  period: b(
    'Periodo: o { from, to } (giorni contabili YYYY-MM-DD, estremi inclusi, al massimo 366 giorni) o un periodo relativo { period }, mai entrambi. I periodi relativi sono risolti dal server per ogni punto vendita col suo fuso e inizio giornata. fromTime/toTime (HH:MM) restringono ogni giorno a una fascia oraria locale.',
    'Period: either { from, to } (accounting days YYYY-MM-DD, both inclusive, at most 366 days) or a relative period { period }, never both. Relative periods are resolved by the server for each place with its time zone and start of day. fromTime/toTime (HH:MM) narrow every day to a local time range.',
  ),
  places: b('places: sottoinsieme degli id dei punti vendita del perimetro dell\'utente; assente = tutti i punti vendita accessibili. Un id fuori perimetro dà 404.', 'places: a subset of the place ids of the user perimeter; absent = every accessible place. An id outside the perimeter gives 404.'),
  query: b(
    'Body di una query: { from, to | period, fromTime?, toTime?, places?, filters?, queries: [{ id, measures, dimensions?, limit?, sort? }] }. id: 1-40 caratteri [A-Za-z0-9_-], unico; dimensions al massimo 2; limit 1-1000 (default 1000); sort: { measure (tra quelle della query), direction asc|desc }.',
    'Body of a query: { from, to | period, fromTime?, toTime?, places?, filters?, queries: [{ id, measures, dimensions?, limit?, sort? }] }. id: 1-40 characters [A-Za-z0-9_-], unique; at most 2 dimensions; limit 1-1000 (default 1000); sort: { measure (one of the query), direction asc|desc }.',
  ),
  compare: b(
    'Body di un confronto: { a, b, queries } dove a e b sono due perimetri (ciascuno con period/from/to, fromTime, toTime, places, filters, come una query ma senza queries) e queries sono le stesse query lette su entrambi. A è il periodo di riferimento (base della percentuale), B quello scelto. A può avere reference ("previous": il periodo subito prima di B; "previousYear": lo stesso periodo un anno prima) al posto di period/from/to: il server lo risolve per ogni punto vendita dai giorni di B e, se l\'ultimo giorno di B è la giornata in corso, legge l\'ultimo giorno di A solo fino allo stesso istante. Con le dimensioni day, week o month le righe sono allineate per posizione (dayIndex/dayA/dayB, weekIndex/weekA/weekB, monthIndex/monthA/monthB). Per ogni misura la risposta dà il valore su A, su B, la differenza (b - a) e la percentuale.',
    'Body of a comparison: { a, b, queries } where a and b are two perimeters (each with period/from/to, fromTime, toTime, places, filters, like a query but without queries) and queries are the same queries read on both. A is the reference period (the base of the percent), B the one picked. A may have reference ("previous": the period right before B; "previousYear": the same period a year earlier) instead of period/from/to: the server resolves it for each place from the days of B and, when the last day of B is the day in progress, reads the last day of A only up to the same moment. With the dimensions day, week or month the rows are aligned by position (dayIndex/dayA/dayB, weekIndex/weekA/weekB, monthIndex/monthA/monthB). For every measure the answer gives the value on A, on B, the difference (b - a) and the percent.',
  ),
  advancedReport: b(
    'Body del report avanzato: { from, to | period, fromTime?, toTime?, places?, filters? { operators?, customers? }, days?, categories?, products?, logs? } con i quattro interruttori booleani (default false) che attivano i blocchi: giorni per punto vendita, tabella categorie, tabella prodotti, riepilogo log. Le query del report sono fisse. In pagina: al massimo 62 giorni e 3100 punto-giorni.',
    'Body of the advanced report: { from, to | period, fromTime?, toTime?, places?, filters? { operators?, customers? }, days?, categories?, products?, logs? } with the four boolean switches (default false) that turn on the blocks: days per place, categories table, products table, logs summary. The queries of the report are fixed. On a page: at most 62 days and 3100 place-days.',
  ),
  /** The body of the advanced report for a token that never reads data of the customers: no filter `customers`. */
  advancedReportAggregate: b(
    'Body del report avanzato: { from, to | period, fromTime?, toTime?, places?, filters? { operators? }, days?, categories?, products?, logs? } con i quattro interruttori booleani (default false) che attivano i blocchi: giorni per punto vendita, tabella categorie, tabella prodotti, riepilogo log. Le query del report sono fisse. In pagina: al massimo 62 giorni e 3100 punto-giorni.',
    'Body of the advanced report: { from, to | period, fromTime?, toTime?, places?, filters? { operators? }, days?, categories?, products?, logs? } with the four boolean switches (default false) that turn on the blocks: days per place, categories table, products table, logs summary. The queries of the report are fixed. On a page: at most 62 days and 3100 place-days.',
  ),
});
