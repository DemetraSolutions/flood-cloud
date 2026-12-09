/**
 * What the state of a table keeps of the open bill the point of sale sends (`doc/Tasks.md` 9-quindecies, decisions 12, 13, 17 and 18). The cloud keeps only what **cannot be derived from the catalog** and is needed to rebuild the whole bill, plus what the
 * page of the backoffice shows: every other key is dropped without an error. The lists come from the analysis of the code of the point of sale (`ICheckout`, `cart.service.ts`, the pages of the checkout and of the table).
 */

/** The state keys of a bill (`ICheckout` without `device`, plus `savedTimestamp`): the keys of the first level of the bill that are kept, with their value as it arrives. `device`, `tableFromParent`, `localSavedTimestamp` and any unknown key are dropped. */
export const CHECKOUT_KEYS: readonly string[] = Object.freeze([
  'prehandled',
  'userId',
  'checkoutSessionStartedAt',
  'customer',
  'customerType',
  'lotteryId',
  'products',
  'refund',
  'returnedGoods',
  'returnedGoodsValue',
  'paymentTypeId',
  'specificPayments',
  'receiptType',
  'giftNumber',
  'cashAmount',
  'electronicAmount',
  'tickets',
  'ticketsAmount',
  'chequeAmount',
  'paymentDiscountAmount',
  'changeAmount',
  'unpaid',
  'adjustmentType',
  'discountType',
  'discountValue',
  'discountPercentage',
  'discountFinalAmount',
  'updateSaleSuccess',
  'upsertedSaleId',
  'fidelityCard',
  'timestampId',
  'date',
  'dateYear',
  'finalTotalTaxableWithoutDiscount',
  'finalTotalTaxWithoutDiscount',
  'finalTotalCheckoutWithoutDiscount',
  'finalTotalTaxable',
  'finalTotalTax',
  'finalTotalCheckout',
  'fiscalReceiptInfo',
  'fiscalState',
  'sType',
  'rw',
  'saveDate',
  'savedCheckoutsNote',
  'orderId',
  'table',
  'caller',
  'delivery',
  'reservation',
  'selfOrdering',
  'appointment',
  'deviceOrderingIds',
  'scalesSaleNumbers',
  'printOrder',
  'orderPrinted',
  'divisionNumber',
  'fullMeal',
  'orderingSequentialNumber',
  'separation',
  'groupsSeparation',
  'partition',
  'noPrint',
  'posTerminalId',
  'protocol17',
  'satispay',
  'tapToPay',
  'eReceipt',
  'payments',
  'metadata',
  'XML',
  'hotel',
  'transactions',
  'savedTimestamp',
]);

/** The keys of a line of the bill (a product of `products[]`, of `selectedVariants.plus|minus|info[]`, of `modularBundleSelected.products[]` and of `returnedGoods[]`): its identity and displayed texts, the price the operator applied, the state of the line and the composition chosen. Everything the catalog holds (`prices`, `availability`, `variant`, `roomsSettings`, `modularBundle`, `categories`, `printStations`, `variants*`, `selectable*`, `bundleProducts`, costs, measures, descriptions, photos, stock, suppliers, barcodes) is dropped: the point of sale rebuilds it from the catalog with the `_id` of the line. */
export const LINE_KEYS: readonly string[] = Object.freeze([
  '_id',
  'code',
  'name',
  'shortName',
  'type',
  'departmentId',
  'price',
  'qt',
  'returnedQt',
  'timestampId',
  'group',
  'exit',
  'sent',
  'sentBy',
  'sentDate',
  'sentProdCenter',
  'halfPortion',
  'menuParentId',
  'variantParentId',
  'separationTimestampId',
  'noDiscount',
  'generic',
  'freeProduct',
  'toCheck',
  'productToCheck',
  'localQuantity',
  'scaleType',
  'selectedVariants',
  'modularBundleSelected',
]);

/** The members of a line that hold more lines (the containers): their lists are reduced in turn, and only their lists are kept. */
export const LINE_CONTAINER_KEYS: readonly string[] = Object.freeze(['selectedVariants', 'modularBundleSelected']);

/** The keys of a line that is as deep as lines go ({@link LINE_NESTING_LEVELS}): {@link LINE_KEYS} without the containers, which are dropped there. */
export const LINE_LEAF_KEYS: readonly string[] = Object.freeze(LINE_KEYS.filter((key) => !LINE_CONTAINER_KEYS.includes(key)));

/** How many levels of lines a bill keeps: the line of `products` or `returnedGoods`, the lines of its variants and bundle, and the variants of the products of a bundle. A line of the last level loses its containers. The same bound shapes the write (the reduction) and the read (the projection). */
export const LINE_NESTING_LEVELS = 3;

/** The lists of a line that hold more lines (`selectedVariants.plus`, `.minus`, `.info`), reduced with {@link LINE_KEYS} in turn. */
export const VARIANT_LISTS: readonly string[] = Object.freeze(['plus', 'minus', 'info']);

/** The list of `modularBundleSelected` that holds more lines (reduced with {@link LINE_KEYS} in turn). */
export const BUNDLE_LISTS: readonly string[] = Object.freeze(['products']);

/**
 * The fields of the customer of a bill the point of sale reads (`cart.service.ts` `addContactToCheckout`, `checkout.page.ts`, `table-cart.page.ts`, `saved-checkouts.component.ts`): the name (`name`, `surname`, `companyName`), the code (`code`,
 * `contactCode`), the price list (`listId`, `cGroup.priceListId`) and the discounts (`discount`, `companyDiscount`, `cGroup.discountPercentage`), the loyalty cards (`fidelities`), the e-mails and the note copied to the bill (`email`, `companyEmail`,
 * `note`), the data of the invoice (`address` and `company*` fields, `fattura_elettronica`). The rest of the contact (account, tokens, services, associated company, company lists and fax, flags) is dropped.
 */
export const CUSTOMER_KEYS: readonly string[] = Object.freeze([
  '_id',
  'contactCode',
  'code',
  'name',
  'surname',
  'address',
  'postcode',
  'city',
  'countryAreaCode',
  'countryCode',
  'telephone',
  'email',
  'companyName',
  'companyCode',
  'companyCode2',
  'companyAddress',
  'companyPostcode',
  'companyCity',
  'companyCountryAreaCode',
  'companyCountryCode',
  'companyTelephone',
  'companyEmail',
  'listId',
  'cGroupId',
  'cGroup',
  'discount',
  'companyDiscount',
  'fidelities',
  'note',
  'fattura_elettronica',
]);

/** The fields of the group of the customer (`cGroup`) the point of sale reads: its price list and its discount. */
export const CUSTOMER_GROUP_KEYS: readonly string[] = Object.freeze(['_id', 'name', 'priceListId', 'discountPercentage']);

/** The fields of a loyalty card of the customer (`fidelities[]`): its code and its points. */
export const CUSTOMER_CARD_KEYS: readonly string[] = Object.freeze(['code', 'points']);

/** The fields of `customer.fattura_elettronica` the point of sale reads to make the invoice. */
export const CUSTOMER_INVOICE_KEYS: readonly string[] = Object.freeze([
  'formato_trasmissione',
  'identificativo',
  'codice_destinatario',
  'condizioni_pagamento',
  'modalita_pagamento',
  'pec',
  'regime_fiscale',
  'riferimento_amministrazione',
  'split_payment',
  'richiedi_dati_ordine_acquisto',
]);

/** The members of the customer that hold an object or a list that is reduced in turn, with the keys each keeps. */
export const CUSTOMER_NESTED_KEYS: Readonly<Record<string, readonly string[]>> = Object.freeze({ cGroup: CUSTOMER_GROUP_KEYS, fidelities: CUSTOMER_CARD_KEYS, fattura_elettronica: CUSTOMER_INVOICE_KEYS });

/** The keys of a bill that only the server writes: a bill that carries one is refused (`422`), never silently overwritten. */
export const RESERVED_CHECKOUT_KEYS: readonly string[] = Object.freeze(['_id', 'companyId', 'placeId', 'groupId', 'floodCloud']);
